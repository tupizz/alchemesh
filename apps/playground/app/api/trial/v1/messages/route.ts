import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { after } from "next/server";
import { loadAlchemesh } from "../../../../../../../lib/edge.mjs";
import { Session } from "../../../../../src/engine/session.ts";
import { trial, type TrialEnv } from "../../../../../src/trial/trial.ts";

export const maxDuration = 300;

let reference: Promise<string> | null = null;

/** The same text that the page gives to Claude, from the same engine. */
const readReference = () =>
  (reference ??= readFile(join(process.cwd(), "../../wasm/alchemesh.wasm"))
    .then((wasm) => loadAlchemesh(wasm))
    .then((engine) => new Session(engine as never).reference()));

export const POST = (request: Request) =>
  trial(request, process.env as TrialEnv, {
    // Vercel gives each function the token of its own project.
    token: request.headers.get("x-vercel-oidc-token") ?? process.env.VERCEL_OIDC_TOKEN ?? null,
    reference: readReference,
    after: (work) => after(work),
  });
