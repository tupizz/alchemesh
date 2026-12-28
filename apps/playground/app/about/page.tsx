import type { Metadata } from "next";
import { HOME, TO_EDITOR } from "../../src/addresses.ts";
import styles from "../../src/about/about.module.css";
import { Assistants } from "../../src/about/Assistants.tsx";
import { Demos } from "../../src/about/Demos.tsx";
import { Film } from "../../src/about/Film.tsx";
import { FirstScreen } from "../../src/about/FirstScreen.tsx";
import { editorLink, readScript } from "../../src/about/scripts.ts";
import { STATIONS } from "../../src/about/stations.ts";
import { TABLE } from "../../src/about/table.ts";
import { Ways } from "../../src/about/Ways.tsx";
import { Waiting } from "../../src/handover/Waiting.tsx";
import { Workshop } from "../../src/about/Workshop.tsx";

export const metadata: Metadata = {
  title: "Alchemesh - 3D models from short scripts",
  description: "3D models from short scripts, by you or an AI agent.",
  // It is at more than one address, and this is the one to find.
  alternates: { canonical: HOME },
};

export default async function About() {
  const links = await Promise.all(TABLE.map(({ id }) => editorLink(id)));
  const scripts = await Promise.all(STATIONS.map(({ id }) => readScript(id)));
  return (
    <main className={styles.page}>
      <Waiting />
      <FirstScreen links={links} />
      <Demos />
      <Workshop scripts={scripts} />
      <Film name="editor" note="Scripted demo, not written by Claude" about="A scripted demo in the editor. A toy camper van is made part by part. Then it is painted mint green, and gets a surfboard and bigger wheels." />
      <Assistants />
      <Ways />
      <Film isWide name="terminal" about="In a terminal, a mug is made from its script and drawn. Its height changes from 90 to 140, and the same command draws the taller mug." />
      <section className={styles.end}>
        <h2>Start with a sentence or a number.</h2>
        <a className={styles.go} href={TO_EDITOR}>
          Open the editor
        </a>
        <footer>
          <a href="https://github.com/tupizz/alchemesh">Source</a>
          <a href="https://github.com/tupizz/alchemesh/blob/main/LICENSE">GPL-3.0-or-later</a>
          <a href="/privacy">Privacy</a>
        </footer>
      </section>
    </main>
  );
}
