//! napi-rs v3 bindings for the Katalyst multithreading core.
//!
//! Exposes one class, [`KatalystPool`], a per-Env handle onto the
//! pure-Rust `katalyst-kernels` pool.
//!
//! Discipline:
//! - No `Env` is ever cached: an `Env` is used only inside the call
//!   that received it. The pool lives in Rust behind an `Arc`; JS
//!   instances are handles, not owners of JS-runtime state.
//! - Payloads cross the boundary exactly once per batch: a typed
//!   array is copied into an owned `Vec` synchronously in `submit`
//!   (on the JS thread, before the async task exists), and the result
//!   `Vec` is copied into a fresh typed array in `resolve`.
//! - Progress callbacks cross via a ThreadsafeFunction built on the
//!   JS thread. Every in-flight callback is registered in an abort
//!   set and aborted when its job settles, when the pool closes, or
//!   when the Env is torn down — the constructor registers an env
//!   cleanup hook that aborts all live callbacks and shuts the pool
//!   down, so no Rust thread calls into a dead Env.
//! - `submit` never throws synchronously for job-level failures:
//!   every failure rejects the returned promise with a typed message
//!   prefix — `QueueFull:`, `Closed:`, `UnknownKernel:`,
//!   `InvalidParams:`, `Cancelled:`, `Panicked:`, `Kernel:`.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use katalyst_kernels::pool::{Pool, PoolConfig, PoolError};
use katalyst_kernels::{
    ArrayData, KernelError, KernelOutput, KernelParams, PhysicsParams, ProgressFn, Scalar,
};
use napi::bindgen_prelude::BigInt;
use napi::bindgen_prelude::*;
use napi::threadsafe_function::ThreadsafeFunctionCallMode;
use napi::Env;
use napi_derive::napi;

/// Constructor options for [`KatalystPool`].
#[napi(object)]
pub struct KatalystPoolOptions {
    /// Worker threads. Omit or 0 for the logical CPU count.
    pub threads: Option<u32>,
    /// Bounded queue capacity; submissions past it reject with
    /// `QueueFull`. Omit for the Rust default (256).
    pub queue_capacity: Option<u32>,
}

/// Per-call options for [`KatalystPool::submit`].
#[napi(object)]
pub struct SubmitOptions<'a> {
    /// Kernel version. Defaults to 1.
    pub version: Option<u32>,
    /// Kernel parameters: `[]` (none), `[x]`, or `[x, y]`, matching
    /// the kernel's typed parameter shape.
    pub params: Option<Vec<f64>>,
    /// Progress callback, invoked with a fraction in `0..=1` as the
    /// kernel crosses chunk boundaries.
    pub on_progress: Option<Function<'a, f64, ()>>,
}

/// A point-in-time snapshot of the pool's measured counters.
/// Nothing here is estimated: counters move only when jobs move.
#[napi(object)]
pub struct KatalystPoolStats {
    pub threads: u32,
    pub queue_depth: u32,
    pub active: i64,
    pub submitted: i64,
    pub completed: i64,
    pub failed: i64,
    pub cancelled: i64,
}

type AbortFn = Box<dyn FnOnce() + Send + Sync>;

/// State shared by the JS handle, in-flight submit tasks and the
/// env cleanup hook.
struct PoolShared {
    pool: Arc<Pool>,
    /// Release closures for live progress ThreadsafeFunctions, keyed by
    /// a per-pool callback id.
    aborters: Mutex<HashMap<u64, AbortFn>>,
    next_callback_id: AtomicU64,
}

impl PoolShared {
    fn abort_all(&self) {
        let fns: Vec<AbortFn> = self
            .aborters
            .lock()
            .unwrap()
            .drain()
            .map(|(_, f)| f)
            .collect();
        for f in fns {
            f();
        }
    }

    fn abort_one(&self, id: u64) {
        if let Some(f) = self.aborters.lock().unwrap().remove(&id) {
            f();
        }
    }
}

fn to_napi_error(err: &PoolError) -> napi::Error {
    let prefix = match err {
        PoolError::QueueFull => "QueueFull",
        PoolError::Closed => "Closed",
        PoolError::UnknownKernel { .. } => "UnknownKernel",
        PoolError::Panicked(_) => "Panicked",
        PoolError::Cancelled => "Cancelled",
        PoolError::Kernel(k) => match k {
            KernelError::UnknownKernel { .. } => "UnknownKernel",
            KernelError::Cancelled => "Cancelled",
            KernelError::InvalidParams { .. } => "InvalidParams",
            KernelError::InvalidInput { .. } => "InvalidInput",
            KernelError::TypeMismatch { .. } => "TypeMismatch",
        },
    };
    napi::Error::new(Status::GenericFailure, format!("{prefix}: {err}"))
}

fn parse_params(kernel_id: &str, raw: Option<&[f64]>) -> Result<KernelParams> {
    // The physics kernel takes an 11-number parameter record
    // (SPE-46326); every other kernel takes 0, 1 or 2.
    if kernel_id == "physics.integrate" {
        return match raw {
            Some([dt, steps, gravity, damping, attractor, cx, cy, cz, lo, hi, restitution]) => {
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
            other => Err(napi::Error::new(
                Status::InvalidArg,
                format!(
                    "InvalidParams: kernel {kernel_id}: expected exactly 11 numeric parameters, got {}",
                    other.map_or(0, <[f64]>::len)
                ),
            )),
        };
    }
    match raw {
        None | Some([]) => Ok(KernelParams::None),
        Some([x]) => Ok(KernelParams::One(*x)),
        Some([x, y]) => Ok(KernelParams::Two(*x, *y)),
        Some(xs) => Err(napi::Error::new(
            Status::InvalidArg,
            format!(
                "InvalidParams: kernel {kernel_id}: expected 0, 1 or 2 numeric parameters, got {}",
                xs.len()
            ),
        )),
    }
}

fn output_to_js(output: KernelOutput) -> Either4<Float64Array, Int32Array, f64, BigInt> {
    match output {
        KernelOutput::Array(ArrayData::F64(v)) => Either4::A(Float64Array::new(v)),
        KernelOutput::Array(ArrayData::I32(v)) => Either4::B(Int32Array::new(v)),
        KernelOutput::Scalar(Scalar::F64(x)) => Either4::C(x),
        KernelOutput::Scalar(Scalar::I32(x)) => Either4::C(f64::from(x)),
        // i64 reduce results (integer sums/products) keep full
        // precision as a JS BigInt rather than rounding through f64.
        KernelOutput::Scalar(Scalar::I64(x)) => Either4::D(BigInt::from(x)),
    }
}

/// The async unit of work behind `submit`: enqueue on the Rust pool
/// and block (on a libuv worker thread, via AsyncTask) until the job
/// settles.
pub struct SubmitTask {
    shared: Arc<PoolShared>,
    kernel_id: String,
    version: u32,
    data: ArrayData,
    raw_params: Option<Vec<f64>>,
    progress: Option<ProgressFn>,
    callback_id: Option<u64>,
}

impl SubmitTask {
    fn settle(&self) {
        if let Some(id) = self.callback_id {
            self.shared.abort_one(id);
        }
    }
}

impl Task for SubmitTask {
    type Output = KernelOutput;
    type JsValue = Either4<Float64Array, Int32Array, f64, BigInt>;

    fn compute(&mut self) -> Result<Self::Output> {
        let params = parse_params(&self.kernel_id, self.raw_params.as_deref())?;
        let data = std::mem::replace(&mut self.data, ArrayData::F64(Vec::new()));
        let handle = self
            .shared
            .pool
            .submit(
                &self.kernel_id,
                self.version,
                data,
                params,
                self.progress.clone(),
            )
            .map_err(|e| to_napi_error(&e))?;
        handle.wait().map_err(|e| to_napi_error(&e))
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        self.settle();
        Ok(output_to_js(output))
    }

    fn reject(&mut self, _env: Env, err: napi::Error) -> Result<Self::JsValue> {
        self.settle();
        Err(err)
    }
}

/// A handle onto a Katalyst multithreading pool. Construct one per
/// environment; call `close()` when done (the env cleanup hook is
/// the backstop, not the plan).
#[napi]
pub struct KatalystPool {
    shared: Arc<PoolShared>,
}

#[napi]
impl KatalystPool {
    #[napi(constructor)]
    pub fn new(env: Env, options: Option<KatalystPoolOptions>) -> Result<Self> {
        let mut config = PoolConfig::default();
        if let Some(opts) = options {
            if let Some(t) = opts.threads {
                config.threads = t as usize;
            }
            if let Some(q) = opts.queue_capacity {
                config.queue_capacity = q as usize;
            }
        }
        let pool = Pool::new(config).map_err(|e| to_napi_error(&e))?;
        let shared = Arc::new(PoolShared {
            pool,
            aborters: Mutex::new(HashMap::new()),
            next_callback_id: AtomicU64::new(1),
        });
        // Env teardown backstop: release live progress callbacks and
        // cancel pool work so no Rust thread calls into a dead Env
        // and no pool thread outlives the environment. The returned
        // handle carries no Drop side effect in napi 3.17 — the
        // registration itself lives exactly as long as the Env (napi
        // leaks the hook's data box by design), so the handle is
        // simply allowed to go out of scope.
        let _hook = env.add_env_cleanup_hook(Arc::clone(&shared), |shared: Arc<PoolShared>| {
            shared.abort_all();
            shared.pool.shutdown(false);
        })?;
        Ok(Self { shared })
    }

    /// Submit a kernel job. Resolves with a fresh typed array (map /
    /// filter / sort kernels), a number (f64 / i32 reduce kernels) or
    /// a BigInt (i64 reduce kernels). Rejects with a typed-prefix
    /// error: `QueueFull`, `Closed`, `UnknownKernel`,
    /// `InvalidParams`, `Cancelled`, `Panicked`, `Kernel`.
    #[napi]
    pub fn submit(
        &self,
        kernel_id: String,
        data: Either<Float64Array, Int32Array>,
        options: Option<SubmitOptions<'_>>,
    ) -> Result<AsyncTask<SubmitTask>> {
        // Copy the payload into owned Rust memory NOW, synchronously
        // on the JS thread: the typed array view is only valid for
        // this call, the job runs later on pool threads.
        let data = match data {
            Either::A(a) => ArrayData::F64(a.as_ref().to_vec()),
            Either::B(b) => ArrayData::I32(b.as_ref().to_vec()),
        };
        let mut options = options;
        let version = options.as_ref().and_then(|o| o.version).unwrap_or(1);
        let raw_params = options.as_mut().and_then(|o| o.params.take());
        let on_progress = options.as_mut().and_then(|o| o.on_progress.take());

        let mut callback_id = None;
        let mut progress: Option<ProgressFn> = None;
        if let Some(cb) = on_progress {
            let tsfn = cb
                .build_threadsafe_function::<f64>()
                .callee_handled::<false>()
                .build()?;
            let tsfn = Arc::new(Mutex::new(Some(tsfn)));
            let id = self.shared.next_callback_id.fetch_add(1, Ordering::Relaxed);
            let release_tsfn = Arc::clone(&tsfn);
            self.shared.aborters.lock().unwrap().insert(
                id,
                Box::new(move || {
                    // napi 3.17 releases a ThreadsafeFunction when its
                    // last reference drops (abort() is deprecated):
                    // taking it out of the slot and dropping it is
                    // the release.
                    if let Some(t) = release_tsfn.lock().unwrap().take() {
                        drop(t);
                    }
                }),
            );
            callback_id = Some(id);
            // Pool threads report chunk completions concurrently, so
            // raw reports can arrive out of order (a 0.99 report can
            // land after the final 1.0). The JS-visible contract is a
            // monotonic sequence ending at exactly 1.0, so the
            // binding forwards only strictly increasing fractions
            // (f32 bit order matches value order on [0, 1]).
            let max_forwarded = Arc::new(AtomicU32::new(0));
            progress = Some(Arc::new(move |fraction: f32| {
                let bits = fraction.to_bits();
                if max_forwarded.fetch_max(bits, Ordering::Relaxed) < bits {
                    if let Some(t) = tsfn.lock().unwrap().as_ref() {
                        let _ =
                            t.call(f64::from(fraction), ThreadsafeFunctionCallMode::NonBlocking);
                    }
                }
            }));
        }

        Ok(AsyncTask::new(SubmitTask {
            shared: Arc::clone(&self.shared),
            kernel_id,
            version,
            data,
            raw_params,
            progress,
            callback_id,
        }))
    }

    /// Measured pool statistics. Counters move only when jobs move.
    #[napi]
    pub fn stats(&self) -> KatalystPoolStats {
        let s = self.shared.pool.stats();
        KatalystPoolStats {
            threads: s.threads as u32,
            queue_depth: s.queue_depth as u32,
            active: s.active as i64,
            submitted: s.submitted as i64,
            completed: s.completed as i64,
            failed: s.failed as i64,
            cancelled: s.cancelled as i64,
        }
    }

    /// Shut the pool down. `drain = true` runs queued jobs to
    /// completion; otherwise queued jobs are cancelled and running
    /// jobs stop at their next chunk boundary. Idempotent; later
    /// `submit` calls reject with `Closed`.
    #[napi]
    pub fn close(&self, drain: Option<bool>) {
        self.shared.abort_all();
        self.shared.pool.shutdown(drain.unwrap_or(false));
    }
}
