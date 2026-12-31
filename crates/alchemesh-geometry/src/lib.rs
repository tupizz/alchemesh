//! alchemesh-geometry: the geometry kernel.
//!
//! Solid meshes in double precision, booleans, distance and contact queries, and the invariants
//! that prove a result closed. It knows no operation, scene, file or picture: those are in
//! `alchemesh-modeling` and `alchemesh-core`, which build on it.
//!
//! This crate is compiled for speed, and the ones above it for size. Code belongs here when its
//! running time grows with the number of triangles in every edit.
//!
//! Use it through `alchemesh-core`, which has the stable names. Items marked `#[doc(hidden)]` are
//! shared with the crates above and can change in any version.

pub mod analytic;
pub mod boolean;
#[doc(hidden)]
pub mod bvh4;
#[doc(hidden)]
pub mod cdt;
#[doc(hidden)]
pub mod cylinders;
#[doc(hidden)]
pub mod fasthash;
pub mod heights;
pub mod influence;
pub mod invariants;
pub mod math;
pub mod mesh;
#[doc(hidden)]
pub mod op_key;
#[doc(hidden)]
pub mod plane_cut;
#[doc(hidden)]
pub mod polygon2d;
#[doc(hidden)]
pub mod room;
pub mod selector;
#[doc(hidden)]
pub mod simd;
#[doc(hidden)]
pub mod sorting;
pub mod spatial;
pub mod units;
