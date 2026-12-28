//! What a project holds on to when the file of its character changes.

mod common;

use alchemesh_character::{Edit, Model, Problem, Take};
use common::{arm, holding};
use serde_json::{json, Value};

/// The same scene with its nodes in the opposite order. The list of bones of the skin stays, so the
/// numbers in `JOINTS_0` mean the same bones as before.
fn turned_around(gltf: &mut Value) {
    let count = gltf["nodes"].as_array().map_or(0, Vec::len) as u64;
    let flip = |index: &mut Value| *index = json!(count - 1 - index.as_u64().unwrap_or(0));
    let each = |list: &mut Value| list.as_array_mut().into_iter().flatten().for_each(flip);
    gltf["nodes"].as_array_mut().into_iter().for_each(|nodes| nodes.reverse());
    gltf["nodes"].as_array_mut().into_iter().flatten().for_each(|node| if node.get("children").is_some() { each(&mut node["children"]) });
    each(&mut gltf["scenes"][0]["nodes"]);
    each(&mut gltf["skins"][0]["joints"]);
    for animation in gltf["animations"].as_array_mut().into_iter().flatten() {
        animation["channels"].as_array_mut().into_iter().flatten().for_each(|channel| flip(&mut channel["target"]["node"]));
    }
}

fn raised() -> Take {
    let mut take = Take::open(arm(|_| ()), holding()).expect("an arm");
    take.edit(Edit::Move { node: "knob".into(), by: [0.0, 0.8, 0.0] }).expect("an edit");
    take
}

fn wrist_and_knob(take: &Take) -> [[f64; 3]; 2] {
    let model = Model::open(&take.save_glb()).expect("the saved file");
    let pose = model.pose("open", 1.5).expect("the clip");
    ["wrist", "knob"].map(|name| model.place(name, &pose).expect("a node").at)
}

fn reason(result: Result<(), Problem>) -> String {
    match result {
        Err(Problem::Other(reason)) => reason,
        other => panic!("a refusal, and not {other:?}"),
    }
}

#[test]
fn a_node_and_its_bone_have_two_different_numbers() {
    let take = Take::open(arm(turned_around), holding()).expect("an arm");

    let wrist = &take.nodes()["wrist"];

    // Seven nodes, the wrist third from the start: turned around it is 4. In the skin it is still 2.
    assert_eq!(wrist.node, 4);
    assert_eq!(wrist.bone.map(|bone| (bone.skin, bone.at)), Some((0, 2)));
    assert_eq!(take.nodes()["knob"].bone, None);
}

#[test]
fn the_same_scene_in_another_order_keeps_the_edits_on_the_same_things() {
    let mut take = raised();
    let before = wrist_and_knob(&take);
    let mark = take.sha256().to_string();

    take.replace(arm(turned_around)).expect("the same character");

    assert_eq!(wrist_and_knob(&take), before);
    assert_ne!(take.sha256(), mark);
    assert_eq!(take.edits().len(), 1);
}

#[test]
fn a_file_where_a_name_is_gone_or_means_two_things_is_refused_and_the_last_scene_stays() {
    let mut take = raised();
    let good = take.save_glb();

    // As a viewer that takes characters out of the names would save it.
    let renamed = reason(take.replace(arm(|j| j["nodes"][2]["name"] = json!("wri_st"))));
    let twice = reason(take.replace(arm(|j| {
        let knob = j["nodes"][5].clone();
        j["nodes"].as_array_mut().into_iter().for_each(|nodes| nodes.push(knob.clone()));
        j["nodes"][4]["children"] = json!([5, 7]);
    })));
    let elsewhere = reason(take.replace(arm(|j| {
        j["nodes"][4]["children"] = json!([]);
        j["scenes"][0]["nodes"] = json!([0, 4, 5, 6]);
    })));
    let boneless = reason(take.replace(arm(|j| {
        j["skins"][0]["joints"] = json!([0, 1, 3]);
    })));

    assert!(renamed.contains("wrist"), "{renamed}");
    assert!(twice.contains("two") && twice.contains("knob"), "{twice}");
    assert!(elsewhere.contains("door/knob"), "{elsewhere}");
    assert!(boneless.contains("wrist"), "{boneless}");
    assert_eq!(take.save_glb(), good);
    assert!(take.undo());
}

#[test]
fn in_the_same_file_the_number_of_a_node_wins_over_its_name() {
    // Two nodes with one name is a good file, and a name alone cannot choose between them.
    let file = || arm(|j| j["nodes"][6]["name"] = json!("wrist"));
    assert!(matches!(Take::open(file(), holding()), Err(Problem::Other(reason)) if reason.contains("two") && reason.contains("wrist")));
    let mut project: Value = serde_json::from_str(&raised().save()).expect("a project");
    let of_this_file = Take::open(file(), Default::default()).expect("a file without contacts").sha256().to_string();

    project["file"]["sha256"] = json!(of_this_file);
    let take = Take::reopen(file(), &project.to_string()).expect("a project with numbers");

    assert_eq!(take.nodes()["wrist"].node, 2);
}

#[test]
fn a_project_with_a_number_that_is_not_in_its_file_is_refused() {
    let mut project: Value = serde_json::from_str(&raised().save()).expect("a project");
    project["file"]["nodes"]["wrist"]["node"] = json!(70);

    assert!(reason(Take::reopen(arm(|_| ()), &project.to_string()).map(|_| ())).contains("wrist"));
}
