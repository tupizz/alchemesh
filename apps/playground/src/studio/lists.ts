/** The lists in an answer. The rest of it stays as the model wrote it. */
export interface List {
  /** The number of the first item. `null` for a list without numbers. */
  start: number | null;
  items: { text: string; lists: List[] }[];
}

/** The mark of a point whose words did not arrive yet. */
const MARK = /\n\s*(?:[-*•]|\d{1,3}[.)])\s*$/;
const ITEM = /^(\s*)(?:[-*•]|(\d{1,3})[.)])\s+(\S.*)$/;

export function blocksOf(text: string): (string | List)[] {
  const blocks: (string | List)[] = [];
  let words: string[] = [];
  /** The lists that the next item can go on with, from the outer one in. */
  let open: { indent: number; list: List }[] = [];
  const close = () => {
    const paragraph = words.join("\n").replace(/^\s*\n|\s+$/g, "");
    if (paragraph) blocks.push(...paragraph.split(/\n\s*\n/));
    words = [];
  };
  for (const line of text.replace(MARK, "").split("\n")) {
    const [, space, number, said] = ITEM.exec(line) ?? [];
    if (said === undefined) {
      const item = open.at(-1)?.list.items.at(-1);
      // An empty line can stand between two items, and a line that is set in goes on with the last one.
      if (item && !line.trim()) continue;
      if (item && /^\s/.test(line)) item.text += `\n${line.trim()}`;
      else {
        open = [];
        words.push(line);
      }
      continue;
    }
    close();
    const indent = space.length;
    while (open.length && open.at(-1)!.indent > indent) open.pop();
    let last = open.at(-1);
    const isOther = last?.indent === indent && (last.list.start === null) !== (number === undefined);
    if (isOther) last = (open.pop(), open.at(-1));
    if (!last || last.indent < indent) {
      const list: List = { start: number === undefined ? null : Number(number), items: [] };
      const parent = last?.list.items.at(-1);
      (parent ? parent.lists : blocks).push(list);
      open.push((last = { indent, list }));
    }
    last.list.items.push({ text: said, lists: [] });
  }
  close();
  return blocks;
}
