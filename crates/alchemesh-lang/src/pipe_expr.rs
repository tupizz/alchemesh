//! Expression and list-comprehension helpers for `Alchemesh-Pipe`.

use crate::arguments::refused;
use crate::pipeline::Val;
use std::collections::HashMap;

/// Normalizes `-0.0` to `0.0` so zero never prints or exports as `-0`.
pub(crate) fn no_negative_zero(v: f64) -> f64 {
    if v == 0.0 {
        0.0
    } else {
        v
    }
}

/// Python-compatible floored division `a // b` (`(a // b) * b + (a % b) == a`); `None` when `b == 0.0`.
pub(crate) fn floored_div(a: f64, b: f64) -> Option<f64> {
    if b == 0.0 {
        return None;
    }
    let rem = a % b;
    let mut div = (a - rem) / b;
    if rem != 0.0 && (b < 0.0) != (rem < 0.0) {
        div -= 1.0;
    }
    Some(no_negative_zero(div.round()))
}

/// `a % b` as in Python: remainder takes the sign of `b`, so `-1 % 3` is 2. `None` when `b` is 0.
pub(crate) fn floored_rem(a: f64, b: f64) -> Option<f64> {
    if b == 0.0 {
        return None;
    }
    let r = a % b;
    let r = if r != 0.0 && (r < 0.0) != (b < 0.0) {
        r + b
    } else {
        r
    };
    Some(no_negative_zero(r))
}

/// Whole signed integer helper for `range(start, stop, step)` bounds.
fn whole_int(v: f64, ctx: &str) -> Result<i64, String> {
    if v.is_finite() && v.fract() == 0.0 && v.abs() <= 1.0e9 {
        Ok(v as i64)
    } else {
        Err(format!(
            "{ctx}: range bounds/step must be finite whole integers (got {v})"
        ))
    }
}

/// The numbers of `range(stop)` / `range(start, stop[, step])`. Nothing is made until they are read.
pub(crate) fn range_items(
    pos: Vec<Val>,
    kw: HashMap<String, Val>,
    ctx: &str,
) -> Result<impl ExactSizeIterator<Item = Val>, String> {
    if !kw.is_empty() {
        return Err(refused(ctx, "range() accepts positional arguments only"));
    }
    let (start, stop, step) = match pos.len() {
        1 => (0i64, whole_int(pos[0].as_num(ctx)?, ctx)?, 1i64),
        2 => (
            whole_int(pos[0].as_num(ctx)?, ctx)?,
            whole_int(pos[1].as_num(ctx)?, ctx)?,
            1i64,
        ),
        3 => (
            whole_int(pos[0].as_num(ctx)?, ctx)?,
            whole_int(pos[1].as_num(ctx)?, ctx)?,
            whole_int(pos[2].as_num(ctx)?, ctx)?,
        ),
        n => return Err(format!("{ctx}: range() takes 1 to 3 arguments, got {n}")),
    };
    if step == 0 {
        return Err(refused(ctx, "range() step must not be 0"));
    }
    let count: i64 = if step > 0 {
        if stop <= start {
            0
        } else {
            (stop - start + step - 1) / step
        }
    } else if stop >= start {
        0
    } else {
        (start - stop + (-step) - 1) / (-step)
    };
    Ok((0..count as usize).map(move |index| Val::Num((start + index as i64 * step) as f64)))
}

/// What a value is, in the words of an error.
fn kind_of(value: &Val) -> String {
    match value {
        Val::List(_) => "a list".to_string(),
        Val::Num(number) => format!("number '{number}'"),
        Val::Bool(holds) => format!("bool '{holds}'"),
        Val::Str(text) | Val::BareAxis(text) => format!("string \"{text}\""),
        Val::Mesh(_) => "a mesh".to_string(),
        Val::Lambda(_) => "a function".to_string(),
    }
}

/// Extracts a list iterable for `[expr for x in list]`.
pub(crate) fn expect_comp_list(value: Val, ctx: &str) -> Result<Vec<Val>, String> {
    match value {
        Val::List(items) => Ok(items),
        other => Err(format!("{ctx}: expected 'range(...)' or list after 'in', got {}", kind_of(&other))),
    }
}

/// Splits one comprehension element into `want` values for `for (a, b, ...) in xs`.
/// `idx` is the element's 0-based position in a list of `count` elements.
pub(crate) fn unpack_comp_item(
    item: Val,
    want: usize,
    idx: usize,
    count: usize,
    ctx: &str,
) -> Result<Vec<Val>, String> {
    let at = format!("{ctx}: element {} of {count}", idx + 1);
    match item {
        Val::List(values) if values.len() == want => Ok(values),
        Val::List(values) => Err(format!("{at} has {} values, expected {want}", values.len())),
        other => {
            let unit = if want == 1 { "value" } else { "values" };
            Err(format!("{at} is {}, expected {want} {unit}", kind_of(&other)))
        }
    }
}

/// Actionable error for statement-level `for x in ...` pointing to list comprehensions.
pub(crate) fn statement_for_error(stmt_line: usize) -> String {
    format!(
        "line {stmt_line}: Alchemesh-Pipe has no imperative 'for' loop; use a list comprehension instead: [expr for x in range(n)] or [expr for x in list] (e.g. union([box(1, 1, 1, at=(x, 0, 0)) for x in [-2, 0, 2]]))"
    )
}

/// Error for a statement that starts with `//`: it is floor division here, and comments use `#`.
pub(crate) fn line_comment_error(line: usize) -> String {
    format!("line {line}: '//' is floor division, not a comment; start comments with '#'")
}
