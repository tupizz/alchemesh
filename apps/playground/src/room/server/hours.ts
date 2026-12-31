/**
 * The time that people are connected to shared scenes in a day. A server is awake, and paid for, as long as one
 * connection is open on it, and nothing says how many share a server. So this holds when none does.
 */
import { budgetsFor } from "../../budget.ts";

const HOUR = 3600;
const ALL = 235 * HOUR;

/**
 * Near the end nobody new gets in, and later nobody comes back. One address has 12 people for four hours. It takes
 * four such addresses before nobody new gets in.
 */
export const hoursOf = budgetsFor({ name: "scenes", perDay: () => ({ new: { seconds: 0.75 * ALL }, all: { seconds: ALL } }), share: { seconds: 48 * HOUR }, startsUncounted: true });
