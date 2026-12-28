#!/usr/bin/env python3
"""The same parts, made by Alchemesh and by other tools, from the start of the program to the file.

    cargo build --release -p alchemesh-cli
    python3 bench/compare/compare.py

A tool that is not on this computer is left out. These say where to find one:

    --blender /path/to/Blender   --openscad /path/to/OpenSCAD
    --python /path/to/python3    with `pip install manifold3d cadquery numpy`

Each run is a new process that makes one part and writes a binary STL. The tools take turns, so a
busy moment of the computer does not fall on one of them. Every file is read again: it has to be
closed, and have the volume that the part has on paper.

`cube` is the start: the time of the program itself, with hardly any work. What a part takes over
the cube of the same turn is its work. Someone who keeps Blender open pays only the work.

Other programs make every number worse, and not all by the same amount. `--quiet 4` waits before each
turn until the load of the computer is under 4. The load of each turn is in the results.
"""
from __future__ import annotations

import argparse
import json
import os
import platform
import re
import shutil
import statistics
import subprocess
import sys
import tempfile
import time
from collections import Counter
from math import pi, sin
from pathlib import Path
from struct import iter_unpack, unpack_from

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
CASES = ["cube", "plate", "case", "ball"]


def circle(r: float, sides: int = 48) -> float:
    return sides / 2 * r * r * sin(2 * pi / sides)


# On paper. The ball has no short formula, so the tools are compared with each other.
VOLUMES = {
    "cube": 1.0,
    "plate": 120 * 80 * 6 - 100 * circle(3) * 6,
    "case": 120 * 80 * 40 - 112 * 72 * 36 + 4 * (circle(5) * 30 - circle(1.5) * 20) - 12 * 4 * 4 * 20,
}


def tools(args: argparse.Namespace) -> dict[str, dict]:
    def python(name: str, script: str) -> dict:
        return {"run": lambda case, out: [args.python, HERE / script, case, out], "version": [args.python, "-c", f"from importlib.metadata import version; print(version('{name}'))"]}

    alchemesh = lambda program: {"run": lambda case, out: [*program, "eval", HERE / f"alchemesh/{case}.alchemesh", "--out", out], "version": [*program, "--version"]}
    return {
        "Alchemesh": alchemesh([args.alchemesh]),
        "Alchemesh, WebAssembly": alchemesh(["node", ROOT / "bin/alchemesh.mjs"]),
        "Manifold": python("manifold3d", "with_manifold.py"),
        "OpenSCAD": {"run": lambda case, out: [args.openscad, "--backend", "Manifold", "--export-format", "binstl", "-o", out, HERE / f"openscad/{case}.scad"], "version": [args.openscad, "--version"]},
        # Its circles stay exact until the file, and this ball would take it minutes.
        "CadQuery": python("cadquery", "with_cadquery.py") | {"cases": ["cube", "plate", "case"], "isExact": True},
        "Blender": {"run": lambda case, out: [args.blender, "--background", "--factory-startup", "--python-exit-code", "1", "-P", HERE / "with_blender.py", "--", case, out], "version": [args.blender, "--version"]},
    }


def version(tool: dict) -> str | None:
    try:
        done = subprocess.run([str(word) for word in tool["version"]], capture_output=True, text=True, timeout=60)
    except (FileNotFoundError, PermissionError):
        return None
    found = re.search(r"\d+\.\d[\w.-]*(?: LTS)?", done.stdout + done.stderr)
    return found.group() if done.returncode == 0 and found else None


def read_stl(path: Path) -> tuple[int, float, bool]:
    """Triangles, volume, and whether every edge has as many triangles on one side as on the other."""
    data = path.read_bytes()
    (count,) = unpack_from("<I", data, 80)
    if len(data) != 84 + 50 * count:
        raise ValueError("not a binary STL")
    volume, edges = 0.0, Counter()
    for *_, ax, ay, az, bx, by, bz, cx, cy, cz, _ in iter_unpack("<12fH", data[84:]):
        volume += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6
        a, b, c = (ax, ay, az), (bx, by, bz), (cx, cy, cz)
        for one, other in ((a, b), (b, c), (c, a)):
            edges[one, other] += 1
    return count, volume, all(edges[other, one] == number for (one, other), number in edges.items())


def machine() -> str:
    if sys.platform == "darwin":
        name = subprocess.run(["sysctl", "-n", "machdep.cpu.brand_string"], capture_output=True, text=True).stdout.strip()
        return f"{name}, macOS {platform.mac_ver()[0]}"
    names = re.findall(r"model name\s*:\s*(.+)", Path("/proc/cpuinfo").read_text()) if sys.platform == "linux" else []
    return f"{names[0] if names else platform.processor()}, {platform.system()} {platform.release()}"


def middle(times: list[float]) -> dict[str, float]:
    return {"median": round(statistics.median(times), 1), "least": round(min(times), 1), "most": round(max(times), 1)}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--runs", type=int, default=7, help="of each part in each tool, after one that does not count")
    parser.add_argument("--alchemesh", default=ROOT / "target/release/alchemesh")
    parser.add_argument("--blender", default=shutil.which("blender") or "/Applications/Blender.app/Contents/MacOS/Blender")
    parser.add_argument("--openscad", default=shutil.which("openscad") or "/Applications/OpenSCAD.app/Contents/MacOS/OpenSCAD")
    parser.add_argument("--python", default=sys.executable, help="with manifold3d and cadquery")
    parser.add_argument("--quiet", type=float, metavar="LOAD", help="wait for a load under this before each turn")
    parser.add_argument("--json", type=Path, help="where to write the numbers")
    args = parser.parse_args()

    everyone = tools(args)
    versions = {name: version(tool) for name, tool in everyone.items()}
    for name in (name for name, found in versions.items() if not found):
        print(f"{name} is not here, so it is left out.")
    here = {name: tool for name, tool in everyone.items() if versions[name]}
    if "Alchemesh" not in here:
        sys.exit("Build Alchemesh first: cargo build --release -p alchemesh-cli")

    # The cube of a tool is right before its parts, so both meet the same computer.
    jobs = [(name, case) for name, tool in here.items() for case in CASES if case in tool.get("cases", CASES)]
    times: dict[tuple[str, str], list[float]] = {job: [] for job in jobs}
    files: dict[tuple[str, str], tuple[int, float, bool]] = {}
    load: list[float] = []
    with tempfile.TemporaryDirectory() as folder:
        for turn in range(args.runs + 1):
            while args.quiet and os.getloadavg()[0] >= args.quiet:
                time.sleep(5)
            if turn:
                load.append(round(os.getloadavg()[0], 1))
            for name, case in jobs:
                out = Path(folder, f"{case}.stl")
                command = [str(word) for word in here[name]["run"](case, out)]
                start = time.perf_counter()
                done = subprocess.run(command, capture_output=True, text=True)
                took = (time.perf_counter() - start) * 1000
                if done.returncode or not out.exists():
                    sys.exit(f"{name} did not make the {case}:\n{done.stdout}{done.stderr}")
                if turn:
                    times[name, case].append(took)
                else:
                    files[name, case] = read_stl(out)
                out.unlink()

    for (name, case), (_, volume, is_closed) in files.items():
        expected = VOLUMES.get(case, files["Alchemesh", case][1])
        # A round hole takes a little more out than one with 48 sides.
        allowed = 2e-3 if here[name].get("isExact") else 1e-5
        if not is_closed or abs(volume / expected - 1) > allowed:
            sys.exit(f"{name} made another {case}: volume {volume:.3f} for {expected:.3f}, closed: {is_closed}")

    result = {"machine": machine(), "date": time.strftime("%Y-%m-%d"), "runs": args.runs, "load": load, "tools": {}}
    for name in here:
        starts = times[name, "cube"]
        parts = {
            case: {"total": middle(totals), "work": middle([total - start for total, start in zip(totals, starts)]), "triangles": files[name, case][0]}
            for case in CASES[1:]
            if (totals := times.get((name, case)))
        }
        result["tools"][name] = {"version": versions[name], "start": middle(times[name, "cube"]), "parts": parts}

    print(f"{result['machine']}. {args.runs} runs. Load of each: {' '.join(map(str, load))}.")
    print("Milliseconds: the median, and the least and the most in brackets.\n")
    print(f"{'':32}{'start':>22}" + "".join(f"{case + ', work':>24}" for case in CASES[1:]))
    show = lambda one: f"{one['median']:.0f} ({one['least']:.0f} to {one['most']:.0f})"
    for name, tool in result["tools"].items():
        print(f"{name + ' ' + tool['version']:32}{show(tool['start']):>22}" + "".join(f"{show(tool['parts'][case]['work']) if case in tool['parts'] else '':>24}" for case in CASES[1:]))
    if args.json:
        args.json.write_text(json.dumps(result, indent=2) + "\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
