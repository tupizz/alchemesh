//! Changes a part by changing the text of its statement, and leaves every other character as it is.
//!
//! The tree says where each value is, so nothing here searches the text. A gesture goes into the step
//! that already does the same thing, as a person would write it: ten moves are one `| move(...)`.
//!
//! The new script runs before anyone gets it. That is how the answer knows that it still works, that
//! the part did change, and which other parts changed with it. The session keeps those results, so the
//! run that shows the new script calculates nothing again.

mod numbers;
mod steps;
mod text;

use crate::live::Session;
use crate::syntax::read;
use crate::syntax::tree::{Argument, Call, Expr, ExprKind, Script, Span, Statement, StatementKind};
use alchemesh_core::{changed_nodes, Pivot, PolyMesh, Scene};
use numbers::numbers_of;
use steps::Steps;
use text::{apply, blank, line_of, without_unfinished, written, Edit};

/// What to change in a part. Points and distances are in the unit of the script.
#[derive(Debug, Clone, PartialEq)]
pub enum Change {
    /// Moves it by this much.
    Move([f64; 3]),
    /// Turns it around X, then Y, then Z, as `rot(x, y, z)` does, but around a point. Without one that
    /// is the middle of its solid, which stays in place when the part turns.
    Rotate { degrees: [f64; 3], around: Option<[f64; 3]> },
    /// Makes it larger or smaller away from a point.
    Scale { factors: [f64; 3], around: Option<[f64; 3]> },
    /// The colour of the whole part, in sRGB from 0 to 1.
    Color([f64; 3]),
    /// Another value for one of its [`Session::numbers`].
    Number { index: usize, value: f64 },
}

/// A script with one part changed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Edited {
    pub script: String,
    /// The other parts and copies that look different or are in another place now, because the script
    /// makes them from this part or from the same variable.
    pub also: Vec<String>,
}

/// A number that a person can change to shape a part.
#[derive(Debug, Clone, PartialEq)]
pub struct Number {
    /// The operation that takes it, such as `cyl`
    pub operation: String,
    /// Its argument, such as `h` or `at x`. Empty when the place alone does not say it.
    pub argument: String,
    pub value: f64,
    /// The variable that has the number, when the operation takes it from one
    pub variable: Option<String>,
    /// Whether the operation refuses a fraction
    pub whole: bool,
    /// The limits that the operation has, when the table knows them. A size has to be above its 0.
    pub min: Option<f64>,
    pub max: Option<f64>,
    /// Where the number is written
    pub span: Span,
}

/// What the scene knows about a part before it changes.
struct Place {
    middle: [f64; 3],
    /// The point of `| pivot((x, y, z))`
    pivot: Option<[f64; 3]>,
}

impl Place {
    fn of(mesh: &PolyMesh) -> Self {
        let pivot = match mesh.pivot {
            Some(Pivot::Point(point)) => Some(point),
            _ => None,
        };
        Self { middle: mesh.middle().to_array(), pivot }
    }
}

/// How many statements can stop before nothing is known about the others.
const MAX_BROKEN: usize = 16;

/// What a script makes without the statements that stop it.
struct Working {
    /// The script, with blanks where a line is not finished
    tree: Script,
    scene: Scene,
    /// Where the statement starts that made `result`, the part without a name
    result: Option<usize>,
    /// Where each statement starts that stops the script, and why it does
    broken: Vec<(usize, String)>,
}

impl Working {
    /// The last statement that makes the part. `script` has the lines that are not finished too.
    fn statement_of(&self, script: &str, part: &str) -> Result<&Statement, String> {
        let mut statements = self.tree.statements.iter();
        let named = |statement: &&Statement| matches!(&statement.kind, StatementKind::Assign { name, .. } if name == part);
        let found = match statements.clone().rfind(named) {
            // A part without a name is `result`, and only a run can tell which line made a part.
            None if part == "result" => statements.find(|statement| Some(statement.span.start) == self.result),
            found => found,
        };
        // `legs = inst(...)` gives the number of copies.
        let is_copies = |statement: &&Statement| find_call(&self.tree, COPIES).any(|(known, _)| known == *statement);
        found.filter(|statement| !is_copies(statement)).ok_or_else(|| {
            let is_its_line = |start: usize| script[start..].strip_prefix(part).is_some_and(|rest| rest.trim_start().starts_with('='));
            match self.broken.iter().find(|(start, _)| is_its_line(*start)) {
                Some((_, error)) => error.clone(),
                None => origin(&self.tree, part, self.scene.set_of_copy(part)),
            }
        })
    }
}

impl Session {
    /// The script with one part changed. The error says why this script cannot make the change.
    /// The scene of now stays as it is.
    ///
    /// A line that does not work yet, because someone is writing it, stops only the parts that need it.
    pub fn edit(&mut self, script: &str, part: &str, change: &Change) -> Result<Edited, String> {
        check(change)?;
        let before = self.run_what_works(script)?;
        let statement = before.statement_of(script, part)?;
        let own_error = before.broken.iter().find(|(start, _)| *start == statement.span.start);
        if let (Some((_, error)), false) = (own_error, matches!(change, Change::Number { .. })) {
            return Err(error.clone());
        }
        let mesh = before.scene.get_part(part).ok();
        let steps = Steps::of(&before.tree, statement, mesh.map(|mesh| Place::of(mesh)));
        let edits = match change {
            Change::Move(by) => steps.moved(*by),
            Change::Rotate { degrees, around } => steps.turned(*degrees, *around)?,
            Change::Scale { factors, around } => steps.scaled(*factors, *around)?,
            Change::Color(color) => steps.painted(*color, false),
            Change::Number { index, value } => {
                let mut found = numbers_of(&before.tree, statement);
                if *index >= found.len() {
                    return Err(format!("'{part}' has {} numbers, and there is no number {index}", found.len()));
                }
                let number = found.swap_remove(*index);
                match written(number.value) == written(*value) {
                    true => Vec::new(),
                    false => vec![Edit::replace(number.span, written(*value))],
                }
            }
        };
        if edits.is_empty() {
            return Ok(Edited { script: script.to_string(), also: Vec::new() });
        }
        let mut changed = apply(script, edits)?;
        let mut after = self.run_changed(&changed, &before, statement, part)?;
        if let Change::Color(color) = change {
            // A part that it is made of, or a `def`, can bring colours for the corners.
            if after.get_part(part).is_ok_and(|mesh| has_colored_corners(mesh)) {
                changed = apply(script, steps.painted(*color, true))?;
                after = self.run_changed(&changed, &before, statement, part)?;
            }
        }
        let mut also = changed_nodes(&before.scene, &after);
        let took = match change {
            Change::Color(color) => after.get_part(part).map_or(true, |mesh| is_painted(mesh, *color)),
            Change::Number { .. } => true,
            _ => mesh.is_none() || also.iter().any(|name| name == part),
        };
        if !took {
            return Err(remade(&before.tree, statement, part));
        }
        also.retain(|name| name != part);
        Ok(Edited { script: changed, also })
    }

    /// The numbers that shape a part, in the order of the text.
    pub fn numbers(&mut self, script: &str, part: &str) -> Result<Vec<Number>, String> {
        let known = self.run_what_works(script)?;
        Ok(numbers_of(&known.tree, known.statement_of(script, part)?))
    }

    /// Runs a script without the statements that stop it. Everything else keeps its place in the text.
    fn run_what_works(&mut self, script: &str) -> Result<Working, String> {
        let (mut text, mut broken) = without_unfinished(script)?;
        let tree = read(&text)?;
        loop {
            let error = match self.scene_of(&text) {
                Ok((scene, result)) => return Ok(Working { tree, scene, result, broken }),
                Err(error) => error,
            };
            let line = line_of(&error).filter(|_| broken.len() < MAX_BROKEN).ok_or(&error)?;
            let is_known = |statement: &&Statement| broken.iter().any(|(start, _)| *start == statement.span.start);
            match tree.statements.iter().rfind(|statement| statement.line <= line) {
                Some(statement) if !is_known(&statement) => {
                    blank(&mut text, statement.span);
                    broken.push((statement.span.start, error));
                }
                _ => return Err(error),
            }
        }
    }

    /// The scene of the changed script. It stops nowhere that the script did not stop before.
    fn run_changed(&mut self, changed: &str, before: &Working, statement: &Statement, part: &str) -> Result<Scene, String> {
        let after = self.run_what_works(changed)?;
        // A statement before the change starts where it did, and one after it is as far from the end.
        let is_known = |start: usize| {
            let from_end = changed.len() - start;
            before.broken.iter().filter(|(old, _)| *old != statement.span.start).any(|(old, _)| *old == start || before.tree.source.len() - old == from_end)
        };
        match after.broken.into_iter().find(|(start, _)| !is_known(*start)) {
            None => Ok(after.scene),
            Some((_, error)) if before.scene.get_part(part).is_ok() => Err(format!("the script would stop with this change: {error}")),
            Some((_, error)) => Err(format!("'{part}' is not a part of the scene: {error}")),
        }
    }
}

fn check(change: &Change) -> Result<(), String> {
    let finite = |values: &[f64]| match values.iter().all(|value| value.is_finite()) {
        true => Ok(()),
        false => Err("a change needs finite numbers".to_string()),
    };
    match change {
        Change::Move(by) => finite(by),
        Change::Rotate { degrees, around } => finite(degrees).and(finite(&around.unwrap_or_default())),
        Change::Scale { factors, around } => {
            finite(factors).and(finite(&around.unwrap_or_default()))?;
            if factors.contains(&0.0) {
                return Err("a size of 0 leaves nothing of the part".to_string());
            }
            Ok(())
        }
        Change::Color(color) if color.iter().all(|channel| (0.0..=1.0).contains(channel)) => Ok(()),
        Change::Color(_) => Err("a colour is three numbers from 0 to 1".to_string()),
        Change::Number { value, .. } => finite(&[*value]),
    }
}

/// Whether every face has a material of this colour.
fn is_painted(mesh: &PolyMesh, color: [f64; 3]) -> bool {
    let has_it = |channels: &[f32]| channels.iter().zip(color).all(|(channel, wanted)| (f64::from(*channel) - wanted).abs() < 1e-6);
    mesh.faces.iter().all(|face| mesh.materials.get(usize::from(face.mat_id)).is_some_and(|material| has_it(&material.color[..3])))
}

/// Whether a corner has a colour of its own, which multiplies the one of the material.
fn has_colored_corners(mesh: &PolyMesh) -> bool {
    mesh.faces.iter().flat_map(|face| &face.colors).any(|[r, g, b, _]| r.min(*g).min(*b) < 1.0)
}

const COPIES: &[&str] = &["inst", "instance"];

/// The statements that are one of these calls, also when the result gets a name.
fn find_call<'a>(tree: &'a Script, names: &'a [&str]) -> impl Iterator<Item = (&'a Statement, &'a Call)> {
    tree.statements.iter().filter_map(move |statement| {
        let (StatementKind::Expression(value) | StatementKind::Assign { value, .. }) = &statement.kind else { return None };
        match &value.kind {
            ExprKind::Call(call) if names.contains(&call.name.as_str()) => Some((statement, call)),
            _ => None,
        }
    })
}

/// Why the part stayed as it was when its statement changed.
fn remade(tree: &Script, statement: &Statement, part: &str) -> String {
    let after = find_call(tree, &["include", "load_scene", "rollback", "undo"]).filter(|(other, _)| other.span.start > statement.span.start);
    match after.last() {
        Some((_, call)) => format!("'{part}' would stay as it is, because the `{}(...)` of line {} makes it again", call.name, call.line),
        None => format!("'{part}' would stay as it is, because its statement does not decide this"),
    }
}

/// Why no statement makes the part, for a person who sees it on the screen. `set` is the name of the
/// copies that it is one of.
fn origin(tree: &Script, part: &str, set: Option<&str>) -> String {
    let texts = |call: &Call| -> Vec<String> {
        let text = |argument: &Argument| match &argument.value.kind {
            ExprKind::Text(text) | ExprKind::Name(text) => Some(text.clone()),
            _ => None,
        };
        call.arguments.iter().filter_map(text).collect()
    };
    // The copies of `_leg` are `leg_0` and `leg_1`.
    let is_it = |name: &str| name.trim_start_matches('_') == set.unwrap_or(part);
    let copies = find_call(tree, COPIES).find(|(statement, call)| {
        matches!(&statement.kind, StatementKind::Assign { name, .. } if is_it(name)) || texts(call).iter().any(|text| is_it(text))
    });
    if let Some((_, call)) = copies {
        return format!("no statement makes '{part}': it has the copies of the `inst(...)` of line {}. Change that call, or the part that it copies", call.line);
    }
    let files: Vec<String> = find_call(tree, &["include", "load_scene"]).flat_map(|(_, call)| texts(call)).collect();
    match files.is_empty() {
        true => format!("no statement makes '{part}'"),
        false => format!("no statement makes '{part}' in this script. Look for it in {}", files.join(", ")),
    }
}

/// A number that is written as one, with its sign.
fn number(value: &Expr) -> Option<f64> {
    match &value.kind {
        ExprKind::Number(number) => Some(*number),
        ExprKind::Negative(value) => match value.kind {
            ExprKind::Number(number) => Some(-number),
            _ => None,
        },
        _ => None,
    }
}
