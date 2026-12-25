/** The few commands of an Upstash Redis that the trial uses, over the same REST interface. */
export class FakeStore {
  readonly values = new Map<string, string>();
  /** Every command, to count them. */
  readonly commands: string[][] = [];

  /** The body of a request to `/pipeline`, and the answer to it. */
  pipeline(body: string): { result: unknown }[] {
    return (JSON.parse(body) as (string | number)[][]).map((command) => ({ result: this.#run(command.map(String)) }));
  }

  #run(command: string[]): unknown {
    this.commands.push(command);
    const [name, key, ...rest] = command;
    switch (name) {
      case "SET":
        if (rest.includes("NX") && this.values.has(key)) return null;
        this.values.set(key, rest[0]);
        return "OK";
      case "INCR":
      case "INCRBY": {
        const value = Number(this.values.get(key) ?? 0) + (name === "INCR" ? 1 : Number(rest[0]));
        this.values.set(key, String(value));
        return value;
      }
      case "EXPIRE":
        return this.values.has(key) ? 1 : 0;
      case "EVAL": {
        // The one script of the meter: it deletes a key that still has this value.
        const [, name, value] = rest;
        return this.values.get(name) === value && this.values.delete(name) ? 1 : 0;
      }
      case "DEL":
        return this.values.delete(key) ? 1 : 0;
      default:
        throw new Error(`The fake store does not know ${name}.`);
    }
  }
}
