import { useEffect, useRef, useState } from "react";

const RUN_MS = 240;

/**
 * A number on its way to a new value, with as many decimals as that value has. It starts from where
 * it is, so a change in the middle does not jump. `isStill` shows the value itself.
 */
export function useRunning(value: number, isStill = false): number {
  const [shown, setShown] = useState(value);
  const last = useRef(value);
  useEffect(() => {
    const from = last.current;
    if (isStill || from === value || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      last.current = value;
      return setShown(value);
    }
    const decimals = Math.min(6, (/\.(\d+)$/.exec(String(value))?.[1] ?? "").length);
    const start = performance.now();
    let frame = requestAnimationFrame(function run(now) {
      const left = 1 - Math.min(1, Math.max(0, now - start) / RUN_MS);
      last.current = left ? from + (value - from) * (1 - left ** 4) : value;
      setShown(left ? Number(last.current.toFixed(decimals)) : value);
      if (left) frame = requestAnimationFrame(run);
    });
    return () => cancelAnimationFrame(frame);
  }, [value, isStill]);
  return isStill ? value : shown;
}
