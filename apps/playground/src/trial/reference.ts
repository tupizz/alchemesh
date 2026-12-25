/** Loads once for everyone who asks. A load that failed is not kept, so the next one who asks tries again. */
export function keepUnlessFailed<T>(load: () => Promise<T>): () => Promise<T> {
  let kept: Promise<T> | null = null;
  return () =>
    (kept ??= load().catch((error) => {
      kept = null;
      throw error;
    }));
}
