# How to embed alchemesh in JavaScript, Edge, and Browsers

Use this guide to evaluate `Alchemesh-Pipe` scripts, manage stateful modeling sessions, and export meshes or renders inside Node.js (`>=18.0.0`), Bun, Deno, Cloudflare Workers, Vercel/Netlify Edge, Fastly Compute, or browsers using the zero-dependency `alchemesh` JavaScript package.

## Install the package

```bash
npm install alchemesh
```

The package contains the compiled WebAssembly module, so this needs no Rust compiler.

`alchemesh` has zero runtime dependencies and zero top-level `node:*` imports. Its `package.json` `exports` map automatically selects the right entry point per runtime:

| Runtime | Auto-selected entry | Notes |
| --- | --- | --- |
| **Cloudflare Workers (`workerd`)** | `lib/workerd.mjs` | Statically imports `../wasm/alchemesh.wasm` for Wrangler's `CompiledWasm` rule. |
| **Vercel Edge / Netlify Edge / Fastly / Browsers** | `lib/edge.mjs` | Pure Web-standard loader with zero `node:*` references; accepts `WebAssembly.Module`, `Response`, `Uint8Array`, or URL. |
| **Node.js / Bun / Deno** | `lib/index.mjs` | Lazy local-file loader for bundled `wasm/alchemesh.wasm`; zero top-level `node:*` imports. |

## Node.js / TypeScript one-shot usage

Use the top-level helpers when each request builds an independent part:

```js
import { writeFile } from "node:fs/promises";
import { evalPipe, exportMesh, renderPng, drawSvg } from "alchemesh";

const code = `
units("mm")
flange = box(80, 40, 8)
  | cut(cyl(10, 20))
  | bevel(vertical, 2.5)
  | mat("steel", color=(0.55, 0.68, 0.85), metallic=0.9, roughness=0.25)
`;

const obs = await evalPipe(code, { strict: true });
console.log(obs.text);

const glb = await exportMesh(code, "glb", { strict: true });
const threemf = await exportMesh(code, "3mf", { strict: true });
const png = await renderPng(code, 512, { strict: true });
const svg = await drawSvg(code, { strict: true });

await Promise.all([
  writeFile("flange.glb", glb),
  writeFile("flange.3mf", threemf),
  writeFile("flange.png", png),
  writeFile("flange.svg", svg),
]);
```

`exportMesh` writes every format that `engine.formats()` marks with `write`, such as `"glb"`, `"step"`, `"3mf"`, `"usdz"` and `"pdf"`.

## Cloudflare Workers

No `nodejs_compat` flag or manual `.wasm` wiring is required. Wrangler resolves `alchemesh` through the `workerd` condition to `lib/workerd.mjs`:

```js
import { exportMesh } from "alchemesh";

export default {
  async fetch(req) {
    const glb = await exportMesh(await req.text(), "glb", { strict: true });
    return new Response(glb, { headers: { "content-type": "model/gltf-binary" } });
  },
};
```

If an isolate ever encounters a `WebAssembly.RuntimeError` (such as out-of-memory), `alchemesh` automatically evicts the poisoned WASM instance from its cache so the next request recovers cleanly on a fresh `WebAssembly.Instance`.

## Edge bundlers

Use this import with a bundler that turns a `.wasm` file into a `WebAssembly.Module`.

```js
// Edge bundler (Vercel Edge / Netlify Edge / Fastly)
import alchemeshWasm from "alchemesh/alchemesh.wasm";
import { exportMesh } from "alchemesh";

const glb = await exportMesh("a = box(1, 1, 1)", "glb", { wasm: alchemeshWasm, strict: true });
```

## A browser page without a bundler

In an empty folder, [install the package](#install-the-package) and save this as `index.html` beside `node_modules`.
The browser needs a path to the JavaScript file.
The loader finds `../wasm/alchemesh.wasm` relative to that file.

```html
<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>Alchemesh part</title>
<p id="status">Building the part...</p>
<script type="module">
  import { loadAlchemesh } from "./node_modules/alchemesh/lib/edge.mjs";

  const status = document.querySelector("#status");
  try {
    const engine = await loadAlchemesh();
    const session = engine.createSession();
    try {
      session.eval("part = box(2, 2, 1) | bevel(vertical, 0.2)", { strict: true });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([session.exportBytes("glb")], { type: "model/gltf-binary" }));
      link.download = "part.glb";
      link.textContent = "Download part.glb";
      status.replaceChildren(link);
    } finally {
      session.free();
    }
  } catch (error) {
    status.textContent = error.message;
  }
</script>
</html>
```

Start a local server in that folder with Python 3.

```bash
python3 -m http.server 8000 --bind 127.0.0.1
```

Open `http://127.0.0.1:8000/` and click **Download part.glb**.
Stop the server with Ctrl+C.
For a public page, serve just the module and the WASM file with the same relative paths, or pass the WASM URL to `loadAlchemesh()`.

## Run multi-step edits with a stateful `AlchemeshSession`

When your application applies iterative edits, maintains named checkpoints, or exports multi-part glTF scene graphs, load the WASM engine once with `loadAlchemesh()` and create an `AlchemeshSession`:

```js
import { writeFile } from "node:fs/promises";
import { loadAlchemesh } from "alchemesh";

const engine = await loadAlchemesh();
const session = engine.createSession();

try {
  session.eval('base = box(4, 4, 0.4) | mat("base", color=(0.25, 0.28, 0.34))', { strict: true });
  session.tx("checkpoint", "after_base");

  session.eval('post = cyl(0.4, 2.0, z0=0.4) | mat("steel", color=(0.7, 0.72, 0.76), metallic=0.8)', {
    strict: true,
  });

  // Inspect structured invariants for a specific part
  const inv = session.invariants("post");
  console.log({ watertight: inv.watertight, nonManifold: inv.non_manifold_edges, volume: inv.volume });

  // Export all named parts as separate glTF 2.0 nodes
  const sceneGlb = session.exportSceneBytes();
  await writeFile("assembly.glb", sceneGlb);

  // Roll back to the saved checkpoint if needed
  session.tx("rollback", "after_base");
} finally {
  // Always release the WASM-side session handle
  session.free();
}
```

Always call `session.free()` inside a `finally` block to release memory allocated inside the WebAssembly instance. Pass `{ fresh: true }` to `loadAlchemesh(source, { fresh: true })` if you need an isolated `WebAssembly.Instance` rather than the cached instance.

## Draw a script again after each change

In an editor the script changes a little and runs again. `session.run()` gives the scene of the whole script, but calculates only what changed. `session.mesh()` gives the triangles, without a file in between:

```js
import { loadAlchemesh } from "alchemesh";

const engine = await loadAlchemesh();
const session = engine.createSession();
const meshes = new Map();

function draw(script) {
  const { nodes } = session.run(script, { strict: false });
  for (const { name, mesh, matrix } of nodes) {
    // A mesh with a name that is already here did not change.
    if (!meshes.has(mesh)) meshes.set(mesh, session.mesh(mesh));
    const { positions, normals, indices, groups, materials } = meshes.get(mesh);
    console.log(name, matrix, positions.length, normals.length, indices.length, groups, materials);
  }
}

draw("plate = box(4, 4, 1)\npeg = cyl(0.5, 2) | move(0, 0, 1)");
draw("plate = box(4, 4, 1)\npeg = cyl(0.5, 2) | move(1, 0, 1)");
session.free();
```

Z is up and lengths are in the unit of the script. The colours of the materials are linear.

## Change a part in the script

When a person drags a part, `session.edit()` writes the gesture into its statement and leaves the rest of the text as it is, comments included.

```js
import { loadAlchemesh } from "alchemesh";

const session = (await loadAlchemesh()).createSession();
let script = "peg = cyl(0.5, 2)  # oak";
session.run(script);

script = session.edit(script, "peg", { move: [1, 0, 0] }).script;
script = session.edit(script, "peg", { move: [0.5, 0, 0] }).script;
console.log(script); // peg = cyl(0.5, 2) | move(1.5, 0, 0)  # oak

const [radius] = session.numbers(script, "peg");
script = session.edit(script, "peg", { number: 0, value: radius.value * 2 }).script;
console.log(script); // peg = cyl(1, 2) | move(1.5, 0, 0)  # oak
session.free();
```

A change of a part is one of `move`, `rotate`, `scale`, `color` and `number`. A turn or a size goes around the middle of the solid, unless it has a point in `around`.

The answer is `{ script, also }`. `also` has the names of the other nodes that change too, such as a mirrored copy of the part or a shelf that stands on it. Show them to the person before or after the gesture. For a copy that `inst(...)` made, give `edit()` the `copy_of` of its node: all the copies of the set change together. To change one of them, write [`| change(17, ...)`](../reference/language-and-formats.md#one-copy-of-a-set) in the script. When the copied part is itself in the scene, `copy_of` is the name of that part: `edit()` then changes the part, and the copies follow in their own axes. When the new script would stop, `edit()` throws with the reason and nothing changes.

## Play a scene that moves

A script with [`animate(...)`](animate-a-scene.md) moves its parts with time.
The matrices of `nodes` have the first moment, and the answer of `run()` has a `motion`.
`openMotion()` gives the matrices at any second, on every frame, without another run:

```js
import { loadAlchemesh } from "alchemesh";
import { openMotion } from "alchemesh/motion";

const session = (await loadAlchemesh()).createSession();
const { nodes, motion: data } = session.run(`turn = animate(0, 360, seconds=2)
base = cyl(1, 0.3)
blade = box(3, 0.4, 0.1) | rot(0, 0, turn) | move(0, 0, 1)`);

const motion = openMotion(data, nodes);
console.log(motion.nodes, motion.seconds); // [ 'blade' ] 2

// In every frame, with the seconds since the start
motion.at(2.5 % motion.seconds);
console.log(motion.matrices.length); // 16
session.free();
```

Give each node in `motion.nodes` its 16 numbers of `motion.matrices`, which are in the same space as `nodes[].matrix`.
A run gives a new `motion`, so open that one after each run. A scene that stands still has none.

A run calculates the whole motion. While a person drags a key, `session.at()` gives only the second that they look at:

```js
import { loadAlchemesh } from "alchemesh";

const session = (await loadAlchemesh()).createSession();
const script = (second) => `turn = animate(keys=[(0, 0), (${second}, 90), (4, 0)])
blade = box(3, 0.4, 0.1) | rot(0, 0, turn)`;
session.run(script(1));

const { nodes, matrices } = session.at(script(2), 1);
console.log(nodes, matrices.length); // [ 'blade' ] 16
session.free();
```

Put the 16 numbers of a node in front of its matrix in the last run. That scene stays until the next `run()`, which gives the motion of the new script.

## Put people in a scene

The engine knows the word `person(...)` and not the body, so a page without people downloads nothing more.
`loadPeople()` gets a module and a body file.
Run the script inside `people.during()` to give the engine access to both.

```js
import { loadAlchemesh } from "alchemesh";
import { loadPeople } from "alchemesh/person";

const session = (await loadAlchemesh()).createSession();
const people = await loadPeople();
const script = `bench = box(1.6, 0.4, 0.42, z0=0)
ana = person(pose="sit", smile=0.6, at=(0, 0, 0))`;

const { nodes } = people.during(session, () => session.run(script));
console.log(nodes.map(({ name }) => name)); // [ 'ana', 'bench' ]
session.free();
```

Without it, `run()` fails with an error that `personIn(error)` knows, so a page can wait for the first person before it loads this.
`during()` works with `eval()` and `edit()` too.

Someone with [`moves`](animate-a-scene.md#make-a-person-walk-sit-down-and-wave) and a [file that moves](animate-a-scene.md#bring-in-a-file-that-already-moves) are in `motion.people`, and `openPerson()` bends their skin:

```js
import { loadAlchemesh } from "alchemesh";
import { openPerson } from "alchemesh/motion";
import { loadPeople } from "alchemesh/person";

const session = (await loadAlchemesh()).createSession();
const people = await loadPeople();
const script = `units("m")
ana = person(moves=[("walk", (2, 0, 0)), ("wave", 2)])`;

const { motion } = people.during(session, () => session.run(script));
const [data] = motion.people;
const ana = openPerson(data, session.mesh(data.mesh));

// In every frame, with the seconds since the start
ana.at(1.5 % motion.seconds);
console.log(ana.positions.length === ana.normals.length); // true
session.free();
```

Draw `ana.positions` and `ana.normals` in place of the ones of the mesh, with the same `indices`, and send them to the graphics card again after each `at()`.
The matrix of the node says where the person is, as for every other part.

### Drag a hand of a person

`points()` says where the hands, the feet, the hips and the head of a person are in the scene, and `{ point, at }` puts one of them somewhere else:

```js
import { loadAlchemesh } from "alchemesh";
import { loadPeople } from "alchemesh/person";

const [engine, people] = await Promise.all([loadAlchemesh(), loadPeople()]);
const session = engine.createSession();
const script = 'units("m")\nana = person(at=(1, 0, 0))';

people.during(session, () => {
  session.run(script);
  const { points } = session.points(script, "ana");
  const [x, y, z] = points.left_hand;
  const edited = session.edit(script, "ana", { point: "left_hand", at: [x, y - 0.3, z + 0.4] });
  console.log(edited.script); // ana = person(at=(1, 0, 0), left_hand=(...))
  console.log(edited.far); // undefined
});
session.free();
```

`at` is a point of the scene, wherever the person stands. The script gets it in metres from the person, rounded to a centimetre.
When it is out of reach or in their body, `far` is `true` and the script has the place where the hand stops.

## Use the letters that come with Alchemesh

The engine does not have the fonts of `font="round"` and `font="plain"`. `loadLetters()` gets one, and the session keeps it:

```js
import { loadAlchemesh } from "alchemesh";
import { loadLetters } from "alchemesh/letters";

const session = (await loadAlchemesh()).createSession();
session.insertAsset("letters:round", await loadLetters("letters:round"));

const { nodes } = session.run('sign = text3d("Ana", 20, 3, font="round")');
console.log(nodes.map(({ name }) => name)); // [ 'sign' ]
session.free();
```

Without it, `run()` fails with an error, and `lettersIn(error)` of the same module gives the name to load.
So a page can wait for the first script that uses a font before it gets the file.

## Drag the target of a joint

A script can keep a lamp looking at a book: `joint(...)` holds the parts that turn together, and `aim(...)` gives them a target.
The matrices of `nodes` already look at it, and the answer of `run()` has a `rig`.
`loadRig()` moves that rig in the page, on every frame, without another run and without a new mesh:

```js
import { loadAlchemesh } from "alchemesh";
import { loadRig } from "alchemesh/rig";

const session = (await loadAlchemesh()).createSession();
let script = `tall = 3
stem = cyl(0.05, tall, z0=0)
shade = cone(0.6, 0.15, 0.5, at=(0, 0, tall))
bulb = sphere(0.12, at=(0, 0, tall - 0.2))
joint("head", ["shade", "bulb"], at=(0, 0, tall), limit=60)
aim("head", (3, 0, 0), along=(0, 0, -1))`;

const { rig: data } = session.run(script);
const rig = (await loadRig()).open(data);

// While the pointer moves
const { ok, diagnostics } = rig.pose({ head: [0, 2.5, 0] });
console.log(ok, diagnostics); // true []
console.log(rig.nodes, rig.matrices.length); // [ 'bulb', 'shade' ] 32

// When the person lets go
script = session.edit(script, "head", { target: [0, 2.5, 0] }).script;
const { nodes } = session.run(script);
console.log(nodes.length); // 3
rig.free();
session.free();
```

Give each node in `rig.nodes` its 16 numbers of `rig.matrices`, which are in the same space as `nodes[].matrix`.
A run gives a new `rig`, so open that one after each run.
When a joint cannot reach a target, `pose()` moves nothing and says why, with the angle that the target needs and the limit of the joint.
`edit()` refuses the same targets.
`{ lock: true }` keeps the target from being dragged, and the joint still follows the model.

### Bring a hand to a target

`reach(...)` bends two joints so that a point arrives at a target. The two bones keep their length:

```js
import { loadAlchemesh } from "alchemesh";
import { loadRig } from "alchemesh/rig";

const session = (await loadAlchemesh()).createSession();
let script = `tall = 10
upper = box(0.4, 0.4, 3, at=(0, 0, tall - 1.5))
fore = box(0.3, 0.3, 4, at=(0, 0, tall - 5))
joint("shoulder", "upper", at=(0, 0, tall))
joint("elbow", "fore", at=(0, 0, tall - 3))
reach("elbow", (3, 0, 6), from="shoulder", tip=(0, 0, tall - 7), bend=(-1, 0, 0))`;

const rig = (await loadRig()).open(session.run(script).rig);
console.log(rig.pose({ elbow: [5, 0, 10] }).ok); // true
console.log(rig.pose({ elbow: [10, 0, 10] }).diagnostics); // [ { code: 'out_of_reach', joint: 'elbow', missing: 3 } ]

script = session.edit(script, "elbow", { target: [5, 0, 10] }).script;
rig.free();
session.free();
```

The first name is the joint of the elbow, and `from` is the one of the shoulder. Write the parts in one position, the rest: `tip` is where the hand is then.
`bend` is the side where the elbow goes when the arm is at rest, and it turns with the arm. Leave it out when the arm is already bent at rest.
Change `tall`, and the hand stays on its target.

To move the ball with the hand, replace the `reach(...)` line in the script above with these three lines.

```text
goal = (3, 0, 6)
ball = sphere(0.3, at=goal)
reach("elbow", goal, from="shoulder", tip=(0, 0, tall - 7), bend=(-1, 0, 0))
```

`edit()` then changes the three numbers of `goal`, and `also` names `ball` too. Everything that uses `goal` changes with it, also a size.
When the target is anything else, such as `(goal[0], 0, 6)`, the new numbers go into the `reach(...)`.

Give the hand a joint of its own and name it in `tip`, and `turn` says how the hand points: `tip="wrist", turn=(0, 0, 0)` keeps it as it was drawn, also while a person drags. [How to keep a foot flat](animate-a-scene.md#keep-a-foot-flat) has the rest.

A joint follows one target, from an `aim` or from a `reach`. Another joint can `aim` at the same point, as a head that looks at what the hand takes.
A script with a target that is too far or too close still works: it gets the nearest pose, with the missing distance in `rig.diagnostics` and in `warnings`.
`pose()` and `edit()` refuse such a target and leave everything as it was.
The two joints cannot have a `limit` yet.

## Put a preview over another image

A preview has a background and the names of its views. `exportViewPngBytes()` can leave both out:

```js
import { writeFile } from "node:fs/promises";
import { loadAlchemesh } from "alchemesh";

const session = (await loadAlchemesh()).createSession();
session.eval("plate = box(4, 2, 0.4) | cut(cyl(0.5, 1))");
await writeFile("plate.png", session.exportViewPngBytes({ view: "top", transparent: true, labels: false }));
session.free();
```

`transparent: true` writes a PNG with an alpha channel. `labels: false` leaves out the names and the lines between the views, and puts the model in the middle. Each one works without the other, on one part or on all of them with `scene: true`.

## Query the compiled spec and GBNF grammar at runtime

```js
import { getSpec, getSpecTopic } from "alchemesh";

const pipeSpec = await getSpec({ dialect: "pipe" });
const gbnfGrammar = await getSpec({ gbnf: true });
const deformDocs = await getSpecTopic("deform");
```

## Related references

- [Reference: MCP, JS/TS, and HTTP APIs](../reference/apis.md)
- [Reference: CLI](../reference/cli.md)
