//! A lamp on a stem: the shade and the bulb turn together around the end of the stem.
//!
//! The expected places come from right triangles. From 300 above the table, a book 300 away is at 45
//! degrees. From 400 above, the triangle is 300-400-500.

use alchemesh_rig::{Aim, Code, Joint, Live, Node, Rig};

const REST: [f64; 16] = [1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1.];

fn lamp(height: f64, target: [f64; 3]) -> Rig {
    Rig {
        joints: vec![Joint { name: "head".into(), at: [0., 0., height], limit: 60. }],
        aims: vec![Aim { joint: "head".into(), target, along: [0., 0., -1.], locked: false }],
        nodes: ["shade", "bulb"].map(|name| Node { name: name.into(), joint: 0, rest: REST }).into(),
        diagnostics: Vec::new(),
    }
}

/// Where a node takes a point of its mesh.
fn placed(live: &Live, node: usize, point: [f64; 3]) -> [f64; 3] {
    let m = &live.matrices()[node];
    [0, 1, 2].map(|k| f64::from(m[k]) * point[0] + f64::from(m[k + 4]) * point[1] + f64::from(m[k + 8]) * point[2] + f64::from(m[k + 12]))
}

fn assert_near(found: [f64; 3], expected: [f64; 3]) {
    let far = found.iter().zip(expected).map(|(a, b)| (a - b).abs()).fold(0., f64::max);
    assert!(far < 0.01, "{found:?} is not {expected:?}");
}

#[test]
fn the_bulb_goes_with_the_shade_when_the_lamp_looks_at_the_book() {
    let live = Live::new(lamp(300., [300., 0., 0.])).expect("a lamp");

    let bulb = [0., 0., 280.];
    assert_near(placed(&live, 1, bulb), [14.142136, 0., 285.857864]);
    assert_near(placed(&live, 0, [0., 0., 300.]), [0., 0., 300.]);
    assert!(live.rig().diagnostics.is_empty());
}

#[test]
fn a_higher_stem_keeps_the_lamp_on_the_same_book() {
    let live = Live::new(lamp(400., [300., 0., 0.])).expect("a lamp");

    assert_near(placed(&live, 1, [0., 0., 380.]), [12., 0., 384.]);
}

#[test]
fn a_target_past_the_limit_gets_the_nearest_allowed_pose_and_the_two_angles() {
    let live = Live::new(lamp(300., [600., 0., 300.])).expect("a lamp");

    // 60 degrees from straight down, on the side of the target.
    assert_near(placed(&live, 1, [0., 0., 280.]), [20. * 0.75_f64.sqrt(), 0., 290.]);
    let [found] = &live.rig().diagnostics[..] else { panic!("one diagnostic") };
    assert_eq!((found.code, &*found.joint, found.limit), (Code::JointLimit, "head", Some(60.)));
    assert!((found.needed.expect("an angle") - 90.).abs() < 1e-9);
}

#[test]
fn a_target_on_the_pivot_has_no_direction() {
    let live = Live::new(lamp(300., [0., 0., 300.])).expect("a lamp");

    assert_near(placed(&live, 1, [0., 0., 280.]), [0., 0., 280.]);
    assert_eq!(live.rig().diagnostics[0].code, Code::TargetTooClose);
}

#[test]
fn a_free_joint_can_look_straight_back() {
    let mut rig = lamp(300., [0., 0., 900.]);
    rig.joints[0].limit = 180.;
    let live = Live::new(rig).expect("a lamp");

    assert_near(placed(&live, 1, [0., 0., 280.]), [0., 0., 320.]);
    assert!(live.rig().diagnostics.is_empty());
}

#[test]
fn a_refused_drag_leaves_every_number_of_the_last_good_pose() {
    let mut live = Live::new(lamp(300., [300., 0., 0.])).expect("a lamp");
    let good = live.matrices().to_vec();

    let refused = live.pose(&[Some([600., 0., 300.])]);

    assert_eq!(refused.expect_err("90 degrees")[0].code, Code::JointLimit);
    assert_eq!(live.matrices(), good);
    live.pose(&[Some([0., 300., 0.])]).expect("45 degrees to the other side");
    assert_near(placed(&live, 1, [0., 0., 280.]), [0., 14.142136, 285.857864]);
}

#[test]
fn a_locked_target_does_not_move_by_hand() {
    let mut rig = lamp(300., [300., 0., 0.]);
    rig.aims[0].locked = true;
    let mut live = Live::new(rig).expect("a lamp");
    let good = live.matrices().to_vec();

    let refused = live.pose(&[Some([0., 300., 0.])]);

    assert_eq!(refused.expect_err("it is locked")[0].code, Code::Locked);
    assert_eq!(live.matrices(), good);
}

#[test]
fn a_pose_does_not_depend_on_the_ones_before_it() {
    let mut dragged = Live::new(lamp(300., [300., 0., 0.])).expect("a lamp");
    for step in 0..500 {
        let along = f64::from(step) - 250.;
        dragged.pose(&[Some([along, 200., 0.])]).expect("inside the limit");
    }

    dragged.pose(&[Some([120., -40., 10.])]).expect("inside the limit");

    let direct = Live::new(lamp(300., [120., -40., 10.])).expect("a lamp");
    assert_eq!(dragged.matrices(), direct.matrices());
}

#[test]
fn a_part_that_already_has_a_place_and_a_size_keeps_them() {
    let mut rig = lamp(300., [300., 0., 0.]);
    // Twice as large, around the pivot.
    rig.nodes[1].rest = [2., 0., 0., 0., 0., 2., 0., 0., 0., 0., 2., 0., 0., 0., 300., 1.];
    let live = Live::new(rig).expect("a lamp");

    assert_near(placed(&live, 1, [0., 0., -10.]), [14.142136, 0., 285.857864]);
}

#[test]
fn a_rig_that_cannot_be_right_is_refused_with_a_reason() {
    type InvalidCase = (&'static str, fn(&mut Rig));
    let broken: [InvalidCase; 6] = [
        ("limit", |rig| rig.joints[0].limit = -1.),
        ("along", |rig| rig.aims[0].along = [0.; 3]),
        ("no joint 'arm'", |rig| rig.aims[0].joint = "arm".into()),
        ("finite", |rig| rig.aims[0].target = [f64::NAN, 0., 0.]),
        ("two", |rig| rig.aims.extend(rig.aims.clone())),
        ("joint 7", |rig| rig.nodes[0].joint = 7),
    ];
    for (expected, change) in broken {
        let mut rig = lamp(300., [300., 0., 0.]);
        change(&mut rig);
        let error = Live::new(rig).err().unwrap_or_default();
        assert!(error.contains(expected), "{expected}: {error:?}");
    }
}

/// The lamp is the same one, written in metres. Only the lengths change.
#[test]
fn the_unit_of_the_script_changes_no_angle() {
    let mut small = lamp(0.3, [0.3, 0., 0.]);
    small.joints[0].limit = 40.;

    let live = Live::new(small).expect("a lamp");

    assert!((live.rig().diagnostics[0].needed.expect("an angle") - 45.).abs() < 1e-9);
}
