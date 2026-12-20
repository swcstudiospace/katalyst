//! Built-in kernel implementations: typed-array batch operations.
//!
//! Every data-parallel kernel processes its input **inside one rayon
//! job** using parallel chunk iteration — the batch crosses the N-API
//! boundary once, never per element. Kernels check the job's cancel
//! token at chunk boundaries and report progress as chunks complete.
//!
//! One honest limitation: `sort.asc` uses rayon's parallel sort, which
//! cannot be interrupted mid-flight; it checks the cancel token on
//! entry and exit only.

use rayon::prelude::*;

use crate::{
    ArrayData, DType, JobContext, KernelEntry, KernelError, KernelKind, KernelOutput, KernelParams,
    PhysicsParams, Scalar,
};

/// Elements processed per parallel chunk. Chunk boundaries are where
/// cancellation is checked and progress is reported.
pub(crate) const CHUNK: usize = 8192;

/// Chunked parallel map over a copy of the input.
fn map_par<T, F>(ctx: &JobContext, input: &[T], f: F) -> Result<Vec<T>, KernelError>
where
    T: Copy + Send + Sync,
    F: Fn(T) -> T + Sync,
{
    if input.is_empty() {
        ctx.report(1.0);
        return Ok(Vec::new());
    }
    if ctx.is_cancelled() {
        return Err(KernelError::Cancelled);
    }
    let total = input.len() as f32;
    let done = std::sync::atomic::AtomicUsize::new(0);
    let mut out = input.to_vec();
    out.par_chunks_mut(CHUNK).try_for_each(|chunk| {
        if ctx.is_cancelled() {
            return Err(KernelError::Cancelled);
        }
        for x in chunk.iter_mut() {
            *x = f(*x);
        }
        let finished =
            done.fetch_add(chunk.len(), std::sync::atomic::Ordering::Relaxed) + chunk.len();
        ctx.report(finished as f32 / total);
        Ok::<(), KernelError>(())
    })?;
    Ok(out)
}

/// Chunked parallel filter. Chunk results are collected through an
/// indexed parallel iterator, so element order is preserved. A chunk
/// that observes cancellation does no work; the flag is re-checked
/// after the join and the partial result is discarded.
fn filter_par<T, F>(ctx: &JobContext, input: &[T], keep: F) -> Result<Vec<T>, KernelError>
where
    T: Copy + Send + Sync,
    F: Fn(T) -> bool + Sync,
{
    if input.is_empty() {
        ctx.report(1.0);
        return Ok(Vec::new());
    }
    if ctx.is_cancelled() {
        return Err(KernelError::Cancelled);
    }
    let total = input.len() as f32;
    let done = std::sync::atomic::AtomicUsize::new(0);
    let parts: Vec<Vec<T>> = input
        .par_chunks(CHUNK)
        .map(|chunk| {
            if ctx.is_cancelled() {
                return Vec::new();
            }
            let kept: Vec<T> = chunk.iter().copied().filter(|x| keep(*x)).collect();
            let finished =
                done.fetch_add(chunk.len(), std::sync::atomic::Ordering::Relaxed) + chunk.len();
            ctx.report(finished as f32 / total);
            kept
        })
        .collect();
    if ctx.is_cancelled() {
        return Err(KernelError::Cancelled);
    }
    Ok(parts.into_iter().flatten().collect())
}

fn map_square(
    ctx: &JobContext,
    data: &ArrayData,
    params: &KernelParams,
) -> Result<KernelOutput, KernelError> {
    params.none("map.square")?;
    match data {
        ArrayData::F64(v) => Ok(KernelOutput::Array(ArrayData::F64(map_par(ctx, v, |x| {
            x * x
        })?))),
        ArrayData::I32(v) => Ok(KernelOutput::Array(ArrayData::I32(map_par(ctx, v, |x| {
            x * x
        })?))),
    }
}

fn map_scale(
    ctx: &JobContext,
    data: &ArrayData,
    params: &KernelParams,
) -> Result<KernelOutput, KernelError> {
    let factor = params.one("map.scale")?;
    match data {
        ArrayData::F64(v) => Ok(KernelOutput::Array(ArrayData::F64(map_par(ctx, v, |x| {
            x * factor
        })?))),
        // i32: computed in f64, converted back with Rust's saturating,
        // truncating float-to-int cast. Documented behaviour.
        ArrayData::I32(v) => Ok(KernelOutput::Array(ArrayData::I32(map_par(ctx, v, |x| {
            (x as f64 * factor) as i32
        })?))),
    }
}

fn map_clamp(
    ctx: &JobContext,
    data: &ArrayData,
    params: &KernelParams,
) -> Result<KernelOutput, KernelError> {
    let (min, max) = params.two("map.clamp")?;
    // `f64::clamp` panics on NaN bounds (and a panic traps a whole WASM
    // instance), so NaN is rejected up front like an inverted range.
    if min.is_nan() || max.is_nan() {
        return Err(KernelError::InvalidParams {
            kernel: "map.clamp".to_string(),
            message: "min and max must not be NaN".to_string(),
        });
    }
    if min > max {
        return Err(KernelError::InvalidParams {
            kernel: "map.clamp".to_string(),
            message: format!("min ({min}) must not exceed max ({max})"),
        });
    }
    match data {
        ArrayData::F64(v) => Ok(KernelOutput::Array(ArrayData::F64(map_par(ctx, v, |x| {
            x.clamp(min, max)
        })?))),
        ArrayData::I32(v) => {
            let (lo, hi) = (min as i32, max as i32);
            Ok(KernelOutput::Array(ArrayData::I32(map_par(ctx, v, |x| {
                x.clamp(lo, hi)
            })?)))
        }
    }
}

fn reduce_sum(
    ctx: &JobContext,
    data: &ArrayData,
    params: &KernelParams,
) -> Result<KernelOutput, KernelError> {
    params.none("reduce.sum")?;
    match data {
        ArrayData::F64(v) => {
            let sum = v
                .par_chunks(CHUNK)
                .try_fold(
                    || 0.0f64,
                    |acc, chunk| {
                        if ctx.is_cancelled() {
                            return Err(KernelError::Cancelled);
                        }
                        Ok(acc + chunk.iter().sum::<f64>())
                    },
                )
                .try_reduce(|| 0.0f64, |a, b| Ok(a + b))?;
            Ok(KernelOutput::Scalar(Scalar::F64(sum)))
        }
        ArrayData::I32(v) => {
            let sum = v
                .par_chunks(CHUNK)
                .try_fold(
                    || 0i64,
                    |acc, chunk| {
                        if ctx.is_cancelled() {
                            return Err(KernelError::Cancelled);
                        }
                        Ok(acc + chunk.iter().map(|x| *x as i64).sum::<i64>())
                    },
                )
                .try_reduce(|| 0i64, |a, b| Ok(a + b))?;
            Ok(KernelOutput::Scalar(Scalar::I64(sum)))
        }
    }
}

fn reduce_product(
    ctx: &JobContext,
    data: &ArrayData,
    params: &KernelParams,
) -> Result<KernelOutput, KernelError> {
    params.none("reduce.product")?;
    match data {
        ArrayData::F64(v) => {
            let product = v
                .par_chunks(CHUNK)
                .try_fold(
                    || 1.0f64,
                    |acc, chunk| {
                        if ctx.is_cancelled() {
                            return Err(KernelError::Cancelled);
                        }
                        Ok(acc * chunk.iter().product::<f64>())
                    },
                )
                .try_reduce(|| 1.0f64, |a, b| Ok(a * b))?;
            Ok(KernelOutput::Scalar(Scalar::F64(product)))
        }
        ArrayData::I32(v) => {
            let product = v
                .par_chunks(CHUNK)
                .try_fold(
                    || 1i64,
                    |acc, chunk| {
                        if ctx.is_cancelled() {
                            return Err(KernelError::Cancelled);
                        }
                        Ok(acc * chunk.iter().map(|x| *x as i64).product::<i64>())
                    },
                )
                .try_reduce(|| 1i64, |a, b| Ok(a * b))?;
            Ok(KernelOutput::Scalar(Scalar::I64(product)))
        }
    }
}

fn reduce_min_max(
    ctx: &JobContext,
    data: &ArrayData,
    kernel: &'static str,
    is_min: bool,
) -> Result<KernelOutput, KernelError> {
    if data.is_empty() {
        return Err(KernelError::InvalidInput {
            kernel: kernel.to_string(),
            message: "cannot reduce an empty array".to_string(),
        });
    }
    if ctx.is_cancelled() {
        return Err(KernelError::Cancelled);
    }
    match data {
        ArrayData::F64(v) => {
            let pick = |a: f64, b: f64| if is_min { a.min(b) } else { a.max(b) };
            let value = v
                .par_chunks(CHUNK)
                .map(|chunk| {
                    chunk.iter().copied().reduce(pick).unwrap_or(if is_min {
                        f64::INFINITY
                    } else {
                        f64::NEG_INFINITY
                    })
                })
                .reduce(
                    || {
                        if is_min {
                            f64::INFINITY
                        } else {
                            f64::NEG_INFINITY
                        }
                    },
                    pick,
                );
            Ok(KernelOutput::Scalar(Scalar::F64(value)))
        }
        ArrayData::I32(v) => {
            let pick = |a: i32, b: i32| if is_min { a.min(b) } else { a.max(b) };
            let identity = if is_min { i32::MAX } else { i32::MIN };
            let value = v
                .par_chunks(CHUNK)
                .map(|chunk| chunk.iter().copied().reduce(pick).unwrap_or(identity))
                .reduce(|| identity, pick);
            Ok(KernelOutput::Scalar(Scalar::I32(value)))
        }
    }
}

fn reduce_min(
    ctx: &JobContext,
    data: &ArrayData,
    params: &KernelParams,
) -> Result<KernelOutput, KernelError> {
    params.none("reduce.min")?;
    reduce_min_max(ctx, data, "reduce.min", true)
}

fn reduce_max(
    ctx: &JobContext,
    data: &ArrayData,
    params: &KernelParams,
) -> Result<KernelOutput, KernelError> {
    params.none("reduce.max")?;
    reduce_min_max(ctx, data, "reduce.max", false)
}

macro_rules! filter_kernel {
    ($name:ident, $id:literal, $cmp:tt) => {
        fn $name(
            ctx: &JobContext,
            data: &ArrayData,
            params: &KernelParams,
        ) -> Result<KernelOutput, KernelError> {
            let threshold = params.one($id)?;
            match data {
                ArrayData::F64(v) => Ok(KernelOutput::Array(ArrayData::F64(filter_par(
                    ctx,
                    v,
                    |x| x $cmp threshold,
                )?))),
                ArrayData::I32(v) => {
                    let t = threshold as i32;
                    Ok(KernelOutput::Array(ArrayData::I32(filter_par(
                        ctx,
                        v,
                        |x| x $cmp t,
                    )?)))
                }
            }
        }
    };
}

filter_kernel!(filter_gt, "filter.gt", >);
filter_kernel!(filter_lt, "filter.lt", <);
filter_kernel!(filter_eq, "filter.eq", ==);

fn sort_asc(
    ctx: &JobContext,
    data: &ArrayData,
    params: &KernelParams,
) -> Result<KernelOutput, KernelError> {
    params.none("sort.asc")?;
    if ctx.is_cancelled() {
        return Err(KernelError::Cancelled);
    }
    let out = match data {
        ArrayData::F64(v) => {
            let mut v = v.clone();
            // total_cmp gives a total order: NaN sorts above all
            // numbers, deterministically.
            v.par_sort_unstable_by(|a, b| a.total_cmp(b));
            ArrayData::F64(v)
        }
        ArrayData::I32(v) => {
            let mut v = v.clone();
            v.par_sort_unstable();
            ArrayData::I32(v)
        }
    };
    if ctx.is_cancelled() {
        return Err(KernelError::Cancelled);
    }
    ctx.report(1.0);
    Ok(KernelOutput::Array(out))
}

// ---- physics ---------------------------------------------------------------

/// Elements per particle in the interleaved physics state:
/// `[px, py, pz, vx, vy, vz]`.
pub(crate) const PARTICLE_STRIDE: usize = 6;

/// Softening length squared of the central attraction
/// (Plummer-style): keeps the force finite at the centre. A
/// constant of the kernel's physics — the TS fallback mirrors
/// this exact value, and the cross-backend contract test asserts
/// bitwise parity, so change it in both places or neither.
pub(crate) const PHYSICS_SOFTENING2: f64 = 1e-4;

/// Validate the physics parameter record. Every violation is an
/// `InvalidParams` error; the fallback backend applies the same
/// checks in the same order with the same messages.
fn validate_physics(p: &PhysicsParams) -> Result<u32, KernelError> {
    let bad = |message: &str| KernelError::InvalidParams {
        kernel: "physics.integrate".to_string(),
        message: message.to_string(),
    };
    if !p.dt.is_finite() || p.dt <= 0.0 {
        return Err(bad("dt must be a positive finite number"));
    }
    if !p.steps.is_finite() || p.steps.fract() != 0.0 || !(1.0..=10_000.0).contains(&p.steps) {
        return Err(bad("steps must be an integer in 1..=10000"));
    }
    if !p.gravity.is_finite() {
        return Err(bad("gravity must be finite"));
    }
    if !p.damping.is_finite() || p.damping < 0.0 {
        return Err(bad("damping must be a finite number >= 0"));
    }
    if !p.attractor.is_finite() {
        return Err(bad("attractor must be finite"));
    }
    if !p.center.iter().all(|c| c.is_finite()) {
        return Err(bad("center coordinates must be finite"));
    }
    if !p.bounds.iter().all(|b| b.is_finite()) || p.bounds[0] >= p.bounds[1] {
        return Err(bad("bounds must be finite with boundMin < boundMax"));
    }
    if !p.restitution.is_finite() || !(0.0..=1.0).contains(&p.restitution) {
        return Err(bad("restitution must be in [0, 1]"));
    }
    Ok(p.steps as u32)
}

/// Reflect one axis at the cube bounds: mirror the position
/// about the wall it crossed and flip the velocity scaled by
/// restitution, then clamp into the box (a step larger than the
/// box can reflect past the far wall; the velocity stays
/// reflected once). NaN positions pass through untouched — every
/// comparison is false — so NaN particles stay NaN.
fn bounce_axis(pos: f64, vel: f64, lo: f64, hi: f64, restitution: f64) -> (f64, f64) {
    let (mut pos, mut vel) = (pos, vel);
    if pos < lo {
        pos = 2.0 * lo - pos;
        vel = -vel * restitution;
    } else if pos > hi {
        pos = 2.0 * hi - pos;
        vel = -vel * restitution;
    }
    let pos = if pos < lo {
        lo
    } else if pos > hi {
        hi
    } else {
        pos
    };
    (pos, vel)
}

/// One semi-implicit Euler substep for a single particle, in
/// place. The operation order here IS the numerical contract:
/// the TS fallback performs the identical operations in the
/// identical order, and the contract suite asserts bitwise-equal
/// results across backends.
fn integrate_particle(s: &mut [f64; PARTICLE_STRIDE], p: &PhysicsParams, damp_factor: f64) {
    let (px, py, pz) = (s[0], s[1], s[2]);
    let (mut vx, mut vy, mut vz) = (s[3], s[4], s[5]);
    let dx = p.center[0] - px;
    let dy = p.center[1] - py;
    let dz = p.center[2] - pz;
    let r2 = dx * dx + dy * dy + dz * dz + PHYSICS_SOFTENING2;
    let inv_r3 = 1.0 / (r2 * r2.sqrt());
    let pull = p.attractor * inv_r3;
    vx = (vx + dx * pull * p.dt) * damp_factor;
    vy = (vy + (dy * pull - p.gravity) * p.dt) * damp_factor;
    vz = (vz + dz * pull * p.dt) * damp_factor;
    let (lo, hi) = (p.bounds[0], p.bounds[1]);
    let (nx, vx) = bounce_axis(px + vx * p.dt, vx, lo, hi, p.restitution);
    let (ny, vy) = bounce_axis(py + vy * p.dt, vy, lo, hi, p.restitution);
    let (nz, vz) = bounce_axis(pz + vz * p.dt, vz, lo, hi, p.restitution);
    s[0] = nx;
    s[1] = ny;
    s[2] = nz;
    s[3] = vx;
    s[4] = vy;
    s[5] = vz;
}

/// `physics.integrate`: advance an interleaved particle state by
/// `steps` semi-implicit Euler substeps — softened central
/// attraction plus gravity, rational velocity damping
/// (`1 / (1 + damping * dt)`, chosen over `exp` so every backend
/// computes the identical bits), and cube-bounds bounce.
///
/// Particles are independent within a substep, so the state is
/// processed in parallel particle chunks; the result is bitwise
/// identical to the sequential fallback by construction (only
/// IEEE-exact operations in a fixed order; `sqrt` is correctly
/// rounded on both Rust and JS engines).
fn physics_integrate(
    ctx: &JobContext,
    data: &ArrayData,
    params: &KernelParams,
) -> Result<KernelOutput, KernelError> {
    let p = params.physics("physics.integrate")?;
    let steps = validate_physics(&p)?;
    let input = match data {
        ArrayData::F64(v) => v,
        other => {
            return Err(KernelError::TypeMismatch {
                kernel: "physics.integrate".to_string(),
                expected: "f64",
                actual: other.dtype(),
            })
        }
    };
    if input.len() % PARTICLE_STRIDE != 0 {
        return Err(KernelError::InvalidInput {
            kernel: "physics.integrate".to_string(),
            message: format!(
                "state length {} is not a multiple of the {}-element particle stride",
                input.len(),
                PARTICLE_STRIDE
            ),
        });
    }
    if input.is_empty() {
        ctx.report(1.0);
        return Ok(KernelOutput::Array(ArrayData::F64(Vec::new())));
    }
    let damp_factor = 1.0 / (1.0 + p.damping * p.dt);
    let mut state = input.clone();
    for step in 0..steps {
        state.par_chunks_mut(CHUNK * PARTICLE_STRIDE).try_for_each(
            |chunk| -> Result<(), KernelError> {
                if ctx.is_cancelled() {
                    return Err(KernelError::Cancelled);
                }
                // The state length is a validated multiple of
                // the stride, so the as_chunks remainder is empty.
                for particle in chunk.as_chunks_mut::<PARTICLE_STRIDE>().0 {
                    integrate_particle(particle, &p, damp_factor);
                }
                Ok(())
            },
        )?;
        ctx.report((step + 1) as f32 / steps as f32);
    }
    Ok(KernelOutput::Array(ArrayData::F64(state)))
}

/// Diagnostic kernel that always panics. It exists so the pool's
/// panic-to-error conversion (and, from JS, promise rejection with the
/// process surviving) can be verified end to end in production builds,
/// not only in test code.
fn debug_panic(
    _ctx: &JobContext,
    _data: &ArrayData,
    params: &KernelParams,
) -> Result<KernelOutput, KernelError> {
    params.none("debug.panic")?;
    panic!("debug.panic kernel executed (intentional panic for error-path verification)");
}

const BOTH: &[DType] = &[DType::F64, DType::I32];

/// The built-in kernel set, all at version 1.
pub fn builtin_kernels() -> Vec<KernelEntry> {
    vec![
        KernelEntry {
            id: "map.square",
            version: 1,
            kind: KernelKind::Map,
            inputs: BOTH,
            description: "Square every element (x * x).",
            func: map_square,
        },
        KernelEntry {
            id: "map.scale",
            version: 1,
            kind: KernelKind::Map,
            inputs: BOTH,
            description: "Multiply every element by a factor (param: factor). i32 results truncate toward zero and saturate.",
            func: map_scale,
        },
        KernelEntry {
            id: "map.clamp",
            version: 1,
            kind: KernelKind::Map,
            inputs: BOTH,
            description: "Clamp every element into [min, max] (params: min, max).",
            func: map_clamp,
        },
        KernelEntry {
            id: "reduce.sum",
            version: 1,
            kind: KernelKind::Reduce,
            inputs: BOTH,
            description: "Sum all elements. i32 inputs accumulate in i64.",
            func: reduce_sum,
        },
        KernelEntry {
            id: "reduce.product",
            version: 1,
            kind: KernelKind::Reduce,
            inputs: BOTH,
            description: "Multiply all elements. i32 inputs accumulate in i64.",
            func: reduce_product,
        },
        KernelEntry {
            id: "reduce.min",
            version: 1,
            kind: KernelKind::Reduce,
            inputs: BOTH,
            description: "Smallest element. Errors on empty input.",
            func: reduce_min,
        },
        KernelEntry {
            id: "reduce.max",
            version: 1,
            kind: KernelKind::Reduce,
            inputs: BOTH,
            description: "Largest element. Errors on empty input.",
            func: reduce_max,
        },
        KernelEntry {
            id: "filter.gt",
            version: 1,
            kind: KernelKind::Filter,
            inputs: BOTH,
            description: "Keep elements greater than the threshold (param: threshold). Order preserved.",
            func: filter_gt,
        },
        KernelEntry {
            id: "filter.lt",
            version: 1,
            kind: KernelKind::Filter,
            inputs: BOTH,
            description: "Keep elements less than the threshold (param: threshold). Order preserved.",
            func: filter_lt,
        },
        KernelEntry {
            id: "filter.eq",
            version: 1,
            kind: KernelKind::Filter,
            inputs: BOTH,
            description: "Keep elements equal to the threshold (param: threshold). f64 comparison is exact. Order preserved.",
            func: filter_eq,
        },
        KernelEntry {
            id: "sort.asc",
            version: 1,
            kind: KernelKind::Sort,
            inputs: BOTH,
            description: "Parallel ascending sort. f64 uses a total order (NaN last). Not interruptible mid-sort.",
            func: sort_asc,
        },
        KernelEntry {
            id: "debug.panic",
            version: 1,
            kind: KernelKind::Debug,
            inputs: BOTH,
            description: "Diagnostic kernel that always panics; verifies panic-to-error conversion.",
            func: debug_panic,
        },
        KernelEntry {
            id: "physics.integrate",
            version: 1,
            kind: KernelKind::Physics,
            inputs: &[DType::F64],
            description: "Advance an interleaved particle state [px,py,pz,vx,vy,vz]*N by `steps` semi-implicit Euler substeps: softened central attraction + gravity, rational damping, cube-bounds bounce. f64 only.",
            func: physics_integrate,
        },
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{global_registry, Registry};

    fn ctx() -> JobContext {
        JobContext::new()
    }

    fn run(id: &str, data: ArrayData, params: KernelParams) -> Result<KernelOutput, KernelError> {
        let registry = Registry::builtins();
        let entry = registry.lookup(id, 1)?;
        (entry.func)(&ctx(), &data, &params)
    }

    #[test]
    fn registry_lists_all_builtins() {
        let registry = global_registry();
        assert_eq!(registry.len(), 13);
        let ids: Vec<&str> = registry.list().iter().map(|e| e.id).collect();
        assert!(ids.contains(&"map.square"));
        assert!(ids.contains(&"sort.asc"));
        assert!(ids.contains(&"debug.panic"));
    }

    #[test]
    fn unknown_kernel_is_a_typed_error() {
        let registry = Registry::builtins();
        let err = registry.lookup("map.nope", 1).unwrap_err();
        assert_eq!(
            err,
            KernelError::UnknownKernel {
                id: "map.nope".to_string(),
                version: 1
            }
        );
        let err = registry.lookup("map.square", 99).unwrap_err();
        assert!(matches!(err, KernelError::UnknownKernel { .. }));
    }

    #[test]
    fn map_square_f64_and_i32() {
        let out = run(
            "map.square",
            ArrayData::F64(vec![1.0, -2.0, 3.5]),
            KernelParams::None,
        )
        .unwrap();
        assert_eq!(
            out,
            KernelOutput::Array(ArrayData::F64(vec![1.0, 4.0, 12.25]))
        );
        let out = run(
            "map.square",
            ArrayData::I32(vec![2, -3]),
            KernelParams::None,
        )
        .unwrap();
        assert_eq!(out, KernelOutput::Array(ArrayData::I32(vec![4, 9])));
    }

    #[test]
    fn map_scale_and_clamp() {
        let out = run(
            "map.scale",
            ArrayData::F64(vec![1.0, 2.0]),
            KernelParams::One(2.5),
        )
        .unwrap();
        assert_eq!(out, KernelOutput::Array(ArrayData::F64(vec![2.5, 5.0])));
        let out = run(
            "map.scale",
            ArrayData::I32(vec![3, -3]),
            KernelParams::One(1.5),
        )
        .unwrap();
        // 4.5 truncates to 4, -4.5 truncates to -4 (toward zero).
        assert_eq!(out, KernelOutput::Array(ArrayData::I32(vec![4, -4])));
        let out = run(
            "map.clamp",
            ArrayData::F64(vec![-5.0, 0.5, 9.0]),
            KernelParams::Two(0.0, 1.0),
        )
        .unwrap();
        assert_eq!(
            out,
            KernelOutput::Array(ArrayData::F64(vec![0.0, 0.5, 1.0]))
        );
    }

    #[test]
    fn map_clamp_rejects_inverted_bounds() {
        let err = run(
            "map.clamp",
            ArrayData::F64(vec![1.0]),
            KernelParams::Two(2.0, 1.0),
        )
        .unwrap_err();
        assert!(matches!(err, KernelError::InvalidParams { .. }));
    }

    #[test]
    fn missing_params_are_typed_errors() {
        let err = run("map.scale", ArrayData::F64(vec![1.0]), KernelParams::None).unwrap_err();
        assert!(matches!(err, KernelError::InvalidParams { .. }));
        let err = run(
            "map.square",
            ArrayData::F64(vec![1.0]),
            KernelParams::One(2.0),
        )
        .unwrap_err();
        assert!(matches!(err, KernelError::InvalidParams { .. }));
    }

    #[test]
    fn reduce_ops() {
        let out = run(
            "reduce.sum",
            ArrayData::F64(vec![1.0, 2.0, 3.0]),
            KernelParams::None,
        )
        .unwrap();
        assert_eq!(out, KernelOutput::Scalar(Scalar::F64(6.0)));
        let out = run(
            "reduce.sum",
            ArrayData::I32(vec![i32::MAX, i32::MAX]),
            KernelParams::None,
        )
        .unwrap();
        // i64 accumulation: no overflow.
        assert_eq!(out, KernelOutput::Scalar(Scalar::I64(2 * i32::MAX as i64)));
        let out = run(
            "reduce.product",
            ArrayData::F64(vec![2.0, 3.0, 4.0]),
            KernelParams::None,
        )
        .unwrap();
        assert_eq!(out, KernelOutput::Scalar(Scalar::F64(24.0)));
        let out = run(
            "reduce.min",
            ArrayData::I32(vec![5, -2, 9]),
            KernelParams::None,
        )
        .unwrap();
        assert_eq!(out, KernelOutput::Scalar(Scalar::I32(-2)));
        let out = run(
            "reduce.max",
            ArrayData::F64(vec![5.0, -2.0, 9.0]),
            KernelParams::None,
        )
        .unwrap();
        assert_eq!(out, KernelOutput::Scalar(Scalar::F64(9.0)));
    }

    #[test]
    fn reduce_min_max_i32_all_positive_and_all_negative() {
        // Regression: the reduce identity must be i32::MAX / i32::MIN,
        // never 0, or all-positive minima / all-negative maxima break.
        let out = run(
            "reduce.min",
            ArrayData::I32(vec![5, 2, 9]),
            KernelParams::None,
        )
        .unwrap();
        assert_eq!(out, KernelOutput::Scalar(Scalar::I32(2)));
        let out = run(
            "reduce.max",
            ArrayData::I32(vec![-5, -2, -9]),
            KernelParams::None,
        )
        .unwrap();
        assert_eq!(out, KernelOutput::Scalar(Scalar::I32(-2)));
    }

    #[test]
    fn reduce_min_max_empty_input_errors() {
        for id in ["reduce.min", "reduce.max"] {
            let err = run(id, ArrayData::F64(vec![]), KernelParams::None).unwrap_err();
            assert!(matches!(err, KernelError::InvalidInput { .. }), "{id}");
        }
        // Sum/product of empty input are the identity elements.
        let out = run("reduce.sum", ArrayData::F64(vec![]), KernelParams::None).unwrap();
        assert_eq!(out, KernelOutput::Scalar(Scalar::F64(0.0)));
        let out = run("reduce.product", ArrayData::I32(vec![]), KernelParams::None).unwrap();
        assert_eq!(out, KernelOutput::Scalar(Scalar::I64(1)));
    }

    #[test]
    fn filter_ops_preserve_order() {
        let data: Vec<f64> = (0..100).map(|x| x as f64).collect();
        let out = run("filter.gt", ArrayData::F64(data), KernelParams::One(95.0)).unwrap();
        assert_eq!(
            out,
            KernelOutput::Array(ArrayData::F64(vec![96.0, 97.0, 98.0, 99.0]))
        );
        let out = run(
            "filter.lt",
            ArrayData::I32(vec![1, 5, 2, 8]),
            KernelParams::One(5.0),
        )
        .unwrap();
        assert_eq!(out, KernelOutput::Array(ArrayData::I32(vec![1, 2])));
        let out = run(
            "filter.eq",
            ArrayData::I32(vec![3, 1, 3, 3, 2]),
            KernelParams::One(3.0),
        )
        .unwrap();
        assert_eq!(out, KernelOutput::Array(ArrayData::I32(vec![3, 3, 3])));
    }

    #[test]
    fn sort_asc_both_types() {
        let out = run(
            "sort.asc",
            ArrayData::F64(vec![3.0, 1.0, f64::NAN, -1.0, 2.0]),
            KernelParams::None,
        )
        .unwrap();
        match out {
            KernelOutput::Array(ArrayData::F64(v)) => {
                assert_eq!(&v[..4], &[-1.0, 1.0, 2.0, 3.0]);
                assert!(v[4].is_nan(), "NaN sorts last under total order");
            }
            other => panic!("unexpected output: {other:?}"),
        }
        let out = run(
            "sort.asc",
            ArrayData::I32(vec![9, 3, 7, 1]),
            KernelParams::None,
        )
        .unwrap();
        assert_eq!(out, KernelOutput::Array(ArrayData::I32(vec![1, 3, 7, 9])));
    }

    #[test]
    fn empty_and_single_element_inputs() {
        for id in ["map.square", "filter.gt", "sort.asc"] {
            let params = if id == "filter.gt" {
                KernelParams::One(1.0)
            } else {
                KernelParams::None
            };
            let out = run(id, ArrayData::F64(vec![]), params).unwrap();
            assert_eq!(
                out,
                KernelOutput::Array(ArrayData::F64(vec![])),
                "{id} on empty input"
            );
            let out = run(id, ArrayData::F64(vec![42.0]), params).unwrap();
            let expected = match id {
                "map.square" => vec![42.0 * 42.0],
                _ => vec![42.0],
            };
            assert_eq!(
                out,
                KernelOutput::Array(ArrayData::F64(expected)),
                "{id} on single element"
            );
        }
    }

    #[test]
    fn chunk_boundary_sizes_match_sequential_reference() {
        // Sizes around the 8192-element chunk boundary, incl. a large
        // array, compared against a sequential reference.
        for n in [1usize, 8191, 8192, 8193, 100_000, 1_000_003] {
            let data: Vec<f64> = (0..n).map(|i| (i % 977) as f64 - 488.0).collect();
            let expected: Vec<f64> = data.iter().map(|x| x * x).collect();
            let out = run(
                "map.square",
                ArrayData::F64(data.clone()),
                KernelParams::None,
            )
            .unwrap();
            assert_eq!(
                out,
                KernelOutput::Array(ArrayData::F64(expected)),
                "map.square at n={n}"
            );
            let expected_sum: f64 = data.iter().sum();
            let out = run("reduce.sum", ArrayData::F64(data), KernelParams::None).unwrap();
            match out {
                KernelOutput::Scalar(Scalar::F64(s)) => {
                    assert!((s - expected_sum).abs() < 1e-6 * expected_sum.abs().max(1.0))
                }
                other => panic!("unexpected: {other:?}"),
            }
        }
    }

    #[test]
    fn pre_cancelled_job_fails_fast() {
        let registry = Registry::builtins();
        let entry = registry.lookup("map.square", 1).unwrap();
        let ctx = JobContext::new();
        ctx.cancel.cancel();
        let err =
            (entry.func)(&ctx, &ArrayData::F64(vec![1.0, 2.0]), &KernelParams::None).unwrap_err();
        assert_eq!(err, KernelError::Cancelled);
    }

    // ---- physics.integrate ----

    fn phys_params() -> PhysicsParams {
        PhysicsParams {
            dt: 0.1,
            steps: 1.0,
            gravity: 0.0,
            damping: 0.0,
            attractor: 0.0,
            center: [0.0, 0.0, 0.0],
            bounds: [-10.0, 10.0],
            restitution: 0.5,
        }
    }

    fn run_physics(data: ArrayData, p: PhysicsParams) -> Result<KernelOutput, KernelError> {
        run("physics.integrate", data, KernelParams::Physics(p))
    }

    #[test]
    fn physics_free_fall_one_step() {
        // v starts at rest; gravity 10, dt 0.5: vy = -5, py = -2.5.
        let mut p = phys_params();
        p.dt = 0.5;
        p.gravity = 10.0;
        p.bounds = [-100.0, 100.0];
        let out = run_physics(ArrayData::F64(vec![0.0; 6]), p).unwrap();
        let KernelOutput::Array(ArrayData::F64(v)) = out else {
            panic!("expected f64 array")
        };
        assert_eq!(v, vec![0.0, -2.5, 0.0, 0.0, -5.0, 0.0]);
    }

    #[test]
    fn physics_bounce_reflects_position_and_velocity() {
        // py = -9.9 moving at vy = -10 for dt 0.1 lands at -10.9,
        // reflects about -10 to -9.1 with vy = +10 * 0.5.
        let p = phys_params();
        let out = run_physics(ArrayData::F64(vec![0.0, -9.9, 0.0, 0.0, -10.0, 0.0]), p).unwrap();
        let KernelOutput::Array(ArrayData::F64(v)) = out else {
            panic!("expected f64 array")
        };
        assert_eq!(v, vec![0.0, -9.1, 0.0, 0.0, 5.0, 0.0]);
    }

    #[test]
    fn physics_steps_compose_exactly() {
        let state = vec![
            1.0, 2.0, 3.0, 0.5, -0.25, 2.0, -4.0, 0.0, 1.0, 1.0, 1.0, -1.0,
        ];
        let mut p2 = phys_params();
        p2.gravity = 3.0;
        p2.attractor = 2.0;
        p2.steps = 2.0;
        let mut p1 = p2;
        p1.steps = 1.0;
        let KernelOutput::Array(ArrayData::F64(two)) =
            run_physics(ArrayData::F64(state.clone()), p2).unwrap()
        else {
            panic!("expected f64 array")
        };
        let KernelOutput::Array(ArrayData::F64(mid)) =
            run_physics(ArrayData::F64(state), p1).unwrap()
        else {
            panic!("expected f64 array")
        };
        let KernelOutput::Array(ArrayData::F64(split)) =
            run_physics(ArrayData::F64(mid), p1).unwrap()
        else {
            panic!("expected f64 array")
        };
        assert_eq!(two, split);
    }

    #[test]
    fn physics_rejects_bad_inputs() {
        let good = || ArrayData::F64(vec![0.0; 6]);
        let mut p = phys_params();
        p.dt = 0.0;
        assert!(matches!(
            run_physics(good(), p),
            Err(KernelError::InvalidParams { .. })
        ));
        let mut p = phys_params();
        p.steps = 2.5;
        assert!(matches!(
            run_physics(good(), p),
            Err(KernelError::InvalidParams { .. })
        ));
        let mut p = phys_params();
        p.restitution = 1.5;
        assert!(matches!(
            run_physics(good(), p),
            Err(KernelError::InvalidParams { .. })
        ));
        let mut p = phys_params();
        p.bounds = [5.0, -5.0];
        assert!(matches!(
            run_physics(good(), p),
            Err(KernelError::InvalidParams { .. })
        ));
        assert!(matches!(
            run_physics(ArrayData::F64(vec![0.0; 5]), phys_params()),
            Err(KernelError::InvalidInput { .. })
        ));
        assert!(matches!(
            run_physics(ArrayData::I32(vec![0; 6]), phys_params()),
            Err(KernelError::TypeMismatch {
                expected: "f64",
                ..
            })
        ));
    }

    #[test]
    fn physics_empty_state_is_empty() {
        let out = run_physics(ArrayData::F64(vec![]), phys_params()).unwrap();
        let KernelOutput::Array(ArrayData::F64(v)) = out else {
            panic!("expected f64 array")
        };
        assert!(v.is_empty());
    }
}
