# Moss

A stocky gardener with a straw hat and a big moustache.
Moss lifts a crate of pears from a low stand, and then stands and catches a breath with it.

- `moss.alchemesh` is the scene: the gardener, the crate and a corner of an orchard. The groups are the bones.
- `moss.rig.json` has what bends (the trunk, the neck, the arms and the legs) and the two clips.
- `moss.motion.json` says when the hands hold the bars of the crate, and that the boots stay on the ground.

From this folder:

```bash
alchemesh eval --scene --out moss.glb moss.alchemesh
alchemesh-edit --input moss.glb --rig moss.rig.json --output moss-moves.glb
alchemesh-edit --input moss-moves.glb --motion moss.motion.json --output moss-holds.glb
```

`moss-holds.glb` is the one to play.
The second step only plays the clips. The third one bends the arms so that the hands stay on the bars, and the legs so that the boots stay where they are.

The hands hold on to the crate, and not to a place in the room.
So when you change how the crate moves in `moss.rig.json`, the hands go with it.

A finger is two round pieces that turn around the ball between them, so the fingers close without a bend.
The face moves in pieces too: the eyebrows move, the two halves of the moustache turn, and the eyes and the mouth change size.
