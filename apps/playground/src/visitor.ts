/** Tells visitors of the server apart without keeping who they are. */
import { createHash } from "node:crypto";

/**
 * A code for this address, for as long as `period` stays the same. Without `secret`, whoever reads
 * the store could try every address until one gives the same code.
 */
export const visitor = (address: string | null, period: string, secret: string): string =>
  createHash("sha256")
    .update(`${period} ${secret} ${home(address ?? "unknown")}`)
    .digest("hex")
    .slice(0, 32);

/** The same for this day, for a count that the store has for two days at most. The address of the store has its password, so only the server knows it. */
export const visitorToday = (address: string | null, env = process.env as { REDIS_URL?: string; KV_URL?: string }): string | null =>
  address && visitor(address, new Date().toISOString().slice(0, 10), env.REDIS_URL ?? env.KV_URL ?? "");

/**
 * A home has one IPv4 address, or a whole /64 of IPv6 ones. Some have a /56, which would be 256 homes here. The
 * site has no IPv6 address (no AAAA record), so nobody comes that way. Look at this again when it gets one.
 */
function home(address: string): string {
  if (!address.includes(":")) return address;
  const [head, tail] = address.split("::");
  const groups = head.split(":");
  if (tail !== undefined) while (groups.length + (tail ? tail.split(":").length : 0) < 8) groups.push("0");
  return groups.slice(0, 4).join(":");
}
