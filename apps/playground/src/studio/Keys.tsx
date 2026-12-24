import { showKeys } from "./commands.ts";

export const Keys = ({ keys }: { keys: string }) => (
  <span className="keys">
    {showKeys(keys).map((key) => (
      <kbd key={key}>{key}</kbd>
    ))}
  </span>
);
