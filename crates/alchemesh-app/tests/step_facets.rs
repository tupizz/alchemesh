//! What a person hears when a round part is flat facets in a STEP file.
//!
//! What is expected was counted in files that the program had written before it said anything: which of their faces
//! are a cylinder, a cone, a sphere or a torus, and which are planes.

use alchemesh_app::{faceted_in_step, Selection};
use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

fn scene(script: &str) -> Scene {
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, &format!("units(\"mm\")\n{script}")).expect("the script works");
    scene
}

fn told(scene: &Scene, what: Selection<'_>, without: &[&str]) -> Option<String> {
    let without: Vec<String> = without.iter().map(ToString::to_string).collect();
    faceted_in_step(scene, what, &without)
}

/// The shapes whose answer is not the expected one.
fn wrong(shapes: &[(&str, &str)], is_faceted: bool) -> Vec<String> {
    let differs = |(_, shape): &&(&str, &str)| told(&scene(&format!("a = {shape}")), Selection::Scene, &[]).is_some() != is_faceted;
    shapes.iter().filter(differs).map(|(what, shape)| format!("{what}: {shape}")).collect()
}

#[test]
fn a_part_with_exact_faces_gets_no_word() {
    let shapes = [
        ("box", "box(20, 20, 20)"),
        ("cylinder", "cyl(10, 20)"),
        ("coarsest round cylinder", "cyl(10, 20, segs=16)"),
        ("sphere", "sphere(10)"),
        ("cone", "cone(10, 4, 20)"),
        ("torus", "torus(20, 5)"),
        ("capsule", "capsule(3, 10)"),
        ("pipe", "pipe(10, 6, 20)"),
        ("bent tube", "arc_tube(center=(0, 0, 0), rx=20, rz=20, r=5)"),
        ("hole", "box(40, 40, 10) | cut(cyl(8, 20))"),
        ("hole across a cylinder", "cyl(10, 40) | cut(cyl(5, 40) | rot(90, 0, 0))"),
        ("tilted hole", "box(40, 40, 10) | cut(cyl(8, 40) | rot(0, 30, 0))"),
        ("two holes", "box(60, 40, 10) | cut(cyl(8, 20, at=(-15, 0, 0))) | cut(cyl(8, 20, at=(15, 0, 0)))"),
        ("sphere on a box", "box(20, 20, 20) | add(sphere(8, at=(0, 0, 10)))"),
        ("round bevel on edges that do not meet", "box(20, 20, 20) | bevel(vertical, 2, segs=8)"),
        ("cut rim", "cyl(10, 20) | bevel(top, 2, segs=1)"),
        ("cup", "cyl(10, 20) | shell(1, open_top=true)"),
        ("extruded circle", "extrude2d(circle2d(10), 0, 20)"),
        ("extruded rounded rectangle", "extrude2d(rrect(20, 10, 2), 0, 5)"),
        ("turned profile", "revolve([(0, 0), (10, 0), (10, 20), (0, 20)])"),
        ("same scale", "cyl(10, 20) | scale(2)"),
        ("scale along the axis", "cyl(10, 20) | scale(1, 1, 2)"),
        ("mirrored", "cyl(10, 20) | move(20, 0, 0) | mirror(x)"),
        ("two bodies", "cyl(10, 20) | add(cyl(5, 20, at=(40, 0, 0)))"),
    ];
    assert_eq!(wrong(&shapes, false), [""; 0]);
}

#[test]
fn a_part_that_is_flat_on_purpose_gets_no_word() {
    let shapes = [
        ("prism", "cyl(10, 20, segs=8)"),
        ("prism of 12 sides", "cyl(10, 20, segs=12)"),
        ("prism of 15 sides", "cyl(10, 20, segs=15)"),
        ("low cone", "cone(10, 4, 20, segs=12)"),
        ("stretched prism", "cyl(10, 20, segs=12) | scale(1, 0.5, 1)"),
        ("cut edges", "box(20, 20, 20) | bevel(vertical, 2, segs=1)"),
        ("all edges cut", "box(20, 20, 20) | bevel(all, 2, segs=1)"),
        ("edges in two steps", "box(20, 20, 20) | bevel(vertical, 2, segs=2)"),
        ("pyramid", "loft([(0, [(-5, -5), (5, -5), (5, 5), (-5, 5)]), (10, [(-2, -2), (2, -2), (2, 2), (-2, 2)])])"),
        ("square letter", "text3d(\"S\", 10, 2)"),
        ("rim of a prism cut", "cyl(10, 20, segs=12) | bevel(top, 2, segs=1)"),
        ("low tent of 12 sides", "cone(10, 0, 3, segs=12)"),
        ("low tent of 8 sides", "cone(10, 0, 3, segs=8)"),
        ("cut stone", "cone(10, 7, 3, segs=8) | add(cone(10, 0, 10, segs=8) | rot(180, 0, 0) | move(0, 0, -6.4))"),
        ("low roof", "extrude2d([(0, 0), (40, 0), (40, 10), (20, 14), (0, 10)], 0, 30)"),
        ("box with a box cut out", "box(20, 20, 20) | cut(box(5, 30, 5, at=(0, 0, 10)))"),
    ];
    assert_eq!(wrong(&shapes, false), [""; 0]);
}

#[test]
fn a_round_part_in_facets_is_told() {
    let shapes = [
        ("all edges round", "box(20, 20, 20) | bevel(all, 2, segs=8)"),
        ("edges round that meet", "box(20, 20, 20) | bevel(top, 2, segs=8)"),
        ("round rim", "cyl(10, 20) | bevel(top, 2, segs=8)"),
        ("round edges in three steps", "box(20, 20, 20) | bevel(all, 2, segs=3)"),
        ("round rim of a hole", "box(40, 40, 10) | cut(cyl(8, 20)) | bevel(top, 1, segs=4)"),
        ("hole that lost its cylinder", "box(40, 40, 10) | cut(cyl(8, 20)) | bevel(top_rim, 1)"),
        ("smooth union", "sphere(10) | smooth_add(sphere(8, at=(12, 0, 0)), 4)"),
        ("subdivided", "box(20, 20, 20) | subsurf(2)"),
        ("nurbs", "nurbs_surface([[(0,0,0),(10,0,3),(20,0,0)],[(0,10,3),(10,10,8),(20,10,3)],[(0,20,0),(10,20,3),(20,20,0)]], thickness=1)"),
        ("gear", "gear(m=2, teeth=20, h=8)"),
        ("stretched", "cyl(10, 20) | scale(1, 0.5, 1)"),
        ("gear with many teeth", "gear(m=2, teeth=60, h=8)"),
        ("thread", "thread(5, 6, 1.5, 6)"),
        ("tube along a path", "sweep(circle2d(2), [(0, 0, 0), (10, 0, 0), (20, 10, 0)])"),
        ("hull", "hull(sphere(3), sphere(3, at=(10, 0, 0)))"),
        ("very fine", "cyl(10, 20, segs=512) | scale(1, 0.5, 1)"),
        ("exact beside facets", "cyl(10, 20) | add(sphere(10, at=(60, 0, 0)) | scale(1, 0.5, 1))"),
    ];
    assert_eq!(wrong(&shapes, true), [""; 0]);
}

/// The triangles of a file have no word about what they were.
#[test]
fn a_ball_from_a_mesh_file_is_told_and_a_box_is_not() {
    for (shape, is_faceted) in [("sphere(10)", true), ("cyl(10, 20)", true), ("box(10, 10, 10)", false), ("cyl(10, 20, segs=6)", false)] {
        let stl = scene(&format!("a = {shape}")).export_scene_bytes("stl").expect("an STL");
        let mut read = Scene::new();
        read.insert_asset("a.stl", stl);
        eval_script(&mut read, Dialect::Pipe, "a = load(\"a.stl\")").expect("the script works");

        assert_eq!(told(&read, Selection::Scene, &[]).is_some(), is_faceted, "{shape}");
    }
}

#[test]
fn the_sentence_has_the_names_of_the_faceted_parts_of_that_file() {
    let script = "body = box(20, 20, 20) | bevel(all, 2, segs=8)\nknob = cyl(10, 20) | bevel(top, 2, segs=8) | move(50, 0, 0)\nplate = box(5, 5, 5, at=(90, 0, 0))\n";
    let all = scene(script);

    assert_eq!(told(&all, Selection::Scene, &[]).as_deref(), Some("The STEP file has flat facets in place of round faces of body and knob"));
    assert_eq!(told(&all, Selection::Scene, &["body"]).as_deref(), Some("The STEP file has flat facets in place of round faces of knob"));
    assert_eq!(told(&all, Selection::Scene, &["body", "knob"]), None);
    assert_eq!(told(&all, Selection::Part(Some("body")), &[]).as_deref(), Some("The STEP file has flat facets in place of round faces of body"));
    assert_eq!(told(&all, Selection::Part(Some("plate")), &[]), None);
    // Without a name the file has the last part, which is the plate.
    assert_eq!(told(&all, Selection::Part(None), &[]), None);
}

/// A copy that is stretched is no cylinder any more, and the ones beside it still are.
#[test]
fn copies_are_things_of_their_own() {
    let pins = scene("pin = cyl(5, 20)\npins = inst(pin, at=[(20, 0, 0), (40, 0, 0), (60, 0, 0)], scale=[(1, 1, 1), (1, 2, 1), (2, 2, 2)])");
    assert_eq!(told(&pins, Selection::Scene, &[]).as_deref(), Some("The STEP file has flat facets in place of round faces of pin_1"));

    let knobs = scene("knob = cyl(5, 20) | bevel(top, 1, segs=8)\nknobs = inst(knob, at=[(20, 0, 0), (40, 0, 0), (60, 0, 0)])");
    assert_eq!(told(&knobs, Selection::Scene, &[]).as_deref(), Some("The STEP file has flat facets in place of round faces of knob, knob_0 and 2 more"));
}
