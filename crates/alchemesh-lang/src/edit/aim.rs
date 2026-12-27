//! The target of a joint, and its lock. Both are arguments of the `aim(...)` or the `reach(...)` that the
//! script has for it.

use super::text::{apply, Edit};
use super::{Change, Edited};
use crate::live::Session;
use crate::syntax::tree::{Argument, Call, ExprKind, Script, Statement, StatementKind};
use alchemesh_core::changed_nodes;
use alchemesh_core::rig::{Code, Diagnostic};

impl Session {
    /// The script with another target for a joint, or with its lock on or off.
    ///
    /// A target that the joint cannot reach changes nothing, so a gesture always ends in a pose that the
    /// joint has.
    pub(super) fn edit_aim(&mut self, script: &str, joint: &str, change: &Change) -> Result<Edited, String> {
        let before = self.run_what_works(script)?;
        let written = aim_of(&before.tree, joint);
        let Some((target, locked)) = before.scene.target_of(joint) else {
            let error = written.and_then(|(statement, _)| before.broken.iter().find(|(start, _)| *start == statement.span.start));
            return Err(error.map_or_else(|| format!("'{joint}' has no target of its own. Give it one with aim(\"{joint}\", (x, y, z), along=(x, y, z)) or reach(\"{joint}\", (x, y, z), from=...)"), |(_, why)| why.clone()));
        };
        let Some((statement, call)) = written else {
            return Err(format!("no line of this script is aim(\"{joint}\", ...) or reach(\"{joint}\", ...), so its target has no text of its own"));
        };
        let edit = match change {
            Change::Target(asked) if *asked == target => None,
            Change::Target(_) if locked => {
                return Err(Diagnostic::new(Code::Locked, joint).to_string());
            }
            // Shortening the coordinates can put a reachable target past the joint limit.
            Change::Target([x, y, z]) => argument(call, "target", Some(1)).map(|old| Edit::replace(old.value.span, format!("({x}, {y}, {z})"))),
            Change::Lock(lock) if *lock == locked => None,
            Change::Lock(lock) => match argument(call, "lock", None) {
                Some(old) => Some(Edit::replace(old.value.span, lock.to_string())),
                None => call.arguments.last().map(|last| Edit::insert(last.span.end, format!(", lock={lock}"))),
            },
            _ => None,
        };
        let Some(edit) = edit else {
            return Ok(Edited { script: script.to_string(), also: Vec::new() });
        };
        let changed = apply(script, vec![edit])?;
        let after = self.run_changed(&changed, &before, statement, joint)?;
        if let (Change::Target(_), Some(problem)) = (change, after.joint_problems().iter().find(|problem| problem.joint == joint)) {
            return Err(problem.to_string());
        }
        Ok(Edited { script: changed, also: changed_nodes(&before.scene, &after) })
    }
}

/// The last statement that gives the joint a target.
fn aim_of<'a>(tree: &'a Script, joint: &str) -> Option<(&'a Statement, &'a Call)> {
    tree.statements.iter().rev().find_map(|statement| match &statement.kind {
        StatementKind::Expression(value) => match &value.kind {
            ExprKind::Call(call) if matches!(&*call.name, "aim" | "reach") => {
                let is_it = matches!(&argument(call, "joint", Some(0))?.value.kind, ExprKind::Text(name) if name == joint);
                is_it.then_some((statement, call))
            }
            _ => None,
        },
        _ => None,
    })
}

/// An argument by its name, or by its place among the ones without a name.
fn argument<'a>(call: &'a Call, name: &str, place: Option<usize>) -> Option<&'a Argument> {
    let mut unnamed = call.arguments.iter().filter(|argument| argument.name.is_none());
    call.arguments.iter().find(|argument| argument.name.as_deref() == Some(name)).or_else(|| unnamed.nth(place?))
}
