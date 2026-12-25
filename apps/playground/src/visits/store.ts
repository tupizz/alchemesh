/** Where the numbers of each day are. */
export interface Store {
  url: string;
  token: string;
}

/** A request that waits longer than this is lost. */
const LONGEST_MS = 2000;

/** Days are the ones of UTC. */
export const dayOf = (time: number): string => new Date(time).toISOString().slice(0, 10);

/** One number for each name, and `all` for their sum. */
export const keyOf = (environment: string, day: string): string => `${environment}:visits:${day}`;

/** Runs commands on an Upstash Redis in one request. */
export async function run({ url, token }: Store, commands: (string | number)[][], fetch = globalThis.fetch): Promise<unknown[]> {
  const response = await fetch(`${url}/pipeline`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(commands), signal: AbortSignal.timeout(LONGEST_MS) });
  if (!response.ok) throw new Error(`The store answered ${response.status}.`);
  const answers = (await response.json()) as { result?: unknown; error?: string }[];
  if (answers.some(({ error }) => error)) throw new Error("The store refused a command.");
  return answers.map(({ result }) => result);
}
