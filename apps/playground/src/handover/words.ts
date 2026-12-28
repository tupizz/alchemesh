/**
 * What the two addresses say to each other. The editor asks for one project at a time, and says with the next
 * question that it has the last one. Both sides name the other one exactly, and hear nobody else.
 */
import type { Project } from "../projects/shelf.ts";

/** The first address opens the editor with this. */
export const BRING = "#bring";

/** A project that comes from another address, with all that belongs to it. */
export interface Given {
  project: Project;
  /** Tells this state of the project from a later one. */
  stamp: string;
  picture: { type: string; bytes: ArrayBuffer } | null;
  files: { name: string; bytes: ArrayBuffer }[];
}

export type Question = { alchemesh: "next"; kept: Pick<Given, "stamp"> & { id: string } | null };

export type Answer =
  /** The page listens. */
  | { alchemesh: "here" }
  /** The browser does not show a frame what this address has. */
  | { alchemesh: "hidden" }
  | ({ alchemesh: "project" } & Given)
  | { alchemesh: "end" };
