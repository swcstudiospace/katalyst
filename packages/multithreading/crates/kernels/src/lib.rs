//! Katalyst multithreading — pure Rust core.
//!
//! This crate contains the typed kernel registry, the kernel
//! implementations (typed-array batch operations) and the rayon-backed
//! thread pool. It deliberately has **no napi/JS types**: the same Rust
//! kernel logic is bound once via napi-rs (the `katalyst-native` crate)
//! for Node/server use, and can be bound via wasm-bindgen for browser
//! workers without dragging `Env`/JS types into the kernels.
//!
//! # Kernel model
//!
//! Kernels are **pre-registered Rust functions**, looked up by
//! `(id, version)` in the [`Registry`]. This replaces the old
//! `@swcstudio/multithreading` module's closed string-op registry with a
//! typed, extensible one — but the fundamental boundary fact is the
//! same and is stated plainly: **arbitrary JavaScript closures cannot
//! be executed on Rust threads**. A JS function cannot cross the N-API
//! boundary and run inside a rayon job; what crosses is *data*
//! (typed arrays) plus a kernel identifier. New operations are added by
//! registering new Rust kernels, never by shipping JS code into the
//! pool.

pub mod ops;
pub mod pool;

use std::collections::HashMap;
use std::fmt;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};

/// Callback invoked by kernels at chunk boundaries with a completion
/// fraction in `0.0..=1.0`.
pub type ProgressFn = Arc<dyn Fn(f32) + Send + Sync>;

/// Cooperative cancellation token. A token may have a parent (the
/// pool-wide cancel token); cancelling a parent cancels every child.
#[derive(Debug)]
pub struct CancelToken {
    flag: AtomicBool,
    parent: Option<Arc<CancelToken>>,
}

impl CancelToken {
    pub fn new() -> Arc<Self> {
        Arc::new(Self {
            flag: AtomicBool::new(false),
            parent: None,
        })
    }

    pub fn child_of(parent: &Arc<CancelToken>) -> Arc<Self> {
        Arc::new(Self {
            flag: AtomicBool::new(false),
            parent: Some(Arc::clone(parent)),
        })
    }

    pub fn cancel(&self) {
        self.flag.store(true, Ordering::SeqCst);
    }

    pub fn is_cancelled(&self) -> bool {
        self.flag.load(Ordering::SeqCst)
            || self
                .parent
                .as_ref()
                .map(|p| p.is_cancelled())
                .unwrap_or(false)
    }
}

impl Default for CancelToken {
    fn default() -> Self {
        Self {
            flag: AtomicBool::new(false),
            parent: None,
        }
    }
}

/// Per-job context handed to every kernel invocation.
#[derive(Clone)]
pub struct JobContext {
    pub cancel: Arc<CancelToken>,
    pub progress: Option<ProgressFn>,
}

impl JobContext {
    pub fn new() -> Self {
        Self {
            cancel: CancelToken::new(),
            progress: None,
        }
    }

    pub fn is_cancelled(&self) -> bool {
        self.cancel.is_cancelled()
    }

    /// Report a completion fraction; ignored when no callback is set.
    pub fn report(&self, fraction: f32) {
        if let Some(cb) = &self.progress {
            cb(fraction.clamp(0.0, 1.0));
        }
    }
}

impl Default for JobContext {
    fn default() -> Self {
        Self::new()
    }
}

/// Element type of a typed-array payload.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum DType {
    F64,
    I32,
}

impl fmt::Display for DType {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            DType::F64 => write!(f, "f64"),
            DType::I32 => write!(f, "i32"),
        }
    }
}

/// An owned typed-array payload. Data is copied across the N-API
/// boundary into one of these vectors, processed by kernels, and the
/// result vector is copied back — one crossing per batch, never per
/// element.
#[derive(Debug, Clone, PartialEq)]
pub enum ArrayData {
    F64(Vec<f64>),
    I32(Vec<i32>),
}

impl ArrayData {
    pub fn dtype(&self) -> DType {
        match self {
            ArrayData::F64(_) => DType::F64,
            ArrayData::I32(_) => DType::I32,
        }
    }

    pub fn len(&self) -> usize {
        match self {
            ArrayData::F64(v) => v.len(),
            ArrayData::I32(v) => v.len(),
        }
    }

    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}

/// Scalar result of a reduce kernel. Integer sums/products accumulate
/// in `i64` so results never silently overflow the input type.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Scalar {
    F64(f64),
    I32(i32),
    I64(i64),
}

/// What a kernel returns: a transformed array or a scalar.
#[derive(Debug, Clone, PartialEq)]
pub enum KernelOutput {
    Array(ArrayData),
    Scalar(Scalar),
}

/// The parameter record of the `physics.integrate` kernel
/// (SPE-46326), in the wire order of its 11 numeric parameters:
/// `[dt, steps, gravity, damping, attractor, centerX, centerY,
/// centerZ, boundMin, boundMax, restitution]`.
///
/// `steps` travels as `f64` because the bindings' parameter wire
/// format is a plain number array; the kernel validates that it
/// is an integer in `1..=10_000` before use.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PhysicsParams {
    /// Substep length in seconds; must be finite and `> 0`.
    pub dt: f64,
    /// Number of substeps per call; integer in `1..=10_000`.
    pub steps: f64,
    /// Constant acceleration toward −Y; must be finite.
    pub gravity: f64,
    /// Velocity damping rate; must be finite and `>= 0`.
    pub damping: f64,
    /// Strength of the softened central attraction; must be finite.
    pub attractor: f64,
    /// Attraction centre `[x, y, z]`; all finite.
    pub center: [f64; 3],
    /// Cube bounds `[min, max]` with `min < max`; both finite.
    pub bounds: [f64; 2],
    /// Bounce restitution in `[0, 1]`.
    pub restitution: f64,
}

/// Parameters for parameterised kernels (`map.scale`, `map.clamp`,
/// `filter.gt`, …). Kept as a closed enum so kernel signatures stay
/// typed end to end.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum KernelParams {
    None,
    One(f64),
    Two(f64, f64),
    Physics(PhysicsParams),
}

impl KernelParams {
    pub fn one(&self, kernel: &str) -> Result<f64, KernelError> {
        match self {
            KernelParams::One(x) => Ok(*x),
            _ => Err(KernelError::InvalidParams {
                kernel: kernel.to_string(),
                message: "expected exactly one numeric parameter".to_string(),
            }),
        }
    }

    pub fn physics(&self, kernel: &str) -> Result<PhysicsParams, KernelError> {
        match self {
            KernelParams::Physics(p) => Ok(*p),
            _ => Err(KernelError::InvalidParams {
                kernel: kernel.to_string(),
                message: "expected the physics parameter record (11 numeric parameters)"
                    .to_string(),
            }),
        }
    }

    pub fn two(&self, kernel: &str) -> Result<(f64, f64), KernelError> {
        match self {
            KernelParams::Two(a, b) => Ok((*a, *b)),
            _ => Err(KernelError::InvalidParams {
                kernel: kernel.to_string(),
                message: "expected exactly two numeric parameters".to_string(),
            }),
        }
    }

    pub fn none(&self, kernel: &str) -> Result<(), KernelError> {
        match self {
            KernelParams::None => Ok(()),
            _ => Err(KernelError::InvalidParams {
                kernel: kernel.to_string(),
                message: "this kernel takes no parameters".to_string(),
            }),
        }
    }
}

/// Errors a kernel (or a registry lookup) can return.
#[derive(Debug, Clone, PartialEq)]
pub enum KernelError {
    UnknownKernel {
        id: String,
        version: u32,
    },
    TypeMismatch {
        kernel: String,
        expected: &'static str,
        actual: DType,
    },
    InvalidParams {
        kernel: String,
        message: String,
    },
    InvalidInput {
        kernel: String,
        message: String,
    },
    Cancelled,
}

impl fmt::Display for KernelError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            KernelError::UnknownKernel { id, version } => {
                write!(f, "unknown kernel: {id} (version {version})")
            }
            KernelError::TypeMismatch {
                kernel,
                expected,
                actual,
            } => write!(
                f,
                "kernel {kernel}: expected input of type {expected}, got {actual}"
            ),
            KernelError::InvalidParams { kernel, message } => {
                write!(f, "kernel {kernel}: invalid parameters: {message}")
            }
            KernelError::InvalidInput { kernel, message } => {
                write!(f, "kernel {kernel}: invalid input: {message}")
            }
            KernelError::Cancelled => write!(f, "job cancelled"),
        }
    }
}

impl std::error::Error for KernelError {}

/// The shape of a kernel: what it does to its input.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KernelKind {
    Map,
    Reduce,
    Filter,
    Sort,
    Debug,
    Physics,
}

/// A kernel implementation. Kernels receive the job context (for
/// cooperative cancellation and progress), the input payload and their
/// parameters, and run inside a single rayon job in the pool.
pub type KernelFn = fn(&JobContext, &ArrayData, &KernelParams) -> Result<KernelOutput, KernelError>;

/// A registered kernel: identity, metadata and implementation.
#[derive(Debug, Clone, Copy)]
pub struct KernelEntry {
    pub id: &'static str,
    pub version: u32,
    pub kind: KernelKind,
    /// Input element types this kernel accepts.
    pub inputs: &'static [DType],
    pub description: &'static str,
    pub func: KernelFn,
}

/// The typed kernel registry. Lookup by `(id, version)`; unknown pairs
/// return [`KernelError::UnknownKernel`] — never a silent fallback.
#[derive(Debug, Default)]
pub struct Registry {
    entries: HashMap<(String, u32), KernelEntry>,
}

impl Registry {
    /// A registry pre-populated with the built-in kernel set.
    pub fn builtins() -> Self {
        let mut registry = Self::default();
        for entry in ops::builtin_kernels() {
            registry.register(entry);
        }
        registry
    }

    pub fn register(&mut self, entry: KernelEntry) {
        self.entries
            .insert((entry.id.to_string(), entry.version), entry);
    }

    pub fn lookup(&self, id: &str, version: u32) -> Result<&KernelEntry, KernelError> {
        self.entries
            .get(&(id.to_string(), version))
            .ok_or_else(|| KernelError::UnknownKernel {
                id: id.to_string(),
                version,
            })
    }

    /// All registered kernels, sorted by `(id, version)`.
    pub fn list(&self) -> Vec<&KernelEntry> {
        let mut entries: Vec<&KernelEntry> = self.entries.values().collect();
        entries.sort_by(|a, b| (a.id, a.version).cmp(&(b.id, b.version)));
        entries
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }
}

/// The process-wide registry of built-in kernels.
pub fn global_registry() -> &'static Registry {
    static REGISTRY: OnceLock<Registry> = OnceLock::new();
    REGISTRY.get_or_init(Registry::builtins)
}
