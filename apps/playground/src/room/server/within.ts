/** The result, or an error when the store takes longer than that. The work itself goes on. */
export function within<T>(work: Promise<T>, ms: number): Promise<T> {
  const late = Promise.withResolvers<never>();
  const timer = setTimeout(() => late.reject(new Error("The store does not answer.")), ms);
  return Promise.race([work, late.promise]).finally(() => clearTimeout(timer));
}
