"use client";
import { useEffect, useRef, useState } from "react";
import { Film } from "./Film.tsx";
import { Tabs } from "./Tabs.tsx";
import styles from "./tabs.module.css";

/** Each of these was run in an empty folder, as it stands here. There is no package on crates.io yet, so Rust gets it from GitHub. */
const INSTALL = "npm install alchemesh";
const MAKE = `cat > cup.mjs <<'END'
import { writeFile } from "node:fs/promises";
import { exportMesh } from "alchemesh";

const cup = \`units("mm")
cup = cyl(40, 90) | shell(4, open_top=true)\`;
await writeFile("cup.glb", await exportMesh(cup, "glb"));
END
node cup.mjs`;
const WAYS = [
  { id: "terminal", name: "Terminal", lines: `${INSTALL}\necho 'cup = cyl(40, 90) | shell(4, open_top=true)' > cup.alchemesh\nnpx alchemesh eval cup.alchemesh --unit mm --out cup.glb` },
  { id: "javascript", name: "JavaScript", lines: `${INSTALL}\n${MAKE}` },
  { id: "rust", name: "Rust", lines: "cargo add --git https://github.com/tupizz/alchemesh alchemesh-core alchemesh-lang" },
];
/** A line that goes on below is further in, and breaks at a space, but not in `--unit mm`. An address may be wider than a phone. */
const Line = ({ text }: { text: string }) => (
  <span className={styles.line}>
    {text.split(/(--\w+ [\w.]+(?= |$)| +)/).map((word, i) => (word.length < 34 && word.trim() ? <span key={i}>{word}</span> : word))}
    {"\n"}
  </span>
);
const panelOf = ({ id }: { id: string }) => `way-${id}`;

/** Without JavaScript nobody can pick a tab, so every panel is there under its name. */
const ALL_OPEN = "[data-ways] [role=tablist] { display: none } [data-ways] [role=tabpanel] { display: block !important } [data-ways] h3 { display: block !important } [data-ways] [role=tabpanel] + [role=tabpanel] { margin-top: 40px }";

export function Ways() {
  const panels = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(WAYS[0]);
  const [copied, setCopied] = useState("");
  const copy = async ({ id, lines }: (typeof WAYS)[number]) => {
    await navigator.clipboard.writeText(lines).then(() => setCopied(id), () => {});
  };

  // The search of the browser looks into the closed panels too, and opens the one that has the words.
  useEffect(() => {
    for (const panel of panels.current!.querySelectorAll("[role=tabpanel][hidden]")) panel.setAttribute("hidden", "until-found");
  }, [now]);
  useEffect(() => {
    const open = ({ target }: Event) => setNow((now) => WAYS.find((one) => panelOf(one) === (target as Element).id) ?? now);
    const all = panels.current!;
    all.addEventListener("beforematch", open);
    return () => all.removeEventListener("beforematch", open);
  }, []);

  return (
    <section className={styles.part} aria-labelledby="ways" data-ways="">
      <noscript>
        <style>{ALL_OPEN}</style>
      </noscript>
      <h2 id="ways">It runs where you work.</h2>
      <div className={styles.both}>
        <Tabs all={WAYS} now={now} pick={setNow} label="ways" panelOf={panelOf} />
        <div ref={panels}>
          {WAYS.map((one) => (
            <div key={one.id} className={styles.one} id={panelOf(one)} role="tabpanel" aria-labelledby={`ways-${one.id}`} hidden={one !== now}>
              <h3>{one.name}</h3>
              <div className={styles.paste}>
                <pre tabIndex={0} aria-label={`Commands: ${one.name}`}>
                  {one.lines.split("\n").map((line, i) => (
                    <Line key={i} text={line} />
                  ))}
                </pre>
                <button type="button" onClick={() => void copy(one)} onBlur={() => setCopied("")}>
                  {copied === one.id ? "Copied" : "Copy"}
                </button>
              </div>
              {one.id === "terminal" && <Film isSquare name="terminal" about="In a terminal, a mug is made from its script and drawn. Its height changes from 90 to 140, and the same command draws the taller mug." />}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
