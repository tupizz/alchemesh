/** What the person pastes for one of the setups in assistants.json, all of it. */
export function pasteOf({ address, repository, ask, language }, one) {
  const lines = one.paste ?? ["npm install -g {address}", `alchemesh setup ${one.id}`];
  const values = { address, repository, language, ask: one.ask ?? ask };
  return lines.join("\n").replace(/\{(\w+)\}/g, (_, name) => values[name]);
}
