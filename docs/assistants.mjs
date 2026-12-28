/** What the person pastes for one of the setups in assistants.json, all of it. */
export function pasteOf({ paste, repository, address, ask, language }, one) {
  const lines = one.paste ?? paste;
  const values = { id: one.id, repository, address, language, ask: one.ask ?? ask };
  return lines.join("\n").replace(/\{(\w+)\}/g, (_, name) => values[name]);
}
