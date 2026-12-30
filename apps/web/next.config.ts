import path from "node:path";
import type { NextConfig } from "next";

// HUB_STATIC=1 builds the public demo: a static export where the mock hub runs in the browser.
const isStatic = process.env.HUB_STATIC === "1";

const config: NextConfig = {
  ...(isStatic
    ? {
        output: "export",
        basePath: process.env.NEXT_PUBLIC_BASE_PATH || undefined,
        trailingSlash: true,
      }
    : {
        // Standalone output keeps the image small; tracing from the repo root puts the server at apps/web/server.js.
        output: "standalone",
        outputFileTracingRoot: path.join(process.cwd(), "../.."),
      }),
  // Lint runs once at the repo root (pnpm lint), not again inside next build.
  eslint: { ignoreDuringBuilds: true },
  transpilePackages: ["@hub/core", "@hub/tokens", "@hub/adapter-mock", "@hub/adapter-checks", "@hub/adapter-tailscale", "@hub/adapter-prometheus", "@hub/adapter-docker", "@hub/adapter-n8n", "@hub/adapter-seerr", "@hub/adapter-google-calendar"],
};

export default config;
