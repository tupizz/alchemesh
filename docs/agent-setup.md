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

1. **Install mode:** WebAssembly on Node 18+ (runs with `npx` or from a clone, no compiler needed) or native Rust release build (has `alchemesh convert`, and its `alchemesh inspect` also lists the flat faces and holes of a file)? Both open local files with `load()`.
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
- For **WebAssembly**, confirm Node.js is `v18.0.0` or newer, and that `git` is installed if the person wants a clone. If Node is missing or too old, tell the person and ask before installing or switching to the native Rust build.
- For **native Rust**, confirm `cargo`, `git` and a C linker (`cc`) are installed. If Cargo is missing, offer the WebAssembly path or ask before installing Rust (`rustup`).

---

## 3. Get Alchemesh from its repository

With Node.js 18 or later, `npx -y alchemesh` downloads the npm package when needed.
For a [native download](../README.md#download-it), use the paths to the extracted programs wherever Path B refers to the build directory.
Without a clone, go on to Step 4. In the later steps, write `npx -y alchemesh` in place of `node ~/src/alchemesh/bin/alchemesh.mjs`, and `npx -y alchemesh mcp` in place of `node ~/src/alchemesh/bin/alchemesh-mcp.mjs`. For `--root`, use the person's project folder.

Ask the person where to clone the repo (suggest `~/src/alchemesh`). If that directory already exists, ask before touching or updating it.

```sh
git clone https://github.com/tupizz/alchemesh.git ~/src/alchemesh
```

### Path A — WebAssembly on Node.js

The clone contains the compiled WebAssembly module, and there are no dependencies to install:

```sh
node ~/src/alchemesh/bin/alchemesh.mjs --version
```

**Check:** Prints `alchemesh <version>` (for example `alchemesh 0.4.11`).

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

The local server has four tools (`eval`, `inspect`, `tx`, `export`).
The hosted server at `mcp.alchemesh.dev` has one tool, `make`.
For Path B, skip the npm setup commands and use the [native settings](how-to/connect-ai-agents.md#native-rust-binary-setup-alchemesh-mcp) or the [Codex settings](how-to/connect-ai-agents.md#codex-with-a-local-server).

Choose the command matching Step 3 (pass `--root /path/to/project` to confine reads/writes to the project folder):
- **Path A (WebAssembly):** command `"node"`, args `["/absolute/path/to/alchemesh/bin/alchemesh-mcp.mjs", "--root", "/path/to/project"]`
- **Path B (native binary):** command `"/absolute/path/to/alchemesh-mcp"`, args `["--root", "/path/to/project"]`

Show the person the lines for their assistant and wait for approval before you run them.
`alchemesh setup` prints the exact change and changes nothing until it reads `y`, so run it once with `</dev/null` to show the change, and pipe `y` into it after the person agrees.
With a clone on Path A, run only the line with `setup`, and put `node ~/src/alchemesh/bin/alchemesh.mjs` in place of what comes before that word.

<!-- assistants:all -->

#### Claude Code

```bash
claude plugin install alchemesh --marketplace tupizz/alchemesh
```

In a terminal.
It works when `claude mcp list` shows alchemesh as connected, in a folder that you trust.

##### Claude Code without Node

```bash
claude mcp add --transport http --scope user alchemesh https://mcp.alchemesh.dev
```

In a terminal.
This line needs no Node, but only the one before it opens and saves files on your computer.
It works when `claude mcp list` shows alchemesh as connected.

#### Claude Desktop

```bash
npx -y alchemesh setup claude-desktop
```

In a terminal.
Then quit Claude Desktop and open it again.
It works when + > Connectors > Manage connectors shows alchemesh, with four tools.

#### ChatGPT and Codex

```bash
npx -y alchemesh setup codex
```

In a terminal.
Then open the ChatGPT desktop app or Codex again.
It works when `/mcp` in Codex shows alchemesh.

##### Codex without Node

```bash
codex mcp add alchemesh --url https://mcp.alchemesh.dev
```

In a terminal.
This line needs no Node, but only the one before it opens and saves files on your computer.
It works when `codex mcp list` shows alchemesh as enabled.

#### Cursor

```bash
npx -y alchemesh setup cursor
```

In a terminal.
It works when the MCP servers in the settings of Cursor include alchemesh, with four tools.

#### VS Code with Copilot

```bash
npx -y alchemesh setup vscode
```

In a terminal.
It works when Chat: Open Customizations > MCP Servers shows alchemesh.

#### Antigravity

```bash
npx -y alchemesh setup antigravity
```

In a terminal.
It works when `/mcp` shows alchemesh as connected.

#### Grok Build

```bash
npx -y alchemesh setup grok
```

In a terminal.
It works when `grok mcp doctor alchemesh` finds four tools.

#### Gemini CLI

```bash
npx -y alchemesh setup gemini
```

In a terminal.
It works when `gemini mcp list` shows alchemesh as connected, in a folder that you trust.

#### OpenCode

```bash
npx -y alchemesh setup opencode
```

In a terminal.
It works when `opencode mcp list` shows alchemesh as connected. The first time, wait some seconds and run it again.

#### A chat in the browser

```text
Write a script in the language below for what I ask. Answer with the whole script in one code block. I will paste it in the script panel of https://editor.alchemesh.dev, so use only what the language has, and start it with units("mm").

Alchemesh-Pipe (Z-up, watertight, default m; scalars persist; # comment):
name = expr | op (multi-line |; _tmp local; del("name"); def f(a=1)=expr; [e for i in xs], [e for (x,z) in pairs], range(n); mesh lists union; [..]+[..]; add/cut/union([..]); len/sum; math +-*/ //(floor) % sqrt sin cos tan asin acos atan atan2 abs pi; "+" joins str+num; last exports, pass --scene/scene=true for all).
Prims (at=(x,y,z)|[...], z0=Z, rot=(rx,ry,rz)):
box(sx,sy,sz) cyl(r,h,segs=32,axis=z) [6:k*60deg] cone(r0,r1,h,segs=32) sphere(r,segs=32,rings=) icosphere(r,subdiv=1) torus(R,r,segs=32,rings=) pipe(ro,ri,h)
revolve([(r,z),...],segs=32) extrude2d([(x,y),...],z0,z1,holes=) loft([(z,[(x,y),...]),...],t=0) sheet([[(x,y,z),...],...],t=0.02,closed=false) gear(z,m=,h=,bore=)
arc_tube(center=,rx=,rz=,start=-90,end=90,r=) tube([(x,y,z),...],r=) thread(r0,r1,pitch,turns) text3d("A\nB",h,d,font="round"|"plain")
Ops (| or op(m,...)):
add(b,at=) cut(b,at=) intersect(b) mirror(x|y|z) array(n,step) radial(n,r=,axis=z) shell(t,open_top=true) subsurf(levels=1,crease=false)
bevel(edges,w,segs=1) [vertical|top_rim|bottom_rim|outer_rim|sharp|seam|seam(face)|between(a,b)|all] extrude(faces,d) inset(faces,amt,depth=0) [top|bottom|sides|all]
move(x,y,z) rot(rx,ry,rz) scale(sx,sy,sz) align(x|y|z,min|center|max,val) on(base) align_z0(z)
mat("oak",color="#8a5a2b"|"teal"|(r,g,b[,a]),metallic=,roughness=,alpha=,emissive=,transmission=,double_sided=false) [name alone looks right: steel iron copper brass gold aluminium chrome oak walnut pine brick concrete marble granite tile plastic rubber glass ceramic leather fabric paper; others are labels, as is one with color= and more: add metallic=1, transmission=0.9 or texture="oak"] color(r,g,b[,a]) smooth(angle=35) flat() group(path) inst(p,at=,rot=,group=) units("mm") [m|cm|um|in|ft] clearance(a,b) height_at(p,x,y) section(p,z) features(p)
Limits: 4096 stmts, 4M faces/part, 80000000 work units, 512 at/batch, 16 macro depth, 256 array (64 overlap); inst() for copies.
Topics: deform(solidify,deform,smooth_add/cut) curves(bezier,nurbs,sweep,rect2d/fillet2d/cut2d) uv(unwrap,tangents,decimate,vcolor) remesh(remesh,repair,bisect,load) scene(group,inst,assert,swing_clear) stdlib(cbore,heatset,snap,gusset,hinge,d_shaft,oring) person(sit,walk,hills,wave) limits

Make a mug, 90 mm tall.
```

In a new chat of claude.ai, ChatGPT, Grok or Gemini.
Then paste its script in the editor.
It works when the mug is in the 3D view.

<!-- end of assistants -->

For another client that reads `mcpServers` as JSON, these settings use the WebAssembly server from the clone.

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

Substitute `<ALCHEMESH_CMD>` with either `node ~/src/alchemesh/bin/alchemesh.mjs` (Path A) or `~/src/alchemesh/target/release/alchemesh` (Path B).
The example uses meters.
To keep the same physical size in millimeters, start with `units("mm")` and multiply each length and position by 1,000.
Leave the material values unchanged.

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
