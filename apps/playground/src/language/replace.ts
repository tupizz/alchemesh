export type Replaced = { script: string } | { error: string };

/** Replaces text that must appear exactly once, so that an edit never lands in the wrong place. */
export function replaceOnce(script: string, oldText: string, newText: string): Replaced {
  const times = oldText ? script.split(oldText).length - 1 : 0;
  if (times === 0) return { error: "old_text is not in the script. Copy it exactly, with its spaces." };
  if (times > 1) return { error: `old_text appears ${times} times. Include more of the text around it.` };
  const at = script.indexOf(oldText);
  return { script: script.slice(0, at) + newText + script.slice(at + oldText.length) };
}
