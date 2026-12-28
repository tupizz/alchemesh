# Fig

A dog with a long back, short legs and ears that come late.
It trots over a low step to a ball, asks somebody to play, and shakes itself.

- `fig.alchemesh` is the scene: the dog and the garden path. The groups are the bones.
- `fig.rig.json` has what bends (the back, the tail, the ears and the legs) and the three clips.
- `fig.motion.json` says when each paw holds the path or the step.

From this folder:

```bash
alchemesh eval --scene --out fig.glb fig.alchemesh
alchemesh-edit --input fig.glb --rig fig.rig.json --output fig-moves.glb
alchemesh-edit --input fig-moves.glb --motion fig.motion.json --output fig-holds.glb
```

`fig-holds.glb` is the one to play.
The second step only plays the clips. The third one bends the legs so that the paws stay on the path and on the step.

A part bends between two bones, and the back of Fig goes over six.
So the script makes it as one lump and cuts it in the middle of each bone.
Both sides of a cut go with the same bone, so it never opens.
The tail, the ears and the legs are made in the same way.

The smile is fixed, because a rig moves groups and parts and does not change the shape of a surface.
A blink makes each eye flat with `scale`.
