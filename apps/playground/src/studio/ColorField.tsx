import { useEffect, useRef } from "react";
import type { Material, Vec3 } from "../engine/types.ts";
import { toSrgb } from "./color.ts";

interface Props {
  label?: string;
  color: Vec3;
  /** Returns false when the colour stays as it is. */
  onChange: (color: Vec3, moment: "preview" | "keep") => boolean | undefined;
  disabled: boolean;
  /** The element that says why it is off. */
  about?: string;
}

/** The colour picker of the system. It sends `input` while it moves and `change` when it closes. */
export function ColorField({ label = "Color", color, onChange, disabled, about }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const listener = useRef(onChange);
  listener.current = onChange;
  const hex = toHex(color);
  const now = useRef(hex);
  now.current = hex;
  useEffect(() => {
    const field = input.current!;
    const give = (moment: "preview" | "keep") => {
      if (listener.current(fromHex(field.value), moment) === false) field.value = now.current;
    };
    const preview = () => give("preview");
    const keep = () => give("keep");
    field.addEventListener("input", preview);
    field.addEventListener("change", keep);
    return () => {
      field.removeEventListener("input", preview);
      field.removeEventListener("change", keep);
    };
  }, []);
  useEffect(() => {
    input.current!.value = hex;
  }, [hex]);
  return <input ref={input} type="color" aria-label={label} aria-describedby={about} defaultValue={hex} disabled={disabled} onKeyDown={({ key, currentTarget }) => key === "Escape" && currentTarget.blur()} />;
}

const toHex = (color: Vec3) => `#${color.map((value) => toSrgb(value).toString(16).padStart(2, "0")).join("")}`;
/** Three decimals are enough to come back to the same colour. */
const fromHex = (hex: string) => [1, 3, 5].map((at) => Number((Number.parseInt(hex.slice(at, at + 2), 16) / 255).toFixed(3))) as Vec3;

export const css = ({ color, opacity }: Material): string => `rgb(${color.map(toSrgb).join(" ")} / ${opacity})`;
