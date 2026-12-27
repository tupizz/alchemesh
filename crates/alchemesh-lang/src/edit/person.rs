//! Where a person has a hand, a foot, the hips or the head: an argument of the `person(...)` that makes them.

use super::aim::argument;
use super::steps::Steps;
use super::text::{apply, list, Edit};
use super::{Edited, Target};
use crate::live::Session;
use crate::syntax::tree::ExprKind;
use alchemesh_core::changed_nodes;
use alchemesh_core::math::Vec3;
use alchemesh_core::person::Standing;
use alchemesh_core::Scene;

/// A script has these points in centimetres.
const IN_A_METRE: f64 = 100.0;

impl Session {
    /// Where the hands, the feet, the hips and the head of a person are in the scene of a script. An error
    /// says why this part has none.
    pub fn points(&mut self, script: &str, name: &str) -> Result<Vec<(String, [f64; 3])>, String> {
        let known = self.run_what_works(script)?;
        Ok(self.standing(&known.scene, name)?.points())
    }

    fn standing(&self, scene: &Scene, name: &str) -> Result<Standing, String> {
        Standing::read(scene.get_part(name).map_err(|error| error.to_string())?, name, self.files())
    }

    /// The script with a part of a person at a point of the scene, or as near to it as they can.
    pub(super) fn edit_point(&mut self, script: &str, name: &str, part: &str, at: [f64; 3]) -> Result<Edited, String> {
        let before = self.run_what_works(script)?;
        let person = self.standing(&before.scene, name)?;
        if person.own(part).is_none() {
            let parts: Vec<_> = person.points().into_iter().map(|(part, _)| part).collect();
            return Err(format!("a person has no point '{part}'. There are {}", parts.join(", ")));
        }
        let at = person.from_scene(at).ok_or_else(|| format!("'{name}' is flat"))?;
        let Target { statement, value, .. } = before.target_of(script, name)?;
        let call = match &Steps::of(&before.tree, value, None).input().kind {
            ExprKind::Call(call) if call.name == "person" => call,
            _ => return Err(format!("line {} makes '{name}' without a person(...) of its own", statement.line)),
        };
        let with = |at: Vec3| {
            let point = format!("({})", list(&at.to_array().map(|side| (side * IN_A_METRE).round() / IN_A_METRE)));
            let edit = match (argument(call, part, None), call.arguments.last()) {
                (Some(old), _) => Edit::replace(old.value.span, point),
                (None, Some(last)) => Edit::insert(last.span.end, format!(", {part}={point}")),
                (None, None) => Edit::insert(call.span.end - 1, format!("{part}={point}")),
            };
            apply(script, vec![edit])
        };
        let mut changed = with(at)?;
        let mut after = self.run_changed(&changed, &before, statement, name)?;
        let reached = self.standing(&after, name)?.own(part);
        let is_far = reached.is_some_and(|(_, is_far)| is_far);
        if let Some((at, true)) = reached {
            changed = with(at)?;
            after = self.run_changed(&changed, &before, statement, name)?;
        }
        let mut also = changed_nodes(&before.scene, &after);
        also.retain(|other| other != name);
        Ok(Edited { script: changed, also, is_far })
    }
}
