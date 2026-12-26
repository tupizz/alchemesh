# Set up Alchemesh for the person you work with

You are a coding agent with a shell, and the person is in this chat. Alchemesh is a pure-Rust headless 3D polyhedral modeling engine with strict watertightness verification, a minimal 4-tool MCP server, and a zero-GPU studio preview renderer. Follow these steps in order, and run each **Check** before moving on.

**Check you have all of it.** This file has six numbered steps, and its last line is `End of setup file.` If you see fewer steps or no such line, you were given a summary or a truncated copy. Do not start. Fetch the exact file with `curl -fsSL https://raw.githubusercontent.com/tupizz/alchemesh/main/docs/agent-setup.md` and read all of it.

## Rules for you

- Never modify shell profiles (`~/.zshrc`, `~/.bashrc`, `~/.profile`) or agent/IDE config files (`~/.claude.json`, `~/.cursor/mcp.json`, `~/.codex/config.toml`, etc.) without asking the person first and showing the exact change.
- Never silently install system toolchains (Homebrew, Node.js, Rust/Cargo). Check what is already installed first and ask before installing anything.
- Do not rely on `cd` persisting between shell calls; pass explicit paths or chain commands inside a single shell invocation.
- Never pass `--no-strict` or work around a failed invariant check to make a smoke test pass. On an error, stop that step and show the person the exact command output.
- Write smoke-test artifacts into `/tmp/alchemesh-setup-check` rather than polluting the person's project directory, and clean them up when asked.
- If a step waits on the person (for example, restarting their MCP client), complete any independent steps first and list what is waiting in your final summary.

---

## 1. Ask the person, all at once

Ask these four questions together (some chat UIs cap multi-question prompts at four):

1. **Install mode:** WebAssembly on Node 18+ (runs from a clone of the repository, no compiler needed) or native Rust release build (has `alchemesh convert`, and its `alchemesh inspect` also lists the flat faces and holes of a file)? Both open local files with `load()`.
2. **Integration:** MCP server (`alchemesh-mcp`), shell CLI (`alchemesh`), or both?
3. **Client configuration** (if using MCP or Agent Skills): Which client should be configured — Claude Code, Cursor, Codex, Antigravity, or print the config snippet only without editing files?
4. **Default model unit:** `mm` (recommended for 3D printing and mechanical CAD) or `m` (default for glTF / web / game engines)?

---

## 2. Check what is already installed

Run a non-mutating check for existing Alchemesh binaries and runtimes:

```sh
command -v alchemesh && alchemesh --version || true
command -v node && node -v || true
command -v cargo && cargo --version || true
```

**Check:**
- If `alchemesh` is already installed, report its version and path and ask whether to keep it or rebuild.
- For **WebAssembly**, confirm `git` is installed and Node.js is `v18.0.0` or newer. If Node is missing or too old, tell the person and ask before installing or switching to the native Rust build.
- For **native Rust**, confirm `cargo`, `git` and a C linker (`cc`) are installed. If Cargo is missing, offer the WebAssembly path or ask before installing Rust (`rustup`).

---

## 3. Get Alchemesh from its repository

**Do not install `alchemesh` from npm.** The project has not published a package there, so one with that name comes from someone else.

Ask the person where to clone the repo (suggest `~/src/alchemesh`). If that directory already exists, ask before touching or updating it.

```sh
git clone https://github.com/tupizz/alchemesh.git ~/src/alchemesh
```

### Path A — WebAssembly on Node.js

The clone contains the compiled WebAssembly module, and there are no dependencies to install:

```sh
node ~/src/alchemesh/bin/alchemesh.mjs --version
```

**Check:** Prints `alchemesh <version>` (for example `alchemesh 0.4.8-dev`).

### Path B — Native Rust release build (`alchemesh` + `alchemesh-mcp`)

```sh
cd ~/src/alchemesh && cargo build --release
```

Record the absolute paths to both binaries (`~/src/alchemesh/target/release/alchemesh` and `~/src/alchemesh/target/release/alchemesh-mcp`) and use those full paths in all later steps unless the person asks to symlink them onto `PATH`.

**Check:**

```sh
~/src/alchemesh/target/release/alchemesh --version
~/src/alchemesh/target/release/alchemesh spec | head -n 3
```

Prints `alchemesh <version>` and the `Alchemesh-Pipe` header.

---

## 4. Wire up the MCP server (if requested)

Alchemesh's MCP server exposes **4 tools** (`eval`, `inspect`, `tx`, `export`) in under 800 tokens.

Choose the command matching Step 3 (pass `--root /path/to/project` to confine reads/writes to the project folder):
- **Path A (WebAssembly):** command `"node"`, args `["/absolute/path/to/alchemesh/bin/alchemesh-mcp.mjs", "--root", "/path/to/project"]`
- **Path B (native binary):** command `"/absolute/path/to/alchemesh-mcp"`, args `["--root", "/path/to/project"]`

Before editing any config file, show the exact snippet to the person and wait for approval:

- **Generic MCP JSON** (Cursor `.cursor/mcp.json` or `~/.cursor/mcp.json`, Antigravity, Windsurf, Claude Desktop):
  ```json
  {
    "mcpServers": {
      "alchemesh": {
        "command": "node",
        "args": ["/absolute/path/to/alchemesh/bin/alchemesh-mcp.mjs", "--root", "/path/to/project"]
      }
    }
  }
  ```
- **Claude Code CLI** (ask before running):
  ```sh
  claude mcp add alchemesh -- node /absolute/path/to/alchemesh/bin/alchemesh-mcp.mjs --root /path/to/project
  ```
- **Codex (`~/.codex/config.toml`)** (ask before editing):
  ```toml
  [mcp_servers.alchemesh]
  command = "node"
  args = ["/absolute/path/to/alchemesh/bin/alchemesh-mcp.mjs", "--root", "/path/to/project"]
  ```

**Check:** Probe the MCP stdio server directly without touching the person's IDE (replace `node ~/src/alchemesh/bin/alchemesh-mcp.mjs` with the native `alchemesh-mcp` path for Path B):

```sh
printf '%s\n%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}' \
  | env -i HOME="$HOME" PATH="$PATH" node ~/src/alchemesh/bin/alchemesh-mcp.mjs --root ~/src/alchemesh
```

Confirm the second JSON line lists all 4 tools: `eval`, `inspect`, `tx`, and `export`. Tell the person if their MCP client needs a reload/restart to pick up the new server.

The server opens the folders of `--root` and of the variable `ALCHEMESH_MCP_ROOT` together.
In the check, `env -i` passes on only `HOME` and `PATH`, so there the server opens only the clone, from whatever folder you run it.
In the person's configuration, `--root` names their project folder, and the variable still counts if their client passes it on.
Run `printenv ALCHEMESH_MCP_ROOT`: if it exits with `0`, the variable is set, so tell the person. Its folders are open too, and an empty value stops the server.

---

## 5. Install the Agent Skill (`SKILL.md`, optional)

Alchemesh ships a compact Agent Skill ([`skills/alchemesh/SKILL.md`](https://raw.githubusercontent.com/tupizz/alchemesh/main/skills/alchemesh/SKILL.md)) with verified recipes and token-efficient modeling rules. Ask the person whether they want it installed:

- **Project-local:** `.agents/skills/alchemesh/SKILL.md`
- **User-global:** `~/.agents/skills/alchemesh/SKILL.md` (requires explicit approval since it is outside the workspace)

Install with:

```sh
mkdir -p .agents/skills/alchemesh
curl -fsSL https://raw.githubusercontent.com/tupizz/alchemesh/main/skills/alchemesh/SKILL.md -o .agents/skills/alchemesh/SKILL.md
```

(You may copy `~/src/alchemesh/skills/alchemesh/SKILL.md` instead of curling.)

**Check:** `head -n 5 .agents/skills/alchemesh/SKILL.md` shows `name: alchemesh`.

---

## 6. Run a verified end-to-end smoke test

Run a strict flanged-plate build, cross-section query, geometric feature compilation, GLB export, 4-view studio PNG render, and SVG blueprint into `/tmp/alchemesh-setup-check`.

Substitute `<ALCHEMESH_CMD>` with either `node ~/src/alchemesh/bin/alchemesh.mjs` (Path A) or `~/src/alchemesh/target/release/alchemesh` (Path B). Use `units("mm")` if the person picked millimeters in Step 1 (scaling dimensions by 10x or keeping meters as below):

```sh
mkdir -p /tmp/alchemesh-setup-check
<ALCHEMESH_CMD> eval --strict \
  --out /tmp/alchemesh-setup-check/flange.glb \
  --render /tmp/alchemesh-setup-check/flange.png \
  --draw /tmp/alchemesh-setup-check/flange.svg <<'EOF'
flange = box(4, 2, 0.4)
  | mat("steel", color=(0.55, 0.68, 0.85), metallic=0.9, roughness=0.25)
  | cut(cyl(0.5, 1))
  | cut(cyl(0.25, 1), at=[(-1.4,-0.5,0), (-1.4,0.5,0), (1.4,-0.5,0), (1.4,0.5,0)])
section(flange, 0.0)
features(flange)
EOF
```

If on Path B (native CLI), also verify direct mesh feature inspection on the exported `.glb`:

```sh
~/src/alchemesh/target/release/alchemesh inspect /tmp/alchemesh-setup-check/flange.glb
```

**Check:**
1. Exit code is `0` and stdout contains `WT=ok`, `NM=0`, `B=0`, `g=5`, `loops=6`, `planes(6):`, and `cylinders(5):`.
2. `ls -lh /tmp/alchemesh-setup-check/flange.{glb,png,svg}` shows three non-empty files.
3. Report to the person: installed mode/version, configured MCP/Skill paths, smoke-test verification results, and any remaining action waiting on them (such as reloading their IDE). Offer to delete `/tmp/alchemesh-setup-check` once they have inspected the preview.

End of setup file.
