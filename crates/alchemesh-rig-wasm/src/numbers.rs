//! How a rig comes in and how an answer goes out: numbers in the order of the fields. `lib/rig.mjs` has
//! the other half.
//!
//! A list starts with how many it has, and a text is a list of its bytes in UTF-8. A joint is its place in
//! the list of joints. What is not there is NaN.

use alchemesh_rig::{Aim, Code, Diagnostic, Joint, Limb, Node, Rig, Tip};

struct Numbers<'a>(std::slice::Iter<'a, f64>);

/// Reads a rig. `None` when the numbers end before the rig does.
pub(crate) fn rig(numbers: &[f64]) -> Option<Rig> {
    let mut from = Numbers(numbers.iter());
    let joints = from.list(|from| Some(Joint { name: from.text()?, at: from.some()?, limit: from.one()? }))?;
    let named = |place: usize| joints.get(place).map_or_else(String::new, |joint| joint.name.clone());
    let aims = from.list(|from| Some(Aim { joint: named(from.place()?), locked: from.one()? == 1.0, target: from.some()?, along: from.some()? }))?;
    let limbs = from.list(|from| {
        Some(Limb {
            joint: named(from.place()?),
            from: named(from.place()?),
            locked: from.one()? == 1.0,
            target: from.some()?,
            tip: match from.one()? {
                1.0 => Tip::Joint(named(from.place()?)),
                _ => Tip::At(from.some()?),
            },
            bend: from.maybe()?,
            turn: from.maybe()?,
        })
    })?;
    let nodes = from.list(|from| Some(Node { name: from.text()?, joint: from.place()?, rest: from.some()? }))?;
    Some(Rig { joints, aims, limbs, nodes, ..Rig::default() })
}

impl Numbers<'_> {
    fn one(&mut self) -> Option<f64> {
        self.0.next().copied()
    }

    fn some<const N: usize>(&mut self) -> Option<[f64; N]> {
        let mut found = [0.0; N];
        for number in &mut found {
            *number = self.one()?;
        }
        Some(found)
    }

    fn maybe(&mut self) -> Option<Option<[f64; 3]>> {
        self.some().map(|numbers: [f64; 3]| (!numbers[0].is_nan()).then_some(numbers))
    }

    /// A number that is no place at all is past the end of every list.
    fn place(&mut self) -> Option<usize> {
        self.one().map(|number| if number >= 0.0 && number.fract() == 0.0 { number as usize } else { usize::MAX })
    }

    fn list<T>(&mut self, mut read: impl FnMut(&mut Self) -> Option<T>) -> Option<Vec<T>> {
        let len = self.place()?;
        (0..len).map(|_| read(self)).collect()
    }

    fn text(&mut self) -> Option<String> {
        self.list(|from| from.one().map(|byte| byte as u8)).map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
    }
}

/// An answer for JavaScript.
#[derive(Default)]
pub(crate) struct Told(pub(crate) Vec<f64>);

impl Told {
    pub(crate) fn text(mut self, text: &str) -> Self {
        self.0.push(text.len() as f64);
        self.0.extend(text.bytes().map(f64::from));
        self
    }

    pub(crate) fn diagnostic(self, diagnostic: &Diagnostic) -> Self {
        let Diagnostic { code, joint, needed, limit, missing, why } = diagnostic;
        let code = match code {
            Code::JointLimit => "joint_limit",
            Code::TargetTooClose => "target_too_close",
            Code::Locked => "locked",
            Code::OutOfReach => "out_of_reach",
            Code::NoPose => "no_pose",
        };
        let mut told = self.text(code).text(joint);
        told.0.extend([needed, limit, missing].map(|number| number.unwrap_or(f64::NAN)));
        told.text(why.as_deref().unwrap_or_default())
    }
}
