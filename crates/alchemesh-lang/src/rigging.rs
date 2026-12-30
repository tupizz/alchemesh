//! `joint(...)`, `aim(...)` and `reach(...)`: parts that turn together around a point, the point they look
//! at, and the point that two of them bend to.

use crate::arguments::refused;
use crate::evaluate::{CallValues, Evaluator};
use crate::pipeline::Val;
use alchemesh_core::rig::{Aim, Joint, Limb, Tip};

impl Evaluator<'_> {
    pub(crate) fn joint(&mut self, given: &CallValues, ctx: &str, line: usize) -> Result<Val, String> {
        let name = text(given, "name", 0, ctx)?;
        let parts = match value(given, "parts", 1, ctx)? {
            Val::List(parts) => parts.iter().map(|part| part_name(part, ctx)).collect::<Result<Vec<_>, _>>()?,
            part => vec![part_name(part, ctx)?],
        };
        let at = point(given, "at", ctx)?;
        let limit = given.named.get("limit").map_or(Ok(180.0), |limit| limit.as_num(ctx))?;
        // A later script can write a joint again. In the same one, the first joint would be lost.
        if !self.new_joints.insert(name.to_string()) {
            return Err(format!("{ctx}: this script already has a joint '{name}'. Give this one its own name"));
        }
        self.budget.spend(self.scene.joints().len(), line)?;
        let joint = Joint { name: name.to_string(), at, limit };
        self.scene.add_joint(joint, &parts).map_err(|why| self.map_scene_err(ctx, why))?;
        Ok(Val::Bool(true))
    }

    pub(crate) fn aim(&mut self, given: &CallValues, ctx: &str, line: usize) -> Result<Val, String> {
        let joint = text(given, "joint", 0, ctx)?;
        let target = value(given, "target", 1, ctx)?.as_vec3(ctx)?.to_array();
        let along = point(given, "along", ctx)?;
        let locked = given.named.get("lock").map_or(Ok(false), |lock| lock.as_bool(ctx))?;
        self.takes_target(joint, ctx)?;
        self.budget.spend(self.scene.joints().len(), line)?;
        let aim = Aim { joint: joint.to_string(), target, along, locked };
        self.scene.add_aim(aim).map_err(|why| self.map_scene_err(ctx, why))?;
        Ok(Val::Bool(true))
    }

    pub(crate) fn reach(&mut self, given: &CallValues, ctx: &str, line: usize) -> Result<Val, String> {
        let joint = text(given, "joint", 0, ctx)?;
        let target = value(given, "target", 1, ctx)?.as_vec3(ctx)?.to_array();
        let from = given.named.get("from").ok_or_else(|| refused(ctx, "missing from=\"the joint of the shoulder\""))?.as_str(ctx)?;
        let tip = match given.named.get("tip") {
            Some(Val::Str(name)) => Tip::Joint(name.to_string()),
            _ => Tip::At(point(given, "tip", ctx)?),
        };
        let turn = given.named.get("turn").map(|turn| turn.as_vec3(ctx)).transpose()?.map(|turn| turn.to_array());
        let bend = given.named.get("bend").map(|bend| bend.as_vec3(ctx)).transpose()?.map(|bend| bend.to_array());
        let locked = given.named.get("lock").map_or(Ok(false), |lock| lock.as_bool(ctx))?;
        self.budget.spend(self.scene.joints().len(), line)?;
        let limb = Limb { joint: joint.to_string(), from: from.to_string(), target, tip, bend, turn, locked };
        // First the scene, which says what is wrong with one joint in two places.
        self.scene.add_limb(limb.clone()).map_err(|why| self.map_scene_err(ctx, why))?;
        for joint in limb.joints() {
            self.takes_target(joint, ctx)?;
        }
        Ok(Val::Bool(true))
    }

    /// A later script can give a joint another target. In the same one, the first would be lost.
    fn takes_target(&mut self, joint: &str, ctx: &str) -> Result<(), String> {
        match self.new_aims.insert(joint.to_string()) {
            true => Ok(()),
            false => Err(format!("{ctx}: '{joint}' can follow one target, and this script gives it two")),
        }
    }
}

fn value<'a>(given: &'a CallValues, name: &str, place: usize, ctx: &str) -> Result<&'a Val, String> {
    given.named.get(name).or(given.positional.get(place)).ok_or_else(|| format!("{ctx}: missing {name}"))
}

fn text<'a>(given: &'a CallValues, name: &str, place: usize, ctx: &str) -> Result<&'a str, String> {
    value(given, name, place, ctx)?.as_str(ctx)
}

fn point(given: &CallValues, name: &str, ctx: &str) -> Result<[f64; 3], String> {
    let point = given.named.get(name).ok_or_else(|| format!("{ctx}: missing {name}=(x, y, z)"))?;
    Ok(point.as_vec3(ctx)?.to_array())
}

fn part_name<'a>(part: &'a Val, ctx: &str) -> Result<&'a str, String> {
    part.as_str(ctx).map_err(|_| refused(ctx, "parts takes names of parts, such as [\"shade\", \"bulb\"]"))
}
