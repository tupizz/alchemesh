//! Error-path repair for Alchemesh-Pipe: turn a failed line into one verified, corrected line.
//!
//! An agent that has never read the spec writes what it already knows (OpenSCAD, CadQuery,
//! bpy habits). Instead of answering with the full list of accepted names, a failed eval
//! ends with `; fix: <corrected line>`, so the error message teaches the language.
//!
//! Guarantees:
//! - Runs only after the canonical parse/eval has already failed, so every script that
//!   works today evaluates exactly as before. The grammar is unchanged.
//! - A fix is shown only when re-evaluating the patched script on a copy of the scene gets
//!   past the failing line. Otherwise the original error stays as it was (plus, at most, a
//!   short hint).
//! - A fix keeps the meaning of the line. Running is not enough: `rotate_z(90)` as `rotate(90)`
//!   runs, and turns the part around X. When the meaning is in doubt there is no fix.

use alchemesh_core::sorting::SharedSort as _;
use crate::operations;
use crate::pipeline::{edit_distance, RENDER_SCENE_NAMES};
use crate::syntax;
use std::cmp::Ordering;
use std::collections::BTreeSet;

/// What a known-but-foreign name maps to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Synonym {
    /// Same meaning under an Alchemesh name; the rename is offered as the fix.
    Rename(&'static str),
    /// The nearest operation, which does something else; it is named, and never written as a fix.
    Near(&'static str),
    /// No direct equivalent; a short pointer to the Alchemesh way.
    Hint(&'static str),
}

/// Names agents bring from OpenSCAD, CadQuery, build123d and bpy that edit distance gets
/// wrong (`cube` is closest to `tube`, `hole` to `move`). In lower case.
const FOREIGN: &[(&[&str], Synonym)] = {
    use Synonym::{Hint, Near, Rename};
    &[
        (&["cube", "cuboid", "block"], Rename("box")),
        (&["ball"], Rename("sphere")),
        (&["donut", "doughnut"], Rename("torus")),
        (&["circle"], Rename("circle2d")),
        (&["difference", "subtract", "minus"], Rename("cut")),
        (&["intersection"], Rename("intersect")),
        (&["fuse", "join", "combine"], Rename("add")),
        (&["translated", "moved"], Rename("move")),
        (&["rotated"], Rename("rot")),
        (&["scaled"], Rename("scale")),
        // mirror() keeps the original half too.
        (&["mirrored"], Near("mirror")),
        (&["fillet", "chamfer"], Rename("bevel")),
        (&["hollow"], Rename("shell")),
        // subsurf() rounds the shape, and subdividing only splits its faces.
        (&["subdivide"], Near("subsurf")),
        (&["colour"], Rename("color")),
        (&["linear_pattern"], Rename("array")),
        (
            &["polar_pattern", "circular_pattern", "polar_array"],
            Rename("radial"),
        ),
        (
            &["clone", "copy", "duplicate"],
            Hint("a second name is a copy: b = a | move(x, y, z)"),
        ),
        (
            &["hole", "cbore_hole", "csk_hole", "cborehole", "cskhole"],
            Hint("no hole op: | cut(cyl(r, h)) with h taller than the part"),
        ),
        (
            &["linear_extrude", "polygon", "polyline"],
            Hint("use extrude2d([(x,y),...], z0, z1)"),
        ),
        (&["rotate_extrude"], Hint("use revolve([(r,z),...])")),
        (
            &["minkowski"],
            Hint("no minkowski op; use bevel(edges, w, segs=3) or shell(t)"),
        ),
        (
            &["workplane"],
            Hint("no workplanes: name = box(...) | cut(...)"),
        ),
    ]
};

pub(crate) fn synonym(name: &str) -> Option<Synonym> {
    let name = name.to_ascii_lowercase();
    let row = FOREIGN
        .iter()
        .find(|(names, _)| names.contains(&name.as_str()))?;
    Some(row.1)
}

/// Whether one letter too many, missing, wrong or swapped turns `meant` into `written`. A digit is
/// never a typo: `box2d` is not a `box`.
fn one_letter_off(written: &str, meant: &str) -> bool {
    let digits = |s: &str| s.chars().filter(char::is_ascii_digit).collect::<String>();
    digits(written) == digits(meant) && edit_distance(written, meant) == 1
}

/// Whether `written` can only be a typo of `meant`. One letter makes another word of a short name
/// (`wall` and `ball`, `spin` and `sin`), so the kinds that do this most need a longer name.
fn is_typo(written: &str, meant: &str) -> bool {
    let letters = |s: &str| {
        let mut letters: Vec<char> = s.chars().collect();
        letters.sort_shared();
        letters
    };
    let shortest = match written.len().cmp(&meant.len()) {
        Ordering::Less => 3,
        Ordering::Greater => 4,
        Ordering::Equal if letters(written) == letters(meant) => 4,
        Ordering::Equal => 6,
    };
    meant.len() >= shortest && one_letter_off(written, meant)
}

/// The name that was meant, ours or foreign, when one typo explains what was written and no other
/// operation is as close.
pub(crate) fn misspelled(written: &str) -> Option<&'static str> {
    let written = written.to_ascii_lowercase();
    // `| load()` is a function in the wrong place and `lamp` a word for light(), not typos of `lod`
    // and `clamp`.
    if operations::find(&written).is_some() || RENDER_SCENE_NAMES.contains(&written.as_str()) {
        return None;
    }
    let runs = |name| match synonym(name) {
        Some(Synonym::Rename(ours) | Synonym::Near(ours)) => operations::find(ours),
        Some(Synonym::Hint(_)) => None,
        None => operations::find(name),
    };
    let same = |a, b| matches!((runs(a), runs(b)), (Some(a), Some(b)) if std::ptr::eq(a, b));
    let foreign = FOREIGN.iter().flat_map(|(names, _)| *names).copied();
    let names = operations::call_names().into_iter().chain(foreign);
    let close: Vec<_> = names
        .filter(|name| one_letter_off(&written, name))
        .collect();
    let meant = *close.iter().find(|name| is_typo(&written, name))?;
    close
        .iter()
        .all(|name| *name == meant || same(name, meant))
        .then_some(meant)
}

const MAX_ROUNDS: usize = 4;
const MAX_FIXED_LINES: usize = 5;
const MAX_SRC_BYTES: usize = 64 * 1024;
/// Verification evals per failed script, across all lines (each one re-runs the script).
const MAX_VERIFY_EVALS: usize = 12;

/// Annotate a failed Pipe eval error with verified fixes (or a hint when none verifies).
/// `try_eval` evaluates a patched script on a scratch copy of the pre-eval scene.
///
/// Nothing is calculated until every line can be read and has no unknown step, so those mistakes are
/// fixed first, and only by reading. `known` finds both. Then the search goes down the script again and calculates (up to
/// `MAX_FIXED_LINES` lines in all), so one round trip covers several foreign lines.
pub(crate) fn annotate(
    src: &str,
    err: String,
    known: impl Fn(&str) -> Result<(), String>,
    mut try_eval: impl FnMut(&str) -> Result<(), String>,
) -> String {
    if src.len() > MAX_SRC_BYTES {
        return err;
    }
    let mut evals = 0usize;
    let mut try_eval = move |patched: &str| {
        evals += 1;
        if evals > MAX_VERIFY_EVALS {
            return Err("repair budget spent".to_string());
        }
        try_eval(patched)
    };
    let mut repair = Repair {
        lines: src.split('\n').map(|l| l.trim_end_matches('\r').to_string()).collect(),
        fixed: BTreeSet::new(),
        notes: Vec::new(),
    };
    let hint = error_line(&err).and_then(|n| line_hint(repair.lines.get(n.wrapping_sub(1))?));

    let left = if known(src).is_ok() {
        repair.fix_down(err.clone(), &mut try_eval)
    } else {
        repair.fix_without_running_first(&known, &mut try_eval)
    };
    if repair.fixed.is_empty() {
        return match hint {
            Some(h) if !err.contains(h) => format!("{err}; hint: {h}"),
            _ => err,
        };
    }
    let mut out = strip_accepted_list(&err);
    for note in repair.notes {
        out.push_str("; note: ");
        out.push_str(note);
    }
    let single = repair.fixed.len() == 1 && repair.fixed.first().copied() == error_line(&err);
    for n in repair.fixed {
        let fixed = repair.lines[n - 1].trim();
        let label = if single {
            "fix".to_string()
        } else {
            format!("fix line {n}")
        };
        if fixed.is_empty() {
            out.push_str(&format!("; {label}: delete line {n} (not Alchemesh-Pipe)"));
        } else {
            out.push_str(&format!("; {label}: {fixed}"));
        }
    }
    // The fixed script still fails further down: show that error now to save a round trip.
    if let Some(next) = left.filter(|next| *next != err) {
        out.push_str("; next: ");
        out.push_str(&strip_accepted_list(&next));
    }
    out
}

/// A script on its way to one that runs.
struct Repair {
    lines: Vec<String>,
    /// The numbers of the lines that changed.
    fixed: BTreeSet<usize>,
    notes: Vec<&'static str>,
}

impl Repair {
    /// Fixes the mistakes of writing and then the unknown steps, which only takes reading, and then what
    /// fails when the script runs. Keeps the fixes of the lines that ran, and returns the error that is left.
    fn fix_without_running_first(
        &mut self,
        known: &impl Fn(&str) -> Result<(), String>,
        try_eval: &mut impl FnMut(&str) -> Result<(), String>,
    ) -> Option<String> {
        let mut unread = None;
        let mut has_unknown_step = false;
        for finds_steps in [false, true] {
            let mut read = |patched: &str| if finds_steps { known(patched) } else { syntax::read(patched).map(|_| ()) };
            let Err(err) = read(&self.lines.join("\n")) else { continue };
            has_unknown_step |= finds_steps;
            let left = self.fix_down(err, &mut read);
            // The lines above the one that has no fix can still show whether theirs run.
            let mut above = left.clone();
            while let Some(n) = above.as_deref().and_then(error_line) {
                self.lines.truncate(n.min(self.lines.len()).saturating_sub(1));
                above = read(&self.lines.join("\n")).err();
            }
            self.fixed.retain(|n| *n <= self.lines.len());
            unread = left.or(unread);
        }
        // A line above an unknown step can have another mistake, which only running it finds.
        if self.fixed.is_empty() && !(has_unknown_step && self.lines.iter().any(|line| !line.trim().is_empty())) {
            return unread;
        }
        let Err(first) = try_eval(&self.lines.join("\n")) else {
            return unread;
        };
        let left = self.fix_down(first, try_eval);
        let reached = left.as_deref().map_or(usize::MAX, |e| error_line(e).unwrap_or(0));
        self.fixed.retain(|n| *n < reached);
        left.or(unread)
    }

    /// Fixes the line of `err`, and then the lines below that fail, until `check` accepts the script
    /// or a line has no fix. Returns the error that is left.
    fn fix_down(&mut self, mut err: String, check: &mut impl FnMut(&str) -> Result<(), String>) -> Option<String> {
        let mut last = 0;
        while self.fixed.len() < MAX_FIXED_LINES {
            let Some(n) = error_line(&err).filter(|n| (last + 1..=self.lines.len()).contains(n)) else {
                break;
            };
            let Some((fixed, notes, next_err)) = find_fix(&self.lines, n, &err, check) else {
                break;
            };
            for note in notes {
                if !self.notes.contains(&note) {
                    self.notes.push(note);
                }
            }
            self.lines[n - 1] = fixed;
            self.fixed.insert(n);
            err = next_err?;
            last = n;
        }
        Some(err)
    }
}

/// Rewrite line `n` until `check` gets past it. Returns the fixed line, any notes, and the next
/// error further down the script (if the patched script still fails).
fn find_fix(
    lines: &[String],
    n: usize,
    err: &str,
    check: &mut impl FnMut(&str) -> Result<(), String>,
) -> Option<(String, Vec<&'static str>, Option<String>)> {
    let mut cur = lines[n - 1].clone();
    let mut cur_err = err.to_string();
    let mut notes: Vec<&'static str> = Vec::new();
    for _ in 0..MAX_ROUNDS {
        let (next, note) = rewrite(&cur, &cur_err)?;
        if next == cur {
            return None;
        }
        if let Some(note) = note {
            if !notes.contains(&note) {
                notes.push(note);
            }
        }
        cur = next;
        // Keep the line slot (even when deleting) so later line numbers stay comparable.
        let patched: Vec<&str> = lines
            .iter()
            .enumerate()
            .map(|(i, l)| if i + 1 == n { cur.as_str() } else { l.as_str() })
            .collect();
        match check(&patched.join("\n")) {
            Ok(()) => return Some((cur, notes, None)),
            Err(e) => match error_line(&e) {
                Some(m) if m > n => return Some((cur, notes, Some(e))),
                Some(m) if m == n && e != cur_err => cur_err = e,
                _ => return None,
            },
        }
    }
    None
}

/// `line N: ...` → N.
pub(crate) fn error_line(err: &str) -> Option<usize> {
    let rest = err.strip_prefix("line ")?;
    rest[..rest.find(':')?].trim().parse().ok()
}

/// Drop the `; accepted: a, b, c, ...` list once a concrete fix makes it redundant.
fn strip_accepted_list(err: &str) -> String {
    let Some(start) = err.find("; accepted: ") else {
        return err.to_string();
    };
    let tail = &err[start..];
    match tail.find(" (usage:") {
        Some(u) => format!("{}{}", &err[..start], &tail[u..]),
        None => err[..start].to_string(),
    }
}

/// Pointers for constructs that have no one-line rewrite.
fn line_hint(line: &str) -> Option<&'static str> {
    let t = line.trim();
    if let Some((_, value)) = find_kwarg(t, "center").and_then(|i| t[i..].split_once('=')) {
        if value.trim_start().to_ascii_lowercase().starts_with("false") {
            return Some("box is centered on the origin; without center=false, add | move(w/2, d/2, h/2) for a corner there");
        }
    }
    if t.starts_with("for ") && t.ends_with(':') {
        return Some("no for-blocks: build a list [expr for i in range(n)] and add/cut it, or use array(n, step) / radial(n, r=)");
    }
    if t.starts_with("with ") && t.ends_with(':') {
        return Some("no context managers: name = prim(...) | op(...)");
    }
    if t.starts_with("def ") && t.ends_with(':') {
        return Some("macros are one line: def name(a, b=1) = expr");
    }
    if t.starts_with("module ") || t.contains('{') {
        return Some("no { } blocks: name = box(...) | cut(cyl(...)) | move(x, y, z)");
    }
    None
}

// ---------------------------------------------------------------------------------------
// Line rewrites. Each round applies the first rule that matches the current error.
// ---------------------------------------------------------------------------------------

type Rewrite = (String, Option<&'static str>);

fn rewrite(line: &str, err: &str) -> Option<Rewrite> {
    let rules: [fn(&str, &str) -> Option<Rewrite>; 11] = [
        drop_import_line,
        slash_comment,
        openscad_fn,
        method_chain,
        diameter,
        unknown_kwarg,
        unknown_name,
        mesh_arithmetic,
        unwrap_vector_arg,
        named_color,
        bool_center_kwarg,
    ];
    rules
        .iter()
        .find_map(|rule| rule(line, err).filter(|(next, _)| next != line))
}

/// `import cadquery as cq`, `from build123d import *` → delete the line.
fn drop_import_line(line: &str, _err: &str) -> Option<Rewrite> {
    let t = line.trim_start();
    let is_import = (t.starts_with("import ")
        || t.starts_with("from ")
        || t.starts_with("using ")
        || t.starts_with("include <"))
        && !t.contains('(')
        && !t.contains('=');
    is_import.then(|| (String::new(), None))
}

/// Trailing `// comment` → `# comment` (skip floor-division syntax/arithmetic errors and
/// lines where the parser already explained `//` vs `#`).
fn slash_comment(line: &str, err: &str) -> Option<Rewrite> {
    if err.contains("arithmetic:")
        || err.contains("start comments with '#'")
        || err.contains("unexpected '//'")
        || err.contains("unexpected end of input")
    {
        return None;
    }
    let i = find_outside_strings(line, "//")?;
    if line[i + 2..].trim().is_empty() {
        return None;
    }
    Some((format!("{}#{}", &line[..i], &line[i + 2..]), None))
}

/// OpenSCAD `$fn=64` → `segs=64`.
fn openscad_fn(line: &str, err: &str) -> Option<Rewrite> {
    if !err.contains("unexpected character '$'") {
        return None;
    }
    let mut out = line.replace("$fn", "segs");
    for special in ["$fa", "$fs"] {
        while let Some(i) = out.find(special) {
            let (start, end) = kwarg_span(&out, i)?;
            out.replace_range(start..end, "");
        }
    }
    Some((out, None))
}

/// CadQuery/build123d/three.js chaining: `box(1,1,1).cut(x)` → `box(1,1,1) | cut(x)`.
fn method_chain(line: &str, err: &str) -> Option<Rewrite> {
    if !err.contains("unexpected character '.'") {
        return None;
    }
    let chars: Vec<char> = line.chars().collect();
    let in_str = string_mask(&chars);
    let mut out = String::with_capacity(line.len() + 8);
    let mut changed = false;
    for (i, &c) in chars.iter().enumerate() {
        if c == '.' && !in_str[i] && is_method_dot(&chars, i) {
            out.push_str(" | ");
            changed = true;
        } else {
            out.push(c);
        }
    }
    changed.then_some((out, None))
}

fn is_method_dot(chars: &[char], i: usize) -> bool {
    let next_ident = chars
        .get(i + 1)
        .is_some_and(|c| c.is_ascii_alphabetic() || *c == '_');
    if !next_ident || i == 0 {
        return false;
    }
    let prev = chars[i - 1];
    if prev == ')' || prev == ']' {
        return true;
    }
    if !(prev.is_ascii_alphanumeric() || prev == '_') {
        return false;
    }
    // The token before the dot must be an identifier, not a number like `1.` in `1.e3`.
    let mut j = i;
    while j > 0 && (chars[j - 1].is_ascii_alphanumeric() || chars[j - 1] == '_') {
        j -= 1;
    }
    chars[j].is_ascii_alphabetic() || chars[j] == '_'
}

/// The span of `key=value` in a call of `name`.
fn find_argument(line: &str, name: &str, key: &str) -> Option<(usize, usize)> {
    let mut from = 0;
    while let Some((_, open, close)) = find_call(&line[from..], name) {
        let (open, close) = (from + open + 1, from + close);
        if let Some(i) = find_kwarg(&line[open..close], key) {
            let start = open + i;
            let argument = split_top_level(&line[start..close]).first()?.len();
            return Some((start, start + argument));
        }
        from = open;
    }
    None
}

/// `cylinder(d=10, h=5)` → `cylinder(r=10/2, h=5)`, where the part has one radius.
fn diameter(line: &str, err: &str) -> Option<Rewrite> {
    let key = quoted_after(err, "unknown keyword argument '")?;
    let name = quoted_call_name(err)?;
    let one_radius = [
        "cyl",
        "cylinder",
        "sphere",
        "icosphere",
        "capsule",
        "circle2d",
    ];
    if !matches!(key.as_str(), "d" | "dia" | "diameter") || !one_radius.contains(&name.as_str()) {
        return None;
    }
    let (start, end) = find_argument(line, &name, &key)?;
    let value = line[start..end].split_once('=')?.1.trim();
    let is_word = value.bytes().all(|b| is_ident_byte(b) || b == b'.');
    let radius = if is_word {
        format!("r={value}/2")
    } else {
        format!("r=({value})/2")
    };
    Some((format!("{}{radius}{}", &line[..start], &line[end..]), None))
}

/// `unknown keyword argument 'widht' — did you mean 'width'?` → rename the keyword.
fn unknown_kwarg(line: &str, err: &str) -> Option<Rewrite> {
    let bad = quoted_after(err, "unknown keyword argument '")?;
    let good = quoted_after(err, "did you mean '").filter(|good| is_typo(&bad, good))?;
    let (i, _) = find_argument(line, &quoted_call_name(err)?, &bad)?;
    Some((
        format!("{}{}{}", &line[..i], good, &line[i + bad.len()..]),
        None,
    ))
}

/// Unknown function/op: a name from another tool, or one of ours with a typo.
fn unknown_name(line: &str, err: &str) -> Option<Rewrite> {
    let function = quoted_after(err, "unknown function '");
    let is_function = function.is_some();
    let bad = function.or_else(|| quoted_after(err, "unknown pipeline op '"))?;
    let lower = bad.to_ascii_lowercase();
    if let Some((op, axis)) = axis_in_name(&lower) {
        return one_axis(line, &bad, op, axis);
    }
    let name = match synonym(&lower) {
        Some(_) => lower.as_str(),
        None => misspelled(&lower)?,
    };
    if matches!(name, "fillet" | "chamfer") {
        return fillet_to_bevel(line, &bad, name == "fillet", is_function);
    }
    let good = match synonym(name) {
        Some(Synonym::Rename(ours)) => ours,
        Some(Synonym::Near(_) | Synonym::Hint(_)) => return None,
        None => name,
    };
    let note = matches!(name, "cube" | "cuboid" | "block")
        .then_some("box is centered on the origin; add | align(z, min, 0) to rest it on z=0");
    Some((rename_calls(line, &bad, good)?, note))
}

/// `rotate_z`, `rotateZ`, `rotz` and `zrot` → the operation, and which of x, y and z it names.
fn axis_in_name(name: &str) -> Option<(&'static str, usize)> {
    ["rot", "rotate", "move", "translate", "scale"]
        .into_iter()
        .find_map(|op| {
            let rest = name.strip_prefix(op).or_else(|| name.strip_suffix(op))?;
            let axis = ["x", "y", "z"]
                .iter()
                .position(|axis| *axis == rest.trim_matches('_'))?;
            Some((op, axis))
        })
}

/// `rotate_z(90)` → `rotate(0, 0, 90)`, and `scale_z(2)` → `scale(1, 1, 2)`.
fn one_axis(line: &str, name: &str, op: &str, axis: usize) -> Option<Rewrite> {
    let (start, open, close) = find_call(line, name)?;
    // As a function, the part comes before the number.
    let mut args = split_top_level(&line[open + 1..close]);
    let value = args.pop()?.trim();
    // three.js and bpy turn by radians, so `pi` in the argument says that this is not in degrees.
    if args.len() > 1 || value.contains('=') || value.to_ascii_lowercase().contains("pi") {
        return None;
    }
    let mut all = [if op == "scale" { "1" } else { "0" }; 3];
    all[axis] = value;
    args.extend(all);
    let args: Vec<_> = args.iter().map(|arg| arg.trim()).collect();
    Some((
        format!(
            "{}{op}({}){}",
            &line[..start],
            args.join(", "),
            &line[close + 1..]
        ),
        None,
    ))
}

/// `fillet(0.1)` → `bevel(all, 0.1, segs=3)`; `chamfer(0.1)` → `bevel(all, 0.1)`.
fn fillet_to_bevel(line: &str, name: &str, round: bool, is_function: bool) -> Option<Rewrite> {
    let (start, open, close) = find_call(line, name)?;
    let mut args: Vec<&str> = split_top_level(&line[open + 1..close])
        .iter()
        .map(|arg| arg.trim())
        .collect();
    let names: Vec<&str> = args
        .iter()
        .filter_map(|arg| Some(arg[..top_level_assign(arg)?].trim()))
        .collect();
    let has = |keys: &[&str]| names.iter().any(|name| keys.contains(name));
    let part = usize::from(is_function);
    let unnamed = (args.len() - names.len()).checked_sub(part)?;
    let has_width = has(&["w", "width", "r", "radius"]);
    let has_segs = unnamed > 2 || has(&["segs", "segments"]);
    let every_edge = unnamed + usize::from(has_width) < 2 && !has(&["edges", "select"]);
    if every_edge {
        args.insert(part, "all");
    }
    if round && !has_segs {
        args.push("segs=3");
    }
    let note = "bevel(all, ...) touches every sharp edge; use vertical, top_rim, bottom_rim or outer_rim to limit it";
    Some((
        format!(
            "{}bevel({}){}",
            &line[..start],
            args.join(", "),
            &line[close + 1..]
        ),
        every_edge.then_some(note),
    ))
}

/// `p = a - b + c` on meshes → `p = a | cut(b) | add(c)`.
fn mesh_arithmetic(line: &str, err: &str) -> Option<Rewrite> {
    if !err.contains("arithmetic") {
        return None;
    }
    let eq = top_level_assign(line)?;
    let (lhs, rhs) = (&line[..=eq], &line[eq + 1..]);
    let terms = split_binary_plus_minus(rhs);
    if terms.len() < 2 {
        return None;
    }
    let mut out = format!("{} {}", lhs.trim_end(), terms[0].1.trim());
    for (op, term) in &terms[1..] {
        let f = if *op == '-' { "cut" } else { "add" };
        out.push_str(&format!(" | {f}({})", term.trim()));
    }
    Some((out, None))
}

/// OpenSCAD vectors: `rotate([0,0,45])`, `translate([1,0,0])`, `cube([4,2,1])` → unwrap.
fn unwrap_vector_arg(line: &str, err: &str) -> Option<Rewrite> {
    if !err.contains("expected number") {
        return None;
    }
    let name = quoted_call_name(err)?;
    if !matches!(
        name.as_str(),
        "move" | "translate" | "rot" | "rotate" | "scale" | "box"
    ) {
        return None;
    }
    let (_, open, close) = find_call(line, &name)?;
    let args = split_top_level(&line[open + 1..close]);
    let first = args.first()?.trim();
    if first.contains('=') {
        return None;
    }
    let inner = first
        .strip_prefix('[')
        .and_then(|s| s.strip_suffix(']'))
        .or_else(|| first.strip_prefix('(').and_then(|s| s.strip_suffix(')')))?;
    let n = split_top_level(inner).len();
    if !(2..=3).contains(&n) {
        return None;
    }
    let mut new_args = vec![inner.trim().to_string()];
    new_args.extend(args[1..].iter().map(|a| a.trim().to_string()));
    Some((
        format!(
            "{}{}{}",
            &line[..=open],
            new_args.join(", "),
            &line[close..]
        ),
        None,
    ))
}

/// `color("red")` → `color(1, 0, 0)`; `color="red"` → `color=(1, 0, 0)`.
fn named_color(line: &str, err: &str) -> Option<Rewrite> {
    if !(err.contains("color") || err.contains("RGB")) {
        return None;
    }
    let chars: Vec<char> = line.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        let q = chars[i];
        if q == '"' || q == '\'' {
            let end = (i + 1..chars.len()).find(|&j| chars[j] == q)?;
            let word: String = chars[i + 1..end].iter().collect();
            let before: String = chars[..i].iter().collect();
            let before_t = before.trim_end();
            if let Some(rgb) = color_rgb(&word) {
                let after: String = chars[end + 1..].iter().collect();
                if before_t.ends_with("color(") {
                    return Some((format!("{before}{rgb}{after}"), None));
                }
                if before_t.ends_with("color=") {
                    return Some((format!("{before}({rgb}){after}"), None));
                }
            }
            i = end + 1;
        } else {
            i += 1;
        }
    }
    None
}

fn color_rgb(name: &str) -> Option<&'static str> {
    Some(match name.trim().to_ascii_lowercase().as_str() {
        "red" => "1, 0, 0",
        "green" => "0, 0.5, 0",
        "lime" => "0, 1, 0",
        "blue" => "0, 0, 1",
        "navy" => "0, 0, 0.5",
        "white" => "1, 1, 1",
        "black" => "0, 0, 0",
        "gray" | "grey" => "0.5, 0.5, 0.5",
        "silver" => "0.75, 0.75, 0.75",
        "yellow" => "1, 1, 0",
        "gold" => "1, 0.84, 0",
        "orange" => "1, 0.65, 0",
        "brown" => "0.65, 0.16, 0.16",
        "purple" => "0.5, 0, 0.5",
        "pink" => "1, 0.75, 0.8",
        "cyan" => "0, 1, 1",
        "magenta" => "1, 0, 1",
        _ => return None,
    })
}

/// `center=true` → drop it, because primitives are centered already. OpenSCAD `center=false` puts
/// a round part on z=0, and a box with a corner on the origin, which has no short form here.
fn bool_center_kwarg(line: &str, _err: &str) -> Option<Rewrite> {
    let mut out = line.to_string();
    for key in ["center", "centered"] {
        let Some(i) = find_kwarg(line, key) else {
            continue;
        };
        let (start, end) = kwarg_span(line, i)?;
        match line[i..end]
            .split_once('=')?
            .1
            .trim()
            .to_ascii_lowercase()
            .as_str()
        {
            "true" => out.replace_range(start..end, ""),
            "false" if key == "center" => {
                let round = ["cyl", "cylinder", "cone", "frustum"];
                let (at, end) = round
                    .iter()
                    .find_map(|name| find_argument(line, name, key))?;
                out.replace_range(at..end, "z0=0");
            }
            _ => return None,
        }
        return Some((out, None));
    }
    None
}

// ---------------------------------------------------------------------------------------
// Small text helpers (byte offsets; Pipe source outside strings is ASCII).
// ---------------------------------------------------------------------------------------

fn quoted_after(s: &str, prefix: &str) -> Option<String> {
    let rest = &s[s.find(prefix)? + prefix.len()..];
    Some(rest[..rest.find('\'')?].to_string())
}

/// `line 1: | rotate(): expected number` / `line 1: box(): ...` → the call name.
fn quoted_call_name(err: &str) -> Option<String> {
    let close = err.find("():")?;
    let head = &err[..close];
    let start = head
        .rfind(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
        .map_or(0, |i| i + 1);
    Some(head[start..].to_string())
}

fn string_mask(chars: &[char]) -> Vec<bool> {
    let mut mask = vec![false; chars.len()];
    let mut quote: Option<char> = None;
    for (i, &c) in chars.iter().enumerate() {
        match quote {
            Some(q) => {
                mask[i] = true;
                if c == q {
                    quote = None;
                }
            }
            None if c == '"' || c == '\'' => {
                mask[i] = true;
                quote = Some(c);
            }
            None => {}
        }
    }
    mask
}

fn find_outside_strings(line: &str, pat: &str) -> Option<usize> {
    if !line.is_ascii() {
        return None;
    }
    let mask = string_mask(&line.chars().collect::<Vec<_>>());
    line.match_indices(pat).map(|(i, _)| i).find(|&i| !mask[i])
}

fn is_ident_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

/// Byte index of a call `name(` at a word boundary outside strings: (name start, '(' , ')').
fn find_call(line: &str, name: &str) -> Option<(usize, usize, usize)> {
    if !line.is_ascii() {
        return None;
    }
    let b = line.as_bytes();
    let mask = string_mask(&line.chars().collect::<Vec<_>>());
    for (i, _) in line.match_indices(name) {
        if mask[i] || (i > 0 && is_ident_byte(b[i - 1])) {
            continue;
        }
        let mut j = i + name.len();
        while j < b.len() && b[j] == b' ' {
            j += 1;
        }
        if j < b.len() && b[j] == b'(' {
            let close = matching_close(b, j)?;
            return Some((i, j, close));
        }
    }
    None
}

fn rename_calls(line: &str, from: &str, to: &str) -> Option<String> {
    if from == to {
        return None;
    }
    let mut out = line.to_string();
    let mut changed = false;
    while let Some((start, _, _)) = find_call(&out, from) {
        out.replace_range(start..start + from.len(), to);
        changed = true;
    }
    changed.then_some(out)
}

fn matching_close(b: &[u8], open: usize) -> Option<usize> {
    let mut depth = 0i32;
    let mut quote: Option<u8> = None;
    for (k, &c) in b.iter().enumerate().skip(open) {
        if let Some(q) = quote {
            if c == q {
                quote = None;
            }
            continue;
        }
        match c {
            b'"' | b'\'' => quote = Some(c),
            b'(' | b'[' => depth += 1,
            b')' | b']' => {
                depth -= 1;
                if depth == 0 {
                    return Some(k);
                }
            }
            _ => {}
        }
    }
    None
}

/// Split on commas at nesting depth 0, outside strings.
fn split_top_level(s: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let (mut depth, mut start) = (0i32, 0usize);
    let mut quote: Option<char> = None;
    for (i, c) in s.char_indices() {
        if let Some(q) = quote {
            if c == q {
                quote = None;
            }
            continue;
        }
        match c {
            '"' | '\'' => quote = Some(c),
            '(' | '[' => depth += 1,
            ')' | ']' => depth -= 1,
            ',' if depth == 0 => {
                out.push(&s[start..i]);
                start = i + 1;
            }
            _ => {}
        }
    }
    if !s[start..].trim().is_empty() {
        out.push(&s[start..]);
    }
    out
}

/// Byte index of keyword `name` used as `name=` (not `==`) at a word boundary, outside strings.
fn find_kwarg(line: &str, name: &str) -> Option<usize> {
    if !line.is_ascii() {
        return None;
    }
    let b = line.as_bytes();
    let mask = string_mask(&line.chars().collect::<Vec<_>>());
    line.match_indices(name).map(|(i, _)| i).find(|&i| {
        if mask[i] || (i > 0 && is_ident_byte(b[i - 1])) {
            return false;
        }
        let mut j = i + name.len();
        if j < b.len() && is_ident_byte(b[j]) {
            return false;
        }
        while j < b.len() && b[j] == b' ' {
            j += 1;
        }
        j < b.len() && b[j] == b'=' && b.get(j + 1) != Some(&b'=')
    })
}

/// Span of a `, key=value` argument starting at `key_at`, including its separating comma.
fn kwarg_span(line: &str, key_at: usize) -> Option<(usize, usize)> {
    let b = line.as_bytes();
    let mut depth = 0i32;
    let mut end = key_at;
    while end < b.len() {
        match b[end] {
            b'(' | b'[' => depth += 1,
            b')' | b']' if depth == 0 => break,
            b')' | b']' => depth -= 1,
            b',' if depth == 0 => break,
            _ => {}
        }
        end += 1;
    }
    let before = line[..key_at].trim_end();
    if before.ends_with(',') {
        // `f(a, key=v)` → remove ", key=v"
        Some((before.len() - 1, end))
    } else if end < b.len() && b[end] == b',' {
        // `f(key=v, a)` → remove "key=v, "
        let mut e = end + 1;
        while e < b.len() && b[e] == b' ' {
            e += 1;
        }
        Some((key_at, e))
    } else {
        Some((key_at, end))
    }
}

/// Index of the `=` in `name = expr` at depth 0 (not `==`, not a keyword argument).
fn top_level_assign(line: &str) -> Option<usize> {
    let i = line.find('=')?;
    let lhs = line[..i].trim();
    let ok = !lhs.is_empty()
        && lhs.bytes().all(is_ident_byte)
        && line.as_bytes().get(i + 1) != Some(&b'=');
    ok.then_some(i)
}

/// Split `a - b + c` at depth-0 binary `+`/`-` (unary signs and exponents stay attached).
fn split_binary_plus_minus(s: &str) -> Vec<(char, &str)> {
    let b = s.as_bytes();
    let mut out = Vec::new();
    let (mut depth, mut start, mut op) = (0i32, 0usize, '+');
    let mut quote: Option<u8> = None;
    for i in 0..b.len() {
        let c = b[i];
        if let Some(q) = quote {
            if c == q {
                quote = None;
            }
            continue;
        }
        match c {
            b'"' | b'\'' => quote = Some(c),
            b'(' | b'[' => depth += 1,
            b')' | b']' => depth -= 1,
            b'+' | b'-' if depth == 0 => {
                let prev = s[..i].trim_end().as_bytes().last().copied();
                let binary = matches!(prev, Some(p) if is_ident_byte(p) || p == b')' || p == b']')
                    && !(matches!(prev, Some(b'e' | b'E')) && i > 1 && b[i - 2].is_ascii_digit());
                if binary {
                    out.push((op, &s[start..i]));
                    op = c as char;
                    start = i + 1;
                }
            }
            _ => {}
        }
    }
    out.push((op, &s[start..]));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rw(line: &str, err: &str) -> String {
        rewrite(line, err)
            .map(|(s, _)| s)
            .unwrap_or_else(|| "<none>".into())
    }

    #[test]
    fn rewrites_are_targeted() {
        assert_eq!(
            rw(
                "p = box(4,2,0.4).cut(cyl(0.5,1))",
                "line 1: unexpected character '.'"
            ),
            "p = box(4,2,0.4) | cut(cyl(0.5,1))"
        );
        assert_eq!(
            rw(
                "p = q.cut(cyl(0.5, 1.5))",
                "line 1: unexpected character '.'"
            ),
            "p = q | cut(cyl(0.5, 1.5))"
        );
        assert_eq!(
            rw(
                "p = box(1,1,1) - cyl(0.5,2) + sphere(0.2)",
                "line 1: arithmetic: expected number"
            ),
            "p = box(1,1,1) | cut(cyl(0.5,2)) | add(sphere(0.2))"
        );
        assert_eq!(
            rw(
                "p = box(1,1,1) | rotate([0,0,45])",
                "line 1: | rotate(): expected number"
            ),
            "p = box(1,1,1) | rotate(0,0,45)"
        );
        assert_eq!(
            rw(
                "p = box([4,2,1], center=true)",
                "line 1: box(): expected number"
            ),
            "p = box(4,2,1, center=true)"
        );
        assert_eq!(
            rw(
                "p = box(1,1,1) | color(\"red\")",
                "line 1: | color(): expected RGB"
            ),
            "p = box(1,1,1) | color(1, 0, 0)"
        );
        assert_eq!(
            rw(
                "p = box(1,1,1, center=true)",
                "line 1: box(): expected (x,y,z)"
            ),
            "p = box(1,1,1)"
        );
        assert_eq!(
            rw("p = cyl(1, 2, $fn=64)", "line 1: unexpected character '$'"),
            "p = cyl(1, 2, segs=64)"
        );
        assert_eq!(
            rw(
                "import cadquery as cq",
                "line 1: unknown identifier 'import'"
            ),
            ""
        );
        assert_eq!(
            rw("p = box(1,1,1) // base", "line 1: unexpected '/'"),
            "p = box(1,1,1) # base"
        );
        assert_eq!(
            rw(
                "p = box(1,1,1) | fillet(0.1)",
                "line 1: | fillet(): unknown pipeline op 'fillet'"
            ),
            "p = box(1,1,1) | bevel(all, 0.1, segs=3)"
        );
        assert_eq!(
            rw(
                "p = cube(1,2,3)",
                "line 1: cube(): unknown function 'cube' (did you mean 'box'?)"
            ),
            "p = box(1,2,3)"
        );
        // Decimals and string contents are left alone.
        assert_eq!(
            rw(
                "p = text3d(\"a.b\", height=0.5)",
                "line 1: unexpected character '.'"
            ),
            "<none>"
        );
        // A hint-only name never becomes a rename.
        assert_eq!(
            rw(
                "p = box(1,1,1) | hole(0.5)",
                "line 1: | hole(): unknown pipeline op 'hole' (no hole op)"
            ),
            "<none>"
        );
    }

    #[test]
    fn helpers() {
        assert_eq!(error_line("line 12: x"), Some(12));
        assert_eq!(error_line("strict: invariant"), None);
        assert_eq!(
            strip_accepted_list("e (did you mean 'box'?); accepted: a, b"),
            "e (did you mean 'box'?)"
        );
        assert_eq!(
            strip_accepted_list("e; accepted: a, b (usage: x)"),
            "e (usage: x)"
        );
        assert_eq!(
            quoted_call_name("line 1: | rotate(): expected number"),
            Some("rotate".into())
        );
        assert_eq!(
            split_binary_plus_minus("box(1,1,1) - cyl(-1, 2e-3)").len(),
            2
        );
        assert_eq!(split_binary_plus_minus("-2 * x").len(), 1);
    }

    #[test]
    fn a_name_is_not_replaced_with_itself() {
        // The table can offer a name that no code runs, while somebody is adding an operation.
        let error = "line 1: | box(): unknown pipeline op 'box' (did you mean 'box'?)";
        assert!(unknown_name("p = a | box()", error).is_none());
    }
}
