//! Many cuts of a motion can fall on one second, and each second stays once.

use alchemesh_core::scene::in_order;

#[test]
fn seconds_that_repeat_come_once_and_in_order() {
    // 7 has no common factor with 40, so the 40 seconds come mixed, each of them five times.
    let cuts: Vec<f64> = (0..200).map(|i| f64::from(i * 7 % 40) / 8.0).collect();
    // The start of a motion is no cut.
    let once: Vec<f64> = (1..40).map(|i| f64::from(i) / 8.0).collect();
    assert_eq!(in_order(cuts), once);
}
