//! Ultra-fast (<3 ms), zero-dependency pure-Rust headless software 3D preview renderer.
//!
//! Renders a 2x2 multi-view studio contact sheet (Front / Right / Top / Isometric 3/4) with the
//! metal, gloss and images of the materials, sharp feature-edge overlays, and a zero-dependency
//! pure-Rust PNG encoder (for VLM visual inspection without needing a GPU, X11/Wayland, or Blender).

use crate::sorting::SharedSort as _;
use crate::image_places::with_places;
use crate::invariants::{length_text, precise_length_text};
use crate::math::Vec3;
use crate::mesh::{AlphaRule, Material, PolyMesh};
use alchemesh_raster::{to_linear, Framebuffer, Patch, Surface};
use std::cell::RefCell;
use std::fs::File;
use std::io::{BufWriter, Write};
use std::path::Path;

mod blend;
mod camera;
#[cfg(test)]
mod look_tests;
mod materials;
pub use camera::Camera;
use materials::Images;
use camera::Frame;

thread_local! {
    static RENDER_POOL: RefCell<Framebuffer> = const {
        RefCell::new(Framebuffer::new())
    };
}

#[derive(Clone, Copy)]
struct OrthoCam {
    right: Vec3,
    up: Vec3,
    fwd: Vec3, // pointing from camera toward scene
}

impl OrthoCam {
    fn from_dir(view_dir: Vec3, world_up: Vec3) -> Self {
        let fwd = view_dir.normalized();
        let right = fwd.cross(world_up).normalized();
        let up = right.cross(fwd).normalized();
        Self { right, up, fwd }
    }
}

fn project_view_bounds(verts: &[Vec3], cam: &OrthoCam) -> (f64, f64, f64, f64, f64, f64) {
    let (mut u_min, mut u_max) = (f64::INFINITY, f64::NEG_INFINITY);
    let (mut v_min, mut v_max) = (f64::INFINITY, f64::NEG_INFINITY);
    let (mut d_min, mut d_max) = (f64::INFINITY, f64::NEG_INFINITY);
    for &p in verts {
        let u = p.dot(cam.right);
        let v = p.dot(cam.up);
        let d = p.dot(cam.fwd);
        u_min = u_min.min(u);
        u_max = u_max.max(u);
        v_min = v_min.min(v);
        v_max = v_max.max(v);
        d_min = d_min.min(d);
        d_max = d_max.max(d);
    }
    (u_min, u_max, v_min, v_max, d_min, d_max)
}

type ViewSpec<'a> = (&'a str, OrthoCam, (i32, i32, i32, i32));

#[cfg(test)]
mod look_at_camera_tests {
    use super::*;
    use crate::primitives::make_box;

    #[test]
    fn opaque_wall_hides_edges_even_with_an_offscreen_box_at_the_eye() {
        let camera = Camera {
            eye: [0.; 3],
            target: [0., 10., 0.],
            up: [0., 0., 1.],
            width: 320,
            height: 180,
            ortho_height: None,
            fov_y_degrees: Some(42.),
        };
        let mut wall = make_box(8., 0.2, 5., 0);
        wall.translate(Vec3::new(0., 5., 0.));
        // Outside the image, but stretches the range of reciprocal depths.
        let mut side = make_box(0.4, 0.4, 0.4, 0);
        side.translate(Vec3::new(30., 0., 0.));
        wall.append_mesh(&side);
        let control = render_camera_png_bytes(&wall, &camera).expect("render wall");
        let with_box = |y| {
            let mut scene = wall.clone();
            let mut cube = make_box(1.9, 0.6, 1.4, 0);
            cube.translate(Vec3::new(0., y, 0.));
            scene.append_mesh(&cube);
            render_camera_png_bytes(&scene, &camera).expect("render wall and box")
        };
        assert!(with_box(7.) == control, "a fully hidden box changed the wall");
        assert!(with_box(5.2) != control, "a flush box lost its outline");
    }

    /// The middle column of a picture of a 1 mm sheet, with a block behind it or flush with it.
    fn sheet_column(front: Option<f64>, ortho: bool) -> Vec<u8> {
        let c = Camera {
            eye: [0.; 3], target: [0., 100., 0.], width: 640, height: 360,
            ortho_height: ortho.then_some(3.78),
            fov_y_degrees: (!ortho).then_some(42.), ..camera()
        };
        let mut scene = PolyMesh::new();
        let mut add = |w, d, h, x, y| {
            let mut part = make_box(w, d, h, 0);
            part.translate(Vec3::new(x, y, 0.));
            scene.append_mesh(&part);
        };
        // Outside of the picture and across the near plane, which stretches the range of depths.
        add(0.4, 0.4, 0.4, 30., 0.);
        add(8., 0.1, 5., 0., 6.);
        add(8., 0.001, 5., 0., 4.9005);
        // Its left edge is in the middle of the picture.
        if let Some(y) = front {
            add(0.6, 0.08, 1.4, 0.3, y + 0.04);
        }
        render_camera_png_bytes(&scene, &c).expect("render the sheet");
        RENDER_POOL.with(|pool| {
            let fb = pool.borrow();
            (120..240).map(|y| fb.rgb[3 * (y * fb.w + 320)]).collect()
        })
    }

    #[test]
    fn a_thin_sheet_hides_the_edge_of_a_block_close_behind_it() {
        for ortho in [false, true] {
            let wall = sheet_column(None, ortho);
            assert!(sheet_column(Some(4.911), ortho) == wall, "an edge 10 mm behind a 1 mm sheet shows, ortho={ortho}");
        }
    }

    #[test]
    fn the_edge_of_a_block_that_is_flush_with_a_sheet_stays() {
        for ortho in [false, true] {
            let wall = sheet_column(None, ortho);
            assert!(sheet_column(Some(4.9), ortho) != wall, "the seam is gone, ortho={ortho}");
        }
    }

    #[test]
    fn a_sheet_has_no_holes_where_its_two_triangles_meet() {
        let c = Camera {
            eye: [0.; 3], target: [0., 4.9, 0.], width: 640, height: 360,
            ortho_height: None, fov_y_degrees: Some(42.), ..camera()
        };
        let mut sheet = make_box(6., 0.001, 4., 0);
        sheet.translate(Vec3::new(0., 4.9005, 0.));
        let mut block = make_box(0.65, 0.08, 1.42, 0);
        block.translate(Vec3::new(0.325, 4.951, 0.));
        let bare = render_camera_png_bytes(&sheet, &c).expect("the sheet alone");
        sheet.append_mesh(&block);
        let loaded = render_camera_png_bytes(&sheet, &c).expect("the sheet and what it hides");
        assert!(bare == loaded, "the block shows between the triangles");
    }

    #[test]
    fn a_thin_door_hides_what_is_behind_it_in_every_view() {
        // In millimetres: a door of 1, and a module 10 behind it. The module is smaller, and no view looks past the door.
        let door = make_box(800., 1., 1400., 0);
        let mut both = door.clone();
        let mut module = make_box(400., 300., 700., 0);
        module.translate(Vec3::new(0., 160.5, 0.));
        both.append_mesh(&module);
        for eye in [[0., -3000., 0.], [900., -3000., 500.], [-1500., -2500., 900.]] {
            for ortho in [false, true] {
                let c = Camera {
                    eye, target: [0.; 3], width: 640, height: 480,
                    ortho_height: ortho.then_some(1700.), fov_y_degrees: (!ortho).then_some(40.), ..camera()
                };
                let picture = |mesh: &PolyMesh| {
                    render_camera_png_bytes(mesh, &c).expect("render the door");
                    RENDER_POOL.with(|pool| pool.borrow().rgb.clone())
                };
                // The light of the door changes a little with the size of the scene. An edge changes a point by about 60.
                let edges = picture(&door).iter().zip(&picture(&both)).filter(|(a, b)| a.abs_diff(**b) > 20).count();
                assert_eq!(edges, 0, "the module shows from {eye:?}, ortho={ortho}");
            }
        }
    }

    fn camera() -> Camera {
        Camera { eye: [0., -5., 0.], target: [0.; 3], up: [0., 0., 1.],
            width: 200, height: 100, ortho_height: Some(4.), fov_y_degrees: None }
    }

    #[test]
    fn rectangular_camera_uses_vertical_span_or_vertical_fov() {
        let mut mesh = make_box(0.5, 0.5, 0.5, 0);
        for p in &mut mesh.verts { p.x += 1.0; }
        let mut c = camera();
        for (perspective, expected_x) in [(false, 125), (true, 110)] {
            if perspective { c.ortho_height = None; c.fov_y_degrees = Some(90.); }
            let png = render_camera_png_bytes(&mesh, &c).unwrap();
            assert_eq!(&png[16..24], &[0, 0, 0, 200, 0, 0, 0, 100]);
            RENDER_POOL.with(|pool| {
                let fb = pool.borrow();
                assert!(fb.zbuf[50 * fb.w + expected_x] < 2.);
                assert_eq!(fb.zbuf[50 * fb.w + 100], 2.);
            });
        }
        c.ortho_height = Some(4.);
        assert!(render_camera_png_bytes(&mesh, &c).is_err());
    }

    #[test]
    fn coplanar_translucent_faces_blend_in_one_order_across_their_overlap() {
        // Two translucent boxes overlap by half: their top faces share the plane z = 0.5.
        let mut mesh = PolyMesh::new();
        for (dx, rgb) in [(0.0, [0.3, 0.5, 0.8]), (0.5, [0.93, 0.6, 0.2])] {
            let mut part = make_box(1.0, 1.0, 1.0, 0);
            for p in &mut part.verts {
                p.x += dx;
            }
            let mat = part.add_material(crate::mesh::Material {
                color: [rgb[0], rgb[1], rgb[2], 0.55],
                ..crate::mesh::Material::default()
            });
            for f in &mut part.faces {
                f.mat_id = mat;
            }
            mesh.append_mesh(&part);
        }
        assert_uniform_overlap(&mesh);
        let quad_bytes = crate::export::write_glb_bytes(&mesh, true).unwrap();
        let reloaded_quads = crate::import::read_glb_bytes(&quad_bytes).unwrap();
        assert!(reloaded_quads.faces.iter().all(|f| f.verts.len() == 4));
        assert_uniform_overlap(&reloaded_quads);

        let tri_bytes = crate::export::write_glb_bytes(&mesh.triangulated(), true).unwrap();
        let reloaded = crate::import::read_glb_bytes(&tri_bytes).unwrap();
        assert!(reloaded.faces.iter().all(|f| f.verts.len() == 3));
        assert_uniform_overlap(&reloaded);
    }

    fn assert_uniform_overlap(mesh: &PolyMesh) {
        let c = Camera { eye: [3.5, -5., 3.5], target: [0.25, 0., 0.], up: [0., 0., 1.],
            width: 400, height: 300, ortho_height: Some(2.6), fov_y_degrees: None };
        render_camera_png_bytes(mesh, &c).unwrap();
        let frame = Frame::new(&c, mesh).unwrap();
        RENDER_POOL.with(|pool| {
            let fb = pool.borrow();
            // Colours at points spread over the overlap, kept away from its edges.
            let samples: Vec<[u8; 3]> = (1..8).flat_map(|i| (1..8).map(move |j| (i, j)))
                .map(|(i, j)| {
                    let [x, y, _] = frame.project(Vec3::new(0.05 + 0.4 * f64::from(i) / 8.0, -0.45 + 0.9 * f64::from(j) / 8.0, 0.5));
                    let k = (y as usize * fb.w + x as usize) * 3;
                    [fb.rgb[k], fb.rgb[k + 1], fb.rgb[k + 2]]
                })
                .collect();
            let spread = (0..3).map(|ch| {
                let v = samples.iter().map(|s| s[ch]);
                v.clone().max().unwrap_or(0) - v.min().unwrap_or(0)
            }).max().unwrap_or(0);
            assert!(spread <= 8, "colour spread {spread} over the overlap: {samples:?}");
        });
    }

    #[test]
    fn perspective_keeps_the_nearer_rail_in_front_of_a_wall() {
        let mut mesh = PolyMesh::new();
        for (size, center, color) in [
            ([0.14, 10., 2.7], [1.24, 4., 1.47], [1., 0., 0., 1.]),
            ([0.12, 7.5, 0.54], [1.1, 4.25, 1.5], [0., 1., 0., 1.]),
        ] {
            let mut part = make_box(size[0], size[1], size[2], 0);
            part.translate(Vec3::from_array(center));
            let mat = part.add_material(crate::mesh::Material { color, ..Default::default() });
            for face in &mut part.faces {
                face.mat_id = mat;
            }
            mesh.append_mesh(&part);
        }
        for distance in [5., 1., 4., 6.] {
            let c = Camera {
                eye: [0., 2.5, 1.5],
                target: [0., 2.5 + distance, 1.5],
                width: 640,
                height: 360,
                ortho_height: None,
                fov_y_degrees: Some(54.),
                ..camera()
            };
            render_camera_png_bytes(&mesh, &c).expect("render rail");
            // These rays hit the green face at x = 1.04 before the red wall at x = 1.17.
            RENDER_POOL.with(|pool| {
                let fb = pool.borrow();
                for y in 165..195 {
                    for x in 495..545 {
                        let i = (y * fb.w + x) * 3;
                        assert!(fb.rgb[i + 1] > fb.rgb[i], "wall at ({x}, {y}), target {distance}");
                    }
                }
            });
        }
    }

    #[test]
    fn free_camera_clips_geometry_behind_the_eye() {
        let mesh = make_box(2., 2., 2., 0);
        let mut c = camera();
        c.eye = [0., 0., 0.];
        c.target = [0., 1., 0.];
        c.ortho_height = None;
        c.fov_y_degrees = Some(60.);
        let frame = Frame::new(&c, &mesh).unwrap();
        let cut = frame.clip(&mesh).unwrap();
        assert!(!cut.faces.is_empty());
        assert!(cut.verts.iter().all(|&p| frame.distance(p) >= frame.near - 1e-12));
        c.eye = [0., 4., 0.];
        c.target = [0., 5., 0.];
        render_camera_png_bytes(&mesh, &c).unwrap();
        RENDER_POOL.with(|p| assert!(p.borrow().zbuf.iter().all(|&d| d == 2.)));
    }

    #[test]
    fn perspective_paint_midpoint_stays_on_the_surface() {
        // At x = 1, the ray 40 pixels right of centre hits y = 120 / 40 = 3,
        // halfway between y = 1 and 5. Try both diagonals and both paint passes.
        let c = Camera {
            eye: [0.; 3], target: [0., 1., 0.], width: 361, height: 240,
            ortho_height: None, fov_y_degrees: Some(90.), ..camera()
        };
        let mut mesh = PolyMesh::new();
        mesh.verts = vec![
            Vec3::new(1., 1., -1.), Vec3::new(1., 1., 1.),
            Vec3::new(1., 5., 1.), Vec3::new(1., 5., -1.),
        ];
        for alpha in [1., 0.5] {
            for diagonal in 0..2 {
                mesh.faces.clear();
                for mut indices in [[0, 1, 2], [0, 2, 3]] {
                    indices = indices.map(|i| (i + diagonal) % 4);
                    let fi = mesh.add_face(indices.to_vec(), 0, None);
                    mesh.faces[fi].colors = indices.map(|i| {
                        if i < 2 { [0., 0., 1., alpha] } else { [1., 0., 0., alpha] }
                    }).to_vec();
                }
                render_camera_png_bytes(&mesh, &c).expect("render painted surface");
                RENDER_POOL.with(|pool| {
                    let fb = pool.borrow();
                    for y in 105..135 {
                        let sample = |x: usize, k: usize| fb.rgb[(y * fb.w + x) * 3 + k] as f32;
                        let paint = |k| sample(220, k) - (1. - alpha) * sample(10, k);
                        let (r, b) = (paint(0), paint(2));
                        assert!(r + b > 30. && (r - b).abs() <= 2., "{alpha} {diagonal} {y}: {r} {b}");
                    }
                });
            }
        }
    }

    #[test]
    fn vertex_colors_blend_across_a_face() {
        // Blue corners at the bottom, red at the top: the front face is a gradient, not
        // one colour averaged from its four corners.
        let mut mesh = make_box(1.0, 1.0, 1.0, 0);
        for fi in 0..mesh.faces.len() {
            let colors = mesh.faces[fi].verts.iter()
                .map(|&v| if mesh.verts[v].z > 0.0 { [1.0, 0.0, 0.0, 1.0] } else { [0.0, 0.0, 1.0, 1.0] })
                .collect();
            mesh.faces[fi].colors = colors;
        }
        render_view_png_bytes(&mesh, 256, "front").unwrap();
        RENDER_POOL.with(|pool| {
            let fb = pool.borrow();
            let rows: Vec<usize> = (0..fb.h).filter(|&y| fb.zbuf[y * fb.w + fb.w / 2] < 2.0).collect();
            let rgb = |y: usize| {
                let i = (y * fb.w + fb.w / 2) * 3;
                [fb.rgb[i], fb.rgb[i + 1], fb.rgb[i + 2]]
            };
            let (top, bottom) = (rgb(rows[4]), rgb(rows[rows.len() - 5]));
            assert!(top[0] > bottom[0] + 60 && bottom[2] > top[2] + 60, "top {top:?} bottom {bottom:?}");
        });
    }

    #[test]
    fn iso_places_the_positive_x_marker_on_the_right() {
        // Looking from (+X, -Y, +Z), +X projects to the right.
        // Render unlike boxes so a horizontal reflection changes the result.
        let mut mesh = make_box(1.0, 1.0, 1.0, 0);
        let mut marker = make_box(0.3, 0.3, 0.3, 0);
        for p in &mut marker.verts {
            p.x += 3.0;
        }
        mesh.append_mesh(&marker);
        render_view_png_bytes(&mesh, 256, "iso").unwrap();
        RENDER_POOL.with(|pool| {
            let fb = pool.borrow();
            let mut count = [0; 2];
            for (i, &depth) in fb.zbuf.iter().enumerate() {
                if depth < 2.0 {
                    count[(i % fb.w >= fb.w / 2) as usize] += 1;
                }
            }
            assert!(count[1] > 100 && count[0] > 4 * count[1], "{count:?}");
        });
    }

    /// Background pixels whose four neighbours are all drawn: holes in a convex solid.
    fn enclosed_background_pixels() -> Vec<(usize, usize)> {
        RENDER_POOL.with(|pool| {
            let fb = pool.borrow();
            let drawn = |x: usize, y: usize| fb.zbuf[y * fb.w + x] < 2.0;
            let mut holes = Vec::new();
            for y in 1..fb.h - 1 {
                for x in 1..fb.w - 1 {
                    if !drawn(x, y)
                        && drawn(x - 1, y)
                        && drawn(x + 1, y)
                        && drawn(x, y - 1)
                        && drawn(x, y + 1)
                    {
                        holes.push((x, y));
                    }
                }
            }
            holes
        })
    }

    #[test]
    fn triangles_that_share_an_edge_leave_no_hole_between_them() {
        // In the 512 px sheet the right view puts the box face's diagonal exactly on pixel
        // centres (x + y = 523), where both of the face's triangles meet.
        let mesh = make_box(1.0, 1.0, 1.0, 0);
        render_quad_png_bytes(&mesh, 512).unwrap();
        assert_eq!(enclosed_background_pixels(), []);
    }
}

/// Diagnostic render mode for headless studio PNG previews.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum RenderMode {
    /// Default exterior with the materials of the scene, sharp feature edges, and SSAO.
    #[default]
    Shaded,
    /// Mid-plane cutaway exposing internal walls, blind holes, and clearances with a hatched
    /// cross-section cap.
    Section,
    /// Neutral clay shading with every mesh polygon edge overlaid in dark ink to inspect
    /// tessellation density and bevel topology.
    Wire,
    /// Shaded view with orthographic axis ruler ticks, faint background grid, and a calibrated
    /// scale bar + bounding-box dimension readout.
    Scale,
}

impl RenderMode {
    /// Parse a CLI/MCP render mode name (`shaded`, `section`, `wire`, `scale`).
    ///
    /// # Errors
    /// Returns an error string on unrecognized names.
    pub fn parse(s: &str) -> Result<Self, String> {
        match s.trim().to_ascii_lowercase().as_str() {
            "shaded" | "default" | "studio" => Ok(Self::Shaded),
            "section" | "cutaway" | "cross" => Ok(Self::Section),
            "wire" | "wireframe" | "clay" => Ok(Self::Wire),
            "scale" | "ruler" | "dim" | "dimensioned" => Ok(Self::Scale),
            other => Err(format!(
                "unknown render mode '{other}' (expected shaded|section|wire|scale)"
            )),
        }
    }

    /// Canonical lowercase mode name.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Shaded => "shaded",
            Self::Section => "section",
            Self::Wire => "wire",
            Self::Scale => "scale",
        }
    }
}

/// Named preview settings. Defaults preserve the labelled RGB studio view.
#[derive(Clone, Copy, Default)]
pub struct PreviewOptions {
    /// Write an RGBA PNG with a transparent background.
    pub transparent: bool,
    /// Omit view names and quad dividers, and centre each view.
    pub hide_labels: bool,
    /// Visual diagnostic mode (`Shaded`, `Section`, `Wire`, or `Scale`).
    pub mode: RenderMode,
    /// Optional unit symbol (`"mm"`, `"m"`, `"in"`, ...) shown on `RenderMode::Scale` labels.
    pub unit_label: Option<&'static str>,
    /// Opt-in 2x supersampled antialiasing (renders geometry at 2x and box-downsamples; #788).
    pub aa: bool,
    /// Optional explicit dihedral crease-angle threshold in degrees for feature-edge lines (#788).
    pub crease_angle_deg: Option<f64>,
}

fn render_views_to_png(
    mesh: &PolyMesh,
    size: usize,
    views: &[ViewSpec<'_>],
    options: PreviewOptions,
    scene: Option<&crate::Scene>,
) -> Result<Vec<u8>, String> {
    render_framebuffer(mesh, size, size, views, options, None, scene)
}

/// Render one explicitly framed view. The camera's vertical span or field of
/// view stays fixed when the aspect ratio changes.
pub fn render_camera_png_bytes(mesh: &PolyMesh, camera: &Camera) -> Result<Vec<u8>, String> {
    render_camera_with_lights(mesh, camera, None)
}

/// The same explicit framing under the lamps of the script, including turntable frames.
pub fn render_camera_with_lights(mesh: &PolyMesh, camera: &Camera, scene: Option<&crate::Scene>) -> Result<Vec<u8>, String> {
    let frame = Frame::new(camera, mesh)?;
    let clipped = frame.clip(mesh);
    let vp = (0, 0, camera.width as i32, camera.height as i32);
    render_framebuffer(clipped.as_ref().unwrap_or(mesh), camera.width, camera.height,
        &[("", frame.axes, vp)], PreviewOptions::default(), Some(&frame), scene)
}

fn render_framebuffer(
    mesh: &PolyMesh,
    width: usize,
    height: usize,
    views: &[ViewSpec<'_>],
    options: PreviewOptions,
    frame: Option<&Frame>,
    scene: Option<&crate::Scene>,
) -> Result<Vec<u8>, String> {
    if frame.is_none() && (mesh.faces.is_empty() || mesh.verts.is_empty()) {
        return Err(crate::formats::table::NO_FACES.into());
    }

    let mesh = &*with_places(mesh, 1.0, true);
    // Triangles as indices alone. Everything else about a corner is looked up for the triangles
    // that reach the picture, so a dense mesh does not hold a second copy of its attributes.
    struct RenderTri {
        face: u32,
        /// Which corners of the face.
        corners: [u32; 3],
        blend_slot: u32,
        is_trans: bool,
        /// Some of it is not there, as its image or the colours of its corners say.
        is_cut_out: bool,
        double_sided: bool,
    }

    let wire = options.mode == RenderMode::Wire;
    let materials: &[Material] = if wire { &[] } else { &mesh.materials };
    let images = Images::read(materials, width.max(height));
    // The last one is for faces without a material: clay in the wire view, or the default blue.
    let mut surfaces: Vec<Surface<'_>> = materials.iter().map(|m| images.surface(m)).collect();
    surfaces.push(images.surface(&Material {
        color: if wire { [0.84, 0.85, 0.87, 1.0] } else { [0.66, 0.75, 0.86, 1.0] },
        ..Material::default()
    }));
    let no_material = surfaces.len() - 1;
    // Without a material, vertex colours are the colour itself.
    surfaces.push(Surface { base: [1.0; 3], ..surfaces[no_material] });
    let only_paint = surfaces.len() - 1;
    let has_paint = |f: &crate::mesh::Face| !wire && !f.colors.is_empty() && f.colors.len() == f.verts.len();

    let corner_alpha = |f: &crate::mesh::Face, corner: usize| {
        surfaces[f.mat_id as usize].opacity * if has_paint(f) { f.colors[corner][3].clamp(0.0, 1.0) } else { 1.0 }
    };

    let (corner_normals, corner_offsets) = if mesh.has_any_smooth() {
        mesh.compute_corner_normals_flat()
    } else {
        (Vec::new(), Vec::new())
    };

    let mut tris: Vec<RenderTri> = Vec::with_capacity(mesh.faces.len() * 2);
    let mut translucent_faces = Vec::new();
    let mut opacities = Vec::new();
    let mut face_normals: Vec<Vec3> = Vec::with_capacity(mesh.faces.len());
    let mut edge_runs: Vec<(u64, u32)> = Vec::with_capacity(mesh.faces.len() * 4);
    for (fi, f) in mesh.faces.iter().enumerate() {
        let n = mesh.face_normal(fi);
        face_normals.push(n);
        let material = materials.get(f.mat_id as usize);
        let mut alpha = material.map_or(1.0, |_| surfaces[f.mat_id as usize].opacity);
        let double_sided = material.is_some_and(|m| m.double_sided);
        if has_paint(f) {
            alpha *= f.colors.iter().map(|c| c[3].clamp(0.0, 1.0)).sum::<f32>() / f.colors.len() as f32;
        }
        let image = material.and_then(|_| surfaces[f.mat_id as usize].image).filter(|_| f.uvs.len() == f.verts.len());
        let least_of_image = image.map_or(1.0, |image| image.least_alpha);
        let (mut is_trans, mut is_cut_out) = (alpha < 0.995, false);
        match material.and_then(|m| m.alpha_rule) {
            Some(AlphaRule::Mask(level)) if surfaces[f.mat_id as usize].glass <= 1e-4 => {
                let alphas = (0..f.verts.len()).map(|corner| corner_alpha(f, corner));
                if alphas.clone().fold(0.0, f32::max) < level {
                    continue;
                }
                // What is there hides what is behind it.
                is_cut_out = alphas.fold(1.0, f32::min) * least_of_image < level;
                is_trans = false;
            }
            Some(AlphaRule::Blend) => is_trans |= least_of_image < 0.995,
            _ => {}
        }
        let nv_f = f.verts.len();
        if !is_trans && !is_cut_out {
            for i in 0..nv_f {
                let u = f.verts[i];
                let v = f.verts[(i + 1) % nv_f];
                if u != v {
                    let (lo, hi) = if u < v { (u as u64, v as u64) } else { (v as u64, u as u64) };
                    edge_runs.push(((lo << 32) | hi, fi as u32));
                }
            }
        }
        if n.len_sq() <= 1e-18 {
            continue;
        }
        let blend_slot = translucent_faces.len() as u32;
        if is_trans {
            translucent_faces.push(fi);
        }
        // Keep the original corner index for each attribute, even when a vertex is reused.
        tris.extend(mesh.triangulate_face_corners(fi).into_iter().map(|corners| RenderTri {
            face: fi as u32,
            corners: corners.map(|i| i as u32),
            blend_slot,
            is_trans,
            is_cut_out,
            double_sided,
        }));
        if is_trans {
            opacities.push(alpha);
        }
    }

    let blend_faces = blend::prepare(mesh, &face_normals, &translucent_faces);

    // Collect crisp feature edges in world space (respecting per-part smooth_spans, explicit
    // smooth(angle=), and PreviewOptions.crease_angle_deg) so symmetric corners render identically
    // (#788). On default auto-smooth (35 deg), use 25 deg between distinct/planar faces (so 31.4 deg
    // chamfer miters stay crisp across all corners) while keeping 35 deg on faces sharing the same
    // curved analytic surface (so 12-16 seg cylinders/spheres stay smooth).
    edge_runs.sort_unstable();
    let default_smooth = crate::mesh::DEFAULT_SMOOTH_ANGLE_DEG;
    let has_smooth_spans = !mesh.smooth_spans().is_empty();
    let cos_for = |smooth_opt: Option<f64>, same_curved_surface: bool| -> f64 {
        let explicit = options.crease_angle_deg.or_else(|| {
            smooth_opt.filter(|a| (*a - default_smooth).abs() > 1e-6)
        });
        let deg = match explicit {
            Some(a) => a.clamp(0.0, 180.0),
            None if same_curved_surface => default_smooth,
            None => 25.0,
        };
        deg.to_radians().cos()
    };
    let global_planar_cos = cos_for(mesh.smooth_angle_deg, false);
    let global_curved_cos = cos_for(mesh.smooth_angle_deg, true);
    let mut feature_edges: Vec<(usize, usize)> = Vec::new();
    let mut ei = 0usize;
    while ei < edge_runs.len() {
        let key = edge_runs[ei].0;
        let mut ej = ei + 1;
        while ej < edge_runs.len() && edge_runs[ej].0 == key {
            ej += 1;
        }
        let is_sharp = if options.mode == RenderMode::Wire || ej - ei != 2 {
            true
        } else {
            let f0 = edge_runs[ei].1 as usize;
            let f1 = edge_runs[ei + 1].1 as usize;
            let n0 = face_normals[f0];
            let n1 = face_normals[f1];
            if n0.len_sq() > 1e-18 && n1.len_sq() > 1e-18 {
                let same_curved_surface = match (mesh.faces[f0].surface, mesh.faces[f1].surface) {
                    (Some(s0), Some(s1)) if s0.id == s1.id => mesh
                        .surfaces
                        .get(s0.id as usize)
                        .is_some_and(|s| {
                            !matches!(s, crate::analytic::AnalyticSurface::Plane { .. })
                        }),
                    _ => false,
                };
                let thresh = if has_smooth_spans {
                    let c0 = cos_for(mesh.face_smooth_policy(f0).0, same_curved_surface);
                    let c1 = cos_for(mesh.face_smooth_policy(f1).0, same_curved_surface);
                    c0.max(c1)
                } else if same_curved_surface {
                    global_curved_cos
                } else {
                    global_planar_cos
                };
                n0.dot(n1) < thresh
            } else {
                false
            }
        };
        if is_sharp {
            feature_edges.push(((key >> 32) as usize, (key & 0xFFFF_FFFF) as usize));
        }
        ei = ej;
    }

    let vertices = |t: &RenderTri| t.corners.map(|c| mesh.faces[t.face as usize].verts[c as usize]);
    let center = mesh.aabb().center();
    let lamps = materials::lamps(scene.filter(|_| options.mode == RenderMode::Shaded), center);
    let describe = |t: &RenderTri, proj_verts: &[[f32; 3]], to_eye: Vec3| {
        let fi = t.face as usize;
        let f = &mesh.faces[fi];
        let vertices = vertices(t);
        // The side that faces the eye is the one that gets the light.
        let flip = if face_normals[fi].dot(to_eye) < -0.05 { -1.0 } else { 1.0 };
        let normals = match corner_offsets.get(fi) {
            Some(first) => t.corners.map(|c| corner_normals[first + c as usize]),
            None => [face_normals[fi]; 3],
        };
        // Vertex colours tint the material.
        let paint = has_paint(f).then(|| t.corners.map(|c| {
            let [r, g, b, _] = f.colors[c as usize];
            [r, g, b].map(|v| to_linear(v.clamp(0.0, 1.0)))
        }));
        let surface = match f.mat_id as usize {
            material if material < no_material => material,
            _ if paint.is_some() => only_paint,
            _ => no_material,
        };
        let texture = materials.get(f.mat_id as usize).and_then(|m| m.base_color_tex.as_ref().or(m.emissive_tex.as_ref()));
        let (wrap, sharp) = materials::sampler(texture);
        let is_cap = options.mode == RenderMode::Section && f.has_tag("bisect_cap");
        Patch {
            surface: &surfaces[surface],
            screen: vertices.map(|v| proj_verts[v]),
            places: vertices.map(|v| materials::array(mesh.verts[v] - center)),
            normals: normals.map(|n| materials::array(n * flip)),
            paint,
            // As in a GLB, an image needs the coordinates of the face. They start at its lowest row, and the image at its top.
            uvs: (texture.is_some() && f.uvs.len() == f.verts.len()).then(|| {
                t.corners.map(|c| {
                    let [u, v] = f.uvs[c as usize];
                    [u, 1.0 - v]
                })
            }),
            wrap,
            sharp,
            stripes: is_cap.then_some([[238, 146, 108], [72, 38, 30]]),
        }
    };

    // Reusable per-view projected vertex buffer (each vertex projected ONCE per view)
    let mut proj_verts: Vec<[f32; 3]> = vec![[0.0; 3]; mesh.verts.len()];

    RENDER_POOL.with(|pool| {
        let mut fb = pool.borrow_mut();
        let ss = if options.aa && frame.is_none() && width <= 2048 && height <= 2048 {
            2usize
        } else {
            1usize
        };
        let rw = width * ss;
        let rh = height * ss;
        fb.reset(rw, rh);
        fb.alpha.clear();
        if options.transparent {
            fb.alpha.resize(rw * rh, 0);
        }

        struct OrthoScaleMetrics {
            u_min: f64,
            u_max: f64,
            v_min: f64,
            v_max: f64,
            u_mid: f64,
            v_mid: f64,
            cx: f64,
            cy: f64,
            scale: f64,
        }
        struct DeferredOverlay<'a> {
            label: &'a str,
            vp: (i32, i32, i32, i32),
            metrics: Option<OrthoScaleMetrics>,
        }
        let mesh_size = mesh.aabb().size();
        let mut deferred_overlays: Vec<DeferredOverlay<'_>> = Vec::with_capacity(views.len());
        for (label, cam, orig_vp) in views {
            let ssi = ss as i32;
            let vp = (
                orig_vp.0 * ssi,
                orig_vp.1 * ssi,
                orig_vp.2 * ssi,
                orig_vp.3 * ssi,
            );
            let mut ortho_metrics: Option<OrthoScaleMetrics> = None;
            let ssao_vp = if let Some(frame) = frame {
                for (dst, &p) in proj_verts.iter_mut().zip(&mesh.verts) {
                    let [x, y, d] = frame.project(p);
                    *dst = [x as f32, y as f32, frame.buffer_depth(d) as f32];
                }
                vp
            } else {
                let ssf = ss as f64;
                let vpw1 = (orig_vp.2 - orig_vp.0) as f64;
                let vph1 = (orig_vp.3 - orig_vp.1) as f64;
                let (u_min, u_max, v_min, v_max, d_min, d_max) = project_view_bounds(&mesh.verts, cam);
                let u_mid = 0.5 * (u_min + u_max);
                let v_mid = 0.5 * (v_min + v_max);
                let (u_span, v_span, d_span) = (u_max - u_min, v_max - v_min, d_max - d_min);
                // A flat part has no span in one direction, and still needs a number to divide by.
                let least = 1e-6 * u_span.max(v_span).max(d_span);
                let (u_span, v_span, d_span) = (u_span.max(least), v_span.max(least), d_span.max(least));
                let inv_d_span = 1.0 / d_span;
                let label_pad1 = if options.hide_labels { 0.0 } else { 22.0f64.min(vph1 * 0.12) };
                let (left_pad1, bot_pad1, fill_frac) = if options.mode == RenderMode::Scale {
                    (22.0f64.min(vpw1 * 0.12), 18.0f64.min(vph1 * 0.10), 0.78)
                } else {
                    (0.0, 0.0, 0.86)
                };
                let scale1 = (fill_frac * (vpw1 - left_pad1) / u_span)
                    .min(fill_frac * (vph1 - label_pad1 - bot_pad1) / v_span);
                let cx1 = orig_vp.0 as f64 + left_pad1 + 0.5 * (vpw1 - left_pad1);
                let cy1 = orig_vp.1 as f64 + label_pad1 + 0.5 * (vph1 - label_pad1 - bot_pad1);
                ortho_metrics = Some(OrthoScaleMetrics {
                    u_min,
                    u_max,
                    v_min,
                    v_max,
                    u_mid,
                    v_mid,
                    cx: cx1,
                    cy: cy1,
                    scale: scale1,
                });

                let cx = cx1 * ssf;
                let cy = cy1 * ssf;
                let scale = scale1 * ssf;
                for (dst, &p) in proj_verts.iter_mut().zip(&mesh.verts) {
                    let sx = cx + (p.dot(cam.right) - u_mid) * scale;
                    let sy = cy - (p.dot(cam.up) - v_mid) * scale;
                    let sz = (p.dot(cam.fwd) - d_min) * inv_d_span;
                    *dst = [sx as f32, sy as f32, sz as f32];
                }

                // Tight screen bounds derived directly from projected extents (zero per-triangle overhead!)
                let half_u = 0.5 * (u_max - u_min) * scale;
                let half_v = 0.5 * (v_max - v_min) * scale;
                (
                    ((cx - half_u).floor() as i32 - 2).max(vp.0),
                    ((cy - half_v).floor() as i32 - 2).max(vp.1),
                    ((cx + half_u).ceil() as i32 + 2).min(vp.2),
                    ((cy + half_v).ceil() as i32 + 2).min(vp.3),
                )
            };
            let eye = frame.filter(|f| f.perspective).map(|f| f.eye);
            let studio = materials::studio(cam, eye, center, &lamps);
            let eye_depth = frame.and_then(Frame::eye_depth);
            let to_eye = |t: &RenderTri| eye.map_or(-cam.fwd, |eye| (eye - mesh.verts[vertices(t)[0]]).normalized());
            let depths = blend::depths(mesh, &blend_faces, &proj_verts);
            let mut translucent_indices = Vec::new();
            for (ti, t) in tris.iter().enumerate() {
                // Backface cull on outward-wound solids unless double_sided.
                if !t.double_sided && face_normals[t.face as usize].dot(to_eye(t)) < -0.05 {
                    continue;
                }
                if t.is_trans {
                    let group = blend_faces[t.blend_slot as usize].group;
                    translucent_indices.push((depths[group] as f32, group, ti));
                    continue;
                }
                let f = &mesh.faces[t.face as usize];
                if let (true, Some(AlphaRule::Mask(level))) = (t.is_cut_out, materials.get(f.mat_id as usize).and_then(|m| m.alpha_rule)) {
                    let alphas = t.corners.map(|corner| corner_alpha(f, corner as usize));
                    fb.place_cut_out(ti as u32, &describe(t, &proj_verts, to_eye(t)), alphas, level, eye_depth, vp);
                    continue;
                }
                fb.place(ti as u32, vertices(t).map(|v| proj_verts[v]), vp);
            }
            fb.shade(vp, &studio, eye_depth, &mut |ti| {
                let t = &tris[ti as usize];
                describe(t, &proj_verts, to_eye(t))
            });

            if options.transparent {
                fb.mark_drawn(vp);
            }

            // Crisp dark feature edges on opaque geometry
            let infinity_depth = frame
                .filter(|f| f.perspective)
                .map(|f| f.buffer_depth(f64::INFINITY) as f32);
            let edge_col = if options.mode == RenderMode::Wire {
                [26, 34, 46]
            } else {
                [32, 42, 58]
            };
            for &(a, b) in &feature_edges {
                fb.draw_line_z(proj_verts[a], proj_verts[b], edge_col, infinity_depth, vp, &|ti| {
                    vertices(&tris[ti as usize]).map(|v| proj_verts[v])
                });
            }

            // Fast branchless 3x3 depth-discontinuity silhouette & screen-space cavity AO pass
            fb.darken_creases_and_outlines(ssao_vp);

            // Back-to-front alpha-blended translucent pass (tested against opaque zbuf)
            if !translucent_indices.is_empty() {
                translucent_indices.sort_unstable_by(|a, b| {
                    // Keep each patch together even when several share a depth.
                    b.0.total_cmp(&a.0).then_with(|| a.1.cmp(&b.1)).then_with(|| a.2.cmp(&b.2))
                });
                for &(_, _, ti) in &translucent_indices {
                    let t = &tris[ti];
                    let patch = describe(t, &proj_verts, to_eye(t));
                    let surface = Surface { opacity: opacities[t.blend_slot as usize], ..*patch.surface };
                    fb.glaze(&Patch { surface: &surface, ..patch }, &studio, eye_depth, vp);
                }
            }

            deferred_overlays.push(DeferredOverlay {
                label,
                vp: *orig_vp,
                metrics: ortho_metrics,
            });
        }

        if ss == 2 {
            fb.halve(width, height);
        }

        for DeferredOverlay {
            label,
            vp: orig_vp,
            metrics: ortho_metrics,
        } in deferred_overlays
        {
            if options.mode == RenderMode::Scale {
                if let Some(m) = ortho_metrics {
                    let is_iso = label.starts_with("ISO");
                    draw_scale_overlay(
                        &mut fb,
                        orig_vp,
                        (m.u_min, m.u_max, m.v_min, m.v_max),
                        (m.u_mid, m.v_mid, m.cx, m.cy, m.scale),
                        !is_iso,
                        mesh_size,
                        options.unit_label,
                        is_iso || views.len() == 1,
                    );
                }
            }

            if !options.hide_labels {
                let tag = match options.mode {
                    RenderMode::Shaded => label.to_string(),
                    RenderMode::Section => format!("{label}-SEC"),
                    RenderMode::Wire => format!("{label}-WIRE"),
                    RenderMode::Scale => format!("{label}-SCALE"),
                };
                fb.draw_label(orig_vp.0 + 8, orig_vp.1 + 8, &tag);
            }
        }

        if views.len() > 1 && !options.hide_labels {
            for x in 0..width as i32 {
                fb.set_px(x, (height / 2) as i32, 196, 204, 218);
            }
            for y in 0..height as i32 {
                fb.set_px((width / 2) as i32, y, 196, 204, 218);
            }
        }

        Ok(fb.to_png())
    })
}

/// Render a 2x2 multi-view orthographic + isometric contact sheet of `mesh` into a PNG file.
/// `size` is the total square width & height in pixels (e.g. `512` -> four 256x256 views).
pub fn render_quad_png(mesh: &PolyMesh, path: &Path, size: usize) -> Result<(), String> {
    let bytes = render_quad_png_bytes(mesh, size)?;
    let f = File::create(path).map_err(|e| format!("create {}: {e}", path.display()))?;
    let mut w = BufWriter::new(f);
    w.write_all(&bytes).map_err(|e| e.to_string())?;
    w.flush().map_err(|e| e.to_string())
}

/// True when an orthographic quad panel would show only a thin edge strip: its
/// two projected extents differ by more than 8:1 (#462; counted from the part
/// bounding boxes of 104 print scenes, 12 panels were past 8:1, nearly all flat
/// parts seen edge-on from the front and the right).
fn quad_panel_edge_on(a: f64, b: f64) -> bool {
    let hi = a.max(b);
    let lo = a.min(b);
    hi > 0.0 && (lo <= 0.0 || hi / lo > 8.0)
}

/// Render a 2x2 studio contact sheet directly to PNG bytes in memory (<3 ms for 512x512).
/// Each quadrant independently frames the mesh's exact 2D projected extents so elongated props stay readable.
/// An orthographic panel whose projected extents differ by more than 8:1 would
/// show only an edge, so it is swapped for an isometric from another corner
/// (labelled ISO-B/-L/-F) instead (#462). Balanced parts keep F/R/T/ISO.
pub fn render_quad_png_bytes(mesh: &PolyMesh, size: usize) -> Result<Vec<u8>, String> {
    render_view_png_with_options(mesh, size, "quad", PreviewOptions::default())
}

fn render_quad(mesh: &PolyMesh, size: usize, options: PreviewOptions, scene: Option<&crate::Scene>) -> Result<Vec<u8>, String> {
    let bb = mesh.aabb();
    let extents = if bb.is_valid() { bb.size() } else { Vec3::ZERO };
    let views = quad_view_specs(extents, size);
    render_views_to_png(mesh, size, &views, options, scene)
}

/// The four quad panels for a part with `extents`, at total `size` pixels:
/// F/R/T/ISO, with any edge-on orthographic panel swapped for the next
/// alternate-corner isometric (see `quad_panel_edge_on`).
fn quad_view_specs(extents: Vec3, size: usize) -> [ViewSpec<'static>; 4] {
    let half = size / 2;
    // Alternate isometric corners, consumed in panel order by swapped panels.
    // Each entry: (label, look direction); the camera sits opposite it.
    let alt_isos: [(&'static str, Vec3); 3] = [
        ("ISO-B", Vec3::new(-1.0, -1.0, -0.78)), // from back-right-above
        ("ISO-L", Vec3::new(1.0, -1.0, -0.78)),  // from back-left-above
        ("ISO-F", Vec3::new(1.0, 1.0, -0.78)),   // from front-left-above
    ];
    let mut alt = alt_isos.iter();
    let mut panel = |label: &'static str,
                     cam: OrthoCam,
                     proj: (f64, f64),
                     vp: (i32, i32, i32, i32)|
     -> ViewSpec<'static> {
        if quad_panel_edge_on(proj.0, proj.1) {
            if let Some(&(alt_label, dir)) = alt.next() {
                return (alt_label, OrthoCam::from_dir(dir, Vec3::Z), vp);
            }
        }
        (label, cam, vp)
    };
    [
        panel(
            "F",
            OrthoCam::from_dir(Vec3::new(0.0, 1.0, 0.0), Vec3::Z),
            (extents.x, extents.z),
            (0, 0, half as i32, half as i32),
        ),
        panel(
            "R",
            OrthoCam::from_dir(Vec3::new(-1.0, 0.0, 0.0), Vec3::Z),
            (extents.y, extents.z),
            (half as i32, 0, size as i32, half as i32),
        ),
        panel(
            "T",
            OrthoCam::from_dir(Vec3::new(0.0, 0.0, -1.0), Vec3::Y),
            (extents.x, extents.y),
            (0, half as i32, half as i32, size as i32),
        ),
        (
            "ISO",
            OrthoCam::from_dir(Vec3::new(-1.0, 1.0, -0.78), Vec3::Z),
            (half as i32, half as i32, size as i32, size as i32),
        ),
    ]
}

/// Render a named view (`quad`, `front`, `back`, `right`, `left`, `top`, `iso`) directly to PNG bytes.
pub fn render_view_png_bytes(mesh: &PolyMesh, size: usize, view: &str) -> Result<Vec<u8>, String> {
    render_view_png_with_options(mesh, size, view, PreviewOptions::default())
}

/// Render a named PNG preview with explicit background, label, and diagnostic mode settings.
pub fn render_view_png_with_options(
    mesh: &PolyMesh,
    size: usize,
    view: &str,
    options: PreviewOptions,
) -> Result<Vec<u8>, String> {
    render_view_png_with_lights(mesh, size, view, options, None)
}

/// A preview under the lights of a scene. A scene without lights gets the studio.
pub fn render_view_png_with_lights(
    mesh: &PolyMesh,
    size: usize,
    view: &str,
    options: PreviewOptions,
    scene: Option<&crate::Scene>,
) -> Result<Vec<u8>, String> {
    let size = size.clamp(128, 2048);
    let vp = (0, 0, size as i32, size as i32);
    let view_lc = view.to_ascii_lowercase();
    let sectioned: Option<PolyMesh> = if options.mode == RenderMode::Section {
        let bb = mesh.aabb();
        if bb.is_valid() {
            let c = bb.center();
            let dir = match view_lc.as_str() {
                "back" | "b" => Vec3::new(0.0, 1.0, 0.0),
                "right" | "r" => Vec3::new(1.0, 0.0, 0.0),
                "left" | "l" => Vec3::new(-1.0, 0.0, 0.0),
                "top" | "t" => Vec3::new(0.0, 0.0, 1.0),
                _ => Vec3::new(0.0, -1.0, 0.0),
            };
            let offset = c.dot(dir);
            crate::remesh::bisect_mesh(mesh, dir, offset, false, 0)
                .ok()
                .filter(|m| !m.faces.is_empty() && !m.verts.is_empty())
        } else {
            None
        }
    } else {
        None
    };
    let target = sectioned.as_ref().unwrap_or(mesh);
    match view_lc.as_str() {
        "quad" | "all" => render_quad(target, size, options, scene),
        "front" | "f" => render_views_to_png(
            target,
            size,
            &[("FRONT", OrthoCam::from_dir(Vec3::new(0.0, 1.0, 0.0), Vec3::Z), vp)],
            options,
            scene,
        ),
        "back" | "b" => render_views_to_png(
            target,
            size,
            &[("BACK", OrthoCam::from_dir(Vec3::new(0.0, -1.0, 0.0), Vec3::Z), vp)],
            options,
            scene,
        ),
        "right" | "r" => render_views_to_png(
            target,
            size,
            &[("RIGHT", OrthoCam::from_dir(Vec3::new(-1.0, 0.0, 0.0), Vec3::Z), vp)],
            options,
            scene,
        ),
        "left" | "l" => render_views_to_png(
            target,
            size,
            &[("LEFT", OrthoCam::from_dir(Vec3::new(1.0, 0.0, 0.0), Vec3::Z), vp)],
            options,
            scene,
        ),
        "top" | "t" => render_views_to_png(
            target,
            size,
            &[("TOP", OrthoCam::from_dir(Vec3::new(0.0, 0.0, -1.0), Vec3::Y), vp)],
            options,
            scene,
        ),
        "iso" | "hero" => render_views_to_png(
            target,
            size,
            &[("ISO", OrthoCam::from_dir(Vec3::new(-1.0, 1.0, -0.78), Vec3::Z), vp)],
            options,
            scene,
        ),
        other => Err(format!(
            "unknown render view '{other}' (expected quad|front|back|right|left|top|iso)"
        )),
    }
}

/// Render a named view with explicit [`PreviewOptions`] to a PNG file.
pub fn render_view_png_file_with_options(
    mesh: &PolyMesh,
    path: &Path,
    size: usize,
    view: &str,
    options: PreviewOptions,
) -> Result<(), String> {
    let bytes = render_view_png_with_options(mesh, size, view, options)?;
    let f = File::create(path).map_err(|e| format!("create {}: {e}", path.display()))?;
    let mut w = BufWriter::new(f);
    w.write_all(&bytes).map_err(|e| e.to_string())?;
    w.flush().map_err(|e| e.to_string())
}

fn nice_tick_step(target: f64) -> f64 {
    if !target.is_finite() || target <= 0.0 {
        return 1.0;
    }
    let exp = target.log10().floor();
    let pow10 = 10.0_f64.powf(exp);
    let frac = target / pow10;
    let nice = if frac <= 1.5 {
        1.0
    } else if frac <= 3.5 {
        2.0
    } else if frac <= 7.5 {
        5.0
    } else {
        10.0
    };
    nice * pow10
}

fn fmt_tick_num(v: f64) -> String {
    let whole_number = v.round();
    if v == 0.0 || (whole_number != 0.0 && (v - whole_number).abs() < 1e-4 && v.abs() < 1e6) {
        format!("{}", whole_number as i64)
    } else if v.abs() >= 10.0 {
        format!("{v:.1}")
    } else if v.abs() >= 0.1 {
        format!("{v:.2}")
    } else {
        length_text(v, v, 3)
    }
}

#[expect(
    clippy::too_many_arguments,
    reason = "self-contained orthographic ruler/scale overlay taking viewport, projection bounds, and unit metadata"
)]
fn draw_scale_overlay(
    fb: &mut Framebuffer,
    vp: (i32, i32, i32, i32),
    bounds: (f64, f64, f64, f64),
    proj: (f64, f64, f64, f64, f64),
    is_ortho: bool,
    mesh_size: Vec3,
    unit_label: Option<&str>,
    show_size_banner: bool,
) {
    let (u_min, u_max, v_min, v_max) = bounds;
    let (u_mid, v_mid, cx, cy, scale) = proj;
    if !scale.is_finite() || scale <= 0.0 {
        return;
    }
    let ruler_col = [74, 88, 108];
    let grid_col = [224, 230, 240];
    let vpw = (vp.2 - vp.0) as f64;
    let vph = (vp.3 - vp.1) as f64;
    let step = nice_tick_step((u_max - u_min).max(v_max - v_min) / 4.5);

    if is_ortho && vpw >= 96.0 && vph >= 96.0 {
        let axis_y = vp.3 - 14;
        let axis_x = vp.0 + 18;
        fb.draw_hline(axis_x, vp.2 - 6, axis_y, ruler_col, vp);
        fb.draw_vline(axis_x, vp.1 + 22, axis_y, ruler_col, vp);

        let u_start = (u_min / step).floor() as i64;
        let u_end = (u_max / step).ceil() as i64;
        let mut last_lbl_x = i32::MIN;
        for k in u_start..=u_end {
            let u = k as f64 * step;
            let sx = (cx + (u - u_mid) * scale).round() as i32;
            if sx <= axis_x + 2 || sx >= vp.2 - 6 {
                continue;
            }
            // Faint background grid line behind rendered mesh pixels
            for y in (vp.1 + 22)..axis_y {
                let pi = y as usize * fb.w + sx as usize;
                if fb.zbuf[pi] > 1.5 {
                    fb.set_px(sx, y, grid_col[0], grid_col[1], grid_col[2]);
                }
            }
            fb.draw_vline(sx, axis_y - 3, axis_y + 2, ruler_col, vp);
            if sx.saturating_sub(last_lbl_x) >= 26 {
                let lbl = fmt_tick_num(u);
                let lw = (lbl.len() as i32) * 4;
                if sx - lw / 2 > axis_x && sx + lw / 2 < vp.2 - 2 {
                    fb.draw_label_small(sx - lw / 2, axis_y + 4, &lbl, ruler_col);
                    last_lbl_x = sx;
                }
            }
        }

        let v_start = (v_min / step).floor() as i64;
        let v_end = (v_max / step).ceil() as i64;
        let mut last_lbl_y = i32::MAX;
        for k in v_start..=v_end {
            let v = k as f64 * step;
            let sy = (cy - (v - v_mid) * scale).round() as i32;
            if sy <= vp.1 + 24 || sy >= axis_y - 2 {
                continue;
            }
            for x in (axis_x + 1)..(vp.2 - 6) {
                let pi = sy as usize * fb.w + x as usize;
                if fb.zbuf[pi] > 1.5 {
                    fb.set_px(x, sy, grid_col[0], grid_col[1], grid_col[2]);
                }
            }
            fb.draw_hline(axis_x - 2, axis_x + 3, sy, ruler_col, vp);
            if last_lbl_y.saturating_sub(sy) >= 14 {
                let lbl = fmt_tick_num(v);
                fb.draw_label_small(vp.0 + 2, sy - 2, &lbl, ruler_col);
                last_lbl_y = sy;
            }
        }
    } else {
        // Calibrated scale bar on ISO panel
        let bar_world = nice_tick_step((vpw * 0.22) / scale);
        let bar_px = (bar_world * scale).round() as i32;
        if bar_px >= 12 && bar_px <= (vp.2 - vp.0) / 2 {
            let bx1 = vp.2 - 10;
            let bx0 = bx1 - bar_px;
            let by = vp.3 - 10;
            fb.draw_hline(bx0, bx1, by, ruler_col, vp);
            fb.draw_hline(bx0, bx1, by - 1, ruler_col, vp);
            fb.draw_vline(bx0, by - 4, by + 2, ruler_col, vp);
            fb.draw_vline(bx1, by - 4, by + 2, ruler_col, vp);
            let unit = unit_label.unwrap_or("");
            let lbl = format!("{}{}", fmt_tick_num(bar_world), unit);
            let lw = (lbl.len() as i32) * 4;
            fb.draw_label_small(bx0 + (bar_px - lw) / 2, by - 9, &lbl, ruler_col);
        }
    }

    if show_size_banner && mesh_size.x.is_finite() {
        let unit = unit_label.unwrap_or("");
        let banner = format!(
            "{}X{}X{}{}",
            fmt_tick_num(mesh_size.x),
            fmt_tick_num(mesh_size.y),
            fmt_tick_num(mesh_size.z),
            unit
        );
        let bw = (banner.len() as i32) * 4;
        if vp.2 - bw - 8 > vp.0 + 48 {
            fb.draw_label_small(vp.2 - bw - 8, vp.1 + 10, &banner, ruler_col);
        }
    }
}

/// Render a named view (`quad`, `front`, `back`, `right`, `left`, `top`, `iso`) to a PNG file.
pub fn render_view_png(mesh: &PolyMesh, path: &Path, size: usize, view: &str) -> Result<(), String> {
    let bytes = render_view_png_bytes(mesh, size, view)?;
    let f = File::create(path).map_err(|e| format!("create {}: {e}", path.display()))?;
    let mut w = BufWriter::new(f);
    w.write_all(&bytes).map_err(|e| e.to_string())?;
    w.flush().map_err(|e| e.to_string())
}

/// Designer-supplied fit designation attached to a bore callout in an SVG blueprint.
///
/// Fit designations are never invented automatically; they appear on a drawing only when
/// explicitly supplied via [`BlueprintOptions::fit_callouts`].
#[derive(Debug, Clone, PartialEq)]
pub struct FitCalloutSpec {
    /// Optional nominal bore diameter (in model units) to target; `None` targets the primary
    /// (largest) standalone bore.
    pub nominal_diameter: Option<f64>,
    /// Fit or tolerance class string, e.g. `"H7"` or `"H7/g6"`.
    pub designation: String,
}

impl FitCalloutSpec {
    /// Parse `"H7"` (primary bore) or `"20=H7"` / `"Ø20=H7"` / `"20:H7"` (targeted nominal bore).
    pub fn parse(spec: &str) -> Result<Self, String> {
        let s = spec.trim();
        if s.is_empty() {
            return Err("fit callout specification must not be empty".into());
        }
        let split = s.find('=').or_else(|| s.find(':'));
        if let Some(idx) = split {
            let dia_part = s[..idx]
                .trim()
                .trim_start_matches('Ø')
                .trim_start_matches('ø')
                .trim();
            let desig = s[idx + 1..].trim();
            if desig.is_empty() {
                return Err(format!("missing fit designation in '{spec}'"));
            }
            let dia = dia_part
                .parse::<f64>()
                .ok()
                .filter(|v| v.is_finite() && *v > 0.0)
                .ok_or_else(|| {
                    format!("invalid nominal bore diameter '{dia_part}' in fit spec '{spec}'")
                })?;
            Ok(Self {
                nominal_diameter: Some(dia),
                designation: desig.to_string(),
            })
        } else {
            Ok(Self {
                nominal_diameter: None,
                designation: s.to_string(),
            })
        }
    }
}

impl std::fmt::Display for FitCalloutSpec {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        if let Some(diameter) = self.nominal_diameter {
            write!(f, "{diameter}=")?;
        }
        f.write_str(&self.designation)
    }
}

/// Opt-in engineering blueprint annotation options.
///
/// [`BlueprintOptions::default`] leaves SVG output byte-for-byte identical to the baseline
/// overall-dimension blueprint.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct BlueprintOptions {
    /// Emit `Ød` bore callouts and `"n × Ød on ØD bolt circle"` patterns on orthographic views
    /// aligned with the bore axis.
    pub feature_callouts: bool,
    /// Designer-supplied ISO fit designations attached to matching bore callouts.
    pub fit_callouts: Vec<FitCalloutSpec>,
}

impl BlueprintOptions {
    #[inline]
    pub fn wants_callouts(&self) -> bool {
        self.feature_callouts || !self.fit_callouts.is_empty()
    }
}

fn format_callout_number(val: f64, unit: crate::units::Unit) -> String {
    let s = precise_length_text(val, val, 3, unit.micrometre_decimals());
    if s.contains('e') {
        return s;
    }
    let trimmed = s.trim_end_matches('0').trim_end_matches('.');
    if trimmed == "-0" || trimmed.is_empty() {
        "0".to_string()
    } else {
        trimmed.to_string()
    }
}

fn escape_svg_text(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn circumcenter_2d(p0: (f64, f64), p1: (f64, f64), p2: (f64, f64)) -> Option<(f64, f64, f64)> {
    let (ax, ay) = p0;
    let (bx, by) = p1;
    let (cx, cy) = p2;
    let d = 2.0 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
    let span = (ax - bx).hypot(ay - by).max((bx - cx).hypot(by - cy)).max((cx - ax).hypot(cy - ay));
    // Three points in a line, or so close to one that the circle would be thousands of times larger.
    if d.abs() <= 1e-4 * span * span {
        return None;
    }
    let a2 = ax * ax + ay * ay;
    let b2 = bx * bx + by * by;
    let c2 = cx * cx + cy * cy;
    let ux = (a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d;
    let uy = (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d;
    let r = (ax - ux).hypot(ay - uy);
    (ux.is_finite() && uy.is_finite() && r.is_finite()).then_some((ux, uy, r))
}

/// Lengths that differ by less than this are one measure. `whole` is the largest side of the part,
/// and `length_text` reads the same share of it as the noise of a sum.
fn same_length(a: f64, b: f64, whole: f64) -> bool {
    (a - b).abs() <= 1e-6 * whole
}

fn detect_bolt_circle(pts: &[(f64, f64)], bore_dia: f64) -> Option<(f64, f64, f64)> {
    if pts.len() < 3 {
        return None;
    }
    let check_center = |cx: f64, cy: f64| -> Option<(f64, f64, f64)> {
        let mut r_sum = 0.0;
        for &(u, v) in pts {
            r_sum += (u - cx).hypot(v - cy);
        }
        let r_mean = r_sum / (pts.len() as f64);
        if r_mean <= 0.5 * bore_dia {
            return None;
        }
        // The callout gives one diameter for all the holes. This leaves room for coordinates that
        // were rounded, such as 14.142 for 20 * cos(45), and not for a hole that is out of place.
        let tol = 1e-4 * r_mean;
        let all_on_circle = pts
            .iter()
            .all(|&(u, v)| ((u - cx).hypot(v - cy) - r_mean).abs() <= tol);
        all_on_circle.then_some((cx, cy, r_mean))
    };

    // First try the arithmetic centroid (exact for all symmetric bolt patterns).
    let inv_n = 1.0 / (pts.len() as f64);
    let mx = pts.iter().map(|p| p.0).sum::<f64>() * inv_n;
    let my = pts.iter().map(|p| p.1).sum::<f64>() * inv_n;
    if let Some(res) = check_center(mx, my) {
        return Some(res);
    }

    // Fallback for partial-arc bolt circles (3+ holes spanning < 360 deg).
    let (ux, uy, _) = circumcenter_2d(pts[0], pts[pts.len() / 2], pts[pts.len() - 1])?;
    check_center(ux, uy)
}

/// Which of `fits` is for the holes of diameter `dia`. A nominal diameter is for the nearest of
/// `diameters`, all the holes of the part, when that one is within 1 %.
fn match_fit(
    dia: f64,
    is_primary_standalone: bool,
    fits: &[FitCalloutSpec],
    diameters: &[f64],
    whole: f64,
) -> Option<usize> {
    let nominal = fits.iter().position(|f| {
        f.nominal_diameter.is_some_and(|nom| {
            let off = (nom - dia).abs();
            let nearest = diameters.iter().map(|d| (nom - d).abs()).fold(f64::INFINITY, f64::min);
            off <= 0.01 * dia && (off <= nearest || same_length(off, nearest, whole))
        })
    });
    let primary = || fits.iter().position(|f| f.nominal_diameter.is_none());
    nominal.or_else(|| is_primary_standalone.then(primary).flatten())
}

/// Refuses a fit that no callout shows: the person asked for a tolerance and the drawing would not
/// have it.
fn check_fits_shown(
    fits: &[FitCalloutSpec],
    shown: &[usize],
    diameters: &[f64],
    whole: f64,
    unit: crate::units::Unit,
) -> Result<(), String> {
    let Some((at, fit)) = fits.iter().enumerate().find(|(at, _)| !shown.contains(at)) else {
        return Ok(());
    };
    let mut sizes = diameters.to_vec();
    sizes.sort_shared_by(|a, b| b.total_cmp(a));
    sizes.dedup_by(|a, b| same_length(*a, *b, whole));
    let name = |d: &f64| format!("Ø{}", format_callout_number(*d, unit));
    let taken = sizes.iter().find_map(|&d| {
        match_fit(d, false, std::slice::from_ref(fit), diameters, whole)?;
        Some((d, &fits[match_fit(d, false, &fits[..at], diameters, whole)?]))
    });
    let names = || sizes.iter().map(name).collect::<Vec<_>>().join(", ");
    Err(match taken {
        _ if sizes.is_empty() => format!("fit {fit} has no effect: the part has no holes"),
        Some((d, other)) => format!("fit {fit} has no effect: {} already has {}", name(&d), other.designation),
        None if fit.nominal_diameter.is_some() => {
            format!("fit {fit} matches no hole. The diameters are {}", names())
        }
        None => format!(
            "fit {fit} is for the largest hole that has no other fit or bolt circle, and there is none. \
             Give it a diameter, such as {}={fit}. The diameters are {}",
            format_callout_number(sizes[0], unit),
            names()
        ),
    })
}

/// Callouts that a view shows with leader lines. The next one would be written over the height of
/// the view.
const MOST_LEADERS: usize = 8;
/// Rows of the hole table in one column. A sheet has two columns.
const TABLE_ROWS: usize = 44;

/// A callout that has no room in its view: its holes have the number of the row.
struct HoleRow {
    /// Such as `TOP`.
    view: &'static str,
    label: String,
}

/// The table of holes, on as many sheets as it needs after the first one.
fn hole_table_sheets(rows: &[HoleRow], title: &str) -> Vec<String> {
    let sheets = rows.len().div_ceil(2 * TABLE_ROWS);
    rows.chunks(2 * TABLE_ROWS)
        .enumerate()
        .map(|(at, page)| {
            let top = 900.0 * (at + 1) as f64;
            let mut svg = format!(
                r##"<rect x="0" y="{top}" width="1200" height="900" fill="#f8fafc"/>
<rect x="20" y="{}" width="1160" height="860" fill="none" stroke="#1e293b" stroke-width="2"/>
<g font-family="ui-monospace, Menlo, monospace" font-size="11" fill="#0f172a">
<text x="36" y="{}" font-size="13" font-weight="700" fill="#475569">HOLES OF {title}, SHEET {} OF {}</text>
"##,
                top + 20.0, top + 46.0, at + 2, sheets + 1
            );
            for (i, row) in page.iter().enumerate() {
                let x = if i < TABLE_ROWS { 36.0 } else { 616.0 };
                let y = top + 78.0 + 18.0 * (i % TABLE_ROWS) as f64;
                let number = at * 2 * TABLE_ROWS + i + 1;
                svg.push_str(&format!(
                    "<text x=\"{x}\" y=\"{y}\">{number}</text>\n<text x=\"{}\" y=\"{y}\">{}</text>\n<text x=\"{}\" y=\"{y}\">{}</text>\n",
                    x + 44.0, row.view, x + 118.0, row.label
                ));
            }
            svg.push_str("</g>\n");
            svg
        })
        .collect()
}

struct BlueprintViewFrame<'a> {
    /// The name of the view, such as `TOP (X-Y)`.
    label: &'static str,
    cam: &'a OrthoCam,
    vx: f64,
    vy: f64,
    vw: f64,
    cx: f64,
    cy: f64,
    u_mid: f64,
    v_mid: f64,
    scale: f64,
    /// Largest side of the part.
    whole: f64,
    unit: crate::units::Unit,
    /// The view looks along the axis of its holes. The isometric one shows the holes at an angle.
    straight: bool,
}

/// `cam` looks along the axis of the hole, or within 5 degrees of it.
fn looks_along(cam: &OrthoCam, bore: &crate::features::CylindricalFeature) -> bool {
    Vec3::from_array(bore.axis).dot(cam.fwd).abs() >= 0.996
}

/// Callouts for `bores`, the holes that this view shows. `diameters` has every hole of the part.
fn emit_view_feature_callouts(
    svg: &mut String,
    bores: &[&crate::features::CylindricalFeature],
    diameters: &[f64],
    frame: &BlueprintViewFrame<'_>,
    fits: &[FitCalloutSpec],
    fits_shown: &mut Vec<usize>,
    table: &mut Vec<HoleRow>,
) {
    let BlueprintViewFrame {
        label: view,
        cam,
        vx,
        vy,
        vw,
        cx,
        cy,
        u_mid,
        v_mid,
        scale,
        whole,
        unit,
        straight,
    } = *frame;
    struct ProjBore {
        u: f64,
        v: f64,
        radius: f64,
        diameter: f64,
    }
    if bores.is_empty() {
        return;
    }
    let mut aligned: Vec<ProjBore> = bores
        .iter()
        .map(|b| {
            let mut c = Vec3::from_array(b.center);
            if !straight {
                // The opening that faces the view.
                let axis = Vec3::from_array(b.axis);
                c += axis * (-0.5 * b.height * axis.dot(cam.fwd).signum());
            }
            ProjBore {
                u: c.dot(cam.right),
                v: c.dot(cam.up),
                radius: b.radius,
                diameter: b.diameter,
            }
        })
        .collect();
    // Sort deterministically: largest diameter first, then (u, v).
    aligned.sort_shared_by(|a, b| {
        b.diameter
            .total_cmp(&a.diameter)
            .then_with(|| a.u.total_cmp(&b.u))
            .then_with(|| a.v.total_cmp(&b.v))
    });

    // One callout holds the bores of one diameter.
    let mut dia_groups: Vec<Vec<usize>> = Vec::new();
    for (i, b) in aligned.iter().enumerate() {
        if let Some(g) = dia_groups
            .iter_mut()
            .find(|g| same_length(aligned[g[0]].diameter, b.diameter, whole))
        {
            g.push(i);
        } else {
            dia_groups.push(vec![i]);
        }
    }

    struct CalloutItem {
        target_x: f64,
        target_y: f64,
        label: String,
        /// The holes of the callout: the center and the radius on the page.
        holes: Vec<[f64; 3]>,
    }
    let mut callouts: Vec<CalloutItem> = Vec::new();
    let mut pcd_rings: Vec<(f64, f64, f64)> = Vec::new();
    let mut bore_crosshairs: Vec<(f64, f64, f64)> = Vec::new();

    // Determine primary standalone bore diameter (largest bore that is not part of a bolt circle).
    let mut group_bolt_circles: Vec<Option<(f64, f64, f64)>> = Vec::with_capacity(dia_groups.len());
    for g in &dia_groups {
        let pts: Vec<(f64, f64)> = g.iter().map(|&idx| (aligned[idx].u, aligned[idx].v)).collect();
        let mean_d = g.iter().map(|&idx| aligned[idx].diameter).sum::<f64>() / (g.len() as f64);
        group_bolt_circles.push(if straight { detect_bolt_circle(&pts, mean_d) } else { None });
    }
    let primary_standalone_group = dia_groups
        .iter()
        .enumerate()
        .filter(|(gi, _)| straight && group_bolt_circles[*gi].is_none())
        .max_by(|(_, a), (_, b)| aligned[a[0]].diameter.total_cmp(&aligned[b[0]].diameter))
        .map(|(gi, _)| gi);

    let to_px = |u: f64, v: f64| -> (f64, f64) {
        (cx + (u - u_mid) * scale, cy - (v - v_mid) * scale)
    };

    for (gi, g) in dia_groups.iter().enumerate() {
        let mean_d = g.iter().map(|&idx| aligned[idx].diameter).sum::<f64>() / (g.len() as f64);
        let d_str = format_callout_number(mean_d, unit);
        let is_primary = primary_standalone_group == Some(gi);
        let fit = match_fit(mean_d, is_primary, fits, diameters, whole);
        fits_shown.extend(fit);
        let fit_suffix = fit
            .map(|at| format!(" {}", escape_svg_text(&fits[at].designation)))
            .unwrap_or_default();

        let holes: Vec<[f64; 3]> = g
            .iter()
            .map(|&idx| {
                let b = &aligned[idx];
                let (bx, by) = to_px(b.u, b.v);
                [bx, by, b.radius * scale]
            })
            .collect();
        if straight {
            bore_crosshairs.extend(holes.iter().map(|&[bx, by, r]| (bx, by, r.clamp(4.0, 14.0))));
        }

        if let Some((pcu, pcv, pcr)) = group_bolt_circles[gi] {
            let (pcx, pcy) = to_px(pcu, pcv);
            pcd_rings.push((pcx, pcy, pcr * scale));
            // Pick the bolt hole closest to the upper-left corner of the view for a clean leader.
            let rep_idx = *g
                .iter()
                .min_by(|&&ia, &&ib| {
                    let (ax, ay) = to_px(aligned[ia].u, aligned[ia].v);
                    let (bx, by) = to_px(aligned[ib].u, aligned[ib].v);
                    (ax + ay).total_cmp(&(bx + by))
                })
                .expect("non-empty bore group");
            let rep = &aligned[rep_idx];
            let (rx, ry) = to_px(rep.u, rep.v);
            let pcd_str = format_callout_number(2.0 * pcr, unit);
            let label = format!(
                "{} × Ø{d_str}{fit_suffix} on Ø{pcd_str} bolt circle",
                g.len()
            );
            callouts.push(CalloutItem {
                target_x: rx,
                target_y: ry,
                label,
                holes,
            });
        } else {
            let rep = &aligned[g[0]];
            let (bx, by) = to_px(rep.u, rep.v);
            // Aim leader arrow at the 45-deg upper-right rim of the bore circle.
            let r_px = if straight { rep.radius * scale } else { 0.0 };
            let rim_x = bx + r_px * std::f64::consts::FRAC_1_SQRT_2;
            let rim_y = by - r_px * std::f64::consts::FRAC_1_SQRT_2;
            let count = if g.len() > 1 { format!("{} × ", g.len()) } else { String::new() };
            let angle = if straight { "" } else { " oblique" };
            let label = format!("{count}Ø{d_str}{fit_suffix}{angle}");
            callouts.push(CalloutItem {
                target_x: rim_x,
                target_y: rim_y,
                label,
                holes,
            });
        }
    }

    svg.push_str(
        r##"<g class="feature-callouts" stroke="#0369a1" stroke-width="1.0" fill="#0369a1" font-family="ui-monospace, Menlo, monospace" font-size="11">
"##,
    );
    // Dashed pitch circles
    for (pcx, pcy, pcr_px) in pcd_rings {
        svg.push_str(&format!(
            r##"<circle cx="{pcx:.2}" cy="{pcy:.2}" r="{pcr_px:.2}" fill="none" stroke-dasharray="6,3,1.5,3" stroke-opacity="0.65"/>
"##
        ));
    }
    // Bore center crosshairs
    for (bx, by, arm) in bore_crosshairs {
        let half = (arm * 0.45).clamp(3.0, 8.0);
        svg.push_str(&format!(
            r##"<line x1="{:.2}" y1="{by:.2}" x2="{:.2}" y2="{by:.2}" stroke-opacity="0.45"/>
<line x1="{bx:.2}" y1="{:.2}" x2="{bx:.2}" y2="{:.2}" stroke-opacity="0.45"/>
"##,
            bx - half,
            bx + half,
            by - half,
            by + half
        ));
    }
    if callouts.len() > MOST_LEADERS {
        let first = table.len() + 1;
        // Holes with one center, such as a bore and its counterbore, share one text.
        let mut centers: Vec<([f64; 3], String)> = Vec::new();
        for item in callouts {
            table.push(HoleRow { view: view.split(' ').next().unwrap_or(view), label: item.label });
            for [x, y, r] in item.holes {
                let number = table.len().to_string();
                match centers.iter_mut().find(|([cx, cy, _], _)| (cx - x).hypot(cy - y) < 1.0) {
                    Some((hole, numbers)) => {
                        hole[2] = hole[2].max(r);
                        numbers.push_str(&format!(", {number}"));
                    }
                    None => centers.push(([x, y, r], number)),
                }
            }
        }
        let [from, to] = [first, table.len()].map(|row| 2 + (row - 1) / (2 * TABLE_ROWS));
        let sheets = if from == to { format!("SHEET {from}") } else { format!("SHEETS {from} TO {to}") };
        svg.push_str(&format!(
            "<text x=\"{:.1}\" y=\"{:.1}\" stroke=\"none\">HOLES {first} TO {}: {sheets}</text>\n",
            vx + 16.0, vy + 42.0, table.len()
        ));
        for ([x, y, r], numbers) in centers {
            // At the right of the hole. At the left when the text would reach the height of the view.
            let reach = std::f64::consts::FRAC_1_SQRT_2 * r + 2.0;
            let width = 0.6 * numbers.len() as f64;
            let (right, left) = (vx + vw - 60.0 - x - reach, x - reach - vx - 16.0);
            let (tx, anchor, room) = if 9.0 * width <= right || right >= left {
                (x + reach, "start", right)
            } else {
                (x - reach, "end", left)
            };
            let font = (room / width).min(9.0);
            svg.push_str(&format!(
                "<text x=\"{tx:.1}\" y=\"{:.1}\" font-size=\"{font:.1}\" text-anchor=\"{anchor}\" stroke=\"none\">{numbers}</text>\n",
                y - reach
            ));
        }
        svg.push_str("</g>\n");
        return;
    }
    // Leader lines stacked neatly along the top margin of the view box (below the view title)
    for (ci, item) in callouts.iter().enumerate() {
        let label_y = vy + 46.0 + (ci as f64) * 18.0;
        let on_right = ci % 2 == 0;
        let (elbow_x, text_x, anchor) = if on_right {
            (vx + vw - 22.0, vx + vw - 18.0, "end")
        } else {
            (vx + 22.0, vx + 18.0, "start")
        };
        let shoulder_x = if on_right {
            (item.target_x + 28.0).min(elbow_x - 16.0)
        } else {
            (item.target_x - 28.0).max(elbow_x + 16.0)
        };
        svg.push_str(&format!(
            r##"<polyline points="{:.1},{:.1} {:.1},{:.1} {:.1},{:.1}" fill="none" marker-start="url(#arr)"/>
<text x="{text_x:.1}" y="{:.1}" text-anchor="{anchor}" stroke="none">{}</text>
"##,
            item.target_x,
            item.target_y,
            shoulder_x,
            label_y,
            elbow_x,
            label_y,
            label_y - 3.0,
            item.label
        ));
    }
    svg.push_str("</g>\n");
}

/// Render a crisp vector 1200x900 orthographic + isometric SVG technical blueprint into a String
/// (using metres for dimension labels).
pub fn render_blueprint_svg_string(mesh: &PolyMesh, title: &str) -> Result<String, String> {
    render_blueprint_svg_string_with_unit(mesh, title, crate::units::Unit::Meter)
}

/// Render a crisp vector 1200x900 orthographic + isometric SVG technical blueprint into a String,
/// labeling dimensions and volume with `unit`.
pub fn render_blueprint_svg_string_with_unit(
    mesh: &PolyMesh,
    title: &str,
    unit: crate::units::Unit,
) -> Result<String, String> {
    render_blueprint_svg_string_with_options(mesh, title, unit, &BlueprintOptions::default())
}

/// Render a crisp vector 1200x900 orthographic + isometric SVG technical blueprint into a String,
/// labeling dimensions and volume with `unit` and optionally emitting bore & bolt-circle callouts.
///
/// A view with many diameters has numbers at its holes, and a table on a second sheet of the same
/// size, below the first one.
pub fn render_blueprint_svg_string_with_options(
    mesh: &PolyMesh,
    title: &str,
    unit: crate::units::Unit,
    opts: &BlueprintOptions,
) -> Result<String, String> {
    let sheets = blueprint_sheets(mesh, title, unit, opts)?;
    let height = 900 * sheets.len();
    let mut svg = format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 1200 {height}\" width=\"1200\" height=\"{height}\">\n"
    );
    svg.extend(sheets);
    svg.push_str("</svg>\n");
    Ok(svg)
}

/// The shapes of each sheet, 1200 x 900. The second one begins at y = 900.
fn blueprint_sheets(
    mesh: &PolyMesh,
    title: &str,
    unit: crate::units::Unit,
    opts: &BlueprintOptions,
) -> Result<Vec<String>, String> {
    let unit_sym = unit.symbol();
    if mesh.faces.is_empty() || mesh.verts.is_empty() {
        return Err(crate::formats::table::NO_FACES.into());
    }
    let inv = crate::invariants::MeshInvariants::compute(mesh);
    let bb = mesh.aabb();
    let sz = bb.size();
    let bores: Vec<crate::features::CylindricalFeature> = if opts.wants_callouts() {
        let mut cylinders = crate::features::extract_features(mesh).cylinders;
        cylinders.retain(|c| c.kind == "bore" && c.arc_deg >= 175.0);
        cylinders
    } else {
        Vec::new()
    };
    let diameters: Vec<f64> = bores.iter().map(|b| b.diameter).collect();
    let mut fits_shown = Vec::new();
    let mut table = Vec::new();

    // Collect crisp feature edges in deterministic lexicographic order (dihedral > 22 deg or boundary)
    let face_normals: Vec<Vec3> = (0..mesh.faces.len()).map(|fi| mesh.face_normal(fi)).collect();
    let mut edge_runs: Vec<(u64, u32)> = Vec::with_capacity(mesh.faces.len() * 4);
    for (fi, f) in mesh.faces.iter().enumerate() {
        let n = f.verts.len();
        for i in 0..n {
            let u = f.verts[i];
            let v = f.verts[(i + 1) % n];
            if u != v {
                let (lo, hi) = if u < v { (u as u64, v as u64) } else { (v as u64, u as u64) };
                edge_runs.push(((lo << 32) | hi, fi as u32));
            }
        }
    }
    edge_runs.sort_unstable();
    let cos_thresh = 22.0f64.to_radians().cos();
    let mut feature_edges: Vec<(Vec3, Vec3)> = Vec::new();
    // Smooth manifold edges with their two face normals: drawn per view where they form the
    // outline (one face toward the viewer, one away), so spheres and cylinder sides show (#188).
    let mut smooth_edges: Vec<(Vec3, Vec3, Vec3, Vec3)> = Vec::new();
    let mut ei = 0usize;
    while ei < edge_runs.len() {
        let key = edge_runs[ei].0;
        let mut ej = ei + 1;
        while ej < edge_runs.len() && edge_runs[ej].0 == key {
            ej += 1;
        }
        let u = (key >> 32) as usize;
        let v = (key & 0xFFFF_FFFF) as usize;
        if ej - ei != 2 || face_normals[edge_runs[ei].1 as usize].dot(face_normals[edge_runs[ei + 1].1 as usize]) < cos_thresh {
            feature_edges.push((mesh.verts[u], mesh.verts[v]));
        } else {
            smooth_edges.push((
                mesh.verts[u],
                mesh.verts[v],
                face_normals[edge_runs[ei].1 as usize],
                face_normals[edge_runs[ei + 1].1 as usize],
            ));
        }
        ei = ej;
    }

    let whole = sz.x.max(sz.y).max(sz.z);
    // A flat part has no span in one direction, and still needs a number to divide by.
    let least_span = 1e-6 * whole;
    let length = |value: f64| precise_length_text(value, whole, 3, unit.micrometre_decimals());

    let w = 1200.0f64;
    let h = 900.0f64;
    let mut svg = String::with_capacity(feature_edges.len() * 140 + 4096);
    svg.push_str(&format!(
        r##"<rect width="{w}" height="{h}" fill="#f8fafc"/>
<rect x="20" y="20" width="1160" height="860" fill="none" stroke="#1e293b" stroke-width="2"/>
<line x1="600" y1="20" x2="600" y2="880" stroke="#cbd5e1" stroke-width="1" stroke-dasharray="6,4"/>
<line x1="20" y1="450" x2="1180" y2="450" stroke="#cbd5e1" stroke-width="1" stroke-dasharray="6,4"/>
<defs><marker id="arr" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#2563eb"/></marker></defs>
"##
    ));

    type BlueprintView = (&'static str, OrthoCam, (f64, f64, f64, f64), Option<(f64, f64)>);
    let views: [BlueprintView; 4] = [
        ("FRONT (X-Z)", OrthoCam::from_dir(Vec3::new(0.0, 1.0, 0.0), Vec3::Z), (20.0, 20.0, 580.0, 430.0), Some((sz.x, sz.z))),
        ("RIGHT (Y-Z)", OrthoCam::from_dir(Vec3::new(-1.0, 0.0, 0.0), Vec3::Z), (600.0, 20.0, 580.0, 430.0), Some((sz.y, sz.z))),
        ("TOP (X-Y)", OrthoCam::from_dir(Vec3::new(0.0, 0.0, -1.0), Vec3::Y), (20.0, 450.0, 580.0, 430.0), Some((sz.x, sz.y))),
        ("ISOMETRIC 3/4", OrthoCam::from_dir(Vec3::new(-1.0, 1.0, -0.78), Vec3::Z), (600.0, 450.0, 580.0, 340.0), None),
    ];

    for (label, cam, (vx, vy, vw, vh), dims) in &views {
        let (u_min, u_max, v_min, v_max, _, _) = project_view_bounds(&mesh.verts, cam);
        let u_mid = 0.5 * (u_min + u_max);
        let v_mid = 0.5 * (v_min + v_max);
        let u_span = (u_max - u_min).max(least_span);
        let v_span = (v_max - v_min).max(least_span);
        let avail_w = if dims.is_some() { vw - 120.0 } else { vw - 50.0 };
        let avail_h = if dims.is_some() { vh - 105.0 } else { vh - 60.0 };
        let scale = (avail_w.max(40.0) / u_span).min(avail_h.max(40.0) / v_span);
        let cx = vx + if dims.is_some() { 0.46 * vw } else { 0.5 * vw };
        let cy = vy + if dims.is_some() { 0.48 * vh } else { 0.52 * vh };

        svg.push_str(&format!(
            r##"<text x="{:.1}" y="{:.1}" font-family="ui-monospace, Menlo, monospace" font-size="13" font-weight="700" fill="#475569">{label}</text>"##,
            vx + 16.0,
            vy + 26.0
        ));
        svg.push('\n');

        // Dimensions span the whole projected model, not only the lines drawn (#188).
        let min_x = cx + (u_min - u_mid) * scale;
        let max_x = cx + (u_max - u_mid) * scale;
        let min_y = cy - (v_max - v_mid) * scale;
        let max_y = cy - (v_min - v_mid) * scale;

        let silhouette = smooth_edges.iter().filter_map(|&(a, b, n1, n2)| {
            let (s1, s2) = (n1.dot(cam.fwd), n2.dot(cam.fwd));
            ((s1 > 1e-9 && s2 <= 1e-9) || (s2 > 1e-9 && s1 <= 1e-9) || (s1 < -1e-9 && s2 >= -1e-9) || (s2 < -1e-9 && s1 >= -1e-9))
                .then_some((a, b))
        });
        let view_edges: Vec<(Vec3, Vec3)> = feature_edges.iter().copied().chain(silhouette).collect();

        let (visible_edges, hidden_edges) = clip_edges_hlr(mesh, cam, &view_edges);
        let emit_edge_list = |svg: &mut String, list: &[(Vec3, Vec3)]| {
            for &(a, b) in list {
                let x0 = cx + (a.dot(cam.right) - u_mid) * scale;
                let y0 = cy - (a.dot(cam.up) - v_mid) * scale;
                let x1 = cx + (b.dot(cam.right) - u_mid) * scale;
                let y1 = cy - (b.dot(cam.up) - v_mid) * scale;
                if (x1 - x0).hypot(y1 - y0) > 0.3 {
                    svg.push_str(&format!(
                        r#"<line x1="{x0:.2}" y1="{y0:.2}" x2="{x1:.2}" y2="{y1:.2}"/>"#
                    ));
                }
            }
        };
        // Orthographic engineering panels show occluded interior features as light dashed hidden
        // lines; the isometric 3/4 panel hides occluded segments cleanly (#146).
        if dims.is_some() && !hidden_edges.is_empty() {
            svg.push_str(
                r##"<g stroke="#94a3b8" stroke-width="0.85" stroke-dasharray="4,3" stroke-linecap="round">"##,
            );
            emit_edge_list(&mut svg, &hidden_edges);
            svg.push_str("</g>\n");
        }
        svg.push_str(r##"<g stroke="#0f172a" stroke-width="1.35" stroke-linecap="round">"##);
        emit_edge_list(&mut svg, &visible_edges);
        svg.push_str("</g>\n");

        // Automatic engineering dimension callouts on orthographic views
        if let Some((dim_h, dim_v)) = dims {
            let (dim_h, dim_v) = (length(*dim_h), length(*dim_v));
            if min_x.is_finite() {
                let dy = max_y + 24.0;
                svg.push_str(&format!(
                    r##"<g stroke="#2563eb" stroke-width="1.1" fill="#2563eb" font-family="ui-monospace, Menlo, monospace" font-size="12">
<line x1="{min_x:.1}" y1="{max_y:.1}" x2="{min_x:.1}" y2="{:.1}" stroke-opacity="0.45"/>
<line x1="{max_x:.1}" y1="{max_y:.1}" x2="{max_x:.1}" y2="{:.1}" stroke-opacity="0.45"/>
<line x1="{min_x:.1}" y1="{dy:.1}" x2="{max_x:.1}" y2="{dy:.1}" marker-start="url(#arr)" marker-end="url(#arr)"/>
<text x="{:.1}" y="{:.1}" text-anchor="middle" stroke="none">{dim_h} {unit_sym}</text>
"##,
                    dy + 5.0, dy + 5.0, 0.5 * (min_x + max_x), dy + 16.0
                ));
                let dx = max_x + 24.0;
                // Turned to read along its line, a long text takes no more width than a short one.
                let (text_x, text_y) = (dx + 18.0, 0.5 * (min_y + max_y));
                svg.push_str(&format!(
                    r##"<line x1="{max_x:.1}" y1="{min_y:.1}" x2="{:.1}" y2="{min_y:.1}" stroke-opacity="0.45"/>
<line x1="{max_x:.1}" y1="{max_y:.1}" x2="{:.1}" y2="{max_y:.1}" stroke-opacity="0.45"/>
<line x1="{dx:.1}" y1="{min_y:.1}" x2="{dx:.1}" y2="{max_y:.1}" marker-start="url(#arr)" marker-end="url(#arr)"/>
<text x="{text_x:.1}" y="{text_y:.1}" transform="rotate(-90 {text_x:.1} {text_y:.1})" text-anchor="middle" stroke="none">{dim_v} {unit_sym}</text>
</g>
"##,
                    dx + 5.0, dx + 5.0
                ));
            }
        }

        // A hole that no straight view looks into is on the isometric one.
        let bores: Vec<&crate::features::CylindricalFeature> = bores
            .iter()
            .filter(|bore| match dims {
                Some(_) => looks_along(cam, bore),
                None => !views[..3].iter().any(|(_, straight, ..)| looks_along(straight, bore)),
            })
            .collect();
        let frame = BlueprintViewFrame {
            label,
            cam,
            vx: *vx,
            vy: *vy,
            vw: *vw,
            cx,
            cy,
            u_mid,
            v_mid,
            scale,
            whole,
            unit,
            straight: dims.is_some(),
        };
        emit_view_feature_callouts(&mut svg, &bores, &diameters, &frame, &opts.fit_callouts, &mut fits_shown, &mut table);
    }

    check_fits_shown(&opts.fit_callouts, &fits_shown, &diameters, whole, unit)?;

    // ISO Engineering Title Block
    let wt_str = if inv.watertight && inv.non_manifold_edges == 0 { "WATERTIGHT (NM=0)" } else { "NON-MANIFOLD" };
    let esc_title = title.replace('&', "&amp;").replace('<', "&lt;");
    let version = env!("CARGO_PKG_VERSION");
    let vol_str = if inv.volume > 0.0 && inv.volume < 0.01 {
        format!("{:.3e}", inv.volume)
    } else {
        format!("{:.4}", inv.volume)
    };
    let size = format!("SIZE: {} x {} x {} {unit_sym}", length(sz.x), length(sz.y), length(sz.z));
    // The cell is 270 wide, and a letter is 0.6 of the font size. Down to a tenth, so that it fits.
    let size_font = (2700.0 / (0.6 * size.len() as f64)).floor().min(110.0) / 10.0;
    svg.push_str(&format!(
        r##"<g font-family="ui-monospace, Menlo, monospace">
<rect x="615" y="795" width="555" height="75" fill="#ffffff" stroke="#1e293b" stroke-width="1.5"/>
<line x1="615" y1="825" x2="1170" y2="825" stroke="#1e293b" stroke-width="1"/>
<line x1="900" y1="825" x2="900" y2="870" stroke="#1e293b" stroke-width="1"/>
<text x="628" y="815" font-size="14" font-weight="700" fill="#0f172a">PART: {esc_title}</text>
<text x="1158" y="815" text-anchor="end" font-size="12" font-weight="700" fill="#2563eb">ALCHEMESH v{version} CAD</text>
<text x="628" y="844" font-size="{size_font}" fill="#334155">{size}</text>
<text x="628" y="861" font-size="11" fill="#334155">VOL:  {vol_str} {unit_sym}^3  |  GENUS: {}</text>
<text x="912" y="844" font-size="11" fill="#334155">MESH: V={} F={}</text>
<text x="912" y="861" font-size="11" font-weight="700" fill="#059669">{wt_str}</text>
</g>
"##,
        inv.genus, inv.verts, inv.faces
    ));
    let mut sheets = vec![svg];
    sheets.extend(hole_table_sheets(&table, &esc_title));
    Ok(sheets)
}

type EdgeSegments = Vec<(Vec3, Vec3)>;

/// Exact analytic orthographic hidden-line removal (#146): clips each 3D edge against all mesh
/// triangles in 2D projected space using exact linear depth-interval subtraction and a 32x32
/// spatial grid, returning `(visible_segments, hidden_segments)`.
fn clip_edges_hlr(
    mesh: &PolyMesh,
    cam: &OrthoCam,
    edges: &[(Vec3, Vec3)],
) -> (EdgeSegments, EdgeSegments) {
    if edges.is_empty() || mesh.faces.is_empty() {
        return (edges.to_vec(), Vec::new());
    }
    // The part is measured at size 1, so that every tolerance below is a share of the part.
    let size = mesh.aabb().size();
    let to_unit = 1.0 / size.x.max(size.y).max(size.z);
    let project = |p: Vec3| [cam.right, cam.up, cam.fwd].map(|axis| p.dot(axis) * to_unit);
    let mut proj_v: Vec<[f64; 3]> = Vec::with_capacity(mesh.verts.len());
    let (mut u_min, mut u_max) = (f64::INFINITY, f64::NEG_INFINITY);
    let (mut v_min, mut v_max) = (f64::INFINITY, f64::NEG_INFINITY);
    let (mut d_min, mut d_max) = (f64::INFINITY, f64::NEG_INFINITY);
    for &p in &mesh.verts {
        let [u, v, d] = project(p);
        u_min = u_min.min(u);
        u_max = u_max.max(u);
        v_min = v_min.min(v);
        v_max = v_max.max(v);
        d_min = d_min.min(d);
        d_max = d_max.max(d);
        proj_v.push([u, v, d]);
    }
    let u_span = (u_max - u_min).max(1e-6);
    let v_span = (v_max - v_min).max(1e-6);
    let d_span = (d_max - d_min).max(1e-6);
    let area_eps = 1e-12 * u_span * v_span;
    let z_eps = (1e-4 * d_span).max(1e-7);

    struct HlrTri {
        p: [[f64; 2]; 3],
        z0: f64,
        dz_du: f64,
        dz_dv: f64,
        u_min: f64,
        u_max: f64,
        v_min: f64,
        v_max: f64,
        z_min: f64,
    }

    let mut tris: Vec<HlrTri> = Vec::with_capacity(mesh.faces.len() * 2);
    for fi in 0..mesh.faces.len() {
        for [i0, i1, i2] in mesh.triangulate_face(fi) {
            let a = proj_v[i0];
            let mut b = proj_v[i1];
            let mut c = proj_v[i2];
            let mut e1 = [b[0] - a[0], b[1] - a[1]];
            let mut e2 = [c[0] - a[0], c[1] - a[1]];
            let mut area2 = e1[0] * e2[1] - e1[1] * e2[0];
            if area2.abs() <= area_eps {
                continue;
            }
            if area2 < 0.0 {
                std::mem::swap(&mut b, &mut c);
                std::mem::swap(&mut e1, &mut e2);
                area2 = -area2;
            }
            let inv_a = 1.0 / area2;
            let dz1 = b[2] - a[2];
            let dz2 = c[2] - a[2];
            let dz_du = (dz1 * e2[1] - dz2 * e1[1]) * inv_a;
            let dz_dv = (-dz1 * e2[0] + dz2 * e1[0]) * inv_a;
            tris.push(HlrTri {
                p: [[a[0], a[1]], [b[0], b[1]], [c[0], c[1]]],
                z0: a[2],
                dz_du,
                dz_dv,
                u_min: a[0].min(b[0]).min(c[0]),
                u_max: a[0].max(b[0]).max(c[0]),
                v_min: a[1].min(b[1]).min(c[1]),
                v_max: a[1].max(b[1]).max(c[1]),
                z_min: a[2].min(b[2]).min(c[2]),
            });
        }
    }
    if tris.is_empty() {
        return (edges.to_vec(), Vec::new());
    }
    // Visit triangles nearest first so each cell stops as soon as triangles lie behind
    // the edge and fully occluded edges exit early (preserving exact interval unions).
    tris.sort_unstable_by(|a, b| a.z_min.total_cmp(&b.z_min));

    const GRID: usize = 32;
    let inv_u = (GRID as f64) / u_span;
    let inv_v = (GRID as f64) / v_span;
    let cell_u =
        |u: f64| (((u - u_min) * inv_u).floor() as isize).clamp(0, (GRID - 1) as isize) as usize;
    let cell_v =
        |v: f64| (((v - v_min) * inv_v).floor() as isize).clamp(0, (GRID - 1) as isize) as usize;
    let mut cells: Vec<Vec<u32>> = vec![Vec::new(); GRID * GRID];
    for (ti, t) in tris.iter().enumerate() {
        let cu0 = cell_u(t.u_min);
        let cu1 = cell_u(t.u_max);
        let cv0 = cell_v(t.v_min);
        let cv1 = cell_v(t.v_max);
        for cy in cv0..=cv1 {
            let row = cy * GRID;
            for cx in cu0..=cu1 {
                cells[row + cx].push(ti as u32);
            }
        }
    }

    let mut seen: Vec<u32> = vec![0; tris.len()];
    let mut stamp: u32 = 0;
    let mut occluded: Vec<(f64, f64)> = Vec::with_capacity(16);
    let mut exact_cover: Vec<(f64, f64)> = Vec::with_capacity(8);
    let mut visible_out: Vec<(Vec3, Vec3)> = Vec::with_capacity(edges.len());
    let mut hidden_out: Vec<(Vec3, Vec3)> = Vec::new();

    for &(a3, b3) in edges {
        let pa = project(a3);
        let pb = project(b3);
        let du = pb[0] - pa[0];
        let dv = pb[1] - pa[1];
        let dd = pb[2] - pa[2];
        if du * du + dv * dv <= 1e-18 {
            continue;
        }
        let eu_min = pa[0].min(pb[0]);
        let eu_max = pa[0].max(pb[0]);
        let ev_min = pa[1].min(pb[1]);
        let ev_max = pa[1].max(pb[1]);
        let ez_max = pa[2].max(pb[2]);

        stamp = stamp.wrapping_add(1);
        if stamp == 0 {
            seen.fill(0);
            stamp = 1;
        }
        occluded.clear();
        exact_cover.clear();

        let cu0 = cell_u(eu_min);
        let cu1 = cell_u(eu_max);
        let cv0 = cell_v(ev_min);
        let cv1 = cell_v(ev_max);
        'cells: for cy in cv0..=cv1 {
            let row = cy * GRID;
            for cx in cu0..=cu1 {
                for &ti_u32 in &cells[row + cx] {
                    let ti = ti_u32 as usize;
                    if seen[ti] == stamp {
                        continue;
                    }
                    seen[ti] = stamp;
                    let t = &tris[ti];
                    // Triangles inside each cell are ordered by ascending `z_min`.
                    if t.z_min >= ez_max - z_eps {
                        break;
                    }
                    if t.u_max < eu_min
                        || t.u_min > eu_max
                        || t.v_max < ev_min
                        || t.v_min > ev_max
                    {
                        continue;
                    }
                    // 2D Cyrus-Beck clip of segment pa -> pb against CCW triangle t.p.
                    let mut t_lo = 0.0f64;
                    let mut t_hi = 1.0f64;
                    let mut outside = false;
                    for k in 0..3 {
                        let q0 = t.p[k];
                        let q1 = t.p[(k + 1) % 3];
                        let nx = -(q1[1] - q0[1]);
                        let ny = q1[0] - q0[0];
                        let num = (pa[0] - q0[0]) * nx + (pa[1] - q0[1]) * ny;
                        let den = du * nx + dv * ny;
                        if den.abs() <= 1e-14 {
                            if num < -1e-12 {
                                outside = true;
                                break;
                            }
                        } else {
                            let th = -num / den;
                            if den > 0.0 {
                                t_lo = t_lo.max(th);
                            } else {
                                t_hi = t_hi.min(th);
                            }
                            if t_lo >= t_hi - 1e-7 {
                                outside = true;
                                break;
                            }
                        }
                    }
                    if outside || t_lo >= t_hi - 1e-7 {
                        continue;
                    }
                    // Linear depth difference dz(t) = z_edge(t) - z_tri(u(t), v(t)) > z_eps => occluded.
                    let dz_at = |s: f64| -> f64 {
                        let u = pa[0] + s * du;
                        let v = pa[1] + s * dv;
                        let ze = pa[2] + s * dd;
                        let zt = t.z0 + t.dz_du * (u - t.p[0][0]) + t.dz_dv * (v - t.p[0][1]);
                        ze - zt
                    };
                    let dz0 = dz_at(t_lo);
                    let dz1 = dz_at(t_hi);
                    let interval = if dz0 > z_eps && dz1 > z_eps {
                        Some((t_lo, t_hi))
                    } else if dz0 > z_eps && dz1 <= z_eps {
                        let tc = t_lo + (t_hi - t_lo) * ((dz0 - z_eps) / (dz0 - dz1));
                        (tc > t_lo + 1e-7).then_some((t_lo, tc))
                    } else if dz0 <= z_eps && dz1 > z_eps {
                        let tc = t_lo + (t_hi - t_lo) * ((z_eps - dz0) / (dz1 - dz0));
                        (t_hi > tc + 1e-7).then_some((tc, t_hi))
                    } else {
                        None
                    };
                    if let Some((s, e)) = interval {
                        occluded.push((s, e));
                        // Track exact disjoint union of intervals in [0, 1]; once the exact union
                        // reaches [0.0, 1.0], no later interval can alter the merged [0.0, 1.0] span.
                        if s <= 0.0 && e >= 1.0 {
                            exact_cover.clear();
                            exact_cover.push((0.0, 1.0));
                            break 'cells;
                        }
                        let mut ns = s;
                        let mut ne = e;
                        let mut pos = 0usize;
                        while pos < exact_cover.len() && exact_cover[pos].1 < ns {
                            pos += 1;
                        }
                        let mut end = pos;
                        while end < exact_cover.len() && exact_cover[end].0 <= ne {
                            ns = ns.min(exact_cover[end].0);
                            ne = ne.max(exact_cover[end].1);
                            end += 1;
                        }
                        exact_cover.splice(pos..end, std::iter::once((ns, ne)));
                        if exact_cover.len() == 1
                            && exact_cover[0].0 <= 0.0
                            && exact_cover[0].1 >= 1.0
                        {
                            break 'cells;
                        }
                    }
                }
            }
        }

        if occluded.is_empty() {
            visible_out.push((a3, b3));
            continue;
        }
        occluded.sort_shared_by(|x, y| x.0.total_cmp(&y.0));
        let mut cur = 0.0f64;
        let mut m_start = occluded[0].0;
        let mut m_end = occluded[0].1;
        for &(s, e) in occluded.iter().skip(1) {
            if s <= m_end + 1e-5 {
                m_end = m_end.max(e);
            } else {
                if m_start > cur + 1e-5 {
                    visible_out.push((a3.lerp(b3, cur), a3.lerp(b3, m_start)));
                }
                if m_end > m_start + 1e-5 {
                    hidden_out.push((a3.lerp(b3, m_start), a3.lerp(b3, m_end)));
                }
                cur = m_end;
                m_start = s;
                m_end = e;
            }
        }
        if m_start > cur + 1e-5 {
            visible_out.push((a3.lerp(b3, cur), a3.lerp(b3, m_start)));
        }
        if m_end > m_start + 1e-5 {
            hidden_out.push((a3.lerp(b3, m_start), a3.lerp(b3, m_end)));
        }
        if 1.0 > m_end + 1e-5 {
            visible_out.push((a3.lerp(b3, m_end), b3));
        }
    }
    (visible_out, hidden_out)
}

/// Export a crisp vector 1200x900 orthographic + isometric SVG technical blueprint to disk (in metres).
pub fn write_blueprint_svg(mesh: &PolyMesh, title: &str, path: &Path) -> Result<(), String> {
    write_blueprint_svg_with_unit(mesh, title, path, crate::units::Unit::Meter)
}

/// Export a crisp vector 1200x900 orthographic + isometric SVG technical blueprint to disk,
/// labeling dimensions and volume with `unit`.
pub fn write_blueprint_svg_with_unit(
    mesh: &PolyMesh,
    title: &str,
    path: &Path,
    unit: crate::units::Unit,
) -> Result<(), String> {
    write_blueprint_svg_with_options(mesh, title, path, unit, &BlueprintOptions::default())
}

/// Export a crisp vector 1200x900 orthographic + isometric SVG technical blueprint to disk,
/// labeling dimensions and volume with `unit` and optional bore/bolt-circle callouts.
pub fn write_blueprint_svg_with_options(
    mesh: &PolyMesh,
    title: &str,
    path: &Path,
    unit: crate::units::Unit,
    opts: &BlueprintOptions,
) -> Result<(), String> {
    let svg = render_blueprint_svg_string_with_options(mesh, title, unit, opts)?;
    let f = File::create(path).map_err(|e| format!("create {}: {e}", path.display()))?;
    let mut bw = BufWriter::new(f);
    bw.write_all(svg.as_bytes()).map_err(|e| e.to_string())?;
    bw.flush().map_err(|e| e.to_string())
}

/// Export a crisp vector A4-landscape PDF 1.4 technical blueprint (#338), reusing the exact
/// orthographic + isometric view, hidden-line, dimension, and callout geometry of the SVG engine.
pub fn render_blueprint_pdf_bytes_with_options(
    mesh: &PolyMesh,
    title: &str,
    unit: crate::units::Unit,
    opts: &BlueprintOptions,
) -> Result<Vec<u8>, String> {
    let pages: Vec<Vec<u8>> = blueprint_sheets(mesh, title, unit, opts)?
        .iter()
        .enumerate()
        .map(|(at, sheet)| svg_sheet_to_pdf_content(sheet, 900.0 * at as f64))
        .collect();
    Ok(pdf_document(&pages))
}

/// Write a crisp vector PDF 1.4 technical blueprint to disk (#338).
pub fn write_blueprint_pdf_with_options(
    mesh: &PolyMesh,
    title: &str,
    path: &Path,
    unit: crate::units::Unit,
    opts: &BlueprintOptions,
) -> Result<(), String> {
    let pdf = render_blueprint_pdf_bytes_with_options(mesh, title, unit, opts)?;
    let f = File::create(path).map_err(|e| format!("create {}: {e}", path.display()))?;
    let mut bw = BufWriter::new(f);
    bw.write_all(&pdf).map_err(|e| e.to_string())?;
    bw.flush().map_err(|e| e.to_string())
}

/// The drawing operators of one page, from the shapes of a sheet that begins at y = `top`.
fn svg_sheet_to_pdf_content(svg: &str, top: f64) -> Vec<u8> {
    // Map Alchemesh's 1200x900 SVG coordinate space onto A4 landscape (842 x 595 pt) with clean margins.
    let page_w = 842.0_f64;
    let page_h = 595.0_f64;
    let margin = 18.0_f64;
    let scale = ((page_w - 2.0 * margin) / 1200.0).min((page_h - 2.0 * margin) / 900.0);
    let ox = 0.5 * (page_w - 1200.0 * scale);
    let oy = 0.5 * (page_h - 900.0 * scale);
    let tx = |x: f64| ox + x * scale;
    let ty = |y: f64| page_h - (oy + (y - top) * scale);

    let own_attr = |tag: &str, name: &str| -> Option<String> {
        let (_, rest) = tag.split_once(&format!(" {name}=\""))?;
        Some(rest.split_once('"')?.0.to_string())
    };
    let parse_f = |tag: &str, name: &str| -> Option<f64> { own_attr(tag, name)?.parse().ok() };
    let pdf_text = |s: &str| -> String {
        s.replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&quot;", "\"")
            .replace("&amp;", "&")
            .replace('\\', "\\\\")
            .replace('(', "\\(")
            .replace(')', "\\)")
    };

    let mut stream = String::with_capacity(svg.len());
    // Paper is white, so the light background of the SVG, a <rect> without a stroke, stays out.
    stream.push_str("1 1 1 rg 0 0 842 595 re f\n");
    // The groups around the current shape. A shape takes from them what it does not say.
    let mut groups: Vec<&str> = Vec::new();
    let mut pos = 0usize;
    while let Some(lt) = svg[pos..].find('<') {
        let abs_lt = pos + lt;
        let Some(gt) = svg[abs_lt..].find('>') else { break };
        let tag = &svg[abs_lt..=abs_lt + gt];
        pos = abs_lt + gt + 1;
        if tag.starts_with("<g ") {
            groups.push(tag);
            continue;
        }
        if tag == "</g>" {
            groups.pop();
            continue;
        }

        let attr = |name: &str| {
            own_attr(tag, name).or_else(|| groups.iter().rev().find_map(|group| own_attr(group, name)))
        };
        let number = |name: &str| attr(name).and_then(|v| v.parse::<f64>().ok());
        // A color as three numbers, lighter when it is not opaque.
        let paint = |name: &str| -> Option<String> {
            let hex = u32::from_str_radix(attr(name)?.strip_prefix('#')?, 16).ok()?;
            let opacity = number(&format!("{name}-opacity")).unwrap_or(1.0);
            let [r, g, b] = [16, 8, 0].map(|shift| {
                1.0 - opacity * (1.0 - f64::from(hex >> shift & 0xff) / 255.0)
            });
            Some(format!("{r:.3} {g:.3} {b:.3}"))
        };
        let width = number("stroke-width").unwrap_or(1.0);
        let pen = paint("stroke").map(|color| {
            let dashes: Vec<String> = attr("stroke-dasharray")
                .iter()
                .flat_map(|list| list.split(','))
                .filter_map(|dash| Some(format!("{:.2}", dash.parse::<f64>().ok()? * scale)))
                .collect();
            format!("[{}] 0 d {color} RG {:.2} w", dashes.join(" "), width * scale)
        });
        let mut stroke = |points: &[(f64, f64)]| {
            let Some(pen) = &pen else { return };
            stream.push_str(pen);
            for (i, &(x, y)) in points.iter().enumerate() {
                stream.push_str(&format!(" {:.2} {:.2} {}", tx(x), ty(y), if i == 0 { "m" } else { "l" }));
            }
            stream.push_str(" S\n");
            // The `arr` marker: 6 line widths long, on the end and turned away from the line.
            let ends = [("marker-start", points.first(), points.get(1)), ("marker-end", points.last(), points.iter().nth_back(1))];
            for (name, end, next) in ends {
                let (Some(_), Some(&(x, y)), Some(&(nx, ny))) = (attr(name), end, next) else { continue };
                let length = (x - nx).hypot(y - ny).max(1e-9);
                let (dx, dy) = ((x - nx) / length * width, (y - ny) / length * width);
                let corner = |along: f64, across: f64| {
                    format!("{:.2} {:.2}", tx(x + along * dx - across * dy), ty(y + along * dy + across * dx))
                };
                stream.push_str(&format!(
                    "0.145 0.388 0.922 rg {} m {} l {} l f\n",
                    corner(3.0, 0.0), corner(-3.0, 2.4), corner(-3.0, -2.4)
                ));
            }
        };

        if tag.starts_with("<line ") {
            if let (Some(x1), Some(y1), Some(x2), Some(y2)) = (
                parse_f(tag, "x1"),
                parse_f(tag, "y1"),
                parse_f(tag, "x2"),
                parse_f(tag, "y2"),
            ) {
                stroke(&[(x1, y1), (x2, y2)]);
            }
        } else if tag.starts_with("<rect ") {
            if let (Some(x), Some(y), Some(w), Some(h)) = (
                parse_f(tag, "x"),
                parse_f(tag, "y"),
                parse_f(tag, "width"),
                parse_f(tag, "height"),
            ) {
                stroke(&[(x, y), (x + w, y), (x + w, y + h), (x, y + h), (x, y)]);
            }
        } else if tag.starts_with("<polyline ") {
            if let Some(points) = own_attr(tag, "points") {
                let points: Vec<(f64, f64)> = points
                    .split_whitespace()
                    .filter_map(|pair| {
                        let (a, b) = pair.split_once(',')?;
                        Some((a.parse::<f64>().ok()?, b.parse::<f64>().ok()?))
                    })
                    .collect();
                stroke(&points);
            }
        } else if tag.starts_with("<circle ") {
            if let (Some(cx), Some(cy), Some(rad)) = (
                parse_f(tag, "cx"),
                parse_f(tag, "cy"),
                parse_f(tag, "r"),
            ) {
                let ring: Vec<(f64, f64)> = (0..=36)
                    .map(|i| (f64::from(i) * 10.0).to_radians().sin_cos())
                    .map(|(sin, cos)| (cx + rad * cos, cy + rad * sin))
                    .collect();
                stroke(&ring);
            }
        } else if tag.starts_with("<text ") {
            if let (Some(x), Some(y)) = (parse_f(tag, "x"), parse_f(tag, "y")) {
                if let Some(end_rel) = svg[pos..].find("</text>") {
                    let body = svg[pos..pos + end_rel].trim();
                    pos += end_rel + 7;
                    if !body.is_empty() {
                        let body = pdf_text(body);
                        let fs = (number("font-size").unwrap_or(11.0) * scale).clamp(5.0, 24.0);
                        let color = paint("fill").unwrap_or_else(|| "0 0 0".into());
                        let letters = body.chars().filter(|&c| c != '\\').count() as f64;
                        let anchor_shift = match own_attr(tag, "text-anchor").as_deref() {
                            Some("middle") => -letters * fs * 0.27,
                            Some("end") => -letters * fs * 0.54,
                            _ => 0.0,
                        };
                        let place = if tag.contains("rotate(-90 ") {
                            format!("0 1 -1 0 {:.2} {:.2} Tm", tx(x), ty(y) + anchor_shift)
                        } else {
                            format!("{:.2} {:.2} Td", tx(x) + anchor_shift, ty(y))
                        };
                        stream.push_str(&format!("BT {color} rg /F1 {fs:.2} Tf {place} ({body}) Tj ET\n"));
                    }
                }
            }
        }
    }

    // In WinAnsiEncoding the code of a letter up to U+00FF is its number, `Ø` and `×` included.
    // Helvetica has no sign for the others.
    stream.chars().map(|c| u8::try_from(c).unwrap_or(b'?')).collect()
}

/// A PDF 1.4 with one A4 landscape page for each content.
fn pdf_document(contents: &[Vec<u8>]) -> Vec<u8> {
    // Objects 1 to 3 are the catalog, the list of pages and the font. Each page is then two objects.
    let kids: Vec<String> = (0..contents.len()).map(|at| format!("{} 0 R", 4 + 2 * at)).collect();
    let mut objects: Vec<Vec<u8>> = vec![
        b"<< /Type /Catalog /Pages 2 0 R >>".to_vec(),
        format!("<< /Type /Pages /Kids [{}] /Count {} >>", kids.join(" "), contents.len()).into_bytes(),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>".to_vec(),
    ];
    for content in contents {
        let stream = objects.len() + 2;
        objects.push(
            format!("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << /Font << /F1 3 0 R >> >> /Contents {stream} 0 R >>")
                .into_bytes(),
        );
        let mut object = format!("<< /Length {} >>\nstream\n", content.len()).into_bytes();
        object.extend_from_slice(content);
        object.extend_from_slice(b"endstream");
        objects.push(object);
    }

    let mut pdf = b"%PDF-1.4\n%\xE2\xE3\xCF\xD3\n".to_vec();
    let mut xref = format!("xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1);
    for (at, object) in objects.iter().enumerate() {
        xref.push_str(&format!("{:010} 00000 n \n", pdf.len()));
        pdf.extend_from_slice(format!("{} 0 obj\n", at + 1).as_bytes());
        pdf.extend_from_slice(object);
        pdf.extend_from_slice(b"\nendobj\n");
    }
    let start = pdf.len();
    pdf.extend_from_slice(xref.as_bytes());
    pdf.extend_from_slice(
        format!("trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n", objects.len() + 1).as_bytes(),
    );
    pdf
}

#[cfg(test)]
mod camera_tests {
    use super::*;
    use crate::primitives::make_box;

    #[test]
    fn simd_ssao_matches_scalar_reference_bit_for_bit() {
        let mut mesh = crate::primitives::make_sphere(1.0, 24, 16, 0);
        let bar = make_box(2.4, 0.4, 0.4, 1);
        mesh.append_mesh(&bar);
        render_quad_png_bytes(&mesh, 256).unwrap();

        let (w, h, zbuf, base_rgb) = RENDER_POOL.with(|pool| {
            let fb = pool.borrow();
            (fb.w, fb.h, fb.zbuf.clone(), vec![180u8; fb.rgb.len()])
        });
        let mut fb_simd = Framebuffer {
            w,
            h,
            rgb: base_rgb.clone(),
            alpha: Vec::new(),
            owners: Vec::new(),
            zbuf: zbuf.clone(),
        };
        let mut fb_scalar = Framebuffer {
            w,
            h,
            rgb: base_rgb,
            alpha: Vec::new(),
            owners: Vec::new(),
            zbuf,
        };
        let vp = (0, 0, w as i32, h as i32);
        fb_simd.darken_creases_and_outlines(vp);

        // Scalar reference pass across the entire viewport
        for y in 1..(h - 1) {
            let prev = &fb_scalar.zbuf[(y - 1) * w..y * w];
            let cur = &fb_scalar.zbuf[y * w..(y + 1) * w];
            let next = &fb_scalar.zbuf[(y + 1) * w..(y + 2) * w];
            let rgb_row = &mut fb_scalar.rgb[y * w * 3..(y + 1) * w * 3];
            for x in 1..(w - 1) {
                let z = cur[x];
                if z > 1.5 {
                    continue;
                }
                let ns = [
                    cur[x - 1],
                    cur[x + 1],
                    prev[x],
                    next[x],
                    prev[x - 1],
                    prev[x + 1],
                    next[x - 1],
                    next[x + 1],
                ];
                let max_n = ns.into_iter().fold(f32::NEG_INFINITY, f32::max);
                let min_n = ns.into_iter().fold(f32::INFINITY, f32::min);
                let max_dz = z - min_n;
                let ci = x * 3;
                if max_n > 1.5 || max_dz > 0.045 {
                    rgb_row[ci] = ((rgb_row[ci] as u16 * 3 + 150) >> 3) as u8;
                    rgb_row[ci + 1] = ((rgb_row[ci + 1] as u16 * 3 + 190) >> 3) as u8;
                    rgb_row[ci + 2] = ((rgb_row[ci + 2] as u16 * 3 + 260) >> 3) as u8;
                } else if max_dz > 0.0025 {
                    let mut occl = 0.0f32;
                    for nz in ns {
                        let dz = z - nz;
                        if dz > 0.0025 {
                            occl += dz;
                        }
                    }
                    let factor = 1.0 - (occl * 2.8).min(0.32);
                    rgb_row[ci] = (rgb_row[ci] as f32 * factor) as u8;
                    rgb_row[ci + 1] = (rgb_row[ci + 1] as f32 * factor) as u8;
                    rgb_row[ci + 2] = (rgb_row[ci + 2] as f32 * factor) as u8;
                }
            }
        }
        assert_eq!(fb_simd.rgb, fb_scalar.rgb);
    }
    #[test]
    fn quad_panels_swap_only_when_edge_on() {
        let labels = |extents: Vec3| {
            quad_view_specs(extents, 512)
                .iter()
                .map(|v| v.0)
                .collect::<Vec<_>>()
        };
        // Balanced part: the conventional sheet, unchanged.
        assert_eq!(labels(Vec3::new(1.0, 1.0, 1.0)), ["F", "R", "T", "ISO"]);
        // Exactly 8:1 is not past the threshold.
        assert_eq!(labels(Vec3::new(8.0, 8.0, 1.0)), ["F", "R", "T", "ISO"]);
        // Flat plate: F and R look at the edge, T sees the face.
        assert_eq!(
            labels(Vec3::new(10.0, 10.0, 0.1)),
            ["ISO-B", "ISO-L", "T", "ISO"]
        );
        // Long rod along X: F and T are strips, R sees the square end.
        assert_eq!(
            labels(Vec3::new(8.0, 0.4, 0.4)),
            ["ISO-B", "R", "ISO-L", "ISO"]
        );
        // Tall thin wall: R and T look at the edge, F sees the face.
        assert_eq!(
            labels(Vec3::new(10.0, 0.1, 5.0)),
            ["F", "ISO-B", "ISO-L", "ISO"]
        );
        // Degenerate extents keep the conventional panels.
        assert_eq!(labels(Vec3::ZERO), ["F", "R", "T", "ISO"]);
        assert!(quad_panel_edge_on(10.0, 0.0));
        assert!(!quad_panel_edge_on(0.0, 0.0));
        // The swapped sheet still renders a valid PNG.
        let plate = make_box(10.0, 10.0, 0.1, 1);
        let png = render_quad_png_bytes(&plate, 256).unwrap();
        assert_eq!(&png[..8], &[137, 80, 78, 71, 13, 10, 26, 10]);
        assert!(png.len() > 1500, "quad png too small ({} bytes)", png.len());
    }

    #[test]
    fn flat_shading_matches_smooth_key_light_falloff_on_away_faces() {
        let mut flat = crate::primitives::make_sphere(1.0, 16, 8, 1);
        flat.materials.push(crate::mesh::Material {
            name: "w".into(),
            color: [0.8, 0.8, 0.8, 1.0],
            ..Default::default()
        });
        flat.smooth_angle_deg = Some(0.0);

        let mut smooth = flat.clone();
        smooth.smooth_angle_deg = Some(180.0);

        let sample_px = |mesh: &PolyMesh, x: usize, y: usize| -> [u8; 3] {
            render_view_png_bytes(mesh, 512, "front").expect("render sphere");
            RENDER_POOL.with(|pool| {
                let fb = pool.borrow();
                let idx = (y * fb.w + x) * 3;
                [fb.rgb[idx], fb.rgb[idx + 1], fb.rgb[idx + 2]]
            })
        };

        // Lower-left facet faces away from key_dir; upper-right facet faces key_dir.
        let flat_away = sample_px(&flat, 88, 382);
        let smooth_away = sample_px(&smooth, 88, 382);
        let flat_lit = sample_px(&flat, 340, 180);

        assert!(
            flat_away[0] < flat_lit[0] - 80,
            "flat away pixel {flat_away:?} should be much darker than key-lit pixel {flat_lit:?}"
        );
        assert!(
            flat_away[0].abs_diff(smooth_away[0]) <= 15,
            "flat away pixel {flat_away:?} should match smooth away pixel {smooth_away:?} without .abs() brightening"
        );
    }

}
