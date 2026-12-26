//! `joint(...)` and `aim(...)`: parts that turn together around a point, and the point they look at.

use crate::evaluate::{CallValues, Evaluator};
use crate::pipeline::Val;
use alchemesh_core::rig::{Aim, Joint};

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
        if !self.new_aims.insert(joint.to_string()) {
            return Err(format!("{ctx}: '{joint}' can look at one target, and this script gives it two"));
        }
        self.budget.spend(self.scene.joints().len(), line)?;
        let aim = Aim { joint: joint.to_string(), target, along, locked };
        self.scene.add_aim(aim).map_err(|why| self.map_scene_err(ctx, why))?;
        Ok(Val::Bool(true))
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
    part.as_str(ctx).map_err(|_| format!("{ctx}: parts takes names of parts, such as [\"shade\", \"bulb\"]"))
}
