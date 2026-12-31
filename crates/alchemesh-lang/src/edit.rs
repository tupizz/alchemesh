//! Changes a part by changing the text of its statement, and leaves every other character as it is.
//!
//! The tree says where each value is, so nothing here searches the text. A gesture goes into the step
//! that already does the same thing, as a person would write it: ten moves are one `| move(...)`.
//! A set of copies changes like a part, with the steps after its `inst(...)`.
//!
//! The new script runs before anyone gets it. That is how the answer knows that it still works, that
//! the part did change, and which other parts changed with it. The session keeps those results, so the
//! run that shows the new script calculates nothing again.

mod aim;
mod numbers;
mod person;
mod steps;
mod text;

use crate::live::{Makers, Session};
use crate::syntax::read;
use crate::syntax::tree::{Argument, Call, Expr, ExprKind, Script, Span, Statement, StatementKind};
use alchemesh_core::math::Vec3;
use alchemesh_core::scene::SceneInstance;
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
    /// The point that a joint looks at or reaches. The name of the part is the one of the joint. A variable
    /// with the three numbers gets the new ones, so what else is at that point goes there too.
    Target([f64; 3]),
    /// Whether only the text can give a joint another target.
    Lock(bool),
    /// Where a person has a hand, a foot, the hips or the head, by the name of its argument in `person(...)`.
    Point { part: String, at: [f64; 3] },
}

/// A script with one part changed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Edited {
    pub script: String,
    /// The other parts and copies that look different or are in another place now, because the script
    /// makes them from this part or from the same variable.
    pub also: Vec<String>,
    /// Someone cannot reach so far. The script has the place where they stop.
    pub is_far: bool,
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

    /// The middle of all the copies, in which a large one counts for more.
    fn of_copies(copies: &[SceneInstance]) -> Option<Self> {
        let middle = copies.first()?.mesh.middle();
        let sizes = copies.iter().map(|copy| copy.trs.scale.iter().product::<f64>());
        let sum = copies.iter().zip(sizes.clone()).fold(Vec3::ZERO, |sum, (copy, size)| sum + copy.trs.apply_point(middle) * size);
        Some(Self { middle: (sum * (1.0 / sizes.sum::<f64>())).to_array(), pivot: None })
    }
}

/// How many statements can stop before nothing is known about the others.
const MAX_BROKEN: usize = 16;

/// What a script makes without the statements that stop it.
struct Working {
    /// The script, with blanks where a line is not finished
    tree: Script,
    scene: Scene,
    makers: Makers,
    /// Where each statement starts that stops the script, and why it does
    broken: Vec<(usize, String)>,
}

/// The text to change.
struct Target<'a> {
    statement: &'a Statement,
    value: &'a Expr,
    /// The set of copies that the statement makes, when that is what changes
    set: Option<&'a str>,
}

impl Working {
    /// The last statement that makes a part or a set of copies. `script` has the lines that are not
    /// finished too.
    fn target_of(&self, script: &str, part: &str) -> Result<Target<'_>, String> {
        let starts_at = |start: usize| self.tree.statements.iter().find(|statement| statement.span.start == start);
        let named = |statement: &&Statement| matches!(&statement.kind, StatementKind::Assign { name, .. } if name == part);
        let assigned = self.tree.statements.iter().rfind(named);
        // The scene shows the name of the set, and `legs = inst(...)` has one in the text too.
        let is_part = self.scene.find_part(part).is_some();
        let sets = || self.makers.sets.iter().filter(|_| !is_part);
        let is_its_set = |(_, start): &&(String, usize)| assigned.is_some_and(|statement| statement.span.start == *start);
        let set = sets().find(|(set, _)| set == part).or_else(|| sets().find(is_its_set));
        let found = match (set, assigned) {
            (Some((_, start)), _) => starts_at(*start),
            // A part without a name is `result`, and only a run can tell which line made a part.
            (None, None) if part == "result" => self.makers.result.and_then(starts_at),
            (None, assigned) => assigned,
        };
        let Some(statement) = found else {
            let is_its_line = |start: usize| {
                let line = script[start..].lines().next().unwrap_or_default();
                line.strip_prefix(part).is_some_and(|rest| rest.trim_start().starts_with('=')) || copies_in(line).any(|name| is_copy_of(part, name))
            };
            return Err(match self.broken.iter().find(|(start, _)| is_its_line(*start)) {
                Some((_, error)) => error.clone(),
                None => self.origin(part),
            });
        };
        let (StatementKind::Assign { value, .. } | StatementKind::Expression(value)) = &statement.kind else { return Err(self.origin(part)) };
        let sets = self.makers.sets.iter().filter(|(_, start)| *start == statement.span.start).count();
        match set {
            Some((set, _)) if sets > 1 => {
                Err(format!("line {} makes {sets} sets of copies, so '{set}' has no text of its own. Give each set its own `inst(...)` line", statement.line))
            }
            _ => Ok(Target { statement, value, set: set.map(|(set, _)| set.as_str()) }),
        }
    }

    /// Why no statement makes the part, for a person who sees it on the screen.
    fn origin(&self, part: &str) -> String {
        if let Some(set) = self.scene.set_of_copy(part).filter(|set| *set != part) {
            let number = part.strip_prefix(set).map_or("0", |number| number.trim_start_matches('_'));
            let line = self.makers.sets.iter().find(|(name, _)| name == set).and_then(|(_, start)| self.tree.statements.iter().find(|statement| statement.span.start == *start));
            let line = line.map_or(String::new(), |statement| format!(" of line {}", statement.line));
            return match self.scene.find_part(set).is_some() {
                false => format!("'{part}' is one of the copies in '{set}'{line}. Change '{set}', or end that line with | change({number}, move=(1, 0, 0))"),
                true => format!("'{part}' is one of the copies in '{set}'{line}, which has the name of a part. Give the copies another one, such as name=\"{set}_copies\""),
            };
        }
        // A line that stops the script made no copies.
        let stopped = find_call(&self.tree, COPIES).filter(|(_, call)| texts(call).iter().any(|text| is_copy_of(part, text)));
        let error = |(statement, _): (&Statement, &Call)| self.broken.iter().find(|(start, _)| *start == statement.span.start);
        if let Some((_, error)) = stopped.filter_map(error).next() {
            return error.clone();
        }
        let files: Vec<String> = find_call(&self.tree, &["include", "load_scene"]).flat_map(|(_, call)| texts(call)).collect();
        match files.is_empty() {
            true => format!("no statement makes '{part}'"),
            false => format!("no statement makes '{part}' in this script. Look for it in {}", files.join(", ")),
        }
    }
}

impl Session {
    /// The script with one part changed, or one set of copies: `part` is the name of either. The error says why this script cannot make the change.
    /// The scene of now stays as it is.
    ///
    /// A line that does not work yet, because someone is writing it, stops only the parts that need it.
    pub fn edit(&mut self, script: &str, part: &str, change: &Change) -> Result<Edited, String> {
        check(change)?;
        if let Change::Target(_) | Change::Lock(_) = change {
            return self.edit_aim(script, part, change);
        }
        if let Change::Point { part: limb, at } = change {
            return self.edit_point(script, part, limb, *at);
        }
        let before = self.run_what_works(script)?;
        let Target { statement, value, set } = before.target_of(script, part)?;
        let own_error = before.broken.iter().find(|(start, _)| *start == statement.span.start);
        if let (Some((_, error)), false) = (own_error, matches!(change, Change::Number { .. })) {
            return Err(error.clone());
        }
        let mesh = before.scene.find_part(part);
        let place = match set {
            Some(set) => Place::of_copies(before.scene.copies(set)),
            None => mesh.map(|mesh| Place::of(mesh)),
        };
        let steps = Steps::of(&before.tree, value, place);
        let paint = |color: [f64; 3], over_corners: bool| match set {
            Some(set) => painted_copies(&before.tree, steps.input(), set, color, over_corners),
            None => Ok(steps.painted(color, over_corners)),
        };
        let edits = match change {
            Change::Target(_) | Change::Lock(_) | Change::Point { .. } => Vec::new(),
            Change::Move(by) => steps.moved(*by),
            Change::Rotate { degrees, around } => steps.turned(*degrees, *around)?,
            Change::Scale { factors, around } => steps.scaled(*factors, *around)?,
            Change::Color(color) => paint(*color, false)?,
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
            return Ok(Edited { script: script.to_string(), also: Vec::new(), is_far: false });
        }
        let mut changed = apply(script, edits)?;
        let mut after = self.run_changed(&changed, &before, statement, part)?;
        if let Change::Color(color) = change {
            // A part that it is made of, or a `def`, can bring colours for the corners.
            if shown(&after, part, set).is_some_and(has_colored_corners) {
                changed = apply(script, paint(*color, true)?)?;
                after = self.run_changed(&changed, &before, statement, part)?;
            }
        }
        let mut also = changed_nodes(&before.scene, &after);
        let is_it = |name: &str| match set {
            // Another number can make more copies, or fewer.
            Some(set) => [&before.scene, &after].iter().any(|scene| scene.copies(set).iter().any(|copy| copy.name == name)),
            None => name == part,
        };
        let took = match change {
            Change::Color(color) => shown(&after, part, set).is_none_or(|mesh| is_painted(mesh, *color)),
            Change::Number { .. } => true,
            _ => (mesh.is_none() && set.is_none()) || also.iter().any(|name| is_it(name)),
        };
        if !took {
            return Err(remade(&before.tree, statement, part));
        }
        also.retain(|name| !is_it(name));
        Ok(Edited { script: changed, also, is_far: false })
    }

    /// The numbers that shape a part or a set of copies, in the order of the text.
    pub fn numbers(&mut self, script: &str, part: &str) -> Result<Vec<Number>, String> {
        let known = self.run_what_works(script)?;
        Ok(numbers_of(&known.tree, known.target_of(script, part)?.statement))
    }

    /// Runs a script without the statements that stop it. Everything else keeps its place in the text.
    fn run_what_works(&mut self, script: &str) -> Result<Working, String> {
        let (mut text, mut broken) = without_unfinished(script)?;
        let tree = read(&text)?;
        loop {
            let error = match self.scene_of(&text) {
                Ok((scene, makers)) => return Ok(Working { tree, scene, makers, broken }),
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
            Some((_, error)) if before.scene.find_part(part).is_some() || before.scene.target_of(part).is_some() || before.makers.sets.iter().any(|(_, start)| *start == statement.span.start) => Err(format!("the script would stop with this change: {error}")),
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
        Change::Target(at) | Change::Point { at, .. } => finite(at),
        Change::Lock(_) => Ok(()),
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

/// The words of an `inst(...)` that is not finished, so that nothing can read it.
fn copies_in(line: &str) -> impl Iterator<Item = &str> {
    let inside = COPIES.iter().find_map(|name| line.strip_prefix(name)).filter(|rest| rest.trim_start().starts_with('('));
    inside.unwrap_or_default().split(|letter: char| !letter.is_alphanumeric() && letter != '_').filter(|word| !word.is_empty())
}

/// The copies of `_leg` are `leg_0` and `leg_1`, and the set is `leg`.
fn is_copy_of(name: &str, part: &str) -> bool {
    name.strip_prefix(part.trim_start_matches('_')).is_some_and(|rest| {
        rest.is_empty() || rest.strip_prefix('_').is_some_and(|index| !index.is_empty() && index.bytes().all(|digit| digit.is_ascii_digit()))
    })
}

/// The statements that are one of these calls, also when the result gets a name or steps.
fn find_call<'a>(tree: &'a Script, names: &'a [&str]) -> impl Iterator<Item = (&'a Statement, &'a Call)> {
    tree.statements.iter().filter_map(move |statement| {
        let (StatementKind::Expression(value) | StatementKind::Assign { value, .. }) = &statement.kind else { return None };
        match &Steps::of(tree, value, None).input().kind {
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

/// The texts and names that a call gets.
fn texts(call: &Call) -> Vec<String> {
    let text = |argument: &Argument| match &argument.value.kind {
        ExprKind::Text(text) | ExprKind::Name(text) => Some(text.clone()),
        _ => None,
    };
    call.arguments.iter().filter_map(text).collect()
}

/// What a person sees of the part, or of each copy in the set.
fn shown<'a>(scene: &'a Scene, part: &str, set: Option<&str>) -> Option<&'a PolyMesh> {
    match set {
        Some(set) => scene.copies(set).first().map(|copy| &*copy.mesh),
        None => scene.find_part(part).map(|mesh| &**mesh),
    }
}

/// A set has the colour of the part that it copies. Only this set gets the new one, so it goes into the
/// call: `inst(_leg | color(...), at=...)`.
fn painted_copies(tree: &Script, value: &Expr, set: &str, color: [f64; 3], over_corners: bool) -> Result<Vec<Edit>, String> {
    let copies = match &value.kind {
        ExprKind::Call(call) if COPIES.contains(&call.name.as_str()) => Some(call),
        _ => None,
    };
    let is_part = |argument: &&Argument| argument.name.as_deref().is_none_or(|name| matches!(name, "part" | "mesh" | "proto"));
    let Some((call, part)) = copies.and_then(|call| Some((call, call.arguments.iter().find(is_part)?))) else {
        return Err(format!("the text here does not say which part '{set}' copies. Change the colour of that part"));
    };
    let mut edits = Steps::of(tree, &part.value, None).painted(color, over_corners);
    // Without `name=` the set has the name that is written there, and that is no longer alone.
    let has_name = call.arguments.iter().any(|argument| argument.name.as_deref() == Some("name"));
    if let (ExprKind::Name(_), false, Some(last)) = (&part.value.kind, has_name, call.arguments.last()) {
        edits.push(Edit::insert(last.span.end, format!(", name=\"{set}\"")));
    }
    Ok(edits)
}

/// The statement that gives a variable its value for what the script does at `before`, and that value.
fn variable<'a>(script: &'a Script, name: &str, before: usize) -> Option<(&'a Statement, &'a Expr)> {
    let earlier = script.statements.iter().filter(|statement| statement.span.start < before);
    earlier.rev().find_map(|statement| match &statement.kind {
        StatementKind::Assign { name: assigned, value } if assigned == name => Some((statement, value)),
        _ => None,
    })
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
