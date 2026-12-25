/**
 * How many visits each day had, and in how many of them something happened:
 *
 *   vercel env run -e production -- npm run visits -w apps/playground
 *
 * `DAYS` says how many days to show. It never prints where the numbers are.
 */
import { dayOf, keyOf, run } from "../src/visits/store.ts";
import { table } from "../src/visits/table.ts";

const { KV_REST_API_URL: url, KV_REST_API_TOKEN: token, DAYS = "30" } = process.env;
if (!url || !token) {
  console.error("This needs KV_REST_API_URL and KV_REST_API_TOKEN in the environment.");
  process.exit(1);
}
if (!(Number.isInteger(Number(DAYS)) && Number(DAYS) > 0)) {
  console.error(`DAYS is "${DAYS}", and has to be a whole number of days, such as 30.`);
  process.exit(1);
}
const days = Array.from({ length: Number(DAYS) }, (_, i) => dayOf(Date.now() - i * 86_400_000));
try {
  const answers = (await run({ url, token }, days.map((day) => ["HGETALL", keyOf("production", day)]))) as string[][];
  const countsOf = (pairs: string[]) => Object.fromEntries(Array.from({ length: pairs.length / 2 }, (_, i) => [pairs[i * 2], Number(pairs[i * 2 + 1])]));
  console.log(table(days.map((day, i) => ({ day, counts: countsOf(answers[i]) }))));
} catch {
  // What went wrong can have the address in it.
  console.error("The store did not answer.");
  process.exit(1);
}
