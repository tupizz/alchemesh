# How to change one object in a GLB you already have

Use this when you received a `.glb` and want to move one object without disturbing anything else.
You get a new file.
The original is only read.

The tool is the opt-in `sculta-edit`.
It is separate from `sculta` and from the npm package, so build it once and put it on your `PATH` for this terminal:

```bash
cargo build --locked --release -p sculta-edit -p sculta-verify
export PATH="$PWD/target/release:$PATH"
```

The examples move a bottle in `display.glb` 45 mm to the right.

## 1. Find the object

```bash
sculta-edit list --input display.glb --up y
```

```text
pivots and sizes in mm, Y up; a size includes what hangs from the object
Display  at (400, 0, 250)  size 802.176 x 402 x 650.134
Display/BottleA  at (281.239, 60, 302.876)  size 92.368 x 200 x 92.368
Display/BottleA/Cap  at (281.239, 230, 302.876)  size 43.985 x 30 x 43.985
Display/BottleB  at (537.032, 60, 188.989)  size 92.228 x 200 x 92.228
```

What stands below a path hangs from it and moves with it.
Use `--up y` for the axes of the glTF file and leave it out for the axes of Blender, where Z is up.
Put names with spaces between quotes.

If the list ends with `any edit of this file is refused`, stop here.
It names the cause, such as a light, an animation or an object without a name.

## 2. Propose the move

```bash
sculta-edit prepare --input display.glb --output display-2.glb \
  --node Display/BottleA --move 45,0,0 --unit mm --up y
```

Nothing is saved yet.
The answer has a `proposal` folder, an `id` and the finished `candidate`.

## 3. Review it

```text
moves Display/BottleA from (281.239, 60, 302.876) to (326.239, 60, 302.876) mm
with it: Cap
stays: 7 other objects
```

Check the object, the distance and what goes with it, and open the `candidate` in a viewer.
`VERIFIED` means that the file does what you typed.
It does not notice that you typed `m` instead of `mm` or picked the cap instead of the bottle.
It does not look for collisions either.

`sculta-edit review --proposal <folder>` shows the same again, also after a restart.
The folder is hidden and sits next to the output: `ls -d .sculta-proposal-*` finds it.

## 4. Accept it or drop it

```bash
sculta-edit confirm --proposal <folder> --id <id>    # creates display-2.glb
sculta-edit discard --proposal <folder>              # drops the proposal
```

`confirm` checks everything again and refuses if the original or the candidate changed since you looked.

## 5. Go back to the last good version

`discard` only drops a proposal.
There is no undo for a file you confirmed, and none is needed: every edit is a new file, and the one it started from is untouched.
To go back, use the previous file as the next `--input`.

Write down the SHA-256 that `confirm` prints.
With it you can prove which file is the good one, and refuse any other:

```bash
shasum -a 256 display-2.glb
sculta-edit prepare --input display-2.glb --expect-input <sha256> ...
```

## Check a file that somebody else edited

```bash
sculta-verify --original display.glb --candidate from-them.glb \
  --node Display/BottleA --move 45,0,0 --unit mm --up y
```

It exits with `0` only if that file holds this move and nothing else changed.
Otherwise it names each object that is wrong and by how much.

## When a correct request is refused

| The message says | What it means | What you can do |
| --- | --- | --- |
| `no object is called` | The name is not in the file. | Copy the path from `list`. |
| `not covered` | The file has a light, an animation, a skin or something else outside the check. | Export it again without that, if you can do without it. |
| `in single precision` | Far from the origin, `f32` numbers get coarse, and the tool cannot be sure that Blender shows the move within the tolerance. It often would. | Bring the scene closer to the origin, or accept more with `--tolerance`. |
| `rotations as written` | A rotation was rounded, and Blender and three.js would put the object in different places. | Export with full precision, or accept the difference with `--tolerance`. |
| `is not the expected version` | The original changed after you looked. | Prepare again. |

The full rules are in the READMEs of [`sculta-edit`](../../crates/sculta-edit/README.md) and [`sculta-verify`](../../crates/sculta-verify/README.md).
