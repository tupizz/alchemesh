//! An arm that hangs from a shoulder: two bones of 3 and 4, and a hand that goes to a target.
//!
//! The expected places come from the triangle 3-4-5. The hand is 5 away from the shoulder, so the elbow
//! is 1.8 along the way to it and 2.4 to the side.

use alchemesh_rig::{Aim, Code, Joint, Limb, Live, Node, Rig, Tip};

const REST: [f64; 16] = [1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1.];
const UPPER: usize = 0;
const FORE: usize = 1;

/// It hangs straight down from this height, and the elbow goes back, to -X.
fn arm(height: f64, target: [f64; 3]) -> Rig {
    let joint = |name: &str, z| Joint { name: name.into(), at: [0., 0., z], limit: 180. };
    Rig {
        joints: vec![joint("upper", height), joint("fore", height - 3.)],
        limbs: vec![Limb { joint: "fore".into(), from: "upper".into(), target, tip: Tip::At([0., 0., height - 7.]), bend: Some([-1., 0., 0.]), turn: None, locked: false }],
        nodes: ["upper_arm", "forearm"].iter().enumerate().map(|(joint, name)| Node { name: name.to_string(), joint, rest: REST }).collect(),
        ..Rig::default()
    }
}

/// Where a bone takes a point of its mesh.
fn placed(live: &Live, bone: usize, point: [f64; 3]) -> [f64; 3] {
    let m = &live.matrices()[bone];
    [0, 1, 2].map(|k| f64::from(m[k]) * point[0] + f64::from(m[k + 4]) * point[1] + f64::from(m[k + 8]) * point[2] + f64::from(m[k + 12]))
}

fn assert_near(found: [f64; 3], expected: [f64; 3]) {
    let far = found.iter().zip(expected).map(|(a, b)| (a - b).abs()).fold(0., f64::max);
    assert!(far < 1e-5, "{found:?} is not {expected:?}");
}

/// The shoulder, the end of the upper arm, the start of the forearm and the hand.
fn chain(live: &Live, height: f64) -> [[f64; 3]; 4] {
    [(UPPER, height), (UPPER, height - 3.), (FORE, height - 3.), (FORE, height - 7.)].map(|(bone, z)| placed(live, bone, [0., 0., z]))
}

fn assert_chain(live: &Live, height: f64, elbow: [f64; 3], hand: [f64; 3]) {
    for (found, expected) in chain(live, height).into_iter().zip([[0., 0., height], elbow, elbow, hand]) {
        assert_near(found, expected);
    }
}

#[test]
fn the_hand_is_on_the_target_and_the_elbow_goes_down_when_the_arm_reaches_forward() {
    let live = Live::new(arm(10., [5., 0., 10.])).expect("an arm");

    assert_chain(&live, 10., [1.8, 0., 7.6], [5., 0., 10.]);
    assert!(live.rig().diagnostics.is_empty());
}

#[test]
fn another_shoulder_leaves_the_hand_on_the_same_target() {
    for (height, elbow) in [(10., [-0.84, 0., 7.12]), (2., [3., 0., 2.])] {
        let live = Live::new(arm(height, [3., 0., 6.])).expect("an arm");

        assert_chain(&live, height, elbow, [3., 0., 6.]);
    }
}

#[test]
fn a_bone_turns_and_does_not_roll_or_grow() {
    let live = Live::new(arm(10., [5., 0., 10.])).expect("an arm");

    // The arm turns in the plane of X and Z, so what points to Y at rest still does.
    for (bone, z) in [(UPPER, 10.), (FORE, 7.)] {
        let [on, beside] = [[0., 0., z], [0., 1., z]].map(|point| placed(&live, bone, point));
        assert_near([0, 1, 2].map(|k| beside[k] - on[k]), [0., 1., 0.]);
    }
}

#[test]
fn an_arm_that_is_bent_at_rest_needs_no_side_and_stays_as_it_is_on_its_own_hand() {
    let mut rig = arm(10., [5., 0., 10.]);
    rig.joints[FORE].at = [1.8, 0., 7.6];
    rig.limbs[0].tip = Tip::At([5., 0., 10.]);
    rig.limbs[0].bend = None;

    let live = Live::new(rig).expect("an arm");

    for bone in [UPPER, FORE] {
        for point in [[0.; 3], [1., 2., 3.]] {
            assert_near(placed(&live, bone, point), point);
        }
    }
}

#[test]
fn in_every_direction_the_bones_meet_keep_their_length_and_hold_the_target() {
    let distance = |a: [f64; 3], b: [f64; 3]| a.iter().zip(b).map(|(a, b)| (a - b).powi(2)).sum::<f64>().sqrt();
    let mut seed = 931_u32;
    let mut random = || {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        f64::from(seed >> 8) / f64::from(1 << 24) * 2. - 1.
    };
    for case in 0..256 {
        // From 1 to 7 away from the shoulder, which is what bones of 3 and 4 reach.
        let way = [random(), random(), random()];
        let away = 4. + 3. * random();
        let size = distance(way, [0.; 3]);
        let target = [way[0] / size * away, way[1] / size * away, 10. + way[2] / size * away];

        let live = Live::new(arm(10., target)).expect("an arm");

        let [shoulder, elbow, start, hand] = chain(&live, 10.);
        for (what, found, expected) in [
            ("shoulder", distance(shoulder, [0., 0., 10.]), 0.),
            ("upper arm", distance(shoulder, elbow), 3.),
            ("elbow", distance(elbow, start), 0.),
            ("forearm", distance(start, hand), 4.),
            ("hand", distance(hand, target), 0.),
        ] {
            assert!((found - expected).abs() < 1e-5, "case {case}, {target:?}: {what} is {found} and not {expected}");
        }
    }
}

#[test]
fn a_target_out_of_reach_gets_the_nearest_pose_and_the_distance_that_is_missing() {
    // Too far, too close and on the shoulder itself. A hand is never nearer than 4 - 3 to it.
    for (target, away, missing) in [([10., 0., 10.], 7., 3.), ([0.5, 0., 10.], 1., 0.5), ([0., 0., 10.], 1., 1.)] {
        let live = Live::new(arm(10., target)).expect("an arm");

        let [shoulder, elbow, start, hand] = chain(&live, 10.);
        let distance = |a: [f64; 3], b: [f64; 3]| a.iter().zip(b).map(|(a, b)| (a - b).powi(2)).sum::<f64>().sqrt();
        for (found, expected) in [(distance(shoulder, elbow), 3.), (distance(elbow, start), 0.), (distance(elbow, hand), 4.), (distance(shoulder, hand), away), (distance(hand, target), missing)] {
            assert!((found - expected).abs() < 1e-5, "{target:?}: {found} is not {expected}");
        }
        let [found] = &live.rig().diagnostics[..] else { panic!("one diagnostic") };
        assert_eq!((found.code, &*found.joint), (Code::OutOfReach, "fore"));
        assert!((found.missing.expect("a distance") - missing).abs() < 1e-9);
    }
}

#[test]
fn a_target_at_the_full_length_of_the_arm_is_in_reach() {
    for direction in [[1., 0., 0.], [0.6, 0., -0.8], [1. / 3., 2. / 3., 2. / 3.]] {
        for length in [7., 1.] {
            let target = [direction[0] * length, direction[1] * length, 10. + direction[2] * length];

            let live = Live::new(arm(10., target)).expect("an arm");

            assert_eq!(live.rig().diagnostics, [], "{target:?}");
            assert_near(placed(&live, FORE, [0., 0., 3.]), target);
        }
    }
}

#[test]
fn a_refused_drag_leaves_every_number_of_the_last_good_pose() {
    let mut live = Live::new(arm(10., [5., 0., 10.])).expect("an arm");
    live.pose(&[Some([0., 5., 10.])]).expect("in reach");
    assert_near(placed(&live, FORE, [0., 0., 3.]), [0., 5., 10.]);
    let good = live.matrices().to_vec();

    for (target, code) in [([10., 0., 10.], Code::OutOfReach), ([f64::MAX, f64::MAX, 10.], Code::NoPose)] {
        assert_eq!(live.pose(&[Some(target)]).expect_err("too far")[0].code, code);
        assert_eq!(live.matrices(), good);
    }
    live.pose(&[]).expect("the target of the script");
    assert_chain(&live, 10., [1.8, 0., 7.6], [5., 0., 10.]);
}

#[test]
fn a_locked_hand_does_not_move_by_a_drag() {
    let mut rig = arm(10., [5., 0., 10.]);
    rig.limbs[0].locked = true;
    let mut live = Live::new(rig).expect("an arm");

    assert_eq!(live.pose(&[Some([0., 5., 10.])]).expect_err("it is locked")[0].code, Code::Locked);

    assert_chain(&live, 10., [1.8, 0., 7.6], [5., 0., 10.]);
}

#[test]
fn a_head_that_looks_and_an_arm_that_reaches_get_their_own_targets() {
    let mut rig = arm(10., [5., 0., 10.]);
    rig.joints.insert(0, Joint { name: "head".into(), at: [0., 0., 12.], limit: 180. });
    rig.nodes.iter_mut().for_each(|node| node.joint += 1);
    rig.nodes.push(Node { name: "face".into(), joint: 0, rest: REST });
    rig.aims.push(Aim { joint: "head".into(), target: [5., 0., 12.], along: [0., 0., 1.], locked: false });
    let mut live = Live::new(rig).expect("a person");

    live.pose(&[None, Some([0., 5., 10.])]).expect("in reach");

    assert_near(placed(&live, 2, [0., 0., 13.]), [1., 0., 12.]);
    assert_near(placed(&live, FORE, [0., 0., 3.]), [0., 5., 10.]);
}

#[test]
fn a_pose_does_not_depend_on_the_ones_before_it() {
    let mut dragged = Live::new(arm(10., [5., 0., 10.])).expect("an arm");
    for step in 0..500 {
        dragged.pose(&[Some([4., f64::from(step) / 125. - 2., 9.])]).expect("in reach");
    }

    dragged.pose(&[Some([1., -2., 6.])]).expect("in reach");

    assert_eq!(dragged.matrices(), Live::new(arm(10., [1., -2., 6.])).expect("an arm").matrices());
}

#[test]
fn a_limb_that_cannot_be_right_is_refused_with_a_reason() {
    type InvalidCase = (&'static str, fn(&mut Rig));
    let broken: [InvalidCase; 13] = [
        ("no joint 'elbow'", |rig| rig.limbs[0].joint = "elbow".into()),
        ("no joint 'chest'", |rig| rig.limbs[0].from = "chest".into()),
        ("two joints", |rig| rig.limbs[0].from = "fore".into()),
        ("limit", |rig| rig.joints[FORE].limit = 90.),
        ("finite", |rig| rig.limbs[0].target = [f64::NAN, 0., 0.]),
        ("finite", |rig| rig.limbs[0].tip = Tip::At([0., f64::INFINITY, 0.])),
        ("finite", |rig| rig.limbs[0].bend = Some([f64::NAN, 0., 0.])),
        ("bend", |rig| rig.limbs[0].bend = Some([0.; 3])),
        ("bend", |rig| rig.limbs[0].bend = Some([0., 0., -1.])),
        ("bend=(x, y, z)", |rig| rig.limbs[0].bend = None),
        ("length", |rig| rig.joints[FORE].at = rig.joints[UPPER].at),
        ("length", |rig| rig.limbs[0].tip = Tip::At(rig.joints[FORE].at)),
        ("two", |rig| rig.limbs.extend(rig.limbs.clone())),
    ];
    for (expected, change) in broken {
        let mut rig = arm(10., [5., 0., 10.]);
        change(&mut rig);
        let error = Live::new(rig).err().unwrap_or_default();
        assert!(error.contains(expected), "{expected}: {error:?}");
    }
}

#[test]
fn a_joint_takes_an_aim_or_a_limb_and_not_both() {
    for joint in ["upper", "fore"] {
        let mut rig = arm(10., [5., 0., 10.]);
        rig.aims.push(Aim { joint: joint.into(), target: [5., 0., 0.], along: [0., 0., -1.], locked: false });

        let error = Live::new(rig).expect_err("two orders");

        assert!(error.contains(joint) && error.contains("two"), "{error}");
    }
}
