import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after } from "next/server";
import { loadAlchemesh } from "../../../../../../../lib/edge.mjs";
import { Session } from "../../../../../src/engine/session.ts";
import { LARGEST_FILE } from "../../../../../src/files/files.ts";
import { keepUnlessFailed } from "../../../../../src/trial/reference.ts";
import { trial, type TrialEnv } from "../../../../../src/trial/trial.ts";

export const maxDuration = 300;

/** The same text that the page gives to Claude, from the same engine. */
const reference = keepUnlessFailed(async () => {
  const wasm = await readFile(join(process.cwd(), "../../wasm/alchemesh.wasm"));
  const engine = await loadAlchemesh(wasm);
  // As the page has them.
  engine.setImportLimits({ maxBytes: LARGEST_FILE });
  return new Session(engine as never).reference();
});

export const POST = (request: Request) =>
  trial(request, process.env as TrialEnv, {
    // Vercel gives each function the token of its own project.
    token: request.headers.get("x-vercel-oidc-token") ?? process.env.VERCEL_OIDC_TOKEN ?? null,
    reference,
    after: (work) => after(work),
  });
