import { EDITOR } from "../addresses.ts";
import { type Ended, PACKAGE } from "./limits.ts";

/** What the person gives to their agent. An older package does not know the way in, and then the agent has to say so. */
export const askFor = (origin: string, code: string): string =>
  `Work in my open Alchemesh scene: call the Alchemesh tool inspect with {"editor": "${origin === EDITOR ? code : `${origin}/#${code}`}"}. ` +
  `If inspect does not know "editor", tell me to update alchemesh to ${PACKAGE} or later, and stop there.`;

/** Whether another try helps before tomorrow. */
export const isForToday = (problem: string): boolean => [whyEnded.spent, whyEnded.share].includes(problem);

export const whyEnded: Record<Ended, string> = {
  door: "Nobody used the code in 10 minutes.",
  idle: "there was no message for 30 minutes.",
  longest: "a connection lasts 8 hours at most.",
  full: "Too many agents are connected to Alchemesh right now. Try again in a few minutes.",
  enough: "Three agents are connected from your network already. Disconnect one of them first.",
  spent: "Agents have reached the limit of this site for today. Try again tomorrow.",
  share: "Agents from your network have reached their limit for today. Try again tomorrow.",
  lost: "The server does not answer. Try again.",
};
