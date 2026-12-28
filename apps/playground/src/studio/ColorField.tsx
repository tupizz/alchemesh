import { useEffect, useRef } from "react";
import type { Material, Vec3 } from "../engine/types.ts";

interface Props {
  label?: string;
  color: Vec3;
  onChange: (color: Vec3, moment: "preview" | "keep") => void;
  disabled: boolean;
  /** The element that says why it is off. */
  about?: string;
}

/** The colour picker of the system. It sends `input` while it moves and `change` when it closes. */
export function ColorField({ label = "Color", color, onChange, disabled, about }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const listener = useRef(onChange);
  listener.current = onChange;
  useEffect(() => {
    const field = input.current!;
    const preview = () => listener.current(fromHex(field.value), "preview");
    const keep = () => listener.current(fromHex(field.value), "keep");
    field.addEventListener("input", preview);
    field.addEventListener("change", keep);
    return () => {
      field.removeEventListener("input", preview);
      field.removeEventListener("change", keep);
    };
  }, []);
  const hex = toHex(color);
  useEffect(() => {
    input.current!.value = hex;
  }, [hex]);
  return <input ref={input} type="color" aria-label={label} aria-describedby={about} defaultValue={hex} disabled={disabled} onKeyDown={({ key, currentTarget }) => key === "Escape" && currentTarget.blur()} />;
}

const toHex = (color: Vec3) => `#${color.map((value) => toSrgb(value).toString(16).padStart(2, "0")).join("")}`;
/** Three decimals are enough to come back to the same colour. */
const fromHex = (hex: string) => [1, 3, 5].map((at) => Number((Number.parseInt(hex.slice(at, at + 2), 16) / 255).toFixed(3))) as Vec3;

function toSrgb(value: number): number {
  const encoded = value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
  return Math.round(255 * Math.min(1, Math.max(0, encoded)));
}

export const css = ({ color, opacity }: Material): string => `rgb(${color.map(toSrgb).join(" ")} / ${opacity})`;
