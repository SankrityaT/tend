import type { Metadata } from "next";
import Welcome, { metadata as said } from "../../src/app/welcome/page";

export const metadata: Metadata = {
  ...said,
  title: { absolute: `Tend: ${String(said.title).toLowerCase()}` },
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    siteName: "Tend",
    title: String(said.title),
    description: String(said.description),
    url: "/",
  },
  twitter: { card: "summary_large_image" },
};

export default Welcome;
