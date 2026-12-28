//! `("take", "cup")` and `("put", point)`: where the thing is at each moment, and who may take what.

use alchemesh_core::math::Vec3;
use alchemesh_core::scene::MotionNumbers;
use alchemesh_core::Scene;
use alchemesh_lang::{eval_script, Dialect};
use alchemesh_person::Body;
use std::sync::LazyLock;

static BODY: LazyLock<Body> = LazyLock::new(|| Body::read(include_bytes!("../../../assets/person/person.bin")).expect("the pack"));

/// 8 cm wide and 10 cm high, on a table 0.9 m high before the right hand of someone at the origin
const CUP: &str = "cup = cyl(0.04, 0.1) | move(-0.2, -0.36, 0.95)\n";

fn more(scene: &mut Scene, script: &str) -> Result<Vec<String>, String> {
    alchemesh_core::made::make_with(|name| Ok(BODY.answer(name.trim_start_matches("person:"))));
    eval_script(scene, Dialect::Pipe, script).map(|said| said.warnings)
}

fn run(script: &str) -> Result<Scene, String> {
    let mut scene = Scene::new();
    more(&mut scene, script).map(|_| scene)
}

/// The middle of the foot of a part, and how big it is, at a time.
fn stands(scene: &Scene, part: &str, seconds: f64) -> (Vec3, Vec3) {
    let now = scene.at(seconds);
    let bounds = now.merged_mesh(Some(part)).expect("the part").aabb();
    let middle = (bounds.min + bounds.max) * 0.5;
    (Vec3::new(middle.x, middle.y, bounds.min.z), bounds.max - bounds.min)
}

/// How far the skin of a person is from a point.
fn skin_to(scene: &Scene, who: &str, seconds: f64, point: Vec3) -> f64 {
    scene.at(seconds).merged_mesh(Some(who)).expect("the person").verts.iter().map(|p| (*p - point).len()).fold(f64::MAX, f64::min)
}

fn length(scene: &Scene) -> f64 {
    scene.timeline().expect("a motion").seconds
}

#[test]
fn a_cup_goes_with_the_hand_and_stands_where_it_is_put() {
    // The same in metres and in centimetres, and for someone who looks along +x on another floor.
    for (unit, size, at, turn) in [("m", 1.0, "(0, 0, 0)", 0), ("cm", 100.0, "(100, 200, 30)", 90)] {
        let there = |x: f64, y: f64, z: f64| {
            let p = if turn == 0 { Vec3::new(x, y, z) } else { Vec3::new(1.0 - y, 2.0 + x, z + 0.3) };
            p * size
        };
        let text = |p: Vec3| format!("({}, {}, {})", p.x, p.y, p.z);
        let (cup, walk, put) = (there(-0.2, -0.36, 0.95), there(0.0, -2.0, 0.0), there(-0.2, -2.34, 0.9));
        let script = format!(
            "units(\"{unit}\")\ncup = cyl({}, {}) | move{}\nana = person(at={at}, turn={turn}, moves=[(\"take\", \"cup\"), (\"walk\", {}), (\"put\", {}), (\"stop\", 1)])",
            0.04 * size, 0.1 * size, text(cup), text(walk), text(put),
        );
        let scene = run(&script).expect("a scene");
        let (start, wide) = stands(&scene, "cup", 0.0);
        assert!((start - (cup - Vec3::new(0.0, 0.0, 0.05 * size))).len() < 1e-6 * size, "it starts on its line: {start:?}");

        let end = length(&scene);
        let mut path = Vec::new();
        for moment in 0..=(end * 15.0) as usize {
            let (foot, now) = stands(&scene, "cup", moment as f64 / 15.0);
            assert!((now - wide).len() < 0.004 * size, "{unit}: it leans at {moment}: {now:?}");
            path.push(foot);
        }
        assert!(path[4] == path[0], "it waits for the hand");
        // On the way it is in the hand, over the table.
        let middle = path[path.len() / 2] + Vec3::new(0.0, 0.0, 0.05 * size);
        let near = skin_to(&scene, "ana", (path.len() / 2) as f64 / 15.0, middle) / size;
        assert!((0.03..0.055).contains(&near), "{unit}: the skin is {near:.3} m from its middle");
        assert!(middle.z > cup.z, "{unit}: {middle:?}");
        let off = (path[path.len() - 1] - put).len() / size;
        assert!(off < 0.002, "{unit}: it stands {off:.4} m from the point");
        // The hand is gone, and the cup stays.
        assert!(skin_to(&scene, "ana", end, put) / size > 0.15);
        assert!((stands(&scene, "cup", end - 0.9).0 - put).len() / size < 0.002);
    }
}

#[test]
fn a_thing_is_taken_again_from_where_it_was_put() {
    let scene = run(&format!("{CUP}ana = person(moves=[(\"take\", \"cup\"), (\"put\", (0, -0.36, 0.95)), (\"take\", \"cup\"), (\"put\", (0.2, -0.32, 0.95)), (\"stop\", 0.5)])")).expect("a scene");
    let (end, _) = stands(&scene, "cup", 1000.0);
    assert!((end - Vec3::new(0.2, -0.32, 0.95)).len() < 0.004, "{end:?}");
}

#[test]
fn a_thing_that_nobody_puts_down_stays_in_the_hand() {
    let scene = run(&format!("{CUP}ana = person(moves=[(\"take\", \"cup\"), (\"turn\", 90), (\"wave\", 1)])")).expect("a scene");
    let (foot, _) = stands(&scene, "cup", 1000.0);
    // Before the right side of someone who looks along +x now
    assert!(foot.x > 0.25 && foot.y < 0.0 && foot.z > 0.9, "{foot:?}");
}

#[test]
fn the_file_and_the_player_have_the_same_places() {
    let scene = run(&format!("{CUP}ana = person(moves=[(\"take\", \"cup\"), (\"walk\", (0, -2, 0)), (\"put\", (0, -2.4, 0.8))])")).expect("a scene");
    let MotionNumbers { seconds, nodes, places: numbers, .. } = scene.motion_numbers().expect("numbers for a player");
    let moments = (seconds * 30.0 - 1e-6).ceil() as usize + 1;
    assert_eq!(nodes, ["cup"]);
    let last = &numbers[3 + 10 * (moments - 1)..];
    let shift = stands(&scene, "cup", seconds).0 - stands(&scene, "cup", 0.0).0;
    // The cup turns with the hand, and its shift counts from the origin of the scene.
    let (sin, cos) = (2.0 * f64::from(last[5]) * f64::from(last[6]), 1.0 - 2.0 * f64::from(last[5]).powi(2));
    let start = stands(&scene, "cup", 0.0).0;
    let there = Vec3::new(start.x * cos - start.y * sin + f64::from(last[0]), start.x * sin + start.y * cos + f64::from(last[1]), start.z + f64::from(last[2]));
    assert!((there - start - shift).len() < 1e-4, "{there:?}");

    let glb = scene.export_scene_glb_bytes(true).expect("a file");
    let json = u32::from_le_bytes(glb[12..16].try_into().expect("four bytes")) as usize;
    let root: serde_json::Value = serde_json::from_slice(&glb[20..20 + json]).expect("JSON");
    let nodes = root["nodes"].as_array().expect("nodes");
    let moves = root["animations"][0]["channels"].as_array().expect("channels").iter().any(|channel| {
        nodes[channel["target"]["node"].as_u64().expect("a node") as usize]["name"] == "cup" && channel["target"]["path"] == "translation"
    });
    assert!(moves, "the cup has its own movement in the file");
}

#[test]
fn a_thing_stays_in_the_hand_when_the_camera_cuts() {
    const TAKES: &str = "ana = person(moves=[(\"take\", \"cup\"), (\"walk\", (0, -2, 0)), (\"put\", (0, -2.4, 0.8))])\n";
    const CUTS: &str = "camera(eye=animate(keys=[(0, (3, 0, 1)), (0.71, (0, 3, 1)), (1.52, (3, 3, 1)), (2.03, (3, 0, 2))], ease=\"hold\"), target=(0, 0, 1))\n";
    let still = run(&format!("{CUP}{TAKES}")).expect("a scene");
    let filmed = run(&format!("{CUP}{TAKES}{CUTS}")).expect("a scene with cuts");
    // The camera can also come later, to a scene that is there already.
    let mut later = run(&format!("{CUP}{TAKES}")).expect("a scene");
    more(&mut later, CUTS).expect("the camera comes later");
    // And someone can come to a camera that is there already.
    let mut first = run(&format!("{CUP}{CUTS}")).expect("a camera");
    more(&mut first, TAKES).expect("someone comes later");
    // On both sides of the cuts, on the way and at the end
    let path = [0.7, 0.72, 1.3, 1.51, 1.53, 2.02, 2.04, 2.6, length(&still)].map(|now| (now, stands(&still, "cup", now).0));
    for (what, scene) in [("one script", &filmed), ("the camera later", &later), ("the person later", &first)] {
        assert_eq!(scene.timeline().expect("a motion").cuts, [0.71, 1.52, 2.03], "{what}");
        for (now, there) in &path {
            let off = (stands(scene, "cup", *now).0 - *there).len();
            assert!(off < 5e-4, "{what}: the cup is {off:.4} m from the hand at {now} s");
        }
    }
}

#[test]
fn the_answer_says_who_takes_what_with_which_hand() {
    let scene = run(&format!("{CUP}ana = person(moves=[(\"reach\", (0.2, -0.4, 1.1)), (\"take\", \"cup\"), (\"put\", (0, -0.4, 0.9))])")).expect("a scene");
    let text = scene.motion_text().expect("words about the motion");
    assert!(text.contains("ana reaches with the left hand, then takes cup with the right hand, then puts it down"), "{text}");
}

#[test]
fn what_is_too_far_stays_where_it_is() {
    let mut scene = Scene::new();
    let said = more(&mut scene, "cup = cyl(0.04, 0.1) | move(0, -2, 0.95)\nana = person(moves=[(\"take\", \"cup\"), (\"stop\", 1), (\"put\", (0, -0.4, 0.9))])").expect("a scene");
    let said = said.join("\n");
    let far: f64 = said.split(" m too far").next().and_then(|start| start.rsplit(' ').next()).and_then(|far| far.parse().ok()).unwrap_or_else(|| panic!("how far: {said}"));
    assert!((1.0..1.6).contains(&far) && said.contains("cup") && said.contains("stays where it is"), "{said}");
    assert_eq!(stands(&scene, "cup", 0.0).0, stands(&scene, "cup", 1000.0).0);
    assert!(!scene.motion_text().expect("words").contains("takes"));

    let mut scene = Scene::new();
    let said = more(&mut scene, &format!("{CUP}ana = person(moves=[(\"take\", \"cup\"), (\"put\", (0, -3, 0.9))])")).expect("a scene").join("\n");
    assert!(said.contains("\"put\"") && said.contains("keeps cup"), "{said}");
    assert!(stands(&scene, "cup", 1000.0).0.y > -0.7);
}

#[test]
fn a_wrong_take_says_what_can_be_taken() {
    let scene = format!("{CUP}ball = sphere(0.05) | move(0.2, -0.4, 1)\ntable = box(1, 0.6, 0.9) | move(0, -0.7, 0.45)\nbob = person(at=(2, 0, 0))\n");
    let why = |moves: &str| run(&format!("{scene}ana = person(moves=[{moves}])")).expect_err("an error");
    for (moves, words) in [
        ("(\"take\", \"glass\")", &["'glass'", "ball, cup"][..]),
        ("(\"take\", \"bob\")", &["bob is a person", "ball, cup"]),
        ("(\"take\", \"ana\")", &["ana", "themselves", "ball, cup"]),
        ("(\"take\", \"table\")", &["table is 1 m wide", "one hand", "ball, cup"]),
        ("(\"take\", (0, 1, 0))", &["name of a part", "(\"take\", \"cup\")"]),
        ("(\"take\", cup)", &["name of a part", "(\"take\", \"cup\")"]),
        ("(\"take\", 2)", &["name of a part"]),
        ("(\"take\", \"cup\"), (\"take\", \"ball\")", &["cup", "(\"put\", (x, y, z))"]),
        ("(\"put\", (0, -0.4, 0.9))", &["\"take\""]),
        ("(\"take\", \"cup\"), (\"put\", \"table\")", &["put"]),
        ("(\"take\", \"cup\"), (\"think\", 1)", &["chin"]),
    ] {
        let error = why(moves);
        assert!(words.iter().all(|word| error.contains(word)) && error.contains("line 5"), "{moves}: {error}");
        assert!(!error.contains("ball, cup, table"), "{moves}: {error}");
    }
    let alone = run("ana = person(moves=[(\"take\", \"cup\")])").expect_err("nothing to take");
    assert!(alone.contains("'cup'") && alone.contains("above"), "{alone}");
}

#[test]
fn a_thing_has_one_owner() {
    let ana = "ana = person(moves=[(\"take\", \"cup\")])";
    let two = run(&format!("cup = cyl(0.04, 0.1) | move(animate(-0.2, 0, seconds=2), -0.36, 0.95)\n{ana}")).expect_err("two owners");
    assert!(two.contains("animate") && two.contains("cup"), "{two}");
    let up = run(&format!("cup = cyl(0.04, 0.1) | move(-0.2, -0.36, 0.95) | rot(0, 0, animate(0, 90, seconds=2))\n{ana}")).expect_err("two owners");
    assert!(up.contains("animate") && up.contains("cup"), "{up}");
    let two = run(&format!("{CUP}{ana}\nbob = person(at=(-0.4, 0, 0), moves=[(\"take\", \"cup\")])")).expect_err("two people");
    assert!(two.contains("ana") && two.contains("bob") && two.contains("cup"), "{two}");
    // What stands still can be taken while something else moves.
    run(&format!("ball = sphere(0.1) | move(animate(3, 4, seconds=2), 0, 0)\n{CUP}{ana}")).expect("a scene");
}

#[test]
fn a_person_whose_line_changes_lets_the_thing_go() {
    let mut scene = run(&format!("{CUP}ana = person(moves=[(\"take\", \"cup\")])")).expect("a scene");
    let home = stands(&scene, "cup", 0.0).0;
    assert!((stands(&scene, "cup", 1000.0).0 - home).len() > 0.1);
    // Another script does not touch them, and they go on.
    more(&mut scene, "ball = sphere(0.1) | move(3, 0, 0)").expect("a ball");
    assert!((stands(&scene, "cup", 1000.0).0 - home).len() > 0.1);
    more(&mut scene, "ana = person(moves=[(\"wave\", 1)])").expect("another line");
    assert_eq!(stands(&scene, "cup", 1000.0).0, home);
    // A cup that goes elsewhere on its own is not in the hand that went for the old place.
    let mut scene = run(&format!("{CUP}ana = person(moves=[(\"take\", \"cup\")])")).expect("a scene");
    let said = more(&mut scene, "cup = cyl(0.04, 0.1) | move(1, 1, 0.95)").expect("another cup").join("\n");
    assert!(said.contains("cup") && said.contains("ana"), "{said}");
    assert_eq!(stands(&scene, "cup", 1000.0).0, stands(&scene, "cup", 0.0).0);
}
