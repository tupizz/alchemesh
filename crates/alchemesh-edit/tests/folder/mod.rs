//! The real binary in a folder of its own, from the terminal and over MCP.
use alchemesh_verify::FileId;
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

pub struct Folder(pub PathBuf);

pub struct Ran {
    pub code: Option<i32>,
    pub json: Value,
    pub text: String,
    pub stderr: String,
}

impl Folder {
    pub fn new(files: &[(&str, &[u8])]) -> Self {
        use std::sync::atomic::{AtomicU32, Ordering};
        static NEXT: AtomicU32 = AtomicU32::new(0);
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let name = format!("alchemesh edit {}-{id}", std::process::id());
        let dir = std::env::temp_dir().join(name);
        std::fs::create_dir_all(&dir).expect("temp dir");
        let dir = Self(dir.canonicalize().expect("real path"));
        files
            .iter()
            .for_each(|(name, bytes)| dir.write(name, bytes));
        dir
    }

    pub fn write(&self, name: &str, bytes: &[u8]) {
        std::fs::write(self.0.join(name), bytes).expect("write");
    }

    pub fn read(&self, name: &str) -> Vec<u8> {
        std::fs::read(self.0.join(name)).unwrap_or_else(|e| panic!("{name}: {e}"))
    }

    pub fn names(&self) -> Vec<String> {
        let all = std::fs::read_dir(&self.0).expect("list");
        let mut all: Vec<String> = all
            .map(|e| e.expect("entry").file_name().to_string_lossy().into_owned())
            .collect();
        all.sort();
        all
    }

    pub fn command(&self, args: &[&str]) -> Command {
        let mut cmd = Command::new(env!("CARGO_BIN_EXE_alchemesh-edit"));
        cmd.current_dir(&self.0).args(args);
        cmd.env_remove("ALCHEMESH_MCP_ROOT");
        cmd
    }

    pub fn run(&self, args: &[&str]) -> Ran {
        let out = self.command(args).output().expect("run alchemesh-edit");
        Ran {
            code: out.status.code(),
            json: serde_json::from_slice(&out.stdout).unwrap_or(Value::Null),
            text: String::from_utf8_lossy(&out.stdout).into_owned(),
            stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
        }
    }

    /// The folder and the id of a proposal for an edit.
    pub fn prepared(&self, edit: &[&str]) -> (String, String) {
        let r = self.run(&[&["prepare"], edit, &["--json"]].concat());
        assert_eq!(r.code, Some(0), "{}", r.stderr);
        let text = |key: &str| r.json[key].as_str().expect(key).to_owned();
        (text("proposal"), text("id"))
    }

    /// One tool call in a session of its own, limited to this folder.
    pub fn mcp(&self, root: &str, arguments: &Value) -> (bool, Value) {
        let mut server = self
            .command(&["--mcp", "--root", root])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .expect("start");
        let request = json!({"jsonrpc": "2.0", "id": 1, "method": "tools/call",
            "params": {"name": "edit_glb", "arguments": arguments}});
        writeln!(server.stdin.take().expect("stdin"), "{request}").expect("send");
        let out = server.wait_with_output().expect("answer");
        let answer: Value = serde_json::from_slice(&out.stdout).expect("one JSON object");
        let result = &answer["result"];
        let text = result["content"][0]["text"].as_str().expect("text");
        let failed = result["isError"].as_bool().expect("isError");
        (failed, serde_json::from_str(text).expect("JSON"))
    }

    /// Somebody puts another candidate in a proposal, and gives it the id that belongs to it.
    pub fn forge(&self, proposal: &str, candidate: &[u8]) -> String {
        let folder = Path::new(proposal);
        std::fs::write(folder.join("candidate.glb"), candidate).expect("write");
        let record = folder.join("proposal.json");
        let mut json: Value =
            serde_json::from_slice(&std::fs::read(&record).expect("record")).expect("JSON");
        json["candidate"] = json!(FileId::of(candidate));
        std::fs::write(&record, json.to_string()).expect("write");
        FileId::of(&std::fs::read(&record).expect("record")).sha256
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
