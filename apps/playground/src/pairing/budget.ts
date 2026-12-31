import { budgetsFor } from "../budget.ts";
import { perDay, SHARE } from "./limits.ts";

export const budgetOf = budgetsFor({ name: "pairings", perDay, share: SHARE });
