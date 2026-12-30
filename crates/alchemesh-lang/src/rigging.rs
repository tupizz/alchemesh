//! `joint(...)`, `aim(...)` and `reach(...)`: parts that turn together around a point, the point they look
//! at, and the point that two of them bend to.

use crate::arguments::{refused, Written, BY_NAME};
use crate::evaluate::Evaluator;
use crate::pipeline::Val;
use alchemesh_core::rig::{Aim, Joint, Limb, Tip};

impl Evaluator<'_> {
    pub(crate) fn joint(&mut self, args: Written, line: usize) -> Result<Val, String> {
        let ctx = args.ctx;
        let name = args.needed(&["name"], 0, "name")?.as_str(ctx)?;
        let parts = match args.needed(&["parts"], 1, "parts")? {
            Val::List(parts) => parts.iter().map(|part| part_name(part, ctx)).collect::<Result<Vec<_>, _>>()?,
            part => vec![part_name(part, ctx)?],
        };
        let at = point(args, "at")?;
        let limit = args.number(&["limit"], BY_NAME, 180.0)?;
        // A later script can write a joint again. In the same one, the first joint would be lost.
        if !self.new_joints.insert(name.to_string()) {
            return Err(format!("{ctx}: this script already has a joint '{name}'. Give this one its own name"));
        }
        self.budget.spend(self.scene.joints().len(), line)?;
        let joint = Joint { name: name.to_string(), at, limit };
        self.scene.add_joint(joint, &parts).map_err(|why| self.map_scene_err(ctx, why))?;
        Ok(Val::Bool(true))
    }

    pub(crate) fn aim(&mut self, args: Written, line: usize) -> Result<Val, String> {
        let ctx = args.ctx;
        let joint = args.needed(&["joint"], 0, "joint")?.as_str(ctx)?;
        let target = args.needed(&["target"], 1, "target")?.as_vec3(ctx)?.to_array();
        let along = point(args, "along")?;
        let locked = args.yes(&["lock"], BY_NAME, false)?;
        self.takes_target(joint, ctx)?;
        self.budget.spend(self.scene.joints().len(), line)?;
        let aim = Aim { joint: joint.to_string(), target, along, locked };
        self.scene.add_aim(aim).map_err(|why| self.map_scene_err(ctx, why))?;
        Ok(Val::Bool(true))
    }

    pub(crate) fn reach(&mut self, args: Written, line: usize) -> Result<Val, String> {
        let ctx = args.ctx;
        let joint = args.needed(&["joint"], 0, "joint")?.as_str(ctx)?;
        let target = args.needed(&["target"], 1, "target")?.as_vec3(ctx)?.to_array();
        let from = args.needed(&["from"], BY_NAME, "from=\"the joint of the shoulder\"")?.as_str(ctx)?;
        let tip = match args.kw.get("tip") {
            Some(Val::Str(name)) => Tip::Joint(name.to_string()),
            _ => Tip::At(point(args, "tip")?),
        };
        let turn = args.kw.get("turn").map(|turn| turn.as_vec3(ctx)).transpose()?.map(|turn| turn.to_array());
        let bend = args.kw.get("bend").map(|bend| bend.as_vec3(ctx)).transpose()?.map(|bend| bend.to_array());
        let locked = args.yes(&["lock"], BY_NAME, false)?;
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

fn point(args: Written, name: &str) -> Result<[f64; 3], String> {
    let point = args.value(&[name], BY_NAME).ok_or_else(|| format!("{}: missing {name}=(x, y, z)", args.ctx))?;
    Ok(point.as_vec3(args.ctx)?.to_array())
}

fn part_name<'a>(part: &'a Val, ctx: &str) -> Result<&'a str, String> {
    part.as_str(ctx).map_err(|_| refused(ctx, "parts takes names of parts, such as [\"shade\", \"bulb\"]"))
}
