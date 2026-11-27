import type { NextConfig } from "next";

// STATIC_EXPORT=1 builds a plain static site (out/) for hosts like GitHub
// Pages. The app is fully client-side, so nothing is lost; the export just
// can't use Partial Prerendering, so those flags are off for it.
// NEXT_PUBLIC_BASE_PATH (e.g. "/temu-hitster") serves the app under a
// sub-path in any mode; lib/config.ts withBase() reads the same variable.
const staticExport = process.env.STATIC_EXPORT === "1";
const basePath = (process.env.NEXT_PUBLIC_BASE_PATH ?? "").replace(/\/+$/, "") || undefined;

const nextConfig: NextConfig = {
  /* config options here */
  // We serve on the 127.0.0.1 loopback (to match Spotify's required redirect
  // URI). Allow that origin so Next's dev resources / RSC resume aren't blocked
  // as cross-origin, which otherwise leaves client pages stuck on their shell.
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  cacheComponents: !staticExport,
  partialPrefetching: !staticExport,
  ...(basePath ? { basePath } : {}),
  ...(staticExport ? { output: "export" as const, images: { unoptimized: true } } : {}),
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
