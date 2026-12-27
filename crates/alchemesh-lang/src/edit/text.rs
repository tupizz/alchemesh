//! Changes of a text, and how a number is written.

use crate::operations;
use crate::syntax::read;
use crate::syntax::tree::Span;
use alchemesh_core::sorting::SharedSort as _;

pub(super) struct Edit {
    pub(super) span: Span,
    pub(super) text: String,
}

impl Edit {
    pub(super) fn replace(span: Span, text: impl Into<String>) -> Self {
        Self { span, text: text.into() }
    }

    pub(super) fn insert(at: usize, text: impl Into<String>) -> Self {
        Self::replace(Span { start: at, end: at }, text)
    }
}

/// No two edits touch the same bytes. Of two that start in one place, the first one is an insertion.
/// The error is a comment that would be lost.
pub(super) fn apply(script: &str, mut edits: Vec<Edit>) -> Result<String, String> {
    edits.sort_shared_by_key(|edit| edit.span.start);
    let mut text = script.to_string();
    for Edit { span, text: new } in edits.iter().rev() {
        if let Some(comment) = comments(&script[span.start..span.end]).find(|comment| !new.contains(*comment)) {
            return Err(format!("this change would remove the comment `{comment}`. Put it at the end of the statement first"));
        }
        text.replace_range(span.start..span.end, new);
    }
    Ok(text)
}

/// Puts blanks in a piece of a text, so that everything after it keeps its line and its place.
pub(super) fn blank(text: &mut String, span: Span) {
    let blanks = text[span.start..span.end].bytes().map(|byte| if byte == b'\n' { '\n' } else { ' ' }).collect::<String>();
    text.replace_range(span.start..span.end, &blanks);
}

/// A script with blanks in the place of the statements that are not well written, and where each of
/// those starts, with its error. An open bracket goes on until the next line that starts a statement.
pub(super) fn without_unfinished(script: &str) -> Result<(String, Vec<(usize, String)>), String> {
    let mut text = script.to_string();
    let Err(error) = read(script) else { return Ok((text, Vec::new())) };
    // Empty lines before a piece give its error the right line.
    let error_in = |span: Span| read(&format!("{}{}", "\n".repeat(script[..span.start].matches('\n').count()), &script[span.start..span.end])).err();
    let mut broken = Vec::new();
    for statement in pieces(script, Span { start: 0, end: script.len() }, starts_statement) {
        if error_in(statement).is_none() {
            continue;
        }
        // Only now a line such as `inst(...)` is a statement: in a good one it can be an item of a list.
        for piece in pieces(script, statement, stands_alone) {
            if let Some(error) = error_in(piece) {
                blank(&mut text, piece);
                broken.push((piece.start, error));
            }
        }
    }
    // A name of an argument at the start of a line looks like a statement, and then nothing is sure.
    if broken.is_empty() || read(&text).is_err() { Err(error) } else { Ok((text, broken)) }
}

/// The pieces of `whole`, which start at its start and at each later line that `starts` one.
fn pieces(script: &str, whole: Span, starts: fn(&str) -> bool) -> Vec<Span> {
    let lines = script[whole.start..whole.end].match_indices('\n').map(|(end, _)| whole.start + end + 1);
    let mut from = vec![whole.start];
    from.extend(lines.filter(|start| *start < whole.end && starts(&script[*start..])));
    let ends = from.iter().skip(1).copied().chain([whole.end]);
    from.iter().zip(ends).map(|(start, end)| Span { start: *start, end }).collect()
}

/// `inst(...)`, `camera(...)` or a function of the script, on a line of its own
fn stands_alone(line: &str) -> bool {
    let word = line.find(|c: char| !c.is_ascii_alphanumeric() && c != '_').unwrap_or(line.len());
    line[word..].starts_with('(') && word > 0 && operations::find(&line[..word]).is_none_or(|known| known.alone)
}

/// `name = value`, `def` or `assert`
fn starts_statement(line: &str) -> bool {
    let word = line.find(|c: char| !c.is_ascii_alphanumeric() && c != '_').unwrap_or(line.len());
    let rest = line[word..].trim_start_matches([' ', '\t']);
    let is_name = !line.starts_with(|c: char| c.is_ascii_digit()) && word > 0;
    is_name && (matches!(&line[..word], "def" | "assert") || (rest.starts_with('=') && !rest.starts_with("==")))
}

/// The line that an error names.
pub(super) fn line_of(error: &str) -> Option<usize> {
    let number = error.split_once("line ")?.1;
    number[..number.find(|c: char| !c.is_ascii_digit())?].parse().ok()
}

/// The comments of a piece of a script. The piece does not start inside of a text or of a comment.
pub(super) fn comments(text: &str) -> impl Iterator<Item = &str> {
    let mut rest = text;
    std::iter::from_fn(move || loop {
        let at = rest.find(['#', '"', '\''])?;
        let sign = &rest[at..=at];
        let inside = &rest[at + 1..];
        if sign == "#" {
            let end = at + 1 + inside.find('\n').unwrap_or(inside.len());
            let comment = rest[at..end].trim_end();
            rest = &rest[end..];
            return Some(comment);
        }
        rest = &inside[inside.find(sign)? + 1..];
    })
}

/// A number without the noise of floating point: `0.1 + 0.2` is `0.3`.
pub(super) fn written(value: f64) -> String {
    let clean: f64 = format!("{value:.11e}").parse().unwrap_or(value);
    if clean.abs() < 1e-12 {
        return "0".to_string();
    }
    clean.to_string()
}

pub(super) fn list(values: &[f64]) -> String {
    values.iter().map(|value| written(*value)).collect::<Vec<_>>().join(", ")
}

/// A result of sines and cosines, without the digits that they get wrong. `size` is the length or the
/// angle that they worked on.
pub(super) fn settled(value: f64, size: f64) -> f64 {
    if size == 0.0 {
        return value;
    }
    let digits = 10f64.powi(7 - size.abs().log10().floor() as i32);
    let fine = (value * digits).round();
    // The opposite of a gesture starts from a rounded number, and ends a few of the last digits away.
    let round = (fine / 100.0).round() * 100.0;
    if (fine - round).abs() <= 3.0 { round / digits } else { fine / digits }
}
