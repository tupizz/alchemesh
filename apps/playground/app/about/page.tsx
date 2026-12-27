import type { Metadata } from "next";
import styles from "../../src/about/about.module.css";
import { FirstScreen } from "../../src/about/FirstScreen.tsx";
import { editorLink, readScript } from "../../src/about/scripts.ts";
import { STATIONS } from "../../src/about/stations.ts";
import { TABLE } from "../../src/about/table.ts";
import { Workshop } from "../../src/about/Workshop.tsx";

export const metadata: Metadata = {
  title: "Alchemesh - 3D models from short scripts",
  description: "3D models from short scripts, by you or an AI agent.",
  // Until the page is whole.
  robots: { index: false },
};

export default async function About() {
  const links = await Promise.all(TABLE.map(({ id }) => editorLink(id)));
  const scripts = await Promise.all(STATIONS.map(({ id }) => readScript(id)));
  return (
    <main className={styles.page}>
      <FirstScreen links={links} />
      <Workshop scripts={scripts} />
    </main>
  );
}
