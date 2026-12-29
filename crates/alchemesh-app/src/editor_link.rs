//! The address that opens a scene in the online editor. `bin/editor-link.mjs` does the same for the npm programs.

use std::borrow::Cow;
use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::hash::{BuildHasher, RandomState};
use std::io::{self, BufRead, BufReader, Read, Write as _};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use alchemesh_core::fs_roots::check_inside_roots;
use alchemesh_core::{base64_encode, Scene};
use alchemesh_lang::{eval_script, Dialect};
use alchemesh_raster::deflate_raw;

const EDITOR: &str = "https://editor.alchemesh.dev/";
/// What the editor unpacks at most: `LONGEST` in `apps/playground/src/studio/share.ts`.
const LONGEST: usize = 400_000;
/// An answer with a longer link would fill the conversation of the assistant.
const LONGEST_IN_ANSWER: usize = 16_000;
/// A scene that took longer than this to build is not built again before the answer.
const PATIENCE_MS: f64 = 500.0;
/// As much as the main thread has. A script can nest deeply.
const STACK: usize = 8 << 20;

/// The first 512 letters are all that some assistants read.
pub const INSTRUCTIONS: &str = "After every change of the scene, the answer ends with a line `editor: <address>`. \
Always give the person that address as a link, and say that it opens a copy of the scene in the online editor. \
What they change there does not come back to you, so ask them to paste the script if they want you to go on from it. \
The address works while this conversation is open. If the answer names files to drop in the editor, tell the person which ones.";

/// The scripts that make the scene, since the last reset. It follows `undo` and `rollback` as the scene
/// does, and whoever makes a link of them checks the result, so a wrong guess here gives no wrong link.
#[derive(Default)]
struct Scripts {
    now: Vec<Arc<str>>,
    before: Vec<Vec<Arc<str>>>,
    /// The last one saved is at the end: a rollback without a name takes it.
    tags: Vec<(String, Vec<Arc<str>>)>,
}

impl Scripts {
    fn ran(&mut self, code: &str) {
        self.before.push(self.now.clone());
        self.now.push(code.into());
    }

    fn went(&mut self, action: &str, tag: Option<&str>) {
        match action {
            "checkpoint" => {
                let tag = tag.unwrap_or("default");
                self.tags.retain(|(name, _)| name != tag);
                self.tags.push((tag.into(), self.now.clone()));
            }
            "undo" => self.now = self.before.pop().unwrap_or_default(),
            "rollback" => {
                let saved = self.tags.iter().rev().find(|(name, _)| tag.is_none_or(|tag| tag == name));
                let saved = saved.map(|(_, scripts)| scripts.clone()).unwrap_or_default();
                self.before.push(std::mem::replace(&mut self.now, saved));
            }
            _ => *self = Self::default(),
        }
    }
}

/// A number that the script keeps is an edit too, although the scene looks the same.
fn sets_something(code: &str) -> bool {
    code.lines().any(|line| {
        let line = line.trim_start_matches([' ', '\t']);
        let rest = line.trim_start_matches(|c: char| c.is_ascii_alphanumeric() || c == '_');
        let is_name = rest.len() < line.len() && !line.starts_with(|c: char| c.is_ascii_digit());
        let rest = rest.trim_start_matches([' ', '\t']);
        is_name && rest.starts_with('=') && !rest.starts_with("==")
    })
}

fn to_link(script: &str) -> Result<String, String> {
    let bytes = script.len();
    if bytes > LONGEST {
        return Err(format!("its script has {bytes} bytes, and a link takes {LONGEST}"));
    }
    let packed = base64_encode(&deflate_raw(script.as_bytes()));
    Ok(format!("{EDITOR}#s={}", packed.trim_end_matches('=').replace('+', "-").replace('/', "_")))
}

/// One script as the editor gets it, and the files that the person drops there: their names and where they are.
struct Shared {
    script: String,
    files: BTreeMap<String, PathBuf>,
}

/// The script with only the names of its files, as they are after somebody drops them in the editor.
/// No folder of this computer goes in a link. Fails with why that cannot be.
fn without_folders(script: &str) -> Result<Shared, String> {
    let mut files: BTreeMap<String, PathBuf> = BTreeMap::new();
    let mut paths: Vec<(&str, String)> = Vec::new();
    let mut pieces: Vec<(bool, Cow<'_, str>)> = Vec::new();
    let mut rest = script;
    let mut in_word = false;
    while let Some(first) = rest.chars().next() {
        let line = &rest[..rest.find('\n').unwrap_or(rest.len())];
        let (is_comment, taken) = match first {
            '#' => (true, line.len()),
            '"' | '\'' => (false, line[1..].find(first).map_or(1, |end| end + 2)),
            _ if !in_word && rest.starts_with("include(") => {
                return Err("it includes another script, and the editor opens only one".into());
            }
            // The first text of `text3d` is what it says, and no file.
            _ if !in_word && rest.starts_with("text3d(") => (false, words_of(rest)),
            _ => (false, first.len_utf8()),
        };
        let (token, next) = rest.split_at(taken);
        in_word = token.ends_with(|c: char| c.is_ascii_alphanumeric() || c == '_');
        rest = next;
        let quoted = if matches!(first, '"' | '\'') && taken > 1 { &token[1..taken - 1] } else { "" };
        let Some((name, place)) = file_at(quoted) else {
            pieces.push((is_comment, token.into()));
            continue;
        };
        if files.get(&name).is_some_and(|other| *other != place) {
            return Err(format!("it uses two files with the name {name}"));
        }
        pieces.push((false, format!("{first}{name}{first}").into()));
        paths.push((quoted, name.clone()));
        files.insert(name, place);
    }
    paths.sort_by_key(|(path, _)| std::cmp::Reverse(path.len()));
    let mut text = String::with_capacity(script.len());
    for (is_comment, piece) in pieces {
        match is_comment {
            true => text += &paths.iter().fold(piece.into_owned(), |comment, (path, name)| comment.replace(path, name)),
            false => text += &piece,
        }
    }
    Ok(Shared { script: text, files })
}

/// How much of `text3d("Text"` is the call and its first text.
fn words_of(call: &str) -> usize {
    let start = "text3d(".len();
    let text = call[start..].trim_start();
    let quote = text.chars().next().filter(|c| matches!(c, '"' | '\''));
    let line = &text[..text.find('\n').unwrap_or(text.len())];
    let end = quote.and_then(|quote| line[1..].find(quote));
    end.map_or(start, |end| call.len() - text.len() + end + 2)
}

/// The name and the real place of a file that a script can mean with this text.
fn file_at(path: &str) -> Option<(String, PathBuf)> {
    let ending = path.rsplit_once('.')?.1;
    if ending.is_empty() || !ending.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') || !Path::new(path).is_file() {
        return None;
    }
    let name = Path::new(path).file_name()?.to_str()?.to_owned();
    Some((name, Path::new(path).canonicalize().ok()?))
}

/// Every part with its name, colours and place, and the unit of their numbers.
fn looks(scene: &Scene) -> Result<Vec<u8>, String> {
    let mut all = match scene.part_names().len() + scene.total_instance_count() {
        0 => Vec::new(),
        _ => scene.posed().export_scene_glb_bytes(true).map_err(|error| error.to_string())?,
    };
    all.extend(scene.unit.symbol().bytes());
    Ok(all)
}

/// Whether the script makes that scene in the editor. A script that fails there fails here, with its reason.
fn makes(scene: &Scene, look: &[u8], shared: &Shared) -> Result<bool, String> {
    // The editor has no disk and refuses no open solid.
    let mut alone = scene.fresh_with_same_cache();
    alone.allow_fs_import = false;
    alone.strict_manifold = false;
    for (name, path) in &shared.files {
        let text = path.to_string_lossy();
        check_inside_roots(scene.fs_import_roots(), &text, "filesystem import path")?;
        alone.insert_asset(name, std::fs::read(path).map_err(|error| format!("cannot read '{name}': {error}"))?);
    }
    eval_script(&mut alone, Dialect::Pipe, &shared.script)?;
    Ok(looks(&alone)? == look)
}

/// The shortest run of the last scripts that makes the scene, as one script for the editor, and how many it took.
/// An assistant often sends the whole script again, so the last one is mostly enough.
fn script_of(scene: &Scene, scripts: &[Arc<str>]) -> Result<(Shared, usize), String> {
    let look = looks(scene)?;
    let mut count = 1;
    loop {
        let last = count.min(scripts.len());
        let made = without_folders(&scripts[scripts.len() - last..].join("\n")).and_then(|shared| {
            to_link(if shared.script.len() > LONGEST { &shared.script } else { "" })?;
            Ok(makes(scene, &look, &shared)?.then_some(shared))
        });
        match made {
            Ok(Some(shared)) => return Ok((shared, last)),
            Ok(None) if last == scripts.len() => {
                return Err("its steps do not give the same scene again in one script".into());
            }
            Err(why) if last == scripts.len() => return Err(why),
            _ => count *= 2,
        }
    }
}

/// `script_of` for a server, which goes on after this answer: a part that breaks the engine here costs
/// the link and not the session. The command line ends at its first panic and has no session, so it
/// calls `script_of`.
fn script_of_session(scene: &Scene, scripts: &[Arc<str>]) -> Result<(Shared, usize), String> {
    catch_unwind(AssertUnwindSafe(|| script_of(scene, scripts)))
        .unwrap_or_else(|_| Err("the engine stopped while it built the scene again".into()))
}

/// The link of a scene that one script made, and the files to drop there.
pub fn link_of(scene: &Scene, script: &str) -> Result<(String, Vec<String>), String> {
    let (shared, _) = script_of(scene, &[script.into()])?;
    Ok((to_link(&shared.script)?, shared.files.into_keys().collect()))
}

/// Where the link of an answer goes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    /// A short address on this computer.
    Local,
    /// The whole scene in the link, for a person whose browser is on another computer.
    Full,
    Off,
}

impl Mode {
    /// `--editor-link=MODE` and `--no-editor-link`. The last one wins.
    pub fn parse(args: impl IntoIterator<Item = String>) -> Result<Self, String> {
        let mut mode = None;
        for arg in args {
            mode = match arg.as_str() {
                "--no-editor-link" | "--editor-link=off" => Some(Self::Off),
                "--editor-link=local" => Some(Self::Local),
                "--editor-link=full" => Some(Self::Full),
                other => match other.strip_prefix("--editor-link") {
                    Some(rest) if rest.is_empty() || rest.starts_with('=') => {
                        return Err(format!("--editor-link must be local, full or off (got '{}')", rest.trim_start_matches('=')));
                    }
                    _ => mode,
                },
            };
        }
        Ok(mode.unwrap_or(if is_elsewhere() { Self::Full } else { Self::Local }))
    }
}

/// A browser beside the person cannot reach an address of another computer or of a container.
fn is_elsewhere() -> bool {
    let is_set = |name: &&str| std::env::var_os(name).is_some_and(|value| !value.is_empty());
    ["SSH_CONNECTION", "SSH_TTY", "CODESPACES", "REMOTE_CONTAINERS"].iter().any(is_set)
        || ["/.dockerenv", "/run/.containerenv"].iter().any(|file| Path::new(file).exists())
}

/// What the page of the address needs. The thread that answers it reads this while the session goes on.
#[derive(Default)]
struct Current {
    scene: Option<Scene>,
    scripts: Scripts,
}

/// What the answer of a change says about the editor.
pub struct EditorLink {
    mode: Mode,
    current: Arc<Mutex<Current>>,
    address: Option<String>,
    revision: u64,
    ms: f64,
}

impl EditorLink {
    pub fn new(mode: Mode) -> Self {
        Self { mode, current: Arc::default(), address: None, revision: 0, ms: 0.0 }
    }

    /// After each tool. `None` when the scene is as it was, also when an export failed after its script worked.
    pub fn after(&mut self, scene: &Scene, name: &str, args: &serde_json::Value, failed: bool, ms: f64) -> Option<String> {
        if self.mode == Mode::Off {
            return None;
        }
        let changed = scene.revision() != self.revision;
        self.revision = scene.revision();
        if failed && !changed {
            return None;
        }
        let text = |key: &str| args.get(key).and_then(serde_json::Value::as_str).unwrap_or_default();
        let mut current = lock(&self.current);
        match name {
            "tx" => current.scripts.went(text("action"), Some(text("tag").trim()).filter(|tag| !tag.is_empty())),
            "eval" => {
                self.ms = ms;
                if changed || sets_something(text("code")) {
                    current.scripts.ran(text("code"));
                }
            }
            _ => {}
        }
        if changed {
            current.scene = Some(scene.clone());
        }
        drop(current);
        let is_empty = scene.part_names().is_empty() && scene.total_instance_count() == 0;
        (changed && !is_empty).then(|| self.line(scene).unwrap_or_else(|why| format!("editor: no link for this scene: {why}")))
    }

    fn line(&mut self, scene: &Scene) -> Result<String, String> {
        if self.mode == Mode::Local {
            if self.address.is_none() {
                self.address = open_address(&self.current).ok();
            }
            if let Some(address) = &self.address {
                return Ok(say(address, &self.files_now(scene)?, ""));
            }
            self.mode = Mode::Full; // no port to listen on
        }
        let is_quick = self.ms <= PATIENCE_MS;
        let shared = match is_quick {
            true => self.shortest(scene)?,
            false => without_folders(&lock(&self.current).scripts.now.join("\n"))?,
        };
        let link = to_link(&shared.script)?;
        if link.len() > LONGEST_IN_ANSWER {
            return Err(format!("its link has {} letters. `alchemesh eval --editor-link` prints it", link.len()));
        }
        Ok(say(&link, &shared.files, if is_quick { "" } else { ", not checked because the scene is slow to build" }))
    }

    fn shortest(&self, scene: &Scene) -> Result<Shared, String> {
        let mut current = lock(&self.current);
        let (shared, count) = script_of_session(scene, &current.scripts.now)?;
        let unused = current.scripts.now.len() - count;
        current.scripts.now.drain(..unused);
        Ok(shared)
    }

    /// The files that the person has to drop. An earlier script can name one that the scene no longer has.
    fn files_now(&self, scene: &Scene) -> Result<BTreeMap<String, PathBuf>, String> {
        let (all, last) = {
            let now = &lock(&self.current).scripts.now;
            (without_folders(&now.join("\n"))?.files, without_folders(now.last().map_or("", |script| script))?.files)
        };
        if all.len() == last.len() || self.ms > PATIENCE_MS {
            return Ok(all);
        }
        Ok(self.shortest(scene)?.files)
    }
}

fn lock(current: &Mutex<Current>) -> MutexGuard<'_, Current> {
    current.lock().unwrap_or_else(PoisonError::into_inner)
}

fn say(address: &str, files: &BTreeMap<String, PathBuf>, more: &str) -> String {
    let mut text = format!("editor: {address} (offer it: opens a copy of this scene, changes there do not come back{more})");
    if !files.is_empty() {
        let names: Vec<_> = files.keys().map(String::as_str).collect();
        let _ = write!(text, "\ndrop in the editor: {}", names.join(", "));
    }
    text
}

/// One address on this computer, and nobody can guess its path. It closes with the program.
fn open_address(current: &Arc<Mutex<Current>>) -> io::Result<String> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
    let host = format!("127.0.0.1:{}", listener.local_addr()?.port());
    // The keys of a `RandomState` come from the operating system, and what it hashes to does not give them away.
    let path = format!("/{:016x}{:016x}", RandomState::new().hash_one(1), RandomState::new().hash_one(2));
    let address = format!("http://{host}{path}");
    let current = Arc::clone(current);
    std::thread::Builder::new().name("editor-link".into()).stack_size(STACK).spawn(move || {
        for stream in listener.incoming().flatten() {
            // Whoever left does not need the answer.
            let _ = answer(&stream, &host, &path, &current);
        }
    })?;
    Ok(address)
}

fn answer(stream: &TcpStream, host: &str, path: &str, current: &Mutex<Current>) -> io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(2)))?;
    stream.set_write_timeout(Some(Duration::from_secs(10)))?;
    let mut lines = BufReader::new(stream.take(16_384)).lines();
    let is_ours = lines.next().transpose()?.is_some_and(|line| line.strip_prefix("GET ").and_then(|line| line.strip_suffix(" HTTP/1.1")) == Some(path));
    let mut hosts = Vec::new();
    for line in lines {
        let line = line?;
        match line.split_once(':') {
            Some((name, value)) if name.eq_ignore_ascii_case("host") => hosts.push(value.trim().to_owned()),
            Some(_) => {}
            None => break,
        }
    }
    let mut stream = stream;
    if !is_ours || hosts != [host] {
        return stream.write_all(b"HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\nconnection: close\r\n\r\n");
    }
    let page = page(current);
    write!(
        stream,
        "HTTP/1.1 200 OK\r\ncontent-type: text/html; charset=utf-8\r\ncontent-length: {}\r\ncache-control: no-store\r\n\
         content-security-policy: default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'\r\n\
         referrer-policy: no-referrer\r\nx-content-type-options: nosniff\r\nconnection: close\r\n\r\n{page}",
        page.len()
    )
}

fn page(current: &Mutex<Current>) -> String {
    let (scene, scripts) = {
        let current = lock(current);
        (current.scene.clone(), current.scripts.now.clone())
    };
    let link = scene
        .ok_or_else(|| "there is no scene yet".to_owned())
        .and_then(|scene| to_link(&script_of_session(&scene, &scripts)?.0.script));
    match link {
        // A page and not a redirect: some programs refuse a header as long as a large script.
        Ok(link) => format!("<!doctype html><meta charset=\"utf-8\"><title>Alchemesh</title><script>location.replace(\"{link}\")</script>"),
        Err(why) => format!(
            "<!doctype html><html lang=\"en\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width\">\n\
             <title>Alchemesh</title><style>:root{{color-scheme:light dark}}body{{font:16px/1.5 system-ui,sans-serif;max-width:34rem;margin:20vh auto;padding:0 1.5rem}}h1{{font-size:1.25rem}}</style>\n\
             <h1>This scene cannot open in the editor</h1><p>The reason: {}.</p><p>Ask the assistant to export the scene as a GLB file, and drop that file in <a href=\"{EDITOR}\">the editor</a>.</p></html>",
            escaped(&why)
        ),
    }
}

fn escaped(text: &str) -> String {
    text.chars().fold(String::new(), |mut all, letter| {
        match letter {
            '&' | '<' | '>' | '"' | '\'' => {
                let _ = write!(all, "&#{};", u32::from(letter));
            }
            _ => all.push(letter),
        }
        all
    })
}
