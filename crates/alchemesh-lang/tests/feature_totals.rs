//! A number that a report shows is the total, however short the list beside it is.

use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};

fn eval(script: &str) -> Result<(Scene, String), String> {
    let mut scene = Scene::new();
    let seen = eval_script(&mut scene, Dialect::Pipe, script)?;
    Ok((scene, seen.text))
}

fn drilled_plate(holes: usize) -> String {
    format!("p = box(210, 60, 4) | cut(cyl(1, 10, segs=16), at=[(-100 + 10*(i % 20), -20 + 10*floor(i/20), 0) for i in range({holes})])\nn = features(p)\nassert n == {holes} + 6\n")
}

#[test]
fn every_hole_of_a_plate_is_counted_and_the_text_stays_short() {
    for holes in [32, 33, 90] {
        let (scene, text) = eval(&drilled_plate(holes)).expect("the count of features() is the total");

        let title = format!("cylinders({holes}) (top 12 of {holes}):");
        assert!(text.contains(&title), "no '{title}' in:\n{text}");
        assert_eq!(text.matches("bore axis=").count(), 12);
        let (_, facts) = scene.features(Some("p")).expect("the part");
        assert_eq!(facts.cylinders.len(), holes);
    }
}

#[test]
fn every_flat_side_of_a_part_is_counted() {
    // 20 treads, 20 risers, the back, the floor and the two ends.
    let mut outline = vec![(0, 0), (20, 0)];
    outline.extend((0..20).rev().flat_map(|i| [(i + 1, i + 1), (i, i + 1)]));
    let script = format!("p = extrude2d({outline:?}, z0=0, z1=3)\nn = features(p)\nassert n == 44\n");

    let (scene, text) = eval(&script).expect("the count of features() is the total");

    assert!(text.contains("planes(44) (top 6 of 44):"), "{text}");
    // A sculpted part has thousands of flat sides, so a file gets the largest ones and the total.
    let (_, facts) = scene.features(Some("p")).expect("the part");
    let json = serde_json::to_value(facts).expect("plain data");
    assert_eq!(json["plane_count"], 44);
    assert_eq!(json["planes"].as_array().map(Vec::len), Some(16));
}

#[test]
fn a_part_says_how_many_tags_it_leaves_out() {
    let cube = "[(0,0,0),(1,0,0),(1,1,0),(0,1,0),(0,0,1),(1,0,1),(1,1,1),(0,1,1)], \
                [[0,3,2],[0,2,1],[4,5,6],[4,6,7],[0,1,5],[0,5,4],[1,2,6],[1,6,5],[2,3,7],[2,7,6],[3,0,4],[3,4,7]]";
    let tags = r#"["a","b","c","d","e","f","g","h","i","j","k","l"]"#;

    let (_, text) = eval(&format!("p = facets({cube}, tags={tags})\n")).expect("a closed cube");

    let line = text.lines().find(|line| line.contains("tags:")).expect("a line with the tags");
    assert_eq!(line.trim(), "tags: a(1) b(1) c(1) d(1) e(1) f(1) g(1) h(1) (+4 more)");
}
