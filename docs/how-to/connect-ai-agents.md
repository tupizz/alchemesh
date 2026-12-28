# How to connect AI agents (MCP, CLI, GBNF, and Sandboxes)

Use this guide to connect an AI coding agent, cloud VM, or local LLM to Alchemesh over MCP, shell CLI, grammar-constrained decoding, or an air-gapped sandbox zip.

## Option A: Connect via MCP (recommended for interactive agents)

Alchemesh exposes a stdio JSON-RPC 2.0 MCP server (`protocolVersion: "2024-11-05"`) with four tools (`eval`, `inspect`, `tx`, `export`). CI keeps their descriptions under 4,200 bytes.

Both setups below run from a clone of this repository.
Do not install `alchemesh` from npm: the project has not published a package there, so one with that name comes from someone else.

### WebAssembly setup, without a Rust compiler (`bin/alchemesh-mcp.mjs`)

You need Node.js 18 or newer. The clone contains the compiled WebAssembly module, and there are no dependencies to install.
Add the following entry to your MCP client configuration (`.mcp.json` for Claude Code, `.cursor/mcp.json` for Cursor, Antigravity `mcp_config.json`, or Codex MCP config):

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

If you built the native workspace (`cargo build --release`), point the client at `target/release/alchemesh-mcp` for lower startup latency (both servers support `.blend` export whenever Blender is installed locally):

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
- **Your files stay on your computer.** When the scene uses one, a second line names it, as in `drop in the editor: logo.svg`. The link has the name of that file, and neither its content nor its folder.
- **Some scenes cannot travel**, such as one with an `include()`. The page then says why.

`--editor-link=full` puts the whole scene in the link of each answer, for a browser on another computer.
The servers choose it themselves over SSH and in a container.
`--no-editor-link` leaves the line and the instructions out, and no port is opened.

## Token-efficient agent sessions (batching, checkpoints, and progressive topic specs)

1. **Batch complete parts or assemblies into 1–2 `eval` calls** with `{"code": "...", "strict": true}`. Scalar variables persist across MCP `eval` calls (and roll back with `tx`), `def name(p1, p2=default) = expr` and `[expr for i in range(n)]` avoid repetitive code, `_`-prefixed mesh variables (`_tmp = ...`) stay local without polluting `scene.parts`, and `del("name")` removes obsolete parts. If any statement fails or violates watertightness (`WT!=ok`, `NM>0`, `NaN`, or degenerate volume), Alchemesh automatically rolls back both geometry and scalars.
2. **Use checkpoints selectively.** Because `eval` already auto-rolls back on error, only call `tx` with `{"action": "checkpoint", "tag": "base"}` before genuinely exploratory edits you may want to discard even if they succeed. Revert with `{"action": "rollback", "tag": "base"}` or step back one evaluation with `{"action": "undo"}`.
3. **Load specialized operators on demand** without bloating the base system prompt by calling `inspect` with a `topic` argument:
   - `{"topic": "deform"}`: `solidify`, `deform("bend"|"twist"|"taper"|"curve"|"lattice")`.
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
There is no release to download it from yet, so [make it in your clone](deploy-http-server.md#option-c-static-linux-binaries--offline-sandboxes-aws-lambda-chatgpt-vm).
It has a static `alchemesh`, the zero-dependency [`sandbox/alchemesh.py`](../../sandbox/alchemesh.py), and `SKILL.md`:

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
