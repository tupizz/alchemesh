#!/usr/bin/env python3
"""Sign the Mac programs of a release, and make its draft. docs/how-to/publish-a-release.md has the whole order.

  python3 scripts/release.py sign v0.4.9 --team TEAM   # or the number of a run of release-macos-windows.yml
  python3 scripts/release.py draft v0.4.9

`sign` runs on a Mac with Xcode, signed in to the Apple account of the team. It keeps each finished step in
target/release-files/<run>, so the same command goes on after a stop and never sends the programs twice.
"""
from __future__ import annotations

import argparse
import datetime
import hashlib
import io
import json
import os
import plistlib
import shutil
import struct
import subprocess
import sys
import tarfile
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MAC, LINUX = "release-macos-windows.yml", "server-release.yml"
MAC_PACKAGES = "alchemesh-macos-*"
# The first eight bytes of a 64-bit Mac program: the magic number, then the processor.
PROCESSORS = {struct.pack("<II", 0xFEEDFACF, 0x0100000C): "arm64", struct.pack("<II", 0xFEEDFACF, 0x01000007): "x86_64"}
APP = "Alchemesh.app"
IDENTITY = {"CFBundleIdentifier": "dev.alchemesh.bundle", "CFBundleShortVersionString": "1.0", "CFBundleVersion": "1"}


def run(*command: object, **options: object) -> subprocess.CompletedProcess[str]:
    return subprocess.run([str(one) for one in command], capture_output=True, text=True, **options)


def must(*command: object, **options: object) -> str:
    result = run(*command, **options)
    if result.returncode:
        sys.exit(f"`{Path(str(command[0])).name}` failed ({result.returncode}): {(result.stderr or result.stdout).strip()}")
    return result.stdout


def built_run(workflow: str, tag: str) -> str:
    """The newest run of a workflow that built the commit of this tag."""
    commit = must("gh", "api", f"repos/{{owner}}/{{repo}}/commits/tags/{tag}", "--jq", ".sha").strip()
    runs = json.loads(must("gh", "run", "list", "--workflow", workflow, "--commit", commit, "--status", "success",
                           "--limit", "1", "--json", "databaseId"))
    if not runs:
        sys.exit(f"no run of {workflow} passed on the commit of {tag}: gh workflow run {workflow} --ref {tag}")
    return str(runs[0]["databaseId"])


def whole(folder: Path, make) -> Path:
    """Make a folder once. It gets its name only when it is complete, so a stop leaves no half of it."""
    if not folder.exists():
        part = folder.with_name(folder.name + ".part")
        shutil.rmtree(part, ignore_errors=True)
        part.mkdir(parents=True)
        make(part)
        part.rename(folder)
    return folder


def check_sums(folder: Path) -> None:
    """Every file of the folder has its line in a .sha256 file, and matches it."""
    lines = [line.split() for sums in folder.rglob("*.sha256") for line in sums.read_text().splitlines()]
    expected = {name: digest for digest, name in lines}
    files = {one.name: one for one in folder.rglob("*") if one.is_file() and one.suffix != ".sha256"}
    if not files:
        sys.exit(f"there are no packages in {folder}")
    for name in sorted({*expected, *files}):
        if name not in files or hashlib.sha256(files[name].read_bytes()).hexdigest() != expected.get(name):
            sys.exit(f"{name} is not the file that its SHA-256 describes")


def programs(package: Path):
    """The Mac programs of a package, with the processor of each one."""
    with tarfile.open(package) as tar:
        for member in tar:
            data = tar.extractfile(member).read() if member.isfile() else b""
            if data[:8] in PROCESSORS:
                yield member.name, PROCESSORS[data[:8]], data


def make_archive(packages: Path, archive: Path) -> None:
    """An app that does nothing, with the programs inside: `xcodebuild` signs and sends an app, not a loose program.

    Each program has both processors in one file. One send then covers all of them, and `lipo` takes them apart
    again without touching the signatures.
    """
    contents = archive / "Products/Applications" / APP / "Contents"
    for folder in "MacOS", "Helpers":
        (contents / folder).mkdir(parents=True)
    with tempfile.TemporaryDirectory() as folder:
        halves: dict[str, list[Path]] = {}
        for package in sorted(packages.glob(f"{MAC_PACKAGES}/*.tar.gz")):
            for name, processor, data in programs(package):
                half = Path(folder, f"{name}.{processor}")
                half.write_bytes(data)
                halves.setdefault(name, []).append(half)
        if not halves:
            sys.exit(f"there are no Mac programs in {packages}. Is it a run of {MAC}?")
        for name, files in halves.items():
            if len(files) != len(PROCESSORS):
                sys.exit(f"{name} is not there for each processor: {', '.join(one.suffix for one in files)}")
            must("lipo", "-create", *files, "-output", contents / "Helpers" / name)
            (contents / "Helpers" / name).chmod(0o755)
        source = Path(folder, "main.c")
        source.write_text("int main(void) { return 0; }")
        architectures = list(PROCESSORS.values())
        must("xcrun", "clang", *(one for name in architectures for one in ("-arch", name)), "-mmacosx-version-min=11.0",
             source, "-o", contents / "MacOS/Alchemesh")
    (contents / "Info.plist").write_bytes(plistlib.dumps({
        **IDENTITY, "CFBundleName": "Alchemesh", "CFBundleExecutable": "Alchemesh", "CFBundlePackageType": "APPL",
        "CFBundleSupportedPlatforms": ["MacOSX"], "LSMinimumSystemVersion": "11.0",
    }))
    (archive / "Info.plist").write_bytes(plistlib.dumps({
        "ArchiveVersion": 2, "Name": "Alchemesh", "SchemeName": "Alchemesh", "CreationDate": datetime.datetime.now(),
        "ApplicationProperties": {**IDENTITY, "ApplicationPath": f"Applications/{APP}", "Architectures": architectures,
                                  "SigningIdentity": ""},
    }))
    # Xcode sends only programs that already have the hardened runtime. Its own signature replaces this one.
    for name in sorted(halves):
        must("codesign", "--force", "--sign", "-", "--options", "runtime", "--identifier", f"dev.alchemesh.{name}",
             contents / "Helpers" / name)
    must("codesign", "--force", "--sign", "-", "--options", "runtime", contents.parent)


def was_sent(archive: Path) -> bool:
    """Xcode writes each send in the archive."""
    sends = plistlib.loads((archive / "Info.plist").read_bytes()).get("Distributions", [])
    return any(one.get("uploadEvent", {}).get("state") == "success" for one in sends)


def xcodebuild(log: Path, *args: object) -> tuple[bool, str]:
    result = run("xcodebuild", *args)
    text = result.stdout + result.stderr
    with log.open("a") as file:
        file.write(text)
    errors = [line for line in text.splitlines() if line.startswith("error:")]
    return result.returncode == 0, "\n".join(errors) or f"xcodebuild failed, and {log} has its answer"


def send(archive: Path, team: str, log: Path) -> None:
    if was_sent(archive):
        return
    started = archive.with_name("send-started")
    try:
        started.touch(exist_ok=False)
    except FileExistsError:
        sys.exit(f"a send stopped before Xcode wrote its end, so Apple may already have it. To send again, delete {started}")
    print("signing and sending to Apple", flush=True)
    options = archive.with_name("send.plist")
    options.write_bytes(plistlib.dumps({"method": "developer-id", "signingStyle": "automatic", "destination": "upload",
                                        "teamID": team}))
    done, errors = xcodebuild(log, "-exportArchive", "-archivePath", archive, "-exportOptionsPlist", options,
                              "-exportPath", archive.with_name("sent"), "-allowProvisioningUpdates")
    if not was_sent(archive):
        if done:
            sys.exit(f"Xcode ended without writing the send in {archive}")
        started.unlink()
        sys.exit(f"Xcode did not send the programs:\n{errors}")


def wait_for_apple(archive: Path, folder: Path, log: Path) -> None:
    print("waiting for Apple, from minutes to half an hour. You can stop, and run the same command again later", flush=True)
    while True:
        done, errors = xcodebuild(log, "-exportNotarizedApp", "-archivePath", archive, "-exportPath", folder)
        if done:
            return
        if "processing" not in errors:
            sys.exit(f"Apple did not accept the programs, or did not answer:\n{errors}")
        time.sleep(30)


def pack(packages: Path, app: Path, folder: Path) -> None:
    """The same packages, with the same files in the same order. Only the programs are other ones."""
    for artifact in sorted(packages.glob(MAC_PACKAGES)):
        sums = ""
        for package in sorted(artifact.glob("*.tar.gz")):
            signed = {}
            with tempfile.TemporaryDirectory() as halves:
                for name, processor, _ in programs(package):
                    half = Path(halves, name)
                    must("lipo", app / "Contents/Helpers" / name, "-thin", processor, "-output", half)
                    signed[name] = half.read_bytes()
            with tarfile.open(package) as old, tarfile.open(folder / package.name, "w:gz") as new:
                for member in old:
                    data = signed.get(member.name) or (old.extractfile(member).read() if member.isfile() else b"")
                    member.size = len(data)
                    new.addfile(member, io.BytesIO(data))
            sums += f"{hashlib.sha256((folder / package.name).read_bytes()).hexdigest()}  {package.name}\n"
        (folder / f"{artifact.name}.sha256").write_text(sums)


def check_as_a_download(folder: Path, team: str = "") -> None:
    """Open each Mac package with the mark that a browser leaves, and ask macOS about every program."""
    check_sums(folder)
    rule = "notarized" + (f' and certificate leaf[subject.OU] = "{team}"' if team else "")
    not_run = set()
    for package in sorted(folder.glob("alchemesh*-macos-*.tar.gz")):
        with tempfile.TemporaryDirectory() as place:
            must("tar", "-xzf", package, "-C", place)
            for name, processor, _ in programs(package):
                program = Path(place, name)
                what = f"{name} of {package.name}"
                must("xattr", "-w", "com.apple.quarantine", f"0081;{int(time.time()):x};Safari;", program)
                for question in (["codesign", "--verify", "--strict", f"-R={rule}", "--check-notarization"],
                                 ["spctl", "--assess", "--type", "install"]):
                    answer = run(*question, program)
                    if answer.returncode:
                        sys.exit(f"macOS refuses {what} ({question[0]}, {answer.returncode}): {answer.stderr.strip()}")
                if run("arch", f"-{processor}", "/usr/bin/true").returncode:
                    not_run.add(processor)
                    print(f"ok, but not run: {what}")
                    continue
                must(program, "--help", stdin=subprocess.DEVNULL, timeout=60)
                if name == "alchemesh":
                    must(program, "--version", timeout=60)
                    must(program, "eval", "--out", Path(place, "person.glb"), "-", input='ana = person("wave")\n', timeout=60)
                    if not Path(place, "person.glb").stat().st_size:
                        sys.exit(f"{what} made an empty file")
                print(f"ok: {what}")
    for processor in sorted(not_run):
        print(f"This Mac does not run {processor} programs: their signatures are checked, and nobody opened them")


def sign(args: argparse.Namespace) -> None:
    if not args.team:
        sys.exit("say which Apple team signs: --team TEAM, or ALCHEMESH_APPLE_TEAM")
    number = args.release if args.release.isdigit() else built_run(MAC, args.release)
    work = args.work / number
    log = work / "xcodebuild.log"

    def download(folder: Path) -> None:
        state = json.loads(must("gh", "run", "view", number, "--json", "status,conclusion"))
        if state["conclusion"] != "success":
            sys.exit(f"run {number} did not pass: {state['conclusion'] or state['status']}")
        must("gh", "run", "download", number, "--dir", folder)
        check_sums(folder)

    def finish(folder: Path) -> None:
        pack(packages, app / APP, folder)
        check_as_a_download(folder, args.team)

    packages = whole(work / "packages", download)
    archive = whole(work / "Alchemesh.xcarchive", lambda folder: make_archive(packages, folder))
    send(archive, args.team, log)
    app = whole(work / "notarized", lambda folder: wait_for_apple(archive, folder, log))
    signed = work / "signed"
    if signed.exists():
        check_as_a_download(signed, args.team)
    whole(signed, finish)
    print(f"the signed packages are in {signed}")


def draft(args: argparse.Namespace) -> None:
    tag = args.release
    view = run("gh", "release", "view", tag)
    if view.returncode == 0:
        sys.exit(f"the release {tag} already exists, as a draft or in public, and stays as it is")
    if "release not found" not in view.stderr:
        sys.exit(f"GitHub did not say whether {tag} exists: {view.stderr.strip()}")
    mac, linux = built_run(MAC, tag), built_run(LINUX, tag)
    signed = args.work / mac / "signed"
    if not signed.exists():
        sys.exit(f"the Mac programs of run {mac} are not signed: python3 scripts/release.py sign {tag} --team TEAM")
    with tempfile.TemporaryDirectory() as place:
        for number in mac, linux:
            must("gh", "run", "download", number, "--dir", place)
        # The unsigned packages leave before the signed ones come in, and the check below looks at what goes up.
        unsigned = [one for folder in Path(place).glob(MAC_PACKAGES) for one in folder.iterdir()]
        for one in unsigned:
            one.unlink()
        files = Path(place, "files")
        files.mkdir()
        for one in [*Path(place).glob("*/*"), *signed.iterdir()]:
            shutil.copy(one, files)
        if {one.name for one in unsigned} != {one.name for one in signed.iterdir()}:
            sys.exit(f"{signed} does not have the same files as run {mac}")
        # The version is in the name of the Debian packages only.
        packages = {one.name for one in files.glob("*.deb")}
        if not packages or packages != {one.name for one in files.glob(f"alchemesh_{tag.lstrip('v')}_*.deb")}:
            sys.exit(f"{tag} is not the version of the files: {', '.join(sorted(packages)) or 'no .deb'}")
        check_as_a_download(files)
        print(must("gh", "release", "create", tag, "--draft", "--verify-tag", "--title", tag, "--generate-notes",
                   *sorted(files.iterdir())).strip())
    print(f"only you see this draft. To publish it, also on npm: gh release edit {tag} --draft=false")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    steps = parser.add_subparsers(dest="step", required=True)
    for name, step in ("sign", sign), ("draft", draft):
        one = steps.add_parser(name)
        one.set_defaults(run=step)
        one.add_argument("release", help="the tag" + (", or the number of a run" if name == "sign" else ""))
        one.add_argument("--work", type=Path, default=ROOT / "target/release-files", help="where the steps are kept")
        if name == "sign":
            one.add_argument("--team", default=os.environ.get("ALCHEMESH_APPLE_TEAM"), help="or ALCHEMESH_APPLE_TEAM")
    args = parser.parse_args()
    args.work = args.work.absolute()
    os.chdir(ROOT)
    try:
        args.run(args)
    except KeyboardInterrupt:
        sys.exit("\nstopped: run the same command again to go on")
    except subprocess.TimeoutExpired as late:
        sys.exit(f"{Path(str(late.cmd[0])).name} did not answer in {late.timeout:.0f} s. Is macOS asking something on the screen?")


if __name__ == "__main__":
    main()
