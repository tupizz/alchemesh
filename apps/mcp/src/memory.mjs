const MEMORY = 5;

function readNumber(bytes, at) {
  let value = 0;
  for (let shift = 0; ; shift += 7) {
    const byte = bytes[at++];
    value += (byte & 127) * 2 ** shift;
    if (byte < 128) return [value, at];
  }
}

function numberBytes(value) {
  const bytes = [];
  for (; value > 127; value = Math.floor(value / 128)) bytes.push((value % 128) | 128);
  return [...bytes, value];
}

/**
 * The same WebAssembly module with a limit on its memory, in pages of 64 KB. A module that owns its memory
 * takes no limit from outside, so the limit goes in its memory section:
 * https://webassembly.github.io/spec/core/binary/modules.html#memory-section
 */
export function withMemoryLimit(module, pages) {
  for (let start = 8; start < module.length; ) {
    const [size, body] = readNumber(module, start + 1);
    const end = body + size;
    if (module[start] === MEMORY) {
      const [count, flags] = readNumber(module, body);
      const [first] = readNumber(module, flags + 1);
      if (count !== 1 || module[flags] > 1) throw new Error("this module does not have one plain memory");
      const section = [1, 1, ...numberBytes(first), ...numberBytes(pages)];
      return Buffer.concat([module.subarray(0, start), Buffer.from([MEMORY, ...numberBytes(section.length), ...section]), module.subarray(end)]);
    }
    start = end;
  }
  throw new Error("this module has no memory of its own");
}
