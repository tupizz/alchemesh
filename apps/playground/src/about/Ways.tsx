"use client";
import { useState } from "react";
import { EDITOR, TO_EDITOR } from "../addresses.ts";
import styles from "./about.module.css";

/** Each of these was run in an empty folder, as it stands here. There is no package on npm or crates.io yet, so they come from GitHub. */
const INSTALL = "npm install github:tupizz/alchemesh";
const MAKE = `cat > cup.mjs <<'END'
import { writeFile } from "node:fs/promises";
import { exportMesh } from "alchemesh";

const cup = \`units("mm")
cup = cyl(40, 90) | shell(4, open_top=true)\`;
await writeFile("cup.glb", await exportMesh(cup, "glb"));
END
node cup.mjs`;
const WAYS = [
  { where: "In a terminal", lines: `${INSTALL}\necho 'cup = cyl(40, 90) | shell(4, open_top=true)' > cup.alchemesh\nnpx alchemesh eval cup.alchemesh --unit mm --out cup.glb` },
  { where: "In Claude Code", lines: `${INSTALL}\nclaude mcp add alchemesh -- \\\n  node "$PWD/node_modules/alchemesh/bin/alchemesh-mcp.mjs" --root "$PWD"` },
  { where: "In JavaScript", lines: `${INSTALL}\n${MAKE}` },
  { where: "In Rust", lines: "cargo add --git https://github.com/tupizz/alchemesh alchemesh-core alchemesh-lang" },
];

export function Ways() {
  const [copied, setCopied] = useState("");
  const copy = async (where: string, lines: string) => {
    await navigator.clipboard.writeText(lines).then(() => setCopied(where), () => {});
  };
  return (
    <section className={styles.ways}>
      <h2>It runs where you work.</h2>
      <ul>
        <li>
          <h3>In the browser</h3>
          <div>
            <a href={TO_EDITOR}>{new URL(EDITOR).hostname}</a>
          </div>
        </li>
        {WAYS.map(({ where, lines }) => (
          <li key={where}>
            <h3>{where}</h3>
            <div>
              <pre>{lines}</pre>
              <button type="button" aria-label={`Copy the commands: ${where}`} onClick={() => void copy(where, lines)} onBlur={() => setCopied("")}>
                {copied === where ? "Copied" : "Copy"}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
