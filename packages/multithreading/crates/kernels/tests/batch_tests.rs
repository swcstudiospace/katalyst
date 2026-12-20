//! Batch-operation correctness through the pool, against sequential
//! reference implementations computed in the test. Covers the edge
//! cases that matter for chunked parallel execution: empty input,
//! single element, sizes straddling the 8192-element chunk boundary,
//! and a large (1M+) array.

use katalyst_kernels::pool::{Pool, PoolConfig, PoolError};
use katalyst_kernels::{ArrayData, KernelError, KernelOutput, KernelParams, Scalar};

/// Deterministic pseudo-random data (LCG) — no external rand crate.
fn gen_f64(n: usize) -> Vec<f64> {
    let mut state: u64 = 0x853c_49e6_748f_ea9b;
    (0..n)
        .map(|_| {
            state = state
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            ((state >> 11) as f64 / (1u64 << 53) as f64) * 2000.0 - 1000.0
        })
        .collect()
}

fn gen_i32(n: usize) -> Vec<i32> {
    gen_f64(n).iter().map(|x| *x as i32).collect()
}

const SIZES: [usize; 7] = [0, 1, 8191, 8192, 8193, 100_003, 1_000_001];

#[test]
fn batch_map_square_matches_sequential() {
    let pool = Pool::new(PoolConfig::default()).unwrap();
    for n in SIZES {
        let data = gen_f64(n);
        let expected: Vec<f64> = data.iter().map(|x| x * x).collect();
        let out = pool
            .run("map.square", 1, ArrayData::F64(data), KernelParams::None)
            .unwrap();
        assert_eq!(
            out,
            KernelOutput::Array(ArrayData::F64(expected)),
            "f64 n={n}"
        );

        let data = gen_i32(n);
        let expected: Vec<i32> = data.iter().map(|x| x * x).collect();
        let out = pool
            .run("map.square", 1, ArrayData::I32(data), KernelParams::None)
            .unwrap();
        assert_eq!(
            out,
            KernelOutput::Array(ArrayData::I32(expected)),
            "i32 n={n}"
        );
    }
    pool.shutdown(true);
}

#[test]
fn batch_scale_clamp_filter_match_sequential() {
    let pool = Pool::new(PoolConfig::default()).unwrap();
    for n in SIZES {
        let data = gen_f64(n);

        let expected: Vec<f64> = data.iter().map(|x| x * -1.5).collect();
        let out = pool
            .run(
                "map.scale",
                1,
                ArrayData::F64(data.clone()),
                KernelParams::One(-1.5),
            )
            .unwrap();
        assert_eq!(
            out,
            KernelOutput::Array(ArrayData::F64(expected)),
            "scale n={n}"
        );

        let expected: Vec<f64> = data.iter().map(|x| x.clamp(-10.0, 10.0)).collect();
        let out = pool
            .run(
                "map.clamp",
                1,
                ArrayData::F64(data.clone()),
                KernelParams::Two(-10.0, 10.0),
            )
            .unwrap();
        assert_eq!(
            out,
            KernelOutput::Array(ArrayData::F64(expected)),
            "clamp n={n}"
        );

        let expected: Vec<f64> = data.iter().copied().filter(|x| *x > 500.0).collect();
        let out = pool
            .run(
                "filter.gt",
                1,
                ArrayData::F64(data.clone()),
                KernelParams::One(500.0),
            )
            .unwrap();
        assert_eq!(
            out,
            KernelOutput::Array(ArrayData::F64(expected)),
            "filter.gt n={n}"
        );

        let expected: Vec<f64> = data.iter().copied().filter(|x| *x < -500.0).collect();
        let out = pool
            .run(
                "filter.lt",
                1,
                ArrayData::F64(data),
                KernelParams::One(-500.0),
            )
            .unwrap();
        assert_eq!(
            out,
            KernelOutput::Array(ArrayData::F64(expected)),
            "filter.lt n={n}"
        );
    }
    pool.shutdown(true);
}

#[test]
fn batch_reduces_match_sequential() {
    let pool = Pool::new(PoolConfig::default()).unwrap();
    for n in SIZES {
        let data = gen_f64(n);

        let expected: f64 = data.iter().sum();
        match pool
            .run(
                "reduce.sum",
                1,
                ArrayData::F64(data.clone()),
                KernelParams::None,
            )
            .unwrap()
        {
            KernelOutput::Scalar(Scalar::F64(s)) => {
                let tol = 1e-9 * expected.abs().max(1.0) * (n as f64).sqrt().max(1.0);
                assert!((s - expected).abs() < tol, "sum n={n}: {s} vs {expected}");
            }
            other => panic!("unexpected: {other:?}"),
        }

        if n > 0 {
            let expected = data.iter().copied().fold(f64::INFINITY, f64::min);
            let out = pool
                .run(
                    "reduce.min",
                    1,
                    ArrayData::F64(data.clone()),
                    KernelParams::None,
                )
                .unwrap();
            assert_eq!(
                out,
                KernelOutput::Scalar(Scalar::F64(expected)),
                "min n={n}"
            );
            let expected = data.iter().copied().fold(f64::NEG_INFINITY, f64::max);
            let out = pool
                .run("reduce.max", 1, ArrayData::F64(data), KernelParams::None)
                .unwrap();
            assert_eq!(
                out,
                KernelOutput::Scalar(Scalar::F64(expected)),
                "max n={n}"
            );
        }

        let data = gen_i32(n);
        let expected: i64 = data.iter().map(|x| *x as i64).sum();
        let out = pool
            .run("reduce.sum", 1, ArrayData::I32(data), KernelParams::None)
            .unwrap();
        assert_eq!(
            out,
            KernelOutput::Scalar(Scalar::I64(expected)),
            "i32 sum n={n}"
        );
    }
    pool.shutdown(true);
}

#[test]
fn batch_sort_matches_sequential() {
    let pool = Pool::new(PoolConfig::default()).unwrap();
    for n in SIZES {
        let data = gen_f64(n);
        let mut expected = data.clone();
        expected.sort_by(|a, b| a.total_cmp(b));
        let out = pool
            .run("sort.asc", 1, ArrayData::F64(data), KernelParams::None)
            .unwrap();
        assert_eq!(
            out,
            KernelOutput::Array(ArrayData::F64(expected)),
            "f64 sort n={n}"
        );

        let data = gen_i32(n);
        let mut expected = data.clone();
        expected.sort_unstable();
        let out = pool
            .run("sort.asc", 1, ArrayData::I32(data), KernelParams::None)
            .unwrap();
        assert_eq!(
            out,
            KernelOutput::Array(ArrayData::I32(expected)),
            "i32 sort n={n}"
        );
    }
    pool.shutdown(true);
}

#[test]
fn clamp_rejects_nan_bounds_instead_of_panicking() {
    let pool = Pool::new(PoolConfig::default()).unwrap();
    for params in [
        KernelParams::Two(f64::NAN, 1.0),
        KernelParams::Two(0.0, f64::NAN),
    ] {
        let err = pool
            .run("map.clamp", 1, ArrayData::F64(vec![1.0]), params)
            .unwrap_err();
        assert!(
            matches!(err, PoolError::Kernel(KernelError::InvalidParams { .. })),
            "NaN bound must be InvalidParams, got {err:?}"
        );
    }
    pool.shutdown(true);
}
