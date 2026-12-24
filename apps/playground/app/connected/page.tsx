"use client";

import { useEffect } from "react";
import { comeBack } from "../../src/studio/openrouter.ts";

/** OpenRouter sends the person here, in the window that the page opened. It closes itself when the browser lets it. */
export default function Connected() {
  useEffect(comeBack, []);
  return <main className="connected">You can close this window.</main>;
}
