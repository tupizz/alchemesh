//! `text3d(..., font="round")` and `font="plain"`: letters that come with every program.
//!
//! Check dimensions in the scene, including baseline spacing when a font is loaded as a file.

use alchemesh_core::{LintOptions, Scene};
use alchemesh_lang::{eval_script, Dialect};

const NAMES: [&str; 2] = ["round", "plain"];

fn run(script: &str) -> Result<Scene, String> {
    alchemesh_app::made::invite();
    let mut scene = Scene::new();
    eval_script(&mut scene, Dialect::Pipe, &format!("units(\"mm\")\n{script}")).map(|_| scene)
}

fn bounds(script: &str) -> [[f64; 3]; 2] {
    let scene = run(script).expect(script);
    let bb = scene.merged_scene_mesh().expect("letters").aabb();
    [bb.min.to_array(), bb.max.to_array()]
}

fn near(found: f64, expected: f64, what: &str) {
    assert!((found - expected).abs() < 1e-6, "{what}: {found} is not {expected}");
}

#[test]
fn a_capital_is_as_high_as_the_size_and_stands_where_the_built_in_letters_do() {
    let [low, high] = bounds("a = text3d(\"H\", 20, 3)\n");
    for name in NAMES {
        let [min, max] = bounds(&format!("a = text3d(\"H\", 20, 3, font=\"{name}\")\n"));

        near(max[1] - min[1], 20., name);
        near(max[2] - min[2], 3., name);
        near(min[2], low[2], name);
        near(max[2], high[2], name);
        near(min[0] + max[0], 0., name);
        // The squares of the built-in letters leave a small gap on each side.
        assert!((min[1] - low[1]).abs() < 0.1, "{name}: {} is not beside {}", min[1], low[1]);
    }
}

#[test]
fn words_of_one_size_have_one_line_under_them() {
    for name in NAMES {
        let [flat, _] = bounds(&format!("a = text3d(\"HIT\", 20, 3, font=\"{name}\")\n"));
        let [accent, top] = bounds(&format!("a = text3d(\"\u{c9}\", 20, 3, font=\"{name}\")\n"));
        let [tail, _] = bounds(&format!("a = text3d(\"Hg\", 20, 3, font=\"{name}\")\n"));

        near(accent[1], flat[1], name);
        assert!(top[1] > 10., "{name}: the accent is over the capital, at {}", top[1]);
        assert!(tail[1] < flat[1] - 1., "{name}: the tail of the g is under the line, at {}", tail[1]);
    }
}

#[test]
fn small_letters_stay_small_and_every_word_is_closed_and_clean() {
    for name in NAMES {
        let [min, max] = bounds(&format!("a = text3d(\"x\", 20, 3, font=\"{name}\")\n"));
        assert!(max[1] - min[1] < 17., "{name}: x is {} high", max[1] - min[1]);

        let scene = run(&format!("a = text3d(\"\u{c1}gua, a\u{e7}\u{e3}o & 8 B\u{e4}ren!\", 20, 3, font=\"{name}\")\n")).expect(name);

        assert!(scene.eval_warnings.is_empty(), "{name}: {:?}", scene.eval_warnings);
        let findings: Vec<_> = scene.lint(LintOptions::default()).findings.into_iter().map(|finding| finding.message).collect();
        assert!(findings.is_empty(), "{name}: {findings:?}");
    }
}

#[test]
fn a_letter_that_the_font_does_not_have_is_an_error_that_names_it() {
    let error = run("a = text3d(\"\u{15e}i\u{15f}li \u{4f60}\", 20, 3, font=\"round\")\n").expect_err("Fredoka has no such letters");

    for letter in ['\u{15e}', '\u{15f}', '\u{4f60}'] {
        assert!(error.contains(letter), "{letter}: {error}");
    }
    assert!(!error.contains("'i'"), "{error}");
    assert!(error.contains("line 2"), "{error}");
    let error = run("a = text3d(\"\u{4f60}\", 20, 3, font=\"plain\")\n").expect_err("Figtree has no such letter");
    assert!(error.contains('\u{4f60}'), "{error}");
}

#[test]
fn a_script_without_a_font_has_the_letters_of_before() {
    let scene = run("a = text3d(\"AB\", 7, 1)\n").expect("the built-in letters");

    // Each letter is 5 squares wide and 1 square from the next: bars of the 5 x 7 pattern, not curves.
    let bb = scene.merged_scene_mesh().expect("letters").aabb();
    assert!((bb.max.x - bb.min.x - 11.).abs() < 0.1, "{}", bb.max.x - bb.min.x);
    assert_eq!(scene.export_scene_bytes("stl").expect("an STL").len(), {
        // A: 1 + 2 + 2 + 1 + 2 + 2 + 2 bars, B: 1 + 2 + 2 + 1 + 2 + 2 + 1 bars, 12 triangles each.
        84 + 50 * 12 * (12 + 11)
    });
}

#[test]
fn a_file_with_one_of_these_names_that_somebody_attached_comes_first() {
    let mut scene = Scene::new();
    scene.insert_asset("round", b"not a font".to_vec());

    let error = eval_script(&mut scene, Dialect::Pipe, "a = text3d(\"H\", 20, 3, font=\"round\")\n").expect_err("it is no font");

    assert!(!error.contains("letters:"), "{error}");
}

#[test]
fn a_font_that_nobody_has_says_which_names_there_are() {
    let error = run("a = text3d(\"H\", 20, 3, font=\"rounded\")\n").expect_err("there is no such font");

    for word in ["rounded", "\"round\"", "\"plain\""] {
        assert!(error.contains(word), "{word}: {error}");
    }
}

#[test]
fn a_letter_that_the_built_in_ones_do_not_have_says_what_each_font_does_with_accents() {
    let error = run("a = text3d(\"\u{15e}ALE\", 20, 3)\n").expect_err("the built-in letters have no such sign");

    assert!(error.contains('\u{15e}'), "{error}");
    assert!(error.contains("leave accents out"), "{error}");
    assert!(error.contains("font=\"round\" and font=\"plain\" have small letters and accents"), "{error}");
}

#[test]
fn a_line_break_puts_the_second_word_below_the_first_without_adding_ink() {
    for font in [r#",font="plain""#, r#",font="round""#, ""] {
        let script = format!(r#"
def label3(words) = text3d(words,10,2{font})
a = label3("HH")
b = label3("I")
words = "HH\nI"
both = label3(words)
spaced = label3("HH\n\nI")
"#);
        let scene = run(&script).expect(&script);
        let part = |name| scene.get_invariants(name).expect("label");
        let (a, b, both) = (part("a"), part("b"), part("both"));
        near(both.volume, a.volume + b.volume, font);
        near(both.size[0], a.size[0], font);
        near(both.size[2], 2.0, font);
        assert!(both.watertight && both.size[1] > a.size[1] + b.size[1]);
        assert!(part("spaced").size[1] > both.size[1] + 10.0);
        assert!(scene.eval_warnings.is_empty(), "{font}: {:?}", scene.eval_warnings);
        let mesh = scene.get_part("both").expect("two rows");
        let row_width = |above| {
            let mut x = 0.0_f64;
            for p in &mesh.verts {
                if (p.y > 0.0) == above {
                    x = x.max(p.x.abs());
                }
            }
            2.0 * x
        };
        near(row_width(true), a.size[0], font);
        near(row_width(false), b.size[0], font);
    }
}

#[test]
fn a_new_line_does_not_reset_the_builtin_character_limit() {
    let text = "H".repeat(33);
    let error = run(&format!(r#"p = text3d("{text}\n{text}",10,1)"#)).expect_err("66 letters");
    assert!(error.contains("64"), "{error}");
}

#[test]
fn the_baseline_step_of_a_font_file_does_not_depend_on_the_letters() {
    let mut scene = Scene::new();
    scene.insert_asset("test.ttf", include_bytes!("../../../assets/letters/plain.ttf").to_vec());
    // H and x have flat feet on the baseline. The first capital is always the same.
    for (row, step) in [("HH", 15.), ("xx", 15.), (r"\nxx", 30.)] {
        let code = format!(r#"p=text3d("HH\n{row}",10,1,font="test.ttf")"#);
        eval_script(&mut scene, Dialect::Pipe, &code).expect(&code);
        let mesh = scene.get_part("p").unwrap();
        let baseline = |top: bool| mesh.verts.iter().map(|v| v.y).filter(|&y| (y > 0.) == top).fold(f64::INFINITY, f64::min);
        near(baseline(true) - baseline(false), step, row);
        near(mesh.aabb().min.y + mesh.aabb().max.y, 0., row);
    }
}

#[test]
fn the_nameplates_in_the_reference_keep_both_colors_and_the_letter_heights_in_3mf() {
    let guide = include_str!("../../../docs/reference/language-and-formats.md");
    let code = guide.split("```text\n").skip(1)
        .filter_map(|block| block.split_once("```").map(|(code, _)| code))
        .find(|code| code.contains("engraved ="))
        .expect("two-color nameplate example");
    alchemesh_app::made::invite();
    let mut scene = Scene::new();
    scene.strict_manifold = true;
    eval_script(&mut scene, Dialect::Pipe, code).expect("nameplates");
    let bytes = scene.export_scene_bytes("3mf").expect("3MF for both plates");
    let (unit, parts) = alchemesh_core::import::read_3mf_parts(&bytes).expect("read back the 3MF");
    assert_eq!(unit, alchemesh_core::Unit::Millimeter);
    assert_eq!(parts.len(), 2);
    for (name, bottom, top) in [("raised", 3.0, 3.8), ("engraved", 2.2, 3.0)] {
        let (_, mesh) = parts.iter().find(|(n, _)| n == name).expect(name);
        let mut levels = Vec::new();
        let mut navy = false;
        for face in &mesh.faces {
            let [r, g, b, _] = mesh.materials[face.mat_id as usize].color;
            let rgb = [r, g, b].map(|channel| (channel * 255.0).round() as u8);
            match rgb {
                [0x12, 0x34, 0x56] => navy = true,
                [0xff, 0xb2, 0x30] => levels.extend(face.verts.iter().map(|&v| mesh.verts[v].z)),
                _ => panic!("{name}: unexpected color {rgb:?}"),
            }
        }
        assert!(navy, "{name}: missing plate color");
        near(levels.iter().copied().fold(f64::INFINITY, f64::min), bottom, name);
        near(levels.iter().copied().fold(f64::NEG_INFINITY, f64::max), top, name);
    }
}
