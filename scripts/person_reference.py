#!/usr/bin/env python3
# /// script
# requires-python = ">=3.12"
# dependencies = ["google-gnm @ git+https://github.com/google/GNM@69a73d4e70c0daacdb2af9e71cc8e52260868781"]
# ///
"""Ask Google's own GNM code where it takes the packed body, for the tests of alchemesh-person.

    uv run scripts/person_pack.py --model /tmp/person.npz
    uv run scripts/person_reference.py /tmp/person.npz

The answer has some vertices for every joint of the body. --all keeps every vertex.
"""

import argparse
import json
from pathlib import Path

import numpy as np
from gnm.shape import gnm_numpy

DATA = Path(__file__).parent.parent / "crates/alchemesh-person/tests/data/google.json"


def turn(axis: tuple[float, float, float], degrees: float) -> np.ndarray:
    return np.radians(degrees) * np.array(axis, float) / np.linalg.norm(axis)


def both(name: str, axis: tuple[float, float, float], degrees: float) -> dict:
    x, y, z = axis
    return {"left_" + name: turn(axis, degrees), "right_" + name: turn((x, -y, -z), degrees)}


def cases(names: list[str]) -> list[dict]:
    """Turns are in GNM's axes: x to the person's left, y up, z forward."""
    rng = np.random.default_rng(7)
    anything = lambda size: {name: rng.normal(0, size, 3) for name in names}
    return [
        {"name": "as drawn", "taller": 0.0, "face": {}, "turns": {}},
        {"name": "tall and smiling", "taller": 0.15, "face": {"smile": 1.0}, "turns": {}},
        {"name": "short, a wink and half a shout", "taller": -0.13, "face": {"wink_left": 1.0, "shout": 0.5, "mouth_right": 0.7}, "turns": {}},
        {"name": "squat", "taller": 0.05, "face": {}, "turns": both("leg", (1, 0, 0), -110) | both("knee", (1, 0, 0), 130) | both("foot", (1, 0, 0), -20)},
        {"name": "twisted limbs", "taller": 0.0, "face": {}, "turns": both("hand", (1, -1, 0), 80) | both("arm", (1, -1, 0), 75) | both("leg", (0, 1, 0), 40) | both("foot", (0, 1, 0), 30)},
        {"name": "every joint a little", "taller": 0.1, "face": {"surprise": 0.6}, "turns": anything(0.35), "shift": [0.3, -0.2, 0.5]},
        {"name": "every joint a lot", "taller": -0.1, "face": {}, "turns": anything(0.9)},
        {"name": "heavy with short legs", "taller": 0.0, "face": {}, "turns": {}, "proportions": {"build": 1.0, "legs": -1.0, "hip_width": 0.5}},
        {"name": "thin, with another face, and squats", "taller": 0.1, "face": {"smile": 0.5}, "turns": both("leg", (1, 0, 0), -110) | both("knee", (1, 0, 0), 130), "proportions": {"build": -1.0, "waist": -0.6, "arms": 1.0}, "looks": 5},
        {"name": "wide shoulders and every joint", "taller": -0.1, "face": {}, "turns": anything(0.35), "proportions": {"shoulders": 1.0, "waist": 1.0, "hip_width": -1.0}, "looks": 12},
    ]


def quaternion(rotation: np.ndarray) -> list[float]:
    angle = np.linalg.norm(rotation)
    return [*(rotation * np.sinc(angle / 2 / np.pi) / 2), np.cos(angle / 2)]


def span(google: gnm_numpy.GNM, identity: np.ndarray, at: np.ndarray) -> float:
    """From the sole to the top of the head, before any pose."""
    still = np.zeros((google.num_joints, 3), np.float32)
    verts = google(identity=identity, expression=np.zeros(google.expression_dim, np.float32), rotations=still, translation=np.zeros(3, np.float32))
    return float(np.ptp(np.asarray(verts)[at, 1]))


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("model", type=Path)
    ap.add_argument("--cache", type=Path, default=Path.home() / ".cache/alchemesh/gnm")
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--out", type=Path, default=DATA)
    args = ap.parse_args()

    pack = np.load(args.model, allow_pickle=False)
    with np.load(args.cache / "gnm_body.npz", allow_pickle=False) as file:
        fields = dict(file)
    # The numbers of the pack in the places of Google's file, and the rest of the file as it was.
    at = pack["google"]
    faces = [str(name) for name in pack["expression_names"]]
    fields["template_vertex_positions"][at] = pack["template"]
    fields["template_joint_positions"][:] = pack["joints"]
    fields["deformation_rig/skinning_weights"][:, at] = pack["weights"]
    fields["vertex_identity_basis"][0, at] = pack["taller"]
    fields["joint_identity_basis"][0] = pack["taller_joints"]
    # Each proportion and each face takes the place of one of the directions after it.
    ways = [str(name) for name in pack["proportion_names"]]
    fields["vertex_identity_basis"][1 : 1 + len(ways), at] = pack["proportions"]
    fields["joint_identity_basis"][1 : 1 + len(ways)] = pack["proportion_joints"]
    first = 1 + len(ways)
    fields["vertex_identity_basis"][first : first + len(pack["faces"]), at] = pack["faces"]
    fields["joint_identity_basis"][first : first + len(pack["faces"])] = pack["face_joints"]
    fields["expression_basis"][: len(faces), at] = pack["expressions"]
    # The halves are equal now, so the bones that share out a twist point a little elsewhere.
    names = [str(name) for name in fields["joint_names"]]
    frames = fields["bone_aligned_template_joint_orientations"]
    for start, end in (("arm", "elbow"), ("elbow", "hand"), ("leg", "knee"), ("knee", "foot")):
        for side in ("left_", "right_"):
            joint = names.index(side + start)
            bone = pack["joints"][names.index(side + end)] - pack["joints"][joint]
            along = bone / np.linalg.norm(bone)
            along *= np.sign(along @ frames[joint][:, 2])  # the right side points back along its bone
            assert along @ frames[joint][:, 2] > 0.9999
            across = np.cross(along, frames[joint][:, 0])
            across /= np.linalg.norm(across)
            frames[joint] = np.stack([np.cross(across, along), across, along], 1)
    changed = args.model.with_suffix(".gnm.npz")
    np.savez(changed, **fields)
    google = gnm_numpy.GNM.from_custom_file(str(changed))
    changed.unlink()

    if args.all:
        chosen = np.arange(len(at))
    else:
        weights = pack["weights"]
        shared = np.flatnonzero((weights > 0.1).sum(0) >= 3)
        spread = np.random.default_rng(3).choice(shared, 60, replace=False)
        moving = np.argsort(-np.linalg.norm(pack["expressions"], axis=2), 1)[:, 0]
        chosen = np.unique(np.concatenate([weights.argmax(1), spread, moving]))

    answers = []
    for case in cases(names):
        rotations = np.zeros((len(names), 3), np.float32)
        for name, rotation in case["turns"].items():
            rotations[names.index(name)] = rotation
        identity = np.zeros(google.identity_dim, np.float32)
        identity[0] = case["taller"]
        if case.get("looks"):
            identity[first + case["looks"] - 1] = 1
        height = span(google, identity, at)
        for name, share in case.get("proportions", {}).items():
            identity[1 + ways.index(name)] = share
        # A proportion leaves the height, also where another point of the head is the highest one now.
        identity[0] += height - span(google, identity, at)
        expression = np.zeros(google.expression_dim, np.float32)
        for name, share in case["face"].items():
            expression[faces.index(name)] = share
        verts = google(
            identity=identity,
            expression=expression,
            rotations=google.world_aligned_to_bone_aligned_rotations(rotations),
            translation=np.array(case.get("shift", [0, 0, 0]), np.float32),
        )
        answers.append({
            "name": case["name"],
            "taller": case["taller"],
            "face": case["face"],
            "proportions": case.get("proportions", {}),
            "looks": case.get("looks", 0),
            "turns": {name: [round(float(q), 9) for q in quaternion(rotation)] for name, rotation in case["turns"].items()},
            "shift": case.get("shift", [0, 0, 0]),
            "verts": [[round(float(c), 6) for c in p] for p in np.asarray(verts)[at[chosen]]],
        })
    args.out.parent.mkdir(parents=True, exist_ok=True)
    lines = ",\n".join(json.dumps(answer, separators=(",", ":")) for answer in answers)
    args.out.write_text(f'{{"height":{float(pack["template"][:, 1].max()):.7f},"vertices":{json.dumps(chosen.tolist(), separators=(",", ":"))},"cases":[\n{lines}\n]}}\n')
    print(f"{args.out}: {len(answers)} cases, {len(chosen)} vertices each")


if __name__ == "__main__":
    main()
