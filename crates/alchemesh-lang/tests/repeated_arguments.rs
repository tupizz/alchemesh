//! An argument that is given twice is an error, never a silent choice between the two values.

use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

fn run(script: &str) -> Result<Vec<String>, String> {
    eval_script(&mut Scene::new(), Dialect::Pipe, script).map(|observation| observation.warnings)
}

fn assert_refused(cases: &[(&str, &[&str])]) {
    for (script, parts) in cases {
        let error = run(script).expect_err(script);
        for part in *parts {
            assert!(error.contains(part), "{script}: no '{part}' in: {error}");
        }
        assert_eq!(error.lines().count(), 1, "{script}: {error}");
    }
}

#[test]
fn two_names_of_one_argument_are_refused_with_both_names() {
    assert_refused(&[
        ("p = box(sx=1, x=4, sy=1, sz=1)", &["line 1: box()", "'sx'", "'x'"]),
        ("p = cyl(r=1, radius=2, h=1)", &["cyl()", "'r'", "'radius'"]),
        ("p = box(1, 1, 1, at=(1, 0, 0), center=(5, 0, 0))", &["box()", "'at'", "'center'"]),
        ("p = box(1, 1, 1, rot=(0, 0, 9), rotate=(0, 0, 45))", &["box()", "'rot'", "'rotate'"]),
        ("p = box(1, 1, 1) | bevel(vertical, w=0.1, r=0.3)", &["bevel()", "'w'", "'r'"]),
        ("p = box(1, 1, 1) | cut(box(9, 0.2, 0.2), rot=(0, 0, 9), rotate=(0, 0, 45))", &["cut()", "'rot'", "'rotate'"]),
        ("p = box(1, 1, 1) | mat(\"steel\", metallic=1, m=0)", &["mat()", "'metallic'", "'m'"]),
        ("p = rect2d(2, 1) | fillet2d(r=0.1, radius=0.2) | extrude2d(0, 1)", &["fillet2d()", "'r'", "'radius'"]),
        ("p = thread(1, 1.2, 0.3, turns=3, n=6)", &["thread()", "'turns'", "'n'"]),
        ("p = box(1, 1, 1)\nlight(\"point\", at=(1, 0, 0), pos=(2, 0, 0))", &["line 2: light()", "'at'", "'pos'"]),
        ("a = box(1, 1, 1) | deform(\"noise\", amount=0.1, amp=0.2)", &["deform()", "'amount'", "'amp'"]),
        ("p = box(1, 1, 1) | bevel(vertical, 0.1) | bevel(edges=vertical, select=horizontal, w=0.1)", &["bevel()", "'edges'", "'select'"]),
    ]);
}

#[test]
fn a_value_by_position_and_by_name_is_refused() {
    assert_refused(&[
        ("p = box(1, 1, 1, sx=4)", &["box()", "'sx'", "both positionally and by keyword", "(positional order: sx, sy, sz)"]),
        // The name that was written, and the name that the position has.
        ("p = box(1, 1, 1, w=4)", &["box()", "'w'", "sx"]),
        ("p = cyl(1, 2, height=5)", &["cyl()", "'height'", "'h'"]),
        ("p = box(1, 1, 1) | shell(0.1, wall=0.2)", &["shell()", "'wall'", "'t'"]),
        ("p = box(1, 1, 1) | cut(box(9, 0.2, 0.2), other=sphere(0.4))", &["cut()", "'other'"]),
        ("p = box(1, 1, 1) | mat(\"steel\", (1, 0, 0), color=(0, 1, 0))", &["mat()", "'color'"]),
        ("x = lerp(0, 10, 0.5, a=5)\np = box(1, 1, 1)", &["lerp()", "'a'"]),
        ("a = box(1, 1, 1)\nb = box(1, 1, 1, at=(3, 0, 0))\nswing_clear(a, b, (0, 0, 0), origin=(1, 0, 0))", &["line 3: swing_clear()", "'origin'"]),
        ("a = box(1, 1, 1)\ninst(a, at=[(2, 0, 0)], proto=sphere(1))", &["inst()", "'proto'", "'part'"]),
        ("p = box(1, 1, 1)\nq = shell(p, 0.1, t=0.2)", &["shell()", "'t'"]),
    ]);
}

#[test]
fn an_operation_whose_positions_change_meaning_checks_the_meaning_they_have() {
    assert_refused(&[
        // Naming the edges moves the width to the first position.
        ("p = box(1, 1, 1) | bevel(0.1, select=vertical, w=0.2)", &["bevel()", "'w'"]),
        ("p = box(1, 1, 1) | bevel(vertical, 0.1, width=0.2)", &["bevel()", "'width'", "'w'"]),
        // The second position of radial is the radius, unless it is true or false.
        ("p = box(1, 1, 1) | radial(4, 3, radius=5)", &["radial()", "'radius'", "'r'"]),
        ("p = box(1, 1, 1) | radial(4, true, union=false)", &["radial()", "'union'"]),
        ("p = box(1, 1, 1) | radial(4, true, 3)", &["radial()", "at most 2", "count, union"]),
        ("p = box(1, 1, 1)\nlight(\"point\", (1, 0, 0), at=(2, 0, 0))", &["light()", "'at'"]),
        ("p = box(1, 1, 1)\nlight((1, 0, 0), kind=\"point\", at=(2, 0, 0))", &["light()", "'at'"]),
        ("p = box(1, 1, 1) | color(1, 0, 0, 0.5, alpha=0.2)", &["color()", "'alpha'"]),
    ]);
}

#[test]
fn a_scene_default_refuses_an_argument_that_it_would_ignore() {
    assert_refused(&[
        ("p = box(1, 1, 1)\npivot(\"base\", \"center\")", &["pivot()", "at most 1"]),
        ("p = box(1, 1, 1)\npivot(\"base\", mode=\"center\")", &["pivot()", "'mode'"]),
        ("p = box(1, 1, 1)\nsmooth(30, angle=60)", &["smooth()", "'angle'"]),
        ("p = box(1, 1, 1)\nflat(30)", &["flat()", "at most 0"]),
        ("p = box(1, 1, 1)\ndecal_anchor(\"logo\", (1, 1), (0, 0, 0.5), at=(0, 0, 1))", &["decal_anchor()", "'at'"]),
    ]);
}

#[test]
fn a_position_that_the_operation_never_read_is_refused() {
    assert_refused(&[
        ("p = box(1, 1, 1) | solidify(0.1, 0, false, 5)", &["solidify()", "at most 3"]),
        ("p = box(1, 1, 1) | bisect((0, 0, 1), 0, false, 5)", &["bisect()", "at most 3"]),
        ("a = box(1, 1, 1)\ninst(a, (2, 0, 0), (0, 0, 0), 1, \"group\")", &["inst()", "at most 4"]),
        ("p = nurbs_surface([[(0,0,0),(1,0,0)],[(0,1,0),(1,1,0)]], 1, 1, 0.1, 0.05, false, 9)", &["nurbs_surface()", "at most 6"]),
    ]);
}

#[test]
fn each_way_of_giving_an_argument_once_still_works() {
    for script in [
        "p = box(1, y=2, z=1)",
        "p = box(x=1, d=2, height=3, center=(1, 0, 0))",
        "p = box(1, 1, 1) | bevel(0.1, select=\"vertical\")",
        "p = box(1, 1, 1) | bevel(0.1, 2, edges=\"vertical\")",
        "p = box(1, 1, 1) | bevel(vertical, w=0.1, segs=2)",
        "p = box(1, 1, 1) | radial(4, true, r=3)",
        "p = box(1, 1, 1) | radial(4, 3, false)",
        "p = box(1, 1, 1)\nlight((1, 0, 0), kind=\"point\")",
        "p = box(1, 1, 1)\nlight(\"point\", (1, 0, 0), color=(1, 1, 1))",
        "p = hull(box(1, 1, 1), parts=[sphere(1, at=(3, 0, 0))])",
        "p = box(1, 1, 1) | color((1, 0, 0), alpha=0.5)",
        "p = box(1, 1, 1) | color(1, 0, 0, alpha=0.5)",
        "p = box(1, 1, 1) | imprint([(-0.2, -0.2), (0.2, -0.2), (0, 0.2)], faces=top, tag=\"logo\")",
        "p = thread(1, 1.2, 0.3, length=3)",
        "p = smooth(box(1, 1, 1), 30)",
        "pivot(box(1, 1, 1), \"base\")",
        "p = smooth_add(box(1, 1, 1), sphere(0.7), 0.1)",
    ] {
        run(script).unwrap_or_else(|e| panic!("{script}: {e}"));
    }
}

#[test]
fn vcolor_uses_the_tag_that_it_accepts() {
    let colored = |keyword: &str| {
        let mut scene = Scene::new();
        let script = format!("p = box(1, 1, 1) | vcolor(color=(1, 0, 0), {keyword}=top)");
        eval_script(&mut scene, Dialect::Pipe, &script).expect("a colored box");
        let part = scene.get_part("p").expect("the box").faces.iter();
        part.map(|face| format!("{:?}", face.colors)).collect::<Vec<_>>()
    };
    assert_eq!(colored("tag"), colored("faces"));
}
