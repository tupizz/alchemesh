# sculta-verify

Checks that a saved GLB contains one requested node move and left every other object alone.

Exporting a scene again can keep every vertex in place and still change what the next editor gets: where a part turns, which parts share a mesh, how its axes point.
This opt-in crate opens the saved file and compares it with the original.
It never writes to either file.

```bash
cargo build --release -p sculta-verify

target/release/sculta-verify \
  --original cabinet.glb --candidate edited.glb --control untouched.glb \
  --node Left/HandleLeft --move 0,0,120 --unit mm
```

`--move` is a world-space translation, Z up unless you pass `--up y`.
`--control` is optional: the original exported again without the edit.
It names the step behind each loss and never excuses one.
`--json` lists every check with the expected and found values, the deviation, its unit and the tolerance, plus the SHA-256 of the bytes that were compared.

| Exit code | Meaning |
| --- | --- |
| `0` | Verified. Every check passed. |
| `1` | A file could not be read. |
| `2` | Invalid arguments. |
| `3` | Rejected. At least one property is wrong. |
| `4` | Inconclusive. Nothing is known to be wrong, and something could not be checked. |

Only `0` is an approval, so a script can write `sculta-verify ... && mv edited.glb cabinet.glb`.

## What it compares

The target must sit exactly where the move puts it, and what hangs from it must follow.
Everything else must stay.

| Property | Accepted difference |
| --- | --- |
| World position of the pivot, corners of every triangle | `--tolerance`, 0.01 mm by default |
| Direction of the local axes | 0.001 degree |
| Normals and tangents | 0.1 degree |
| Scale (as a ratio), UVs, vertex colours, custom attributes, material factors | 0.00001 |
| Names, parents, node `extras` (added keys are fine), cameras, texture bytes, which objects share a mesh or a material | none |

A distance above the tolerance that `f32` cannot resolve that far from the origin is inconclusive.

## Limits

- One translation of one node per run, in a static GLB. A scaled node is fine.
- Objects are matched by name. Unnamed objects and repeated paths are inconclusive.
- Also inconclusive: animation, skins, morph targets, sparse accessors, compressed or external buffers, GPU instances, several scenes, primitives other than triangle lists, and node or mesh extensions such as punctual lights.
- An attribute that only the candidate has is inconclusive. That includes the tangents Sculta adds on export.
- The same surface split into other triangles is inconclusive.
- Contact and intersection between objects are not checked. Use `sculta lint` for those.

The GLB reader here is separate from the importer in `sculta-core`, which bakes node transforms into the vertices and would hide a lost pivot.
