import type { Metadata, Viewport } from "next";
import { Geist_Mono, Hanken_Grotesk } from "next/font/google";
import "../../src/app/globals.css";
import "../../src/style.css";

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

/* Vercel says which address is the real one. Links in a preview, and the
   picture somebody sees when they share the page, have to be whole ones. */
const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
export const metadata: Metadata = {
  metadataBase: new URL(host ? `https://${host}` : "http://127.0.0.1:5180"),
  title: { default: "Tend", template: "%s · Tend" },
};
export const viewport: Viewport = { themeColor: "#f7f6f4" };

export default function SiteLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`${sans.variable} ${mono.variable}`}
      data-theme="light"
    >
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
