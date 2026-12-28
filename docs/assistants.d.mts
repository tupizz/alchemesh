/** A line that a person pastes. */
export interface Paste {
  id?: string;
  paste?: string[];
  ask?: string;
}
export interface Assistant extends Paste {
  id: string;
  name: string;
  where: string;
  works: string;
  /** The line with the address of the server on the web. */
  remote?: Paste & { name: string; works: string };
}
export interface Setups {
  paste: string[];
  repository: string;
  address: string;
  /** What the server on the web cannot do. */
  limit: string;
  ask: string;
  assistants: Assistant[];
  language: string;
}
export function pasteOf(setups: Setups, one: Paste): string;
