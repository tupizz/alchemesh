/** What the page does when the server of the shared scenes turns it away. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { RoomConnection, type RoomEvents } from "../../src/room/client/connection.ts";
import { newKey } from "../../src/room/key.ts";
import { Closed, DAY } from "../../src/room/protocol.ts";
import { letTimePass } from "../fakes/clock.ts";

test("a page that is turned away in the last moment of a day comes back when the new one begins, and not a day later", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2027-01-05T23:59:59.999Z") });
  const sockets: WebSocket[] = [];
  const browser = {
    document: Object.assign(new EventTarget(), { hidden: false }),
    location: { origin: "https://alchemesh.test" },
    addEventListener() {},
    removeEventListener() {},
    WebSocket: class { constructor() { sockets.push(this as never); } send() {} close() {} },
  };
  const before = Object.keys(browser).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  for (const [name, value] of Object.entries(browser)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  const nothing = () => {};
  const events: RoomEvents = { joined: nothing, renewed: nothing, people: nothing, live: nothing, busy: nothing, kept: nothing, rest: nothing, ended: nothing };
  const me = { name: "Ana", color: 0, selected: null, cursor: null, pointer: null, pose: null, builds: false, holds: null };
  const connection = new RoomConnection(newKey(), me as never, events, () => false, null);
  t.after(() => {
    connection.leave();
    for (const [name, old] of before) old ? Object.defineProperty(globalThis, name, old) : Reflect.deleteProperty(globalThis, name);
  });
  letTimePass(t);
  sockets[0].onclose!({ code: Closed.Busy, reason: DAY } as CloseEvent);
  // The first two minutes of the day, and a second for a timer that is early.
  for (let second = 0; second < 125; second++) t.mock.timers.tick(1000);
  assert.ok(sockets.length > 1, "it did not try again");
});
