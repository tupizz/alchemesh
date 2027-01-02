//! The exact faces of a copy in a STEP file.

use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

/// A copy has the exact faces of the part that it comes from.
#[test]
fn a_copy_that_is_moved_turned_and_resized_has_a_cylinder_in_the_file() {
    let mut one = Scene::new();
    eval_script(&mut one, Dialect::Pipe, "pin = cyl(5, 20)\npins = inst(pin, at=[(20, 0, 0), (40, 0, 0), (60, 0, 0)], rot=[(0, 0, 0), (90, 0, 30), (0, 45, 0)], scale=[(1, 1, 1), (2, 2, 2), (0.5, 0.5, 0.5)])").expect("the script works");
    let step = String::from_utf8(one.export_scene_bytes("step").expect("a STEP")).expect("text");

    assert_eq!((step.matches("=CYLINDRICAL_SURFACE(").count(), step.matches("=PLANE(").count()), (4, 8));
}
