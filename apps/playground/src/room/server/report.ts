/** Says in the log that the store of the rooms failed, and of what kind. Its words can repeat what people wrote. */
export function report(error: unknown): void {
  const { name, code, message } = error as Error & { code?: string };
  // Redis begins with a word for the kind, such as OOM or NOAUTH.
  const kind = code ?? (name === "ReplyError" ? /^[A-Z]+/.exec(message)?.[0] : undefined);
  console.error(`rooms: the store failed (${[name, kind].filter(Boolean).join(" ")})`);
}
