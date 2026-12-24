# alchemesh-verify

Checks that a saved GLB contains one requested node move and left every other object alone.

Exporting a scene again can keep every vertex in place and still change what the next editor gets: where a part turns, which parts share a mesh, how its axes point.
This opt-in crate opens the saved file and compares it with the original.
It never writes to either file.

```bash
cargo build --release -p alchemesh-verify

target/release/alchemesh-verify \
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

An approval also names the object that moved, where it was and where it is, what went with it and how many objects stayed.

Only `0` is an approval, so a script can write `alchemesh-verify ... && mv edited.glb cabinet.glb`.

## What it compares

The target must sit exactly where the move puts it, and what hangs from it must follow.
Everything else must stay.

| Property | Accepted difference |
| --- | --- |
| World position of the pivot, corners of every triangle | `--tolerance`, 0.01 mm by default |
| The same two, as a reader that keeps `f32` numbers or does not normalize rotations sees them | `--tolerance`, otherwise inconclusive |
| Direction of the local axes | 0.001 degree |
| Normals and tangents | 0.1 degree |
| Scale (as a ratio), UVs, vertex colours, custom attributes, material factors | 0.00001 |
| Names, parents, node `extras` (added keys are fine), cameras, texture bytes, which objects share a mesh or a material | none |

A distance above the tolerance that `f32` cannot resolve that far from the origin is inconclusive.

### Two readings of every position

The first reading adds up the numbers of the file in `f64`.
It tells whether the file says the right thing, and a wrong number there is a rejection.

The second repeats the sums as Blender, engines and shaders do, rounding to `f32` after each step.
It compares the displacement such a reader shows, before against after, with the requested one.
When that is off by more than the tolerance, the result is inconclusive: the file is right, and the program that opens it next may still put the object somewhere else.
The report lists it as `pivot in single precision` or `geometry in single precision`, with the distance.

No distance from the origin is refused by itself.
At five kilometres `f32` values are 0.49 mm apart, so a move of 70 mm along that axis cannot be approved at 0.01 mm.
A move of a whole number of those steps can, and so can a move along another axis or one with `--tolerance 1`.
Under turned parents every reader builds slightly different matrices, so both neighbours of a rounded number count.
That makes the check strict there: from about 20 m on it can leave open a move that Blender would show correctly.

The second reading repeats three orders of those sums, with the one Blender uses among them, and a reader that rounds only the final result.

It also covers readers that use a `rotation` as written.
A file with rounded numbers can hold a rotation that is not exactly a unit quaternion, such as `[0, 0.707, 0, 0.707]`.
Blender normalizes it and three.js does not, so under that parent a move of 120 mm can differ by 0.05 mm between them.
The report lists it as `pivot with rotations as written`, or `geometry`, and only when it exceeds the tolerance.
Write the rotation with full precision, or pass a `--tolerance` that covers the difference.

It is not a promise about every program.

## Limits

- One translation of one node per run, in a static GLB. A scaled node is fine.
- Objects are matched by name. Unnamed objects and repeated paths are inconclusive.
- A target under a skewed `matrix` is inconclusive. glTF does not allow the skew, and Blender drops it and moves the object elsewhere.
- Also inconclusive: animation, skins, morph targets, sparse accessors, compressed or external buffers, GPU instances, several scenes, primitives other than triangle lists, and node or mesh extensions such as punctual lights.
- An attribute that only the candidate has is inconclusive. That includes the tangents Alchemesh adds on export.
- The same surface split into other triangles is inconclusive.
- Contact and intersection between objects are not checked. Use `alchemesh lint` for those.

The GLB reader here is separate from the importer in `alchemesh-core`, which bakes node transforms into the vertices and would hide a lost pivot.
