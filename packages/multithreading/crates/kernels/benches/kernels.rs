//! Criterion benchmarks: per-kernel throughput vs payload size
//! (SPE-46114). Kernels run inside a dedicated 8-thread rayon pool
//! (installed per iteration batch) so the numbers are the kernels'
//! parallel throughput on this machine, not the global pool's.
//! A sequential reference group for `map.square` provides the
//! main-thread baseline used by the crossover analysis in the pool
//! benches and in .planning/research/MULTITHREADING-BENCH.md.

use std::hint::black_box;
use std::time::Duration;

use criterion::{criterion_group, criterion_main, BenchmarkId, Criterion, Throughput};
use katalyst_kernels::{ArrayData, JobContext, KernelParams, Registry};

/// Deterministic pseudo-random data (LCG) — no extra dev-deps, and
/// the same input on every run.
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

fn bench_kernels(c: &mut Criterion) {
    let registry = Registry::builtins();
    let pool = rayon::ThreadPoolBuilder::new()
        .num_threads(8)
        .build()
        .expect("bench rayon pool");
    let ctx = JobContext::new();

    let cases: [(&str, KernelParams); 4] = [
        ("map.square", KernelParams::None),
        ("reduce.sum", KernelParams::None),
        ("filter.gt", KernelParams::One(0.0)),
        ("sort.asc", KernelParams::None),
    ];
    for (id, params) in cases {
        let entry = registry.lookup(id, 1).expect("builtin kernel");
        let mut group = c.benchmark_group(format!("kernel/{id}"));
        group
            .sample_size(20)
            .measurement_time(Duration::from_secs(3))
            .warm_up_time(Duration::from_secs(1));
        for size in [1_000usize, 100_000, 1_000_000] {
            let data = ArrayData::F64(make_f64(size));
            group.throughput(Throughput::Elements(size as u64));
            group.bench_with_input(BenchmarkId::from_parameter(size), &data, |b, data| {
                b.iter(|| {
                    pool.install(|| (entry.func)(black_box(&ctx), black_box(data), &params))
                        .expect("kernel runs")
                })
            });
        }
        group.finish();
    }
}

fn bench_sequential(c: &mut Criterion) {
    let mut group = c.benchmark_group("sequential/map.square");
    group
        .sample_size(20)
        .measurement_time(Duration::from_secs(3))
        .warm_up_time(Duration::from_secs(1));
    // Fine-grained sizes: this series is the sequential half of the
    // pool-dispatch crossover measurement.
    for size in [
        100usize, 500, 1_000, 2_000, 5_000, 10_000, 50_000, 100_000, 1_000_000,
    ] {
        let data = make_f64(size);
        group.throughput(Throughput::Elements(size as u64));
        group.bench_with_input(BenchmarkId::from_parameter(size), &data, |b, data| {
            b.iter(|| {
                let out: Vec<f64> = black_box(data).iter().map(|x| x * x).collect();
                black_box(out)
            })
        });
    }
    group.finish();
}

fn bench_sequential_sort(c: &mut Criterion) {
    let mut group = c.benchmark_group("sequential/sort.asc");
    group
        .sample_size(20)
        .measurement_time(Duration::from_secs(3))
        .warm_up_time(Duration::from_secs(1));
    for size in [1_000usize, 100_000, 1_000_000] {
        let data = make_f64(size);
        group.throughput(Throughput::Elements(size as u64));
        group.bench_with_input(BenchmarkId::from_parameter(size), &data, |b, data| {
            b.iter_batched(
                || data.clone(),
                |mut v| {
                    v.sort_unstable_by(|a, b| a.total_cmp(b));
                    black_box(v)
                },
                criterion::BatchSize::LargeInput,
            )
        });
    }
    group.finish();
}

criterion_group!(
    benches,
    bench_kernels,
    bench_sequential,
    bench_sequential_sort
);
criterion_main!(benches);
