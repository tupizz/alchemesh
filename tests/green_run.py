"""When the checks of `main` may point to a run that is already green: `python3 tests/green_run.py`.

`git`, the files and `scripts/green_run.py` are real. A small server takes the place of the API of GitHub.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

SCRIPT = Path(__file__).resolve().parent.parent / "scripts/green_run.py"
OURS, FORK = 1, 2
RUN = "/repos/someone/project/actions/runs"


def run(number: int = 7, **changes: object) -> dict:
    """A complete, green run of a pull request."""
    return {
        "id": number, "path": ".github/workflows/ci.yml", "event": "pull_request", "status": "completed", "conclusion": "success",
        "repository": {"id": OURS}, "head_repository": {"id": OURS}, "html_url": f"https://github.com/someone/project/actions/runs/{number}",
        **changes,
    }


def jobs(*conclusions: str | None) -> list[dict]:
    """The job that looks for a green run is skipped in a pull request."""
    return [{"name": "Tested before", "conclusion": "skipped"}, *({"name": f"Job {n}", "conclusion": c} for n, c in enumerate(conclusions))]


class GreenRun(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.checkout = Path(folder.name)
        self.git("init", "-q", "-b", "main")
        self.commit("the files of the pull request")
        self.answers: dict[str, object] = {}
        test = self

        class GitHub(BaseHTTPRequestHandler):
            def do_GET(self) -> None:
                url = urlsplit(self.path)
                answer = test.answers.get(url.path)
                if url.path.endswith("/artifacts") and isinstance(answer, list):
                    named = [a for a in answer if a["name"] == parse_qs(url.query)["name"][0]]
                    answer = {"total_count": len(named), "artifacts": named}
                self.send_response(500 if answer is None else 200)
                self.end_headers()
                self.wfile.write(answer if isinstance(answer, bytes) else json.dumps(answer).encode())

            def log_message(self, *_: object) -> None:
                pass

        server = HTTPServer(("127.0.0.1", 0), GitHub)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        self.api = f"http://127.0.0.1:{server.server_port}"

    def git(self, *args: str) -> str:
        who = ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"]
        return subprocess.run(["git", *who, *args], cwd=self.checkout, check=True, capture_output=True, text=True).stdout.strip()

    def commit(self, text: str) -> None:
        (self.checkout / "file").write_text(text)
        self.git("add", "file")
        self.git("commit", "-qm", text)

    def ask(self, *args: str) -> subprocess.CompletedProcess[str]:
        env = {**os.environ, "GITHUB_API_URL": self.api, "GITHUB_REPOSITORY": "someone/project", "GH_TOKEN": "t", "GITHUB_OUTPUT": str(self.checkout / "output")}
        return subprocess.run([sys.executable, SCRIPT, *args], cwd=self.checkout, env=env, capture_output=True, text=True, timeout=60)

    def add(self, one: dict, its_jobs: list[dict], **artifact: object) -> None:
        """A run says which files it tests, as the checks of a pull request do."""
        name = self.ask("--name").stdout.strip()
        self.answers.setdefault("/repos/someone/project/actions/artifacts", []).append({"name": name, "expired": False, "workflow_run": {"id": one["id"]}, **artifact})
        self.answers[f"{RUN}/{one['id']}"] = one
        self.answers[f"{RUN}/{one['id']}/jobs"] = {"total_count": len(its_jobs), "jobs": its_jobs}

    def found(self) -> str:
        """The address of the green run, or nothing when every job has to run. It never stops the checks."""
        (self.checkout / "output").write_text("")
        answer = self.ask()
        self.assertEqual(answer.returncode, 0, answer.stderr)
        written = (self.checkout / "output").read_text()
        self.assertNotEqual(bool(written), "Everything runs" in answer.stdout, answer.stdout)
        return written.strip()

    def test_the_same_files_in_another_commit_point_to_the_green_run(self) -> None:
        self.add(run(), jobs("success", "success"))
        self.git("commit", "-q", "--allow-empty", "-m", "Merge pull request")
        self.assertEqual(self.found(), "run=https://github.com/someone/project/actions/runs/7")

    def test_one_other_file_runs_everything(self) -> None:
        self.add(run(), jobs("success", "success"))
        self.commit("what somebody else merged in between")
        self.assertEqual(self.found(), "")

    def test_a_run_that_proves_less_runs_everything(self) -> None:
        for why, one, its_jobs, artifact in [
            ("it still runs", run(status="in_progress", conclusion=None), jobs("success", None), {}),
            ("it failed", run(conclusion="failure"), jobs("success", "failure"), {}),
            ("it was cancelled", run(conclusion="cancelled"), jobs("success", "cancelled"), {}),
            ("one job was left out, and GitHub calls the run a success", run(), jobs("success", "skipped"), {}),
            ("it has no other job", run(), jobs(), {}),
            ("it is of a fork, which can write any name", run(head_repository={"id": FORK}), jobs("success"), {}),
            ("the fork is gone", run(head_repository=None), jobs("success"), {}),
            ("it is of another workflow", run(path=".github/workflows/other.yml"), jobs("success"), {}),
            ("it is not of a pull request", run(event="workflow_dispatch"), jobs("success"), {}),
            ("it is more than a day old", run(), jobs("success"), {"expired": True}),
        ]:
            with self.subTest(why):
                self.answers.clear()
                self.add(one, its_jobs, **artifact)
                self.assertEqual(self.found(), "")

    def test_a_list_of_jobs_that_is_not_complete_runs_everything(self) -> None:
        self.add(run(), jobs("success"))
        self.answers[f"{RUN}/7/jobs"]["total_count"] = 101
        self.assertEqual(self.found(), "")

    def test_a_green_run_counts_beside_a_cancelled_one_of_the_same_files(self) -> None:
        self.add(run(8, conclusion="cancelled"), jobs("cancelled"))
        self.add(run(7), jobs("success"))
        self.assertEqual(self.found(), "run=https://github.com/someone/project/actions/runs/7")

    def test_without_an_answer_of_github_everything_runs(self) -> None:
        self.assertEqual(self.found(), "")
        self.add(run(), jobs("success"))
        self.answers["/repos/someone/project/actions/artifacts"] = b"<html>Unicorn!</html>"
        self.assertEqual(self.found(), "")

    def test_a_checkout_without_a_commit_runs_everything(self) -> None:
        self.add(run(), jobs("success"))
        self.git("checkout", "-q", "--orphan", "empty")
        self.assertEqual(self.found(), "")


if __name__ == "__main__":
    unittest.main(verbosity=2)
