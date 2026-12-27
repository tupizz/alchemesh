//! Joints of a scene, and where they take its parts.
//!
//! A script writes a joint once, and this crate calculates where the parts of it go: for a file, for a
//! picture and for every frame while a person drags. It never sees a triangle, so a drag costs a few
//! matrices, whatever the size of the meshes.
//!
//! A pose depends only on the rig and on the targets, never on the pose before it. That is why an undo,
//! a file that opens again and a drag that ends in the same point all show the same thing.

mod limb;
mod live;
mod reach;
mod solve;

pub use live::Live;
pub use reach::{reach, Reach};

use serde::{Deserialize, Serialize};

/// A point that parts turn around, together and in any direction.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Joint {
    pub name: String,
    /// The point, in the space of the script
    pub at: [f64; 3],
    /// How far it turns from its rest, in degrees. 180 is any direction. The rest of a hand goes with its forearm.
    pub limit: f64,
}

/// Keeps a joint turned to a point.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Aim {
    pub joint: String,
    pub target: [f64; 3],
    /// Where the joint looks at rest
    pub along: [f64; 3],
    /// The target stays where it is until someone takes the lock away. The joint still follows the model.
    #[serde(default)]
    pub locked: bool,
}

/// The end of a limb, where it is at rest.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Tip {
    At([f64; 3]),
    /// The joint that is there and holds the hand. It goes along with the limb.
    Joint(String),
}

/// Bends two joints, as a shoulder and an elbow, so that a point comes to a target. The bones keep the
/// lengths that they have at rest.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Limb {
    /// The joint that takes the tip there: the elbow
    pub joint: String,
    /// The joint that the limb hangs from: the shoulder
    pub from: String,
    pub target: [f64; 3],
    /// What goes to the target
    pub tip: Tip,
    /// The side where the elbow goes when the limb is at rest. Without one it is where the elbow already is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bend: Option<[f64; 3]>,
    /// How the hand is turned from its rest, whatever the limb does: degrees around X, then Y, then Z, in the
    /// scene. Without one it goes with the forearm.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub turn: Option<[f64; 3]>,
    #[serde(default)]
    pub locked: bool,
}

/// A part or a copy that a joint moves.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Node {
    pub name: String,
    /// Its place in [`Rig::joints`]
    pub joint: usize,
    /// From its mesh to the scene when the joint is at rest, column by column
    pub rest: [f64; 16],
}

/// The joints of a scene with numbers for everything, as a script leaves them.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Rig {
    pub joints: Vec<Joint>,
    pub aims: Vec<Aim>,
    #[serde(default)]
    pub limbs: Vec<Limb>,
    pub nodes: Vec<Node>,
    /// What the rig asks for and the pose cannot give
    #[serde(default, skip_deserializing)]
    pub diagnostics: Vec<Diagnostic>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Code {
    /// The target or the turn of a hand asks for a larger angle than the joint has.
    JointLimit,
    /// The target is on the joint, so it gives no direction.
    TargetTooClose,
    /// A hand asked for another target than the locked one.
    Locked,
    /// The target is too far for the two bones, or too close.
    OutOfReach,
    /// The two joints cannot bend at all, and `why` says it.
    NoPose,
}

/// Why a joint is not where it was asked to be.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Diagnostic {
    pub code: Code,
    pub joint: String,
    /// The angle that was asked for, in degrees
    #[serde(skip_serializing_if = "Option::is_none")]
    pub needed: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit: Option<f64>,
    /// How far from its target the tip stops
    #[serde(skip_serializing_if = "Option::is_none")]
    pub missing: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub why: Option<String>,
}

impl Diagnostic {
    pub fn new(code: Code, joint: &str) -> Self {
        Self { code, joint: joint.to_string(), needed: None, limit: None, missing: None, why: None }
    }
}

/// For the person who reads the answer of the engine.
impl std::fmt::Display for Diagnostic {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let Self { code, joint, needed, limit, missing, why } = self;
        match (code, needed, limit) {
            (Code::JointLimit, Some(needed), Some(limit)) => {
                write!(f, "'{joint}' would have to turn {needed:.1} degrees, and its limit is {limit}")
            }
            (Code::JointLimit, ..) => write!(f, "the target of '{joint}' is past its limit"),
            (Code::TargetTooClose, ..) => write!(f, "the target of '{joint}' is on the joint itself, so it gives no direction"),
            (Code::Locked, ..) => write!(f, "the target of '{joint}' is locked"),
            (Code::OutOfReach, ..) => {
                let missing = missing.unwrap_or_default();
                // Four digits that say something, in metres and in millimetres.
                let digits = (3.0 - missing.log10().floor()).clamp(0.0, 12.0) as usize;
                write!(f, "'{joint}' cannot reach its target, and its tip stops ")?;
                match missing < 1e6 {
                    true => write!(f, "{missing:.digits$} away from it"),
                    false => write!(f, "{missing:.3e} away from it"),
                }
            }
            (Code::NoPose, ..) => write!(f, "'{joint}' cannot reach: {}", why.as_deref().unwrap_or("its bones have no pose")),
        }
    }
}

/// How a joint moves what it holds: a turn, and then a shift.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Motion {
    /// Row by row
    pub turn: [[f64; 3]; 3],
    pub shift: [f64; 3],
}

impl Motion {
    pub const REST: Self = Self { turn: [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]], shift: [0.0; 3] };

    /// A place, column by column, after this motion.
    pub fn of(&self, rest: &[f64; 16]) -> [f64; 16] {
        let mut moved = *rest;
        for column in 0..4 {
            let [x, y, z] = [0, 1, 2].map(|row| rest[4 * column + row]);
            for row in 0..3 {
                let [a, b, c] = self.turn[row];
                let shift = if column == 3 { self.shift[row] } else { 0.0 };
                moved[4 * column + row] = a * x + b * y + c * z + shift;
            }
        }
        moved
    }
}

fn finite(what: &str, name: &str, numbers: &[f64]) -> Result<(), String> {
    match numbers.iter().all(|number| number.is_finite()) {
        true => Ok(()),
        false => Err(format!("the {what} of '{name}' needs finite numbers")),
    }
}

impl Joint {
    pub fn check(&self) -> Result<(), String> {
        let Self { name, at, limit } = self;
        if !(0.0..=180.0).contains(limit) {
            return Err(format!("the limit of '{name}' is an angle from 0 to 180 degrees, and not {limit}"));
        }
        finite("place", name, at)
    }
}

impl Aim {
    pub fn check(&self) -> Result<(), String> {
        let Self { joint, target, along, .. } = self;
        if along.iter().all(|number| *number == 0.0) {
            return Err(format!("`along` of '{joint}' has no direction"));
        }
        finite("target", joint, target).and(finite("direction", joint, along))
    }
}

impl Rig {
    /// Whether every number and every name in it can be used.
    pub fn check(&self) -> Result<(), String> {
        self.joints.iter().try_for_each(Joint::check)?;
        self.limbs.iter().try_for_each(|limb| limb.places(&self.joints).map(|_| ()))?;
        let mut taken: Vec<&str> = self.aims.iter().map(|aim| &*aim.joint).collect();
        taken.extend(self.limbs.iter().flat_map(Limb::joints));
        for (at, joint) in taken.iter().enumerate() {
            if taken[..at].contains(joint) {
                return Err(format!("'{joint}' can follow one target, and it has two"));
            }
        }
        for aim in &self.aims {
            aim.check()?;
            let joint = &aim.joint;
            if !self.joints.iter().any(|known| known.name == *joint) {
                return Err(format!("there is no joint '{joint}' to aim"));
            }
        }
        self.limbs.iter().try_for_each(|limb| limb.check(&self.joints))?;
        for Node { name, joint, rest } in &self.nodes {
            finite("place", name, rest)?;
            if *joint >= self.joints.len() {
                return Err(format!("'{name}' is on joint {joint}, and there are {}", self.joints.len()));
            }
        }
        Ok(())
    }

    /// What a hand can move: the joint that gives a target its name, the target, and whether it is locked.
    /// First the aims, then the limbs.
    pub fn targets(&self) -> impl Iterator<Item = (&str, [f64; 3], bool)> {
        let aims = self.aims.iter().map(|aim| (&*aim.joint, aim.target, aim.locked));
        aims.chain(self.limbs.iter().map(|limb| (&*limb.joint, limb.target, limb.locked)))
    }

    /// The motion of each joint, and what each target could not have. A joint whose target is out of reach
    /// goes as near as it can. `targets` has other ones for the first of [`Rig::targets`], as in [`Live::pose`].
    pub fn motions(&self, targets: &[Option<[f64; 3]>]) -> (Vec<Motion>, Vec<Diagnostic>) {
        let mut diagnostics = Vec::new();
        let motions = self.joints.iter().map(|joint| {
            let Some(at) = self.aims.iter().position(|aim| aim.joint == joint.name) else { return Motion::REST };
            let aim = &self.aims[at];
            let target = targets.get(at).copied().flatten().unwrap_or(aim.target);
            let (motion, problem) = solve::aim(joint, aim.along, target);
            diagnostics.extend(problem);
            motion
        });
        let mut motions: Vec<_> = motions.collect();
        for (at, limb) in self.limbs.iter().enumerate() {
            let target = targets.get(self.aims.len() + at).copied().flatten().unwrap_or(limb.target);
            match limb.pose(&self.joints, target) {
                Ok((moved, problems)) => {
                    moved.into_iter().flatten().for_each(|(joint, motion)| motions[joint] = motion);
                    diagnostics.extend(problems.into_iter().flatten());
                }
                Err(why) => diagnostics.push(Diagnostic { why: Some(why), ..Diagnostic::new(Code::NoPose, &limb.joint) }),
            }
        }
        (motions, diagnostics)
    }
}
