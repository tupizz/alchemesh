# alchemesh-edit

Moves one node of a GLB, or edits a recorded character, and saves the result as a new file.

`load_scene` followed by an export rebuilds the whole scene and currently loses pivots, local axes and scale.
This opt-in crate edits the original file instead.
It rewrites the numbers of one translation and copies everything else, so the geometry, images, materials and hierarchy stay as they were.

```bash
cargo build --release -p alchemesh-edit

target/release/alchemesh-edit list --input cabinet.glb        # names, places and sizes
target/release/alchemesh-edit \
  --input cabinet.glb --output cabinet-2.glb \
  --node Left/HandleLeft --move 0,0,120 --unit mm
```

[How to change one object in a GLB you already have](../../docs/how-to/edit-existing-glb.md) goes through a first edit step by step.

`list` prints the path of every object, its pivot and its size, in millimetres with Z up unless you pass `--unit` or `--up`.
Those are the axes of `--move`, and any path it prints works as `--node`.
`--find handle` keeps the paths with that text in them, in any case.
When a file holds something that no edit can be verified with, `list` says so and names it.
An empty answer there is no promise, because each edit is still checked on its own.

`--move` is a world-space translation, Z up unless you pass `--up y`.
The step is converted to the space of the parent with the full inverse, so parents can have rotation, uneven scale, shear or mirroring.
What hangs from the node moves with it.
Nodes stored as a `matrix` are fine.

To edit again, pass the new file as the next `--input`.
`--expect-input <sha256>` refuses any other version of it.

## Edit a recorded character

A character comes with clips, and its hands and feet touch things: a handle, a step, the ground.
Tell the tool what they hold and what to change, and they follow.

```bash
alchemesh-edit --input gate.glb --motion gate.json --output gate-2.glb
```

`gate.json` has the holds and the whole list of edits.
This one raises the handle of a gate by 5 cm, and the hand goes with it:

```json
{
  "motion": {
    "clips": [
      {
        "clip": "Open the gate",
        "contacts": [
          {
            "name": "hand on the handle",
            "joints": ["upper_arm", "forearm", "hand"],
            "bend": [0, -1, 0],
            "point": [0.08, 0, 0],
            "keys": [
              { "time": 0.3 },
              { "time": 0.8, "hold": { "on": "handle", "at": [0, 0, 0] } },
              { "time": 2.2, "hold": { "on": "handle", "at": [0, 0, 0] } },
              { "time": 2.8 }
            ]
          }
        ]
      }
    ]
  },
  "edits": [
    { "move": { "node": "handle", "by": [0, 0.05, 0] } }
  ]
}
```

- `joints` are the three bones of the arm or leg, and `bend` is the side that the elbow or knee goes to.
- `point` is the palm or the sole, in the axes of the last bone.
- Each key says what the hand holds from that time on. Without `hold`, the clip moves it. Here it leaves for the handle at 0.3 s, holds it from 0.8 to 2.2 s, and is free again at 2.8 s.
- `at` is a place on the node `on`, or in the scene when there is no `on`.

Lengths are in metres with Y up, as in the glTF file, and `by` has the axes of the parent of the node.
`alchemesh-edit list --input gate.glb --unit m --up y` shows the names, the places and the clips to write here.

There are three kinds of edits, and `all` makes several of them as one:

```text
{ "move":    { "node": "handle", "by": [0, 0.05, 0] } }                                 another place
{ "swing":   { "clip": "Open the gate", "node": "gate", "times": 0.5 } }                opens halfway
{ "stretch": { "clip": "Open the gate", "from": 1, "to": 2, "seconds": 0.5 } }          twice as fast there
{ "all":     [ ... ] }
```

**Every edit starts from the original.**
To change more, add a line to `edits` and run it again with the same `--input` and a new `--output`.
To undo, take the line out.
A saved file names its original in `asset.extras`, and is refused as the `--input` of another `--motion`: the way of a hand to what it takes would be calculated twice and come out in another place.

When a hand or a foot cannot get there, nothing is saved.
This is the answer for a handle raised by 60 cm, `"by": [0, 0.6, 0]`:

```text
error: 'hand on the handle' is 3.4 cm short at 0.80 s of 'Open the gate'. Nothing was saved.
```

`--motion` works with `prepare`, `review`, `confirm` and `discard` too, and as `motion` over MCP.
The proposal keeps the content of the JSON file, so changing that file after the review does not change what is saved.
It does not go with `--node`, `--move`, `--unit`, `--up` or `--tolerance`.

What is checked in the file read back from the disk:

- Meshes, skins, materials, images, and every node and channel that the project does not name are the ones of the original.
- Each hand and foot is within 1 mm of what it holds, at every key and at 240 moments a second. The answer gives the worst one.

The second check uses the animation reader that made the file, so it would not see a mistake of that reader.
[`tests/character_player.mjs`](../../tests/character_player.mjs) covers this by playing the example above in three.js and measuring the hand there.
The way from one hold to the next is not checked, and neither is the body against what is around it: look at the result before you confirm.

## With a pause for review

```bash
alchemesh-edit prepare --input cabinet.glb --output cabinet-2.glb \
  --node Left/HandleLeft --move 0,0,120 --unit mm      # prints a folder and an id
alchemesh-edit review  --proposal <folder>                # checks it again, writes nothing
alchemesh-edit confirm --proposal <folder> --id <id>      # creates cabinet-2.glb
alchemesh-edit discard --proposal <folder>                # instead of confirming
```

`prepare` writes a folder named `.alchemesh-proposal-...` next to the output, with the finished candidate and a record of the request, both paths and the SHA-256 of the input and of the candidate.
Open `candidate.glb` in any viewer before you decide.

`prepare` and `review` also say what the candidate moves, as measured in the file:

```text
moves Cabinet/Left/HandleLeft from (120, -30, 900) to (120, -30, 1020) mm
with it: Screw
stays: 7 other objects
```

Read these lines before you confirm.
The check proves that the file holds the move you asked for.
It cannot know that you meant another object or another unit.

The id is the SHA-256 of the record, so it stands for one edit of one version of the input, with one result and one destination.

`confirm` trusts nothing it wrote earlier.
It reads the input, the record and the candidate from the disk, compares all three with the id, and repeats the whole verification.
It refuses if any of them changed or if the output exists by then.
Another process can confirm or discard what the first one prepared, also after a crash.

`discard` works before a confirmation and only removes the proposal.
It is no undo for a saved file: the way back from one is the input, which is never modified.

## As an MCP server

```bash
alchemesh-edit --mcp --root /path/to/models
```

This is a JSON-RPC server over stdio with one tool, `edit_glb`, and the same actions: `list`, `prepare`, `review`, `confirm` and `discard`.
`list` returns at most 100 objects and says how many it left out, so narrow it with `find` in a large scene.
It runs the same code as the terminal, and a proposal from one can be confirmed in the other.
It is separate from `alchemesh-mcp`, whose four tools stay as they are.

`--root` limits every path to that folder, links included, and can be repeated.
`ALCHEMESH_MCP_ROOT` does the same.
Without either there is no limit. Only `alchemesh-mcp` keeps to its start folder by itself.

## What gets saved

The new file is written under a temporary name in the output folder, read back from the disk and checked with [`alchemesh-verify`](../alchemesh-verify/README.md) against the input.
It gets its final name only if every check passes.
The check reads both files with its own code. It shares the request with the edit, and no reading or placement code.
The input is read once more right before that, and a version that changed meanwhile is refused.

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
| `5` | The input or the proposal is not the expected version. |

Nothing is saved unless the exit code is `0`.

What this relies on, and where it ends:

- The final name appears in one step, as a hard link to a file that is already complete and synced. If two confirmations want the same output, one wins and the other is refused.
- A program that saves over the input between the last read and that step is not noticed. The output is then still a verified edit of the version you reviewed.
- Folders can be swapped for links between the check of `--root` and the write. `--root` limits what a client can ask for. It does not contain another program that can write in the same folders.
- After a power cut the new name can be missing. The content is synced first.
- A process that is killed can leave a `.alchemesh-proposal-...` folder or a `.alchemesh-edit-....tmp` file. Discard the first. Delete the second without opening it for writing: it can be a second name of a finished output.

## Limits

- With `--node`, one translation of one node per run. No rotation, scale or geometry edits.
- With `--motion`, files that have a `matrix` on a node, an uneven scale above other nodes or compressed geometry are refused, and so is an edit of spline keys.
- For `--node`, everything `alchemesh-verify` leaves as inconclusive is refused: animation, skins, morph targets, GPU instances, compression, punctual lights, several scenes, and files where any object has no name or shares its full path with another.
- Also refused: parents that flatten the node or have a skewed `matrix`, a node with both a `matrix` and a translation, rotation or scale, and fields given twice.
- Positions are stored in single precision, as most readers keep them. Tens to hundreds of metres from the origin that can be coarser than the default tolerance of 0.01 mm. The edit is then refused, and a larger `--tolerance` accepts the coarser result. [`alchemesh-verify`](../alchemesh-verify/README.md#two-readings-of-every-position) explains when.
- A parent whose rotation is not exactly a unit quaternion, such as one typed as `0.707`, puts the move in different places in Blender and in three.js. The edit is refused when that difference exceeds the tolerance.
- Contact and intersection between objects are not checked. A move can be verified and still push a handle into a door.
- Extensions at the root of the file are copied without being understood.
- The output folder has to support hard links. exFAT does not, and the edit is refused there.
