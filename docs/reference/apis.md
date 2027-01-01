# MCP, JS/TS/Edge, and HTTP API reference

The interfaces of Alchemesh, as these files define them: `crates/alchemesh-mcp/src/main.rs`, `bin/alchemesh-mcp.mjs`, `lib/edge.mjs`, `lib/workerd.mjs`, `lib/index.mjs`, `lib/index.d.ts`, and `crates/alchemesh-server/src/main.rs`.

## MCP stdio JSON-RPC 2.0 API

- **Executables**: native `alchemesh-mcp` (`crates/alchemesh-mcp`) or the WebAssembly `alchemesh-mcp` (`node bin/alchemesh-mcp.mjs`).
- **Transport**: newline-delimited JSON-RPC 2.0 over stdin/stdout.
- **Frame limit** (native server): a single request line larger than 16 MiB is rejected with JSON-RPC error `-32600`; the rest of the line is drained and the session stays usable.
- **Protocol version**: `"2024-11-05"`.
- **Server identity**: `{ "name": "alchemesh-mcp", "version": "0.4.10" }`.
- **Supported methods**: `initialize`, `ping`, `tools/list`, `tools/call`, `resources/list`, `resources/read`, `prompts/list`, `prompts/get`.
- **Size budget**: CI keeps the JSON of the four tool definitions under 4,200 bytes (`scripts/check_budgets.py`).
- **File-access roots**: start either server with `--root DIR` (repeatable) or `ALCHEMESH_MCP_ROOT=DIR[:DIR]` to confine `eval.out`, `export.path`/`paths`, and `load()`/`import()` files to those folders. Symlinks (including dangling links) are resolved and `..` is collapsed before the check; a request with any path outside the roots is refused whole, before anything is written. With no root, `alchemesh-mcp` (native and npm) keeps to the folder it was started in. When that folder is a whole disk, or has your home folder in it, the server makes `alchemesh-workspace` in the home folder, or a new private folder in the temporary one if it cannot, keeps to it, and says so on stderr. The native `alchemesh-mcp`, `alchemesh-print --mcp` and `alchemesh-cad --mcp` exit 2 when a root is blank, a `--root` has no folder, or a root is not an existing folder. An `ALCHEMESH_MCP_ROOT` that is set and empty is a blank root, so `docker run -e ALCHEMESH_MCP_ROOT=$FOLDER` does not start an open server when `FOLDER` is missing. Recommended whenever an agent can be steered by untrusted content.
- **Relative paths** in native and npm `alchemesh-mcp` resolve from the launch folder if it is inside any configured root. When launched outside all configured roots, the server uses the first root for exports and imports. For example, `out: ["b.glb"]` writes `<first-root>/b.glb`.
- **Session journals** set via `--log` or `ALCHEMESH_MCP_LOG` keep relative paths anchored to the launch folder. If a write fails, the server warns once on stderr and keeps trying to log later calls.
- **Link to the online editor**: after each change of the scene, the last text block of the answer is `editor: <address>`, and `instructions` in the `initialize` answer tell the assistant to offer it. Read-only calls, exports and an empty scene have none. `--editor-link=local` answers with a short address on this computer, `--editor-link=full` with the whole link, and `--editor-link=off` or `--no-editor-link` with nothing. The default is `local`, and `full` over SSH and in a container. The port of `local` listens only on `127.0.0.1`, answers only `GET` on one random path with the right `Host`, and closes with the server. A `full` link of more than 16,000 letters is left out, with the reason. [What the person sees](../how-to/connect-ai-agents.md#open-each-change-in-the-online-editor).
- **Same roots for `alchemesh-print --mcp` and `alchemesh-cad --mcp`**: both accept the same `--root DIR` / `ALCHEMESH_MCP_ROOT` and apply it to every file a tool reads or writes: `input` files, `out` and `heatmap_out`, and `load()`/`import()` inside scripts. Any argument after `--mcp` other than `--root` is a usage error (exit 2), so a typo cannot start an unrestricted server. With no root these two have no limit.

### MCP tools

| Tool | Arguments | Defaults / behavior |
| --- | --- | --- |
| `eval` | `{ code: string, strict?: boolean, out?: string[], part?: string, scene?: boolean, size?: integer, view?: "quad" \| "front" \| "back" \| "right" \| "left" \| "top" \| "iso", mode?: "shaded" \| "section" \| "wire" \| "scale", inline?: boolean }` | `strict` defaults to `true`. Executes `Alchemesh-Pipe` transactionally with auto-rollback on error or strict invariant failure. Scalar variables persist across calls (and roll back with `tx`); `_`-prefixed mesh vars stay local. Embeds `SPEC_PIPE` in the tool description. `out` exports or renders the listed paths in the same call (`.png` also returns inline). `scene: true` includes all named parts; `size`, `view` and `mode` apply to fused previews, and `inline: false` leaves the picture out of the answer. |
| `inspect` | `{ topic?: "deform" \| "curves" \| "uv" \| "normals" \| "remesh" \| "scene" \| "stdlib" \| "person" \| "limits", part?: string, lint?: boolean }` | With no `topic`, `part`, or `lint`, returns compact scene state, invariants, and tags. `part` returns that part's compiled features. `lint: true` runs Layer A craftsmanship checks and the pairwise contact graph, and names every part that nothing holds. With `topic`, returns the domain specification for that topic. |
| `tx` | `{ action: "checkpoint" \| "rollback" \| "undo" \| "reset", tag?: string }` | Without `tag`, `checkpoint` saves as `"default"` and `rollback` restores the newest checkpoint. Omit `tag` for `undo` and `reset`. Version 0.4.10 ignores it. After 0.4.10 these actions reject a nonempty tag and list the saved checkpoints. Snapshots share mesh data and include scalar variables and `Scene.unit`. |
| `export` | `{ path?: string, paths?: string[], part?: string, scene?: boolean, size?: integer, view?: "quad" \| "front" \| "back" \| "right" \| "left" \| "top" \| "iso", mode?: "shaded" \| "section" \| "wire" \| "scale", inline?: boolean }` | Writes `.glb`, `.step`, `.3mf`, `.stl`, `.obj`, `.svg`, `.blend` (via local Blender bridge), or `.png` (`size` defaults to `512`). Provide `path` and/or a non-empty `paths` array; omitting both returns `ERR: missing 'path' or non-empty 'paths'`. Named `view` selects the PNG camera. When `scene: true`, exports or renders all named parts together. |

After an `eval`, a last line names the parts that nothing holds: `in the air: nothing holds mug + mug_handle. ...`.
A part is held when it reaches down to the ground, which is z = 0 or the lowest point of a higher scene, or when it touches a part that is held.
A gap counts as contact up to 8% of the smaller part beside it, and up to 1.6% above or below it.
The server says it once for each group, and again when the group moved and is still in the air, so what floats on purpose needs no mark in the script.
A scene that is too large to tell gets no line.

Both servers reject unknown arguments and incorrect types before executing the tool. For example, `"scene": "true"` returns `ERR: 'scene' must be a boolean, got "true"`. Omit optional settings or pass `null` to use their defaults. For exports, choose either a named `part` or `scene: true`. A failed argument check leaves the scene and output files unchanged.

## JavaScript / TypeScript / Edge WASM API (`alchemesh`)

Zero runtime dependencies and zero top-level `node:*` imports. [Install the package](../how-to/embed-wasm-js.md#install-the-package).

### Package entry points (`package.json` `exports`)

| Import / Condition | Target | Behavior |
| --- | --- | --- |
| `"alchemesh"` (`workerd`) | `lib/workerd.mjs` | Zero-boilerplate Cloudflare Workers entry; statically imports `../wasm/alchemesh.wasm`. |
| `"alchemesh"` (`edge-light`, `fastly`, `browser`) or `"alchemesh/edge"` | `lib/edge.mjs` | Pure Web-standard loader (zero `node:*` references); accepts `WebAssembly.Module`, `Response`, `Uint8Array`, or URL. |
| `"alchemesh"` (`node`, `default`) | `lib/index.mjs` | Universal entry with lazy local-file loader for Node.js (`>=18`), Bun, and Deno. |
| `"alchemesh/rig"` | `lib/rig.mjs` | `loadRig(source?)`: moves the joints of a scene while a person drags, with `wasm/alchemesh-rig.wasm`. [How to use it](../how-to/embed-wasm-js.md#drag-the-target-of-a-joint). |
| `"alchemesh/person"` | `lib/person.mjs` | `loadPeople()`: the bodies of `person(...)`, with `wasm/alchemesh-person.wasm` and `assets/person/person.bin`. [How to use it](../how-to/embed-wasm-js.md#put-people-in-a-scene). |
| `"alchemesh/letters"` | `lib/letters.mjs` | `loadLetters(name)`: the letters of `text3d(..., font="round")` and `font="plain"`, from `assets/letters/`. [How to use it](../how-to/embed-wasm-js.md#use-the-letters-that-come-with-alchemesh). |
| `"alchemesh/motion"` | `lib/motion.mjs` | `openMotion(motion, nodes)`: plays a scene with `animate(...)`, with no WebAssembly. [How to use it](../how-to/embed-wasm-js.md#play-a-scene-that-moves). |
| `"alchemesh/alchemesh.wasm"` / `"alchemesh/wasm"` | `wasm/alchemesh.wasm` | Prebuilt `wasm32-unknown-unknown` module (`lib/wasm.d.ts` typed as `WebAssembly.Module`). |

### Top-level functions

| Function | Signature | Return type |
| --- | --- | --- |
| `loadAlchemesh` | `loadAlchemesh(wasmSource?: WasmSource, opts?: LoadAlchemeshOptions)` | `Promise<AlchemeshEngine>` |
| `evalPipe` | `evalPipe(code: string, opts?: EvalOptions)` | `Promise<AlchemeshObservation>` |
| `exportMesh` | `exportMesh(code: string, format?: AlchemeshExportFormat, opts?: ExportOptions)` | `Promise<Uint8Array>` |
| `renderPng` | `renderPng(code: string, size?: number, opts?: ExportOptions)` | `Promise<Uint8Array>` |
| `drawSvg` | `drawSvg(code: string, opts?: ExportOptions)` | `Promise<string>` |
| `getSpec` | `getSpec(opts?: SpecOptions)` | `Promise<string>` |
| `getSpecTopic` | `getSpecTopic(topic: string, opts?: TopicOptions)` | `Promise<string>` |

### Exported TypeScript types (`lib/index.d.ts`)

- `WasmSource`: `WebAssembly.Module | WebAssembly.Instance | AlchemeshEngine | ArrayBuffer | ArrayBufferView | Response | URL | string` (or a `Promise` resolving to any of those).
- `LoadAlchemeshOptions`: `{ fresh?: boolean }` (`fresh: true` creates a new `WebAssembly.Instance` instead of reusing the cached engine).
- `SessionEvalOptions`: `{ dialect?: AlchemeshDialect; strict?: boolean; unit?: AlchemeshUnit | string }` (`strict` defaults to `true`, `dialect` defaults to `"pipe"`).
- `EvalOptions extends SessionEvalOptions`: adds `{ wasm?: WasmSource }`.
- `ExportOptions extends EvalOptions`: adds `{ part?: string; scene?: boolean; size?: number; view?: AlchemeshRenderView; mode?: "shaded" | "section" | "wire" | "scale" }`.
- `EngineSpecOptions`: `{ dialect?: AlchemeshDialect; gbnf?: boolean }`; `SpecOptions extends EngineSpecOptions` adds `{ wasm?: WasmSource }`.
- `TopicOptions`: `{ wasm?: WasmSource }`.
- `AlchemeshObservation`: `{ ok: boolean; elapsed_ms: number; parts: Record<string, AlchemeshInvariants>; diff: string; warnings: string[]; text: string }`.
- `AlchemeshInvariants`: `{ verts, edges, faces, tris, watertight, non_manifold_edges, boundary_edges, euler, genus, consistent_winding, degenerate_faces, nan_verts, components, signed_volume, volume, surface_area, bbox_min, bbox_max, size, tags }`.

### `AlchemeshEngine`, `AlchemeshSession`, and isolate trap recovery

- `engine.spec(opts?: EngineSpecOptions): string`: returns the compiled language specification or GBNF grammar.
- `engine.specTopic(topic: string): string`: returns the domain specification for `"deform"`, `"curves"`, `"uv"` / `"normals"`, `"remesh"`, `"scene"`, `"stdlib"`, `"person"`, or `"limits"`.
- `engine.formats(): AlchemeshFormat[]`: returns the extensions and MIME type of each file format, and whether the engine reads and writes it.
- `engine.createSession(): AlchemeshSession`: allocates a stateful WASM scene session.
- `session.setUnit(unit: AlchemeshUnit | string): string`: sets the session model unit (`m|cm|mm|um|in|ft`).
- `session.eval(code: string, opts?: SessionEvalOptions): AlchemeshObservation`: evaluates code against the persistent scene.
- `session.run(code: string, opts?: { strict?: boolean }): AlchemeshRun`: makes the scene the one that a whole Pipe script describes, as a new session would, and calculates only the statements that changed since the last run. The answer is the observation with `unit` and `nodes`: every part and `inst()` copy, with its matrix and the name of its mesh. A script with a `joint(...)` also gets `rig`, for `loadRig`. One with a `light(...)` or a `sun(...)` gets `lights`. After an error the scene stays as it was. The next `run` ignores what `eval` and `tx` did.
- `session.at(code: string, second: number): AlchemeshInstant`: returns where a changed script has everything at one second, without its whole motion, so a page can show a key while a person drags it. The scene stays the one of the last `run`. `nodes` names what is not where that `run` has it, `matrices` has 16 numbers for each of them, which go in front of the matrix of the node, and `cameras` has every `camera(...)` of that second. People with `moves` keep the motion that they have, so they are not in it. It throws when that second needs what the last `run` does not have, such as another shape, part, colour, light or person, or a thing in a hand that goes elsewhere. Call `run` for that one.
- `session.mesh(name: string): AlchemeshMesh`: returns the triangles of a mesh that `nodes` names, as typed arrays, with Z up and in the unit of the script. Two meshes with the same content have the same name, so an application asks only for the ones that it does not have. Images are only in the exported files.
- `session.edit(code: string, part: string, change: AlchemeshChange): AlchemeshEdit`: returns `script`, with one part moved, turned, scaled, painted or with another number and every other character as it was, and `also`, the names of the other nodes that change with it. The change goes into the step that already does the same, so ten moves are one `| move(...)`. It writes the numbers that it gets, so round them first when they come from a pointer. The new script runs before the answer, so a change that would stop it is refused with the reason. `part` can also be the name of a set of copies, which is the `copy_of` of a node. The set changes as a whole. For `{ target: [x, y, z] }` and `{ lock: boolean }` it is the name of a joint, and they change its `aim(...)` or its `reach(...)`. For `{ point: "left_hand", at: [x, y, z] }` it is the name of a person, and `at` is a point of the scene. The script gets it from the person and in centimetres, and `far` is `true` when the hand stops before it, out of reach or at the skin of the body: then the script has the place where it stops.
- `session.numbers(code: string, part: string): AlchemeshNumber[]`: lists the numbers that shape a part, with their operation, argument, limits and place in the text. `whole` says that the operation refuses a fraction.
- `session.points(code: string, part: string): AlchemeshStanding`: returns `points`, where a person has `left_hand`, `right_hand`, `left_foot`, `right_foot`, `hips` and `head`, in the scene. `body` is the name that `make()` of `alchemesh/person` takes for their body, and `matrix` takes that body, in metres, to the scene (column-major). It is an error for a part that is not a person, and for a person with `moves`.
- `session.inspect(): AlchemeshObservation`: returns the current scene observation without mutating state.
- `session.adrift(opts?: { before?: AlchemeshSession; all?: boolean }): string | null`: a line for a model that names the parts that nothing holds, by [the same rule](#mcp-tools) as in the MCP servers. It is `null` when there is no news: the session remembers what it said. The reader also knows what is in the air in the session `before`. With `all: true` it says everything again.
- `session.tx(action: "checkpoint" | "rollback" | "undo" | "reset", tag?: string): string`: manages scene snapshots that share unchanged meshes. A reset empties the scene and forgets the attached files.
- `session.exportBytes(format, opts?: { part?: string; size?: number }): Uint8Array`: exports a single part or visual render, in any format that `engine.formats()` writes.
- `session.exportSceneBytes(format?, opts?: { without?: string[] }): Uint8Array`: exports all named parts in the same formats (default: a multi-node `.glb` scene graph). `without` leaves out parts and copies by the names in `nodes`. What was made from them stays: a hole that one cut, or its copies. A name that the scene does not have is an error.
- `session.laidFlat(opts?: { without?: string[] }): AlchemeshSession`: the scene for a 3D printer, in a session of its own. Every part lies on its best side, beside the others, on z = 0. With `const bed = session.laidFlat()`, `bed.exportSceneBytes("3mf")` is a file to print, and `bed.free()` ends it. The scene that it comes from stays as it is. [What it does with each kind of part](../how-to/units-and-mesh-processing.md#lay-the-parts-flat-for-a-3d-printer).
- `session.largerThanBed(opts?: { without?: string[] }): string | null`: a sentence with the names of the parts that have a side longer than a common bed, as they stand, such as `beam is larger than a common bed (220 x 220 mm)`. It is `null` when there is none. Ask the session of `laidFlat()` for the parts as they lie.
- After 0.4.10, `session.facetedInStep(opts?: { part?: string; scene?: boolean; without?: string[] }): string | null`: a sentence with the names of the parts whose round faces are flat facets in a STEP file, such as `The STEP file has flat facets in place of round faces of body`. It is `null` when there is none. It is about the file of `exportBytes("step", { part })`, and with `scene: true` about the one of `exportSceneBytes("step", { without })`.
- `session.invariants(part?: string): AlchemeshInvariants`: returns structured invariants for the specified or last-modified part.
- `session.free(): void`: releases the WASM-allocated session handle.
- **Trap recovery:** If any WASM call throws `WebAssembly.RuntimeError` (e.g. out-of-memory), `AlchemeshEngine` automatically evicts itself from internal caches so subsequent calls instantiate a clean `WebAssembly.Instance`.

## `alchemesh-server` HTTP/1.1 API (opt-in crate)

Binary built with `cargo build --profile static-release -p alchemesh-server` (excluded from `default-members`).

### Configuration

| CLI flag | Environment variable | Default | Constraints |
| --- | --- | --- | --- |
| `--bind`, `-b` | `ALCHEMESH_BIND` | `127.0.0.1:8080` (`Dockerfile` sets `0.0.0.0:8080`) | TCP `host:port` bind address. |
| `--workers`, `-w` | `ALCHEMESH_WORKERS` | `available_parallelism().clamp(1, 8)` | Clamped to `1..=64`, with a warning. The server stops with exit code `2` when the value is not a whole number. |

### Routes

| Method and path | Request | Response |
| --- | --- | --- |
| `GET /health` | None | `200 OK` JSON: `{"status":"ok","version":"0.4.10","workers":N}` |
| `GET /spec` | Optional query `gbnf=1`, `dialect=compact`, or `topic=<name>` | `200 OK` `text/plain; charset=utf-8` |
| `POST /v1/eval` | JSON `{ code, strict?, dialect?, format?, part?, scene?, size?, view?, mode?, unit?, assets? }` | `part`, `scene`, `size`, `view` and `mode` mean the same as in the MCP tool `export`. `format="json"` (default) returns the same JSON as `alchemesh eval --json` (`ok`, `boolean_approximate`, `elapsed_ms`, `text`, `parts`, `diff`, `warnings`, and `sections` and `chord_features` when the script has them); `format="text"` returns `text/plain`; any other output format of `alchemesh convert`, except `blend` and `fbx`, returns the file with its MIME type + `X-Alchemesh-*` headers. |
| `POST /v1/process` | JSON `{ asset_base64, input_format?, output_format?, size?, yup?, scale?, center_z0?, decimate?, target_faces?, unit? }` | `scale` accepts a uniform number or `[sx, sy, sz]`; `target_faces` works with or without `decimate`. An input that declares its unit keeps its real size in `unit` (default `m`); the others are read as model units. Returns binary mesh/render (`output_format` defaults to `"glb"`) + `X-Alchemesh-*` headers. |

Both `POST` endpoints refuse an option with another name or type with `400 Bad Request`, and the answer names the option. A `null` option counts as absent.

### Binary response headers

- `X-Alchemesh-Exec-Ms`: execution duration in milliseconds.
- `X-Alchemesh-Watertight`: `true` or `false`.
- `X-Alchemesh-NonManifold`: integer count of non-manifold edges.
- `X-Alchemesh-Verts`: integer vertex count.
- `X-Alchemesh-Faces`: integer face count.
- `X-Alchemesh-Omitted-Parts`: `/v1/eval` only. How many parts of the script are not in the file, because the request had neither `part` nor `scene`.

### Hardcoded limits and error status codes

| Limit / guard | Value in `crates/alchemesh-server/src/main.rs` | HTTP status on violation |
| --- | --- | --- |
| Host filesystem access | `scene.allow_fs_import = false` (assets via base64 only) | `422 Unprocessable Entity` |
| Max statements per request | `scene.max_statements = 1_024` | `422 Unprocessable Entity` |
| Max request body size | `MAX_BODY_BYTES = 16 MiB` (`16 * 1024 * 1024`) | `413 Payload Too Large` |
| Max header line / header count | `16 KiB` per line, `128` lines, `64` unique headers | `431 Request Header Fields Too Large` |
| Chunked request bodies | Rejected (`Content-Length` required) | `501 Not Implemented` |
| Worker queue capacity | `workers * 8` bounded `sync_channel` | `503 Service Unavailable` |
| Socket read/write timeouts | `15` seconds each | Connection closed |
| Worker panic recovery | `std::panic::catch_unwind` | `500 Internal Server Error` |
