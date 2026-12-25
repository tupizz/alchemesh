//! alchemesh-raster: the pixels of a preview picture.
//!
//! Draws triangles, lines and labels into an image with a depth buffer, darkens creases and
//! outlines, and writes the result as PNG. It knows no mesh, camera or scene: `alchemesh-core`
//! projects the part and picks its colours.
//!
//! This crate is compiled for speed, because its running time grows with the number of pixels.
//! Its items are for the crates above and can change in any version.

mod framebuffer;
mod image;
mod jpeg;
mod png;
mod png_read;
mod shading;
mod triangle;

pub use framebuffer::Framebuffer;
pub use image::{to_linear, Image};
pub use png::crc32;
pub use png_read::Inflate;
pub use triangle::EyeDepth;
