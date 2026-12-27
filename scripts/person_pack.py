#!/usr/bin/env python3
# /// script
# requires-python = ">=3.10"
# dependencies = ["numpy>=1.26"]
# ///
"""Make assets/person/person.bin, the body that `person` bends, from GNM Body v4 by Google.

    uv run scripts/person_pack.py

It downloads two files (77 MB, Apache 2.0), checks their hashes and writes the pack.
The same files always give the same pack, byte for byte.
With --model it also writes the packed numbers unpacked, for scripts/person_reference.py.

What it changes in Google's data:
- the left and the right half become mirror images, so the pack holds one half;
- the clear front of the eyes is left out;
- each vertex follows at most four joints;
- numbers are rounded to fixed steps;
- of 352 body directions and 383 face directions it keeps one for the height and the
  expressions in EXPRESSIONS;
- each face gets a region (top, trousers, shoes and so on), with borders on edge loops.
"""

from __future__ import annotations

import argparse
import hashlib
import struct
import urllib.request
import zlib
from collections import deque
from pathlib import Path

import numpy as np

COMMIT = "69a73d4e70c0daacdb2af9e71cc8e52260868781"
SOURCES = {
    "gnm_body.npz": (
        "https://huggingface.co/google/gnm-v4/resolve/8d61589a34a9d2edbaf29a36bf280421f3aab632/v4_0/gnm_body.npz",
        "262c7a3ff1a3b28926b3b251324a58c465eace7a8d1950c9da28f41db3556353",
    ),
    "expression_decoder_model.npz": (
        f"https://raw.githubusercontent.com/google/GNM/{COMMIT}/gnm/shape/data/semantic_sampler/expression_decoder_model.npz",
        "c49f8c409bb179ead7765aaea1606eaf3b7d2220064f8bdfe3db4a1b833eec4a",
    ),
}

FLIP = np.array([-1.0, 1.0, 1.0])
JOINTS_PER_VERTEX = 4
POSITION_STEP = 5e-5
DIRECTION_STEP = 1e-4

# name: (class of Google's expression decoder, sides)
# "both" is the mean of the two sides, "one" moves the person's left side only and is mirrored
# for the right, and "whole" is an uneven face, also mirrored for the other direction.
EXPRESSIONS = {
    "smile": (10, "both"),
    "surprise": (0, "both"),
    "shout": (4, "both"),
    "oh": (9, "both"),
    "kiss": (12, "both"),
    "puff": (8, "both"),
    "tongue": (19, "both"),
    "frown": (11, "both"),
    "grimace": (7, "both"),
    "disgust": (1, "both"),
    "snarl": (18, "both"),
    "squint": (6, "both"),
    "scrunch": (3, "both"),
    "wink": (13, "one"),
    "mouth": (15, "whole"),
}

REGIONS = ["skin", "top", "trousers", "shoes", "hair", "eyes", "irises", "pupils", "teeth", "mouth"]

# The cloth, in metres. The plain part of the trousers: how far it goes around the lowest point between
# the legs, to each side between the buttocks and above the hips behind. The weights change over more of it.
SPAN_BELOW, SPAN_BEHIND, SPAN_UP, SHARE_BELOW = 0.085, 0.055, 0.05, 0.14
# The plain part of the shirt: in front of the spine, to each side, and below the middle of the back.
CHEST_FRONT, CHEST_SIDE, CHEST_DOWN = 0.04, 0.15, 0.03
# How many times the shirt is pulled tight, how many rings of vertices it takes to begin at its
# border, and how far from the joint of an arm.
SHIRT_STEPS, SHIRT_FADE, SHIRT_ARM = 150, 4, 0.07
# How much of a weight can go to another bone in one metre, and how many times it is evened out for that.
STEEPEST, SOFTEN_STEPS = 20.0, 60


def fetch(folder: Path, name: str) -> Path:
    url, sha = SOURCES[name]
    path = folder / name
    if not path.is_file():
        folder.mkdir(parents=True, exist_ok=True)
        print(f"downloading {url}")
        part = path.with_suffix(".part")
        urllib.request.urlretrieve(url, part)
        part.replace(path)
    found = hashlib.sha256(path.read_bytes()).hexdigest()
    if found != sha:
        raise SystemExit(f"{path} is not the file this script was made for: sha256 {found}, expected {sha}")
    return path


class Body:
    """GNM Body with equal halves."""

    def __init__(self, path: Path):
        z = np.load(path, allow_pickle=False)
        self.twin = z["mirror_indices"]
        self.count = len(self.twin)
        self.names = [str(n) for n in z["joint_names"]]
        self.parents = z["joint_parent_indices"]
        self.rig_names = [str(n) for n in z["deformation_rig/joint_names"]]
        self.rig = [z[f"deformation_rig/{k}"] for k in ("control_joint_indices", "twist_driver_indices", "twist_fractions")]
        self.twin_joint = [self.names.index(mirrored(n)) for n in self.names]
        self.twin_rig = np.array([self.rig_names.index(mirrored(n)) for n in self.rig_names])
        self.groups = dict(zip((str(n) for n in z["vertex_group_names"]), z["vertex_groups"] > 0))
        self.verts = self.even(z["template_vertex_positions"])
        self.joints = self.even_joints(z["template_joint_positions"])
        weights = z["deformation_rig/skinning_weights"].astype(np.float64)
        self.weights = (weights + weights[self.twin_rig][:, self.twin]) / 2
        self.quads = z["quads"]
        self.keep = ~self.groups["eye_exteriors"]
        self.skeleton = z["skeletal_pca_mapping"].astype(np.float64)
        scales = len(self.skeleton)
        self.bone_verts = z["vertex_identity_basis"][:scales].astype(np.float64)
        self.bone_joints = z["joint_identity_basis"][:scales].astype(np.float64)
        self.faces_basis = z["expression_basis"]
        self.growth = self.taller()

    def even(self, moves: np.ndarray) -> np.ndarray:
        return (moves.astype(np.float64) + moves[self.twin] * FLIP) / 2

    def even_joints(self, moves: np.ndarray) -> np.ndarray:
        return (moves.astype(np.float64) + moves[self.twin_joint] * FLIP) / 2

    def taller(self) -> tuple[np.ndarray, np.ndarray]:
        """How vertices and joints move for one more metre of skeleton.

        The model gives how bone lengths vary together. Of all the bodies that are one metre
        taller this is the most likely one, so legs, arms and back grow as they do in people.
        """
        top = self.verts[:, 1].argmax()
        rise = (self.bone_verts[:, top, 1] + self.bone_verts[:, self.twin[top], 1]) / 2
        spread = self.skeleton @ rise
        scales = self.skeleton.T @ spread / (spread @ spread)
        return (
            self.even(np.tensordot(scales, self.bone_verts, 1)),
            self.even_joints(np.tensordot(scales, self.bone_joints, 1)),
        )


def mirrored(name: str) -> str:
    if name.startswith("left_"):
        return "right_" + name[5:]
    if name.startswith("right_"):
        return "left_" + name[6:]
    return name


def expression(decoder, kind: int) -> np.ndarray:
    """The middle of what Google's decoder draws for one kind of expression: no random part."""
    latent, kinds = int(decoder["latent_dim"]), int(decoder["condition_dim"])
    x = np.zeros(latent + kinds)
    x[latent + kind] = 1
    layers = len(decoder["activations"])
    for i in range(layers):
        x = x @ decoder[f"kernel_{i}"] + decoder[f"bias_{i}"]
        if i < layers - 1:
            x = np.maximum(x, 0)
    return x


# Regions


def edge_loops(quads: np.ndarray) -> list[list[int]]:
    """Closed lines of edges that go straight on at every vertex with four faces."""
    around: dict[int, list[tuple[int, int]]] = {}
    for quad in quads.tolist():
        for k in range(4):
            around.setdefault(quad[k], []).append((quad[(k + 1) % 4], quad[k - 1]))

    def ahead(before: int, at: int) -> int | None:
        sides = around[at]
        if len(sides) != 4:
            return None
        beside = {a if b == before else b for a, b in sides if before in (a, b)}
        rest = {v for side in sides for v in side} - beside - {before}
        return rest.pop() if len(rest) == 1 else None

    loops, seen = [], set()
    for quad in quads.tolist():
        for k in range(4):
            line = [quad[k], quad[(k + 1) % 4]]
            if frozenset(line) in seen:
                continue
            while (following := ahead(line[-2], line[-1])) is not None and following not in line:
                line.append(following)
            if following == line[0] and ahead(line[-1], line[0]) == line[1]:
                loops.append(line)
                seen.update(frozenset((line[i - 1], line[i])) for i in range(len(line)))
    return loops


def regions(body: Body) -> np.ndarray:
    """One region for each quad. Clothes end on edge loops, so their borders are smooth lines."""
    quads, verts = body.quads, body.verts
    region = np.zeros(len(quads), np.uint8)
    whole = lambda group: body.groups[group][quads].all(1)
    skin = whole("skin")
    loops = edge_loops(quads[skin])
    centres = np.array([verts[loop].mean(0) for loop in loops])
    sizes = np.array([np.linalg.norm(verts[loop] - verts[loop].mean(0), axis=1).mean() for loop in loops])
    joint = lambda name: body.joints[body.names.index(name)]

    def border(start: str, end: str, share: float, widest: float) -> list[int]:
        at = joint(start) + share * (joint(end) - joint(start))
        far = np.linalg.norm(centres - at, axis=1) + np.where((sizes < 0.02) | (sizes > widest), 1.0, 0.0)
        return loops[int(far.argmin())]

    walls = [border("hips", "spine_1", 0.7, 0.2), border("neck", "head", 0.0, 0.2)]
    for side in ("left_", "right_"):
        walls += [
            border(side + "arm", side + "elbow", 0.6, 0.06),
            border(side + "knee", side + "foot", 0.9, 0.06),
        ]
    cut = {frozenset((loop[i - 1], loop[i])) for loop in walls for i in range(len(loop))}

    beside: dict[frozenset, list[int]] = {}
    for q in np.flatnonzero(skin).tolist():
        for k in range(4):
            edge = frozenset((int(quads[q][k - 1]), int(quads[q][k])))
            if edge not in cut:
                beside.setdefault(edge, []).append(q)
    middle = verts[quads].mean(1)

    def flood(name: str, near: np.ndarray) -> None:
        start = int(np.where(skin, np.linalg.norm(middle - near, axis=1), np.inf).argmin())
        todo, value = deque([start]), REGIONS.index(name)
        region[start] = value
        while todo:
            q = todo.popleft()
            for k in range(4):
                for other in beside.get(frozenset((int(quads[q][k - 1]), int(quads[q][k]))), ()):
                    if region[other] != value:
                        region[other] = value
                        todo.append(other)

    flood("top", joint("spine_3"))
    flood("trousers", joint("hips"))
    for side in ("left_", "right_"):
        flood("shoes", joint(side + "toe_base"))
    for group, name in (("eye_interiors", "eyes"), ("irises", "irises"), ("pupils", "pupils"), ("tongue", "mouth"), ("gums", "mouth"), ("teeth", "teeth")):
        region[whole(group)] = REGIONS.index(name)
    region[whole("mouth_sock")] = REGIONS.index("mouth")
    return region


# Clothes


def edges(quads: np.ndarray) -> np.ndarray:
    pairs = np.concatenate([quads[:, [k, (k + 1) % 4]] for k in range(4)])
    return np.unique(np.sort(pairs, 1), axis=0)


def near_mean(pairs: np.ndarray, count: int, share: np.ndarray | None = None):
    """For values at every vertex, the mean of its neighbours."""
    a, b = np.concatenate([pairs, pairs[:, ::-1]]).T
    share = np.ones(len(a)) if share is None else np.concatenate([share, share])
    total = np.bincount(a, share, count)
    total[total == 0] = 1
    return lambda values: np.stack([np.bincount(a, share * column[b], count) for column in values.T], 1) / total[:, None]


def dress(body: Body, region: np.ndarray) -> None:
    """Makes the body under the shirt and the trousers read as cloth, and not as skin with a colour."""
    pairs = edges(body.quads)
    worn = lambda name: np.isin(np.arange(body.count), body.quads[region == REGIONS.index(name)])
    joint = lambda name: body.joints[body.names.index(name)]
    x, y, z = body.verts.T
    top, trousers = worn("top"), worn("trousers")

    # Between the legs and between the buttocks
    middle = trousers & (body.twin == np.arange(body.count))
    lowest = np.where(middle, y, np.inf).argmin()
    below = np.linalg.norm((body.verts - body.verts[lowest]) * (1, 1, 0.6), axis=1)
    behind = (z < z[lowest]) & (np.abs(x) < SPAN_BEHIND) & (y < joint("hips")[1] + SPAN_UP)
    seat = trousers & ((below < SPAN_BELOW) | behind)
    chest = top & (z > joint("spine_3")[2] + CHEST_FRONT) & (np.abs(x) < CHEST_SIDE) & (y > joint("spine_2")[1] - CHEST_DOWN)

    moves, joints = body.growth
    for part in (seat, chest):
        smooth = Plain(pairs, part)
        smooth.fill(body.verts, bends=True)
        smooth.fill(moves, bends=True)
    weights = body.weights.T.copy()
    Plain(pairs, trousers & ((below < SHARE_BELOW) | behind)).fill(weights, bends=False)
    body.weights = weights.T
    body.verts, body.growth = body.even(body.verts), (body.even(moves), joints)
    stretch_shirt(body, top, pairs)


def soften(body: Body) -> None:
    """Takes away the steps in the weights: two near vertices that follow different bones tear apart."""
    pairs = edges(body.quads[body.keep[body.quads].all(1)])
    apart = np.linalg.norm(body.verts[pairs[:, 0]] - body.verts[pairs[:, 1]], axis=1)
    weights = body.weights.T.copy()
    for _ in range(SOFTEN_STEPS):
        steep = np.abs(weights[pairs[:, 0]] - weights[pairs[:, 1]]).sum(1) / 2 > STEEPEST * apart
        if not steep.any():
            break
        rough = np.isin(np.arange(body.count), pairs[steep])
        beside = pairs[rough[pairs].any(1)]
        mean = near_mean(beside, body.count, 1 / np.maximum(apart[rough[pairs].any(1)], 1e-5))(weights)
        weights[rough] = 0.3 * weights[rough] + 0.7 * mean[rough]
    body.weights = (weights.T + weights.T[body.twin_rig][:, body.twin]) / 2


class Plain:
    """A part of the surface that forgets where it was and goes on evenly from what is around it."""

    def __init__(self, pairs: np.ndarray, part: np.ndarray):
        near = part.copy()
        for _ in range(2):
            near[pairs[near[pairs].any(1)]] = True
        self.near = np.flatnonzero(near)
        self.free = part[self.near]
        place = np.full(len(part), -1)
        place[self.near] = np.arange(len(self.near))
        a, b = place[pairs[near[pairs].all(1)]].T
        beside = np.zeros((len(self.near), len(self.near)))
        beside[a, b] = beside[b, a] = 1
        self.level = np.eye(len(self.near)) - beside / beside.sum(1, keepdims=True)

    def fill(self, values: np.ndarray, bends: bool) -> None:
        """With `bends` it also goes on in the direction of what is around it, as a thin plate does."""
        rule = (self.level @ self.level if bends else self.level)[self.free]
        known = values[self.near[~self.free]]
        values[self.near[self.free]] = np.linalg.solve(rule[:, self.free], -rule[:, ~self.free] @ known)


def stretch_shirt(body: Body, top: np.ndarray, pairs: np.ndarray) -> None:
    """Cloth goes over a hollow and not into it, so the surface moves outwards only."""
    mean = near_mean(pairs, body.count)
    loose = top.astype(float)[:, None]
    for _ in range(SHIRT_FADE):
        loose = np.where(top[:, None], np.minimum(loose, mean(loose)), 0)
    for side in ("left_arm", "right_arm"):
        far = np.linalg.norm(body.verts - body.joints[body.names.index(side)], axis=1)
        loose = loose * np.clip((far - SHIRT_ARM) / SHIRT_ARM, 0, 1)[:, None]
    for _ in range(SHIRT_STEPS):
        a, b, c, d = body.verts[body.quads].transpose(1, 0, 2)
        across = np.cross(c - a, d - b)
        normal = np.stack([np.bincount(body.quads.ravel(), np.repeat(axis, 4), body.count) for axis in across.T], 1)
        normal /= np.maximum(np.linalg.norm(normal, axis=1, keepdims=True), 1e-12)
        out = ((mean(body.verts) - body.verts) * normal).sum(1, keepdims=True)
        body.verts = body.verts + 0.5 * loose * np.maximum(out, 0) * normal
    body.verts = body.even(body.verts)


# Writing


class Half:
    """The person's left half, in an order in which each vertex is near the one before."""

    def __init__(self, body: Body, region: np.ndarray):
        n = np.arange(body.count)
        self.middle = body.twin == n
        left = body.keep & (self.middle | (body.verts[:, 0] > 0))
        assert (left | left[body.twin])[body.keep].all() and not (left & left[body.twin] & ~self.middle).any()
        inside = left[body.quads].all(1)
        across = body.keep[body.quads].all(1) & ~inside & ~left[body.twin][body.quads].all(1)
        quads, kinds = walk(body.quads[inside], region[inside])
        self.order = np.array(list(dict.fromkeys(quads.ravel().tolist() + np.flatnonzero(left).tolist())))
        place = np.full(body.count, -1)
        place[self.order] = np.arange(len(self.order))
        self.quads, self.kinds = place[quads], kinds
        mirror = len(self.order) + np.cumsum(~self.middle[self.order]) - 1
        self.of_twin = np.where(self.middle[self.order], np.arange(len(self.order)), mirror)
        crossing = body.quads[across]
        self.across = np.where(left[crossing], place[crossing], self.of_twin[place[body.twin[crossing]]])
        self.across_kinds = region[across]


def walk(quads: np.ndarray, kinds: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    beside: dict[frozenset, list[int]] = {}
    edges = [[frozenset((quad[k - 1], quad[k])) for k in range(4)] for quad in quads.tolist()]
    for q, sides in enumerate(edges):
        for side in sides:
            beside.setdefault(side, []).append(q)
    done, order = np.zeros(len(quads), bool), []
    for first in range(len(quads)):
        if done[first]:
            continue
        done[first] = True
        todo = deque([first])
        while todo:
            q = todo.popleft()
            order.append(q)
            for side in edges[q]:
                for other in beside[side]:
                    if not done[other]:
                        done[other] = True
                        todo.append(other)
    return quads[order], kinds[order]


def planes(values: np.ndarray) -> bytes:
    """Whole numbers as 16 bits, the sign in the lowest one, all low bytes and then all high ones."""
    values = np.asarray(values, np.int64).ravel()
    folded = np.where(values < 0, -2 * values - 1, 2 * values)
    assert folded.max(initial=0) < 65536, folded.max()
    return (folded & 255).astype(np.uint8).tobytes() + (folded >> 8).astype(np.uint8).tobytes()


def guesses(quads: np.ndarray, count: int) -> list[tuple[int, int, int]]:
    """For each vertex, three earlier ones (a, b, c) that guess it as a + b - c."""
    seen, out = -1, []
    for quad in quads.tolist():
        for k in range(4):
            v = quad[k]
            if v <= seen:
                continue
            a, c, b = quad[k - 1], quad[k - 2], quad[(k + 1) % 4]
            if max(a, b, c) < v:
                out.append((a, b, c))
            else:
                near = next((n for n in (a, b) if n < v), max(v - 1, 0))
                out.append((near, near, near))
            seen = v
    return out + [(v - 1, v - 1, v - 1) for v in range(len(out), count)]


def steps(values: np.ndarray, step: float, guess) -> tuple[bytes, np.ndarray]:
    """Positions rounded to a step, as the difference from their guesses, and what is read back."""
    whole = np.round(values / step).astype(np.int64)
    a, b, c = np.array(guess).T
    before = whole[a] + whole[b] - whole[c]
    before[0] = 0
    return b"".join(planes(axis) for axis in (whole - before).T), whole * step


def text(value: str) -> bytes:
    raw = value.encode()
    return bytes([len(raw)]) + raw


def bytes_of_weights(weights: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    top = np.argsort(-weights, 0, kind="stable")[:JOINTS_PER_VERTEX]
    share = np.take_along_axis(weights, top, 0)
    share = np.round(share / share.sum(0) * 255).astype(int)
    share[0] += 255 - share.sum(0)
    assert (share >= 0).all()
    return np.where(share > 0, top, 0), share


def write_model(path: Path, half: Half, body: Body, parts: dict) -> None:
    """The numbers of the pack for both halves, so that Google's own code can bend the same body."""
    twin = half.of_twin
    left_count, count = len(twin), int(twin.max()) + 1
    source = np.zeros(count, int)
    source[twin] = np.arange(left_count)
    source[:left_count] = np.arange(left_count)
    right = np.arange(count) >= left_count

    def whole(left: np.ndarray, other: np.ndarray | None = None) -> np.ndarray:
        other = left if other is None else other
        return np.where(right[:, None], other[source] * FLIP, left[source]).astype(np.float32)

    top, share = parts["weights"]
    weights = np.zeros((len(body.rig_names), count))
    for k in range(JOINTS_PER_VERTEX):
        joint = np.where(right, body.twin_rig[top[k][source]], top[k][source])
        np.add.at(weights, (joint, np.arange(count)), share[k][source] / 255)
    names, faces = [], []
    for name, sides, read in parts["expressions"]:
        if sides == "both":
            names.append(name)
            faces.append(whole(read[0]))
            continue
        still = np.zeros_like(read[0])
        left, other = (read[0], still) if sides == "one" else read
        names += [name + "_left", name + "_right"]
        faces += [whole(left, other), whole(other, left)]
    taller, joints = parts["height"]
    np.savez(
        path,
        google=np.where(right, body.twin[half.order[source]], half.order[source]),
        template=whole(parts["positions"]),
        joints=body.joints.astype(np.float32),
        taller=whole(taller),
        taller_joints=joints.astype(np.float32),
        weights=weights.astype(np.float32),
        expression_names=names,
        expressions=np.array(faces),
    )


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--cache", type=Path, default=Path.home() / ".cache/alchemesh/gnm")
    ap.add_argument("--out", type=Path, default=Path(__file__).parent.parent / "assets/person/person.bin")
    ap.add_argument("--model", type=Path, help="also write the packed numbers as .npz, for scripts/person_reference.py")
    args = ap.parse_args()

    body = Body(fetch(args.cache, "gnm_body.npz"))
    decoder = np.load(fetch(args.cache, "expression_decoder_model.npz"), allow_pickle=False)
    region = regions(body)
    dress(body, region)
    soften(body)
    half = Half(body, region)
    guess = guesses(half.quads, len(half.order))
    out: list[tuple[str, bytes]] = []

    # Joints, and the ones that share out a twist
    control, driver, fraction = body.rig
    raw = struct.pack("<B", len(body.names))
    for name, parent, at in zip(body.names, body.parents, body.joints):
        raw += text(name) + struct.pack("<b3f", parent, *at)
    twisting = np.flatnonzero(driver >= 0)
    raw += struct.pack("<BB", len(body.rig_names), len(twisting))
    for i in twisting.tolist():
        raw += struct.pack("<4B", i, control[i], driver[i], round(float(fraction[i]) * 4))
    raw += bytes(body.twin_rig.tolist())
    out.append(("joints", raw))

    # Faces: how far each corner is behind the newest vertex
    corners = half.quads.ravel()
    newest = np.concatenate([[-1], np.maximum.accumulate(corners)[:-1]]) + 1
    raw = struct.pack("<III", len(half.order), len(half.quads), len(half.across))
    raw += planes(newest - corners) + half.across.astype("<u4").tobytes() + bytes(half.kinds.tolist()) + bytes(half.across_kinds.tolist())
    raw += np.packbits(half.middle[half.order], bitorder="little").tobytes()
    raw += bytes([len(REGIONS)]) + b"".join(map(text, REGIONS))
    out.append(("faces", raw))

    raw, verts = steps(body.verts[half.order], POSITION_STEP, guess)
    out.append(("positions", struct.pack("<f", POSITION_STEP) + raw))
    top, share = bytes_of_weights(body.weights[:, half.order])
    out.append(("weights", top.astype(np.uint8).tobytes() + share.astype(np.uint8).tobytes()))

    moves, moved_joints = body.growth
    raw, taller = steps(moves[half.order], 2 * DIRECTION_STEP, guess)
    out.append(("height", struct.pack("<f", 2 * DIRECTION_STEP) + moved_joints.astype("<f4").tobytes() + raw))

    faces = []
    raw = bytes([len(EXPRESSIONS)])
    for name, (kind, sides) in EXPRESSIONS.items():
        coefficients = expression(decoder, kind)
        moves = np.tensordot(coefficients, body.faces_basis, 1)
        blocks = [moves] if sides == "one" else [body.even(moves)] if sides == "both" else [moves, moves[body.twin] * FLIP]
        raw += text(name) + bytes([["both", "one", "whole"].index(sides)]) + struct.pack("<f", DIRECTION_STEP)
        read = []
        for block in blocks:
            if sides != "whole":
                block = np.where(half.middle[:, None], block * (0, 1, 1), block)
            packed, back = steps(block[half.order], DIRECTION_STEP, guess)
            raw += packed
            read.append(back)
        faces.append((name, sides, read))
    out.append(("expressions", raw))

    data = b"".join(part for _, part in out)
    squeeze = zlib.compressobj(9, zlib.DEFLATED, -15)
    packed = b"PERSON\x00\x01" + struct.pack("<II", len(data), zlib.crc32(data)) + squeeze.compress(data) + squeeze.flush()
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_bytes(packed)
    for name, part in out:
        squeeze = zlib.compressobj(9, zlib.DEFLATED, -15)
        print(f"{name:12} {len(squeeze.compress(part) + squeeze.flush()):8,} B")
    print(f"{args.out} {len(packed):,} B, {len(half.order):,} vertices in a half, sha256 {hashlib.sha256(packed).hexdigest()}")
    if args.model:
        write_model(
            args.model,
            half,
            body,
            {"positions": verts, "weights": (top, share), "height": (taller, moved_joints), "expressions": faces},
        )


if __name__ == "__main__":
    main()
