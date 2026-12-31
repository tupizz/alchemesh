# How to make a scene move

Use this guide to turn a still script into a scene that moves, and to save it in a `.glb` file with its animation.

## Let a number change with time

Write `animate(...)` in the place of a number:

```sh
cat > fan.alchemesh <<'ALCHEMESH'
turn = animate(0, 360, seconds=2)
base = cyl(1, 0.3)
pole = cyl(0.12, 3, z0=0)
blades = union([box(1.8, 0.35, 0.05, at=(1, 0, 0)) | rot(0, 0, 120 * i) for i in range(3)]) | rot(90, 0, 0) | rot(0, turn, 0) | move(0, -0.3, 3)
ALCHEMESH

alchemesh eval --scene --out fan.glb fan.alchemesh
```

The answer says what moves:

```text
motion: 2 s, 1 part moves (blades)
```

Every number that comes from `turn` moves with it.
So a machine needs one `animate`, and the formulas that already place its parts do the rest.

## Choose when and how fast

| You want | Write |
| --- | --- |
| The same speed from start to end | `animate(0, 360, seconds=6)` |
| A slow start, a slow end, or both | `ease="in"`, `ease="out"` or `ease="in_out"` |
| A value that stays, and then changes at once | `animate(keys=[(0, 5), (1, 8), (3, 5)], ease="hold")` |
| One key that goes to the next in another way | `animate(keys=[(0, 5), (1, 8, "hold"), (3, 5)], ease="in")` |
| Several values, each at its second | `animate(keys=[(0, 5), (1, 8), (3, 5)])` |
| A point that moves | `animate(keys=[(0, (0, 0, 1)), (2, (3, 0, 1))])` |
| Time itself, for your own formula | `t = animate(0, 1, seconds=6)` |

Before its first key a value waits at the first one, and after its last key it waits at the last one.
`ease` applies between each key and the next, unless the first of the two has its own.

A point can be the target of a joint, so a hand follows it: `reach("elbow", goal, ...)`.
The foot or the hand at the end has [a direction of its own](#keep-a-foot-flat).
A camera that uses the number moves too: `camera(eye=(0, -9, 3), target=(x, 0, 0))`.

## Close the loop

The whole scene lasts as long as its longest `animate`, and then it starts again.
When a part does not end where it began, the answer says which one jumps and how far.

A wheel that turns faster than the rest makes more whole turns in the same time.
Multiply the turns:

```text
t = animate(0, 1, seconds=6)
wheel = cyl(1, 0.2, segs=12) | rot(0, 0, 360 * 5 * t)
door = box(1, 0.1, 2, at=(3, 0, 1)) | rot(0, 0, 40 * sin(2 * pi * t))
```

To repeat a movement that is no turn, take the remainder of the division: `(4 * t) % 1` goes from 0 to 1 four times.

## Keep a foot flat

Give the foot its own joint, and write the name of that joint in `tip`.
`turn` then says how the foot points, whatever the leg does:

```sh
cat > step.alchemesh <<'ALCHEMESH'
goal = animate(keys=[(0, (-2, 0, 1)), (1, (2, 0, 1)), (1.5, (0, 0, 2.5)), (2, (-2, 0, 1))])
thigh = box(0.8, 0.8, 4, at=(0, 0, 7))
shin = box(0.6, 0.6, 4, at=(0, 0, 3))
foot = box(2.4, 1, 1, at=(0.7, 0, 0.5))
joint("hip", "thigh", at=(0, 0, 8.9))
joint("knee", "shin", at=(0, 0, 4.8))
joint("ankle", "foot", at=(0, 0, 0.6), limit=70)
reach("knee", goal, from="hip", tip="ankle", bend=(1, 0, 0), turn=(0, 0, 0))
ALCHEMESH

alchemesh eval --scene --out step.glb step.alchemesh
```

- `turn=(x, y, z)` turns the foot as `rot(x, y, z)` does, from the way it was drawn. `(0, 0, 0)` keeps it as it was drawn.
- The axes are the ones of the scene, as for the target. A hip that a formula moves or turns does not take the foot with it.
- To walk another way, draw the foot toward X and put the heading last: `turn=(0, lift, heading)`.
- `turn` can move too: `turn=animate(keys=[(0, (0, 0, 0)), (1, (0, 30, 0))])` lifts the heel.
- A hand holds what is on the same joint: `joint("wrist", ["hand", "cup"], at=...)`.

The `limit` of the ankle is how far the foot turns from its shin.
Past it the foot stops at the limit, the ankle stays on the target, and the answer says so with the second.
Keep `turn` well inside 180 degrees from the shin: there the shortest way changes sides, and a foot at its limit jumps to the other side.

## Make a person walk, sit down and wave

A person has moves of their own, one after the other:

```sh
cat > door.alchemesh <<'ALCHEMESH'
units("m")
door = box(0.9, 0.05, 2.05, at=(3, 0, 0), z0=0)
ana = person(moves=[("walk", (2.2, -0.3, 0)), ("turn", -90), ("stop", 0.5), ("wave", 2)])
ALCHEMESH

alchemesh eval --scene --out door.glb door.alchemesh
```

- `("walk", (x, y, z))` goes to a point of the scene. They turn to it first, and take steps for their height.
- `("turn", degrees)` turns on the spot, to their left. Below zero it is to their right.
- `("wave", seconds)` waves with the right hand, and `("stop", seconds)` waits.
- `("sit", seconds)` sits down and stays there for that time.
  Every other name for `pose=` works the same way, but for `walk` and `wave`, which are the moves above.
- `("talk", seconds)` opens and closes the mouth and moves the hands, and `("listen", seconds)` leans the head and nods.
  The mouth does not follow words, and there is no sound.
- `("look", (x, y, z))` turns the head and the eyes to a point of the scene, and they stay on it until a walk or a turn.
  The eyes of a person are at 0.94 of their height. When they sit, the eyes are at 0.73 of it, and 0.17 of it behind the point where they stood.
  The body turns too for a point more than 100 degrees to a side, and someone who sits gets up for that.
  In `think` a finger is on the chin, so the body turns from 35 degrees on.
- `("reach", (x, y, z))` brings the palm of the nearest hand to a point of the scene. It stays there until a walk, a turn or another pose.
  The answer says which hand it is. A point in the middle is for the right hand.
  The other hand is free to wave and to talk. They look at the point only when a `look` says so.
  An arm gets to 0.27 of the height before the person at the height of the waist, and to 0.34 at the shoulders. A person who sits gets to 0.10 before the place where they stood.
  They do not walk or lean for a point that is further. The hand stops on the way to it, and the answer says how far that is.
  In `think` the right hand is on the chin, so a point that is nearest to it is an error.
- `("take", "cup")` closes the nearest hand around the part `cup`, which goes with the hand from then on, also through a walk. The line of the part comes first.
- `("put", (x, y, z))` stands it on that point and lets it go.
- A person stays in a pose to wait, to wave, to talk and to listen, and gets up for a walk, a turn or another pose.
  The last pose stays until the end.
- The first move starts at `at`, where `turn` says that they look. They stand there, so `pose` does not go with `moves`.
- Each person who moves has a line of their own. `height`, the expressions and the colours work as for someone who stands still.
- The playground plays the scene in a loop. End with a walk back to the start when nobody should jump there.

To sit down on a chair, a person stops in front of it, turns their back to it and sits.
Their feet stay there, and the chair goes by their height:

| Height | Top of the seat, 0.23 | Front of the seat, 0.16 behind them | Back of the chair, 0.35 behind them |
|---|---|---|---|
| 1.50 m | 0.35 m | 0.24 m | 0.53 m |
| 1.70 m | 0.39 m | 0.27 m | 0.60 m |
| 1.90 m | 0.44 m | 0.30 m | 0.67 m |

"Behind them" starts at the point of the walk. Their heels are 0.02 of the height behind it.
With these numbers nobody goes through the back or the front of the seat while they turn, sit down or get up.
The top of the seat is for a body without numbers of its own: a wide one sits up to 0.03 lower, and a thin one up to 0.02 higher.

```sh
cat > chair.alchemesh <<'ALCHEMESH'
units("m")
tall = 1.72
stop = -0.35*tall
def wood(m) = m | mat("wood", color=(0.62, 0.4, 0.22))
seat = box(0.46, 0.19*tall, 0.04, at=(0, -0.095*tall, 0), z0=0.23*tall - 0.04) | wood()
back = box(0.46, 0.04, 0.5*tall, at=(0, 0.02, 0), z0=0) | wood()
legs = box(0.04, 0.04, 0.23*tall - 0.04, at=[(x, 0.02 - 0.19*tall, 0) for x in [-0.21, 0.21]], z0=0) | wood()
leo = person(height=tall, at=(-2, stop, 0), moves=[("walk", (0, stop, 0)), ("turn", -90), ("sit", 2), ("walk", (1.5, stop - 0.8, 0))])
ALCHEMESH

alchemesh eval --scene --out chair.glb chair.alchemesh
```

For a conversation, turn two people to each other, and let one listen while the other talks:

```sh
cat > talk.alchemesh <<'ALCHEMESH'
units("m")
ana = person(at=(-0.5, 0, 0), turn=90, smile=0.3, hair=(0.2, 0.13, 0.08), haircut="bob", moves=[("talk", 4), ("listen", 4)])
leo = person(at=(0.5, 0, 0), turn=-90, height=1.8, hair=(0.1, 0.08, 0.07), moves=[("listen", 4), ("talk", 4)])
ALCHEMESH

alchemesh eval --scene --out talk.glb talk.alchemesh
```

Side by side on a bench there is no need to turn. Each one looks at the face of the other, and stays seated:

```sh
cat > bench.alchemesh <<'ALCHEMESH'
units("m")
bench = box(1.6, 0.4, 0.05, at=(0, 0.45, 0), z0=0.34) | add(box(0.06, 0.4, 0.34, at=[(-0.7, 0.45, 0), (0.7, 0.45, 0)], z0=0)) | mat("wood", color=(0.62, 0.4, 0.22))
ana = person(at=(-0.4, 0, 0), smile=0.3, hair=(0.2, 0.13, 0.08), haircut="bob", moves=[("sit", 0.5), ("look", (0.4, 0.3, 1.25)), ("talk", 3), ("listen", 3)])
leo = person(at=(0.4, 0, 0), hair=(0.1, 0.08, 0.07), moves=[("sit", 0.5), ("look", (-0.4, 0.3, 1.25)), ("listen", 3), ("talk", 3)])
ALCHEMESH

alchemesh eval --scene --out bench.glb bench.alchemesh
```

To point something out, a person reaches for it, looks at it and talks:

```sh
cat > shelf.alchemesh <<'ALCHEMESH'
units("m")
shelf = box(1.2, 0.25, 0.04, at=(0, 0, 0), z0=1.2) | mat("wood", color=(0.62, 0.4, 0.22))
vase = cyl(0.05, 0.22, at=(0.2, 0, 0), z0=1.24) | color(0.2, 0.45, 0.6)
ana = person(at=(0.9, 1.4, 0), hair=(0.2, 0.13, 0.08), moves=[("walk", (0, 0.5, 0)), ("turn", 45), ("look", (0.2, 0, 1.35)), ("reach", (0.2, 0.08, 1.33)), ("talk", 3)])
ALCHEMESH

alchemesh eval --scene --out shelf.glb shelf.alchemesh
```

To carry something from one place to another, a person takes it by its name:

```sh
cat > cup.alchemesh <<'ALCHEMESH'
units("m")
table = box(0.7, 0.5, 0.9, at=(0, 0, 0), z0=0) | mat("wood", color=(0.62, 0.4, 0.22))
shelf = box(0.7, 0.5, 1, at=(2.2, 0, 0), z0=0) | mat("stone", color=(0.6, 0.62, 0.64))
cup = cyl(0.04, 0.1, at=(-0.15, 0.17, 0), z0=0.9) | color(0.75, 0.25, 0.18)
ana = person(at=(0, 1.6, 0), hair=(0.2, 0.13, 0.08), moves=[("walk", (0, 0.5, 0)), ("take", "cup"), ("walk", (2.2, 0.5, 0)), ("turn", -90), ("put", (2.05, 0.17, 1)), ("stop", 1)])
ALCHEMESH

alchemesh eval --scene --out cup.glb cup.alchemesh
```

The cup stays upright, and the other hand is free to wave.
One hand takes what is at most 0.15 m wide.
A person does not walk or lean to a thing: when it is too far it stays where it is, and the answer says how far it was.
A part moves in one way, so nobody takes one that has `animate` in its line, and two people do not take the same one.

On a hill or on stairs, `ground=` names the part that they walk on, or a list of parts:

```sh
cat > hill.alchemesh <<'ALCHEMESH'
units("m")
slope = 0.2
land = heightfield([[slope*0.5*i + 0.1*noise(0.4*i, 0.4*j) for i in range(25)] for j in range(13)], cell=0.5, base=-0.5) | color(0.36, 0.42, 0.2)
lamp = cyl(0.04, 2.2, z0=0) | move(1, 1, height_at(land, 1, 1))
ana = person(at=(-4.5, 0, 0), ground=land, moves=[("walk", (4, 0)), ("turn", -90), ("wave", 2)])
ALCHEMESH

alchemesh eval --scene --out hill.glb hill.alchemesh
```

Both feet follow the ground, and the steps get shorter where it goes up or down.
Another `slope` changes the walk by itself.
The ground says how high a person is, so the z of `at` and of each `"walk"` does not count. Points for `"look"`, `"reach"` and `"put"` keep theirs.
A step goes up or down by 0.15 of the height of the person at most, which is 0.26 m for 1.70 m.
They step over something low in their way, such as a log. For a wall, a hole or the end of the land, the answer says how far they get.
Then end the walk before it, or go around it with one more point.
Where two of the parts are one over the other, such as a bridge over a path, the highest one counts: for a walk under the bridge, leave it out of `ground`.
Somebody with a point for a hand, a foot or the head, as in `left_hand=`, only stands at the height of the ground, and their feet stay level.
`height_at(land, x, y)` is the height of the land there, for a lamp or a tree.

`| move(...)` after the person carries all of it, for someone who walks on a ship.
A cut or an `add` to the person makes another shape: they then stand still, and the answer says so.

The file has a skin with bones, so another program can go on with it.

## Put a hand of a person on something

`left_hand`, `right_hand`, `left_foot`, `right_foot`, `hips` and `head` each take a point, and the body follows:

```sh
cat > handle.alchemesh <<'ALCHEMESH'
units("m")
door = box(0.9, 0.05, 2.05, at=(3, 0, 0), z0=0)
handle = sphere(0.03, at=(2.65, -0.08, 1))
ana = person(right_hand=(-0.25, -0.4, 1), turn=180, at=(2.4, -0.48, 0))
ALCHEMESH

alchemesh eval --scene --out handle.glb handle.alchemesh
```

These points and the one of `"walk"` are counted from different places:

| In the script | Counted from | Its axes |
| --- | --- | --- |
| `right_hand=(-0.25, -0.4, 1)` | The floor under the person, before `turn` and `at` | X is their left, and minus Y is ahead of them. Always metres |
| `("walk", (2.2, -0.3, 0))` | The origin of the scene | The ones of the scene, in its `units` |

The handle is at `(2.65, -0.08, 1)` in the scene.
Ana stands at `(2.4, -0.48, 0)` and has turned to the door, so for them it is 0.25 m to the right, 0.4 m ahead and 1 m up.
When Ana moves with `at` or `turn`, the pose stays the same and the hand goes along.

A point out of reach gets the nearest pose, and the answer says how far the part stops from it.
A hand goes to the point that you write, also when that is in the body. One that you drag on the page stops at the skin.
`moves` starts from someone who stands, so it does not go with a point for a part.

## Bring in a file that already moves

A `.glb` can have a character with a skeleton and clips.
Name the clip that plays, and the character keeps all of it:

```text
units("m")
fig = load("fig.glb", clip="Over the step") | move(1, 0, 0)
gate = box(0.1, 1.2, 0.9, at=(0, 0, 0.45))
```

```bash
alchemesh eval --scene --out gate.glb gate.alchemesh
```

```text
motion: 5.4 s, 1 part moves (fig); fig plays "Over the step", which only a .glb or a .gltf keeps
```

`gate.glb` has the skeleton, the weights, the shape keys and every clip of `fig.glb`, copied and not calculated again.
Its first animation is what the scene plays, because many viewers show only that one.

- Without `clip=`, the file stands still as before, and the warning gives the name to write. In the playground, a file that you drop gets the word by itself, and **Clip** in the properties chooses another one.
- A clip has the name that the file gives it. `clip 2` is the third one when it has no name, and `Walk (2)` is the second `Walk`. A wrong name is an error that lists the right ones.
- Move it, turn it, mirror it with `scale(-1, 1, 1)` or give it another size on each side. `inst()` and two `load()` lines of the same file put its numbers in the `.glb` once.
- When the scene takes longer than the clip, the clip starts again.
- `color(...)` paints all of it. The file has one material for each of its pieces, so a color for some faces, `vcolor(...)` or a new image is only in the scene, and the answer says so.
- A `cut`, an `add` or a `bevel` gives it another shape, which has no skeleton and no clips. Strict mode refuses that when the result is no closed solid, and otherwise the part stands still. Both answers name the part.
- It is drawn and not printed, so it can be open and go through itself, also in strict mode.
- The part has the shape of the first moment of the clip. Its size and its place are measured there.

To change what a character does, such as where a hand goes, use [`alchemesh-edit`](https://github.com/tupizz/alchemesh/blob/main/crates/alchemesh-edit/README.md#edit-a-recorded-character).

## Keep the shape of each part

A part can move, turn and change its size.
Its shape has to stay, so place it at the end of the line, after every cut:

```text
arm = box(4, 1, 1) | cut(cyl(0.3, 2)) | rot(0, 0, turn)
```

A `cut`, an `add` or a `union` after `rot(0, 0, turn)` makes a new shape at each moment.
The script is then refused, with the line and the name of the part.
Materials and lights keep the ones of the first moment, and the answer warns when they would change.

## Limits

- A motion takes at most 120 seconds, with 30 moments in each second. A player goes straight between two of them, so a part that turns more than half a turn in one of those moments seems to turn the other way.
- `ease="hold"`, or two keys at most 1/30 of a second apart such as `keys=[(0, a), (2, a), (2.01, b)]`, is a cut. The view, the videos, `openMotion()` and a `.glb` file show the place before it or the one after, and nothing between them. In a `.glb` file, what also moves on its own jumps in the half millisecond before the key, because Blender joins keys that are closer. The npm package 0.4.9 has no `ease="hold"`, and its `.glb` file goes straight between the two places in 1/30 of a second. A longer step between two keys is a move.
- A jump that a formula makes, such as `floor(t)`, has no key. In a script that also has a cut, it shows one place halfway: write that jump with two close keys.
- In the file of a scene that moves, every part has its origin at its center, and turns around it between two moments. `| pivot(...)` chooses another place, and a wheel with an origin away from its axle shakes.
- The playground plays the motion, and `openMotion()` [plays it in your own page](embed-wasm-js.md#play-a-scene-that-moves).
- In the playground, the handle of a joint shows only at the start of the motion, with the time stopped. In a shared scene each person has their own time.
- The playground also writes the motion as a video: **Download**, then **Video**. The script's camera can film it.
- `.glb` and `.gltf` files have the motion. The other formats, the pictures of the command line and the measures show the first moment.
- One scene has one motion. The named clips in a `.glb` are the ones of the files that it loads with `clip=`. Only the skin of a person and of such a file bends.
- `clip=` reads a `.glb`, and no `.gltf` or `.fbx`. A point follows the four bones that hold it most in the scene, and all of them in the `.glb`.
