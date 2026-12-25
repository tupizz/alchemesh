/** What the owner of the site finds in the log. */

/** Something else than 200 from a service that the trial needs. */
export class Refused extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`The service answered ${status}.`);
    this.status = status;
  }
}

/**
 * Names the service, and its status when it answered. The words of the error stay out: they can
 * repeat what a person wrote.
 */
export function report(service: "gateway" | "counter" | "reference", error: unknown): void {
  const { status, name } = error as { status?: number; name?: string };
  const failed = service === "reference" ? "did not load" : "did not answer";
  console.error(`free trial: the ${service} ${status ? `answered ${status}` : `${failed} (${name})`}`);
}
