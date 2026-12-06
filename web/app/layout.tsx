import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { LiveProvider } from "./live";
// Self-hosted through next/font: preloaded, with size-matched fallbacks so
// text doesn't shift when the web fonts arrive.
const dmSans = localFont({
  src: [
    { path: "../../node_modules/@fontsource/dm-sans/files/dm-sans-latin-400-normal.woff2", weight: "400" },
    { path: "../../node_modules/@fontsource/dm-sans/files/dm-sans-latin-600-normal.woff2", weight: "600" },
  ],
  variable: "--font-dm-sans",
  display: "swap",
});
const plexMono = localFont({
  src: "../../node_modules/@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2",
  weight: "400",
  variable: "--font-plex-mono",
  display: "swap",
});
const instrument = localFont({
  src: "../../node_modules/@fontsource/instrument-serif/files/instrument-serif-latin-400-italic.woff2",
  weight: "400",
  style: "italic",
  variable: "--font-instrument",
  display: "swap",
  // Only used in the hero; no need to block on it.
  preload: false,
});

export const metadata: Metadata = {
  title: "Aegis · Agent market console",
  description:
    "Inspect agent spending policies, verified jobs and portable reputations.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={[dmSans.variable, plexMono.variable, instrument.variable].join(" ")}
    >
      <body>
        <LiveProvider>{children}</LiveProvider>
      </body>
    </html>
  );
}
