import type { Metadata, Viewport } from "next";
import { Geist_Mono, Hanken_Grotesk } from "next/font/google";
import { headers } from "next/headers";
import { THEME_SCRIPT } from "../theme";
import "./globals.css";
import "../style.css";

/* bussin ui is drawn with these two. Hanken Grotesk carries the interface and
   the grid; Geist Mono sets cell references and formulas. Both are served by
   the app itself, never fetched from somebody else's server by the page. */
const sans = Hanken_Grotesk({
  subsets: ["latin", "latin-ext"],
  display: "swap",
  variable: "--font-hanken",
});
const mono = Geist_Mono({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-geist-mono",
});
export const metadata: Metadata = {
  title: { default: "Tend", template: "%s · Tend" },
  description:
    "The workbook you already keep, with agents that check it, keep it up to date and close the month with you.",
  robots: { index: false, follow: false },
};
export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f6f4" },
    { media: "(prefers-color-scheme: dark)", color: "#1b1b1a" },
  ],
};
export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return (
    <html
      lang="en"
      className={`${sans.variable} ${mono.variable}`}
      data-theme="light"
      suppressHydrationWarning
    >
      <head>
        {/* Before anything is drawn, or a dark page flashes white first. */}
        <script
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }}
        />
      </head>
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
