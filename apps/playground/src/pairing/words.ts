import { EDITOR } from "../addresses.ts";
import { type Ended, PACKAGE } from "./limits.ts";

/** What the person gives to their agent. An older package does not know the way in, and then the agent has to say so. */
export const askFor = (origin: string, code: string): string =>
  `Work in my open Alchemesh scene: call the Alchemesh tool inspect with {"editor": "${origin === EDITOR ? code : `${origin}/#${code}`}"}. ` +
  `If inspect does not know "editor", tell me to update alchemesh to ${PACKAGE} or later, and stop there.`;

const WHY: Record<Ended, string> = {
  door: "Nobody used the code in 10 minutes.",
  idle: "there was no message for 30 minutes.",
  longest: "a connection lasts 8 hours at most.",
  full: "Too many agents are connected to Alchemesh right now. Try again in a few minutes.",
  enough: "Three agents are connected from your network already. Disconnect one of them first.",
  spent: "Agents have reached the limit of this site for today.",
  share: "Agents from your network have reached their limit for today.",
  lost: "The server does not answer. Try again.",
};
const isLimit = (why: Ended) => why === "spent" || why === "share";

/** The limits of a day begin again at midnight in UTC. This is on the clock of whoever reads it. */
function nextDay(locale?: string): string {
  const now = new Date();
  const then = new Date(now);
  then.setUTCHours(24, 0, 0, 0);
  return `${then.getDate() === now.getDate() ? "" : "tomorrow "}after ${then.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" })}`;
}

export const whyEnded = (why: Ended, locale?: string): string => (isLimit(why) ? `${WHY[why]} Try again ${nextDay(locale)}.` : WHY[why]);

/** Whether another try helps before the next day. */
export const isForToday = (problem: string): boolean => [WHY.spent, WHY.share].some((why) => problem.startsWith(why));
