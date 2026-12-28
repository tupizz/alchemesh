//! Two people in a conversation, by what one would see: a mouth that opens, hands that go along, and a head that nods.

use alchemesh_geometry::math::Vec3;
use alchemesh_person::{Body, Move, Shape, Shaped};

const PACK: &[u8] = include_bytes!("../../../assets/person/person.bin");

struct Film {
    body: Body,
    joints: Vec<Vec<Vec3>>,
    verts: Vec<Vec<Vec3>>,
    /// A vertex of the lower lip, and the tip of the nose
    lip: usize,
    nose: usize,
}

fn smiling(share: f64) -> Shape {
    Shape { expression: vec![("smile".into(), share)], ..Shape::default() }
}

fn film(shape: &Shape, moves: &[Move]) -> Film {
    let body = Body::read(PACK).expect("the pack of the repository");
    let shaped: Shaped = body.with_jaw(body.shape(shape).expect("a body"));
    let (mut joints, mut verts) = (Vec::new(), Vec::new());
    for pose in body.play(&shaped, moves) {
        let motions = body.motions(&shaped, &pose);
        joints.push(shaped.joints.iter().zip(&motions).map(|(at, motion)| at.mul_mat3(&motion.turn) + Vec3::from_array(motion.shift)).collect());
        verts.push(body.bend(&shaped, &motions));
    }
    // Google's own shout says which vertex goes down the most, and the nose is what is most ahead on the head.
    let [shut, open] = [0.0, 1.0].map(|share| body.shape(&Shape { expression: vec![("shout".into(), share)], ..shape.clone() }).expect("a face").verts);
    let on_head = |v: &usize| shut[*v].z > 0.86 * shape.height;
    let lip = (0..shut.len()).max_by(|a, b| (shut[*a].z - open[*a].z).total_cmp(&(shut[*b].z - open[*b].z))).expect("a lip");
    let nose = (0..shut.len()).filter(on_head).min_by(|a, b| shut[*a].y.total_cmp(&shut[*b].y)).expect("a nose");
    Film { body, joints, verts, lip, nose }
}

impl Film {
    fn path(&self, joint: &str) -> Vec<Vec3> {
        let place = self.body.joints().iter().position(|there| there.name == joint).expect("a joint");
        self.joints.iter().map(|joints| joints[place]).collect()
    }

    /// How far the mouth is open at each moment, beside the first one, in metres.
    fn mouth(&self) -> Vec<f64> {
        let far = |verts: &[Vec3]| (verts[self.lip] - verts[self.nose]).len();
        self.verts.iter().map(|verts| far(verts) - far(&self.verts[0])).collect()
    }

    /// How far the face looks down at each moment, in degrees.
    fn down(&self) -> Vec<f64> {
        let eyes = self.path("left_eye").into_iter().zip(self.path("right_eye")).map(|(left, right)| (left + right) * 0.5);
        let looks: Vec<f64> = eyes.zip(self.path("head")).map(|(eye, head)| (eye - head).normalized().z.asin().to_degrees()).collect();
        looks.iter().map(|look| looks[0] - look).collect()
    }

    fn ends_as_it_began(&self) -> f64 {
        let last = self.verts.last().expect("an end");
        self.verts[0].iter().zip(last).map(|(a, b)| (*a - *b).len()).fold(0.0, f64::max)
    }
}

#[test]
fn who_talks_opens_the_mouth_again_and_again_and_ends_with_their_own_face() {
    for smile in [0.0, 0.6] {
        let film = film(&smiling(smile), &[Move::Talk(4.0)]);
        let mouth = film.mouth();
        let most = mouth.iter().copied().fold(0.0, f64::max);
        assert!((0.005..0.02).contains(&most), "the mouth opens {most:.4} m");
        let times = mouth.windows(3).filter(|m| m[1] > 0.4 * most && m[1] >= m[0] && m[1] > m[2]).count();
        assert!(times >= 6, "{times} times in 4 seconds");
        assert!(mouth.iter().all(|open| *open > -0.001), "a mouth does not go into itself");
        assert!(film.ends_as_it_began() < 1e-9, "smile {smile}: {}", film.ends_as_it_began());
    }
}

#[test]
fn who_talks_moves_both_hands_and_not_the_feet() {
    let film = film(&Shape::default(), &[Move::Talk(4.0)]);
    for (side, least) in [("left", 0.1), ("right", 0.15)] {
        let hand = film.path(&format!("{side}_hand"));
        let up = hand.iter().map(|p| p.z - hand[0].z).fold(0.0, f64::max);
        assert!(up > least, "the {side} hand goes up {up:.3} m");
        let foot = film.path(&format!("{side}_foot"));
        assert!(foot.iter().all(|p| (*p - foot[0]).len() < 1e-6));
    }
}

#[test]
fn who_listens_nods_with_the_mouth_shut() {
    let film = film(&smiling(0.3), &[Move::Listen(5.0)]);
    assert!(film.mouth().iter().all(|open| open.abs() < 1e-4));
    let down = film.down();
    let most = down.iter().copied().fold(0.0, f64::max);
    assert!((4.0..15.0).contains(&most), "the head goes {most:.1} degrees down");
    let nods = down.windows(3).filter(|d| d[1] > d[0] && d[1] >= d[2] && d[1] > 4.0).count();
    assert!((1..=6).contains(&nods), "{nods} nods in 5 seconds");
    assert!(film.ends_as_it_began() < 1e-9);
}

#[test]
fn who_sits_stays_seated_to_talk_and_to_listen() {
    let film = film(&Shape::default(), &[Move::Pose("sit", 0.5), Move::Talk(2.0), Move::Listen(2.0)]);
    let from = film.verts.len() - (4.0 * Body::MOMENTS) as usize;
    let hips = film.path("hips");
    assert!(hips[from..].iter().all(|p| (*p - hips[from]).len() < 1e-9) && hips[from].z < 0.6);
}

#[test]
fn talk_and_listen_join_the_other_moves_without_a_jump() {
    let moves = [Move::Walk([0.5, -1.0]), Move::Talk(2.0), Move::Listen(1.0), Move::Talk(0.4), Move::Pose("sit", 0.5), Move::Talk(1.5), Move::Turn(1.0)];
    let film = film(&Shape::default(), &moves);
    for joint in film.body.joints().iter().filter(|joint| !["knee", "foot", "toe_base"].iter().any(|part| joint.name.ends_with(part))) {
        for (now, at) in film.path(&joint.name).windows(3).enumerate() {
            let pull = (at[2] - at[1] * 2.0 + at[0]).len() * Body::MOMENTS * Body::MOMENTS;
            assert!(pull < 60.0, "moment {now}: {} gets {pull:.0} m/s2", joint.name);
        }
    }
}
