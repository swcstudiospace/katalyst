//! Criterion benchmarks: `physics.integrate` (SPE-46329, the
//! ENGINE-BENCH gate for v0.2 Phase 3).
//!
//! Three series over the same particle ladder and parameters:
//! - `sequential/physics.integrate`: a hand-written single-thread
//!   integration loop in this file — the CPU-bound sequential
//!   cost of the algorithm (what a main-thread implementation
//!   pays in native code; the JS fallback's numbers are in the
//!   Node bench, `benches/physics.bench.mjs`).
//! - `kernel/physics.integrate`: the registered kernel called
//!   directly — rayon-parallel inside the job, no pool dispatch.
//! - `pool/physics.integrate/threads-{4,8}`: end-to-end through
//!   the Rust pool (submit -> queue -> dispatch -> kernel ->
//!   result), the number the native backend actually delivers.
//!
//! The workload: `steps = 4` substeps per call (a frame's worth
//! of integration for the Phase 3 engine), softened attraction
//! on, gravity on, damping on — the showcase's shape, not a
//! best case.

use std::hint::black_box;
use std::time::Duration;

use criterion::{criterion_group, criterion_main, BatchSize, BenchmarkId, Criterion, Throughput};
use katalyst_kernels::pool::{Pool, PoolConfig};
use katalyst_kernels::{ArrayData, JobContext, KernelParams, PhysicsParams, Registry};

const SIZES: [usize; 6] = [10_000, 50_000, 100_000, 250_000, 500_000, 1_000_000];
const STRIDE: usize = 6;

fn bench_params() -> KernelParams {
    KernelParams::Physics(PhysicsParams {
        dt: 1.0 / 60.0,
        steps: 4.0,
        gravity: 9.8,
        damping: 0.05,
        attractor: 5.0,
        center: [0.0, 0.0, 0.0],
        bounds: [-10.0, 10.0],
        restitution: 0.7,
    })
}

/// Deterministic particle field: LCG values in [-10, 10] for
/// positions and velocities alike.
fn make_particles(particles: usize) -> Vec<f64> {
    let mut state = 0x2545_F491_4F6C_DD1Du64;
    (0..particles * STRIDE)
        .map(|_| {
            state = state
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            ((state >> 11) as f64) / ((1u64 << 53) as f64) * 20.0 - 10.0
        })
        .collect()
}

/// The algorithm, single-threaded, written out in the bench:
/// the sequential reference cost.
fn integrate_sequential(state: &mut [f64], p: &PhysicsParams) {
    let damp = 1.0 / (1.0 + p.damping * p.dt);
    for _ in 0..(p.steps as usize) {
        for s in state.as_chunks_mut::<STRIDE>().0 {
            let (px, py, pz) = (s[0], s[1], s[2]);
            let (mut vx, mut vy, mut vz) = (s[3], s[4], s[5]);
            let dx = p.center[0] - px;
            let dy = p.center[1] - py;
            let dz = p.center[2] - pz;
            let r2 = dx * dx + dy * dy + dz * dz + 1e-4;
            let pull = p.attractor * (1.0 / (r2 * r2.sqrt()));
            vx = (vx + dx * pull * p.dt) * damp;
            vy = (vy + (dy * pull - p.gravity) * p.dt) * damp;
            vz = (vz + dz * pull * p.dt) * damp;
            let (lo, hi) = (p.bounds[0], p.bounds[1]);
            let bounce = |pos: f64, vel: f64| -> (f64, f64) {
                let (mut pos, mut vel) = (pos, vel);
                if pos < lo {
                    pos = 2.0 * lo - pos;
                    vel = -vel * p.restitution;
                } else if pos > hi {
                    pos = 2.0 * hi - pos;
                    vel = -vel * p.restitution;
                }
                let pos = if pos < lo {
                    lo
                } else if pos > hi {
                    hi
                } else {
                    pos
                };
                (pos, vel)
            };
            let (nx, vx) = bounce(px + vx * p.dt, vx);
            let (ny, vy) = bounce(py + vy * p.dt, vy);
            let (nz, vz) = bounce(pz + vz * p.dt, vz);
            s[0] = nx;
            s[1] = ny;
            s[2] = nz;
            s[3] = vx;
            s[4] = vy;
            s[5] = vz;
        }
    }
}

fn group_config(group: &mut criterion::BenchmarkGroup<'_, criterion::measurement::WallTime>) {
    group
        .sample_size(20)
        .measurement_time(Duration::from_secs(3))
        .warm_up_time(Duration::from_secs(1));
}

fn bench_sequential(c: &mut Criterion) {
    let mut group = c.benchmark_group("sequential/physics.integrate");
    group_config(&mut group);
    let KernelParams::Physics(p) = bench_params() else {
        unreachable!()
    };
    for size in SIZES {
        let data = make_particles(size);
        group.throughput(Throughput::Elements(size as u64));
        group.bench_with_input(BenchmarkId::from_parameter(size), &data, |b, data| {
            b.iter_batched(
                || data.clone(),
                |mut v| {
                    integrate_sequential(black_box(&mut v), &p);
                    black_box(v)
                },
                BatchSize::LargeInput,
            )
        });
    }
    group.finish();
}

fn bench_kernel(c: &mut Criterion) {
    let mut group = c.benchmark_group("kernel/physics.integrate");
    group_config(&mut group);
    let registry = Registry::builtins();
    let entry = registry
        .lookup("physics.integrate", 1)
        .expect("builtin kernel");
    let ctx = JobContext::new();
    let params = bench_params();
    for size in SIZES {
        let data = ArrayData::F64(make_particles(size));
        group.throughput(Throughput::Elements(size as u64));
        group.bench_with_input(BenchmarkId::from_parameter(size), &data, |b, data| {
            b.iter_batched(
                || data.clone(),
                |d| black_box((entry.func)(&ctx, black_box(&d), &params).expect("kernel runs")),
                BatchSize::LargeInput,
            )
        });
    }
    group.finish();
}

fn bench_pool(c: &mut Criterion) {
    let mut group = c.benchmark_group("pool/physics.integrate");
    group_config(&mut group);
    let params = bench_params();
    for threads in [4usize, 8] {
        let pool = Pool::new(PoolConfig {
            threads,
            queue_capacity: 1024,
            thread_name: "katalyst-bench".to_string(),
            stack_size: 0,
        })
        .expect("bench pool");
        for size in SIZES {
            let data = make_particles(size);
            group.throughput(Throughput::Elements(size as u64));
            group.bench_with_input(
                BenchmarkId::new(format!("threads-{threads}"), size),
                &data,
                |b, data| {
                    b.iter_batched(
                        || ArrayData::F64(data.clone()),
                        |d| {
                            black_box(
                                pool.run("physics.integrate", 1, d, params)
                                    .expect("job completes"),
                            )
                        },
                        BatchSize::LargeInput,
                    )
                },
            );
        }
        pool.shutdown(true);
    }
    group.finish();
}

criterion_group!(benches, bench_sequential, bench_kernel, bench_pool);
criterion_main!(benches);
