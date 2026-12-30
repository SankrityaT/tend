import { join } from "node:path";
import type { NextConfig } from "next";

/* The front page by itself, as plain files: no server, no database and nobody's
   books. It is the same page every copy of Tend has at /welcome. */
const config: NextConfig = {
  output: "export",
  reactStrictMode: true,
  devIndicators: false,
  turbopack: { root: join(import.meta.dirname, "..") },
};
export default config;
