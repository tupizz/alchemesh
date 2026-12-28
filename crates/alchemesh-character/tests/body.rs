//! A foot that steps over an edge, and a body that goes along with what it will stand on.

mod common;

use alchemesh_character::{Carry, Edit, Model, Motion, Problem, Take};
use common::{arm, holding};

fn wrist(file: &[u8], node: &str, time: f64) -> [f64; 3] {
    let model = Model::open(file).expect("the saved file");
    model.place(node, &model.pose("open", time).expect("the clip")).expect("a node").at
}

/// The wrist steps from the floor, at (4, 0, 0), to the top of the knob in one second.
fn stepping() -> Motion {
    let mut motion = holding();
    let contact = &mut motion.clips[0].contacts[0];
    contact.keys.drain(2..);
    contact.keys[0].hold = contact.keys[1].hold.clone();
    contact.keys[0].hold.iter_mut().for_each(|hold| (hold.on, hold.at) = (None, [4.0, 0.0, 0.0]));
    contact.keys[0].lift = Some(0.3);
    motion
}

#[test]
fn a_step_goes_over_the_higher_of_its_two_ends() {
    let mut take = Take::open(arm(|_| ()), stepping()).expect("an arm");
    // The knob is 1 high, and the lift is over it: halfway the wrist is at 1.3.
    assert!((wrist(&take.save_glb(), "wrist", 0.5)[1] - 1.3).abs() < 1e-6);

    take.edit(Edit::Move { node: "knob".into(), by: [0.0, 0.8, 0.0] }).expect("an edit");

    assert!((wrist(&take.save_glb(), "wrist", 0.5)[1] - 2.1).abs() < 1e-6);
}

#[test]
fn a_step_goes_up_before_it_goes_over() {
    let mut motion = stepping();
    motion.clips[0].contacts[0].keys[0].hold.iter_mut().for_each(|hold| hold.at = [3.0, 0.0, 3.0]);
    let file = Take::open(arm(|_| ()), motion).expect("an arm").save_glb();
    let [start, end] = [0.0, 1.0].map(|time| wrist(&file, "wrist", time));

    // Where a fifth of the way is done, an edge there is already below it.
    let way = |time: f64| { let now = wrist(&file, "wrist", time); (now[0] - start[0]).hypot(now[2] - start[2]) / (end[0] - start[0]).hypot(end[2] - start[2]) };
    let time = (0..100).map(|step| f64::from(step) / 100.0).find(|time| way(*time) > 0.2).expect("it goes there");
    assert!(wrist(&file, "wrist", time)[1] > 1.0, "{:?} at {time}", wrist(&file, "wrist", time));
}

/// The shoulder goes along with the knob: not at all at second 0, and by half from second 1 until the hand is well off the knob.
fn carried() -> Motion {
    let mut motion = holding();
    motion.clips[0].carries.push(Carry { node: "shoulder".into(), with: "knob".into(), keys: vec![[0.0, 0.0], [1.0, 0.5], [2.6, 0.5], [3.0, 0.0]] });
    motion
}

#[test]
fn a_body_goes_along_with_what_somebody_moved_and_the_hand_still_holds() {
    let mut take = Take::open(arm(|_| ()), carried()).expect("an arm");
    let before = take.save_glb();
    assert_eq!(wrist(&before, "shoulder", 1.0), [0.0; 3]);

    take.edit(Edit::Move { node: "knob".into(), by: [0.0, 5.0, 0.0] }).expect("too high for the arm alone");

    let file = take.save_glb();
    let height = |time| wrist(&file, "shoulder", time)[1];
    assert!((height(0.0)).abs() < 1e-9 && (height(1.0) - 2.5).abs() < 1e-6 && (height(1.7) - 2.5).abs() < 1e-6 && height(3.0).abs() < 1e-6);
    for time in [1.0, 1.23, 1.61, 2.0] {
        let [hand, knob] = ["wrist", "knob"].map(|node| wrist(&file, node, time));
        assert!(hand.iter().zip(knob).all(|(a, b)| (a - b).abs() < 0.001), "{hand:?} and {knob:?} at {time}");
    }
    let mut alone = Take::open(arm(|_| ()), holding()).expect("an arm");
    assert!(matches!(alone.edit(Edit::Move { node: "knob".into(), by: [0.0, 5.0, 0.0] }), Err(Problem::OutOfReach(_))));
}

#[test]
fn a_drag_carries_the_body_as_the_edit_will() {
    let mut take = Take::open(arm(|_| ()), carried()).expect("an arm");

    let dragged = take.at("open", 1.5, &[("knob", [0.0, 5.0, 0.0])]).expect("a pose");

    let shown = ["shoulder", "wrist"].map(|node| take.model().place(node, &dragged).expect("a node").at);
    take.edit(Edit::Move { node: "knob".into(), by: [0.0, 5.0, 0.0] }).expect("an edit");
    let file = take.save_glb();
    for (shown, node) in shown.iter().zip(["shoulder", "wrist"]) {
        assert!(shown.iter().zip(wrist(&file, node, 1.5)).all(|(a, b)| (a - b).abs() < 1e-3), "{node}");
    }
}

#[test]
fn a_body_cannot_go_along_with_its_own_part() {
    let mut motion = carried();
    motion.clips[0].carries[0].with = "watch".into();

    let Err(Problem::Other(reason)) = Take::open(arm(|_| ()), motion) else { panic!("a refusal") };

    assert!(reason.contains("watch") && reason.contains("shoulder"), "{reason}");
}
