//! The arguments of a call: what the row of an operation in the table accepts, checked once for every
//! operation.

use crate::operations::{self, Args, Operation, When};
use crate::pipeline::{edit_distance, Val};
use alchemesh_core::sorting::SharedSort as _;
use std::collections::HashMap;

/// Refuses what the operation would ignore: a keyword that it does not have, a positional argument
/// too many, and an argument that is given twice.
pub(crate) fn check_args(args: &Args, positional: usize, kw: &HashMap<String, Val>, ctx: &str) -> Result<(), String> {
    let names = args.names();
    check_allowed_kwargs(kw, &names, ctx)?;
    let max = args.positional;
    if positional > max {
        let keywords = match names.as_slice() {
            [] => String::new(),
            names => format!("; keywords: {}", names.join(", ")),
        };
        return Err(format!("{ctx}: takes at most {max} positional argument(s), got {positional}{keywords}"));
    }
    check_one_name(args.arguments, kw, ctx)?;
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
        let by_name = args.arguments[place].split(' ').find_map(|name| Some((name, kw.get(name)?)));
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
        let mut given = argument.split(' ').filter(|name| kw.contains_key(*name));
        if let (Some(one), Some(other)) = (given.next(), given.next()) {
            return Err(format!("{ctx}: '{one}' and '{other}' set the same value, give only one of them"));
        }
    }
    Ok(())
}

/// `places` has the names of the argument that each positional value fills, in order.
fn check_one_place(positional: usize, places: &[&str], kw: &HashMap<String, Val>, ctx: &str) -> Result<(), String> {
    for place in places.iter().take(positional) {
        let Some(name) = place.split(' ').find(|name| kw.contains_key(*name)) else {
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
    argument.split(' ').next().unwrap_or(argument)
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
