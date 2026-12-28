import type { Metadata } from "next";
import { Handover } from "../../src/handover/Handover.tsx";

export const metadata: Metadata = { title: "Your projects - Alchemesh", robots: { index: false } };

export default function Page() {
  return <Handover />;
}
