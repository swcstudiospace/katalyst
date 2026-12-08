//! Criterion benchmarks: end-to-end pool behaviour (SPE-46114).
//!
//! - `pool/map.square/threads-N`: full submit -> queue -> dispatch ->
//!   kernel -> result round trip at 1/2/4/8 worker threads. The
//!   thread-scaling of this series is the honesty check that the
//!   parallel path is genuinely parallel.
//! - `pool/dispatch-overhead`: a 1-element job isolates the fixed
//!   dispatch cost (queue + wake + result channel) per thread count.
//! - `pool-crossover/map.square`: fine-grained sizes whose medians,
//!   compared against the `sequential/map.square` series in the
//!   kernels benches, give the payload size below which sequential
//!   execution beats pool dispatch.

use std::hint::black_box;
use std::time::Duration;

use criterion::{criterion_group, criterion_main, BatchSize, BenchmarkId, Criterion, Throughput};
use katalyst_kernels::pool::{Pool, PoolConfig};
use katalyst_kernels::{ArrayData, KernelParams};

/// Deterministic pseudo-random data (LCG), same input every run.
fn make_f64(n: usize) -> Vec<f64> {
    let mut state = 0x9E37_79B9_7F4A_7C15u64;
    (0..n)
        .map(|_| {
            state = state
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            ((state >> 11) as f64) / ((1u64 << 53) as f64) * 2000.0 - 1000.0
        })
        .collect()
}

fn make_pool(threads: usize) -> std::sync::Arc<Pool> {
    Pool::new(PoolConfig {
        threads,
        queue_capacity: 1024,
        thread_name: "katalyst-bench".to_string(),
        stack_size: 0,
    })
    .expect("bench pool")
}

fn bench_pool_scaling(c: &mut Criterion) {
    let mut group = c.benchmark_group("pool/map.square");
    group
        .sample_size(20)
        .measurement_time(Duration::from_secs(3))
        .warm_up_time(Duration::from_secs(1));
    for threads in [1usize, 2, 4, 8] {
        let pool = make_pool(threads);
        for size in [1_000usize, 10_000, 100_000, 1_000_000] {
            let data = make_f64(size);
            group.throughput(Throughput::Elements(size as u64));
            group.bench_with_input(
                BenchmarkId::new(format!("threads-{threads}"), size),
                &data,
                |b, data| {
                    b.iter_batched(
                        || ArrayData::F64(data.clone()),
                        |d| {
                            black_box(
                                pool.run("map.square", 1, d, KernelParams::None)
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

fn bench_dispatch_overhead(c: &mut Criterion) {
    let mut group = c.benchmark_group("pool/dispatch-overhead");
    group
        .sample_size(50)
        .measurement_time(Duration::from_secs(3))
        .warm_up_time(Duration::from_secs(1));
    for threads in [1usize, 2, 4, 8] {
        let pool = make_pool(threads);
        group.bench_function(BenchmarkId::from_parameter(threads), |b| {
            b.iter(|| {
                black_box(
                    pool.run(
                        "map.square",
                        1,
                        ArrayData::F64(vec![black_box(3.0)]),
                        KernelParams::None,
                    )
                    .expect("job completes"),
                )
            })
        });
        pool.shutdown(true);
    }
    group.finish();
}

fn bench_crossover(c: &mut Criterion) {
    let mut group = c.benchmark_group("pool-crossover/map.square");
    group
        .sample_size(30)
        .measurement_time(Duration::from_secs(3))
        .warm_up_time(Duration::from_secs(1));
    for threads in [4usize, 8] {
        let pool = make_pool(threads);
        for size in [100usize, 500, 1_000, 2_000, 5_000, 10_000, 50_000] {
            let data = make_f64(size);
            group.throughput(Throughput::Elements(size as u64));
            group.bench_with_input(
                BenchmarkId::new(format!("threads-{threads}"), size),
                &data,
                |b, data| {
                    b.iter_batched(
                        || ArrayData::F64(data.clone()),
                        |d| {
                            black_box(
                                pool.run("map.square", 1, d, KernelParams::None)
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

fn bench_pool_sort(c: &mut Criterion) {
    // sort.asc is the compute-bound kernel: its 1-vs-8-thread scaling
    // is the direct evidence that pool dispatch is genuinely parallel
    // (a streaming op like map.square is memory-bandwidth-bound and
    // cannot show this).
    let mut group = c.benchmark_group("pool/sort.asc");
    group
        .sample_size(20)
        .measurement_time(Duration::from_secs(3))
        .warm_up_time(Duration::from_secs(1));
    for threads in [1usize, 8] {
        let pool = make_pool(threads);
        for size in [1_000usize, 10_000, 100_000, 1_000_000] {
            let data = make_f64(size);
            group.throughput(Throughput::Elements(size as u64));
            group.bench_with_input(
                BenchmarkId::new(format!("threads-{threads}"), size),
                &data,
                |b, data| {
                    b.iter_batched(
                        || ArrayData::F64(data.clone()),
                        |d| {
                            black_box(
                                pool.run("sort.asc", 1, d, KernelParams::None)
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

criterion_group!(
    benches,
    bench_pool_scaling,
    bench_dispatch_overhead,
    bench_crossover,
    bench_pool_sort
);
criterion_main!(benches);
