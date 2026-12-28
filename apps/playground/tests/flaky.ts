/** On GitHub a test that fails runs once more. One that passes only then gets a warning on the run, and CI keeps the trace of its failure. */
import { appendFileSync } from "node:fs";
import { relative } from "node:path";
import { stripVTControlCharacters } from "node:util";
import type { Reporter, TestCase } from "@playwright/test/reporter";

const { GITHUB_WORKSPACE = "", GITHUB_OUTPUT } = process.env;
const text = (words: string) => stripVTControlCharacters(words).replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
const property = (words: string) => text(words).replaceAll(":", "%3A").replaceAll(",", "%2C");

export default class Flaky implements Reporter {
  onTestEnd(test: TestCase): void {
    if (test.outcome() !== "flaky") return;
    const { file, line } = test.location;
    const place = relative(GITHUB_WORKSPACE, file);
    const why = test.results[0].error?.message ?? test.results[0].status;
    console.log(`\n::warning file=${property(place)},line=${line},title=Flaky test::${text(`${place}:${line} "${test.title}" failed, and passed when it ran again.\n${why}`)}`);
    if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, "flaky=true\n");
  }

  printsToStdio(): boolean {
    return false;
  }
}
