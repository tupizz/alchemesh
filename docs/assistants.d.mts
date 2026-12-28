export interface Assistant {
  id: string;
  name: string;
  paste?: string[];
  ask?: string;
  where: string;
  works: string;
}
export interface Setups {
  address: string;
  repository: string;
  ask: string;
  assistants: Assistant[];
  language: string;
}
export function pasteOf(setups: Setups, one: Assistant): string;
