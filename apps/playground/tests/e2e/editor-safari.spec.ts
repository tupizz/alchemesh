import { test } from "@playwright/test";
import { firstVisit } from "./first.ts";
import { fontsReturn } from "./fonts.ts";

test.use({ browserName: "webkit", channel: "webkit" });

test("the presentation and the editor open without console errors in WebKit", firstVisit);

test("the editor fonts return without a reload in WebKit", fontsReturn);
