/** The limits of a day begin again at midnight in UTC. */
const DAY_MS = 86_400_000;

/** In milliseconds. The day can end between two readings of the clock, so one answer takes one. */
export const untilNextDay = (now = Date.now()): number => DAY_MS - (now % DAY_MS);

/** That moment on the clock of whoever reads it, for after "Try again". */
export function nextDay(locale?: string): string {
  const now = new Date(Date.now());
  const then = new Date(now.getTime() + untilNextDay(now.getTime()));
  return `${then.getDate() === now.getDate() ? "" : "tomorrow "}after ${then.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" })}`;
}
