import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import type { ReactNode } from "react";
import { FIRST_LINKS, HOME } from "../src/addresses.ts";
import { FIRST_FILES } from "../src/arrival.ts";
import "./globals.css";

// Inter is also the typeface of Blender's interface.
const sans = Inter({ subsets: ["latin"], variable: "--font-sans" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono" });

export const metadata: Metadata = {
  metadataBase: new URL(HOME),
  title: "Alchemesh",
  description: "Build 3D models with Claude in your browser.",
  openGraph: { siteName: "Alchemesh", type: "website" },
  twitter: { card: "summary_large_image" },
};

// The keyboard of Android makes the page lower instead of covering it. Safari does not know the word: see `src/studio/keyboard.ts`.
export const viewport: Viewport = { themeColor: "#161616", width: "device-width", initialScale: 1, interactiveWidget: "resizes-content" };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <head>
        {/* scripts/lock-scripts.mjs puts them before the files. */}
        <script id="first-links" dangerouslySetInnerHTML={{ __html: FIRST_LINKS }} />
        <script id="first-files" dangerouslySetInnerHTML={{ __html: FIRST_FILES }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
