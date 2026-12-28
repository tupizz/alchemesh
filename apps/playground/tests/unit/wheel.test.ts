/**
 * A mouse wheel zooms, and two fingers on a trackpad orbit, as in Blender. The browser does not say which of the two it is.
 * The numbers are the ones that Chromium, WebKit and Firefox make, read in their sources. The ones of WebKit also come from its real events.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Move, type Surroundings, Wheel, type WheelLike } from "../../src/viewer/wheel.ts";

const MAC: Surroundings = { isMac: true, isSafari: false, pixelRatio: 2 };
const SAFARI: Surroundings = { isMac: true, isSafari: true, pixelRatio: 2 };
const PC: Surroundings = { isMac: false, isSafari: false, pixelRatio: 1 };
/** What Blender does to the distance for each step of a wheel: `view_zoom_apply_step`. */
const STEP = 1.2;

type Sent = Partial<WheelLike> & { after?: number; isCtrlHeld?: boolean };

/** Sends the events, 16 ms from each other when they do not say, and gives back what the camera has to do for each. */
function send(where: Surroundings, events: Sent[], wheel = new Wheel(() => where), start = 1000): (Move | null)[] {
  let now = start;
  return events.map(({ after = 16, isCtrlHeld = false, ...event }) => {
    now += after;
    return wheel.read({ deltaMode: 0, deltaX: 0, deltaY: 0, wheelDeltaX: 0, wheelDeltaY: 0, shiftKey: false, ctrlKey: false, timeStamp: now, ...event }, isCtrlHeld);
  });
}
const kinds = (moves: (Move | null)[]) => [...new Set(moves.map((move) => move?.kind ?? "nothing"))];
/** How much farther the camera is after all of it. */
const farther = (moves: (Move | null)[]) => moves.reduce((far, move) => (move?.kind === "zoom" ? far * move.factor : far), 1);
const isNear = (actual: number, expected: number) => assert.ok(Math.abs(actual / expected - 1) < 1e-6, `${actual} is not ${expected}`);

/** Chromium on a Mac: 40 px for each unit of AppKit, which are tenths with a fixed point, and 120 for each step. */
const macMouse = (units: number, steps = Math.sign(units)): Sent => ({ deltaY: (Math.round(units * 65536) / 65536) * 40, wheelDeltaY: -120 * steps });
const macPad = (deltaX: number, deltaY: number): Sent => ({ deltaX, deltaY, wheelDeltaX: -3 * deltaX, wheelDeltaY: -3 * deltaY });
const safariMouse = (units: number): Sent => ({ deltaY: (Math.round(units * 65536) / 65536) * 40, wheelDeltaY: Math.trunc(-120 * units) });
const pcPad = (deltaX: number, deltaY: number): Sent => ({ deltaX, deltaY, wheelDeltaX: -deltaX, wheelDeltaY: -deltaY });
/** From the first touch to the end of the inertia. */
const STRONG = [1, 4, 20, 60, 95, 120, 118, 90, 80, 61, 40, 22, 10, 3, 1];

test("one slow step of a wheel on a Mac is one step of Blender", () => {
  isNear(farther(send(MAC, [macMouse(0.1)])), STEP);
  isNear(farther(send(MAC, [macMouse(-0.1)])), 1 / STEP);
  isNear(farther(send(SAFARI, [safariMouse(0.1)])), STEP);
});

test("a fast spin on a Mac is one step for each event, however large the system makes it", () => {
  const spin = [0.1, 0.3, 0.7, 1, 1.3, 2, 3, 2, 0.7];
  for (const moves of [send(MAC, spin.map((units) => macMouse(units))), send(MAC, spin.map((units) => macMouse(units, Math.ceil(units)))), send(SAFARI, spin.map(safariMouse))]) {
    assert.deepEqual(kinds(moves), ["zoom"]);
    isNear(farther(moves), STEP ** spin.length);
  }
});

test("a mouse without acceleration on a Mac zooms, though its numbers are the ones of a trackpad", () => {
  isNear(farther(send(MAC, [macMouse(1), macMouse(1), macMouse(1)])), STEP ** 3);
  isNear(farther(send(SAFARI, [safariMouse(1), safariMouse(1)])), STEP ** 2);
});

for (const [name, where, pad] of [["a Mac", MAC, macPad], ["Safari", SAFARI, macPad], ["Windows or Linux", PC, pcPad]] as const)
  test(`two strong fingers on ${name} orbit from the first touch to the end of the inertia`, () => {
    assert.deepEqual(kinds(send(where, STRONG.map((delta) => pad(0, delta)))), ["orbit"]);
    assert.deepEqual(send(where, [pad(7, -13)]), [{ kind: "orbit", dx: -7, dy: 13 }]);
  });

test("Windows and Linux give one step for each step of the wheel, also when one event brings more", () => {
  // Windows has 100 px a step with three lines, 33 with one. Linux has 120, as a trackpad could.
  for (const deltaY of [100, 100 / 3, 120]) isNear(farther(send(PC, [{ deltaY, wheelDeltaY: -120 }])), STEP);
  isNear(farther(send(PC, [{ deltaY: 300, wheelDeltaY: -360 }])), STEP ** 3);
  isNear(farther(send(PC, [{ deltaMode: 2, deltaY: 1, wheelDeltaY: -120 }])), STEP);
});

test("a wheel with fine steps zooms when they add up to a whole one, and starts again the other way", () => {
  const fine = (parts: number): Sent => ({ deltaY: 25 * parts, wheelDeltaY: -30 * parts });
  assert.deepEqual(send(PC, [fine(1), fine(1), fine(1)]), [null, null, null]);
  isNear(farther(send(PC, [1, 1, 1, 1, 1].map(fine))), STEP);
  assert.deepEqual(send(PC, [1, 1, 1, -1, -1, -1].map(fine)), [null, null, null, null, null, null]);
  isNear(farther(send(PC, [1, 1, 1, -1, -1, -1, -1].map(fine))), 1 / STEP);
});

test("Firefox gives a mouse in lines and a trackpad in pixels", () => {
  isNear(farther(send(MAC, [0.1, 0.7, 3].map((lines) => ({ deltaMode: 1, deltaY: lines, wheelDeltaY: Math.round(-lines * 48) })))), STEP ** 3);
  isNear(farther(send(PC, [{ deltaMode: 1, deltaY: 3, wheelDeltaY: -120 }, { deltaMode: 1, deltaY: 1, wheelDeltaY: -120 }])), STEP ** 2);
  assert.deepEqual(kinds(send(MAC, STRONG.map((delta) => macPad(0, delta)))), ["orbit"]);
});

test("the mode of Firefox is asked for before its numbers, or it turns the lines into pixels", () => {
  const asked: string[] = [];
  const event = { deltaMode: 1, deltaX: 0, deltaY: 3, wheelDeltaX: 0, wheelDeltaY: -120, shiftKey: false, ctrlKey: false, timeStamp: 1 };
  new Wheel(() => PC).read(new Proxy(event, { get: (all, name) => (asked.push(String(name)), Reflect.get(all, name)) }), false);
  const first = asked.findIndex((name) => name.startsWith("delta"));
  assert.equal(asked[first], "deltaMode");
});

test("the zoom of the page changes nothing", () => {
  for (const zoom of [0.5, 0.67, 0.8, 0.9, 1.1, 1.25, 1.5, 2, 3])
    for (const [where, mouse, pad, screens] of [[MAC, macMouse(0.1), macPad, [1, 2]], [PC, { deltaY: 100, wheelDeltaY: -120 }, pcPad, [1]], [PC, { deltaY: 120, wheelDeltaY: -120 }, pcPad, [1, 2]]] as const)
      for (const screen of screens) {
        const smaller = (event: Sent): Sent => ({ ...event, deltaY: event.deltaY! / zoom, wheelDeltaY: Math.trunc(event.wheelDeltaY! / zoom) });
        const at = { ...where, pixelRatio: screen * zoom };
        assert.deepEqual(kinds(send(at, [mouse, mouse, mouse].map(smaller))), ["zoom"], `a mouse at ${zoom} on a screen of ${screen}`);
        assert.deepEqual(kinds(send(at, STRONG.map((delta) => smaller(pad(0, delta))))), ["orbit"], `a trackpad at ${zoom} on a screen of ${screen}`);
      }
});

test("a screen with a scale of 125 % or 150 % still has one step for each step", () => {
  for (const pixelRatio of [1.25, 1.5, 1.75, 2]) isNear(farther(send({ ...PC, pixelRatio }, [{ deltaY: 100, wheelDeltaY: -120 }, { deltaY: 100, wheelDeltaY: -120 }])), STEP ** 2);
});

test("a hand that goes from the mouse to the trackpad, and back, has each of them at once", () => {
  const moves = send(MAC, [macMouse(0.1), macMouse(0.3), macPad(0, 2), macPad(1, 9), macMouse(0.1)]);
  assert.deepEqual(moves.map((move) => move?.kind), ["zoom", "zoom", "orbit", "orbit", "zoom"]);
});

test("an event that both could send belongs to what the hand already does, and alone it is a step", () => {
  const both = macPad(0, 40);
  assert.deepEqual(kinds(send(MAC, [macPad(0, 12), both, macPad(0, 41)])), ["orbit"]);
  assert.deepEqual(kinds(send(MAC, [macMouse(0.7), both])), ["zoom"]);
  assert.deepEqual(send(MAC, [macPad(0, 12), { ...both, after: 1100 }]).map((move) => move?.kind), ["orbit", "zoom"]);
});

test("strong fingers never zoom on a slow page, where the events of one gesture are far apart", () => {
  // Both devices could send 40, 80 and 120 px: they are one, two and three steps of a wheel.
  const strong = [4, 60, 40, 95, 80, 118, 120, 90, 40, 10, 2];
  for (const [where, pad] of [[MAC, macPad], [SAFARI, macPad], [PC, macPad], [PC, pcPad]] as const)
    for (const after of [300, 450, 600])
      for (const way of [-1, 1]) {
        const events = strong.map((delta) => ({ ...pad(0, way * delta), after }));
        assert.deepEqual(kinds(send(where, events)), ["orbit"], `${after} ms apart`);
        assert.deepEqual(kinds(send(where, events.map((event) => ({ ...event, shiftKey: true })))), ["pan"], `${after} ms apart, with Shift`);
      }
});

test("a mouse whose steps a trackpad could send too zooms again a second after the trackpad, also while it goes on turning", () => {
  const spin = Array.from({ length: 30 }, () => ({ ...macMouse(1), after: 100 }));
  const moves = send(MAC, [macPad(0, 12), ...spin]).map((move) => move?.kind);
  assert.equal(moves.lastIndexOf("orbit"), 10);
  assert.equal(moves.indexOf("zoom"), 11);
  // A step that only a mouse can make says at once that the hand is there.
  assert.deepEqual(send(MAC, [macPad(0, 12), macMouse(0.3), macMouse(1)]).map((move) => move?.kind), ["orbit", "zoom", "zoom"]);
});

test("Shift turns the wheel of a mouse on its side, and it zooms all the same", () => {
  const { deltaY, wheelDeltaY } = macMouse(0.3);
  isNear(farther(send(MAC, [{ deltaX: deltaY, wheelDeltaX: wheelDeltaY, shiftKey: true }])), STEP);
  isNear(farther(send(PC, [{ deltaX: 100, wheelDeltaX: -120, shiftKey: true }])), STEP);
});

test("Shift moves the scene with two fingers, and Ctrl zooms", () => {
  assert.deepEqual(send(MAC, [{ ...macPad(5, -9), shiftKey: true }]), [{ kind: "pan", dx: -5, dy: 9 }]);
  const moves = send(MAC, [{ ...macPad(0, 5), ctrlKey: true, isCtrlHeld: true }]);
  assert.deepEqual(kinds(moves), ["zoom"]);
  assert.ok(farther(moves) > 1);
});

test("a key in the middle of a gesture, or in its inertia, changes nothing until the next one", () => {
  const start = [2, 30, 80].map((delta) => macPad(0, delta));
  const rest = [60, 20, 4].map((delta) => macPad(0, delta));
  assert.deepEqual(kinds(send(MAC, [...start, ...rest.map((event) => ({ ...event, shiftKey: true }))])), ["orbit"]);
  assert.deepEqual(kinds(send(MAC, [...start, ...rest.map((event) => ({ ...event, ctrlKey: true, isCtrlHeld: true }))])), ["orbit"]);
  assert.deepEqual(kinds(send(MAC, [...start.map((event) => ({ ...event, shiftKey: true })), ...rest])), ["pan"]);
  assert.deepEqual(send(MAC, [...start, { ...macPad(0, 3), shiftKey: true, after: 1000 }]).at(-1)?.kind, "pan");
});

test("a pinch zooms, also right after two fingers that orbit", () => {
  // Chromium sends the sign of a pinch as a whole step, and Firefox as pixels.
  const chromium = (deltaY: number): Sent => ({ deltaY, wheelDeltaY: -120 * Math.sign(deltaY), ctrlKey: true });
  const firefox = (deltaY: number): Sent => ({ ...macPad(0, deltaY), ctrlKey: true });
  for (const pinch of [chromium, firefox]) {
    const moves = send(MAC, [macPad(0, 12), macPad(0, 6), pinch(-1.5), pinch(-2.25), macPad(0, 5)]);
    assert.deepEqual(moves.map((move) => move?.kind), ["orbit", "orbit", "zoom", "zoom", "orbit"]);
    assert.ok(farther(moves) < 1 && farther(moves) > 0.9, "a pinch is as fine as the fingers");
  }
});

test("the end of a gesture has no way to go, and does nothing", () => {
  assert.deepEqual(send(MAC, [macPad(0, 0)]), [null]);
});
