/** What the owner of the site finds in the log. */

/** A service answered, and not with what the trial needs. */
export class Refused extends Error {
  /** Its number, or what was wrong with an answer that says 200. */
  readonly status: number | string;
  constructor(status: number | string) {
    super(`The service answered ${status}.`);
    this.status = status;
  }
}

/**
 * Names the service, and its status when it answered. The words of the error stay out: they can
 * repeat what a person wrote.
 */
export function report(service: "gateway" | "counter" | "reference", error: unknown): void {
  const { status, name } = error as { status?: number | string; name?: string };
  const failed = service === "reference" ? "did not load" : "did not answer";
  console.error(`free trial: the ${service} ${status ? `answered ${status}` : `${failed} (${name})`}`);
}
