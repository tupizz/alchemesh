//! Joints of a scene, and where they take its parts.
//!
//! A script writes a joint once, and this crate calculates where the parts of it go: for a file, for a
//! picture and for every frame while a person drags. It never sees a triangle, so a drag costs a few
//! matrices, whatever the size of the meshes.
//!
//! A pose depends only on the rig and on the targets, never on the pose before it. That is why an undo,
//! a file that opens again and a drag that ends in the same point all show the same thing.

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
    /// How far it turns from its rest, in degrees. 180 is any direction.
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
    pub nodes: Vec<Node>,
    /// What the rig asks for and the pose cannot give
    #[serde(default, skip_deserializing)]
    pub diagnostics: Vec<Diagnostic>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Code {
    /// The target asks for a larger angle than the joint has.
    JointLimit,
    /// The target is on the joint, so it gives no direction.
    TargetTooClose,
    /// A hand asked for another target than the locked one.
    Locked,
}

/// Why a joint is not where it was asked to be.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Diagnostic {
    pub code: Code,
    pub joint: String,
    /// The angle that the target asks for, in degrees
    #[serde(skip_serializing_if = "Option::is_none")]
    pub needed: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub limit: Option<f64>,
}

/// For the person who reads the answer of the engine.
impl std::fmt::Display for Diagnostic {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let Self { code, joint, needed, limit } = self;
        match (code, needed, limit) {
            (Code::JointLimit, Some(needed), Some(limit)) => {
                write!(f, "'{joint}' would have to turn {needed:.1} degrees to reach its target, and its limit is {limit}")
            }
            (Code::JointLimit, ..) => write!(f, "the target of '{joint}' is past its limit"),
            (Code::TargetTooClose, ..) => write!(f, "the target of '{joint}' is on the joint itself, so it gives no direction"),
            (Code::Locked, ..) => write!(f, "the target of '{joint}' is locked"),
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
        for (at, aim) in self.aims.iter().enumerate() {
            aim.check()?;
            let joint = &aim.joint;
            if self.aims[..at].iter().any(|other| other.joint == *joint) {
                return Err(format!("'{joint}' can look at one target, and it has two"));
            }
            if !self.joints.iter().any(|known| known.name == *joint) {
                return Err(format!("there is no joint '{joint}' to aim"));
            }
        }
        for Node { name, joint, rest } in &self.nodes {
            finite("place", name, rest)?;
            if *joint >= self.joints.len() {
                return Err(format!("'{name}' is on joint {joint}, and there are {}", self.joints.len()));
            }
        }
        Ok(())
    }

    /// The motion of each joint, and what each aim could not have. A joint whose target is out of reach
    /// goes as near as its limit lets it. `targets` has other ones for the first aims, as in [`Live::pose`].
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
        (motions.collect(), diagnostics)
    }
}
