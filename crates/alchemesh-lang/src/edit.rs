//! Changes a part by changing the text of its statement, and leaves every other character as it is.
//!
//! The tree says where each value is, so nothing here searches the text. A gesture goes into the step
//! that already does the same thing, as a person would write it: ten moves are one `| move(...)`.

use crate::operations;
use crate::syntax::read;
use crate::syntax::tree::{Arithmetic, Call, Expr, ExprKind, Script, Span, Statement, StatementKind, Term};
use alchemesh_core::math::Vec3;

/// What to change in a part. Points and distances are in the unit of the script.
#[derive(Debug, Clone, PartialEq)]
pub enum Change {
    /// Moves it by this much.
    Move([f64; 3]),
    /// Turns it around X, then Y, then Z, as `rot(x, y, z)` does, but around a point.
    Rotate { degrees: [f64; 3], around: [f64; 3] },
    /// Makes it larger or smaller away from a point.
    Scale { factors: [f64; 3], around: [f64; 3] },
    /// The colour of the whole part, in sRGB from 0 to 1.
    Color([f64; 3]),
    /// Another value for one of its [`numbers`].
    Number { index: usize, value: f64 },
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
    /// Where the number is written
    pub span: Span,
}

/// The new script. The error says why this script cannot make the change.
pub fn edit(script: &str, part: &str, change: &Change) -> Result<String, String> {
    check(change)?;
    let read_script = read(script)?;
    let statement = statement_of(&read_script, part)?;
    let steps = Steps::of(&read_script, statement);
    let edits = match change {
        Change::Move(by) => steps.moved(*by),
        Change::Rotate { degrees, around } => steps.turned(*degrees, *around),
        Change::Scale { factors, around } => steps.scaled(*factors, *around),
        Change::Color(color) => steps.painted(*color),
        Change::Number { index, value } => {
            let mut found = numbers_of(&read_script, statement);
            if *index >= found.len() {
                return Err(format!("'{part}' has {} numbers, and there is no number {index}", found.len()));
            }
            vec![Edit::replace(found.swap_remove(*index).span, written(*value))]
        }
    };
    let changed = apply(script, edits);
    read(&changed).map_err(|error| format!("this change does not fit in the statement of '{part}': {error}"))?;
    Ok(changed)
}

/// The numbers that shape a part, in the order of the text.
pub fn numbers(script: &str, part: &str) -> Result<Vec<Number>, String> {
    let script = read(script)?;
    let statement = statement_of(&script, part)?;
    Ok(numbers_of(&script, statement))
}

fn check(change: &Change) -> Result<(), String> {
    let finite = |values: &[f64]| match values.iter().all(|value| value.is_finite()) {
        true => Ok(()),
        false => Err("a change needs finite numbers".to_string()),
    };
    match change {
        Change::Move(by) => finite(by),
        Change::Rotate { degrees, around } => finite(degrees).and(finite(around)),
        Change::Scale { factors, around } => {
            finite(factors).and(finite(around))?;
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

// ---------------------------------------------------------------------------------------------
// Finding
// ---------------------------------------------------------------------------------------------

/// The last statement that makes the part.
fn statement_of<'a>(script: &'a Script, part: &str) -> Result<&'a Statement, String> {
    let named = |statement: &&Statement| matches!(&statement.kind, StatementKind::Assign { name, .. } if name == part);
    // A part without a name is `result`.
    let alone = |statement: &&Statement| part == "result" && matches!(&statement.kind, StatementKind::Expression(value) if makes_a_part(value));
    let mut statements = script.statements.iter();
    statements.clone().rfind(named).or_else(|| statements.find(alone)).ok_or_else(|| origin(script, part))
}

fn makes_a_part(value: &Expr) -> bool {
    match &value.kind {
        ExprKind::Pipe { .. } | ExprKind::Conditional { .. } => true,
        ExprKind::Call(call) => !matches!(
            call.name.as_str(),
            "units" | "unit" | "chord_tol" | "del" | "remove" | "checkpoint" | "rollback" | "undo" | "include"
                | "load_scene" | "group" | "inst" | "instance" | "camera" | "light" | "sun"
        ),
        _ => false,
    }
}

/// Why no statement makes the part, for a person who sees it on the screen.
fn origin(script: &Script, part: &str) -> String {
    let texts = |call: &Call| -> Vec<String> {
        let text = |argument: &crate::syntax::tree::Argument| match &argument.value.kind {
            ExprKind::Text(text) | ExprKind::Name(text) => Some(text.clone()),
            _ => None,
        };
        call.arguments.iter().filter_map(text).collect()
    };
    let calls = script.statements.iter().filter_map(|statement| match &statement.kind {
        StatementKind::Expression(Expr { kind: ExprKind::Call(call), .. }) => Some(call),
        StatementKind::Assign { value: Expr { kind: ExprKind::Call(call), .. }, .. } => Some(call),
        _ => None,
    });
    let mut files = Vec::new();
    for call in calls {
        match call.name.as_str() {
            "inst" | "instance" if texts(call).iter().any(|text| text == part) => {
                return format!("no statement makes '{part}': it has the copies of the `inst(...)` of line {}. Change that call, or the part that it copies", call.line);
            }
            "include" | "load_scene" => files.extend(texts(call)),
            _ => {}
        }
    }
    match files.is_empty() {
        true => format!("no statement makes '{part}'"),
        false => format!("no statement makes '{part}' in this script. Look for it in {}", files.join(", ")),
    }
}

// ---------------------------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------------------------

struct Edit {
    span: Span,
    text: String,
}

impl Edit {
    fn replace(span: Span, text: impl Into<String>) -> Self {
        Self { span, text: text.into() }
    }

    fn insert(at: usize, text: impl Into<String>) -> Self {
        Self::replace(Span { start: at, end: at }, text)
    }
}

/// No two edits touch the same bytes. Of two that start in one place, the first one is an insertion.
fn apply(script: &str, mut edits: Vec<Edit>) -> String {
    edits.sort_by_key(|edit| edit.span.start);
    let mut text = script.to_string();
    for edit in edits.iter().rev() {
        text.replace_range(edit.span.start..edit.span.end, &edit.text);
    }
    text
}

/// A number without the noise of floating point: `0.1 + 0.2` is `0.3`.
fn written(value: f64) -> String {
    let clean: f64 = format!("{value:.11e}").parse().unwrap_or(value);
    if clean.abs() < 1e-12 {
        return "0".to_string();
    }
    clean.to_string()
}

fn list(values: &[f64]) -> String {
    values.iter().map(|value| written(*value)).collect::<Vec<_>>().join(", ")
}

/// A result of sines and cosines, without the digits that they get wrong. `size` is the length or the
/// angle that they worked on.
fn settled(value: f64, size: f64) -> f64 {
    if size == 0.0 {
        return value;
    }
    let digits = 10f64.powi(7 - size.abs().log10().floor() as i32);
    (value * digits).round() / digits
}

// ---------------------------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------------------------

/// `input | step | step`, with the steps inside brackets too, as in `(input | step) | step`.
struct Steps<'a> {
    source: &'a str,
    input: &'a Expr,
    steps: Vec<&'a Call>,
}

/// A `move`, `rot` or `scale` with plain numbers, and its index in the steps.
#[derive(Clone, Copy)]
struct Plain {
    index: usize,
    values: [f64; 3],
}

/// What a turn or a size changes in the steps before the last `move`.
enum Shape {
    /// The step that is there
    Here(Vec<Edit>),
    /// A step to add
    New(String),
}

impl<'a> Steps<'a> {
    fn of(script: &'a Script, statement: &'a Statement) -> Self {
        let mut input = match &statement.kind {
            StatementKind::Assign { value, .. } | StatementKind::Expression(value) => value,
            other => unreachable!("{other:?} makes no part"),
        };
        let mut steps = Vec::new();
        while let ExprKind::Pipe { input: inner, operations } = &input.kind {
            steps.splice(0..0, operations);
            input = inner;
        }
        Self { source: &script.source, input, steps }
    }

    fn text(&self, start: usize, end: usize) -> &'a str {
        &self.source[start..end]
    }

    /// Where what comes before the step ends.
    fn end_before(&self, index: usize) -> usize {
        match index {
            0 => self.input.span.end,
            _ => self.steps[index - 1].span.end,
        }
    }

    /// How many steps a new place, turn or size has to come after. The other ones do not depend on it,
    /// but the colour of some faces does, because `faces=top` looks for the top.
    fn end_of_shape(&self) -> usize {
        let neutral = |step: &&Call| {
            matches!(step.name.as_str(), "mat" | "material" | "color" | "smooth" | "flat" | "group" | "intent") && !paints_some_faces(step)
        };
        self.steps.len() - self.steps.iter().rev().take_while(|step| neutral(step)).count()
    }

    /// The last of the first `end` steps, when it has one of these names and only plain numbers.
    fn plain(&self, end: usize, names: &[&str]) -> Option<Plain> {
        let index = end.checked_sub(1)?;
        let step = self.steps[index];
        if !names.contains(&step.name.as_str()) {
            return None;
        }
        let given = values_of(step)?.iter().map(|value| number(value)).collect::<Option<Vec<f64>>>()?;
        let is_scale = names == SCALE;
        let first = *given.first()?;
        let second = given.get(1).copied().unwrap_or(if is_scale { first } else { 0.0 });
        let third = given.get(2).copied().unwrap_or(if is_scale { second } else { 0.0 });
        Some(Plain { index, values: [first, second, third] })
    }

    /// Puts steps after the first `index` ones, each on its own line if the others have theirs.
    fn insert(&self, index: usize, texts: &[String]) -> Edit {
        let at = self.end_before(index);
        let Some(line) = self.start_of_lines() else {
            let added: String = texts.iter().map(|text| format!(" | {text}")).collect();
            if index == 0 && needs_brackets(self.input) {
                let input = self.text(self.input.span.start, at);
                return Edit::replace(self.input.span, format!("({input}){added}"));
            }
            return Edit::insert(at, added);
        };
        // The comment at the end of a line belongs to its step.
        let rest = &self.source[at..];
        let blank = rest.len() - rest.trim_start_matches([' ', '\t']).len();
        let comment = match rest[blank..].starts_with('#') {
            true => rest.find('\n').unwrap_or(rest.len()),
            false => 0,
        };
        Edit::insert(at + comment, texts.iter().map(|text| format!("{line}| {text}")).collect::<String>())
    }

    /// The end of line and the blanks before the first `|`, when it starts a line.
    fn start_of_lines(&self) -> Option<&'a str> {
        let first = self.steps.first()?;
        let pipe = self.blank_before(self.input.span.end, first.span.start);
        self.text(pipe.start, pipe.end).starts_with('\n').then(|| self.text(pipe.start, pipe.end))
    }

    /// The blanks before the `|` between two places, from the end of the line above when there is one.
    fn blank_before(&self, start: usize, end: usize) -> Span {
        let mut pipe = start;
        let mut in_comment = false;
        for (at, c) in self.text(start, end).char_indices() {
            match c {
                '#' => in_comment = true,
                '\n' => in_comment = false,
                '|' if !in_comment => pipe = start + at,
                _ => {}
            }
        }
        let before = self.text(start, pipe);
        let kept = before.trim_end_matches([' ', '\t']);
        Span { start: start + kept.strip_suffix('\n').unwrap_or(kept).len(), end: pipe }
    }

    fn remove(&self, index: usize) -> Edit {
        let step = self.steps[index].span;
        Edit::replace(Span { start: self.blank_before(self.end_before(index), step.start).start, end: step.end }, "")
    }

    /// Writes other numbers in a step, and touches only the ones that change.
    fn set(&self, plain: Plain, new: [f64; 3]) -> Vec<Edit> {
        let values = values_of(self.steps[plain.index]).unwrap_or_default();
        if values.len() == 3 {
            let pairs = values.iter().zip(plain.values.iter().zip(new));
            let changed = pairs.filter(|(_, (old, new))| written(**old) != written(*new));
            return changed.map(|(value, (_, new))| Edit::replace(value.span, written(new))).collect();
        }
        let is_scale = SCALE.contains(&self.steps[plain.index].name.as_str());
        let text = if is_scale { size(new) } else { list(&new) };
        vec![Edit::replace(Span { start: values[0].span.start, end: values[values.len() - 1].span.end }, text)]
    }

    // -----------------------------------------------------------------------------------------
    // Gestures
    // -----------------------------------------------------------------------------------------

    fn moved(&self, by: [f64; 3]) -> Vec<Edit> {
        if by == [0.0; 3] {
            return Vec::new();
        }
        let end = self.end_of_shape();
        let last = end.checked_sub(1).map(|index| self.steps[index]).filter(|step| MOVE.contains(&step.name.as_str()));
        let Some(values) = last.and_then(values_of) else {
            return vec![self.insert(end, &[format!("move({})", list(&by))])];
        };
        let mut edits: Vec<Edit> =
            values.iter().zip(by).filter(|(_, by)| *by != 0.0).map(|(value, by)| self.plus(value, by)).collect();
        if by[values.len()..].iter().any(|by| *by != 0.0) {
            edits.push(Edit::insert(values[values.len() - 1].span.end, format!(", {}", list(&by[values.len()..]))));
            // The last value can also change, and two edits cannot meet.
            if let [.., value, added] = edits.as_mut_slice() {
                if value.span.end == added.span.start {
                    value.text.push_str(&added.text);
                    edits.pop();
                }
            }
        }
        edits
    }

    /// `reach + 20` and 5 are `reach + 25`.
    fn plus(&self, value: &Expr, by: f64) -> Edit {
        if let Some(number) = number(value) {
            return Edit::replace(value.span, written(number + by));
        }
        let term = |by: f64| format!(" {} {}", if by < 0.0 { '-' } else { '+' }, written(by.abs()));
        if let ExprKind::Arithmetic { first, rest } = &value.kind {
            if let Some(Term { sign, value: last, .. }) = rest.last() {
                let sign = match sign {
                    Arithmetic::Add => 1.0,
                    Arithmetic::Subtract => -1.0,
                    _ => 0.0,
                };
                if let (Some(number), true) = (number(last), sign != 0.0) {
                    let before = rest.iter().rev().nth(1).map_or(&**first, |term| &term.value);
                    let total = sign * number + by;
                    let text = if written(total) == "0" { String::new() } else { term(total) };
                    return Edit::replace(Span { start: before.span.end, end: last.span.end }, text);
                }
            }
        }
        let text = self.text(value.span.start, value.span.end);
        let text = if needs_brackets(value) { format!("({text})") } else { text.to_string() };
        Edit::replace(value.span, format!("{text}{}", term(by)))
    }

    /// The engine turns and scales around the origin of the world. Around another point, that is the
    /// same turn and another place, so the steps end with `| scale(...) | rot(...) | move(...)`.
    fn turned(&self, degrees: [f64; 3], around: [f64; 3]) -> Vec<Edit> {
        let turn = matrix(degrees);
        self.transformed(around, |arm| arm.mul_mat3(&turn), |end| {
            // A size that is the same in every axis comes out the same before and after a turn.
            let sized = self.plain(end, SCALE).filter(|size| is_uniform(size.values));
            match self.plain(end, ROT).or_else(|| self.plain(sized?.index, ROT)) {
                Some(old) => Shape::Here(self.set_or_remove(old, joined(old.values, degrees), 0.0)),
                None => Shape::New(format!("rot({})", list(&degrees))),
            }
        })
    }

    fn scaled(&self, factors: [f64; 3], around: [f64; 3]) -> Vec<Edit> {
        let grown = |arm: Vec3| Vec3::new(arm.x * factors[0], arm.y * factors[1], arm.z * factors[2]);
        self.transformed(around, grown, |end| {
            let turned = self.plain(end, ROT).filter(|_| is_uniform(factors));
            match self.plain(end, SCALE).or_else(|| self.plain(turned?.index, SCALE)) {
                Some(old) => Shape::Here(self.set_or_remove(old, [0, 1, 2].map(|axis| old.values[axis] * factors[axis]), 1.0)),
                None => Shape::New(format!("scale({})", size(factors))),
            }
        })
    }

    /// Changes the shape before the last `move`, and that move. `place` says where a point that is at
    /// this distance from `around` goes, and `shape` gets the number of steps before the move.
    fn transformed(&self, around: [f64; 3], place: impl Fn(Vec3) -> Vec3, shape: impl Fn(usize) -> Shape) -> Vec<Edit> {
        let end = self.end_of_shape();
        let moved = self.plain(end, MOVE);
        let old = moved.map_or([0.0; 3], |step| step.values);
        let arm = Vec3::new(old[0] - around[0], old[1] - around[1], old[2] - around[2]);
        let placed = place(arm).to_array();
        let new = [0, 1, 2].map(|axis| settled(placed[axis] + around[axis], arm.len()));
        let end = moved.map_or(end, |step| step.index);
        let (mut edits, mut added) = match shape(end) {
            Shape::Here(edits) => (edits, Vec::new()),
            Shape::New(text) => (Vec::new(), vec![text]),
        };
        match moved {
            Some(step) => edits.extend(self.set_or_remove(step, new, 0.0)),
            None if new.iter().all(|value| written(*value) == "0") => {}
            None => added.push(format!("move({})", list(&new))),
        }
        if !added.is_empty() {
            edits.insert(0, self.insert(end, &added));
        }
        edits
    }

    /// A step with only `idle` in it does nothing, so it goes.
    fn set_or_remove(&self, step: Plain, new: [f64; 3], idle: f64) -> Vec<Edit> {
        match new.iter().all(|value| written(*value) == written(idle)) {
            true => vec![self.remove(step.index)],
            false => self.set(step, new),
        }
    }

    fn painted(&self, color: [f64; 3]) -> Vec<Edit> {
        let paints = |step: &&&Call| matches!(step.name.as_str(), "mat" | "material" | "color") && !paints_some_faces(step);
        let Some(step) = self.steps.iter().rfind(paints) else {
            return vec![self.insert(self.steps.len(), &[format!("color({})", list(&color))])];
        };
        let positional: Vec<&Expr> = step.arguments.iter().filter(|argument| argument.name.is_none()).map(|argument| &argument.value).collect();
        let old = if step.name == "color" {
            if let [red, _, blue, ..] = positional.as_slice() {
                return vec![Edit::replace(Span { start: red.span.start, end: blue.span.end }, list(&color))];
            }
            positional.first().copied()
        } else {
            let named = step.arguments.iter().find(|argument| argument.name.as_deref() == Some("color"));
            named.map(|argument| &argument.value).or(positional.get(1).copied())
        };
        match (old.map(|old| (&old.kind, old.span)), step.arguments.last()) {
            // `(r, g, b, alpha)` keeps its alpha.
            (Some((ExprKind::List(items), _)), _) if items.len() == 4 => {
                vec![Edit::replace(Span { start: items[0].span.start, end: items[2].span.end }, list(&color))]
            }
            (Some((_, span)), _) => vec![Edit::replace(span, format!("({})", list(&color)))],
            (None, Some(last)) => vec![Edit::insert(last.span.end, format!(", color=({})", list(&color)))],
            (None, None) => vec![Edit::insert(step.span.end - 1, format!("color=({})", list(&color)))],
        }
    }
}

const MOVE: &[&str] = &["move", "translate"];
const ROT: &[&str] = &["rot", "rotate"];
const SCALE: &[&str] = &["scale"];

fn paints_some_faces(step: &Call) -> bool {
    step.arguments.iter().any(|argument| matches!(argument.name.as_deref(), Some("faces" | "tag")))
}

/// The values of `move(x, y, z)` or `move((x, y, z))`, one for each axis from X on.
fn values_of(step: &Call) -> Option<Vec<&Expr>> {
    let mut values = Vec::new();
    for argument in &step.arguments {
        if argument.name.is_some() {
            return None;
        }
        values.push(&argument.value);
    }
    if let ([value], true) = (values.as_slice(), MOVE.contains(&step.name.as_str())) {
        return match &value.kind {
            ExprKind::List(items) if items.len() == 3 => Some(items.iter().collect()),
            // `move(p)` takes a point, and only the scene knows its numbers.
            _ => None,
        };
    }
    (1..=3).contains(&values.len()).then_some(values)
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

/// Whether `value + 1` and `value | step` would take only the end of the value. A value that starts
/// before its first part already has brackets.
fn needs_brackets(value: &Expr) -> bool {
    let first = match &value.kind {
        ExprKind::Conditional { branches, otherwise } => branches.first().map_or(&**otherwise, |branch| &branch.value),
        ExprKind::Or(values) | ExprKind::And(values) => match values.first() {
            Some(first) => first,
            None => return false,
        },
        ExprKind::Comparison { left, .. } => left,
        ExprKind::Pipe { input, .. } => input,
        ExprKind::Not(_) | ExprKind::Lambda { .. } => return true,
        _ => return false,
    };
    first.span.start == value.span.start
}

fn is_uniform([x, y, z]: [f64; 3]) -> bool {
    x == y && y == z
}

fn size(factors: [f64; 3]) -> String {
    if is_uniform(factors) { written(factors[0]) } else { list(&factors) }
}

fn matrix([x, y, z]: [f64; 3]) -> [[f64; 3]; 3] {
    Vec3::euler_xyz_deg_matrix(x, y, z)
}

/// The angles of one `rot` that does the old one and then the new one.
fn joined(old: [f64; 3], new: [f64; 3]) -> [f64; 3] {
    // The turn around an axis adds up when the old one has nothing after that axis.
    for axis in 0..3 {
        let only_this = (0..3).all(|other| other == axis || new[other] == 0.0);
        if only_this && old[axis + 1..].iter().all(|angle| *angle == 0.0) {
            let mut sum = old;
            sum[axis] = settled((old[axis] + new[axis]) % 360.0, 10.0);
            return sum;
        }
    }
    let (first, second) = (matrix(old), matrix(new));
    let m = [0, 1, 2].map(|row| [0, 1, 2].map(|column| (0..3).map(|k| second[row][k] * first[k][column]).sum::<f64>()));
    let flat = m[0][0].hypot(m[1][0]);
    // With Y at 90 degrees, X and Z turn around the same line: X takes all of it.
    let (x, z) = match flat > 1e-9 {
        true => (m[2][1].atan2(m[2][2]), m[1][0].atan2(m[0][0])),
        false => ((-m[1][2]).atan2(m[1][1]), 0.0),
    };
    [x, (-m[2][0]).atan2(flat), z].map(|angle| settled(angle.to_degrees(), 10.0) + 0.0)
}

// ---------------------------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------------------------

fn numbers_of(script: &Script, statement: &Statement) -> Vec<Number> {
    let mut finder = Finder { script, before: statement.span.start, local: Vec::new(), found: Vec::new() };
    if let StatementKind::Assign { value, .. } | StatementKind::Expression(value) = &statement.kind {
        finder.value(value, "", "");
    }
    finder.found
}

struct Finder<'a> {
    script: &'a Script,
    /// Where the statement starts: what comes later gives it nothing.
    before: usize,
    /// The names of `for`, which hide the ones of the script
    local: Vec<&'a str>,
    found: Vec<Number>,
}

impl<'a> Finder<'a> {
    fn value(&mut self, value: &'a Expr, operation: &str, argument: &str) {
        if let Some(number) = number(value) {
            return self.add(value.span, number, None, operation, argument);
        }
        match &value.kind {
            ExprKind::Name(name) => {
                if let Some((span, number)) = self.variable(name) {
                    self.add(span, number, Some(name.clone()), operation, argument);
                }
            }
            ExprKind::List(items) => {
                let is_point = items.len() == 3 && !items.iter().any(|item| matches!(item.kind, ExprKind::List(_)));
                for (item, axis) in items.iter().zip(["x", "y", "z"].into_iter().chain(std::iter::repeat(""))) {
                    let axis = if is_point { axis } else { "" };
                    self.value(item, operation, format!("{argument} {axis}").trim());
                }
            }
            ExprKind::Call(call) => self.call(call, false),
            ExprKind::Pipe { input, operations } => {
                self.value(input, operation, argument);
                operations.iter().for_each(|step| self.call(step, true));
            }
            ExprKind::Conditional { branches, otherwise } => {
                branches.iter().for_each(|branch| self.value(&branch.value, operation, argument));
                self.value(otherwise, operation, argument);
            }
            ExprKind::Element { value, .. } => self.value(value, operation, argument),
            ExprKind::Comprehension { item, clauses } => {
                let known = self.local.len();
                self.local.extend(clauses.iter().flat_map(|clause| &clause.names).map(String::as_str));
                self.value(item, operation, argument);
                clauses.iter().for_each(|clause| self.value(&clause.values, operation, argument));
                self.local.truncate(known);
            }
            // The number of `a * 2` does not say what it does to the part.
            _ => {}
        }
    }

    fn call(&mut self, call: &'a Call, is_step: bool) {
        let given: Vec<&Expr> = call.arguments.iter().filter(|argument| argument.name.is_none()).map(|argument| &argument.value).collect();
        let places = self.places(call, is_step, given.first().is_some_and(|value| number(value).is_some()));
        let mut places = places.into_iter();
        for argument in &call.arguments {
            let place = if argument.name.is_none() { places.next() } else { None };
            let name = argument.name.as_deref().or(place).unwrap_or_default();
            self.value(&argument.value, &call.name, name);
        }
    }

    /// The names of the arguments without a keyword, in order.
    fn places(&self, call: &Call, is_step: bool, starts_with_number: bool) -> Vec<&'a str> {
        if is_step && [MOVE, ROT, SCALE].iter().any(|names| names.contains(&call.name.as_str())) {
            return vec!["x", "y", "z"];
        }
        if let Some(operation) = operations::find(&call.name) {
            let args = if is_step { operation.step.as_ref() } else { operation.call.as_ref() };
            let names = args.map_or(&[][..], |args| args.usual_places(starts_with_number));
            return names.iter().filter_map(|names| names.split(' ').next()).collect();
        }
        let definition = self.script.statements.iter().rev().find_map(|statement| match &statement.kind {
            StatementKind::Macro { name, parameters, .. } if *name == call.name => Some(parameters),
            _ => None,
        });
        // A step gives a macro its first value.
        definition.into_iter().flatten().skip(usize::from(is_step)).map(|parameter| parameter.name.as_str()).collect()
    }

    /// Where the script writes the number of a variable that the statement reads.
    fn variable(&self, name: &str) -> Option<(Span, f64)> {
        if self.local.contains(&name) {
            return None;
        }
        let before = self.script.statements.iter().filter(|statement| statement.span.start < self.before);
        let value = before.rev().find_map(|statement| match &statement.kind {
            StatementKind::Assign { name: assigned, value } if assigned == name => Some(value),
            _ => None,
        })?;
        Some((value.span, number(value)?))
    }

    fn add(&mut self, span: Span, value: f64, variable: Option<String>, operation: &str, argument: &str) {
        if self.found.iter().all(|number| number.span != span) {
            self.found.push(Number { operation: operation.to_string(), argument: argument.to_string(), value, variable, span });
        }
    }
}
