/** The keyboard of a phone, which Safari lays over the page. Chrome makes the page lower, as `app/layout.tsx` asks. */
import { type RefObject, useEffect } from "react";

/** A keyboard is higher than this, and the bars of a browser are lower. */
const LOWEST_KEYBOARD = 120;

/** Keeps the whole of an element in what the keyboard leaves free. */
export function useRoomAboveKeyboard(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const seen = window.visualViewport;
    if (!seen) return;
    const fit = () => {
      const { height, offsetTop, scale } = seen;
      // Two fingers on the page also show less of it, and then the person says where to look.
      const isCovered = scale < 1.01 && document.documentElement.clientHeight - height > LOWEST_KEYBOARD;
      Object.assign(ref.current!.style, isCovered ? { height: `${height}px`, top: `${offsetTop}px` } : { height: "", top: "" });
    };
    fit();
    seen.addEventListener("resize", fit);
    seen.addEventListener("scroll", fit);
    return () => {
      seen.removeEventListener("resize", fit);
      seen.removeEventListener("scroll", fit);
    };
  }, [ref]);
}
