# How to publish a release

The npm package goes out first, because it needs only GitHub.
macOS refuses a program from the browser that Apple has not checked, and Apple can take hours.
The Mac programs are signed on the owner's Mac, so their files go into a draft, and people see the release only when it is complete.

You need a Mac with the [GitHub CLI](https://cli.github.com) and Xcode, signed in to the Apple account of the team (Xcode > Settings > Accounts).
Its keychain needs the "Apple Distribution" certificate of the team: Xcode makes one in the same place, under Manage Certificates.
The examples publish `v0.4.11`. Start after steps 1 and 2 of the [release checklist](https://github.com/tupizz/alchemesh/blob/main/CONTRIBUTING.md#release-checklist).

## 1. Build the tag

```bash
git tag v0.4.11 && git push origin v0.4.11
gh workflow run release-macos-windows.yml --ref v0.4.11
gh workflow run server-release.yml --ref v0.4.11
```

Wait until both runs pass. They publish nothing.

## 2. Publish on npm

npm trusts [one workflow](https://github.com/tupizz/alchemesh/blob/main/.github/workflows/npm-publish.yml) of this repository, in the environment `alchemesh`, so there is no key to keep.
The owner sets this up on npmjs.com, in the settings of the package, under Trusted Publisher.

Before the tag, run it on the branch of the release:

```bash
gh workflow run npm-publish.yml --ref release/0.4.11
```

It packs and tests the package, and asks npm whether it would take it. Nothing is published.
Each run keeps the package that it made as `npm-package`.

A version on npm can never be replaced. When the owner says yes, run it on the tag:

```bash
gh workflow run npm-publish.yml --ref v0.4.11
```

The package has the files of the tag, with the WebAssembly modules that are committed there.

## 3. Sign the Mac programs

```bash
python3 scripts/release.py sign v0.4.11 --team YOUR_TEAM_ID
```

The programs of both processors go to Apple in one send, and the answer takes from minutes to half an hour.
Then the script opens each package as a download and asks macOS about every program.
It says which programs this Mac cannot run: an Apple Silicon Mac needs Rosetta for the Intel ones.

If it stops, run the same command again: it goes on from the last finished step.
The steps are in `target/release-files/`, and the archive with the programs is in `~/Library/Developer/Xcode/Archives/`, where the window of Xcode lists it.

`xcodebuild` can say "No Accounts" on a Mac where Xcode itself is signed in.
The script then prints the command that opens the archive in the window of Xcode:

1. Run that command, and choose Distribute App > Direct Distribution.
2. When the window says that the upload is complete, run the `sign` command again.

The window has nothing more to do: you do not need its "Export Notarized App".
The copy that went to Apple stays in the archive, under `Submissions/`, and the script puts Apple's approval on it with `stapler`, which needs no account.
While Apple has not approved it, the script also opens the archive in Xcode, in the background, because Xcode writes a refusal in the archive only while its window shows it.
If Apple needs much longer than half an hour, look at the archive in that window.

To try the signature before there is a tag, give the number of a run of `release-macos-windows.yml` instead of the tag.

## 4. Make the draft

```bash
python3 scripts/release.py draft v0.4.11
```

It takes the files of both runs, with the signed Mac packages, and checks every SHA-256.
It refuses programs that Apple did not check, files built from another commit or for another version, and a release that already exists.

## 5. Publish the release

Read the draft on GitHub. When the owner says yes:

```bash
gh release edit v0.4.11 --draft=false
```

This also starts the npm workflow. It compares the package on npm with the tag, and passes when they have the same files.
