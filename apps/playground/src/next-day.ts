/** The limits of a day begin again at midnight in UTC. */
const DAY_MS = 86_400_000;

export const untilNextDay = (): number => DAY_MS - (Date.now() % DAY_MS);

/** That moment on the clock of whoever reads it, for after "Try again". */
export function nextDay(locale?: string): string {
  const now = new Date(Date.now());
  const then = new Date(now.getTime() + untilNextDay());
  return `${then.getDate() === now.getDate() ? "" : "tomorrow "}after ${then.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" })}`;
}
