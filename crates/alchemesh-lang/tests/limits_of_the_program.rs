//! The texts say the limits that this program has now. They belong to the whole program, so there is one test.

use alchemesh_core::limits::{set_limits, Limits, SERVER, USUAL};
use alchemesh_lang::{spec_topic, with_limits, SPEC_PIPE};

#[test]
fn the_texts_say_the_limits_of_this_program() {
    let page = Limits { file_bytes: 32 << 20, ..USUAL };
    let own = Limits { faces: 12_345_678, file_bytes: 1 << 30 };
    for (limits, short, faces, scene, file) in [
        (USUAL, "4M faces/part", "4,000,000 max", "8,000,000 in all", "200 MB file"),
        (page, "4M faces/part", "4,000,000 max", "8,000,000 in all", "32 MB file"),
        (SERVER, "200k faces/part", "200,000 max", "8,000,000 in all", "32 MB file"),
        // Two of the largest parts always fit.
        (own, "12345678 faces/part", "12,345,678 max", "24,691,356 in all", "1024 MB file"),
    ] {
        set_limits(limits);
        let (spec, topic) = (with_limits(SPEC_PIPE), with_limits(spec_topic("limits").expect("the topic")));
        assert!(spec.contains(short), "{limits:?}: {spec}");
        for phrase in [faces, scene, file, &format!("{}, 4,096 instances", faces.replace("max", "faces"))] {
            assert!(topic.contains(phrase), "{limits:?} has no \"{phrase}\": {topic}");
        }
    }
}
