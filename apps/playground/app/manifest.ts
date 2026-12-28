import type { MetadataRoute } from "next";

/** For a shortcut on the first screen of a phone. It opens in the browser as before. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Alchemesh",
    short_name: "Alchemesh",
    start_url: "/",
    display: "browser",
    background_color: "#161616",
    theme_color: "#161616",
    icons: [
      { src: "/icon.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
