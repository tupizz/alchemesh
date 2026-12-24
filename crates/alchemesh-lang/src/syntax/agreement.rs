//! The reader and the evaluator read the same language, and only one of them calculates. These tests
//! keep the two together: what the evaluator calculates from end to end, the reader accepts.

use super::read;
use crate::lexer::tokenize;
use crate::pipeline;
use alchemesh_core::Scene;
use std::path::{Path, PathBuf};

/// Runs the evaluator alone, without reading the script first. It looks only at what it calculates.
fn calculate(script: &str) -> Result<Scene, String> {
    let mut scene = Scene::new();
    pipeline::calculate(&mut scene, tokenize(script)?, &mut 0).map_err(|error| error.to_string())?;
    Ok(scene)
}

// -------------------------------------------------------------------------------------------
// Every script of the repository
// -------------------------------------------------------------------------------------------

/// Tests about mistakes in parts that are not calculated. The evaluator alone does not see those.
const ABOUT_HIDDEN_MISTAKES: &[&str] =
    &["syntax_tree.rs", "agreement.rs", "check_before_running.rs", "unclosed_brackets.rs", "interfaces.mjs"];

/// The same mistakes in files that also have scripts that run.
const HIDDEN_MISTAKES: &[&str] = &["xs = [1:2 for x in []]", "def f(a=1, b) = box(a,b,1)"];

fn files(folder: &Path, found: &mut Vec<PathBuf>) {
    for entry in std::fs::read_dir(folder).into_iter().flatten().flatten() {
        let (path, name) = (entry.path(), entry.file_name());
        let name = name.to_string_lossy();
        if path.is_dir() {
            if !name.starts_with('.') && !name.starts_with("target") && name != "node_modules" {
                files(&path, found);
            }
        } else if !ABOUT_HIDDEN_MISTAKES.contains(&name.as_ref()) {
            found.push(path);
        }
    }
}

/// The text between each pair of quotes. What is not a script fails in the evaluator too, so this
/// does not have to know which text is one.
fn quoted(source: &str, quotes: &[&str]) -> Vec<String> {
    let mut texts = Vec::new();
    let mut rest = source;
    while let Some(c) = rest.chars().next() {
        if c == '\\' {
            rest = rest.get(2..).unwrap_or_default();
            continue;
        }
        // `r#"..."#` ends only at `"#`.
        let raw = rest.strip_prefix('r').map_or(0, |rest| rest.chars().take_while(|c| *c == '#').count());
        let raw_open = format!("r{}\"", "#".repeat(raw));
        if raw > 0 && rest.starts_with(&raw_open) {
            let close = format!("\"{}", "#".repeat(raw));
            let body = &rest[raw_open.len()..];
            let end = body.find(&close).unwrap_or(body.len());
            texts.push(body[..end].to_string());
            rest = body.get(end + close.len()..).unwrap_or_default();
            continue;
        }
        let Some(quote) = quotes.iter().find(|quote| rest.starts_with(**quote)) else {
            rest = &rest[c.len_utf8()..];
            continue;
        };
        let body = &rest[quote.len()..];
        let mut escaped = false;
        let end = body.char_indices().find(|(at, c)| {
            let closes = !escaped && body[*at..].starts_with(quote);
            escaped = *c == '\\' && !escaped;
            closes
        });
        let end = end.map_or(body.len(), |(at, _)| at);
        // A line that ends with `\` goes on where the next one has its first letter.
        let mut lines = body[..end].split("\\\n");
        let mut text = lines.next().unwrap_or_default().to_string();
        lines.for_each(|line| text.push_str(line.trim_start()));
        texts.push(text.replace("\\n", "\n").replace("\\\"", "\"").replace("\\\\", "\\"));
        rest = body.get(end + quote.len()..).unwrap_or_default();
    }
    texts
}

fn scripts_of(path: &Path) -> Vec<String> {
    let Ok(source) = std::fs::read_to_string(path) else { return Vec::new() };
    let source = source.replace("\r\n", "\n");
    match path.extension().and_then(|e| e.to_str()) {
        Some("alchemesh" | "sculta") => vec![source],
        Some("rs") => quoted(&source, &["\""]),
        Some("py") => quoted(&source, &["\"\"\"", "'''", "\"", "'"]),
        Some("js" | "mjs" | "ts") => quoted(&source, &["`", "\"", "'"]),
        Some("md") => {
            let mut texts = Vec::new();
            for (index, block) in source.split("\n```").enumerate() {
                if index % 2 == 0 {
                    texts.extend(quoted(block, &["`"]));
                    continue;
                }
                let block = block.split_once('\n').map_or("", |(_, code)| code);
                texts.push(block.to_string());
                // `alchemesh eval - <<'EOF'` and the lines until `EOF`
                for shell in block.split("<<").skip(1) {
                    let (word, script) = shell.split_once('\n').unwrap_or_default();
                    let word = word.split_whitespace().next().unwrap_or_default().trim_matches(['\'', '"']);
                    texts.extend(script.split(&format!("\n{word}")).next().map(String::from));
                }
            }
            texts
        }
        _ => Vec::new(),
    }
}

#[test]
fn every_script_of_the_repository_that_runs_is_well_written() {
    let repository = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let mut wrong = Vec::new();

    for place in ["examples", "docs", "crates", "bench", "tests", "skills"] {
        let mut found = Vec::new();
        files(&repository.join(place), &mut found);
        let mut accepted = 0;
        for path in found {
            // `obj -> 3mf` in a sentence is a lambda that nobody calls.
            for script in scripts_of(&path).into_iter().filter(|text| text.contains(['(', '='])) {
                match read(&script) {
                    Ok(_) => accepted += 1,
                    Err(_) if HIDDEN_MISTAKES.contains(&script.as_str()) => {}
                    Err(error) if calculate(&script).is_ok() => wrong.push(format!("{}: {error}\n{script}", path.display())),
                    Err(_) => {}
                }
            }
        }
        assert!(accepted > 0, "no script of {place} was read, so this test is not looking at them");
    }

    assert!(wrong.is_empty(), "{} scripts run and are refused. The reader is wrong, or a test is about a mistake that the evaluator does not \
        see and belongs in HIDDEN_MISTAKES:\n{}", wrong.len(), wrong.join("\n\n"));
}

// -------------------------------------------------------------------------------------------
// Scripts spoiled on purpose
// -------------------------------------------------------------------------------------------

/// Well written scripts. `p` and `q` take every pair of true and false, so between the four runs the
/// evaluator goes through every part of them.
const SOUND: &[&str] = &[
    "a = 1 + 2 * 3 - 4 / 2 ** 2",
    "a = -(1 - 2) // 3 % 4",
    "xs = [1, 2, (3, 4), [5]]\na = xs[0] + xs[2][1] + xs[-1][0]",
    "xs = [1, 2, 3]\na = xs[1:] + xs[:2] + xs[::2] + xs[0:3:1]",
    "a = 1 if p else 2",
    "a = 1 if p else 2 if q else 3",
    "a = max(1 if p else 2, 3) + (4 if q else 5)",
    "a = p and 1 < 2 or q and 3 != 4",
    "a = (p or 1 == 2) and (q or 3 >= 4)",
    "a = not p and not q or not 1 > 2",
    "xs = [i * 2 for i in range(3)]\na = len(xs)",
    "xs = [i + j if p else i for i in [1, 2] for j in range(1, 3)]",
    "xs = [x - z for x, z in [(1, 2), (3, 4)]]",
    "xs = [x for (x,) in [(1,), (2,)]]",
    "def f(x, y=2 * 3) = x + y\na = f(1) + f(1, y=2)",
    "def f(x) = x if p else -x\na = f(1); b = f(x=2)",
    "assert 1 < 2 and p == p, \"both \" + 1",
    "assert max(1, 2) == 2",
    "a = min(3, max(1, 2), clamp(5, lo=0, hi=1))",
    "a = \"n\" + 1 + (\"x\" if q else \"y\")",
    "s = [(0, 0), (1, 0), (0, 1)] | offset2d(0.1)",
    "s = circle2d(1, segs=8) | cut2d(circle2d(0.5, segs=8) if p else circle2d(0.4, segs=8))",
    "b = box(1, 2, 3, at=(1 if q else 2, 0, 0)) | move(1, 0, 0) | mat(\"m\", color=(1, 0, 0))",
    "b = box(1, 1, 1)\nc = b | add(box(1, 1, 1, at=(3, 0, 0)))\nassert size_x(c) > 1",
];

/// What a mistake of writing puts in a script. `not` has a test of its own, since it depends on names.
const SYMBOLS: &[&str] = &[
    "(", ")", "[", "]", ",", ":", "=", "==", "<", "|", "+", "-", "*", "**", "/", "//", "%", "->", ";", "\n", "0", "1",
    "\"s\"", "a", "p", "q", "x", "if", "else", "for", "in", "and", "or", "def", "assert", "true", "false", "max", "f",
];

/// After one of these comes a part that is not always calculated.
const HIDES: &[&str] = &["and", "or", "if", "def", "->"];

/// SplitMix64: <https://prng.di.unimi.it/splitmix64.c>
struct Random(u64);

impl Random {
    fn below(&mut self, bound: usize) -> usize {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        ((z ^ (z >> 31)) % bound as u64) as usize
    }
}

/// The words, numbers, texts and signs of a script, with nothing between them.
fn pieces(script: &str) -> Vec<String> {
    let mut pieces: Vec<String> = Vec::new();
    let mut rest = script;
    while let Some(first) = rest.chars().next() {
        let word = |c: char| c.is_ascii_alphanumeric() || c == '_' || c == '.';
        let length = if first == '"' {
            rest[1..].find('"').map_or(rest.len(), |end| end + 2)
        } else if word(first) {
            rest.find(|c| !word(c)).unwrap_or(rest.len())
        } else if SYMBOLS.contains(&rest.get(..2).unwrap_or_default()) || ["!=", ">="].iter().any(|s| rest.starts_with(s)) {
            2
        } else {
            1
        };
        if first != ' ' {
            pieces.push(rest[..length].to_string());
        }
        rest = &rest[length..];
    }
    pieces
}

fn spoil(pieces: &mut Vec<String>, symbols: &[&str], random: &mut Random) {
    let count = pieces.len();
    let at = random.below(count);
    let symbol = symbols[random.below(symbols.len())].to_string();
    match random.below(5) {
        0 => drop(pieces.remove(at)),
        1 => pieces.insert(at, pieces[at].clone()),
        2 => pieces.swap(at, (at + 1) % count),
        3 => pieces[at] = symbol,
        _ => pieces.insert(at, symbol),
    }
}

/// Runs a script with each pair of values. A macro that no line calls is not calculated, so the last
/// line calls `f` once more. It has to run too: a bracket too many can take it into another line.
fn calculate_every_part(script: &str) -> [Result<(), String>; 4] {
    let end = if script.contains("def ") { "last = f(1)" } else { "last = 1" };
    PAIRS.map(|pair| {
        let scene = calculate(&format!("{pair}{script}\n{end}"))?;
        scene.scalars().contains_key("last").then_some(()).ok_or_else(|| "the last line did not run".to_string())
    })
}

const PAIRS: [&str; 4] = ["p=true;q=true;", "p=true;q=false;", "p=false;q=true;", "p=false;q=false;"];

/// Whether an error of the evaluator is about how the script is written. In `1 if p else else` the
/// second `else` would be a name if something had it, which the reader does not know.
fn is_about_writing(error: &str) -> bool {
    let names_a_word = ["if", "else", "for", "in", "and", "or"]
        .iter()
        .any(|word| error.contains(&format!("identifier '{word}'")) || error.contains(&format!("after '{word}'")));
    !names_a_word && ["unexpected ", "expected ')'", "expected ']'", "expected '('", "expected 'in'", "expected op name", "duplicate keyword", "missing list index", "missing iterable"]
        .iter()
        .any(|text| error.contains(text))
}

#[test]
fn the_spoiled_scripts_start_sound() {
    for script in SOUND {
        assert_eq!(read(script).err(), None, "{script}");
        assert_eq!(calculate_every_part(script), [const { Ok(()) }; 4], "{script}");
    }
}

/// One mistake per script, which hides nothing. When the four runs still end well, everything that is
/// written there was calculated in one of them.
#[test]
fn the_reader_never_refuses_what_the_evaluator_calculates_from_end_to_end() {
    let seed = 20_261_224;
    let mut random = Random(seed);
    let symbols: Vec<&str> = SYMBOLS.iter().copied().filter(|symbol| !HIDES.contains(symbol)).collect();
    let (mut refused, mut accepted) = (0, 0);

    for case in 0..30_000 {
        let mut pieces = pieces(SOUND[random.below(SOUND.len())]);
        spoil(&mut pieces, &symbols, &mut random);
        let script = pieces.join(" ");
        match read(&script) {
            Err(error) => {
                refused += 1;
                // The evaluator never looks at a default when every call gives the value.
                let unused = error.contains("missing default") || error.contains("follows default");
                let runs = calculate_every_part(&script).iter().all(Result::is_ok);
                assert!(unused || !runs, "seed {seed}, case {case}: {script:?} runs, and the reader says {error:?}");
            }
            // `not > 2` is well written when something is called `not`.
            Ok(_) if script.contains("not") => {}
            Ok(_) => {
                accepted += 1;
                for error in calculate_every_part(&script).into_iter().filter_map(Result::err) {
                    assert!(!is_about_writing(&error), "seed {seed}, case {case}: the reader accepts {script:?}, and the evaluator says {error:?}");
                }
            }
        }
    }

    assert!(refused > 1_000 && accepted > 1_000, "{refused} refused and {accepted} accepted");
}

/// Up to twelve mistakes per script. A panic, a loop without end or an error without a line fails.
#[test]
fn a_script_with_many_mistakes_gets_an_answer_with_a_line() {
    let seed = 20_261_225;
    let mut random = Random(seed);

    for case in 0..60_000 {
        let mut pieces = pieces(SOUND[random.below(SOUND.len())]);
        for _ in 0..1 + random.below(12) {
            spoil(&mut pieces, SYMBOLS, &mut random);
            pieces.push("1".to_string());
        }
        let script = pieces.join(" ");
        let lines = script.matches('\n').count() + 1;
        let Err(error) = tokenize(&script).and_then(|_| read(&script)) else { continue };
        let line = crate::repair::error_line(&error);
        assert!(line.is_some_and(|line| (1..=lines).contains(&line)), "seed {seed}, case {case}: {script:?}: {error}");
    }
}
