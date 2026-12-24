import assert from "node:assert/strict";
import { test } from "node:test";
import { arrivingText } from "../../src/agent/arriving.ts";

test("a value that is still arriving is readable up to its last character", () => {
  assert.deepEqual(arrivingText('{"script": "a = box(1, '), { script: "a = box(1, " });
});

test("an escape that is cut in the middle waits for its other half", () => {
  assert.deepEqual(arrivingText('{"script": "a\\'), { script: "a" });
  assert.deepEqual(arrivingText('{"script": "a\\u00e'), { script: "a" });
  assert.deepEqual(arrivingText('{"script": "a\\u00e9'), { script: "aé" });
});

test("quotes and new lines inside the text are decoded", () => {
  assert.deepEqual(arrivingText('{"script": "units(\\"mm\\")\\nb'), { script: 'units("mm")\nb' });
});

test("finished values keep their place next to the one that arrives", () => {
  assert.deepEqual(arrivingText('{"old_text": "a, \\"b\\": c", "new_text": "x'), { old_text: 'a, "b": c', new_text: "x" });
});

test("a name without its value is not there yet", () => {
  for (const json of ["", "{", '{"scr', '{"script"', '{"script": ']) assert.deepEqual(arrivingText(json), {});
});

test("every prefix of a tool input reads as a prefix of its text", () => {
  const script = 'a = box(1, 2, 3) # 5" \\ wide\n\tb = "é😀"\n';
  const json = JSON.stringify({ script });
  for (let end = 0; end <= json.length; end++) {
    const { script: read = "" } = arrivingText(json.slice(0, end));
    assert.ok(script.startsWith(read), JSON.stringify(read));
  }
  assert.equal(arrivingText(json).script, script);
});
