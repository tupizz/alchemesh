import type { Metadata } from "next";
import { HOME } from "../../src/addresses.ts";
import styles from "../../src/about/about.module.css";
import { Assistants } from "../../src/about/Assistants.tsx";
import { Demos } from "../../src/about/Demos.tsx";
import { Film } from "../../src/about/Film.tsx";
import { editorLink, readScript } from "../../src/about/scripts.ts";
import { STATIONS } from "../../src/about/stations.ts";
import { TABLE } from "../../src/about/table.ts";
import { Tour } from "../../src/about/Tour.tsx";
import { Ways } from "../../src/about/Ways.tsx";
import { Waiting } from "../../src/handover/Waiting.tsx";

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
      <Tour links={links} scripts={scripts}>
        <Demos />
        <Film name="editor" note="Scripted demo, not written by Claude" about="A scripted demo in the editor. A café is made part by part, and two people stand at its table and talk. Then a camera films them in three shots, and the gift on the table turns blue." />
        <Assistants />
        <Ways />
        <Film isWide name="terminal" about="In a terminal, a mug is made from its script and drawn. Its height changes from 90 to 140, and the same command draws the taller mug." />
      </Tour>
    </main>
  );
}
