//! An argument that a call would ignore, because of the others, is refused with one text for all.

use alchemesh_core::invariants::MeshInvariants;
use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

fn run(script: &str) -> Result<Scene, String> {
    let mut scene = Scene::new();
    // Two sections with the same number of corners, for `loft`.
    let script = script.replace("SECTIONS", "[(0, [(0,0),(2,0),(2,2),(0,2)]), (1, [(0,0),(1,0),(1,1),(0,1)])]");
    let script = script
        .replace("PATH", "[(0,0,0),(0,0,2),(1,0,4)]")
        .replace("RING", "[(3,0,0),(0,3,0),(-3,0,0),(0,-3,0)]")
        .replace("CORNERS", "[(0,0,0),(1,0,0),(0,1,0),(1,1,0),(0,0,4),(2,0,4),(0,2,4),(2,2,4)]");
    eval_script(&mut scene, Dialect::Pipe, &script).map(|_| scene)
}

/// `call` works, and the same call with `extra` says that `extra` has no effect, and why.
fn assert_refused(call: &str, extra: &str, why: &str) {
    let alone = call.replace('?', "");
    if let Err(error) = run(&alone) {
        panic!("{alone}: {error}");
    }
    let together = call.replace('?', extra);
    let error = run(&together).err().unwrap_or_else(|| panic!("{together} is accepted"));
    let name = extra.trim_start_matches(", ").split('=').next().unwrap_or_default();
    let expected = format!("'{name}' has no effect {why}");
    assert!(error.contains(&expected), "{together}: no \"{expected}\" in: {error}");
}

#[test]
fn an_argument_of_the_other_form_is_refused() {
    let cases = [
        ("p = gear(20, 1, 5, internal=true?)", ", bore=3", "with 'internal'"),
        ("p = gear(20, 1, 5, internal=true?)", ", helix_angle=20", "with 'internal'"),
        ("p = gear(20, 1, 5?)", ", rim=4", "without 'internal'"),
        ("p = gear(20, 1, 5, internal=false?)", ", rim=4", "without 'internal'"),
        ("p = gear(20, 1, 5?)", ", helix_steps=8", "without 'helix'"),
        ("p = sphere(1) | decimate(faces=200?)", ", ratio=0.5", "with 'faces'"),
        ("p = loft(SECTIONS, exact=true?)", ", segs=5", "with 'exact'"),
        ("p = loft(SECTIONS, exact=true?)", ", align=true", "with 'exact'"),
        ("p = loft(SECTIONS?)", ", steps=5", "without 'interp'"),
        ("p = loft(SECTIONS, interp=\"linear\"?)", ", steps=5", "with interp=\"linear\""),
        ("p = facets([(0,0,0),(1,0,0),(0,1,0),(0,0,1)], [[0,2,1],[0,1,3],[1,2,3],[0,3,2]]?)", ", offset=0.5", "without 'thickness'"),
        ("p = tube(RING, r=0.2, closed=true?)", ", cap=\"round\"", "with 'closed'"),
        ("p = tube(PATH, r=0.2, scales=[1, 2, 1]?)", ", taper=0.5", "with 'scales'"),
        ("p = sweep(circle2d(0.2), RING, closed=true?)", ", cap=\"round\"", "with 'closed'"),
        ("p = sweep(circle2d(0.2), PATH, scales=[1, 2, 1]?)", ", scale_end=0.5", "with 'scales'"),
        ("p = heightfield([[1,2],[2,3]], cell_x=2, cell_y=3?)", ", cell=5", "with 'cell_x' and 'cell_y'"),
        ("p = rect2d(3, 2?) | extrude2d(0, 1)", ", segs=4", "without 'r'"),
        ("p = rect2d(3, 2) | offset2d(0.3, \"miter\"?) | extrude2d(0, 1)", ", segs=4", "with join=\"miter\""),
        ("p = rect2d(3, 2) | offset2d(0.3?) | extrude2d(0, 1)", ", segs=4", "without join=\"round\""),
        ("p = box(1, 1, 1) | unwrap(?)", "faces=top", "without 'fn'"),
        ("p = box(1, 1, 1) | unwrap(fn=(p, n) -> (p[0], p[1])?)", ", margin=0.02", "with 'fn'"),
        ("p = box(1, 1, 1) | box_uv(rect=(0, 0, 0.5, 0.5)?)", ", scale=3", "with 'rect'"),
        ("p = box(1, 1, 1) | unwrap() | tangents(\"mikk\"?)", ", origin=(1, 0, 0)", "with mode=\"mikk\""),
        ("p = box(1, 1, 1) | unwrap() | tangents(?)", "axis=x", "without mode=\"radial\""),
        ("p = box(1, 1, 1) | mat(\"steel\"?)", ", emissive_strength=4", "without 'emissive'"),
        ("p = box(1, 1, 1) | mat(\"steel\"?)", ", emissive_map=\"glow.png\"", "without 'emissive'"),
    ];
    for (call, extra, why) in cases {
        assert_refused(call, extra, why);
    }
}

#[test]
fn a_colour_argument_that_another_one_hides_is_refused() {
    let gradient = "p = box(1, 1, 1) | vcolor(low=(0, 0, 0), high=(1, 1, 1)?)";
    let ramp = "p = box(1, 1, 1) | vcolor(ramp=[(0, (0, 0, 0)), (1, (1, 1, 1))]?)";
    let by_function = "p = box(1, 1, 1) | vcolor(fn=(p, n) -> (1, 0, 0)?)";
    let plain = "p = box(1, 1, 1) | vcolor(color=(1, 0, 0)?)";
    let shaded = "p = box(1, 1, 1) | vcolor(color=(1, 0, 0), sun=(1, 1, 1), shadow=(0, 0, 1)?)";
    let cases = [
        (gradient, ", color=(1, 0, 0)", "with 'low'"),
        (ramp, ", color=(1, 0, 0)", "with 'ramp'"),
        (ramp, ", low=(1, 0, 0)", "with 'ramp'"),
        (by_function, ", color=(1, 0, 0)", "with 'fn'"),
        (by_function, ", ao=0.5", "with 'fn'"),
        (plain, ", axis=x", "without 'ramp' or 'low'"),
        (plain, ", ambient=0.2", "without 'sun' or 'steps'"),
        (shaded, ", ambient=0.2", "with 'shadow'"),
    ];
    for (call, extra, why) in cases {
        assert_refused(call, extra, why);
    }
}

#[test]
fn an_argument_of_another_mode_is_refused() {
    let cases = [
        ("\"bend\", angle=30", "factor=0.5", "with mode=\"bend\""),
        ("\"bend\", angle=30", "octaves=3", "with mode=\"bend\""),
        ("\"twist\", angle=30", "path=PATH", "with mode=\"twist\""),
        ("\"taper\", factor=0.5", "angle=30", "with mode=\"taper\""),
        ("\"curve\", path=PATH", "corners=CORNERS", "with mode=\"curve\""),
        ("\"lattice\", corners=CORNERS", "axis=x", "with mode=\"lattice\""),
        ("\"noise\", amount=0.01", "subdivs=4", "with mode=\"noise\""),
        ("mode=\"noise\", amount=0.01", "axis=x", "with mode=\"noise\""),
    ];
    for (mode, extra, why) in cases {
        assert_refused(&format!("p = box(1, 1, 4) | deform({mode}?)"), &format!(", {extra}"), why);
    }
    for (kind, why) in [
        ("\"point\"", "with kind=\"point\""),
        ("\"sun\"", "with kind=\"sun\""),
        ("type=\"point\"", "with type=\"point\""),
        ("at=(1, 1, 1)", "without kind=\"spot\""),
    ] {
        assert_refused(&format!("p = box(1, 1, 1)\nlight({kind}?)"), ", outer_cone=40", why);
    }
}

#[test]
fn a_value_by_position_is_refused_like_a_keyword() {
    for (script, expected) in [
        ("p = gear(20, 1, 5, 20, 3, internal=true)", "'bore' has no effect with 'internal'"),
        ("p = sphere(1) | decimate(0.5, faces=200)", "'ratio' has no effect with 'faces'"),
        ("p = decimate(sphere(1), 0.5, faces=200)", "'ratio' has no effect with 'faces'"),
    ] {
        let error = run(script).err().unwrap_or_else(|| panic!("{script} is accepted"));
        assert!(error.contains(expected), "{script}: {error}");
    }
}

#[test]
fn every_form_still_takes_its_own_arguments() {
    for script in [
        "p = gear(20, 1, 5, bore=3, helix=20, helix_steps=8)",
        "p = gear(20, 1, 5, internal=true, rim=4)",
        "p = gear(20, 1, 5, internal=0, bore=3)",
        "p = loft(SECTIONS, exact=true, align=false)",
        "p = loft(SECTIONS, interp=\"spline\", steps=5, segs=12, align=false)",
        "p = facets([(0,0,0),(1,0,0),(0,1,0)], [[0,1,2]], thickness=0.2, offset=0.5)",
        "p = heightfield([[1,2],[2,3]], cell=5, cell_x=2)",
        "p = rect2d(3, 2, r=0.3, segs=4) | offset2d(0.3, \"round\", segs=4) | extrude2d(0, 1)",
        "p = box(1, 1, 1) | unwrap(fn=(p, n) -> (p[0], p[1]), faces=top)",
        "p = box(1, 1, 1) | unwrap() | tangents(\"radial\", origin=(1, 0, 0), axis=z)",
        "p = tangents(box(1, 1, 1), \"radial\", origin=(1, 0, 0), axis=z)",
        "p = box(1, 1, 1) | mat(\"lamp\", emissive=(1, 1, 1), emissive_strength=4)",
        "p = box(1, 1, 1) | vcolor(ramp=[(0, (0, 0, 0)), (1, (1, 1, 1))], axis=x, sun=(1, 1, 1), ambient=0.2, steps=3, ao=0.5)",
        "p = box(1, 1, 1) | vcolor(fn=(p, n) -> (1, 0, 0), faces=top, multiply=true)",
        "p = box(1, 1, 4) | deform(\"twist\", axis=z, angle=30, subdivs=4)",
        "p = box(1, 1, 4) | deform(\"noise\", 0.01, scale=2, octaves=3, seed=5)",
        "p = box(1, 1, 1)\nlight(\"spot\", inner_cone=10, outer_cone=40)",
        "p = box(1, 1, 1)\nlight(kind=\"spot\", outer_cone=40)",
    ] {
        if let Err(error) = run(script) {
            panic!("{script}: {error}");
        }
    }
}

#[test]
fn an_axis_is_one_letter() {
    let size = |script: &str| run(script).map(|scene| MeshInvariants::compute(scene.get_part("p").expect("a part")).size);

    assert_eq!(size("p = capsule(0.5, 3, axis=\"Y\")"), size("p = capsule(0.5, 3, axis=y)"));
    for script in [
        "p = capsule(0.5, 1, axis=\"yellow\")",
        "p = box(1, 1, 4) | deform(\"twist\", axis=\"zebra\", angle=30)",
        "p = box(1, 1, 1) | box_uv(axis=\"xy\")",
        "p = box(1, 1, 1) | mirror(\"xq\")",
        "p = box(1, 1, 1) | align(\"zq\", min, 0)",
        "p = box(1, 1, 1) | radial(4, 2, axis=\"xq\")",
    ] {
        let error = run(script).err().unwrap_or_else(|| panic!("{script} is accepted"));
        assert!(error.contains("invalid axis '") && error.contains("(use x, y, z)"), "{script}: {error}");
    }
}
