# Tuck

A clay frog with a snail on its back.
It jumps from one lily pad to the next, croaks and waves.

- `tuck.alchemesh` is the scene: the frog, the snail and the dish with the two pads. The groups are the bones.
- `tuck.rig.json` has what bends (the trunk, the belly and the two feet) and the three clips.
- `tuck.motion.json` says when each hand and foot holds a pad.

From this folder:

```bash
alchemesh eval --scene --out tuck.glb tuck.alchemesh
alchemesh-edit --input tuck.glb --rig tuck.rig.json --output tuck-moves.glb
alchemesh-edit --input tuck-moves.glb --motion tuck.motion.json --output tuck-holds.glb
```

`tuck-holds.glb` is the one to play.
The second step only plays the clips. The third one keeps the hands and the feet on the pads, which go down when Tuck lands.

The smile is fixed, and the body does not squash or stretch, because a rig moves groups and parts and does not change the shape of a surface.
The throat is a part of its own, so it can swell with `scale`.
Each eyelid is half a ball in a group of its own, so it turns over the eye.
