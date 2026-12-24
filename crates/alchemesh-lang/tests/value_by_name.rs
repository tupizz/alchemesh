//! The function form of a step takes its value by the name that the operations page shows.

use alchemesh_core::invariants::MeshInvariants;
use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

fn measure(call: &str) -> Result<String, String> {
    let mut scene = Scene::new();
    let script = format!("a = box(2, 2, 2)\nc = sphere(1, at=(1, 0, 1))\np = {call}");
    eval_script(&mut scene, Dialect::Pipe, &script)?;
    let mesh = scene.get_part("p").map_err(|error| error.to_string())?;
    let part = MeshInvariants::compute(mesh);
    let marks = (&mesh.faces[0].uvs, mesh.decal_anchors().len());
    Ok(format!("{:?} {:?} {} {marks:?}", part.size, part.volume, part.faces))
}

#[test]
fn the_value_goes_in_by_name_as_it_does_by_position() {
    for (by_name, by_position) in [
        ("repair(mesh=a)", "repair(a)"),
        ("repair(part=a)", "repair(a)"),
        ("offset(mesh=a, d=0.1)", "offset(a, d=0.1)"),
        ("offset(d=0.1, part=a)", "offset(a, 0.1)"),
        ("box_uv(mesh=a, scale=2)", "box_uv(a, 2)"),
        ("decal_anchor(\"logo\", (1, 1), part=a)", "decal_anchor(a, \"logo\", (1, 1))"),
        ("smooth_add(a=a, b=c, r=0.1)", "smooth_add(a, c, 0.1)"),
        ("smooth_cut(a=a, b=c, r=0.1)", "smooth_cut(a, c, 0.1)"),
        ("smooth_intersect(a=a, b=c, r=0.1)", "smooth_intersect(a, c, 0.1)"),
    ] {
        let expected = measure(by_position).unwrap_or_else(|error| panic!("{by_position}: {error}"));
        assert_eq!(measure(by_name), Ok(expected), "{by_name}");
    }
}

#[test]
fn a_call_without_its_value_says_so() {
    let error = measure("offset(d=0.1)").expect_err("there is nothing to offset");
    assert!(error.contains("requires target mesh"), "{error}");
}
