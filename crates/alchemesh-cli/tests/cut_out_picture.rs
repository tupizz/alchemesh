//! The picture that the program writes shows what is behind a leaf of a file, where the file says that the leaf is not there.

use alchemesh_raster::{crc32, deflate_raw, inflate_zlib};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::process::Command;

/// Pixels on a side of every picture here. A metre has 100 of them, and the middle of the leaf is in the middle.
const SIZE: usize = 400;

/// A camera in front of the leaf that sees everything at one size, and one that sees far things smaller.
const CAMERAS: [&str; 2] = [
    r#"{"eye": [0, -4, 1], "target": [0, 0, 1], "up": [0, 0, 1], "width": 400, "height": 400, "ortho_height": 4}"#,
    r#"{"eye": [0, -2, 1], "target": [0, 0, 1], "up": [0, 0, 1], "width": 400, "height": 400, "fov_y_degrees": 90}"#,
];

/// How much of each column of the leaf is there, from the left.
const COLUMNS: [f32; 4] = [1.0, 0.5, 0.1, 0.0];

fn chunk(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
    let body = [kind, data].concat();
    [&(data.len() as u32).to_be_bytes()[..], &body, &crc32(&[&body]).to_be_bytes()].concat()
}

/// A green image of 64 by 64 pixels in columns.
fn image(columns: &[f32]) -> Vec<u8> {
    let row: Vec<u8> = (0..64).flat_map(|x| [0, 190, 0, (columns[x * columns.len() / 64] * 255.0) as u8]).collect();
    let rows = [&[0][..], &row].concat().repeat(64);
    let (a, b) = rows.iter().fold((1u32, 0u32), |(a, b), &byte| ((a + u32::from(byte)) % 65521, (b + a + u32::from(byte)) % 65521));
    let data = [&[0x78, 0x01][..], &deflate_raw(&rows), &(b << 16 | a).to_be_bytes()].concat();
    let head = [&64u32.to_be_bytes()[..], &64u32.to_be_bytes(), &[8, 6, 0, 0, 0]].concat();
    [b"\x89PNG\r\n\x1a\n".to_vec(), chunk(b"IHDR", &head), chunk(b"IDAT", &data), chunk(b"IEND", &[])].concat()
}

/// A GLB of another program: the first `share` of a card of 2 by 2 metres that stands on the ground. `corners` are the alphas
/// of its left and its right side.
fn leaf(columns: &[f32], share: f32, corners: [f32; 2], material: &Value) -> Vec<u8> {
    let right = 2.0 * share - 1.0;
    let [first, last] = corners;
    let floats = |numbers: &[f32]| numbers.iter().flat_map(|number| number.to_le_bytes()).collect::<Vec<u8>>();
    let colour = |alpha: f32| [1.0, 1.0, 1.0, alpha];
    let parts = [
        floats(&[-1.0, 0.0, 0.0, right, 0.0, 0.0, right, 2.0, 0.0, -1.0, 2.0, 0.0]),
        floats(&[0.0, 1.0, share, 1.0, share, 0.0, 0.0, 0.0]),
        floats(&[colour(first), colour(last), colour(last), colour(first)].concat()),
        [0u16, 1, 2, 0, 2, 3].iter().flat_map(|index| index.to_le_bytes()).collect(),
        image(columns),
    ];
    let (mut views, mut bin) = (Vec::new(), Vec::new());
    for part in &parts {
        views.push(json!({"buffer": 0, "byteOffset": bin.len(), "byteLength": part.len()}));
        bin.extend(part);
        bin.resize(bin.len().next_multiple_of(4), 0);
    }
    let mut look = json!({"doubleSided": true, "pbrMetallicRoughness": {"baseColorTexture": {"index": 0}, "metallicFactor": 0, "roughnessFactor": 1}});
    for (key, value) in material.as_object().into_iter().flatten() {
        match key.as_str() {
            "alpha" => look["pbrMetallicRoughness"]["baseColorFactor"] = json!([1, 1, 1, value]),
            _ => look[key] = value.clone(),
        }
    }
    let doc = json!({
        "asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0, "TEXCOORD_0": 1, "COLOR_0": 2}, "indices": 3, "material": 0}]}],
        "materials": [look], "textures": [{"source": 0, "sampler": 0}], "samplers": [{"wrapS": 33071, "wrapT": 33071}],
        "images": [{"bufferView": 4, "mimeType": "image/png"}],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": 4, "type": "VEC3", "min": [-1, 0, 0], "max": [right, 2, 0]},
            {"bufferView": 1, "componentType": 5126, "count": 4, "type": "VEC2"},
            {"bufferView": 2, "componentType": 5126, "count": 4, "type": "VEC4"},
            {"bufferView": 3, "componentType": 5123, "count": 6, "type": "SCALAR"},
        ],
        "bufferViews": views, "buffers": [{"byteLength": bin.len()}],
    });
    let mut text = doc.to_string().into_bytes();
    text.resize(text.len().next_multiple_of(4), b' ');
    let part = |kind: &[u8; 4], data: &[u8]| [&(data.len() as u32).to_le_bytes()[..], kind, data].concat();
    let body = [part(b"JSON", &text), part(b"BIN\0", &bin)].concat();
    [&b"glTF"[..], &2u32.to_le_bytes(), &(body.len() as u32 + 12).to_le_bytes(), &body].concat()
}

/// The picture of the leaf before a red wall that is larger than it, as red, green and blue of each pixel.
fn picture(leaf: &[u8], camera: &str) -> Result<Vec<[u8; 3]>, Box<dyn std::error::Error>> {
    static NEXT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let next = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let dir: PathBuf = std::env::temp_dir().join(format!("alchemesh-cut-out-{}-{next}", std::process::id()));
    std::fs::create_dir_all(&dir)?;
    std::fs::write(dir.join("leaf.glb"), leaf)?;
    std::fs::write(dir.join("camera.json"), camera)?;
    let wall = "wall = box(8, 0.1, 8) | move(0, 0.2, 1) | mat(\"red\", color=(0.8, 0.05, 0.05), roughness=1)";
    std::fs::write(dir.join("scene.alchemesh"), format!("units(\"m\")\n{wall}\nleaf = load(\"leaf.glb\")\n"))?;
    let done = Command::new(env!("CARGO_BIN_EXE_alchemesh"))
        .args(["render", "--no-strict", "--scene", "--camera", "camera.json", "--out", "out.png", "scene.alchemesh"])
        .current_dir(&dir)
        .output()?;
    if !done.status.success() {
        return Err(String::from_utf8_lossy(&done.stderr).into());
    }
    let png = std::fs::read(dir.join("out.png"))?;
    std::fs::remove_dir_all(&dir)?;
    read_picture(&png)
}

fn read_picture(png: &[u8]) -> Result<Vec<[u8; 3]>, Box<dyn std::error::Error>> {
    let (mut at, mut data) = (8, Vec::new());
    while let Some(length) = png.get(at..at + 4) {
        let length = u32::from_be_bytes(length.try_into()?) as usize;
        if &png[at + 4..at + 8] == b"IDAT" {
            data.extend_from_slice(&png[at + 8..at + 8 + length]);
        }
        at += length + 12;
    }
    let rows = inflate_zlib(&data, (3 * SIZE + 1) * SIZE)?;
    let mut pixels = Vec::new();
    for row in rows.chunks_exact(3 * SIZE + 1) {
        // Each byte is the difference to the pixel on its left, which is what the first byte says.
        if row[0] != 1 {
            return Err("another kind of row".into());
        }
        let mut last = [0u8; 3];
        pixels.extend(row[1..].chunks_exact(3).map(|more| {
            last = [0, 1, 2].map(|k| last[k].wrapping_add(more[k]));
            last
        }));
    }
    Ok(pixels)
}

/// What is at the middle of each of the four columns of the leaf.
fn seen(leaf: &[u8], camera: &str) -> Result<String, Box<dyn std::error::Error>> {
    let pixels = picture(leaf, camera)?;
    let name = |x: usize| match pixels[SIZE / 2 * SIZE + x] {
        [red, green, _] if green / 2 > red => "leaf",
        [red, green, _] if red / 2 > green => "wall",
        _ => "both",
    };
    Ok([125, 175, 225, 275].map(name).join(" "))
}

#[test]
fn a_leaf_shows_what_is_behind_it_where_its_file_says_that_it_is_not_there() {
    for (columns, corners, material, want) in [
        (COLUMNS, [1.0, 1.0], json!({"alphaMode": "OPAQUE"}), "leaf leaf leaf leaf"),
        // Whole from its level on, and not there below it.
        (COLUMNS, [1.0, 1.0], json!({"alphaMode": "MASK", "alphaCutoff": 0.3}), "leaf leaf wall wall"),
        (COLUMNS, [1.0, 1.0], json!({"alphaMode": "MASK", "alphaCutoff": 0.6}), "leaf wall wall wall"),
        (COLUMNS, [1.0, 1.0], json!({"alphaMode": "MASK", "alphaCutoff": 0}), "leaf leaf leaf leaf"),
        // The alpha of the material and the ones of the corners multiply the one of the image.
        (COLUMNS, [1.0, 1.0], json!({"alphaMode": "MASK", "alphaCutoff": 0.3, "alpha": 0.5}), "leaf wall wall wall"),
        ([1.0; 4], [1.0, 0.0], json!({"alphaMode": "MASK", "alphaCutoff": 0.5}), "leaf leaf wall wall"),
        ([1.0; 4], [1.0, 1.0], json!({"alphaMode": "MASK", "alphaCutoff": 0.5, "alpha": 0.6}), "leaf leaf leaf leaf"),
        ([1.0; 4], [1.0, 1.0], json!({"alphaMode": "MASK", "alphaCutoff": 0.5, "alpha": 0.4}), "wall wall wall wall"),
        (COLUMNS, [1.0, 1.0], json!({"alphaMode": "BLEND"}), "leaf both wall wall"),
    ] {
        for camera in CAMERAS {
            assert_eq!(seen(&leaf(&columns, 1.0, corners, &material), camera).expect("a picture"), want, "{columns:?} {corners:?} {material} {camera}");
        }
    }
}

#[test]
fn a_leaf_with_a_mask_looks_like_one_that_somebody_cut_with_scissors() {
    let cut = leaf(&[1.0, 1.0, 0.0, 0.0], 0.5, [1.0; 2], &json!({"alphaMode": "OPAQUE"}));
    // At the highest level, what is there is just enough.
    for (camera, level) in CAMERAS.into_iter().flat_map(|camera| [(camera, 0.5), (camera, 1.0)]) {
        let masked = leaf(&[1.0, 1.0, 0.0, 0.0], 1.0, [1.0; 2], &json!({"alphaMode": "MASK", "alphaCutoff": level}));
        let [masked, cut] = [&masked, &cut].map(|leaf| picture(leaf, camera).expect("a picture"));
        // The whole card goes from 100 to 300, and the cut is in its middle. The outline of the picture is there, and nowhere else.
        let is_edge = |place: usize| [100, 200, 300].iter().any(|edge| place.abs_diff(*edge) <= 4);
        let places = (0..SIZE * SIZE).filter(|at| !is_edge(at % SIZE) && !is_edge(at / SIZE));
        let other: Vec<_> = places.filter(|&at| masked[at] != cut[at]).map(|at| (at % SIZE, at / SIZE, masked[at], cut[at])).collect();
        assert!(other.is_empty(), "level {level}: {} places differ, the first at {:?}", other.len(), other[0]);
        // Where the card ends and nothing of it is left, there is no line either.
        let wall = masked[SIZE / 2 * SIZE + 350];
        assert!((290..310).all(|x| masked[SIZE / 2 * SIZE + x] == wall), "a line around what is not there");
    }
}

#[test]
fn a_mask_that_hides_nothing_changes_nothing() {
    let [mask, opaque] = [json!({"alphaMode": "MASK", "alphaCutoff": 0.5}), json!({"alphaMode": "OPAQUE"})].map(|material| leaf(&[1.0], 1.0, [1.0; 2], &material));
    for camera in CAMERAS {
        assert!(picture(&mask, camera).expect("a picture") == picture(&opaque, camera).expect("a picture"), "{camera}");
    }
}

fn label_pictures(script: &str) -> Result<[Vec<[u8; 3]>; 2], Box<dyn std::error::Error>> {
    let dir = std::env::temp_dir().join(format!("alchemesh-label-{}-{:?}", std::process::id(), std::thread::current().id()));
    std::fs::create_dir_all(&dir)?;
    std::fs::write(dir.join("label.png"), image(&COLUMNS))?;
    std::fs::write(dir.join("camera.json"), CAMERAS[0])?;
    std::fs::write(dir.join("card.alchemesh"), script)?;
    let run = |args: &[&str]| -> Result<(), Box<dyn std::error::Error>> {
        let result = Command::new(env!("CARGO_BIN_EXE_alchemesh")).args(args).current_dir(&dir).output()?;
        if !result.status.success() {
            return Err(String::from_utf8_lossy(&result.stderr).into());
        }
        Ok(())
    };
    run(&["eval", "--scene", "--out", "card.glb", "card.alchemesh"])?;
    std::fs::write(dir.join("back.alchemesh"), "units(\"m\")\ncard = load(\"card.glb\")")?;
    let picture = |script: &str| -> Result<Vec<[u8; 3]>, Box<dyn std::error::Error>> {
        run(&["render", "--scene", "--camera", "camera.json", "--out", "out.png", script])?;
        read_picture(&std::fs::read(dir.join("out.png"))?)
    };
    let pictures = [picture("card.alchemesh")?, picture("back.alchemesh")?];
    std::fs::remove_dir_all(&dir)?;
    Ok(pictures)
}

#[test]
fn a_png_label_shows_the_paint_under_it_in_the_preview_and_the_glb() {
    let pictures = label_pictures(r#"units("m")
card = box(2, 0.1, 2, z0=0) | color(0.9, 0, 0)
    | box_uv(rect=(0, 0, 1, 1), faces=front) | mat("label", texture="label.png", faces=front)
"#).expect("render the script and its GLB");
    for (script, pixels) in ["card.alchemesh", "card.glb"].into_iter().zip(pictures) {
        let [ink, edge, paint] = [125, 175, 275].map(|x| pixels[SIZE / 2 * SIZE + x]);
        assert!(ink[1] / 2 > ink[0], "{script} opaque ink {ink:?}");
        assert!(paint[0] / 2 > paint[1], "{script} paint {paint:?}");
        assert!(edge[0] > ink[0] && edge[1] > paint[1] && edge[0] < paint[0] && edge[1] < ink[1], "{script} edge {edge:?}");
    }
}

#[test]
fn the_clear_part_of_a_translucent_leaf_still_shows_the_wall() {
    for setting in ["alpha=0.99", "transmission=0.9"] {
        let script = format!(r#"units("m")
wall = box(3, 0.1, 3, z0=-0.5) | color(0.9, 0.1, 0.1) | move(0, 1, 0)
leaf = box(2, 0.01, 2, z0=0) | box_uv(rect=(0,0,1,1), faces=front) | mat("leaf", texture="label.png", {setting})
"#);
        for pixels in label_pictures(&script).expect("leaf and wall") {
            let [red, green, blue] = pixels[SIZE / 2 * SIZE + 275];
            assert!(red / 2 > green.max(blue), "{setting} wall {red} {green} {blue}");
        }
    }
}
