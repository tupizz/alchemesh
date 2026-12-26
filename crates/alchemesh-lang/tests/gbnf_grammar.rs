//! `grammar/alchemesh_pipe.gbnf` is what constrained decoders get from `alchemesh spec --gbnf`, MCP and
//! `/spec?gbnf=1`. These tests run that grammar over every script in the repository, so a rule
//! that drifts from the parser fails here instead of inside someone's decoder.
use std::collections::{BTreeSet, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

use alchemesh_lang::SPEC_PIPE_GBNF;

/// The fixture the CLI end-to-end tests use for a syntax error; the grammar must refuse it too.
const INVALID_FIXTURE: &str = "tests/e2e/fixtures/invalid_syntax.alchemesh";

/// Folders that hold build output, packages or local notes, not scripts of the repository.
const SKIPPED_DIRS: &[&str] = &["target", "node_modules", "notes", "caulker"];

#[derive(Debug)]
enum Expr {
    Lit(Vec<char>),
    Class {
        negated: bool,
        ranges: Vec<(char, char)>,
    },
    Rule(usize),
    Seq(Vec<Expr>),
    Alt(Vec<Expr>),
    Opt(Box<Expr>),
    Star(Box<Expr>),
    Plus(Box<Expr>),
}

#[derive(Debug)]
enum Tok {
    Lit(Vec<char>),
    Class(bool, Vec<(char, char)>),
    Name(String),
    Open,
    Close,
    Bar,
    Star,
    Plus,
    Opt,
}

struct Grammar {
    bodies: Vec<Expr>,
    root: usize,
}

fn unescape(c: char) -> char {
    match c {
        'n' => '\n',
        'r' => '\r',
        't' => '\t',
        other => other,
    }
}

/// Reads one character of a literal or class at `i`, resolving a backslash escape.
fn read_char(chars: &[char], i: &mut usize) -> Result<char, String> {
    let c = *chars.get(*i).ok_or("unterminated literal or class")?;
    *i += 1;
    if c != '\\' {
        return Ok(c);
    }
    let escaped = *chars.get(*i).ok_or("backslash at end of rule")?;
    *i += 1;
    Ok(unescape(escaped))
}

fn tokenize(body: &str) -> Result<Vec<Tok>, String> {
    let chars: Vec<char> = body.chars().collect();
    let mut toks = Vec::new();
    let mut i = 0;
    while let Some(&c) = chars.get(i) {
        match c {
            c if c.is_whitespace() => i += 1,
            '"' => {
                i += 1;
                let mut lit = Vec::new();
                while chars.get(i) != Some(&'"') {
                    lit.push(read_char(&chars, &mut i)?);
                }
                i += 1;
                toks.push(Tok::Lit(lit));
            }
            '[' => {
                i += 1;
                let negated = chars.get(i) == Some(&'^');
                if negated {
                    i += 1;
                }
                let mut ranges = Vec::new();
                while chars.get(i) != Some(&']') {
                    let lo = read_char(&chars, &mut i)?;
                    let is_range =
                        chars.get(i) == Some(&'-') && !matches!(chars.get(i + 1), Some(']') | None);
                    if is_range {
                        i += 1;
                        ranges.push((lo, read_char(&chars, &mut i)?));
                    } else {
                        ranges.push((lo, lo));
                    }
                }
                i += 1;
                toks.push(Tok::Class(negated, ranges));
            }
            '(' | ')' | '|' | '*' | '+' | '?' => {
                i += 1;
                toks.push(match c {
                    '(' => Tok::Open,
                    ')' => Tok::Close,
                    '|' => Tok::Bar,
                    '*' => Tok::Star,
                    '+' => Tok::Plus,
                    _ => Tok::Opt,
                });
            }
            c if c.is_ascii_alphanumeric() || c == '_' || c == '-' => {
                let start = i;
                while chars
                    .get(i)
                    .is_some_and(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
                {
                    i += 1;
                }
                toks.push(Tok::Name(chars[start..i].iter().collect()));
            }
            other => return Err(format!("unexpected character {other:?}")),
        }
    }
    Ok(toks)
}

struct RuleParser<'a> {
    toks: &'a [Tok],
    pos: usize,
    index: &'a HashMap<String, usize>,
}

impl RuleParser<'_> {
    fn alt(&mut self) -> Result<Expr, String> {
        let mut options = vec![self.seq()?];
        while matches!(self.toks.get(self.pos), Some(Tok::Bar)) {
            self.pos += 1;
            options.push(self.seq()?);
        }
        Ok(if options.len() == 1 {
            options.remove(0)
        } else {
            Expr::Alt(options)
        })
    }

    fn seq(&mut self) -> Result<Expr, String> {
        let mut items = Vec::new();
        while let Some(tok) = self.toks.get(self.pos) {
            if matches!(tok, Tok::Bar | Tok::Close) {
                break;
            }
            self.pos += 1;
            let mut item = match tok {
                Tok::Open => {
                    let inner = self.alt()?;
                    if !matches!(self.toks.get(self.pos), Some(Tok::Close)) {
                        return Err("missing ')'".into());
                    }
                    self.pos += 1;
                    inner
                }
                Tok::Lit(lit) => Expr::Lit(lit.clone()),
                Tok::Class(negated, ranges) => Expr::Class {
                    negated: *negated,
                    ranges: ranges.clone(),
                },
                Tok::Name(name) => Expr::Rule(
                    *self
                        .index
                        .get(name)
                        .ok_or(format!("unknown rule '{name}'"))?,
                ),
                other => return Err(format!("unexpected {other:?}")),
            };
            loop {
                item = match self.toks.get(self.pos) {
                    Some(Tok::Star) => Expr::Star(Box::new(item)),
                    Some(Tok::Plus) => Expr::Plus(Box::new(item)),
                    Some(Tok::Opt) => Expr::Opt(Box::new(item)),
                    _ => break,
                };
                self.pos += 1;
            }
            items.push(item);
        }
        Ok(if items.len() == 1 {
            items.remove(0)
        } else {
            Expr::Seq(items)
        })
    }
}

impl Grammar {
    /// Parses GBNF: `name ::= body` lines, bodies continued on following lines, `#` comment lines.
    fn parse(src: &str) -> Result<Self, String> {
        let mut rules: Vec<(String, String)> = Vec::new();
        for line in src.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() || trimmed.starts_with('#') {
                continue;
            }
            match line.split_once("::=") {
                Some((name, body)) if !line.starts_with(char::is_whitespace) => {
                    rules.push((name.trim().to_string(), body.to_string()));
                }
                _ => {
                    let (_, body) = rules
                        .last_mut()
                        .ok_or(format!("continuation before any rule: {line}"))?;
                    body.push(' ');
                    body.push_str(line);
                }
            }
        }
        let index: HashMap<String, usize> = rules
            .iter()
            .enumerate()
            .map(|(i, (name, _))| (name.clone(), i))
            .collect();
        let mut bodies = Vec::with_capacity(rules.len());
        for (name, body) in &rules {
            let toks = tokenize(body).map_err(|e| format!("rule '{name}': {e}"))?;
            let mut parser = RuleParser {
                toks: &toks,
                pos: 0,
                index: &index,
            };
            let expr = parser.alt().map_err(|e| format!("rule '{name}': {e}"))?;
            if parser.pos != toks.len() {
                return Err(format!("rule '{name}': unbalanced ')'"));
            }
            bodies.push(expr);
        }
        let root = *index.get("root").ok_or("no 'root' rule")?;
        Ok(Grammar { bodies, root })
    }
}

/// Matches a text against the grammar by collecting, for each rule and start position, every
/// position where that rule can end. Memoisation avoids repeating the same rule at a position.
struct Matcher<'g> {
    grammar: &'g Grammar,
    text: Vec<char>,
    memo: HashMap<(usize, usize), BTreeSet<usize>>,
    active: HashSet<(usize, usize)>,
    /// The furthest position a literal or class reached: where matching stopped when it fails.
    furthest: usize,
}

impl<'g> Matcher<'g> {
    fn ends(&mut self, expr: &'g Expr, at: usize) -> Result<BTreeSet<usize>, String> {
        let mut out = BTreeSet::new();
        match expr {
            Expr::Lit(lit) => {
                let end = at + lit.len();
                if self.text.get(at..end) == Some(lit.as_slice()) {
                    self.furthest = self.furthest.max(end);
                    out.insert(end);
                }
            }
            Expr::Class { negated, ranges } => {
                if let Some(c) = self.text.get(at) {
                    if ranges.iter().any(|(lo, hi)| (lo..=hi).contains(&c)) != *negated {
                        self.furthest = self.furthest.max(at + 1);
                        out.insert(at + 1);
                    }
                }
            }
            Expr::Rule(rule) => {
                let key = (*rule, at);
                if let Some(cached) = self.memo.get(&key) {
                    return Ok(cached.clone());
                }
                if !self.active.insert(key) {
                    return Err(format!("left recursion in rule #{rule}"));
                }
                let grammar = self.grammar;
                out = self.ends(&grammar.bodies[*rule], at)?;
                self.active.remove(&key);
                self.memo.insert(key, out.clone());
            }
            Expr::Seq(items) => {
                out.insert(at);
                for item in items {
                    let mut next = BTreeSet::new();
                    for start in out {
                        next.extend(self.ends(item, start)?);
                    }
                    out = next;
                    if out.is_empty() {
                        break;
                    }
                }
            }
            Expr::Alt(options) => {
                for option in options {
                    out.extend(self.ends(option, at)?);
                }
            }
            Expr::Opt(item) => {
                out.insert(at);
                out.extend(self.ends(item, at)?);
            }
            Expr::Star(item) | Expr::Plus(item) => {
                if matches!(expr, Expr::Star(_)) {
                    out.insert(at);
                }
                let mut seen = BTreeSet::new();
                let mut frontier = self.ends(item, at)?;
                loop {
                    let fresh: Vec<usize> = frontier.difference(&seen).copied().collect();
                    if fresh.is_empty() {
                        break;
                    }
                    frontier = BTreeSet::new();
                    for end in fresh {
                        seen.insert(end);
                        out.insert(end);
                        frontier.extend(self.ends(item, end)?);
                    }
                }
            }
        }
        Ok(out)
    }
}

/// `Ok(None)` when the whole script matches `root`, else the 1-based line and column where
/// matching stopped, with that line's text.
fn stop_point(grammar: &Grammar, script: &str) -> Result<Option<(usize, usize, String)>, String> {
    let mut m = Matcher {
        grammar,
        text: script.chars().collect(),
        memo: HashMap::new(),
        active: HashSet::new(),
        furthest: 0,
    };
    let root = &grammar.bodies[grammar.root];
    if m.ends(root, 0)?.contains(&m.text.len()) {
        return Ok(None);
    }
    let before = &m.text[..m.furthest.min(m.text.len())];
    let line = before.iter().filter(|c| **c == '\n').count() + 1;
    let line_start = before.iter().rposition(|c| *c == '\n').map_or(0, |i| i + 1);
    let column = before.len() - line_start + 1;
    let text = script.lines().nth(line - 1).unwrap_or("").to_string();
    Ok(Some((line, column, text)))
}

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn walk(dir: &Path, out: &mut Vec<PathBuf>) -> Result<(), String> {
    let entries = fs::read_dir(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    for entry in entries {
        let entry = entry.map_err(|e| format!("{}: {e}", dir.display()))?;
        let path = entry.path();
        let ty = entry
            .file_type()
            .map_err(|e| format!("{}: {e}", path.display()))?;
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if ty.is_dir() {
            if !name.starts_with('.') && !SKIPPED_DIRS.contains(&name) {
                walk(&path, out)?;
            }
        } else if ty.is_file() && (name.ends_with(".alchemesh") || name.ends_with(".md")) {
            out.push(path);
        }
    }
    Ok(())
}

/// Every `.alchemesh` file and every ```` ```alchemesh ```` block in a Markdown file, labelled by
/// repository path (and the block's first line).
fn repo_scripts() -> Result<Vec<(String, String)>, String> {
    let root = repo_root();
    let mut paths = Vec::new();
    walk(&root, &mut paths)?;
    paths.sort();
    let mut scripts = Vec::new();
    for path in paths {
        let text = fs::read_to_string(&path).map_err(|e| format!("{}: {e}", path.display()))?;
        let rel = path
            .strip_prefix(&root)
            .unwrap_or(&path)
            .to_string_lossy()
            .replace('\\', "/");
        if rel.ends_with(".alchemesh") {
            scripts.push((rel, text));
            continue;
        }
        let mut block: Option<(usize, String)> = None;
        for (i, line) in text.lines().enumerate() {
            match block.take() {
                None if line.trim() == "```alchemesh" => block = Some((i + 2, String::new())),
                None => {}
                Some((first, body)) if line.trim() == "```" => {
                    scripts.push((format!("{rel}:{first}"), body))
                }
                Some((first, mut body)) => {
                    body.push_str(line);
                    body.push('\n');
                    block = Some((first, body));
                }
            }
        }
    }
    Ok(scripts)
}

#[test]
fn the_grammar_accepts_every_script_in_the_repository() {
    let grammar =
        Grammar::parse(SPEC_PIPE_GBNF).unwrap_or_else(|e| panic!("grammar/alchemesh_pipe.gbnf: {e}"));
    let scripts = repo_scripts().expect("read script corpus");
    let valid: Vec<&(String, String)> = scripts
        .iter()
        .filter(|(label, _)| label != INVALID_FIXTURE)
        .collect();
    assert!(
        valid.iter().any(|(l, _)| l.ends_with(".alchemesh")),
        "no .alchemesh files found under {}",
        repo_root().display()
    );
    assert!(
        valid.iter().any(|(l, _)| l.starts_with("skills/alchemesh/SKILL.md:")),
        "no ```alchemesh blocks found in skills/alchemesh/SKILL.md"
    );
    let mut refused = Vec::new();
    for (label, script) in &valid {
        if let Some((line, column, text)) =
            stop_point(&grammar, script).unwrap_or_else(|e| panic!("{label}: {e}"))
        {
            refused.push(format!(
                "{label}: the grammar stops at line {line}, column {column}: {text}"
            ));
        }
    }
    assert!(
        refused.is_empty(),
        "grammar/alchemesh_pipe.gbnf refuses {} of {} scripts in the repository:\n{}",
        refused.len(),
        valid.len(),
        refused.join("\n")
    );
}

#[test]
fn the_grammar_refuses_the_invalid_syntax_fixture_where_it_breaks() {
    let grammar = Grammar::parse(SPEC_PIPE_GBNF).expect("parse grammar");
    let script =
        fs::read_to_string(repo_root().join(INVALID_FIXTURE)).expect("read invalid fixture");
    let stop = stop_point(&grammar, &script).expect("match invalid script");
    // `unknown_op_xyz` is not a pipe op, so nothing after `| ` matches.
    let column = script
        .find("unknown_op_xyz")
        .expect("invalid operation in fixture")
        + 1;
    assert_eq!(
        stop,
        Some((
            1,
            column,
            script
                .lines()
                .next()
                .expect("first line of fixture")
                .to_string()
        ))
    );
}

#[test]
fn grammar_and_parser_agree_on_comments_strings_and_comprehensions() {
    use alchemesh_core::Scene;
    use alchemesh_lang::{eval_script, Dialect};

    let grammar = Grammar::parse(SPEC_PIPE_GBNF).expect("Alchemesh-Pipe grammar");
    let mut refused = Vec::new();
    for script in [
        "p = box(1,1,1) # no final newline",
        "# just a comment",
        "p = box(1,1,1)\n# another line\n | mat(\"a # label\")",
        "p = box(1,1,1) | mat('one\r\ntwo')",
        r#"p = box(1,1,1) | mat("a\b")"#,
        "p = box(1,1,1) | mat(\"a\\b\nc\")",
        "pairs = [(7,2)] + [(4,3)]\na = [i // j for (i,j,) in pairs]",
        "p = icosphere(1) | mat(\"tile_\" + 1)",
        // The power sign, which takes a sign after it.
        "a = 2 ** 3\nb = 2**-1\nc = -a ** 2 ** 3\nd = [1, 2][0] ** 2",
        // Between brackets a line can end on either side of every sign.
        "a = ([1] +\n[2]\n+ [3])",
        "a = (6 * # half of it\n1\n// 2 - 1\n** -\n1)",
        "a = [[1, 2]\n[0]]",
        "p = box(1, 1,\n  1\n  + 1) | move(\n  0 -\n  1, 0, 0)",
        "p = union([box(1, 1, 1) |\n  move(1, 0, 0)])",
        "def wide(x, by=1 +\n1) = (x\n* by)\na = wide(2)",
        "a = [i\n+ 1 for i in range(1 +\n2)]\nb = [i for i in [1]\n+ [2]]",
        "def wide(x, by\n=\n2) = x * by\np = box(1, 1, 1, z0= # the floor\n0)",
        "a = [i + j for i,\nj in [(1, 2)]]",
    ] {
        eval_script(&mut Scene::new(), Dialect::Pipe, script)
            .unwrap_or_else(|err| panic!("{script:?}: {err}"));
        if let Some(stop) = stop_point(&grammar, script).expect("match script") {
            refused.push((script, stop));
        }
    }
    assert!(
        refused.is_empty(),
        "parser accepted but grammar refused {refused:?}"
    );
    for invalid in [
        "p = box(1,1,1) | mat('missing)",
        "x = [i for (i,,j) in pairs]",
        "p = box(1, # ignored ; 2, 3)",
        "a = 2 **",
        "a = ** 2",
        "a = 2 *** 3",
        "a = 2 * * 3",
        // Outside brackets the line is the end.
        "a = [1] +\n[2]",
        "a = 2 **\n3",
        "def next(x) = x +\n1",
        "a =\n1",
        "a\n= 1",
        "p = box(1, 1, 1) |\nmove(1, 0, 0)",
        // And a line does not take the place of a sign or a value.
        "a = (1\n2)",
        "a = (1 +\n)",
        "a = (1 +\n* 2)",
    ] {
        assert!(eval_script(&mut Scene::new(), Dialect::Pipe, invalid).is_err());
        assert!(stop_point(&grammar, invalid)
            .expect("match invalid script")
            .is_some());
    }
}

/// Signs, brackets and lines in any order. The reader of the language says which texts are well written.
/// After a `|` there is always a step of the engine, because the grammar lists those by name.
#[test]
fn grammar_and_reader_agree_on_random_signs_brackets_and_lines() {
    const PIECES: &[&str] = &[
        "1", "2", "1", "\"a\"", "abs(1)", "(", ")", "(", ")", "[", "]", ",", "+", "-", "*", "**", "/", "//", "%", "|mat(1)", "|\nmat(1)", " ", "\n", "\n", "# c\n",
    ];
    let grammar = Grammar::parse(SPEC_PIPE_GBNF).expect("Alchemesh-Pipe grammar");
    let mut dice = 7u64;
    let mut below = |limit: usize| {
        dice = dice * 48_271 % 0x7fff_ffff;
        dice as usize % limit
    };
    let mut well_written = 0;
    for case in 0..20_000 {
        let script: String = (0..=below(9)).map(|_| PIECES[below(PIECES.len())]).collect();
        let read = alchemesh_lang::syntax::read(&script);
        let stop = stop_point(&grammar, &script).expect("match script");
        assert_eq!(read.is_ok(), stop.is_none(), "case {case} of seed 7, {script:?}: the reader says {:?}, and the grammar {stop:?}", read.err());
        well_written += usize::from(stop.is_none());
    }
    assert!(well_written > 1_000, "only {well_written} of the texts are well written");
}
