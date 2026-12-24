import type { Tool, ViewName } from "../viewer/viewer.ts";
import type { Studio } from "./studio.ts";

/** Blender's number pad, and the same keys on the main row. */
const VIEWS: Record<string, [ViewName, ViewName]> = { "1": ["front", "back"], "3": ["right", "left"], "7": ["top", "bottom"], "0": ["iso", "iso"] };
const TOOLS: Record<string, Tool> = { g: "move", r: "rotate", s: "scale" };

/** Returns true when the key did something. */
export function press(studio: Studio, event: KeyboardEvent): boolean {
  const { viewer } = studio;
  if (!viewer) return false;
  const key = event.key.toLowerCase();
  const command = event.metaKey || event.ctrlKey;
  if (viewer.key(event.key, command)) return true;
  if (command && key === "z") {
    if (studio.state.busy) return true;
    if (event.shiftKey) studio.document.redo();
    else studio.document.undo();
    return true;
  }
  const digit = event.code.replace(/^(?:Numpad|Digit)/, "");
  if (VIEWS[digit] && !event.metaKey) {
    viewer.look(VIEWS[digit][event.ctrlKey ? 1 : 0]);
    return true;
  }
  if (command || event.altKey) return false;
  if (TOOLS[key]) return viewer.grab(TOOLS[key]);
  if (digit === "5") viewer.toggleProjection();
  else if (key === "." || event.code === "NumpadDecimal") viewer.frame(true);
  else if (key === "home") viewer.frame();
  else if (key === "escape") studio.select(null, false);
  else if (key === "h" && studio.state.selected) studio.toggleHidden(studio.state.selected);
  else return false;
  return true;
}
