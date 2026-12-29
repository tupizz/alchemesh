//! alchemesh-surface: algorithms that rebuild or measure a whole surface.
//!
//! Subdivision, simplification, voxel remeshing, smooth blends and texture coordinates. Each one
//! visits every triangle many times, so this crate is compiled for speed with small code, while
//! the shape operations in `alchemesh-modeling` are compiled for size.
//!
//! Use it through `alchemesh-core`, which has the stable names. Items marked `#[doc(hidden)]` are
//! shared with the crates above and can change in any version.

pub mod decimate;
mod flat_faces;
pub mod remesh;
pub mod sdf_blend;
pub mod subdivide;
pub mod uv;
pub mod uv_policy;
