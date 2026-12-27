//! Two links that reach for a point, with lengths whose triangles are known.

use alchemesh_geometry::math::Vec3;
use alchemesh_rig::reach;

const ROOT: [f64; 3] = [0.0, 0.0, 0.0];

fn near(a: [f64; 3], b: [f64; 3]) -> bool {
    a.iter().zip(b).all(|(a, b)| (a - b).abs() < 1e-12)
}

#[test]
fn links_of_3_and_4_make_a_right_angle_at_a_distance_of_5() {
    let bent = reach(ROOT, [3.0, 4.0], [5.0, 0.0, 0.0], [0.0, 1.0, 0.0]).expect("finite links");

    // The foot of the height of a 3-4-5 triangle is at 9/5, and the height is 12/5.
    assert!(near(bent.middle, [1.8, 2.4, 0.0]), "{bent:?}");
    assert!(near(bent.end, [5.0, 0.0, 0.0]), "{bent:?}");
    assert_eq!(bent.missing, 0.0);
}

#[test]
fn the_middle_stays_on_the_side_that_was_asked() {
    let below = reach(ROOT, [3.0, 4.0], [5.0, 0.0, 0.0], [0.3, -2.0, 0.0]).expect("finite links");

    assert!(near(below.middle, [1.8, -2.4, 0.0]), "{below:?}");
}

#[test]
fn a_goal_past_the_two_lengths_is_missed_by_the_difference_and_no_link_grows() {
    let short = reach(ROOT, [3.0, 4.0], [0.0, 7.5, 0.0], [1.0, 0.0, 0.0]).expect("finite links");

    assert!((short.missing - 0.5).abs() < 1e-12, "{short:?}");
    assert!(near(short.middle, [0.0, 3.0, 0.0]) && near(short.end, [0.0, 7.0, 0.0]), "{short:?}");
}

#[test]
fn a_goal_too_close_is_missed_as_well() {
    let folded = reach(ROOT, [3.0, 4.0], [0.0, 0.25, 0.0], [1.0, 0.0, 0.0]).expect("finite links");

    // The nearest that a hand of 4 comes to a shoulder of 3 is 1.
    assert!((folded.missing - 0.75).abs() < 1e-12, "{folded:?}");
}

#[test]
fn a_side_along_the_reach_still_gives_one_answer() {
    let any = reach(ROOT, [3.0, 4.0], [5.0, 0.0, 0.0], [1.0, 0.0, 0.0]).expect("finite links");
    let again = reach(ROOT, [3.0, 4.0], [5.0, 0.0, 0.0], [1.0, 0.0, 0.0]).expect("finite links");

    assert_eq!(any.middle, again.middle);
    let from_root = any.middle.iter().map(|v| v * v).sum::<f64>().sqrt();
    assert!((from_root - 3.0).abs() < 1e-12, "{any:?}");
}

fn distance(a: [f64; 3], b: [f64; 3]) -> f64 {
    a.iter().zip(b).map(|(x, y)| (x - y).powi(2)).sum::<f64>().sqrt()
}

fn check_chain(root: [f64; 3], lengths: [f64; 2], goal: [f64; 3], bend: [f64; 3], gap: f64) {
    let found = reach(root, lengths, goal, bend).expect("finite links");
    let a = distance(root, found.middle);
    let b = distance(found.middle, found.end);
    let miss = distance(found.end, goal);
    let normal = Vec3::from_array(found.normal);
    let from = |p| Vec3::from_array(p) - Vec3::from_array(root);
    assert!((normal.len() - 1.).abs() < 1e-12, "{found:?}");
    assert!(normal.dot(from(found.middle)).abs() < 1e-12, "{found:?}");
    assert!(normal.dot(from(found.end)).abs() < 1e-12, "{found:?}");
    assert!((a - lengths[0]).abs() < 1e-12, "{found:?}");
    assert!((b - lengths[1]).abs() < 1e-12, "{found:?}");
    assert!((miss - gap).abs() < 1e-12, "{found:?}");
    assert!((found.missing - miss).abs() < 1e-12, "{found:?}");
}

#[test]
fn unequal_links_stop_one_unit_short_of_the_root_without_a_bend_hint() {
    check_chain([2., -1., 4.], [3., 4.], [2., -1., 4.], ROOT, 1.);
}

#[test]
fn equal_links_fold_back_to_the_root_without_losing_the_elbow() {
    check_chain(ROOT, [3., 3.], ROOT, ROOT, 0.);
}

#[test]
fn a_parallel_hint_off_the_axes_preserves_both_lengths() {
    check_chain(ROOT, [3., 4.], [1., 2., 3.], [100., 200., 300.], 0.);
}

#[test]
fn a_very_close_target_still_sets_the_reach_direction() {
    let folded = reach(ROOT, [3., 4.], [1e-16, 0., 0.], ROOT).expect("nonzero goal");
    assert!(near(folded.end, [1., 0., 0.]), "{folded:?}");
}

#[test]
fn invalid_lengths_are_refused_before_solving() {
    for lengths in [[0., 4.], [4., 0.], [-1., 2.], [3., f64::NAN], [f64::INFINITY, 1.], [f64::MAX; 2]] {
        assert!(reach(ROOT, lengths, ROOT, ROOT).is_err(), "{lengths:?}");
    }
}

#[test]
fn non_finite_positions_and_directions_are_refused() {
    let bad = [0., f64::NAN, 0.];
    assert!(reach(bad, [3., 4.], ROOT, ROOT).is_err());
    assert!(reach(ROOT, [3., 4.], bad, ROOT).is_err());
    assert!(reach(ROOT, [3., 4.], ROOT, bad).is_err());
}

#[test]
fn the_same_reach_works_in_arbitrary_directions() {
    let mut seed = 931_u32;
    let mut draw = || {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        f64::from(seed) / f64::from(u32::MAX) - 0.5
    };
    for _ in 0..256 {
        let root = [draw(), draw(), draw()];
        let dir = Vec3::new(draw(), draw(), draw()).normalized();
        let goal = (Vec3::from_array(root) + dir * 5.).to_array();
        check_chain(root, [3., 4.], goal, (dir * -100.).to_array(), 0.);
    }
}

#[test]
fn coordinates_that_cannot_represent_the_links_are_refused() {
    let far = [1e100; 3];
    assert!(reach(far, [3., 4.], far, ROOT).is_err());
}

#[test]
fn a_large_translation_is_fine_when_the_joints_are_representable() {
    let x = 1e16;
    check_chain([x, 0., 0.], [4., 4.], [x + 8., 0., 0.], [0., 1., 0.], 0.);
}

#[test]
fn rounding_a_straight_arm_to_four_and_two_is_refused() {
    let x = 1e16;
    let result = reach([x, 0., 0.], [3., 3.], [x + 6., 0., 0.], [0., 1., 0.]);
    assert!(result.is_err(), "{result:?}");
}

#[test]
fn rounding_an_unreachable_wrist_to_the_wrong_gap_is_refused() {
    let x = 1e16;
    let result = reach([x, 0., 0.], [3., 4.], [x + 12., 0., 0.], [0., 1., 0.]);
    assert!(result.is_err(), "{result:?}");
}

#[test]
fn the_gap_measures_the_returned_endpoint() {
    let x = 1e6;
    let goal = [x + 1., 0., 0.];
    let arm = reach([x, 0., 0.], [0.1, 0.2], goal, [0., 1., 0.]).expect("small rounding error");
    assert_eq!(arm.missing, goal[0] - arm.end[0]);
}

#[test]
fn the_smallest_diagonal_keeps_its_direction_and_unit_normal() {
    let tiny = f64::from_bits(1);
    let goal = [tiny, tiny, 0.];
    let bend = [0., 1., 0.];
    let arm = reach(ROOT, [3., 4.], goal, bend).expect("nonzero diagonal");
    let d = std::f64::consts::FRAC_1_SQRT_2;
    assert!(near(arm.end, [d, d, 0.]), "{arm:?}");
    assert!(near(arm.normal, [0., 0., 1.]), "{arm:?}");
    check_chain(ROOT, [3., 4.], goal, bend, 1.);
}

#[test]
fn a_short_link_keeps_its_length_at_either_end() {
    for short in [1e-8, 1e-18] {
        for lengths in [[1., short], [short, 1.]] {
            let arm = reach(ROOT, lengths, [1., 0., 0.], [0., 1., 0.]).expect("right by the long link");
            // At a distance of one, the short link projects short²/2 along X.
            assert!((arm.middle[1] / short - 1.).abs() < 1e-12, "{arm:?}");
            assert!((distance(ROOT, arm.middle) / lengths[0] - 1.).abs() < 1e-12);
            assert!((distance(arm.middle, arm.end) / lengths[1] - 1.).abs() < 1e-12);
        }
    }
}

#[test]
fn the_smallest_link_can_fold_on_an_axis_but_not_on_a_diagonal() {
    let s = f64::from_bits(1);
    let exact = reach(ROOT, [s, s], ROOT, [0., 1., 0.]).expect("one representable step");
    assert_eq!(exact.middle, [0., s, 0.]);
    assert_eq!(exact.end, ROOT);

    // Rounding both coordinates to s would stretch each link by sqrt(2).
    let diagonal = reach(ROOT, [s, s], ROOT, [1., 1., 0.]);
    assert!(diagonal.is_err(), "{diagonal:?}");
}
