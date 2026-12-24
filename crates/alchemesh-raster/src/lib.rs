//! alchemesh-raster: the pixels of a preview picture.
//!
//! Draws triangles, lines and labels into an image with a depth buffer, darkens creases and
//! outlines, and writes the result as PNG. It knows no mesh, camera or scene: `alchemesh-core`
//! projects the part and picks its colours.
//!
//! This crate is compiled for speed, because its running time grows with the number of pixels.
//! Its items are for the crates above and can change in any version.

mod framebuffer;
mod png;
mod shading;
mod triangle;

pub use framebuffer::Framebuffer;
pub use png::crc32;
pub use triangle::EyeDepth;
