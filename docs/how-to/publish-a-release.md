# How to publish a release

macOS refuses a program from the browser that Apple has not checked.
The Mac programs are signed on the owner's Mac, so the files go into a draft first, and people see the release only when it is complete.

You need a Mac with Xcode, signed in to the Apple account of the team (Xcode > Settings > Accounts), and the [GitHub CLI](https://cli.github.com).
The examples publish `v0.4.9`. Start after steps 1 and 2 of the [release checklist](https://github.com/tupizz/alchemesh/blob/main/CONTRIBUTING.md#release-checklist).

## 1. Build the tag

```bash
git tag v0.4.9 && git push origin v0.4.9
gh workflow run release-macos-windows.yml --ref v0.4.9
gh workflow run server-release.yml --ref v0.4.9
```

Wait until both runs pass. They publish nothing.

## 2. Sign the Mac programs

```bash
python3 scripts/release.py sign v0.4.9 --team YOUR_TEAM_ID
```

The programs of both processors go to Apple in one send, and the answer takes from minutes to half an hour.
Then the script opens each package as a download and asks macOS about every program.
It says which programs this Mac cannot run: an Apple Silicon Mac needs Rosetta for the Intel ones.

If it stops, run the same command again: it goes on from the last finished step, in `target/release-files/`.
If Xcode asks for the account, sign in there first.
To try the signature before there is a tag, give the number of a run of `release-macos-windows.yml` instead of the tag.

## 3. Make the draft

```bash
python3 scripts/release.py draft v0.4.9
```

It takes the files of both runs, with the signed Mac packages, and checks every SHA-256.
It refuses programs that Apple did not check, files built from another commit or for another version, and a release that already exists.

## 4. Publish

Read the draft on GitHub. When the owner says yes:

```bash
gh release edit v0.4.9 --draft=false
```

This also starts the [npm workflow](https://github.com/tupizz/alchemesh/blob/main/.github/workflows/npm-publish.yml).
