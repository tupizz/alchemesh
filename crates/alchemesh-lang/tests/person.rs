//! `person(...)`: what a script says about a person, and the mesh that comes of it.
//!
//! The engine asks its host for the body. These tests are the host, with the pack of the repository.

use alchemesh_core::{PolyMesh, Scene};
use alchemesh_lang::live::{Session, DEFAULT_MEMORY};
use alchemesh_lang::{eval_script, Dialect};
use alchemesh_person::{Body, Pose};

const PACK: &[u8] = include_bytes!("../../../assets/person/person.bin");

/// What the engine asked for in an error, if it did.
fn asked(error: &str) -> Option<&str> {
    let (_, rest) = error.split_once("attach 'person:")?;
    rest.split_once('\'').map(|(asked, _)| asked)
}

/// Runs a script and answers what the engine asks, as every host does.
fn run(script: &str) -> Result<Scene, String> {
    let body = Body::read(PACK)?;
    let mut files: Vec<(String, Vec<u8>)> = Vec::new();
    loop {
        let mut scene = Scene::new();
        scene.strict_manifold = true;
        for (name, bytes) in &files {
            scene.insert_asset(name, bytes.clone());
        }
        let error = match eval_script(&mut scene, Dialect::Pipe, script) {
            Ok(_) => return Ok(scene),
            Err(error) => error,
        };
        let Some(asked) = asked(&error) else { return Err(error) };
        let name = format!("person:{asked}");
        if files.iter().any(|(known, _)| *known == name) {
            return Err(format!("'{name}' was asked for twice"));
        }
        let answer = body.answer(asked);
        files.push((name, answer));
    }
}

fn mesh(scene: &Scene, part: &str) -> PolyMesh {
    scene.merged_mesh(Some(part)).expect("the person")
}

#[test]
fn a_person_without_arguments_stands_on_the_floor() {
    let scene = run("ana = person()").expect("a person");

    let person = scene.get_invariants("ana").expect("a part");
    assert!((person.bbox_min[2]).abs() < 1e-6 && (person.bbox_max[2] - 1.7).abs() < 7e-3, "{:?} {:?}", person.bbox_min, person.bbox_max);
    assert!((person.bbox_max[0] + person.bbox_min[0]).abs() < 1e-3, "the middle is at x = 0");
}

#[test]
fn the_height_is_in_metres_in_every_unit() {
    let scene = run("units(\"mm\")\nana = person(height=1.6, at=(1000, 0, 0))").expect("a person");

    let person = scene.get_invariants("ana").expect("a part");
    assert!((person.bbox_max[2] - 1600.0).abs() < 7.0, "{:?}", person.bbox_max);
    assert!((0.5 * (person.bbox_max[0] + person.bbox_min[0]) - 1000.0).abs() < 1.0);
}

#[test]
fn a_person_turns_around_the_place_where_it_is() {
    let looks = |script: &str| {
        let person = run(script).expect("a person").get_invariants("ana").expect("a part").clone();
        [person.bbox_min[0], person.bbox_max[0], person.bbox_min[1], person.bbox_max[1]]
    };
    let front = looks("ana = person(pose=\"point\")");
    let left = looks("ana = person(pose=\"point\", turn=90, at=(3, 2, 0))");

    // Who points to -y points to +x after a quarter of a turn to the left.
    assert!((left[1] - (3.0 - front[2])).abs() < 1e-5 && (left[2] - (2.0 + front[0])).abs() < 1e-5, "{front:?} {left:?}");
}

#[test]
fn who_sits_is_lower_and_a_smile_moves_only_the_face() {
    let tall = |script: &str| run(script).expect("a person").get_invariants("ana").expect("a part").bbox_max[2];
    assert!((1.2..1.4).contains(&tall("ana = person(pose=\"sit\")")));

    let (plain, smiling) = (mesh(&run("ana = person()").expect("a person"), "ana"), mesh(&run("ana = person(smile=1)").expect("a person"), "ana"));
    let moved: Vec<f64> = plain.verts.iter().zip(&smiling.verts).filter(|(p, q)| (**p - **q).len() > 1e-3).map(|(p, _)| p.z).collect();
    assert!(moved.len() > 100 && moved.iter().all(|z| *z > 1.4), "{} vertices", moved.len());
}

#[test]
fn each_piece_of_clothing_has_its_own_colour() {
    let person = mesh(&run("ana = person(top=(1, 0, 0), trousers=(0, 0, 1))").expect("a person"), "ana");
    let colour = |name: &str| person.materials.iter().find(|material| material.name == name).expect("a material").color;

    assert_eq!(colour("top"), [1.0, 0.0, 0.0, 1.0]);
    assert_eq!(colour("trousers"), [0.0, 0.0, 1.0, 1.0]);
    let on_the_chest = |face: &usize| {
        let middle = person.face_centroid(*face);
        (1.2..1.3).contains(&middle.z) && middle.x.abs() < 0.1
    };
    let chest = (0..person.faces.len()).find(on_the_chest).expect("a chest");
    assert_eq!(person.materials[usize::from(person.faces[chest].mat_id)].name, "top");
}

#[test]
fn a_wrong_word_says_the_right_ones_and_the_line() {
    let why = |script: &str| run(script).expect_err("an error");

    let pose = why("floor = box(4, 4, 0.1, z0=-0.1)\nana = person(pose=\"sitting\")");
    assert!(pose.contains("line 2") && Pose::names().all(|name| pose.contains(name)), "{pose}");

    let tall = why("ana = person(height=170)");
    assert!(tall.contains("1.45") && tall.contains("2.05"), "{tall}");

    let word = why("ana = person(smille=1)");
    assert!(word.contains("smile"), "{word}");
}

#[test]
fn every_expression_of_the_body_is_an_argument() {
    let body = Body::read(PACK).expect("the pack");
    let every: Vec<_> = body.expressions().map(|name| format!("{name}=0.1")).collect();

    run(&format!("ana = person({})", every.join(", "))).expect("a person with every expression");
}

#[test]
fn every_proportion_of_the_body_is_an_argument_and_so_is_every_face() {
    let body = Body::read(PACK).expect("the pack");
    let plain = mesh(&run("ana = person()").expect("a person"), "ana").verts;
    for word in body.proportions().map(|name| format!("{name}=-0.5")).chain([format!("face={}", body.faces())]) {
        let changed = mesh(&run(&format!("ana = person({word})")).expect("a person"), "ana").verts;
        assert!(plain.iter().zip(&changed).any(|(p, q)| (*p - *q).len() > 2e-3), "{word} changes nothing");
    }
    for (word, right) in [("waist=1.5", "-1"), ("face=33", "32"), ("face=1.5", "whole")] {
        let why = run(&format!("ana = person({word})")).expect_err("an error");
        assert!(why.contains(right), "{word}: {why}");
    }
}

#[test]
fn hair_brings_brows_and_the_haircut_says_which_hair() {
    let faces = |script: &str, name: &str| {
        let person = mesh(&run(script).expect("a person"), "ana");
        let at = person.materials.iter().position(|material| material.name == name);
        at.map(|at| (person.materials[at].color, person.faces.iter().filter(|face| usize::from(face.mat_id) == at).count()))
    };
    let brown = "hair=(0.4, 0.2, 0.1)";
    assert_eq!(faces("ana = person()", "brows"), None);
    assert_eq!(faces(&format!("ana = person({brown})"), "hair"), faces(&format!("ana = person({brown}, haircut=\"short\")"), "hair"));
    let (color, brows) = faces(&format!("ana = person({brown}, haircut=\"none\")"), "brows").expect("brows");
    assert!(brows > 40 && color[0] < 0.4 && color[0] > color[1], "{color:?}");
    // Skin shows between the hairs of a brow.
    let on = |skin: &str| faces(&format!("ana = person({brown}, skin=({skin}))"), "brows").expect("brows").0;
    assert!(on("0.9, 0.7, 0.6")[0] > on("0.3, 0.2, 0.15")[0] + 0.05 && on("0.9, 0.7, 0.6")[0] < 0.45, "{:?}", on("0.9, 0.7, 0.6"));
    assert_eq!(faces(&format!("ana = person({brown}, haircut=\"none\")"), "hair").map(|(_, count)| count), Some(0));
    for name in Body::read(PACK).expect("the pack").haircuts() {
        run(&format!("ana = person({brown}, haircut=\"{name}\")")).expect("a haircut");
    }

    let wig = run(&format!("ana = person({brown}, haircut=\"wig\")")).expect_err("an error");
    assert!(wig.contains("There are none, close, short, full, bob"), "{wig}");
    let bare = run("ana = person(haircut=\"bob\")").expect_err("an error");
    let line = bare.split_once("such as ").expect("a line that works").1.split_inclusive(')').take(2).collect::<String>();
    run(&format!("ana = {line}")).expect("the line of the error");
}

#[test]
fn eyes_have_a_colour_and_the_one_of_before_without_it() {
    let colour = |script: &str| mesh(&run(script).expect("a person"), "ana").materials.iter().find(|material| material.name == "irises").expect("a material").color;
    assert_eq!(colour("ana = person()"), [0.35, 0.4, 0.42, 1.0]);
    assert_eq!(colour("ana = person(eyes=(0.3, 0.2, 0.1))"), [0.3, 0.2, 0.1, 1.0]);
}

#[test]
fn a_person_is_a_part_like_the_others() {
    let scene = run("ana = person() | move(1, 0, 0)\nrow = inst(ana, at=[(0, 1, 0), (0, 2, 0)])").expect("a person that moves");
    let person = scene.get_invariants("ana").expect("a part");
    assert!((0.5 * (person.bbox_max[0] + person.bbox_min[0]) - 1.0).abs() < 1e-3);
}

#[test]
fn a_body_that_folds_over_itself_is_no_mistake_of_the_script() {
    let scene = run("ana = person(pose=\"sit\")").expect("a person");
    let report = scene.lint(Default::default());
    assert!(report.findings.iter().all(|finding| finding.code != "SELF_INTERSECTION"), "{:?}", report.findings);
}

#[test]
fn a_session_asks_once_for_each_person() {
    let body = Body::read(PACK).expect("the pack");
    let mut session = Session::new(Scene::new(), DEFAULT_MEMORY);
    let script = |x: f64| format!("ana = person(pose=\"wave\")\nleo = person(height=1.8, at=({x}, 0, 0))");
    let mut questions = 0;
    for x in [1.0, 2.0, 3.0] {
        while let Err(error) = session.run(&script(x)) {
            let error = error.to_string();
            let asked = asked(&error).unwrap_or_else(|| panic!("{error}"));
            session.insert_asset(format!("person:{asked}"), body.answer(asked));
            questions += 1;
        }
    }
    assert_eq!(questions, 2);
}

#[test]
fn the_reference_has_every_pose_and_every_expression() {
    let body = Body::read(PACK).expect("the pack");
    let text = alchemesh_lang::spec_topic("person").expect("the topic");
    let poses: Vec<&str> = Pose::names().collect();
    for name in body.expressions().chain(body.proportions()).chain(body.haircuts()).chain(poses) {
        assert!(text.contains(name), "'{name}' is not in the reference");
    }
}

#[test]
fn a_shape_added_to_a_person_or_cut_from_one_passes_the_strict_checks() {
    // The skin of a person touches itself, and that is no fault of the hat or of the hole.
    let volume = |script: &str| {
        let scene = run(script).unwrap_or_else(|error| panic!("{script}: {error}"));
        let part = scene.get_invariants("ana").expect("ana");
        assert!(part.watertight, "{script} leaves an open shape");
        part.volume
    };
    for pose in ["stand", "sit", "crouch", "think"] {
        let whole = volume(&format!("ana = person(pose=\"{pose}\")"));
        let hat = volume(&format!("ana = person(pose=\"{pose}\") | add(cyl(0.3, 0.4) | move(0, 0, 3)) | add(box(0.1, 1, 0.1) | move(0, 0, 0.8))"));
        assert!(hat > whole + 0.1, "{pose}: {hat} and {whole}");
        let cut = volume(&format!("ana = person(pose=\"{pose}\") | cut(box(0.1, 3, 0.1) | move(0, 0, 0.6))"));
        assert!(cut < whole - 1e-4 && cut > 0.8 * whole, "{pose}: {cut} of {whole}");
        let mould = volume(&format!("ana = box(4, 4, 4) | cut(person(pose=\"{pose}\"))"));
        assert!((mould - (64.0 - whole)).abs() < 0.02 * whole, "{pose}: {mould} is not 64 less {whole}");
    }
}
