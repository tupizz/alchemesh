import { test } from "@playwright/test";
import { recovery } from "./recovery.ts";

for (const [name, run] of Object.entries(recovery)) test(name, run);
