/** The keyboard of a phone, which Safari lays over the page. */
import { type RefObject, useEffect } from "react";

/** A keyboard is higher than this, and the bars of a browser are lower. */
const LOWEST_KEYBOARD = 120;
/** A phone on its side has less than this over its keyboard, and one that stands has more. */
const LOW = 260;

/** Keeps the whole of an element in what the keyboard leaves free. */
export function useRoomAboveKeyboard(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    // Ask Chrome on Android to shrink the page. WebKit reports an unknown viewport key as an error.
    if ("virtualKeyboard" in navigator) {
      const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
      if (viewport && !viewport.content.includes("interactive-widget")) viewport.content += ", interactive-widget=resizes-content";
    }
    const seen = window.visualViewport;
    if (!seen) return;
    const fit = () => {
      const { height, offsetTop, scale } = seen;
      // Two fingers on the page also show less of it, and then the person says where to look.
      const isCovered = scale < 1.01 && document.documentElement.clientHeight - height > LOWEST_KEYBOARD;
      Object.assign(ref.current!.style, isCovered ? { height: `${height}px`, top: `${offsetTop}px` } : { height: "", top: "" });
      ref.current!.toggleAttribute("data-low", scale < 1.01 && height < LOW);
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
