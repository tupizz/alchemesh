#!/usr/bin/env python3
"""Find a complete, green run of a pull request that tested exactly the files of this checkout.

Usage, in .github/workflows/ci.yml:
  python3 scripts/green_run.py --name   # the name of the artifact with which a run says which files it tests
  python3 scripts/green_run.py          # writes run=<address> to $GITHUB_OUTPUT when there is such a run

Two commits with the same git tree have the same files, so the second run would prove nothing new.
In any doubt it writes nothing, and then everything runs.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from urllib.parse import urlencode
from urllib.request import Request, urlopen

WORKFLOW = ".github/workflows/ci.yml"
# The job that calls this script. A pull request skips it.
THIS_JOB = "Tested before"


def name() -> str:
    tree = subprocess.run(["git", "rev-parse", "HEAD^{tree}"], check=True, capture_output=True, text=True).stdout.strip()
    return f"tested-{tree}"


def ask(path: str, **query: object) -> dict:
    address = f"{os.environ['GITHUB_API_URL']}/repos/{os.environ['GITHUB_REPOSITORY']}/actions/{path}?{urlencode(query)}"
    request = Request(address, headers={"Accept": "application/vnd.github+json", "Authorization": f"Bearer {os.environ['GH_TOKEN']}"})
    with urlopen(request, timeout=20) as answer:
        return json.load(answer)


def doubt(number: int) -> str | None:
    """Why this run does not prove enough."""
    run = ask(f"runs/{number}")
    # Whoever opens a pull request from a fork writes its workflow, and so any name of an artifact.
    if (run["head_repository"] or {}).get("id") != run["repository"]["id"]:
        return "comes from a fork"
    if (run["path"], run["event"]) != (WORKFLOW, "pull_request"):
        return f"is of {run['path']} on {run['event']}"
    if run["conclusion"] != "success":
        return f"is {run['conclusion'] or run['status']}"
    answer = ask(f"runs/{number}/jobs", per_page=100)
    others = [job for job in answer["jobs"] if job["name"] != THIS_JOB]
    if not others or len(answer["jobs"]) != answer["total_count"]:
        return "does not show all its jobs"
    # GitHub calls a run a success also when it skipped a job.
    left_out = [job["name"] for job in others if job["conclusion"] != "success"]
    return f"did not pass {', '.join(left_out)}" if left_out else None


def main() -> None:
    if sys.argv[1:] == ["--name"]:
        print(name())
        return
    try:
        # GitHub deletes the artifact after a day, and with it the proof: the machines and the tools change too.
        same = [a for a in ask("artifacts", name=name(), per_page=100)["artifacts"] if not a["expired"]]
        for number in dict.fromkeys(artifact["workflow_run"]["id"] for artifact in same):
            if why := doubt(number):
                print(f"Run {number} tested the same files, but it {why}.")
                continue
            address = f"{os.environ.get('GITHUB_SERVER_URL', 'https://github.com')}/{os.environ['GITHUB_REPOSITORY']}/actions/runs/{number}"
            print(f"::notice title=Tested before::A pull request was tested with exactly these files, and every job passed: {address}")
            with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
                output.write(f"run={address}\n")
            return
        print("Everything runs: no green run of a pull request tested exactly these files in the last day.")
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as error:
        print(f"Everything runs: it was not possible to read which files were tested ({type(error).__name__}: {error}).")


if __name__ == "__main__":
    main()
