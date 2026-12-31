//! The arguments of a call. The row of an operation in the table says what it accepts, and this file
//! checks and reads them, once for every operation.

use crate::faces;
use crate::operations::{self, names_of, Args, Operation, When};
use crate::pipeline::{axis_letter, edit_distance, whole_count_named, Val};
use alchemesh_core::math::Vec3;
use alchemesh_core::sorting::SharedSort as _;
use alchemesh_core::{FaceSelector, PolyMesh};
use std::collections::HashMap;
use std::sync::Arc;

/// The value of one argument, as its row describes it.
#[derive(Clone)]
pub(crate) enum Value {
    Number(f64),
    Whole(usize),
    Yes(bool),
    Text(String),
    Axis(char),
    Color([f32; 4]),
    Point(Vec3),
    Points(Vec<Vec3>),
    List(Vec<Val>),
    Part(Arc<PolyMesh>),
    Parts(Vec<Arc<PolyMesh>>),
    Faces(FaceSelector),
}

/// A type that the code of an operation can ask for with [`Given::get`].
pub(crate) trait Kind: Sized {
    fn of(value: Value) -> Option<Self>;
}

macro_rules! kinds {
    ($($kind:ident is $type:ty),+ $(,)?) => {
        $(impl Kind for $type {
            fn of(value: Value) -> Option<Self> {
                if let Value::$kind(value) = value { Some(value) } else { None }
            }
        })+
    };
}
kinds! {
    Number is f64,
    Whole is usize,
    Yes is bool,
    Text is String,
    Axis is char,
    Color is [f32; 4],
    Point is Vec3,
    Points is Vec<Vec3>,
    List is Vec<Val>,
    Part is Arc<PolyMesh>,
    Parts is Vec<Arc<PolyMesh>>,
    Faces is FaceSelector,
}

/// The arguments of one call, read as the row of the operation says: `"r radius: size = 1"` has the
/// names, the kind and the value when the script gives none. Without that value the script has to give
/// one. It can be the name of an earlier argument, as in `"sy: number = sx"`.
///
/// | Kind | What a script writes | What the code gets |
/// |---|---|---|
/// | `number`, `angle` in degrees | `2.5` | `f64` |
/// | `size` | a number above zero | `f64` |
/// | `0..1` | a number inside of the limits | `f64` |
/// | `whole`, `whole 3..512` | a whole number, inside of the limits | `usize` |
/// | `yes` | `true`, `false` | `bool` |
/// | `min/center/max` | one of the words | `String` |
/// | `text` | `"any"` | `String` |
/// | `axis` | `x`, `y`, `z` | `char` |
/// | `color` | `(1, 0.5, 0)`, and a fourth number for how solid it is | `[f32; 4]` |
/// | `point` | `(1, 2, 3)` | `Vec3` |
/// | `points` | one point or a list of them | `Vec<Vec3>` |
/// | `list` | `[...]`, which the code of the operation reads | `Vec<Val>` |
/// | `part` | a part | `Arc<PolyMesh>` |
/// | `parts` | a part or a list of them | `Vec<Arc<PolyMesh>>` |
/// | `faces`, in a step | `top`, a tag or `"z>1"`, which must match a face of the part | `FaceSelector` |
///
/// An argument without a kind is not read here. For a shape, those are `rot`, `at` and `z0`, which place it
/// after its code made it, also when the code reads them too.
pub(crate) struct Given(Vec<(&'static str, Value)>);

impl Given {
    /// Reads the arguments. [`check_args`] comes first and refuses the ones that the row does not have.
    /// `part` is the one that a step changes.
    pub(crate) fn read(
        args: &Args,
        pos: &[Val],
        kw: &HashMap<String, Val>,
        part: Option<&PolyMesh>,
        ctx: &str,
    ) -> Result<Self, String> {
        let mut given = Self(Vec::with_capacity(args.arguments.len()));
        for (place, argument) in args.arguments.iter().enumerate() {
            let Some((_, described)) = argument.split_once(':') else { continue };
            let (kind, default) = match described.split_once('=') {
                Some((kind, default)) => (kind.trim(), Some(default.trim())),
                None => (described.trim(), None),
            };
            let name = first_name(argument);
            // A value goes in once, so one that has a place has no name.
            let written = pos.get(place).or_else(|| names_of(argument).find_map(|name| kw.get(name)));
            let value = match (written, default) {
                (Some(value), _) => read_value(name, kind, value, part, ctx)?,
                (None, Some(default)) => match given.find(default) {
                    Some(earlier) => earlier.clone(),
                    None => read_value(name, kind, &default_value(default), part, ctx)?,
                },
                (None, None) => {
                    let place = if place < args.positional { format!(" (pos {place})") } else { String::new() };
                    return Err(format!("{ctx}: missing argument '{name}'{place}"));
                }
            };
            given.0.push((name, value));
        }
        Ok(given)
    }

    fn find(&self, name: &str) -> Option<&Value> {
        self.0.iter().find(|(known, _)| *known == name).map(|(_, value)| value)
    }

    /// The value of an argument, by the first of its names. The row and the code are in the same file, so
    /// asking for another name or another type is a mistake there, which stops the first script that runs
    /// the operation.
    pub(crate) fn get<T: Kind>(&self, name: &str) -> T {
        match self.find(name).cloned().and_then(T::of) {
            Some(value) => value,
            None => unreachable!("the row has no '{name}' of the type that its code asks for"),
        }
    }
}

/// A place or a size as somebody writes it: `2.7`, where a computer has 2.700000000000001. A value that is refused keeps
/// all of its digits, because the last one can be the reason.
pub(crate) fn short(number: f64) -> f64 {
    // Without the sum, what is just under zero would read "-0".
    (number * 1e6).round() / 1e6 + 0.0
}

/// Says which call was refused, before the reason. In one place, because every operation says it.
#[inline(never)]
pub(crate) fn refused(ctx: &str, why: impl std::fmt::Display) -> String {
    format!("{ctx}: {why}")
}

/// The values of a call whose code reads them one by one. [`Given`] reads them all at once, for an operation
/// whose row has the kinds.
#[derive(Clone, Copy)]
pub(crate) struct Written<'a> {
    pub(crate) pos: &'a [Val],
    pub(crate) kw: &'a HashMap<String, Val>,
    pub(crate) ctx: &'a str,
}

/// The place of an argument that needs its name.
pub(crate) const BY_NAME: usize = usize::MAX;

impl<'a> Written<'a> {
    /// The value under one of `names`, or the one in this place.
    pub(crate) fn value(&self, names: &[&str], place: usize) -> Option<&'a Val> {
        names.iter().find_map(|name| self.kw.get(*name)).or(self.pos.get(place))
    }

    /// A value that the call cannot do without. `what` tells the script what is missing.
    pub(crate) fn needed(&self, names: &[&str], place: usize, what: &str) -> Result<&'a Val, String> {
        self.value(names, place).ok_or_else(|| format!("{}: missing {what}", self.ctx))
    }

    pub(crate) fn needed_number(&self, names: &[&str], place: usize, what: &str) -> Result<f64, String> {
        self.needed(names, place, what)?.as_num(self.ctx)
    }

    /// The others have a value for a script that gives none.
    pub(crate) fn number(&self, names: &[&str], place: usize, usual: f64) -> Result<f64, String> {
        self.value(names, place).map_or(Ok(usual), |value| value.as_num(self.ctx))
    }

    /// The same for an operation that can also need the number, and then names it.
    pub(crate) fn number_or_missing(&self, names: &[&str], place: usize, usual: Option<f64>) -> Result<f64, String> {
        match (self.value(names, place), usual) {
            (Some(value), _) => value.as_num(self.ctx),
            (None, Some(usual)) => Ok(usual),
            (None, None) => Err(format!("{}: missing argument '{}'", self.ctx, names[0])),
        }
    }

    pub(crate) fn yes(&self, names: &[&str], place: usize, usual: bool) -> Result<bool, String> {
        self.value(names, place).map_or(Ok(usual), |value| value.as_bool(self.ctx))
    }

    pub(crate) fn text(&self, names: &[&str], place: usize, usual: &'a str) -> Result<&'a str, String> {
        self.value(names, place).map_or(Ok(usual), |value| value.as_str(self.ctx))
    }

    pub(crate) fn point(&self, names: &[&str], place: usize, usual: Vec3) -> Result<Vec3, String> {
        self.value(names, place).map_or(Ok(usual), |value| value.as_vec3(self.ctx))
    }
}

/// The value that a row gives to an argument: `0.5`, `true`, `(0, 0, 1)` or a word.
fn default_value(text: &str) -> Val {
    if let Some(items) = text.strip_prefix('(').and_then(|text| text.strip_suffix(')')) {
        return Val::List(items.split(", ").filter(|item| !item.is_empty()).map(default_value).collect());
    }
    match text {
        "true" => Val::Bool(true),
        "false" => Val::Bool(false),
        _ => text.parse().map_or_else(|_| Val::Str(text.to_string()), Val::Num),
    }
}

/// The numbers that an argument accepts, as far as its row says.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub(crate) struct Limits {
    /// The value is a list with a number for each channel.
    pub(crate) is_color: bool,
    pub(crate) whole: bool,
    pub(crate) min: Option<f64>,
    pub(crate) max: Option<f64>,
}

/// The limits in the text of an argument, such as `"segs segments: whole 3..512 = 32"`.
pub(crate) fn limits_of(argument: &str) -> Limits {
    let described = argument.split_once(':').map_or("", |(_, described)| described);
    let (kind, limits) = kind_and_limits(described.split('=').next().unwrap_or_default().trim());
    let (min, max) = limits.split_once("..").map_or((None, None), |(least, most)| (Some(bound(least)), Some(bound(most))));
    match kind {
        "whole" => Limits { whole: true, min: min.or(Some(0.0)), max, is_color: false },
        "size" => Limits { min: Some(0.0), ..Limits::default() },
        "color" => Limits { min: Some(0.0), max: Some(1.0), is_color: true, whole: false },
        _ => Limits { min, max, ..Limits::default() },
    }
}

/// `whole 3..512` is `whole` and `3..512`, and `0..1` is a number with those limits.
fn kind_and_limits(kind: &str) -> (&str, &str) {
    match kind.rsplit_once(' ') {
        Some((kind, limits)) => (kind, limits),
        None if kind.starts_with(|c: char| c.is_ascii_digit() || c == '-') => ("number", kind),
        None => (kind, ""),
    }
}

/// One value, when it is what the row describes. The table in [`Given`] has the kinds.
fn read_value(name: &str, kind: &str, value: &Val, part: Option<&PolyMesh>, ctx: &str) -> Result<Value, String> {
    let (kind, limits) = kind_and_limits(kind);
    let within = |number: f64| {
        if limits.is_empty() {
            return Ok(number);
        }
        match limits.split_once("..") {
            Some((least, most)) if !(bound(least)..=bound(most)).contains(&number) => {
                Err(format!("{ctx}: {name} must be from {least} to {most} (got {number})"))
            }
            _ => Ok(number),
        }
    };
    Ok(match kind {
        "number" | "angle" => Value::Number(within(value.as_num(ctx)?)?),
        "size" => match value.as_num(ctx)? {
            size if size.is_finite() && size > 1e-9 => Value::Number(size),
            size => return Err(format!("{ctx}: {name} must be a finite size > 1e-9 (got {size})")),
        },
        "whole" => Value::Whole(whole_count_named(within(value.as_num(ctx)?)?, name, ctx)?),
        "yes" => Value::Yes(value.as_bool(ctx)?),
        "text" => Value::Text(value.as_str(ctx)?.to_string()),
        "axis" => Value::Axis(axis_letter(Some(value), ctx)?),
        "color" => Value::Color(value.as_rgba(ctx)?),
        "point" => Value::Point(value.as_vec3(ctx)?),
        "points" => Value::Points(value.as_vec3_list(ctx)?),
        "list" => match value {
            Val::List(items) => Value::List(items.clone()),
            _ => return Err(format!("{ctx}: {name} is a list")),
        },
        "part" => Value::Part(Arc::clone(value.as_part(ctx)?)),
        "parts" => {
            let parts = if let Val::List(parts) = value { &parts[..] } else { std::slice::from_ref(value) };
            Value::Parts(parts.iter().map(|part| part.as_part(ctx).map(Arc::clone)).collect::<Result<_, _>>().map_err(|_| format!("{ctx}: {name} takes a part, or a list of parts"))?)
        }
        "faces" => match part {
            Some(part) => Value::Faces(faces::select(part, value.as_str(ctx)?, ctx)?),
            None => unreachable!("only a step can have an argument of the kind 'faces'"),
        },
        words if words.contains('/') => {
            let written = value.as_str(ctx)?.trim();
            match words.split('/').find(|word| word.eq_ignore_ascii_case(written)) {
                Some(word) => Value::Text(word.to_string()),
                None => return Err(format!("{ctx}: {name} must be one of {} (got '{written}')", words.replace('/', ", "))),
            }
        }
        other => unreachable!("'{other}' is not a kind of argument"),
    })
}

/// A limit in a row. A test reads every row, so one that is not a number is found there.
fn bound(text: &str) -> f64 {
    text.parse().unwrap_or(f64::NAN)
}

/// Refuses what the operation would ignore: a keyword that it does not have, a positional argument
/// too many, and an argument that is given twice.
pub(crate) fn check_args(args: &Args, positional: usize, kw: &HashMap<String, Val>, ctx: &str) -> Result<(), String> {
    let max = args.positional;
    // Every call comes through here, and most of them, such as `sin(x)`, use no names.
    if kw.is_empty() && positional <= max {
        return Ok(());
    }
    let names = args.names();
    check_allowed_kwargs(kw, &names, ctx)?;
    if positional > max {
        let keywords = match names.as_slice() {
            [] => String::new(),
            names => format!("; keywords: {}", names.join(", ")),
        };
        return Err(format!("{ctx}: takes at most {max} positional argument(s), got {positional}{keywords}"));
    }
    if kw.len() > 1 {
        check_one_name(args.arguments, kw, ctx)?;
    }
    check_one_place(positional, args.places(), kw, ctx)
}

pub(crate) fn check_step(name: &str, pos: &[Val], kw: &HashMap<String, Val>, ctx: &str) -> Result<(), String> {
    let Some(op) = operations::find(name) else {
        return Ok(());
    };
    let Some(args) = &op.step else {
        return Ok(());
    };
    check_args(args, pos.len(), kw, ctx)?;
    check_effects(op, args, pos, kw, ctx)
}

/// Refuses an argument that the operation would ignore because of the others, as its row in the
/// table says.
pub(crate) fn check_effects(op: &Operation, args: &Args, pos: &[Val], kw: &HashMap<String, Val>, ctx: &str) -> Result<(), String> {
    // An argument by its first name: the name that the script wrote, and the value.
    let given = |first: &'static str| -> Option<(&str, &Val)> {
        let place = args.arguments.iter().position(|argument| first_name(argument) == first)?;
        let by_name = names_of(args.arguments[place]).find_map(|name| Some((name, kw.get(name)?)));
        let found = by_name.or_else(|| {
            let value = pos.get(place)?;
            // Where the places move, only a mode or a kind has a fixed one, and it is a text.
            let is_fixed = place < args.places().len() || (place == 0 && matches!(value, Val::Str(_) | Val::BareAxis(_)));
            is_fixed.then_some((first, value))
        });
        found.filter(|(_, value)| !matches!(value, Val::Bool(false)))
    };
    let holds = |condition: &'static str| -> Option<String> {
        let (first, wanted) = condition.split_once('=').map_or((condition, None), |(name, value)| (name, Some(value)));
        let (name, value) = given(first)?;
        match (wanted, value) {
            // Zero turns some of them off, such as `internal=0`.
            (None, Val::Num(n)) if *n == 0.0 => None,
            (None, _) => Some(format!("'{name}'")),
            (Some(wanted), Val::Str(text) | Val::BareAxis(text)) => wanted
                .split('/')
                .any(|spelling| spelling.eq_ignore_ascii_case(text.trim()))
                .then(|| format!("{name}=\"{text}\"")),
            (Some(_), _) => None,
        }
    };
    let argument_of = |condition: &'static str| condition.split('=').next().unwrap_or(condition);
    let quoted = |condition: &&str| match condition.split_once('=') {
        Some((name, value)) => format!("{name}=\"{}\"", value.split('/').next().unwrap_or(value)),
        None => format!("'{condition}'"),
    };
    for rule in op.no_effect {
        let Some((name, _)) = rule.arguments.iter().find_map(|first| given(first)) else {
            continue;
        };
        let why = match &rule.when {
            When::With(any) => any.iter().find_map(|condition| holds(condition)).map(|c| format!("with {c}")),
            When::WithAll(every) => every
                .iter()
                .map(|condition| holds(condition))
                .collect::<Option<Vec<_>>>()
                .map(|all| format!("with {}", all.join(" and "))),
            When::Without(any) if any.iter().any(|condition| given(argument_of(condition)).is_some()) => None,
            When::Without(any) => Some(format!("without {}", any.iter().map(quoted).collect::<Vec<_>>().join(" or "))),
        };
        if let Some(why) = why {
            return Err(format!("{ctx}: '{name}' has no effect {why}"));
        }
    }
    Ok(())
}

/// `arguments` has one text for each argument, with all its names: `"r radius"`.
fn check_one_name(arguments: &[&str], kw: &HashMap<String, Val>, ctx: &str) -> Result<(), String> {
    for argument in arguments {
        let mut given = names_of(argument).filter(|name| kw.contains_key(*name));
        if let (Some(one), Some(other)) = (given.next(), given.next()) {
            return Err(format!("{ctx}: '{one}' and '{other}' set the same value, give only one of them"));
        }
    }
    Ok(())
}

/// `places` has the names of the argument that each positional value fills, in order.
fn check_one_place(positional: usize, places: &[&str], kw: &HashMap<String, Val>, ctx: &str) -> Result<(), String> {
    for place in places.iter().take(positional) {
        let Some(name) = names_of(place).find(|name| kw.contains_key(*name)) else {
            continue;
        };
        let first = first_name(place);
        let place = if first == name { String::new() } else { format!(" (as '{first}')") };
        return Err(format!(
            "{ctx}: parameter '{name}' passed both positionally{place} and by keyword (positional order: {})",
            in_order(places)
        ));
    }
    Ok(())
}

/// The same checks for an operation whose places depend on its arguments, so `places` comes from
/// the code that reads them.
pub(crate) fn check_places(positional: usize, places: &[&str], kw: &HashMap<String, Val>, ctx: &str) -> Result<(), String> {
    if positional > places.len() {
        let order = if places.is_empty() { String::new() } else { format!(" ({})", in_order(places)) };
        return Err(format!(
            "{ctx}: takes at most {} positional argument(s){order}, got {positional}",
            places.len()
        ));
    }
    check_one_place(positional, places, kw, ctx)
}

/// `smooth(30)` on its own line has no part before its values, so they take the places that they
/// have in `| smooth(30)`.
pub(crate) fn check_scene_default(name: &str, positional: usize, kw: &HashMap<String, Val>, ctx: &str) -> Result<(), String> {
    match operations::find(name).and_then(|op| op.step.as_ref()) {
        Some(args) => check_places(positional, args.places(), kw, ctx),
        None => Ok(()),
    }
}

fn first_name(argument: &str) -> &str {
    names_of(argument).next().unwrap_or(argument)
}

fn in_order(places: &[&str]) -> String {
    places.iter().map(|place| first_name(place)).collect::<Vec<_>>().join(", ")
}

pub(crate) fn check_allowed_kwargs(
    kw: &HashMap<String, Val>,
    allowed: &[&str],
    ctx: &str,
) -> Result<(), String> {
    if kw.is_empty() {
        return Ok(());
    }
    let mut unknown: Vec<&str> = kw
        .keys()
        .map(|k| k.as_str())
        .filter(|k| !allowed.contains(k))
        .collect();
    if unknown.is_empty() {
        return Ok(());
    }
    unknown.sort_shared();
    let first = unknown[0];
    let suggestion = allowed
        .iter()
        .map(|&cand| (edit_distance(first, cand), cand))
        // With every letter replaced it is another word: `d` is not a spelling of `r`.
        .filter(|&(d, _)| d <= 2 && d < first.len())
        .min_by_key(|&(d, _)| d)
        .map(|(_, cand)| format!(" — did you mean '{cand}'?"))
        .unwrap_or_default();
    if allowed.is_empty() {
        Err(format!(
            "{ctx}: unknown keyword argument '{first}' (accepts positional arguments only)"
        ))
    } else {
        Err(format!(
            "{ctx}: unknown keyword argument '{first}'{suggestion} (valid: {})",
            allowed.join(", ")
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::operations::args;
    use crate::ops;
    use alchemesh_core::primitives::make_box;

    /// Reads the values of `| op(...)` on a box of size 2, as the program does.
    fn read(args: &Args, pos: &[Val], kw: &[(&str, Val)]) -> Result<Given, String> {
        let kw = kw.iter().map(|(name, value)| (name.to_string(), value.clone())).collect();
        check_args(args, pos.len(), &kw, "op")?;
        Given::read(args, pos, &kw, Some(&make_box(2.0, 2.0, 2.0, 1)), "op")
    }

    /// The only argument of a row, read from one value.
    fn one<T: Kind>(argument: &'static [&'static str; 1], value: Val) -> Result<T, String> {
        read(&args(1, argument), &[value], &[]).map(|given| given.get("v"))
    }

    fn text(text: &str) -> Val {
        Val::Str(text.to_string())
    }

    fn numbers(numbers: &[f64]) -> Val {
        Val::List(numbers.iter().map(|number| Val::Num(*number)).collect())
    }

    #[test]
    fn each_kind_gives_the_value_that_the_script_wrote() {
        assert_eq!(one(&["v: number"], Val::Num(-2.5)), Ok(-2.5));
        assert_eq!(one(&["v: angle"], Val::Num(370.0)), Ok(370.0));
        assert_eq!(one(&["v: size"], Val::Num(0.5)), Ok(0.5));
        assert_eq!(one(&["v: 0..1"], Val::Num(1.0)), Ok(1.0));
        assert_eq!(one(&["v: whole"], Val::Num(0.0)), Ok(0_usize));
        assert_eq!(one(&["v: whole 3..512"], Val::Num(3.0)), Ok(3_usize));
        assert_eq!(one(&["v: yes"], Val::Bool(true)), Ok(true));
        assert_eq!(one(&["v: yes"], Val::Num(0.0)), Ok(false));
        assert_eq!(one(&["v: text"], text("Any Word")), Ok("Any Word".to_string()));
        assert_eq!(one(&["v: min/center/max"], text("Center")), Ok("center".to_string()));
        assert_eq!(one(&["v: axis"], Val::BareAxis("y".to_string())), Ok('y'));
        assert_eq!(one(&["v: color"], numbers(&[1.0, 0.5, 0.0])), Ok([1.0, 0.5, 0.0, 1.0]));
        assert_eq!(one(&["v: color"], numbers(&[1.0, 0.5, 0.0, 0.25])), Ok([1.0, 0.5, 0.0, 0.25]));
        assert_eq!(one(&["v: point"], numbers(&[1.0, 2.0, 3.0])), Ok(Vec3::new(1.0, 2.0, 3.0)));
        assert_eq!(one(&["v: points"], numbers(&[1.0, 2.0, 3.0])), Ok(vec![Vec3::new(1.0, 2.0, 3.0)]));
        let two = Val::List(vec![numbers(&[0.0, 0.0, 0.0]), numbers(&[1.0, 2.0, 3.0])]);
        assert_eq!(one(&["v: points"], two), Ok(vec![Vec3::ZERO, Vec3::new(1.0, 2.0, 3.0)]));
    }

    #[test]
    fn a_part_is_shared_and_faces_are_the_ones_of_the_part_that_changes() {
        let part = Arc::new(make_box(1.0, 1.0, 1.0, 1));
        let given: Arc<PolyMesh> = one(&["v: part"], Val::Mesh(Arc::clone(&part))).expect("a part");
        assert!(Arc::ptr_eq(&given, &part), "the mesh was copied");

        let faces: FaceSelector = one(&["v: faces"], text("top")).expect("a box has a top");
        assert_eq!(faces.select(&part).len(), 1);
    }

    #[test]
    fn a_value_of_another_kind_or_out_of_the_limits_is_refused() {
        let refused: [(&'static [&'static str; 1], Val, &str); 20] = [
            (&["v: number"], text("a"), "op: expected number"),
            (&["v: size"], Val::Num(0.0), "op: v must be a finite size > 1e-9 (got 0)"),
            (&["v: size"], Val::Num(-1.0), "op: v must be a finite size > 1e-9 (got -1)"),
            (&["v: size"], Val::Num(f64::INFINITY), "op: v must be a finite size > 1e-9 (got inf)"),
            (&["v: 0..1"], Val::Num(1.5), "op: v must be from 0 to 1 (got 1.5)"),
            (&["v: 0..1"], Val::Num(-0.5), "op: v must be from 0 to 1 (got -0.5)"),
            (&["v: angle -90..90"], Val::Num(91.0), "op: v must be from -90 to 90 (got 91)"),
            (&["v: 0..1"], Val::Num(f64::NAN), "op: v must be from 0 to 1 (got NaN)"),
            (&["v: whole"], Val::Num(2.5), "op: v must be whole numbers >= 0 (got 2.5)"),
            (&["v: whole"], Val::Num(-1.0), "op: v must be whole numbers >= 0 (got -1)"),
            (&["v: whole 3..512"], Val::Num(2.0), "op: v must be from 3 to 512 (got 2)"),
            (&["v: yes"], text("true"), "op: expected bool"),
            (&["v: text"], Val::Num(1.0), "op: expected string"),
            (&["v: min/center/max"], text("middle"), "op: v must be one of min, center, max (got 'middle')"),
            (&["v: axis"], text("up"), "op: invalid axis 'up' (use x, y, z)"),
            (&["v: color"], numbers(&[1.0, 0.5]), "op: expected RGB (r, g, b) or RGBA (r, g, b, a) tuple"),
            (&["v: point"], numbers(&[1.0, 2.0]), "op: expected 3-tuple (x, y, z)"),
            (&["v: points"], Val::Num(1.0), "op: expected (x,y,z) or [(x,y,z), ...]"),
            (&["v: part"], Val::Num(1.0), "op: expected mesh"),
            (&["v: faces"], text("lid"), "op: 'lid' matched 0 faces"),
        ];
        for (argument, value, wanted) in refused {
            let error = read(&args(1, argument), &[value], &[]).err().unwrap_or_default();
            assert!(error.starts_with(wanted), "{argument:?}: {error}");
        }
    }

    #[test]
    fn a_value_comes_from_its_place_from_any_of_its_names_or_from_the_row() {
        let row = args(2, &["a first: number", "b second: number = a", "c: whole = 7", "d: point = (0, 0, 1)", "e: axis = z", "f: yes = true", "g: x/y = y"]);
        let given = read(&row, &[Val::Num(1.0)], &[("second", Val::Num(2.0)), ("f", Val::Bool(false))]).expect("valid");
        assert_eq!((given.get::<f64>("a"), given.get::<f64>("b"), given.get::<usize>("c")), (1.0, 2.0, 7));
        assert_eq!((given.get::<Vec3>("d"), given.get::<char>("e")), (Vec3::Z, 'z'));
        assert_eq!((given.get::<bool>("f"), given.get::<String>("g")), (false, "y".to_string()));

        let given = read(&row, &[], &[("first", Val::Num(5.0))]).expect("valid");
        assert_eq!((given.get::<f64>("a"), given.get::<f64>("b")), (5.0, 5.0), "b is the same as a");
    }

    #[test]
    fn a_call_that_the_row_does_not_describe_is_refused() {
        let row = args(2, &["length long: number", "width: number = 1", "deep: number"]);
        let one = Val::Num(1.0);
        for (pos, kw, wanted) in [
            (vec![], vec![], "op: missing argument 'length' (pos 0)"),
            (vec![one.clone()], vec![], "op: missing argument 'deep'"),
            (vec![one.clone(); 3], vec![], "op: takes at most 2 positional argument(s), got 3; keywords: length, long, width, deep"),
            (vec![one.clone()], vec![("long", one.clone())], "op: parameter 'long' passed both positionally (as 'length')"),
            (vec![], vec![("long", one.clone()), ("length", one.clone())], "op: 'length' and 'long' set the same value"),
            (vec![one.clone()], vec![("widht", one)], "op: unknown keyword argument 'widht' \u{2014} did you mean 'width'?"),
        ] {
            let error = read(&row, &pos, &kw).err().unwrap_or_default();
            assert!(error.starts_with(wanted), "{error}");
        }
    }

    /// A word that is not a kind, a limit that is not a number and a default that its own kind refuses
    /// would only show when a script runs the operation.
    #[test]
    fn every_row_of_the_table_can_be_read() {
        for op in ops::ROWS {
            for args in [&op.call, &op.step].into_iter().flatten() {
                for argument in args.arguments {
                    let Some((_, described)) = argument.split_once(": ") else { continue };
                    let (kind, default) = described.split_once(" = ").unwrap_or((described, ""));
                    if let Some((least, most)) = kind.rsplit(' ').next().and_then(|limits| limits.split_once("..")) {
                        assert!(bound(least) < bound(most), "{:?}: {argument}", op.names);
                    }
                    let is_earlier = args.arguments.iter().take_while(|other| *other != argument).any(|other| first_name(other) == default);
                    let part = make_box(1.0, 1.0, 1.0, 1);
                    let read = read_value("v", kind, &default_value(default), Some(&part), "op");
                    assert!(default.is_empty() || is_earlier || read.is_ok(), "{:?}: {argument}", op.names);
                }
            }
        }
    }
}
