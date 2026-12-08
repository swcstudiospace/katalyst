//! wasm-bindgen bindings for the Katalyst kernel core.
//!
//! The browser counterpart to `katalyst-native`: the **same**
//! `katalyst-kernels` registry and kernel implementations, bound
//! for Web Workers. One kernel runs per call, on the worker's
//! single thread — parallelism in the browser comes from the
//! worker *pool* (several workers), not from threads inside a
//! worker, so the binding installs a 1-thread global rayon pool
//! and the kernels execute their chunk loops sequentially.
//!
//! Errors cross as thrown JS `Error`s whose messages carry the
//! same typed prefixes the napi binding uses (`UnknownKernel: …`,
//! `InvalidParams: …`), so the TS layer maps both bindings onto
//! one error taxonomy. Panics (e.g. `debug.panic`) trap the WASM
//! instance — with the default `panic = abort` strategy on
//! wasm32 there is no `catch_unwind` — and surface to JS as a
//! `WebAssembly.RuntimeError`, which the TS layer maps to its
//! `PanickedError`. The kernels are stateless, so the instance
//! keeps serving after a trap.

use std::sync::Once;

use js_sys::{Float64Array, Int32Array};
use katalyst_kernels::{
    global_registry, ArrayData, JobContext, KernelError, KernelOutput, KernelParams, PhysicsParams,
    ProgressFn, Scalar,
};
use wasm_bindgen::prelude::*;

/// A JS progress callback behind the `Send + Sync` bounds
/// `ProgressFn` requires.
///
/// SAFETY: wasm32-unknown-unknown is single-threaded — the wrapped
/// function never leaves this thread and is only ever called
/// synchronously from inside a kernel invocation. The marker impls
/// exist solely to satisfy the bounds the native (rayon) side of
/// the shared `JobContext` type genuinely needs.
struct JsProgress(js_sys::Function);

unsafe impl Send for JsProgress {}
unsafe impl Sync for JsProgress {}

fn ensure_sequential_rayon() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        // One thread, owned by the caller: use_current_thread makes the worker thread itself the pool (spawning is impossible in a plain worker, and rayons global registry panics without this). Kernels run their chunk loops on the calling
        // (worker) thread instead of spawning a pool that cannot
        // exist in a plain worker. A failed install (already set)
        // is fine.
        let _ = rayon::ThreadPoolBuilder::new()
            .num_threads(1)
            .use_current_thread()
            .build_global();
    });
}

fn error_prefix(err: &KernelError) -> &'static str {
    match err {
        KernelError::UnknownKernel { .. } => "UnknownKernel",
        KernelError::Cancelled => "Cancelled",
        KernelError::InvalidParams { .. } => "InvalidParams",
        KernelError::InvalidInput { .. } => "InvalidInput",
        KernelError::TypeMismatch { .. } => "TypeMismatch",
    }
}

fn to_js_error(err: KernelError) -> JsError {
    JsError::new(&format!("{}: {}", error_prefix(&err), err))
}

fn parse_params(kernel_id: &str, raw: &[f64]) -> Result<KernelParams, JsError> {
    // The physics kernel takes an 11-number parameter record
    // (SPE-46326); every other kernel takes 0, 1 or 2.
    if kernel_id == "physics.integrate" {
        return match raw {
            [dt, steps, gravity, damping, attractor, cx, cy, cz, lo, hi, restitution] => {
                Ok(KernelParams::Physics(PhysicsParams {
                    dt: *dt,
                    steps: *steps,
                    gravity: *gravity,
                    damping: *damping,
                    attractor: *attractor,
                    center: [*cx, *cy, *cz],
                    bounds: [*lo, *hi],
                    restitution: *restitution,
                }))
            }
            xs => Err(JsError::new(&format!(
                "InvalidParams: kernel {kernel_id}: expected exactly 11 numeric parameters, got {}",
                xs.len()
            ))),
        };
    }
    match raw {
        [] => Ok(KernelParams::None),
        [x] => Ok(KernelParams::One(*x)),
        [x, y] => Ok(KernelParams::Two(*x, *y)),
        xs => Err(JsError::new(&format!(
            "InvalidParams: kernel {kernel_id}: expected 0, 1 or 2 numeric parameters, got {}",
            xs.len()
        ))),
    }
}

fn input_data(data: &JsValue) -> Result<ArrayData, JsError> {
    if let Some(array) = data.dyn_ref::<Float64Array>() {
        return Ok(ArrayData::F64(array.to_vec()));
    }
    if let Some(array) = data.dyn_ref::<Int32Array>() {
        return Ok(ArrayData::I32(array.to_vec()));
    }
    Err(JsError::new(
        "TypeMismatch: kernel input must be a Float64Array or Int32Array",
    ))
}

fn output_value(output: KernelOutput) -> JsValue {
    match output {
        KernelOutput::Array(ArrayData::F64(v)) => Float64Array::from(v.as_slice()).into(),
        KernelOutput::Array(ArrayData::I32(v)) => Int32Array::from(v.as_slice()).into(),
        KernelOutput::Scalar(Scalar::F64(x)) => JsValue::from_f64(x),
        KernelOutput::Scalar(Scalar::I32(x)) => JsValue::from_f64(f64::from(x)),
        // i64 reduce results keep full precision as a JS BigInt,
        // exactly as the napi binding delivers them.
        KernelOutput::Scalar(Scalar::I64(x)) => JsValue::bigint_from_str(&x.to_string()),
    }
}

fn json_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            _ => out.push(c),
        }
    }
    out
}

/// The registered kernel set as a JSON array string — the same
/// metadata the TS layer mirrors (`[{id, version, kind, inputs,
/// description}]`), served from the registry itself so the worker
/// side can never drift from the Rust source of truth.
#[wasm_bindgen]
pub fn kernel_list() -> String {
    ensure_sequential_rayon();
    let mut out = String::from("[");
    for (i, entry) in global_registry().list().iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        let inputs: Vec<&str> = entry
            .inputs
            .iter()
            .map(|d| match d {
                katalyst_kernels::DType::F64 => "f64",
                katalyst_kernels::DType::I32 => "i32",
            })
            .collect();
        out.push_str(&format!(
            "{{\"id\":\"{}\",\"version\":{},\"kind\":\"{}\",\"inputs\":[{}],\"description\":\"{}\"}}",
            entry.id,
            entry.version,
            format!("{:?}", entry.kind).to_lowercase(),
            inputs
                .iter()
                .map(|i| format!("\"{i}\""))
                .collect::<Vec<_>>()
                .join(","),
            json_escape(entry.description),
        ));
    }
    out.push(']');
    out
}

/// Run one registered kernel over a typed-array payload.
///
/// `params` is the kernel's typed parameter shape as a plain
/// number array (`[]`, `[x]` or `[x, y]`). `on_progress`, when
/// given, is invoked with a completion fraction in `0..=1` at
/// chunk boundaries — the same contract as the napi binding.
#[wasm_bindgen]
pub fn run_kernel(
    kernel_id: &str,
    version: u32,
    data: &JsValue,
    params: &[f64],
    on_progress: Option<js_sys::Function>,
) -> Result<JsValue, JsError> {
    ensure_sequential_rayon();
    let registry = global_registry();
    let entry = registry.lookup(kernel_id, version).map_err(to_js_error)?;
    let params = parse_params(kernel_id, params)?;
    let data = input_data(data)?;
    let mut ctx = JobContext::new();
    if let Some(callback) = on_progress {
        let progress = JsProgress(callback);
        let progress_fn: ProgressFn = std::sync::Arc::new(move |fraction: f32| {
            let _ = progress
                .0
                .call1(&JsValue::UNDEFINED, &JsValue::from_f64(f64::from(fraction)));
        });
        ctx.progress = Some(progress_fn);
    }
    let output = (entry.func)(&ctx, &data, &params).map_err(to_js_error)?;
    Ok(output_value(output))
}
