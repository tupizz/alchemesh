#!/usr/bin/env python3
"""CPU time of the operations that promise to be fast.

These used to be time limits inside the test suite, where a busy machine failed them. Here they are
measurements: each workload runs the real program several times and reports the lowest CPU time
(user + system) of the process, start-up included. CPU time leaves out the wait for a free core.

    cargo build --release -p alchemesh-cli -p alchemesh-mcp -p alchemesh-cad
    python3 bench/speed_promises.py
    python3 bench/speed_promises.py --baseline-dir /path/to/other/release

Every run must succeed. Nothing here fails because it was slow.
"""
from __future__ import annotations

import argparse
import json
import random
import resource
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def tetrahedra(shells: list[list[tuple[float, float, float]]]) -> str:
    lines = [f"v {x!r} {y!r} {z!r}" for shell in shells for x, y, z in shell]
    for k in range(len(shells)):
        a, b, c, d = (4 * k + i for i in (1, 2, 3, 4))
        lines += [f"f {a} {c} {b}", f"f {a} {b} {d}", f"f {b} {c} {d}", f"f {c} {a} {d}"]
    return "\n".join(lines) + "\n"


def slivers(n: int) -> str:
    """Thin parallel diagonal shells: their axis-aligned boxes all overlap."""
    step, w = 5.0 / n, min(1.25 / n, 0.001)
    return tetrahedra(
        [[(k * step, 0, 0), (k * step + w, 0, 0), (k * step + 10, 10, 0), (k * step, 0, w)] for k in range(n)]
    )


def loose_shells(n: int) -> str:
    """A jittered grid of small separate shells, as in an import made of many pieces."""
    rnd, side = random.Random(1), round(n ** (1 / 3)) + 1
    shells = []
    for k in range(n):
        x, y, z = (i + rnd.random() * 0.2 for i in (k % side, k // side % side, k // side**2))
        shells.append([(x, y, z), (x + 0.5, y + 0.05, z), (x + 0.1, y + 0.5, z + 0.05), (x + 0.2, y + 0.2, z + 0.6)])
    return tetrahedra(shells)


def dense(obj: str, target: int) -> str:
    """Split every triangle of an OBJ into four until there are at least `target`."""
    rows = [line.split() for line in obj.splitlines()]
    verts = [tuple(map(float, r[1:4])) for r in rows if r and r[0] == "v"]
    polys = [[int(i.split("/")[0]) - 1 for i in r[1:]] for r in rows if r and r[0] == "f"]
    tris = [(p[0], p[i], p[i + 1]) for p in polys for i in range(1, len(p) - 1)]
    while len(tris) < target:
        middle: dict[tuple[int, int], int] = {}

        def mid(a: int, b: int) -> int:
            key = (min(a, b), max(a, b))
            if key not in middle:
                middle[key] = len(verts)
                verts.append(tuple((p + q) / 2 for p, q in zip(verts[a], verts[b])))
            return middle[key]

        split = []
        for a, b, c in tris:
            ab, bc, ca = mid(a, b), mid(b, c), mid(c, a)
            split += [(a, ab, ca), (ab, b, bc), (ca, bc, c), (ab, bc, ca)]
        tris = split
    return "".join(f"v {x!r} {y!r} {z!r}\n" for x, y, z in verts) + "".join(
        f"f {a + 1} {b + 1} {c + 1}\n" for a, b, c in tris
    )


def session(evals: int) -> str:
    """One MCP session: a dense part, then many small evals that report the whole scene again."""
    codes = ["base = sphere(1.5, segs=96, rings=48)"] + [f"n = {i}" for i in range(evals)]
    return "".join(
        json.dumps({"jsonrpc": "2.0", "id": i, "method": "tools/call", "params": {"name": "eval", "arguments": {"code": c}}})
        + "\n"
        for i, c in enumerate(codes)
    )


def cpu_ms(cmd: list[str], cwd: Path, stdin: str, reps: int) -> float:
    best = float("inf")
    for _ in range(reps):
        before = resource.getrusage(resource.RUSAGE_CHILDREN)
        done = subprocess.run(cmd, cwd=cwd, input=stdin, text=True, capture_output=True, check=True)
        after = resource.getrusage(resource.RUSAGE_CHILDREN)
        if '"isError":true' in done.stdout:  # the MCP server reports a failed call and still exits with 0
            raise SystemExit(f"{cmd[0]}: a call failed: {done.stdout[:300]}")
        best = min(best, after.ru_utime + after.ru_stime - before.ru_utime - before.ru_stime)
    return best * 1000


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--bin-dir", type=Path, default=ROOT / "target/release")
    ap.add_argument("--baseline-dir", type=Path, help="folder with the binaries to compare against")
    ap.add_argument("--reps", type=int, default=5)
    args = ap.parse_args()
    dirs = [d.resolve() for d in (args.bin_dir, args.baseline_dir) if d]

    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        plate = 'units("mm")\nplate = box(60, 40, 10) | cut(box(30, 20, 6, at=(0, 0, 5)))\n'
        subprocess.run(
            [str(dirs[0] / "alchemesh"), "eval", "--out", "plate.obj", "-"],
            cwd=work, input=plate, text=True, capture_output=True, check=True,
        )
        plate_obj = dense((work / "plate.obj").read_text(), 50_000)
        (work / "dense.obj").write_text(plate_obj)
        (work / "slivers.obj").write_text(slivers(8000))
        (work / "loose.obj").write_text(loose_shells(6000))
        pins = "pts = [(10*cos(2*pi*i/30), 10*sin(2*pi*i/30), 0) for i in range(30)]\npins = cyl(0.2, 1, segs=16, at=pts)\n"
        workloads = [
            ("empty script (start-up)", ["alchemesh", "eval", "-"], "p = box(1, 1, 1)\n"),
            ("overlap check, 8,000 slivers", ["alchemesh", "eval", "--strict", "-"], 'p = load("slivers.obj")\n'),
            ("overlap check, 6,000 loose shells", ["alchemesh", "eval", "--strict", "-"], 'p = load("loose.obj")\n'),
            ("1,000,000 blank lines", ["alchemesh", "eval", "-"], "\n" * 1_000_000 + "p = box(1, 1, 1)\n"),
            ("30 separate pins with at=[...]", ["alchemesh", "eval", "--strict", "-"], pins),
            ("preview, 512 px", ["alchemesh", "eval", "--render", "p.png", "-"], "p = box(4, 2, 0.4) | cut(cyl(0.5, 1))\n"),
            ("50 evals beside a dense part", ["alchemesh-mcp"], session(50)),
            (f"cnc-check, {plate_obj.count('f '):,} triangles", ["alchemesh-cad", "cnc-check", "dense.obj"], ""),
        ]
        print("| workload | CPU ms |" + (" baseline CPU ms |" if args.baseline_dir else ""))
        print("|---|---:|" + ("---:|" if args.baseline_dir else ""))
        for name, (program, *rest), stdin in workloads:
            times = [cpu_ms([str(d / program), *rest], work, stdin, args.reps) for d in dirs]
            print(f"| {name} | " + " | ".join(f"{t:.1f}" for t in times) + " |", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
