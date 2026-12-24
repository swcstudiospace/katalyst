//! Integration tests for the Katalyst pool: backpressure,
//! cancellation, panic conversion, shutdown semantics and measured
//! stats. Uses a test-only `test.sleep` kernel registered into a
//! custom registry.

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use katalyst_kernels::pool::{Pool, PoolConfig, PoolError};
use katalyst_kernels::{
    ArrayData, DType, JobContext, KernelEntry, KernelError, KernelKind, KernelOutput, KernelParams,
    Registry,
};

fn sleep_kernel(
    ctx: &JobContext,
    data: &ArrayData,
    params: &KernelParams,
) -> Result<KernelOutput, KernelError> {
    let ms = params.one("test.sleep")? as u64;
    let start = Instant::now();
    while start.elapsed() < Duration::from_millis(ms) {
        if ctx.is_cancelled() {
            return Err(KernelError::Cancelled);
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    Ok(KernelOutput::Array(data.clone()))
}

fn test_registry() -> Arc<Registry> {
    let mut registry = Registry::builtins();
    registry.register(KernelEntry {
        id: "test.sleep",
        version: 1,
        kind: KernelKind::Debug,
        inputs: &[DType::F64, DType::I32],
        description: "Test-only kernel: sleeps for the given milliseconds, checking cancellation.",
        func: sleep_kernel,
    });
    Arc::new(registry)
}

fn test_pool(threads: usize, queue_capacity: usize) -> Arc<Pool> {
    Pool::with_registry(
        PoolConfig {
            threads,
            queue_capacity,
            ..PoolConfig::default()
        },
        test_registry(),
    )
    .unwrap()
}

fn f64_data(values: &[f64]) -> ArrayData {
    ArrayData::F64(values.to_vec())
}

#[test]
fn concurrent_jobs_all_correct() {
    let pool = test_pool(4, 64);
    let mut handles = Vec::new();
    for i in 0..64 {
        let base = i as f64;
        handles.push(
            pool.submit(
                "map.square",
                1,
                f64_data(&[base, base + 1.0]),
                KernelParams::None,
                None,
            )
            .unwrap(),
        );
    }
    for (i, handle) in handles.into_iter().enumerate() {
        let base = i as f64;
        let out = handle.wait().unwrap();
        assert_eq!(
            out,
            KernelOutput::Array(ArrayData::F64(vec![
                base * base,
                (base + 1.0) * (base + 1.0)
            ])),
            "job {i}"
        );
    }
    let stats = pool.stats();
    assert_eq!(stats.submitted, 64);
    assert_eq!(stats.completed, 64);
    assert_eq!(stats.failed, 0);
    assert_eq!(stats.active, 0);
    pool.shutdown(true);
}

#[test]
fn queue_full_surfaces_as_typed_error() {
    let pool = test_pool(1, 2);
    let mut handles = Vec::new();
    let mut full_at = None;
    for attempt in 0..10 {
        match pool.submit(
            "test.sleep",
            1,
            f64_data(&[1.0]),
            KernelParams::One(800.0),
            None,
        ) {
            Ok(h) => handles.push(h),
            Err(PoolError::QueueFull) => {
                full_at = Some(attempt);
                break;
            }
            Err(e) => panic!("unexpected error: {e}"),
        }
    }
    let full_at =
        full_at.expect("queue must fill: submissions are bounded, never silently dropped");
    // Accepted-before-full is scheduling-dependent: at minimum the
    // channel capacity alone (2, dispatcher not yet scheduled); at
    // most 1 running + 1 held by the dispatcher + 2 in the channel.
    // The invariant under test: QueueFull always arrives, and accepted
    // work never exceeds threads + 1 + queue_capacity.
    assert!(
        (2..=4).contains(&full_at),
        "QueueFull after {full_at} accepted jobs"
    );
    pool.shutdown(false);
    for handle in handles {
        // Drained by cancellation: each handle resolves, none hangs.
        let _ = handle.wait();
    }
}

#[test]
fn cancelling_a_queued_job_skips_execution() {
    let pool = test_pool(1, 16);
    let running = pool
        .submit(
            "test.sleep",
            1,
            f64_data(&[1.0]),
            KernelParams::One(2000.0),
            None,
        )
        .unwrap();
    let queued = pool
        .submit(
            "test.sleep",
            1,
            f64_data(&[2.0]),
            KernelParams::One(10.0),
            None,
        )
        .unwrap();
    // Cancel BOTH handles before waiting on either: waiting on the
    // queued job first blocks until the running job finishes (the
    // single worker is busy), so it would complete normally and the
    // second assertion could never hold.
    queued.cancel();
    running.cancel();
    assert_eq!(queued.wait(), Err(PoolError::Cancelled));
    assert_eq!(running.wait(), Err(PoolError::Cancelled));
    pool.shutdown(true);
}

#[test]
fn cancelling_a_running_job_stops_it_promptly() {
    let pool = test_pool(1, 16);
    let handle = pool
        .submit(
            "test.sleep",
            1,
            f64_data(&[1.0]),
            KernelParams::One(5000.0),
            None,
        )
        .unwrap();
    std::thread::sleep(Duration::from_millis(150));
    let start = Instant::now();
    handle.cancel();
    let out = handle.wait();
    assert_eq!(out, Err(PoolError::Cancelled));
    assert!(
        start.elapsed() < Duration::from_millis(2500),
        "cancellation took {:?}",
        start.elapsed()
    );
    pool.shutdown(true);
}

#[test]
fn panic_becomes_error_and_pool_survives() {
    let pool = test_pool(2, 16);
    let out = pool.run("debug.panic", 1, f64_data(&[1.0]), KernelParams::None);
    match out {
        Err(PoolError::Panicked(msg)) => {
            assert!(
                msg.contains("debug.panic"),
                "panic message preserved: {msg}"
            );
        }
        other => panic!("expected Panicked, got {other:?}"),
    }
    // The pool is still alive and correct afterwards.
    let out = pool
        .run("map.square", 1, f64_data(&[3.0]), KernelParams::None)
        .unwrap();
    assert_eq!(out, KernelOutput::Array(ArrayData::F64(vec![9.0])));
    let stats = pool.stats();
    assert_eq!(stats.failed, 1);
    assert_eq!(stats.completed, 1);
    pool.shutdown(true);
}

#[test]
fn unknown_kernel_fails_fast_at_submit() {
    let pool = test_pool(1, 4);
    let err = pool
        .submit("map.nope", 1, f64_data(&[1.0]), KernelParams::None, None)
        .unwrap_err();
    assert_eq!(
        err,
        PoolError::UnknownKernel {
            id: "map.nope".to_string(),
            version: 1
        }
    );
    assert_eq!(pool.stats().submitted, 0, "rejected jobs are not counted");
    pool.shutdown(true);
}

#[test]
fn shutdown_drain_completes_queued_work() {
    let pool = test_pool(2, 16);
    let mut handles = Vec::new();
    for i in 0..4 {
        handles.push(
            pool.submit(
                "map.square",
                1,
                f64_data(&[i as f64]),
                KernelParams::None,
                None,
            )
            .unwrap(),
        );
    }
    pool.shutdown(true);
    for (i, handle) in handles.into_iter().enumerate() {
        let out = handle.wait().unwrap();
        assert_eq!(
            out,
            KernelOutput::Array(ArrayData::F64(vec![(i as f64) * (i as f64)]))
        );
    }
    let err = pool
        .submit("map.square", 1, f64_data(&[1.0]), KernelParams::None, None)
        .unwrap_err();
    assert_eq!(err, PoolError::Closed);
}

#[test]
fn shutdown_cancel_completes_queued_jobs_as_cancelled() {
    let pool = test_pool(1, 16);
    let running = pool
        .submit(
            "test.sleep",
            1,
            f64_data(&[1.0]),
            KernelParams::One(3000.0),
            None,
        )
        .unwrap();
    let queued_a = pool
        .submit("map.square", 1, f64_data(&[2.0]), KernelParams::None, None)
        .unwrap();
    let queued_b = pool
        .submit("map.square", 1, f64_data(&[3.0]), KernelParams::None, None)
        .unwrap();
    // Give the first job a moment to start so the others are queued.
    std::thread::sleep(Duration::from_millis(100));
    pool.shutdown(false);
    assert_eq!(queued_a.wait(), Err(PoolError::Cancelled));
    assert_eq!(queued_b.wait(), Err(PoolError::Cancelled));
    assert_eq!(running.wait(), Err(PoolError::Cancelled));
    assert!(pool.stats().cancelled >= 3);
}

#[test]
fn shutdown_returns_only_after_in_flight_jobs_finish() {
    let pool = test_pool(2, 16);
    let handle = pool
        .submit(
            "test.sleep",
            1,
            f64_data(&[1.0]),
            KernelParams::One(200.0),
            None,
        )
        .unwrap();
    let start = Instant::now();
    pool.shutdown(true);
    // Not just eventual completion: shutdown itself waited out the
    // 200ms job (the InFlight count reached zero before it returned).
    assert!(
        start.elapsed() >= Duration::from_millis(150),
        "shutdown returned after {:?}, before the in-flight job finished",
        start.elapsed()
    );
    let stats = pool.stats();
    assert_eq!(stats.completed, 1);
    assert_eq!(stats.active, 0);
    handle.wait().unwrap();
}

#[test]
fn shutdown_false_cancels_running_and_queued_beyond_workers() {
    // 1 worker, 1 running + 3 queued: shutdown(false) must close the
    // queue explicitly (sole-owned sender dropped, pool token
    // cancelled), return promptly, and settle every handle.
    let pool = test_pool(1, 16);
    let running = pool
        .submit("test.sleep", 1, f64_data(&[1.0]), KernelParams::One(3000.0), None)
        .unwrap();
    let mut queued = Vec::new();
    for i in 0..3 {
        queued.push(
            pool.submit(
                "map.square",
                1,
                f64_data(&[i as f64]),
                KernelParams::None,
                None,
            )
            .unwrap(),
        );
    }
    std::thread::sleep(Duration::from_millis(100));
    let start = Instant::now();
    pool.shutdown(false);
    assert!(
        start.elapsed() < Duration::from_millis(2000),
        "shutdown(false) hung for {:?}",
        start.elapsed()
    );
    assert_eq!(running.wait(), Err(PoolError::Cancelled));
    for handle in queued {
        assert_eq!(handle.wait(), Err(PoolError::Cancelled));
    }
}

#[test]
fn shutdown_drain_runs_more_queued_jobs_than_workers() {
    let pool = test_pool(1, 16);
    let mut handles = Vec::new();
    for i in 0..4 {
        handles.push(
            pool.submit(
                "map.square",
                1,
                f64_data(&[i as f64]),
                KernelParams::None,
                None,
            )
            .unwrap(),
        );
    }
    pool.shutdown(true);
    for (i, handle) in handles.into_iter().enumerate() {
        let out = handle.wait().unwrap();
        assert_eq!(
            out,
            KernelOutput::Array(ArrayData::F64(vec![(i as f64) * (i as f64)]))
        );
    }
}

#[test]
fn stats_are_measured_not_hardcoded() {
    let pool = test_pool(2, 16);
    let s0 = pool.stats();
    assert_eq!(s0.submitted, 0);
    assert_eq!(s0.completed, 0);
    assert_eq!(s0.threads, 2);

    for _ in 0..3 {
        pool.run("map.square", 1, f64_data(&[2.0]), KernelParams::None)
            .unwrap();
    }
    let _ = pool.run("debug.panic", 1, f64_data(&[1.0]), KernelParams::None);
    let handle = pool
        .submit(
            "test.sleep",
            1,
            f64_data(&[1.0]),
            KernelParams::One(2000.0),
            None,
        )
        .unwrap();
    handle.cancel();
    let _ = handle.wait();

    let s = pool.stats();
    assert_eq!(s.submitted, 5);
    assert_eq!(s.completed, 3);
    assert_eq!(s.failed, 1);
    assert_eq!(s.cancelled, 1);
    assert_eq!(s.active, 0);
    assert_eq!(s.queue_depth, 0);
    pool.shutdown(true);
}

#[test]
fn progress_callback_reports_fractions() {
    let pool = test_pool(2, 16);
    let fractions = Arc::new(Mutex::new(Vec::<f32>::new()));
    let sink = Arc::clone(&fractions);
    let data: Vec<f64> = (0..1_000_000).map(|i| i as f64).collect();
    let handle = pool
        .submit(
            "map.square",
            1,
            ArrayData::F64(data),
            KernelParams::None,
            Some(Arc::new(move |f| sink.lock().unwrap().push(f))),
        )
        .unwrap();
    handle.wait().unwrap();
    let fractions = fractions.lock().unwrap();
    assert!(!fractions.is_empty(), "progress must be reported");
    assert!(fractions.iter().all(|f| (0.0..=1.0).contains(f)));
    assert_eq!(*fractions.last().unwrap(), 1.0);
    pool.shutdown(true);
}
