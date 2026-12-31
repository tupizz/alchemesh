//! The steps of a statement, and how a gesture is written into them.

use super::text::{comments, list, settled, written, Edit};
use super::{number, Place};
use crate::operations;
use crate::syntax::tree::{Arithmetic, Call, Expr, ExprKind, Script, Span, Term};
use alchemesh_core::math::Vec3;
use alchemesh_core::look::{has_pattern, known_material};

const MOVE: &[&str] = &["move", "translate"];
const ROT: &[&str] = &["rot", "rotate"];
const SCALE: &[&str] = &["scale"];

/// Takes the colours of the corners away: they multiply the one of the part.
const WHITE_CORNERS: &str = "vcolor((1, 1, 1))";

/// Whether the arguments of a step are one number for each axis.
pub(super) fn is_by_axis(name: &str) -> bool {
    [MOVE, ROT, SCALE].iter().any(|names| names.contains(&name))
}

/// `input | step | step`, with the steps inside brackets too, as in `(input | step) | step`.
pub(super) struct Steps<'a> {
    source: &'a str,
    input: &'a Expr,
    steps: Vec<&'a Call>,
    place: Option<Place>,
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
    pub(super) fn of(script: &'a Script, value: &'a Expr, place: Option<Place>) -> Self {
        let mut input = value;
        let mut steps = Vec::new();
        while let ExprKind::Pipe { input: inner, operations } = &input.kind {
            steps.splice(0..0, operations);
            input = inner;
        }
        Self { source: &script.source, input, steps, place }
    }

    /// What the steps change.
    pub(super) fn input(&self) -> &'a Expr {
        self.input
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
            matches!(step.name.as_str(), "mat" | "material" | "color" | "smooth" | "flat" | "pivot" | "group" | "intent")
                && !paints_some_faces(step)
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
        Some(Plain { index, values: all_axes(&given, names == SCALE) })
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
            true => rest.find('\n').map_or(rest.len(), |end| rest[..end].trim_end_matches('\r').len()),
            false => 0,
        };
        Edit::insert(at + comment, texts.iter().map(|text| format!("{line}| {text}")).collect::<String>())
    }

    /// The end of line and the blanks before the first `|`, when it starts a line.
    fn start_of_lines(&self) -> Option<&'a str> {
        let first = self.steps.first()?;
        let pipe = self.blank_before(self.input.span.end, first.span.start);
        let line = self.text(pipe.start, pipe.end);
        line.contains('\n').then_some(line)
    }

    /// The blanks before the `|` between two places, from the end of the line above when there is one.
    /// A `\` that joins the lines belongs to them.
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
        let blank = |text: &'a str| text.trim_end_matches([' ', '\t']);
        let before = blank(self.text(start, pipe));
        let kept = match before.strip_suffix('\n') {
            Some(line) => {
                let line = line.strip_suffix('\r').unwrap_or(line);
                line.strip_suffix('\\').map_or(line, blank)
            }
            None => before,
        };
        Span { start: start + kept.len(), end: pipe }
    }

    /// Takes a step out, or makes it do nothing when a comment inside of it would go too.
    fn remove(&self, index: usize, idle: f64) -> Vec<Edit> {
        let step = self.steps[index];
        if comments(self.text(step.span.start, step.span.end)).next().is_some() {
            let idle = written(idle);
            return values_of(step).into_iter().flatten().map(|value| Edit::replace(value.span, idle.clone())).collect();
        }
        let blank = self.blank_before(self.end_before(index), step.span.start);
        // `|  # comment` and then the step in the next line
        match comments(self.text(blank.end, step.span.start)).next() {
            Some(_) => vec![Edit::replace(Span { start: blank.start, end: blank.end + 1 }, ""), Edit::replace(step.span, "")],
            None => vec![Edit::replace(Span { start: blank.start, end: step.span.end }, "")],
        }
    }

    /// Writes other numbers in a step, and touches only the ones that change.
    fn set(&self, plain: Plain, new: [f64; 3]) -> Vec<Edit> {
        let step = self.steps[plain.index];
        let values = values_of(step).unwrap_or_default();
        let pairs = values.iter().zip(plain.values.iter().zip(new));
        let changed = pairs.filter(|(_, (old, new))| written(**old) != written(*new));
        let mut edits: Vec<Edit> = changed.map(|(value, (_, new))| Edit::replace(value.span, written(new))).collect();
        // `scale(2)` is `scale(2, 2, 2)`, and `move(1)` is `move(1, 0, 0)`.
        if all_axes(&new[..values.len()], SCALE.contains(&step.name.as_str())) != new {
            edits.push(Edit::insert(values[values.len() - 1].span.end, format!(", {}", list(&new[values.len()..]))));
        }
        edits
    }

    /// A step with only `idle` in it does nothing, so it goes.
    fn set_or_remove(&self, step: Plain, new: [f64; 3], idle: f64) -> Vec<Edit> {
        match is_all(new, idle) {
            true => self.remove(step.index, idle),
            false => self.set(step, new),
        }
    }

    // -----------------------------------------------------------------------------------------
    // Place, turn and size
    // -----------------------------------------------------------------------------------------

    pub(super) fn moved(&self, by: [f64; 3]) -> Vec<Edit> {
        if is_all(by, 0.0) {
            return Vec::new();
        }
        let end = self.end_of_shape();
        let mut added = Vec::new();
        let mut edits = match end.checked_sub(1).map(|index| self.steps[index]).filter(|step| MOVE.contains(&step.name.as_str())) {
            Some(step) => match (self.plain(end, MOVE), values_of(step)) {
                (Some(old), _) => self.set_or_remove(old, [0, 1, 2].map(|axis| old.values[axis] + by[axis]), 0.0),
                (None, Some(values)) => self.plus_each(&values, by),
                (None, None) => Vec::new(),
            },
            None => Vec::new(),
        };
        if edits.is_empty() {
            added.push(format!("move({})", list(&by)));
        }
        edits.extend(self.pivot(&mut added, |point| Vec3::new(point.x + by[0], point.y + by[1], point.z + by[2]), Some(by)));
        self.with(end, added, edits)
    }

    /// The steps to add come first: another edit in the same place is after them.
    fn with(&self, index: usize, added: Vec<String>, mut edits: Vec<Edit>) -> Vec<Edit> {
        if !added.is_empty() {
            edits.insert(0, self.insert(index, &added));
        }
        edits
    }

    /// Adds to each value, and writes the ones that were left out when they are not zero.
    fn plus_each(&self, values: &[&Expr], by: [f64; 3]) -> Vec<Edit> {
        let changed = values.iter().zip(by).filter(|(_, by)| written(*by) != "0");
        let mut edits: Vec<Edit> = changed.map(|(value, by)| self.plus(value, by)).collect();
        let more = &by[values.len()..];
        if more.iter().any(|by| written(*by) != "0") {
            edits.push(Edit::insert(values[values.len() - 1].span.end, format!(", {}", list(more))));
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
                    if comments(self.text(before.span.end, last.span.start)).next().is_some() {
                        return Edit::replace(last.span, written(sign * total));
                    }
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
    pub(super) fn turned(&self, degrees: [f64; 3], around: Option<[f64; 3]>) -> Result<Vec<Edit>, String> {
        let degrees = degrees.map(|angle| angle % 360.0);
        if is_all(degrees, 0.0) {
            return Ok(Vec::new());
        }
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

    pub(super) fn scaled(&self, factors: [f64; 3], around: Option<[f64; 3]>) -> Result<Vec<Edit>, String> {
        if is_all(factors, 1.0) {
            return Ok(Vec::new());
        }
        let grown = |arm: Vec3| Vec3::new(arm.x * factors[0], arm.y * factors[1], arm.z * factors[2]);
        self.transformed(around, grown, |end| {
            let turned = self.plain(end, ROT).filter(|_| is_uniform(factors));
            match self.plain(end, SCALE).or_else(|| self.plain(turned?.index, SCALE)) {
                Some(old) => Shape::Here(self.set_or_remove(old, [0, 1, 2].map(|axis| old.values[axis] * factors[axis]), 1.0)),
                None => Shape::New(format!("scale({})", size(factors))),
            }
        })
    }

    /// Changes the shape before the last `move`, and that move. `turn` says where a point that is at
    /// this distance from `around` goes, and `shape` gets the number of steps before the move.
    fn transformed(
        &self,
        around: Option<[f64; 3]>,
        turn: impl Fn(Vec3) -> Vec3,
        shape: impl Fn(usize) -> Shape,
    ) -> Result<Vec<Edit>, String> {
        let around = around.or(self.place.as_ref().map(|place| place.middle));
        let around = around.ok_or("this is not a part of the scene, so it has no middle to turn around")?;
        let moved_to = |point: [f64; 3]| {
            let arm = Vec3::new(point[0] - around[0], point[1] - around[1], point[2] - around[2]);
            let turned = turn(arm).to_array();
            [0, 1, 2].map(|axis| settled(turned[axis] + around[axis], arm.len()))
        };
        let end = self.end_of_shape();
        let moved = self.plain(end, MOVE);
        let new = moved_to(moved.map_or([0.0; 3], |step| step.values));
        let end = moved.map_or(end, |step| step.index);
        let (mut edits, mut added) = match shape(end) {
            Shape::Here(edits) => (edits, Vec::new()),
            Shape::New(text) => (Vec::new(), vec![text]),
        };
        match moved {
            Some(step) => edits.extend(self.set_or_remove(step, new, 0.0)),
            None if is_all(new, 0.0) => {}
            None => added.push(format!("move({})", list(&new))),
        }
        let moves = |point: Vec3| {
            let [x, y, z] = moved_to(point.to_array());
            Vec3::new(x, y, z)
        };
        edits.extend(self.pivot(&mut added, moves, None));
        Ok(self.with(end, added, edits))
    }

    /// The point of a pivot goes with the part. The words, such as `"base"`, do that by themselves.
    /// `by` is how far it goes, when that is the same for every point. A pivot that came with the part
    /// from another statement gets a step here, in `added`.
    fn pivot(&self, added: &mut Vec<String>, moves: impl Fn(Vec3) -> Vec3, by: Option<[f64; 3]>) -> Vec<Edit> {
        let Some([x, y, z]) = self.place.as_ref().and_then(|place| place.pivot) else { return Vec::new() };
        let new = moves(Vec3::new(x, y, z)).to_array();
        let Some(step) = self.steps.iter().rfind(|step| step.name == "pivot") else {
            if new.map(written) != [x, y, z].map(written) {
                added.push(format!("pivot(({}))", list(&new)));
            }
            return Vec::new();
        };
        let Some(point) = step.arguments.first().map(|argument| &argument.value) else { return Vec::new() };
        match (&point.kind, by) {
            (ExprKind::List(items), Some(by)) if items.len() == 3 => self.plus_each(&items.iter().collect::<Vec<_>>(), by),
            (ExprKind::List(items), None) if items.len() == 3 => each(items, &new),
            _ => vec![Edit::replace(point.span, format!("({})", list(&new)))],
        }
    }

    // -----------------------------------------------------------------------------------------
    // Colour
    // -----------------------------------------------------------------------------------------

    /// The last step that gives the whole part a colour gets the new one. When a later step can bring
    /// another colour, the part gets the new one after it. `over_corners` also takes away the colours of
    /// the corners that came with a part it is made of.
    pub(super) fn painted(&self, color: [f64; 3], over_corners: bool) -> Vec<Edit> {
        let color_of = |step: &&Call| matches!(step.name.as_str(), "mat" | "material" | "color") && !paints_some_faces(step);
        let brings_color = |step: &&Call| {
            paints_some_faces(step) || operations::joins(&step.name) || operations::find(&step.name).is_none_or(|known| known.names[0] == "merge")
        };
        // The colours of the corners go, and white stays: it is what takes away the ones from elsewhere.
        let is_white = |step: &Call| self.text(step.span.start, step.span.end) == WHITE_CORNERS;
        let mut edits: Vec<Edit> = (0..self.steps.len())
            .filter(|index| matches!(self.steps[*index].name.as_str(), "vcolor" | "bake_color") && !is_white(self.steps[*index]))
            .flat_map(|index| self.remove(index, 1.0))
            .collect();
        let last = self.steps.iter().rposition(color_of);
        let covered = last.is_some_and(|last| self.steps[last + 1..].iter().any(brings_color));
        match last.map(|last| self.steps[last]) {
            Some(step) if !covered && !over_corners => edits.extend(self.repainted(step, color)),
            step => {
                let mut added = Vec::new();
                if over_corners {
                    added.push(WHITE_CORNERS.to_string());
                }
                added.push(step.and_then(|step| self.copy_in(step, color)).unwrap_or_else(|| format!("color({})", list(&color))));
                edits.insert(0, self.insert(self.steps.len(), &added));
            }
        }
        edits
    }

    /// The text of a step with another colour, when it is one line.
    fn copy_in(&self, step: &Call, color: [f64; 3]) -> Option<String> {
        let mut text = self.text(step.span.start, step.span.end).to_string();
        if text.contains('\n') {
            return None;
        }
        for edit in self.repainted(step, color).iter().rev() {
            text.replace_range(edit.span.start - step.span.start..edit.span.end - step.span.start, &edit.text);
        }
        Some(text)
    }

    fn repainted(&self, step: &Call, color: [f64; 3]) -> Vec<Edit> {
        let positional: Vec<&Expr> = step.arguments.iter().filter(|argument| argument.name.is_none()).map(|argument| &argument.value).collect();
        let old = if step.name == "color" {
            if let [red, green, blue, ..] = positional.as_slice() {
                return each([*red, *green, *blue], &color);
            }
            positional.first().copied()
        } else {
            let named = step.arguments.iter().find(|argument| argument.name.as_deref() == Some("color"));
            named.map(|argument| &argument.value).or(positional.get(1).copied())
        };
        match (old.map(|old| (&old.kind, old.span)), step.arguments.last()) {
            // `(r, g, b, alpha)` keeps its alpha.
            (Some((ExprKind::List(items), _)), _) if items.len() >= 3 => each(&items[..3], &color),
            (Some((_, span)), _) => vec![Edit::replace(span, format!("({})", list(&color)))],
            (None, Some(last)) => vec![Edit::insert(last.span.end, format!(", color=({}){}", list(&color), self.given_by_name(step)))],
            (None, None) => vec![Edit::insert(step.span.end - 1, format!("color=({})", list(&color)))],
        }
    }

    /// What a known name gives a material that has more values but no colour. With a colour it is a label.
    fn given_by_name(&self, step: &Call) -> String {
        let mut given = String::new();
        let [name, more @ ..] = step.arguments.as_slice() else { return given };
        let ExprKind::Text(text) = &name.value.kind else { return given };
        let has = |word: &str| more.iter().any(|argument| argument.name.as_deref() == Some(word));
        let Some(known) = known_material(text) else { return given };
        if more.is_empty() || has("texture") {
            return given;
        }
        for (word, value) in [("metallic", known.metallic), ("roughness", known.roughness), ("transmission", known.transmission)] {
            if value > 0.0 && !has(word) {
                given += &format!(", {word}={value}");
            }
        }
        if has_pattern(text) {
            given += &format!(", texture={}", self.text(name.value.span.start, name.value.span.end));
        }
        given
    }
}

/// Another number in the place of each value that is not already it.
fn each<'a>(values: impl IntoIterator<Item = &'a Expr>, new: &[f64; 3]) -> Vec<Edit> {
    let changed = values.into_iter().zip(new).filter(|(value, new)| number(value).map(written) != Some(written(**new)));
    changed.map(|(value, new)| Edit::replace(value.span, written(*new))).collect()
}

fn paints_some_faces(step: &Call) -> bool {
    matches!(step.name.as_str(), "mat" | "material" | "color" | "vcolor" | "bake_color")
        && step.arguments.iter().any(|argument| matches!(argument.name.as_deref(), Some("faces" | "tag")))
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

/// The numbers of the three axes, as the engine reads a step that leaves some out.
fn all_axes(given: &[f64], is_scale: bool) -> [f64; 3] {
    let first = given[0];
    let second = given.get(1).copied().unwrap_or(if is_scale { first } else { 0.0 });
    let third = given.get(2).copied().unwrap_or(if is_scale { second } else { 0.0 });
    [first, second, third]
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

fn is_all(values: [f64; 3], number: f64) -> bool {
    values.iter().all(|value| written(*value) == written(number))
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
