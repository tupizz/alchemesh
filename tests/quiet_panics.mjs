/** `scripts/quiet_panics.mjs`, on a module small enough to write by hand. */
import assert from "node:assert/strict";
import { PANICS, quietPanics } from "../scripts/quiet_panics.mjs";

const text = (value) => [value.length, ...Buffer.from(value)];
const size = (n) => (n < 128 ? [n] : [(n & 127) | 128, ...size(n >> 7)]);
const section = (id, bytes) => [id, ...size(bytes.length), ...bytes];
const many = (items) => [...size(items.length), ...items.flat()];
const sized = (bytes) => [...size(bytes.length), ...bytes];
const word = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24];
/** `core::option::unwrap_failed` as the compiler writes it, with the mark that it gives to each crate. */
const symbol = (path) => {
  const [crate, ...names] = path.split("::");
  return `_RNv${"Nt".repeat(names.length - 1)}Cs1aB2_${[crate, ...names].map((name) => `${name.length}${name}`).join("")}`;
};

const FILE = "crates/a/src/lib.rs";
const PLACE = 64;
const LIKE_A_PLACE = 96;
/** The panics store a 7 before they stop, as one that writes a message does. `answer` gives 42 and `stop` calls the first panic. */
function moduleOf({ panics = PANICS, others = [], isNamed = true } = {}) {
  const stores = [0, 0x41, 0, 0x41, 7, 0x36, 2, 0, 0x00, 0x0b];
  const names = [...panics.map(symbol), ...others, "answer", "stop"];
  const at = names.length - 2;
  const data = Buffer.alloc(112);
  data.set(Buffer.from(FILE), 16);
  data.set([word(16), word(FILE.length), word(12), word(5)].flat(), PLACE);
  data.set([word(16), word(4), word(12), word(5)].flat(), LIKE_A_PLACE);
  return Uint8Array.from([
    0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
    ...section(1, many([[0x60, 0, 0], [0x60, 0, 1, 0x7f]])),
    ...section(3, many(names.map((_, i) => [i === at ? 1 : 0]))),
    ...section(5, [1, 0, 1]),
    ...section(7, many([[...text("memory"), 2, 0], [...text("answer"), 0, ...size(at)], [...text("stop"), 0, ...size(at + 1)]])),
    ...section(10, many([...names.slice(0, at).map(() => sized(stores)), sized([0, 0x41, 42, 0x0b]), sized([0, 0x10, 0, 0x0b])])),
    ...section(11, many([[0, 0x41, 0, 0x0b, ...sized([...data])]])),
    ...(isNamed ? section(0, [...text("name"), ...section(1, many(names.map((name, i) => [...size(i), ...sized([...Buffer.from(name)])])))]) : []),
  ]);
}

const run = (bytes) => new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
const memory = ({ memory }, from, length) => Buffer.from(memory.buffer, from, length);

const before = run(moduleOf());
assert.throws(() => before.stop(), WebAssembly.RuntimeError);
assert.equal(memory(before, 0, 1)[0], 7);

const after = run(quietPanics(moduleOf(), { places: 1 }));
assert.throws(() => after.stop(), (error) => error instanceof WebAssembly.RuntimeError && /unreachable/.test(error.message));
assert.equal(memory(after, 0, 1)[0], 0, "a panic stops before it writes a message");
assert.equal(after.answer(), 42);
assert.ok(memory(after, PLACE, 16).every((byte) => byte === 0), "the place of a panic is gone");
assert.equal(memory(after, 16, FILE.length).toString(), FILE);
assert.equal(memory(after, LIKE_A_PLACE, 16).readUInt32LE(8), 12, "four numbers that are no place stay");

const [first, ...rest] = PANICS;
assert.throws(() => quietPanics(moduleOf({ panics: rest }), { places: 1 }), new RegExp(`not in the module.*${first}`, "s"));
// A small module has only some of them, and still stops at one that nobody knows.
const small = run(quietPanics(moduleOf({ panics: [first] }), { places: 1, hasAll: false }));
assert.throws(() => small.stop(), /unreachable/);
assert.equal(memory(small, 0, 1)[0], 0);
assert.throws(() => quietPanics(moduleOf({ panics: [] }), { places: 1, hasAll: false }), /no panics/);
assert.throws(() => quietPanics(moduleOf({ panics: [first], others: [symbol("core::panicking::panic_new_way")] }), { places: 1, hasAll: false }), /panic_new_way/);
assert.throws(() => quietPanics(moduleOf({ others: [symbol("core::panicking::panic_new_way")] }), { places: 1 }), /core::panicking::panic_new_way/);
assert.throws(() => quietPanics(moduleOf({ others: [symbol("alloc::vec::drain_failed")] }), { places: 1 }), /alloc::vec::drain_failed/);
// Our own functions can have any name, and what the standard library does after a panic began is never reached.
quietPanics(moduleOf({ others: [symbol("alchemesh_core::panic_button"), symbol("std::panicking::panic_with_hook")] }), { places: 1 });
assert.throws(() => quietPanics(moduleOf(), { places: 100 }), /1 place.*100/s);
assert.throws(() => quietPanics(moduleOf({ isNamed: false }), { places: 1 }), /no names/);
console.log("PASS: panics stop without a message, and an unknown one stops the build");
