//! The Katalyst thread pool.
//!
//! A dedicated rayon [`ThreadPool`] fed by a **bounded**
//! crossbeam-channel job queue. The pool is deliberately *not* built
//! on libuv (napi `AsyncTask`) or on a JS runtime's executor: those
//! pools are shared with unrelated I/O work. This pool exists so CPU
//! kernels get dedicated, sized, measurable threads.
//!
//! Semantics:
//! - **Backpressure:** `submit` uses `try_send` on the bounded queue.
//!   A full queue returns [`PoolError::QueueFull`] — work is never
//!   silently dropped and the queue never grows unboundedly. A single
//!   dispatcher thread moves jobs from the queue onto rayon workers,
//!   gated by a token per worker thread, so jobs visibly accumulate in
//!   the queue (and in [`Pool::stats`]) instead of hiding inside
//!   rayon's internal queue.
//! - **Cancellation:** cooperative. Every job carries a
//!   [`CancelToken`] (child of the pool-wide token); kernels check it
//!   at chunk boundaries. Cancelling a queued job means it completes
//!   as [`PoolError::Cancelled`] without running its kernel.
//! - **Panics:** every job body runs inside `catch_unwind`; a kernel
//!   panic becomes [`PoolError::Panicked`] and the pool keeps serving.
//! - **Shutdown:** [`Pool::shutdown`] with `drain = true` runs the
//!   queue to completion; with `drain = false` it cancels queued and
//!   running work (via the pool-wide token). Both return only once no
//!   job is running: the dispatcher reclaims every worker token before
//!   it exits, and is joined.
//! - **Stats are measured, never hardcoded:** counters are atomics
//!   incremented by the actual job lifecycle; queue depth is the real
//!   channel length; active is the number of jobs executing now.

use std::fmt;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread::JoinHandle;

use crossbeam_channel::{bounded, Receiver, Sender, TrySendError};

use crate::{
    ArrayData, CancelToken, JobContext, KernelError, KernelFn, KernelOutput, ProgressFn, Registry,
};

/// Pool sizing and behaviour knobs.
#[derive(Debug, Clone)]
pub struct PoolConfig {
    /// Number of rayon worker threads. `0` means "rayon default"
    /// (logical CPU count).
    pub threads: usize,
    /// Maximum number of jobs waiting in the queue. Submissions past
    /// this bound fail with [`PoolError::QueueFull`].
    pub queue_capacity: usize,
    /// Worker thread name prefix (`<name>-<index>`).
    pub thread_name: String,
    /// Worker stack size in bytes. `0` means the rayon default.
    pub stack_size: usize,
}

impl Default for PoolConfig {
    fn default() -> Self {
        Self {
            threads: 0,
            queue_capacity: 256,
            thread_name: "katalyst-worker".to_string(),
            stack_size: 0,
        }
    }
}

/// Errors returned by pool operations and job outcomes.
#[derive(Debug, Clone, PartialEq)]
pub enum PoolError {
    /// The bounded queue is full; the job was not accepted.
    QueueFull,
    /// The pool is shut down (or the job's result channel vanished).
    Closed,
    /// The kernel id/version is not in the registry.
    UnknownKernel { id: String, version: u32 },
    /// The kernel itself returned an error.
    Kernel(KernelError),
    /// The kernel panicked; the panic message is preserved and the
    /// pool survived.
    Panicked(String),
    /// The job was cancelled before or during execution.
    Cancelled,
}

impl fmt::Display for PoolError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            PoolError::QueueFull => write!(f, "pool queue is full"),
            PoolError::Closed => write!(f, "pool is closed"),
            PoolError::UnknownKernel { id, version } => {
                write!(f, "unknown kernel: {id} (version {version})")
            }
            PoolError::Kernel(e) => write!(f, "{e}"),
            PoolError::Panicked(msg) => write!(f, "kernel panicked: {msg}"),
            PoolError::Cancelled => write!(f, "job cancelled"),
        }
    }
}

impl std::error::Error for PoolError {}

impl From<KernelError> for PoolError {
    fn from(err: KernelError) -> Self {
        match err {
            KernelError::UnknownKernel { id, version } => PoolError::UnknownKernel { id, version },
            KernelError::Cancelled => PoolError::Cancelled,
            other => PoolError::Kernel(other),
        }
    }
}

/// A point-in-time snapshot of the pool's measured counters.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PoolStats {
    /// Configured worker threads (rayon default resolved at build).
    pub threads: usize,
    /// Jobs currently waiting in the bounded queue.
    pub queue_depth: usize,
    /// Jobs executing on a worker right now.
    pub active: u64,
    /// Jobs accepted since pool creation.
    pub submitted: u64,
    /// Jobs that completed with a value.
    pub completed: u64,
    /// Jobs that failed (kernel error or panic).
    pub failed: u64,
    /// Jobs cancelled before or during execution.
    pub cancelled: u64,
}

#[derive(Debug, Default)]
struct Counters {
    submitted: AtomicU64,
    completed: AtomicU64,
    failed: AtomicU64,
    cancelled: AtomicU64,
    active: AtomicU64,
}

/// The result of one job.
pub type JobOutcome = Result<KernelOutput, PoolError>;

struct Job {
    func: KernelFn,
    data: ArrayData,
    params: crate::KernelParams,
    ctx: JobContext,
    result_tx: Sender<JobOutcome>,
}

/// Handle to a submitted job: cancel it, or wait for its outcome.
pub struct JobHandle {
    id: u64,
    cancel: Arc<CancelToken>,
    result_rx: Receiver<JobOutcome>,
}

impl JobHandle {
    pub fn id(&self) -> u64 {
        self.id
    }

    /// Request cooperative cancellation. A queued job will complete
    /// as cancelled without running; a running job stops at its next
    /// chunk boundary.
    pub fn cancel(&self) {
        self.cancel.cancel();
    }

    pub fn is_cancelled(&self) -> bool {
        self.cancel.is_cancelled()
    }

    /// Block until the job completes and return its outcome. If the
    /// pool is dropped without completing the job, this returns
    /// [`PoolError::Closed`] rather than hanging.
    pub fn wait(self) -> JobOutcome {
        self.result_rx.recv().map_err(|_| PoolError::Closed)?
    }
}

impl fmt::Debug for JobHandle {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("JobHandle").field("id", &self.id).finish()
    }
}

/// A dedicated rayon thread pool fed by a bounded queue. See the
/// module docs for the semantics.
pub struct Pool {
    config: PoolConfig,
    registry: Arc<Registry>,
    sender: Mutex<Option<Sender<Job>>>,
    counters: Arc<Counters>,
    closed: AtomicBool,
    cancel_all: Arc<CancelToken>,
    dispatcher: Mutex<Option<JoinHandle<()>>>,
    rayon: Mutex<Option<Arc<rayon::ThreadPool>>>,
    next_id: AtomicU64,
}

impl Pool {
    /// Build a pool over the process-wide built-in registry.
    pub fn new(config: PoolConfig) -> Result<Arc<Self>, PoolError> {
        Self::with_registry(config, Arc::new(Registry::builtins()))
    }

    /// Build a pool over a caller-supplied registry (used by tests to
    /// register test-only kernels, and by embedders with extra
    /// kernels).
    pub fn with_registry(
        config: PoolConfig,
        registry: Arc<Registry>,
    ) -> Result<Arc<Self>, PoolError> {
        let threads = if config.threads == 0 {
            std::thread::available_parallelism()
                .map(|n| n.get())
                .unwrap_or(4)
        } else {
            config.threads
        };
        let mut builder = rayon::ThreadPoolBuilder::new()
            .num_threads(threads)
            .thread_name({
                let prefix = config.thread_name.clone();
                move |i| format!("{prefix}-{i}")
            })
            .panic_handler(|_| {
                // Job bodies run inside catch_unwind, so a panic
                // reaching rayon has already been converted into a
                // PoolError::Panicked. Swallow the duplicate report.
            });
        if config.stack_size > 0 {
            builder = builder.stack_size(config.stack_size);
        }
        let rayon_pool = Arc::new(builder.build().map_err(|e| {
            PoolError::Kernel(KernelError::InvalidInput {
                kernel: "pool".to_string(),
                message: format!("failed to build rayon pool: {e}"),
            })
        })?);

        let (job_tx, job_rx) = bounded::<Job>(config.queue_capacity);
        // One token per worker thread gates the dispatcher, so queued
        // jobs stay in the bounded channel until a worker is free.
        let (token_tx, token_rx) = bounded::<()>(threads);
        for _ in 0..threads {
            let _ = token_tx.try_send(());
        }

        let counters = Arc::new(Counters::default());
        let cancel_all = CancelToken::new();

        let dispatcher = {
            let rayon_pool = Arc::clone(&rayon_pool);
            let counters = Arc::clone(&counters);
            let cancel_all = Arc::clone(&cancel_all);
            std::thread::Builder::new()
                .name("katalyst-dispatch".to_string())
                .spawn(move || {
                    dispatcher_loop(
                        job_rx,
                        token_rx,
                        token_tx,
                        rayon_pool,
                        counters,
                        cancel_all,
                        Arc::new(InFlight::new()),
                    );
                })
                .map_err(|e| {
                    PoolError::Kernel(KernelError::InvalidInput {
                        kernel: "pool".to_string(),
                        message: format!("failed to spawn dispatcher thread: {e}"),
                    })
                })?
        };

        Ok(Arc::new(Self {
            config: PoolConfig { threads, ..config },
            registry,
            sender: Mutex::new(Some(job_tx)),
            counters,
            closed: AtomicBool::new(false),
            cancel_all,
            dispatcher: Mutex::new(Some(dispatcher)),
            rayon: Mutex::new(Some(rayon_pool)),
            next_id: AtomicU64::new(1),
        }))
    }

    /// Submit a job. Fails fast (before enqueueing) on unknown kernels
    /// and on a full queue.
    pub fn submit(
        &self,
        kernel_id: &str,
        version: u32,
        data: ArrayData,
        params: crate::KernelParams,
        progress: Option<ProgressFn>,
    ) -> Result<JobHandle, PoolError> {
        if self.closed.load(Ordering::SeqCst) {
            return Err(PoolError::Closed);
        }
        let entry = self.registry.lookup(kernel_id, version)?;
        let (result_tx, result_rx) = bounded::<JobOutcome>(1);
        let cancel = CancelToken::child_of(&self.cancel_all);
        let job = Job {
            func: entry.func,
            data,
            params,
            ctx: JobContext {
                cancel: Arc::clone(&cancel),
                progress,
            },
            result_tx,
        };
        let guard = self.sender.lock().unwrap();
        let sender = guard.as_ref().ok_or(PoolError::Closed)?;
        match sender.try_send(job) {
            Ok(()) => {
                self.counters.submitted.fetch_add(1, Ordering::Relaxed);
                Ok(JobHandle {
                    id: self.next_id.fetch_add(1, Ordering::Relaxed),
                    cancel,
                    result_rx,
                })
            }
            Err(TrySendError::Full(_)) => Err(PoolError::QueueFull),
            Err(TrySendError::Disconnected(_)) => Err(PoolError::Closed),
        }
    }

    /// Submit and block until the job completes.
    pub fn run(
        &self,
        kernel_id: &str,
        version: u32,
        data: ArrayData,
        params: crate::KernelParams,
    ) -> JobOutcome {
        match self.submit(kernel_id, version, data, params, None) {
            Ok(handle) => handle.wait(),
            Err(e) => Err(e),
        }
    }

    /// Measured pool statistics. Nothing here is estimated or
    /// hardcoded: counters move only when jobs actually move.
    pub fn stats(&self) -> PoolStats {
        let queue_depth = self
            .sender
            .lock()
            .unwrap()
            .as_ref()
            .map(|s| s.len())
            .unwrap_or(0);
        PoolStats {
            threads: self.config.threads,
            queue_depth,
            active: self.counters.active.load(Ordering::Relaxed),
            submitted: self.counters.submitted.load(Ordering::Relaxed),
            completed: self.counters.completed.load(Ordering::Relaxed),
            failed: self.counters.failed.load(Ordering::Relaxed),
            cancelled: self.counters.cancelled.load(Ordering::Relaxed),
        }
    }

    pub fn is_closed(&self) -> bool {
        self.closed.load(Ordering::SeqCst)
    }

    /// Shut the pool down and wait for its jobs. Must not be called
    /// from inside one of this pool's own jobs.
    ///
    /// `drain = true`: queued jobs run to completion.
    /// `drain = false`: queued jobs complete as cancelled and running
    /// jobs are cancelled cooperatively (pool-wide token).
    ///
    /// Idempotent. After shutdown, `submit` returns
    /// [`PoolError::Closed`].
    pub fn shutdown(&self, drain: bool) {
        if !drain {
            self.cancel_all.cancel();
        }
        self.closed.store(true, Ordering::SeqCst);
        // Dropping the only job sender ends the dispatcher's receive
        // loop once the queue is empty (drain, or cancelled-drain
        // when `!drain` cancelled the pool token above: queued jobs
        // still stream through quickly as Cancelled). This sender
        // is sole-owned: `submit` borrows it under the mutex and
        // never clones it, so `take()` force-closes the queue — no
        // external `JobSender` clone can keep `job_rx` open and
        // hang `wait_until_zero` past this join.
        let _ = self.sender.lock().unwrap().take();
        if let Some(handle) = self.dispatcher.lock().unwrap().take() {
            let _ = handle.join();
        }
        // Signals the workers to exit; the dispatcher already waited for their jobs.
        let _ = self.rayon.lock().unwrap().take();
    }
}

impl Drop for Pool {
    fn drop(&mut self) {
        self.shutdown(true);
    }
}

/// Explicit count of jobs handed to rayon but not yet finished.
/// Shutdown waits on this, never on channel capacity: a token
/// return can be dropped (full channel, panic) while this counter
/// is decremented unconditionally by the guard below.
struct InFlight {
    count: Mutex<u64>,
    drained: Condvar,
}

impl InFlight {
    fn new() -> Self {
        Self {
            count: Mutex::new(0),
            drained: Condvar::new(),
        }
    }
    fn inc(&self) {
        *self.count.lock().unwrap() += 1;
    }
    fn dec(&self) {
        let mut count = self.count.lock().unwrap();
        // Saturating: a guard dropped without a matching `inc` (e.g.
        // spawn failure paths) must never underflow to u64::MAX and
        // hang `wait_until_zero` forever.
        *count = count.saturating_sub(1);
        if *count == 0 {
            self.drained.notify_all();
        }
    }
    fn wait_until_zero(&self) {
        let mut count = self.count.lock().unwrap();
        while *count > 0 {
            count = self.drained.wait(count).unwrap();
        }
    }
}

/// Returns the worker token and decrements the in-flight count on
/// drop — including when the job body panics past `catch_unwind`.
struct CompletionGuard {
    token_tx: Sender<()>,
    in_flight: Arc<InFlight>,
}

impl Drop for CompletionGuard {
    fn drop(&mut self) {
        // Decrement first and never block on the token return: the
        // counter is the authoritative shutdown signal
        // (`wait_until_zero`). A blocking send could park here
        // forever once the dispatcher has left its recv loop (no
        // receiver drains the channel), wedging shutdown.
        self.in_flight.dec();
        let _ = self.token_tx.try_send(());
    }
}

fn dispatcher_loop(
    job_rx: Receiver<Job>,
    token_rx: Receiver<()>,
    token_tx: Sender<()>,
    rayon_pool: Arc<rayon::ThreadPool>,
    counters: Arc<Counters>,
    cancel_all: Arc<CancelToken>,
    in_flight: Arc<InFlight>,
) {
    while let Ok(job) = job_rx.recv() {
        if token_rx.recv().is_err() {
            let _ = job.result_tx.send(Err(PoolError::Cancelled));
            continue;
        }
        in_flight.inc();
        let guard = CompletionGuard {
            token_tx: token_tx.clone(),
            in_flight: Arc::clone(&in_flight),
        };
        let counters = Arc::clone(&counters);
        let cancel_all = Arc::clone(&cancel_all);
        // `run_job` sends the result before returning; dropping the
        // guard explicitly LAST (not via variable drop order) keeps
        // the in-flight decrement after result delivery and after
        // any future cleanup added above it. If `spawn` panics, the
        // closure is dropped during unwind: the guard decrements
        // (saturating) and `result_tx` drops, so the waiter gets
        // `PoolError::Closed` instead of hanging.
        let _ = catch_unwind(AssertUnwindSafe(|| {
            rayon_pool.spawn(move || {
                run_job(job, &counters, &cancel_all);
                drop(guard);
            });
        }));
    }
    in_flight.wait_until_zero();
}

fn run_job(job: Job, counters: &Counters, cancel_all: &CancelToken) {
    if job.ctx.is_cancelled() || cancel_all.is_cancelled() {
        counters.cancelled.fetch_add(1, Ordering::Relaxed);
        let _ = job.result_tx.send(Err(PoolError::Cancelled));
        return;
    }
    counters.active.fetch_add(1, Ordering::Relaxed);
    let func = job.func;
    let outcome = catch_unwind(AssertUnwindSafe(|| func(&job.ctx, &job.data, &job.params)));
    counters.active.fetch_sub(1, Ordering::Relaxed);
    let mapped = match outcome {
        Ok(Ok(value)) => {
            counters.completed.fetch_add(1, Ordering::Relaxed);
            Ok(value)
        }
        Ok(Err(KernelError::Cancelled)) => {
            counters.cancelled.fetch_add(1, Ordering::Relaxed);
            Err(PoolError::Cancelled)
        }
        Ok(Err(e)) => {
            counters.failed.fetch_add(1, Ordering::Relaxed);
            Err(PoolError::Kernel(e))
        }
        Err(panic_payload) => {
            counters.failed.fetch_add(1, Ordering::Relaxed);
            Err(PoolError::Panicked(panic_message(&panic_payload)))
        }
    };
    let _ = job.result_tx.send(mapped);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn completion_guard_never_blocks_on_token_return() {
        // Channel full and never drained (dispatcher gone): drop
        // must still decrement the counter and return promptly.
        let (token_tx, _token_rx) = bounded::<()>(1);
        token_tx.try_send(()).unwrap();
        let in_flight = Arc::new(InFlight::new());
        in_flight.inc();
        let guard = CompletionGuard {
            token_tx,
            in_flight: Arc::clone(&in_flight),
        };
        drop(guard);
        assert_eq!(*in_flight.count.lock().unwrap(), 0);
    }

    #[test]
    fn wait_until_zero_wakes_when_dec_reaches_zero() {
        // Regression: without notify_all on dec-to-zero, this waiter
        // would block forever and shutdown would hang.
        let in_flight = Arc::new(InFlight::new());
        in_flight.inc();
        let (tx, rx) = std::sync::mpsc::channel();
        let waiter = Arc::clone(&in_flight);
        let thread = std::thread::spawn(move || {
            waiter.wait_until_zero();
            let _ = tx.send(());
        });
        std::thread::sleep(std::time::Duration::from_millis(50));
        assert!(rx.try_recv().is_err(), "waiter must block while count > 0");
        in_flight.dec();
        rx.recv_timeout(std::time::Duration::from_secs(2))
            .expect("dec to zero must wake wait_until_zero");
        thread.join().unwrap();
    }

    #[test]
    fn in_flight_dec_saturates_at_zero() {
        // A decrement without a matching increment must not underflow
        // to u64::MAX (which would hang wait_until_zero on shutdown).
        let in_flight = InFlight::new();
        in_flight.dec();
        assert_eq!(*in_flight.count.lock().unwrap(), 0);
        in_flight.wait_until_zero();
    }
}

fn panic_message(payload: &Box<dyn std::any::Any + Send>) -> String {
    if let Some(s) = payload.downcast_ref::<&str>() {
        (*s).to_string()
    } else if let Some(s) = payload.downcast_ref::<String>() {
        s.clone()
    } else {
        "unknown panic".to_string()
    }
}
