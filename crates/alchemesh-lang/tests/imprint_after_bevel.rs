//! The bevel can rebuild a prism, but the paint must stop at the original outline.

use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

#[test]
fn paint_and_extrusion_reach_only_the_named_patch_after_a_bevel() {
    for edge in ["vertical", "top_rim", "bottom_rim", "outer_rim"] {
        let mut scene = Scene::new();
        scene.strict_manifold = true;
        let script = format!(r#"
base = box(6,4,1)
beveled = base | bevel({edge},0.2,3)
painted = base | imprint(rect2d(2,1),faces=top,tag="mark") | bevel({edge},0.2,3)
    | mat("ink",color=(1,0,0),faces="mark")
raised = painted | extrude("mark",0.3)
"#);
        let seen = eval_script(&mut scene, Dialect::Pipe, &script).expect(&script);
        let mesh = scene.get_part("painted").expect("plate");
        let mut painted = 0.0;
        for (fi, f) in mesh.faces.iter().enumerate() {
            if mesh.materials[f.mat_id as usize].name == "ink" {
                for &v in &f.verts {
                    let p = mesh.verts[v];
                    assert!(p.x.abs() <= 1.000001 && p.y.abs() <= 0.500001 && (p.z - 0.5).abs() < 1e-6, "{edge}: {p:?}");
                }
                painted += mesh.face_area(fi);
            }
        }
        assert!((painted - 2.0).abs() < 1e-8, "{edge}: {painted}");
        let volume = seen.parts["beveled"].volume;
        assert!((seen.parts["painted"].volume - volume).abs() < 1e-8, "{edge}");
        assert!((seen.parts["raised"].volume - volume - 0.6).abs() < 1e-8, "{edge}");
    }
}

#[test]
fn a_vertical_bevel_fills_an_inner_corner_without_losing_the_mark() {
    let mut scene = Scene::new();
    scene.strict_manifold = true;
    let script = r#"
p = extrude2d([(0,0),(6,0),(6,2),(2,2),(2,5),(0,5)], z0=0, z1=1)
    | imprint(rect2d(1,1,at=(1,1)), faces=top, tag="mark")
    | bevel(vertical,0.2)
"#;
    let result = eval_script(&mut scene, Dialect::Pipe, script).expect(script);
    // Five outside corners lose a triangle each. The inside corner gains one.
    assert!((result.parts["p"].volume - (18.0 - 4.0 * 0.2 * 0.2 / 2.0)).abs() < 1e-9);
    assert!((marked_area(&scene) - 1.0).abs() < 1e-9);
}

fn marked_area(scene: &Scene) -> f64 {
    let part = scene.get_part("p").expect("plate");
    part.faces.iter().enumerate().filter(|(_, f)| f.has_tag("mark")).map(|(i, _)| part.face_area(i)).sum()
}

#[test]
fn a_flat_drawing_crosses_the_seams_around_a_hole() {
    let hole = 8.0 * 0.3 * 0.3 * (std::f64::consts::TAU / 16.0).sin();
    for finish in ["", "| repair()"] {
        let mut scene = Scene::new();
        scene.strict_manifold = true;
        let script = format!(r#"p = box(6,4,1) | cut(cyl(0.3,3,16))
            | imprint(rect2d(3,2), faces=top, tag="mark") {finish}"#);
        let result = eval_script(&mut scene, Dialect::Pipe, &script).expect(&script);
        assert!(result.parts["p"].watertight);
        assert!((result.parts["p"].volume - (24.0 - hole)).abs() < 1e-8);
        assert!((marked_area(&scene) - (6.0 - hole)).abs() < 1e-8);
    }
}

#[test]
fn a_pocket_and_a_drawing_leave_the_same_bevel_as_the_pocket_alone() {
    for edge in ["bottom_rim,0.2", "vertical,0.2,3"] {
        let mut scene = Scene::new();
        scene.strict_manifold = true;
        let script = format!(r#"
base = box(6,4,1) | cut(box(1,1,1,at=(2,0,0.5)))
control = base | bevel({edge})
p = base | imprint(rect2d(1.5,1,at=(-0.5,0)), faces=top, tag="mark") | bevel({edge})
"#);
        let seen = eval_script(&mut scene, Dialect::Pipe, &script).expect(&script);
        assert!((seen.parts["p"].volume - seen.parts["control"].volume).abs() < 1e-8, "{edge}: {:?}", seen.parts["p"]);
        assert!((marked_area(&scene) - 1.5).abs() < 1e-8, "{edge}");
    }
}

#[test]
fn a_mark_over_a_narrow_pocket_stays_closed_when_the_bevel_is_clamped() {
    let mut scene = Scene::new();
    scene.strict_manifold = true;
    let script = r#"
p = box(6,4,1) | cut(box(0.25,1,1,at=(1.7,0,0.5)))
    | imprint(rect2d(3.12,2.27,at=(0.31,0.78)),faces=top,tag="mark")
    | bevel(vertical,0.17,3)
"#;
    let seen = eval_script(&mut scene, Dialect::Pipe, script).expect(script);
    assert!(seen.parts["p"].watertight);
    assert!(marked_area(&scene) > 6.8);
}

#[test]
fn an_imprint_that_would_wrap_suggests_a_flat_face_and_changes_nothing() {
    let mut scene = Scene::new();
    let run = |scene: &mut Scene, code: &str| eval_script(scene, Dialect::Pipe, code);
    let before = run(&mut scene, "p = cyl(15,20,96)").expect("cylinder");
    let error = run(&mut scene, r#"p = p | imprint(text3d("BOX",7,1),faces=sides)"#).expect_err("cannot wrap text");
    assert!(error.contains("imprint") && error.contains("flat") && error.contains("faces=top"), "{error}");
    assert_eq!(scene.get_invariants("p").expect("original").faces, before.parts["p"].faces);

    scene.strict_manifold = true;
    let after = run(&mut scene, r#"p = p | imprint(text3d("BOX",7,1),faces=top)"#).expect("the suggested fix");
    assert!(after.parts["p"].watertight && after.parts["p"].tags.contains_key("imprint"));
    assert!((after.parts["p"].volume - before.parts["p"].volume).abs() < 1e-8);
}

#[test]
fn a_point_within_snapping_distance_of_a_flat_seam_is_not_a_fold() {
    // The first point projects to y=1.5. The segment crosses x=-1 at y=1.50000015.
    // The two sides of the seam can therefore report different cuts.
    let script = r#"p = box(4,4,1) | cut(box(2,2,2))
        | imprint([(-1.0000005,1.5),(0,1.8)],closed=false,faces=top,tag="mark") | repair()"#;
    let mut scene = Scene::new();
    scene.strict_manifold = true;
    let seen = eval_script(&mut scene, Dialect::Pipe, script).expect(script);
    assert!(seen.parts["p"].watertight);
    assert!((seen.parts["p"].volume - 12.0).abs() < 1e-9);
    assert!(marked_area(&scene) > 0.0);
}

#[test]
fn repair_can_join_a_circle_or_text_around_a_bore() {
    for (length, height, r, x, y, drawing) in [
        (6, 3, 0.2, 2.2, -0.5, "circle2d(0.5,segs=24)"),
        (20, 5, 0.3, -9.0, 0.0, r#"text3d("AB",2,1) | move(-5.6,0,0)"#),
    ] {
        let mut scene = Scene::new();
        scene.strict_manifold = true;
        let script = format!(r#"
plate = box({length},{height},1)
control = plate | imprint({drawing},faces=top,tag="mark")
p = plate | cut(cyl({r},3,16,at=({x},{y},0)))
    | imprint({drawing},faces=top,tag="mark") | repair()
"#);
        let seen = eval_script(&mut scene, Dialect::Pipe, &script).expect(&script);
        let hole = 8.0 * r * r * (std::f64::consts::TAU / 16.0).sin();
        assert!(seen.parts["p"].watertight);
        assert!((seen.parts["p"].volume - ((length * height) as f64 - hole)).abs() < 1e-9);
        let control = scene.get_part("control").expect("reference drawing");
        let ink: f64 = control.faces.iter().enumerate()
            .filter(|(_, f)| f.has_tag("mark")).map(|(i, _)| control.face_area(i)).sum();
        assert!(ink > 0.0 && (marked_area(&scene) - ink).abs() < 1e-5, "{drawing}: {ink} vs {}", marked_area(&scene));
    }
}

#[test]
fn a_fine_bevel_keeps_its_volume_and_reports_a_lost_drawing() {
    let mut scene = Scene::new();
    scene.strict_manifold = true;
    let script = r#"
base = extrude2d([(0,0),(100,0),(100,40),(40,40),(40,100),(0,100)],z0=0,z1=20)
control = base | bevel(vertical,0.005,3)
p = base | imprint(rect2d(10,10,at=(20,20)),faces=top,tag="mark") | bevel(vertical,0.005,3)
"#;
    let seen = eval_script(&mut scene, Dialect::Pipe, script).expect(script);
    assert!((seen.parts["control"].volume - 127999.9995).abs() < 1e-8);
    assert!((seen.parts["p"].volume - seen.parts["control"].volume).abs() < 1e-8, "{:?}", seen.parts["p"]);
    assert_eq!(marked_area(&scene), 0.0);
    assert!(seen.warnings.iter().any(|w| w.contains("left out the imprint")), "{:?}", seen.warnings);
}

#[test]
fn reapplying_a_drawing_never_moves_a_rim_or_accepts_a_shifted_cut() {
    for (script, volume) in [
        (r#"p = cyl(3,1.2,32)
            | imprint(rect2d(0.6,0.6,at=(0.9,0.9)),faces=top,tag="mark")
            | bevel(outer_rim,0.00012,1)"#, 33.711607373393),
        (r#"p = extrude2d([(0,0),(10,0),(10,4.8272),(4.8272,4.8272),(4.8272,10),(0,10)],z0=0,z1=2)
            | imprint(rect2d(1,1,at=(1.5,1.5)),faces=top,tag="mark")
            | bevel(vertical,0.0002,2)"#, 146.484280226274),
    ] {
        let mut scene = Scene::new();
        scene.strict_manifold = true;
        let seen = eval_script(&mut scene, Dialect::Pipe, script).expect(script);
        assert!((seen.parts["p"].volume - volume).abs() < 1e-10, "{script}: {:?}", seen.parts["p"]);
        assert!(marked_area(&scene) > 0.0 || seen.warnings.iter().any(|w| w.contains("left out the imprint")));
    }
}

#[test]
fn a_drawing_next_to_a_round_pocket_keeps_the_vertical_bevel_closed() {
    let mut scene = Scene::new();
    scene.strict_manifold = true;
    let script = r#"
base = box(6,10,1) | cut(cyl(0.3,1,16,at=(-0.9,-0.1,0.5)))
control = base | bevel(vertical,0.1,2)
p = base | imprint(text3d("AB",2,1) | move(1.341,0,0),faces=top,tag="mark")
    | bevel(vertical,0.1,2)
"#;
    let seen = eval_script(&mut scene, Dialect::Pipe, script).expect(script);
    let removed = seen.parts["base"].volume - seen.parts["control"].volume;
    assert!(seen.parts["p"].watertight);
    assert!((seen.parts["p"].volume - seen.parts["control"].volume).abs() < 0.05 * removed);
    assert!(marked_area(&scene) > 2.9 || seen.warnings.iter().any(|w| w.contains("left out the imprint")));
}

#[test]
fn default_repair_does_not_weld_away_a_fine_bevel_on_an_imprinted_plate() {
    for script in [
        r#"plate = box(1000,5,1) | cut(box(0.5,1.1,1,at=(-1,0.8,0.5)))
            | imprint(rect2d(1,1,at=(-15.914,0)),faces=top,tag="mark") | bevel(vertical,0.001,3)"#,
        r#"plate = box(50,10,1) | cut(cyl(0.3,3,16,at=(1.2,0.7,0)))
            | imprint(circle2d(0.5,segs=24,at=(-12.437,0)),faces=top,tag="mark") | bevel(top_rim,0.001,1)"#,
    ] {
        let mut scene = Scene::new();
        scene.strict_manifold = true;
        let seen = eval_script(&mut scene, Dialect::Pipe, &format!("{script}\np = plate | repair()")).expect(script);
        assert!(seen.parts["p"].watertight);
        assert!((seen.parts["p"].volume - seen.parts["plate"].volume).abs() < 1e-9);
        assert!(marked_area(&scene) > 0.7);
    }
}

fn check_material_areas(scene: &Scene, sky: f64, ink: f64) {
    let mesh = scene.get_part("p").expect("beveled part");
    for (name, expected) in [("sky", sky), ("ink", ink)] {
        let area: f64 = mesh.faces.iter().enumerate()
            .filter(|(_, f)| mesh.materials[f.mat_id as usize].name == name)
            .map(|(i, _)| mesh.face_area(i))
            .sum();
        assert!((area - expected).abs() < 1e-7, "{name}: {area} instead of {expected}");
    }
}

#[test]
fn a_rim_keeps_the_materials_with_and_without_the_drawing() {
    let mut scene = Scene::new();
    scene.strict_manifold = true;
    let kept = r#"p = box(6,4,1)
        | mat("ink",color=(1,0,0),roughness=0.2) | mat("sky",color=(0,0,1))
        | imprint(rect2d(1,0.8,at=(-1,-0.6)),faces=top,tag="mark")
        | bevel(top_rim,0.2,1)"#;
    let seen = eval_script(&mut scene, Dialect::Pipe, kept).expect(kept);
    assert!((marked_area(&scene) - 0.8).abs() < 1e-9);
    check_material_areas(&scene, seen.parts["p"].surface_area, 0.0);

    let omitted = r#"p = cyl(3,1,6)
        | mat("ink",color=(1,0,0),roughness=0.2) | mat("sky",color=(0,0,1),faces=top)
        | imprint(rect2d(1,0.8,at=(-1,-0.6)),faces=top,tag="mark")
        | bevel(bottom_rim,0.00005,3)"#;
    let seen = eval_script(&mut scene, Dialect::Pipe, omitted).expect(omitted);
    assert!(seen.warnings.iter().any(|w| w.contains("left out the imprint")));
    let hexagon = 6.0 * 3.0 * 3.0 * 3.0_f64.sqrt() / 4.0;
    check_material_areas(&scene, hexagon, seen.parts["p"].surface_area - hexagon);
}

#[test]
fn the_flat_patch_at_a_pocket_corner_belongs_to_the_end() {
    let mut scene = Scene::new();
    scene.strict_manifold = true;
    let script = r#"p = box(6,4,1) | cut(box(1,1,1,at=(1.5,0.7,0.5)))
        | mat("ink",color=(1,0,0)) | mat("sky",color=(0,0,1),faces=top)
        | imprint(rect2d(1,0.8,at=(-1,-0.6)),faces=top,tag="mark")
        | bevel(vertical,0.2,1)"#;
    let seen = eval_script(&mut scene, Dialect::Pipe, script).expect(script);
    // The top and the floor of the pocket together cover the footprint.
    let top = 24.0 - 4.0 * 0.2 * 0.2 / 2.0;
    check_material_areas(&scene, top, seen.parts["p"].surface_area - top);
}

#[test]
fn repair_preserves_a_closed_imprinted_bevel_even_when_volume_cannot_detect_a_fold() {
    let mut scene = Scene::new();
    scene.strict_manifold = true;
    let script = r#"
plate = extrude2d([(0,10),(90,0),(100,80),(50,45),(10,100)],z0=0,z1=20)
    | imprint(rect2d(10,10,at=(16,19)),faces=top,tag="mark") | bevel(vertical,0.1,1)
p = plate | repair()
"#;
    let seen = eval_script(&mut scene, Dialect::Pipe, script).expect(script);
    assert!(seen.parts["p"].watertight);
    assert_eq!(seen.parts["p"].volume, seen.parts["plate"].volume);
    assert!((marked_area(&scene) - 100.0).abs() < 1e-8);
}

#[test]
fn repair_removes_a_duplicate_closed_shell_even_with_a_drawing() {
    let mut scene = Scene::new();
    scene.strict_manifold = true;
    let script = r#"
plate = box(4,4,1) | imprint(rect2d(1,1),faces=top,tag="mark")
p = merge([plate,plate]) | repair()
"#;
    let seen = eval_script(&mut scene, Dialect::Pipe, script).expect(script);
    assert_eq!(seen.parts["p"].components, 1);
    assert!((seen.parts["p"].volume - 16.0).abs() < 1e-9);
    assert!((marked_area(&scene) - 1.0).abs() < 1e-9);
}
