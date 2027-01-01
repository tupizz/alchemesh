#!/usr/bin/env node
/**
 * Take the messages of panics out of a WebAssembly module, before `wasm-opt`.
 *
 *   node scripts/quiet_panics.mjs <in.wasm> <out.wasm> <places> [some]
 *
 * A panic in the module can write to nobody: the caller gets `RuntimeError: unreachable` and nothing else.
 * The compiler still prepares a message at each place that can panic, with its file, line and column.
 * Here the functions that start a panic stop at once, and the places become zeros. `wasm-opt` then removes
 * what prepared the messages. `<places>` is about how many places the module has, so that a compiler that
 * writes them in another way stops the build. The large module has every panic of the list below, and
 * the build stops when one is missing. `some` is for the small modules, which have only some of them.
 *
 * With ALCHEMESH_WASM_DEBUG=1 the module stays as it is.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** The functions of the standard library that start a panic and never return. */
export const PANICS = [
  "alloc::alloc::handle_alloc_error",
  "alloc::raw_vec::capacity_overflow",
  "alloc::raw_vec::handle_error",
  "alloc::sync::panic_arc_overflow",
  "alloc::vec::Vec::insert_mut::assert_failed",
  "alloc::vec::Vec::remove::assert_failed",
  "alloc::vec::Vec::swap_remove::assert_failed",
  "core::cell::lazy::panic_poisoned",
  "core::cell::panic_already_borrowed",
  "core::cell::panic_already_mutably_borrowed",
  "core::option::expect_failed",
  "core::option::unwrap_failed",
  "core::panicking::assert_failed",
  "core::panicking::assert_failed_inner",
  "core::panicking::panic",
  "core::panicking::panic_bounds_check",
  "core::panicking::panic_const::panic_const_div_by_zero",
  "core::panicking::panic_const::panic_const_rem_by_zero",
  "core::panicking::panic_fmt",
  "core::result::unwrap_failed",
  "core::slice::copy_from_slice_impl::len_mismatch_fail",
  "core::slice::index::slice_index_fail",
  "core::slice::sort::shared::smallsort::panic_on_ord_violation",
  "core::str::slice_error_fail",
  "core::str::slice_error_fail_rt",
  "hashbrown::raw::Fallibility::capacity_overflow",
  "std::sync::lazy_lock::panic_poisoned",
  "std::thread::local::panic_access_error",
];

const LIBRARY = /^(alloc|core|hashbrown|std)::/;
const LIKE_A_PANIC = /^(.*panic.*|.*_fail(ed|_rt)?|capacity_overflow|handle_.*error)$/;
/** What runs once a panic has begun, which no longer happens. */
const AFTER_A_PANIC = /(^|::)panicking::(begin_panic|panic_handler|panic_with_hook)/;
const STOP = [3, 0, 0x00, 0x0b]; // three bytes: no locals, `unreachable`, `end`

const CUSTOM = 0;
const IMPORT = 2;
const CODE = 10;
const DATA = 11;

/** A number in LEB128 and where the next byte is. */
function number(bytes, at) {
  let value = 0;
  let shift = 0;
  let byte;
  do {
    byte = bytes[at++];
    value += (byte & 127) * 2 ** shift;
    shift += 7;
  } while (byte > 127);
  return [value, at];
}

function written(value) {
  const bytes = [];
  for (; value > 127; value = Math.floor(value / 128)) bytes.push((value % 128) | 128);
  return Buffer.from([...bytes, value]);
}

function sectionsOf(module) {
  const sections = [];
  for (let at = 8; at < module.length; ) {
    const [length, start] = number(module, at + 1);
    sections.push({ id: module[at], from: at, start, end: start + length });
    at = start + length;
  }
  return sections;
}

/** `core::option::unwrap_failed` out of `_RNvNtCs1aB2_4core6option13unwrap_failed`. */
function pathOf(symbol) {
  const names = [];
  for (let at = 2; symbol.startsWith("_R") && at < symbol.length; ) {
    const digits = /^[1-9]\d*/.exec(symbol.slice(at, at + 5))?.[0];
    if (digits) {
      at += digits.length + (symbol[at + digits.length] === "_");
      names.push(symbol.slice(at, at + Number(digits)));
      at += Number(digits);
    } else if (symbol[at] === "B" || symbol[at] === "s") {
      // A place to look back at, or the mark of a crate: neither has a name.
      at = symbol.indexOf("_", at) + 1 || symbol.length;
    } else {
      at++;
    }
  }
  return names.join("::");
}

/** The name of each function by its number, from the section that `wasm-opt` drops later. */
function namesOf(module, sections) {
  const names = new Map();
  for (const { id, start, end } of sections) {
    if (id !== CUSTOM) continue;
    let [length, at] = number(module, start);
    if (module.toString("utf8", at, at + length) !== "name") continue;
    at += length;
    while (at < end) {
      const isOfFunctions = module[at] === 1;
      let count;
      [length, at] = number(module, at + 1);
      const next = at + length;
      if (isOfFunctions) {
        [count, at] = number(module, at);
        while (count--) {
          let index;
          [index, at] = number(module, at);
          [length, at] = number(module, at);
          names.set(index, module.toString("utf8", at, at + length));
          at += length;
        }
      }
      at = next;
    }
  }
  return names;
}

function panicsAmong(names, hasAll) {
  const found = new Map();
  const unknown = new Set();
  for (const [index, name] of names) {
    const path = pathOf(name);
    const known = PANICS.find((panic) => path === panic || path.startsWith(`${panic}::`));
    if (known) found.set(index, known);
    else if (LIBRARY.test(path) && !AFTER_A_PANIC.test(path) && path.split("::").some((part) => LIKE_A_PANIC.test(part))) unknown.add(path);
  }
  const missing = PANICS.filter((panic) => ![...found.values()].includes(panic));
  if (!found.size) throw new Error("the module has no panics that this script knows");
  if (hasAll && missing.length) throw new Error(`these panics are not in the module, so take them out of PANICS or correct their names: ${missing.join(", ")}`);
  if (unknown.size) throw new Error(`these functions look like panics. Add to PANICS the ones that never return: ${[...unknown].join(", ")}`);
  return found;
}

/** Fills the places with zeros and counts them. A place is the address and length of a file name, a line and a column. */
function clearPlaces(module, { start }) {
  const segments = [];
  let [count, at] = number(module, start);
  while (count--) {
    if (module[at] !== 0 || module[at + 1] !== 0x41) throw new Error("the data of the module is not where the linker puts it");
    let address;
    let length;
    // The address is signed, and the ones of our data are far below the first that looks negative.
    [address, at] = number(module, at + 2);
    [length, at] = number(module, at + 1);
    segments.push({ address, at, length });
    at += length;
  }
  const fileAt = (address, length) => {
    const segment = segments.find((one) => address >= one.address && address + length <= one.address + one.length);
    return segment ? module.toString("latin1", segment.at + address - segment.address, segment.at + address - segment.address + length) : "";
  };
  let places = 0;
  for (const segment of segments) {
    for (let offset = (4 - (segment.address % 4)) % 4; offset + 16 <= segment.length; offset += 4) {
      const from = segment.at + offset;
      const [file, length, line, column] = [0, 4, 8, 12].map((after) => module.readUInt32LE(from + after));
      if (length < 4 || length > 255 || line < 1 || line > 99_999 || column < 1 || column > 9_999) continue;
      if (!/^[\w/.@+-]+\.rs$/.test(fileAt(file, length))) continue;
      module.fill(0, from, from + 16);
      places++;
      offset += 12;
    }
  }
  return places;
}

/**
 * The same module, whose panics stop without a message. `places` is about how many places of panics it has,
 * and `hasAll` is whether it has every panic of the list.
 */
export function quietPanics(bytes, { places, hasAll = true }) {
  const module = Buffer.from(bytes);
  const sections = sectionsOf(module);
  const names = namesOf(module, sections);
  if (!names.size) throw new Error("the module has no names of functions. Build it with strip = \"debuginfo\"");
  if (sections.some(({ id }) => id === IMPORT)) throw new Error("the module has imports, which move the numbers of its functions");
  const panics = panicsAmong(names, hasAll);

  const found = clearPlaces(module, sections.find(({ id }) => id === DATA));
  if (found < places * 0.75 || found > places * 1.25) {
    throw new Error(`the module has ${found} place${found === 1 ? "" : "s"} of panics and about ${places} were expected. If the engine grew, change the number in package.json`);
  }

  const code = sections.find(({ id }) => id === CODE);
  let [count, at] = number(module, code.start);
  const bodies = [written(count)];
  for (let index = 0; index < count; index++) {
    const [length, start] = number(module, at);
    bodies.push(panics.has(index) ? Buffer.from(STOP) : module.subarray(at, start + length));
    at = start + length;
  }
  const body = Buffer.concat(bodies);
  return Buffer.concat([module.subarray(0, code.from + 1), written(body.length), body, module.subarray(code.end)]);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [from, to, places, some] = process.argv.slice(2);
  try {
    if (!(Number(places) > 0) || ![undefined, "some"].includes(some)) throw new Error("usage: quiet_panics.mjs <in.wasm> <out.wasm> <places> [some]");
    const module = readFileSync(from);
    writeFileSync(to, process.env.ALCHEMESH_WASM_DEBUG ? module : quietPanics(module, { places: Number(places), hasAll: !some }));
  } catch (error) {
    console.error(`ERR: quiet_panics: ${error.message}`);
    process.exit(1);
  }
}
