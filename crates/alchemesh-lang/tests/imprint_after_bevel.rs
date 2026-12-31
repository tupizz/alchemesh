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
