"""How a release is signed and drafted, seen from outside: `python3 tests/release.py`, on a Mac.

The packages, `lipo`, `tar` and `scripts/release.py` are real. Small programs take the place of what Apple and GitHub
decide: `xcodebuild`, `codesign`, `spctl`, `xattr` and `gh`. They write each call to a file, and Apple's list of
accepted programs is a folder with one file per SHA-256.
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import signal
import subprocess
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ARCHS = {"aarch64": "arm64", "x86_64": "x86_64"}
COMMIT = "c" * 40

OUTSIDE = r'''
import hashlib, json, os, pathlib, plistlib, shutil, subprocess, sys
name, args = pathlib.Path(sys.argv[0]).name, sys.argv[1:]
world = pathlib.Path(os.environ["WORLD"])
with (world / "calls").open("a") as calls:
    calls.write(json.dumps([name, *args]) + "\n")
state = json.loads((world / "state").read_text())
value = lambda flag: args[args.index(flag) + 1]

if name == "xcodebuild":
    archive = pathlib.Path(value("-archivePath"))
    app = archive / "Products/Applications/Alchemesh.app"
    if "-exportArchive" in args:
        if state["send"] == "refused":
            sys.exit("error: exportArchive No Accounts")
        for program in (app / "Contents/Helpers").iterdir():
            about = subprocess.run(["/usr/bin/codesign", "-dv", program], capture_output=True, text=True).stderr
            if "runtime" not in about:
                sys.exit("error: exportArchive Hardened Runtime is Not Enabled")
            subprocess.run(["/usr/bin/codesign", "--force", "-s", "-", program], check=True, capture_output=True)
            for arch in "arm64", "x86_64":
                slice_ = world / "slice"
                subprocess.run(["lipo", program, "-thin", arch, "-output", slice_], check=True)
                (world / "accepted" / hashlib.sha256(slice_.read_bytes()).hexdigest()).touch()
        if state["send"] == "interrupted":
            os.kill(os.getppid(), 9)
            sys.exit(1)
        info = plistlib.loads((archive / "Info.plist").read_bytes())
        info["Distributions"] = [{"uploadEvent": {"state": "success"}}]
        (archive / "Info.plist").write_bytes(plistlib.dumps(info))
    elif state["apple"] == "processing":
        os.kill(os.getppid(), 2)
        sys.exit("error: exportNotarizedApp The archive is processing")
    elif state["apple"] == "invalid":
        sys.exit("error: exportNotarizedApp The archive was rejected")
    else:
        shutil.copytree(app, pathlib.Path(value("-exportPath")) / app.name)
elif name == "codesign" and "--sign" in args:
    sys.exit(subprocess.run(["/usr/bin/codesign", *args]).returncode)
elif name in ("codesign", "spctl"):
    accepted = world / "accepted" / hashlib.sha256(pathlib.Path(args[-1]).read_bytes()).hexdigest()
    sys.exit(0 if accepted.exists() else 3)
elif name == "gh":
    if args[:2] == ["run", "download"]:
        shutil.copytree(world / "runs" / args[2], value("--dir"), dirs_exist_ok=True)
    elif args[:2] == ["run", "view"]:
        print(json.dumps({"status": "completed", "conclusion": state["conclusion"]}))
    elif args[:2] == ["run", "list"]:
        runs = {"release-macos-windows.yml": 1, "server-release.yml": 2}
        found = value("--commit") == state["built"] and "success" in args
        print(json.dumps([{"databaseId": runs[value("--workflow")]}] if found else []))
    elif args[0] == "api":
        print("c" * 40)
    elif args[:2] == ["release", "view"] and not state["release"]:
        sys.exit("release not found")
    elif args[:2] == ["release", "create"]:
        files = [pathlib.Path(one) for one in args if pathlib.Path(one).is_file()]
        (world / "draft").mkdir()
        for one in files:
            shutil.copy(one, world / "draft")
'''

PROGRAM = r"""
#include <stdio.h>
#include <string.h>
int main(int n, char **a) {
  if (n > 3 && !strcmp(a[1], "eval")) { FILE *f = fopen(a[3], "w"); fputs("glTF", f); return fclose(f); }
  puts(NAME " 1.2.3");
  return 0;
}
"""


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def contents(package: Path) -> dict[str, tuple[int, bytes | None]]:
    with tarfile.open(package) as tar:
        return {one.name: (one.mode, tar.extractfile(one).read() if one.isfile() else None) for one in tar}


class Release(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.world = Path(folder.name)
        self.work = self.world / "work"
        (self.world / "accepted").mkdir()
        (self.world / "calls").touch()
        self.state(send="works", apple="accepted", conclusion="success", built=COMMIT, release=False)
        shutil.copytree(self.built, self.world / "runs")

    @classmethod
    def setUpClass(cls) -> None:
        folder = tempfile.TemporaryDirectory()
        cls.addClassCleanup(folder.cleanup)
        cls.built = Path(folder.name) / "runs"
        cls.outside = Path(folder.name) / "bin"
        cls.outside.mkdir()
        for one in "xcodebuild", "codesign", "spctl", "xattr", "gh":
            (cls.outside / one).write_text(f"#!{sys.executable}{OUTSIDE}")
            (cls.outside / one).chmod(0o755)
        for cpu in ARCHS:
            cls.package(1, f"alchemesh-macos-{cpu}", {
                f"alchemesh-macos-{cpu}.tar.gz": ["alchemesh", "alchemesh-mcp"],
                f"alchemesh-server-macos-{cpu}.tar.gz": ["alchemesh-server"],
            }, ARCHS[cpu])
        cls.package(1, "alchemesh-windows-x86_64", {"alchemesh-windows-x86_64.zip": []})
        cls.package(2, "alchemesh-static-linux-x86_64", {
            "alchemesh-linux-x86_64-musl.tar.gz": [], "alchemesh_1.2.3_amd64.deb": [],
        })

    @classmethod
    def package(cls, run: int, artifact: str, packages: dict[str, list[str]], arch: str = "") -> None:
        folder = cls.built / f"{run}/{artifact}"
        inside = cls.built.parent / "inside"
        (inside / "person").mkdir(parents=True, exist_ok=True)
        (inside / "person/person.bin").write_bytes(b"body")
        (inside / "LICENSE").write_text("GPL")
        folder.mkdir(parents=True)
        for name, programs in packages.items():
            for program in programs:
                subprocess.run(["clang", "-arch", arch, f'-DNAME="{program}"', "-xc", "-", "-o", inside / program],
                               input=PROGRAM, text=True, check=True)
            subprocess.run(["tar", "-czf", folder / name, "-C", inside, *programs, "person", "LICENSE"], check=True)
        sums = "".join(f"{digest(folder / name)}  {name}\n" for name in packages)
        (folder / f"{artifact}.sha256").write_text(sums)

    def state(self, **changes: object) -> None:
        file = self.world / "state"
        before = json.loads(file.read_text()) if file.exists() else {}
        file.write_text(json.dumps({**before, **changes}))

    def release(self, *args: str) -> subprocess.CompletedProcess[str]:
        env = {**os.environ, "WORLD": str(self.world), "PATH": f"{self.outside}:{os.environ['PATH']}"}
        env.pop("ALCHEMESH_APPLE_TEAM", None)
        command = [sys.executable, ROOT / "scripts/release.py", *args, "--work", self.work]
        # A shell job in the background ignores Ctrl+C, and the script would inherit that from this test.
        return subprocess.run(command, env=env, capture_output=True, text=True, timeout=120,
                              preexec_fn=lambda: signal.signal(signal.SIGINT, signal.SIG_DFL))

    def sign(self) -> subprocess.CompletedProcess[str]:
        return self.release("sign", "1", "--team", "TEAM123456")

    def sends(self) -> int:
        return sum("-exportArchive" in json.loads(one) for one in (self.world / "calls").read_text().splitlines())

    def assert_stops(self, result: subprocess.CompletedProcess[str], reason: str) -> None:
        self.assertNotEqual(result.returncode, 0, result.stdout)
        self.assertIn(reason, result.stderr)
        self.assertNotIn("Traceback", result.stderr)

    def test_only_the_programs_change_and_the_new_sums_match(self) -> None:
        result = self.sign()

        self.assertEqual(result.returncode, 0, result.stderr)
        signed = self.work / "1/signed"
        for cpu in ARCHS:
            before = self.world / f"runs/1/alchemesh-macos-{cpu}"
            self.assertEqual({one.name for one in before.iterdir()}, {one.name for one in signed.glob(f"*{cpu}*")})
            for package in before.glob("*.tar.gz"):
                old, new = contents(package), contents(signed / package.name)
                self.assertEqual(list(old), list(new))
                self.assertEqual({one: old[one][0] for one in old}, {one: new[one][0] for one in new})
                changed = {one for one in old if old[one] != new[one]}
                self.assertEqual(changed, {one for one in old if one.startswith("alchemesh")})
                with tarfile.open(signed / package.name) as tar:
                    tar.extract(min(changed), self.world)
                archs = subprocess.check_output(["lipo", "-archs", self.world / min(changed)], text=True).strip()
                self.assertEqual(archs, ARCHS[cpu])
            subprocess.run(["shasum", "-a", "256", "-c", f"alchemesh-macos-{cpu}.sha256"], cwd=signed, check=True,
                           capture_output=True)

    def test_after_a_stop_while_apple_works_it_goes_on_without_a_second_send(self) -> None:
        self.state(apple="processing")
        self.assert_stops(self.sign(), "run the same command again")

        self.state(apple="accepted")
        self.assertEqual(self.sign().returncode, 0)
        self.assertEqual(self.sends(), 1)

    def test_a_send_cut_in_the_middle_is_not_repeated_alone(self) -> None:
        self.state(send="interrupted")
        self.sign()

        self.state(send="works")
        self.assert_stops(self.sign(), "Apple may already have it")
        self.assertEqual(self.sends(), 1)

    def test_a_send_that_xcode_refused_can_be_repeated(self) -> None:
        self.state(send="refused")
        self.assert_stops(self.sign(), "No Accounts")

        self.state(send="works")
        self.assertEqual(self.sign().returncode, 0)

    def test_nothing_is_ready_when_apple_rejects(self) -> None:
        self.state(apple="invalid")
        self.assert_stops(self.sign(), "rejected")
        self.assertFalse((self.work / "1/signed").exists())

    def test_a_damaged_package_is_not_sent(self) -> None:
        with (self.world / "runs/1/alchemesh-macos-x86_64/alchemesh-macos-x86_64.tar.gz").open("ab") as package:
            package.write(b"x")
        self.assert_stops(self.sign(), "alchemesh-macos-x86_64.tar.gz")
        self.assertEqual(self.sends(), 0)

    def test_a_run_without_mac_packages_is_not_sent(self) -> None:
        self.assert_stops(self.release("sign", "2", "--team", "TEAM123456"), "no Mac programs")
        self.assertEqual(self.sends(), 0)

    def test_a_run_that_failed_is_not_sent(self) -> None:
        self.state(conclusion="failure")
        self.assert_stops(self.sign(), "failure")
        self.assertEqual(self.sends(), 0)

    def test_the_draft_has_every_file_with_the_signed_mac_programs(self) -> None:
        self.sign()
        result = self.release("draft", "v1.2.3")

        self.assertEqual(result.returncode, 0, result.stderr)
        draft = {one.name: digest(one) for one in (self.world / "draft").iterdir()}
        built = {one.name for one in self.world.glob("runs/*/*/*")}
        self.assertEqual(set(draft), built)
        for one in (self.work / "1/signed").iterdir():
            self.assertEqual(draft[one.name], digest(one))
        create = next(one for one in map(json.loads, (self.world / "calls").read_text().splitlines())
                      if one[1:3] == ["release", "create"])
        self.assertIn("--draft", create)
        self.assertIn("--verify-tag", create)

    def test_there_is_no_draft_without_the_signed_programs(self) -> None:
        self.assert_stops(self.release("draft", "v1.2.3"), "sign v1.2.3")
        self.assertFalse((self.world / "draft").exists())

    def test_there_is_no_draft_with_unsigned_programs_in_the_place_of_the_signed_ones(self) -> None:
        self.sign()
        for one in self.world.glob("runs/1/alchemesh-macos-*/*"):
            (self.work / "1/signed" / one.name).write_bytes(one.read_bytes())
        self.assert_stops(self.release("draft", "v1.2.3"), "alchemesh")
        self.assertFalse((self.world / "draft").exists())

    def test_there_is_no_draft_from_the_files_of_another_commit(self) -> None:
        self.sign()
        self.state(built="d" * 40)
        self.assert_stops(self.release("draft", "v1.2.3"), "release-macos-windows.yml")
        self.assertFalse((self.world / "draft").exists())

    def test_there_is_no_draft_when_the_files_have_another_version(self) -> None:
        self.sign()
        self.assert_stops(self.release("draft", "v1.2.4"), "alchemesh_1.2.3_amd64.deb")
        self.assertFalse((self.world / "draft").exists())

    def test_a_release_that_exists_is_left_alone(self) -> None:
        self.sign()
        self.state(release=True)
        self.assert_stops(self.release("draft", "v1.2.3"), "already")
        self.assertFalse((self.world / "draft").exists())


if __name__ == "__main__":
    unittest.main()
