# How to connect AI agents (MCP, CLI, GBNF, and Sandboxes)

Use this guide to connect an AI coding agent, cloud VM, or local LLM to Alchemesh over MCP, shell CLI, grammar-constrained decoding, or an air-gapped sandbox zip.

## Option A: Connect via MCP (recommended for interactive agents)

Alchemesh exposes a stdio JSON-RPC 2.0 MCP server (`protocolVersion: "2024-11-05"`) with four tools (`eval`, `inspect`, `tx`, `export`). CI limits the compact JSON for the four tools to 4,200 bytes.

### Paste one of these

You need Node.js 18 or newer, except for the two lines without Node and for the chat in the browser.
`alchemesh setup` shows the change in the settings of your assistant and asks before it makes it.
When it works, start with "Make a mug, 90 mm tall, and show me it in the online editor."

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

The two commands without Node use a hosted server with one tool, `make`.
They send each script to `https://mcp.alchemesh.dev`, which makes the scene, answers with a link to it and [keeps neither](https://github.com/tupizz/alchemesh/blob/main/apps/mcp/README.md).
A chat in the browser cannot start a program on your computer, so there the script goes to the editor by hand.
Without `--root`, the server keeps to the folder that the assistant started it in.
When that is a whole disk or your home folder, it uses `alchemesh-workspace` in your home folder.

The setups below run from a clone of this repository.

### WebAssembly setup, without a Rust compiler (`bin/alchemesh-mcp.mjs`)

You need Node.js 18 or newer. The clone contains the compiled WebAssembly module, and there are no dependencies to install.
Use this JSON in `.mcp.json` for Claude Code, `.cursor/mcp.json` for Cursor or `mcp_config.json` for Antigravity.
Replace both paths with absolute paths on your computer.
[Codex uses TOML](#codex-with-a-local-server).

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

### Native Rust binary setup (`alchemesh-mcp`)

After `cargo build --release`, use the full path to `target/release/alchemesh-mcp`.
Both local servers can export `.blend` if you have Blender installed.

```json
{
  "mcpServers": {
    "alchemesh": {
      "command": "/absolute/path/to/alchemesh/target/release/alchemesh-mcp",
      "args": ["--root", "/path/to/project"]
    }
  }
}
```

### Codex with a local server

For a native build, put this entry in `~/.codex/config.toml` with your own paths.
For the WebAssembly server, use the `setup codex` command above.

```toml
[mcp_servers.alchemesh]
command = "/absolute/path/to/alchemesh/target/release/alchemesh-mcp"
args = ["--root", "/path/to/project"]
```

### Verify the MCP server over stdio

Send an `initialize` and `tools/list` request to confirm the server responds with all four tools. Run this in the clone:

```bash
printf '%s\n%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}' \
  | node bin/alchemesh-mcp.mjs
```

Expected result: two JSON-RPC response lines where `id: 2` lists `eval`, `inspect`, `tx`, and `export`.

### Open each change in the online editor

After every change of the scene, the answer of either server ends with a line for the person:

```text
editor: http://127.0.0.1:53124/HjEV0… (offer it: opens a copy of this scene, changes there do not come back)
```

The server also tells the assistant, in its `instructions`, to offer that address every time.
Whoever opens it gets the scene of that moment in [the editor](https://editor.alchemesh.dev/), with no account and nothing to install.

- **It is a copy.** What you change in the editor does not reach the assistant. To go on from it, paste its script in the conversation.
- **The address works while the conversation is open.** It is always the same one, and shows the last state of the scene. For a link to keep or to send to somebody, use [`alchemesh eval --editor-link`](../reference/cli.md#eval-options), or the copy button of the editor.
  A run of one question, such as `claude -p`, ends before you can open the address. Start the server with `--editor-link=full` there.
- **Your files stay on your computer.** When the scene uses one, a second line names it, as in `drop in the editor: logo.svg`. The link has the name of that file, and neither its content nor its folder.
- **Some scenes cannot travel**, such as one with an `include()`. The page then says why.

`--editor-link=full` puts the whole scene in the link of each answer, for a browser on another computer.
The servers choose it themselves over SSH and in a container.
`--no-editor-link` leaves the line and the instructions out, and no port is opened.

## Token-efficient agent sessions (batching, checkpoints, and progressive topic specs)

1. **Batch complete parts or assemblies into 1–2 `eval` calls** with `{"code": "...", "strict": true}`. Scalar variables persist across MCP `eval` calls (and roll back with `tx`), `def name(p1, p2=default) = expr` and `[expr for i in range(n)]` avoid repetitive code, `_`-prefixed mesh variables (`_tmp = ...`) stay local without polluting `scene.parts`, and `del("name")` removes obsolete parts. If any statement fails or violates watertightness (`WT!=ok`, `NM>0`, `NaN`, or degenerate volume), Alchemesh automatically rolls back both geometry and scalars.
2. **Use checkpoints selectively.** Because `eval` already auto-rolls back on error, only call `tx` with `{"action": "checkpoint", "tag": "base"}` before genuinely exploratory edits you may want to discard even if they succeed. Revert with `{"action": "rollback", "tag": "base"}` or step back one evaluation with `{"action": "undo"}`.
3. **Load specialized operators on demand** without bloating the base system prompt by calling `inspect` with a `topic` argument:
   - `{"topic": "deform"}`: `solidify`, `pull(side, by, from=)`, `deform("bend"|"twist"|"taper"|"curve"|"lattice")`.
   - `{"topic": "curves"}`: `bezier`, `nurbs`, `extrude2d(..., holes=...)`, `sweep`.
   - `{"topic": "uv"}` (alias `"normals"`): `smooth`, `flat`, `unwrap`, `decimate`.
   - `{"topic": "remesh"}`: `remesh`, `bisect`, `load`.
   - `{"topic": "scene"}`: multi-part scene export & rendering (`export(..., scene: true)` for `.glb`, `.blend`, `.png`, and `.svg`), `_tmp` locals, and `del("name")`.
4. **Preview once and export:** Call `export` with `{"path": "preview.png", "scene": true, "size": 512}` (or `{"path": "blueprint.svg", "scene": true}`) to visually verify all named scene parts together with their materials — no dummy boolean-merged assembly needed — then export the final asset (`{"path": "model.glb"}`, `{"path": "model.blend"}`, or `{"path": "scene.glb", "scene": true}`).

## Option B: Drive Alchemesh from a shell-capable agent or VM (`boat.dev`, E2B, Modal)

Agents with terminal access (Claude Code, Codex, `boat.dev`, E2B, Modal, Daytona) can use the drop-in [`skills/alchemesh/SKILL.md`](../../skills/alchemesh/SKILL.md) file directly with no MCP configuration:

1. Install with `npx skills add tupizz/alchemesh`, or copy [`skills/alchemesh/SKILL.md`](../../skills/alchemesh/SKILL.md) into your agent's skill directory.
2. Instruct the agent to fetch the compiled language reference once with `alchemesh spec` (or `node /absolute/path/to/alchemesh/bin/alchemesh.mjs spec` without a native build) and run every script through `eval --strict`.
3. Inspect the exit code in automation: `0` means valid geometry, `3` means strict invariant failure (`WT!=ok` or `NM>0`).

## Option C: Air-gapped / no-network sandboxes (ChatGPT VM & Custom GPTs)

In offline containers without outbound internet (such as ChatGPT Code Interpreter), upload `alchemesh-sandbox-linux-x86_64.zip`.
[Make it in your clone](deploy-http-server.md#option-c-static-linux-binaries--offline-sandboxes-aws-lambda-chatgpt-vm).
It has a static `alchemesh`, the zero-dependency [`sandbox/alchemesh.py`](https://github.com/tupizz/alchemesh/blob/main/sandbox/alchemesh.py), and `SKILL.md`:

```python
import sys, zipfile
zipfile.ZipFile("/mnt/data/alchemesh-sandbox-linux-x86_64.zip").extractall("/tmp/alchemesh_kit")
sys.path.insert(0, "/tmp/alchemesh_kit")
import alchemesh

print(alchemesh.eval_pipe(
    "flange = box(4, 2, 0.4) | cut(cyl(0.5, 1))",
    out="/mnt/data/flange.glb",
    render="/mnt/data/flange.png",
))
```

`sandbox/alchemesh.py` automatically copies the binary out of `noexec` mounts (such as `/mnt/data`) to `/tmp/alchemesh` with `chmod 0755`.

## Option D: Constrain local LLMs with the GBNF grammar

For `llama.cpp`, `vLLM`, or `XGrammar`, export the embedded `Alchemesh-Pipe` grammar directly from the [command line](../tutorials/first-part.md#prerequisites):

```bash
alchemesh spec --gbnf > alchemesh_pipe.gbnf
```

Pass `alchemesh_pipe.gbnf` to your local sampler (for example `--grammar-file alchemesh_pipe.gbnf` in `llama-cli` / `llama-server`) so the model emits syntactically valid `Alchemesh-Pipe` statements on every generation.

## Related references

- [Reference: MCP, JS/TS, and HTTP APIs](../reference/apis.md)
- [Reference: Language, units, and formats](../reference/language-and-formats.md)
