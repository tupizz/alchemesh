import { test } from "@playwright/test";
import { recovery } from "./recovery.ts";
import { firstVisit } from "./first.ts";
import { fontsReturn } from "./fonts.ts";

test.use({ browserName: "webkit", channel: "webkit" });

for (const [name, run] of Object.entries(recovery)) test(name, run);

test("the presentation and the editor open without console errors in WebKit", firstVisit);

test("the editor fonts return without a reload in WebKit", fontsReturn);
