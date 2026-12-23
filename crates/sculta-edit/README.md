# sculta-edit

Moves one node of a GLB and saves the result as a new file.

`load_scene` followed by an export rebuilds the whole scene and currently loses pivots, local axes and scale.
This opt-in crate edits the original file instead.
It rewrites the numbers of one translation and copies everything else, so the geometry, images, materials and hierarchy stay as they were.

```bash
cargo build --release -p sculta-edit

target/release/sculta-edit \
  --input cabinet.glb --output cabinet-2.glb \
  --node Left/HandleLeft --move 0,0,120 --unit mm
```

`--move` is a world-space translation, Z up unless you pass `--up y`.
The step is converted to the space of the parent with the full inverse, so parents can have rotation, uneven scale, shear or mirroring.
What hangs from the node moves with it.
Nodes stored as a `matrix` are fine.

To edit again, pass the new file as the next `--input`.

## What gets saved

The new file is written under a temporary name in the output folder, read back from the disk and checked with [`sculta-verify`](../sculta-verify/README.md) against the input.
It gets its final name only if every check passes.
The check reads both files with its own code. It shares the request with the edit, and no reading or placement code.

An existing file is never replaced, whether it is the input, a link to it or anything else at the output path.
There is no fallback to the export route when an edit is refused.
`--json` prints the outcome with the full verification, including the SHA-256 of both files.

| Exit code | Meaning |
| --- | --- |
| `0` | Saved and verified. |
| `1` | A file could not be read or written, or the output already exists. |
| `2` | Invalid arguments. |
| `3` | The edited file failed the check. |
| `4` | The edit cannot be done or confirmed safely. |

Nothing is saved unless the exit code is `0`.

## Limits

- One translation of one node per run. No rotation, scale or geometry edits.
- Everything `sculta-verify` leaves as inconclusive is refused: animation, skins, morph targets, GPU instances, compression, punctual lights, several scenes, and files where any object has no name or shares its full path with another.
- Also refused: parents that flatten the node or have a skewed `matrix`, a node with both a `matrix` and a translation, rotation or scale, and fields given twice.
- Positions are stored in single precision, as most readers keep them. Tens to hundreds of metres from the origin that can be coarser than the default tolerance of 0.01 mm. The edit is then refused, and a larger `--tolerance` accepts the coarser result. [`sculta-verify`](../sculta-verify/README.md#two-readings-of-every-position) explains when.
- Contact and intersection between objects are not checked. A move can be verified and still push a handle into a door.
- Extensions at the root of the file are copied without being understood.
- The output folder has to support hard links. exFAT does not, and the edit is refused there.
