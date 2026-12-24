/**
 * Many connections to a site on Vercel stop answering after ten quiet seconds, and Chrome needs ten
 * more to notice. Whoever clicks then waits all that time. A tiny request now and then keeps the
 * connection alive while someone is there. After that, a last one lets the browser find out that the
 * connection is broken and close it, so that the next click opens a new one.
 */
const BEAT_MS = 8_000;
/** More than ten seconds, or the browser does not check the connection. */
const LAST_MS = 12_000;
const THERE_MS = 120_000;
const SIGNS = ["pointerdown", "pointermove", "keydown", "wheel", "visibilitychange"];

const ask = () => fetch("/icon.svg", { method: "HEAD", cache: "no-store", signal: AbortSignal.timeout(BEAT_MS) }).catch(() => {});

export function keepAwake(page: Document = document, beat: () => Promise<unknown> = ask): () => void {
  let seen = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let rests = false;

  const isThere = () => !page.hidden && Date.now() - seen < THERE_MS;
  const next = () => {
    rests = !isThere();
    timer = setTimeout(
      () => {
        void beat();
        if (rests) timer = undefined;
        else next();
      },
      rests ? LAST_MS : BEAT_MS,
    );
  };
  const sign = () => {
    if (page.hidden) return;
    seen = Date.now();
    if (!timer) next();
  };

  for (const name of SIGNS) page.addEventListener(name, sign, { passive: true });
  next();
  return () => {
    clearTimeout(timer);
    for (const name of SIGNS) page.removeEventListener(name, sign);
  };
}
