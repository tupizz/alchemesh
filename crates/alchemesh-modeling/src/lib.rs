//! alchemesh-modeling: the operations that make and change a part.
//!
//! Primitive shapes, extrusions, sweeps, bevels, sketches, text, deformation, feature detection
//! and repair. Each one takes meshes of `alchemesh-geometry` and returns a mesh. It knows no scene,
//! file or picture: those are in `alchemesh-core`. Subdivision, remeshing and the like, which
//! visit every triangle many times, are in `alchemesh-surface`.
//!
//! Use it through `alchemesh-core`, which has the stable names. Items marked `#[doc(hidden)]` are
//! shared with the crates above and can change in any version.

mod bevel_pro;
pub mod boundary;
pub mod box_grid;
pub mod bridge;
pub mod curves;
pub mod deform;
pub mod edge_split;
pub mod features;
pub mod ops;
pub mod painted;
pub mod primitives;
pub mod quad_ring;
pub mod repair;
mod round_again;
pub mod sketch2d;
pub mod ttf;
