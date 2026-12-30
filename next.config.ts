import type { NextConfig } from "next";

const apiPort = Number(process.env.TEND_API_PORT ?? 4317);
const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // It stands exactly where the account button does. Errors still show.
  devIndicators: false,
  distDir: process.env.TEND_NEXT_DIST_DIR ?? ".next",
  // As much and as long as the API takes, so that it is the API that says no.
  // Packing everything somebody has can take minutes.
  experimental: { proxyClientMaxBodySize: "50mb", proxyTimeout: 300_000 },
  async rewrites() {
    return [
      {
        source: "/.well-known/:path*",
        destination: `http://127.0.0.1:${apiPort}/.well-known/:path*`,
      },
      {
        source: "/mcp",
        destination: `http://127.0.0.1:${apiPort}/mcp`,
      },
      {
        source: "/api/:path*",
        destination: `http://127.0.0.1:${apiPort}/api/:path*`,
      },
    ];
  },
  async headers() {
    return [
      {
        // Nobody else's page may put this one in a frame and have it pressed.
        source: "/connect",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
      {
        source: "/wasm/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
    ];
  },
};
export default config;
