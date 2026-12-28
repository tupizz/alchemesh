# alchemesh-edit

Moves one node of a GLB, gives a still scene clips, or edits a recorded character, and saves the result as a new file.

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

## Make a character from a scene

A scene that you wrote in Alchemesh becomes a character when its groups move.
A group with a `pivot` is a bone: it turns around that point, and everything in it goes along.

```text
units("m")
group("puppet", [], pivot=(0, 0, 0))
group("puppet/arm", [], pivot=(0, 0, 1))
group("puppet/arm/forearm", [], pivot=(0.3, 0, 1))
body = capsule(0.12, 0.84, at=(-0.08, 0, 0.54)) | color(0.3, 0.5, 0.6) | group("puppet")
sleeve = tube([(0.02 * i, 0, 1) for i in range(29)], r=0.04) | color(0.85, 0.45, 0.3) | group("puppet/arm")
hand = sphere(0.07, at=(0.62, 0, 1)) | color(0.9, 0.75, 0.6) | pivot("center") | group("puppet/arm/forearm")
```

`group(path, [], pivot=...)` makes a bone before it has a part of its own.
Export the scene with its groups, and give it a rig:

```bash
alchemesh eval --scene --out puppet.glb puppet.alchemesh
alchemesh-edit --input puppet.glb --rig puppet.json --output puppet-moves.glb
```

`puppet.json` says only what the scene cannot: which parts bend between two bones, and what the clips do.

```json
{
  "bends": [
    { "part": "sleeve", "from": "arm", "to": "forearm", "start": [0.22, 1, 0], "end": [0.38, 1, 0] }
  ],
  "clips": [
    {
      "clip": "Wave",
      "tracks": [
        { "node": "forearm", "degrees": [[0, [0, 0, 0]], [0.6, [0, 0, 80]], [1, [0, 20, 50]], [1.4, [0, 0, 80]], [2, [0, 0, 0]]] },
        { "node": "hand", "scale": [[0.6, [1, 1, 1]], [1, [1.2, 0.9, 1]], [1.4, [1, 1, 1]]] }
      ]
    }
  ]
}
```

- A `bend` goes with the bone `from` up to the place `start`, with `to` past the place `end`, and little by little between them. Only points between the two places can make it round, so give the part rings there, as the tube above has every 2 cm.
- Each track has times in seconds, and how far a group or a part is from where the scene has it: `move` in metres, `degrees` around X, then Y, then Z, and `scale` as a factor.
- Between two keys the way is smooth, does not go past them, and stops only where the direction changes. Two equal keys are a hold.
- With `"repeats": true` the end of a clip goes on to its start. All its tracks go from 0 to the same time, and end where they start.
- A `scale` that is not the same along the three axes is for a part, not for a group. It starts at the `pivot` of the part.
- Two groups with the same name need enough of the path to tell them apart: `arm_left/hand`.

Places are in metres with Y up, as in the glTF file: `(x, y, z)` of a script in metres is `[x, z, -y]` here.
`alchemesh-edit list --input puppet.glb --unit m --up y` shows them.

The result is an original for [`--motion`](#edit-a-recorded-character), which keeps hands and feet on what they touch.
To change a clip or a bend, change the rig and run it again on the scene.

What is checked in the file read back from the disk:

- Materials, images and everything else that the rig does not add are the ones of the scene.
- Each part is within 0.01 mm of its place in the scene before anything moves.

[`tests/character_player.mjs`](../../tests/character_player.mjs) plays the example above in three.js and compares every point of the sleeve with a calculation of its own.
How the poses look is not checked: look at the most bent ones from the front, the side and the back.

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

`--motion` and `--rig` work with `prepare`, `review`, `confirm` and `discard` too, and as `motion` and `rig` over MCP.
The proposal keeps the content of the JSON file, so changing that file after the review does not change what is saved.
Neither goes with the other, or with `--node`, `--move`, `--unit`, `--up` or `--tolerance`.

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
- With `--rig`, scenes with a skin, clips or several scenes in one file are refused, and so are bends of a part with shapes, of a mirrored part, and between more than two bones.
- A clip of `--rig`, and one with holds in `--motion`, can have 600 seconds, and a track of a rig 48,000 keys.
- With `--motion`, files that have a `matrix` on a node, an uneven scale above other nodes or compressed geometry are refused, and so is an edit of spline keys.
- For `--node`, everything `alchemesh-verify` leaves as inconclusive is refused: animation, skins, morph targets, GPU instances, compression, punctual lights, several scenes, and files where any object has no name or shares its full path with another.
- Also refused: parents that flatten the node or have a skewed `matrix`, a node with both a `matrix` and a translation, rotation or scale, and fields given twice.
- Positions are stored in single precision, as most readers keep them. Tens to hundreds of metres from the origin that can be coarser than the default tolerance of 0.01 mm. The edit is then refused, and a larger `--tolerance` accepts the coarser result. [`alchemesh-verify`](../alchemesh-verify/README.md#two-readings-of-every-position) explains when.
- A parent whose rotation is not exactly a unit quaternion, such as one typed as `0.707`, puts the move in different places in Blender and in three.js. The edit is refused when that difference exceeds the tolerance.
- Contact and intersection between objects are not checked. A move can be verified and still push a handle into a door.
- Extensions at the root of the file are copied without being understood.
- The output folder has to support hard links. exFAT does not, and the edit is refused there.
