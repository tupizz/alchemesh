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
 * Names the service, and its status when it answered, or else how it failed. The words of the error
 * stay out: they can repeat what a person wrote.
 */
export function report(service: "gateway" | "counter" | "reference", error: unknown, failed = "did not answer"): void {
  const { status, name } = error as { status?: number | string; name?: string };
  console.error(`free trial: the ${service} ${status ? `answered ${status}` : `${failed} (${name})`}`);
}
