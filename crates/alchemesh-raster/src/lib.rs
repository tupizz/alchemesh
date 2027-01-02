//! alchemesh-raster: the pixels of a preview picture.
//!
//! Draws triangles, lines and labels into an image with a depth buffer, darkens creases and
//! outlines, and writes the result as PNG. A triangle first takes the pixels where it is the
//! nearest one. Then each pixel gets its colour once, from the material, its image and the light.
//! The crate knows no mesh, camera or scene: `alchemesh-core` projects the part and describes them.
//!
//! This crate is compiled for speed, because its running time grows with the number of pixels.
//! Its items are for the crates above and can change in any version.

// No page compresses anything, so its module stays as small as it is.
#[cfg(not(target_arch = "wasm32"))]
mod deflate;
mod framebuffer;
mod image;
mod inflate;
mod jpeg;
mod look;
mod patch;
mod png;
mod png_read;
mod shading;
mod triangle;

#[cfg(not(target_arch = "wasm32"))]
pub use deflate::deflate_raw;
pub use framebuffer::Framebuffer;
pub use image::{ink_finish, png_has_clear, png_over, to_linear, Image, Wrap};
pub use inflate::{inflate_raw, inflate_zlib};
pub use look::{Eye, Lamp, Studio, Surface};
pub use patch::Patch;
pub use png::{crc32, indexed_png};
pub use triangle::EyeDepth;
