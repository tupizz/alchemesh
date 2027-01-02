//! What a person has to see in a preview: metal, gloss, images, glass and things that glow.
//!
//! The expected values come from optics and from where things stand, not from an earlier picture.

use super::*;
use crate::mesh::{Material, Texture};
use crate::primitives::{make_box, make_sphere};

const SIZE: usize = 256;
const GOLD: [f32; 4] = [0.9, 0.65, 0.2, 1.0];
const GREY: [f32; 4] = [0.7, 0.7, 0.7, 1.0];

/// The pixels of the last picture, without lines and background: only those inside of a surface.
struct Picture {
    w: usize,
    rgb: Vec<u8>,
    drawn: Vec<bool>,
}

impl Picture {
    fn last() -> Self {
        RENDER_POOL.with(|pool| {
            let fb = pool.borrow();
            Self { w: fb.w, rgb: fb.rgb.clone(), drawn: fb.zbuf.iter().map(|&z| z < 2.0).collect() }
        })
    }

    fn at(&self, x: usize, y: usize) -> [f64; 3] {
        let i = (y * self.w + x) * 3;
        [0, 1, 2].map(|k| f64::from(self.rgb[i + k]))
    }

    /// The colours far enough from an outline, which is drawn over the surface.
    fn surface(&self) -> Vec<[f64; 3]> {
        let (w, h) = (self.w, self.drawn.len() / self.w);
        let inside = |x: usize, y: usize| {
            (y - 3..=y + 3).all(|v| (x - 3..=x + 3).all(|u| self.drawn[v * w + u]))
        };
        (3..h - 3)
            .flat_map(|y| (3..w - 3).map(move |x| (x, y)))
            .filter(|&(x, y)| inside(x, y))
            .map(|(x, y)| self.at(x, y))
            .collect()
    }

    /// Brightness of the surface, from the darkest pixel to the brightest.
    fn brightness(&self) -> Vec<f64> {
        let mut all: Vec<f64> = self.surface().into_iter().map(bright).collect();
        all.sort_by(f64::total_cmp);
        all
    }
}

fn bright(c: [f64; 3]) -> f64 {
    (c[0] + c[1] + c[2]) / 3.0
}

fn mean(all: &[f64]) -> f64 {
    all.iter().sum::<f64>() / all.len() as f64
}

fn painted(mut mesh: PolyMesh, material: Material) -> PolyMesh {
    let id = mesh.add_material(material);
    for face in &mut mesh.faces {
        face.mat_id = id;
    }
    mesh
}

fn ball(material: Material) -> PolyMesh {
    let mut mesh = painted(make_sphere(1.0, 48, 24, 0), material);
    mesh.smooth_angle_deg = Some(180.0);
    mesh
}

fn front(mesh: &PolyMesh) -> Picture {
    render_view_png_bytes(mesh, SIZE, "front").expect("a preview");
    Picture::last()
}

fn matter(color: [f32; 4], metallic: f32, roughness: f32) -> Material {
    Material { color, metallic, roughness, ..Default::default() }
}

/// How far a colour is from grey: 0 for grey, 1 for a pure colour.
fn tint(c: [f64; 3]) -> f64 {
    let [low, high] = [f64::min, f64::max].map(|f| c.into_iter().reduce(f).expect("three channels"));
    (high - low) / high
}

#[test]
fn a_metal_tints_what_it_reflects_and_a_plastic_does_not() {
    let brass = front(&ball(matter(GOLD, 1.0, 0.25)));
    let plastic = front(&ball(matter(GOLD, 0.0, 0.25)));
    let apart = brass.surface().into_iter().zip(plastic.surface())
        .map(|(a, b)| (0..3).map(|k| (a[k] - b[k]).abs()).sum::<f64>() / 3.0)
        .collect::<Vec<_>>();
    assert!(mean(&apart) > 20.0, "brass and plastic are {:.1} levels apart", mean(&apart));

    // The colour where each one reflects a light, at a gloss that does not make it burn.
    let shine = |metallic, roughness| {
        let mut all = front(&ball(matter(GOLD, metallic, roughness))).surface();
        all.sort_by(|a, b| bright(*a).total_cmp(&bright(*b)));
        tint(all[all.len() * 995 / 1000])
    };
    let (brass, plastic) = (shine(1.0, 0.5), shine(0.0, 0.15));
    assert!(brass > plastic + 0.25, "tint of the reflection: brass {brass:.2}, plastic {plastic:.2}");
}

#[test]
fn gloss_gathers_the_light_and_roughness_spreads_it() {
    // How much the brightest hundredth of the ball stands out from its middle tone.
    let peak = |metallic, roughness| {
        let all = front(&ball(matter(GREY, metallic, roughness))).brightness();
        all[all.len() * 99 / 100] - all[all.len() / 2]
    };
    for metallic in [0.0, 1.0] {
        let [mirror, satin, chalk] = [0.05, 0.4, 0.95].map(|r| peak(metallic, r));
        assert!(mirror > satin && satin > chalk, "metallic {metallic}: {mirror:.0} {satin:.0} {chalk:.0}");
    }
}

#[test]
fn a_part_that_faces_the_camera_has_the_colour_it_has_in_the_browser() {
    // A box in the view of the playground, which three.js draws, as the mean of the top, the front and the
    // right. `colour.spec.ts` compares the same two, and lets the preview be up to 12 levels brighter.
    for (name, color, roughness, browser) in [
        ("black", [0.0, 0.0, 0.0, 1.0], 0.5, [14.0, 14.0, 14.0]),
        ("navy", [0.05, 0.1, 0.3, 1.0], 0.5, [18.0, 26.0, 69.0]),
        ("red", [0.8, 0.05, 0.05, 1.0], 0.5, [182.0, 18.0, 18.0]),
        ("walnut", [0.4, 0.25, 0.15, 1.0], 0.55, [90.0, 56.0, 33.0]),
        ("enamel", [0.76, 0.2, 0.12, 1.0], 0.35, [171.0, 41.0, 19.0]),
        ("cork", [0.76, 0.57, 0.39, 1.0], 0.95, [171.0, 126.0, 83.0]),
    ] {
        let part = painted(make_box(1.0, 1.0, 1.0, 0), matter(color, 0.0, roughness));
        let faces = ["top", "front", "right"].map(|view| {
            render_view_png_bytes(&part, SIZE, view).expect("a preview");
            Picture::last().at(SIZE / 2, SIZE / 2)
        });
        for channel in 0..3 {
            let brighter = mean(&faces.map(|face| face[channel])) - browser[channel];
            assert!((-20.0..11.0).contains(&brighter), "{name}, channel {channel}: {brighter:.1} levels brighter");
        }
    }
}

/// An image of 2 by 2 squares: red and green above, blue and yellow below.
fn four_squares() -> Texture {
    let mut fb = Framebuffer::new();
    fb.reset(16, 16);
    for y in 0..16 {
        for x in 0..16 {
            let [r, g, b] = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0]][usize::from(y > 7) * 2 + usize::from(x > 7)];
            fb.set_px(x, y, r, g, b);
        }
    }
    Texture { under: None, name: "squares.png".into(), mime: "image/png", data: fb.to_png().into(), sampler: [0; 4] }
}

/// A box whose faces show the whole image, seen the right way up from the front.
fn box_with(texture: Texture, uvs: bool) -> PolyMesh {
    let material = Material { base_color_tex: Some(texture), ..matter([1.0; 4], 0.0, 0.9) };
    let mut mesh = painted(make_box(1.0, 1.0, 1.0, 0), material);
    for i in 0..mesh.faces.len() {
        let of = |&v: &usize| [mesh.verts[v].x as f32 + 0.5, mesh.verts[v].z as f32 + 0.5];
        mesh.faces[i].uvs = if uvs { mesh.faces[i].verts.iter().map(of).collect() } else { Vec::new() };
    }
    mesh
}

#[test]
fn an_image_shows_its_colours_where_they_belong() {
    let picture = front(&box_with(four_squares(), true));
    // The channels that each square has, at the centre of its quarter of the face.
    for (x, y, square) in [(80, 90, [1, 0, 0]), (176, 90, [0, 1, 0]), (80, 186, [0, 0, 1]), (176, 186, [1, 1, 0])] {
        let seen = picture.at(x, y);
        for k in 0..3 {
            let right = if square[k] == 1 { seen[k] > 150.0 } else { seen[k] < 100.0 };
            assert!(right, "at ({x}, {y}): {seen:?} for {square:?}");
        }
    }
}

#[test]
fn an_image_without_coordinates_stays_out_as_it_does_in_a_glb() {
    let textured = box_with(four_squares(), false);
    let mut plain = textured.clone();
    plain.materials.iter_mut().for_each(|m| m.base_color_tex = None);
    assert!(front(&textured).rgb == front(&plain).rgb);
    let glb = crate::export::write_glb_bytes(&textured, true).expect("a GLB");
    assert!(!glb.windows(8).any(|w| w == b"\"images\""), "the GLB has the image that the preview leaves out");
}

#[test]
fn a_new_face_shows_the_image_as_large_as_the_others_do() {
    let mut part = box_with(four_squares(), true);
    // Only the front and the back have a place in the image, which is as wide as the box. The top goes on with it from the
    // middle of the scene, so each quarter is one square: the right half of the image is left of the middle.
    for face in 0..part.faces.len() {
        if part.face_normal(face).y.abs() < 0.5 {
            part.faces[face].uvs.clear();
        }
    }
    render_view_png_bytes(&part, SIZE, "top").expect("a preview");
    let picture = Picture::last();
    for (x, y, square) in [(80, 80, [1, 1, 0]), (176, 80, [0, 0, 1]), (80, 176, [0, 1, 0]), (176, 176, [1, 0, 0])] {
        let seen = picture.at(x, y);
        for k in 0..3 {
            let right = if square[k] == 1 { seen[k] > 150.0 } else { seen[k] < 100.0 };
            assert!(right, "at ({x}, {y}): {seen:?} for {square:?}");
        }
    }
}

#[test]
fn an_image_that_cannot_be_read_is_magenta() {
    let broken = Texture { data: b"\x89PNG\r\n\x1a\n".to_vec().into(), ..four_squares() };
    let [r, g, b] = front(&box_with(broken, true)).at(SIZE / 2, SIZE / 2);
    assert!(r > 150.0 && b > 150.0 && g < 100.0, "{r} {g} {b}");
}

#[test]
fn an_image_keeps_its_perspective() {
    // The wall x = 1 goes from y = 1 to y = 5. Its middle, y = 3, is 40 pixels right of the centre.
    let camera = Camera {
        eye: [0.0; 3], target: [0.0, 1.0, 0.0], up: [0.0, 0.0, 1.0],
        width: 361, height: 240, ortho_height: None, fov_y_degrees: Some(90.0),
    };
    let wall = |nearest: f64| {
        let mut mesh = PolyMesh::new();
        mesh.verts = [(nearest, -1.0), (nearest, 1.0), (5.0, 1.0), (5.0, -1.0)].map(|(y, z)| Vec3::new(1.0, y, z)).to_vec();
        let face = mesh.add_face(vec![0, 1, 2, 3], 0, None);
        // The left half of the upper row is red and the right half is green, from y = 1 to y = 5.
        let u = ((nearest - 1.0) / 4.0) as f32;
        mesh.faces[face].uvs = vec![[u, 0.75], [u, 0.75], [1.0, 0.75], [1.0, 0.75]];
        painted(mesh, Material { base_color_tex: Some(four_squares()), ..matter([1.0; 4], 0.0, 0.9) })
    };
    // The second wall starts behind the eye, so the near plane cuts it.
    for nearest in [1.0, -3.0] {
        render_camera_png_bytes(&wall(nearest), &camera).expect("a preview");
        let picture = Picture::last();
        let (far, near) = (picture.at(216, 120), picture.at(225, 120));
        assert!(far[1] > 2.0 * far[0], "wall from {nearest}: {far:?} is beyond the middle");
        assert!(near[0] > 2.0 * near[1], "wall from {nearest}: {near:?} is before the middle");
    }
}

#[test]
fn a_glowing_part_shines_on_its_dark_side() {
    // Low on the left, where neither light of the studio reaches.
    let side = |emissive_strength| {
        let glow = Material { emissive: [1.0, 0.5, 0.1], emissive_strength, ..matter([0.1, 0.1, 0.1, 1.0], 0.0, 0.8) };
        front(&ball(glow)).at(90, 200)
    };
    let [off, low, high] = [0.0, 0.3, 2.0].map(side);
    assert!(bright(off) + 40.0 < bright(low) && bright(low) + 40.0 < bright(high), "{off:?} {low:?} {high:?}");
    assert!(high[0] > high[2] + 60.0, "the glow lost its colour: {high:?}");
}

#[test]
fn glass_keeps_its_highlight_and_shows_what_is_behind() {
    let glass = Material { transmission: 1.0, ..matter([1.0; 4], 0.0, 0.05) };
    let mut scene = ball(glass);
    for (side, y, color) in [(4.0, 4.0, [0.05, 0.05, 0.05, 1.0]), (0.6, 3.0, [1.0, 0.0, 0.0, 1.0])] {
        let mut behind = painted(make_box(side, 0.6, side, 0), matter(color, 0.0, 0.9));
        behind.translate(Vec3::new(0.0, y, 0.0));
        scene.append_mesh(&behind);
    }
    let picture = front(&scene);
    let red = picture.at(SIZE / 2, SIZE / 2);
    assert!(red[0] > red[2] + 40.0, "the red box is hidden: {red:?}");
    // Nothing else in this picture is bright: the wall behind the glass is almost black.
    let (wall, brightest) = (bright(picture.at(50, 50)), picture.brightness().pop().expect("a surface"));
    assert!(brightest > wall + 160.0, "no highlight: {brightest:.0} before a wall of {wall:.0}");
}

/// The picture of `tests/fixtures/images`, whose files other programs wrote.
fn same_picture(pixel: impl Fn(i32, i32) -> [i32; 3]) -> Texture {
    let mut fb = Framebuffer::new();
    fb.reset(45, 37);
    for (y, x) in (0..37).flat_map(|y| (0..45).map(move |x| (y, x))) {
        let [r, g, b] = pixel(x, y).map(|v| v as u8);
        fb.set_px(x, y, r, g, b);
    }
    Texture { data: fb.to_png().into(), ..four_squares() }
}

#[test]
fn every_kind_of_image_file_shows_the_same_picture() {
    let square = |x: i32, y: i32| (x / 5 + y / 7) % 2;
    let colours = same_picture(|x, y| [60 + 2 * x, 60 + 2 * y, 80 + x + y].map(|v| v + 40 * square(x, y)));
    let grey = same_picture(|x, y| [60 + 2 * x + 40 * square(x, y); 3]);
    let two = same_picture(|x, y| if square(x, y) == 1 { [20, 90, 210] } else { [200, 30, 40] });
    macro_rules! file { ($name:literal) => { ($name, include_bytes!(concat!("../../tests/fixtures/images/", $name)).as_slice()) } }
    // A PNG keeps every value. A JPEG of this quality changes a few by a small amount.
    let files = [
        (file!("rgb.png"), &colours, 1.0), (file!("rgb16.png"), &colours, 1.0), (file!("interlaced_rgba.png"), &colours, 1.0),
        (file!("grey.png"), &grey, 1.0), (file!("palette1.png"), &two, 1.0),
        (file!("baseline.jpg"), &colours, 12.0), (file!("halved.jpg"), &colours, 12.0), (file!("wide.jpg"), &colours, 12.0),
        (file!("progressive.jpg"), &colours, 12.0), (file!("plain_rgb.jpg"), &colours, 12.0), (file!("grey.jpg"), &grey, 12.0),
    ];
    for ((name, bytes), expected, most) in files {
        let expected = front(&box_with(expected.clone(), true)).surface();
        let reds = expected.iter().map(|c| c[0]);
        assert!(reds.clone().fold(0.0, f64::max) - reds.fold(255.0, f64::min) > 40.0, "{name}: the picture shows no squares");
        let seen = front(&box_with(Texture { data: bytes.to_vec().into(), ..four_squares() }, true)).surface();
        let apart = expected.iter().zip(&seen).flat_map(|(a, b)| (0..3).map(|k| (a[k] - b[k]).abs())).fold(0.0, f64::max);
        assert!(apart <= most, "{name}: {apart} levels apart");
    }
}

#[test]
fn a_damaged_image_file_is_read_or_refused_without_a_crash() {
    let files: [&[u8]; 3] = [
        include_bytes!("../../tests/fixtures/images/interlaced_rgba.png"),
        include_bytes!("../../tests/fixtures/images/progressive.jpg"),
        include_bytes!("../../tests/fixtures/images/halved.jpg"),
    ];
    let mut dice = 7u32;
    for round in 0..3000 {
        let mut damaged = files[round % 3].to_vec();
        for _ in 0..1 + round % 4 {
            // xorshift, so that a failure is the same in every run.
            dice ^= dice << 13;
            dice ^= dice >> 17;
            dice ^= dice << 5;
            let at = dice as usize % damaged.len();
            damaged[at] = (dice >> 24) as u8;
        }
        if round % 5 == 0 {
            damaged.truncate(dice as usize % damaged.len());
        }
        let texture = Texture { data: damaged.into(), ..four_squares() };
        let material = Material { base_color_tex: Some(texture), ..Material::default() };
        assert!(Images::read(std::slice::from_ref(&material), 64).surface(&material).image.is_some(), "round {round}");
    }
}
