import { test } from "@playwright/test";
import { firstVisit } from "./first.ts";

test.use({ browserName: "webkit", channel: "webkit" });

test("the presentation and the editor open without console errors in WebKit", firstVisit);
