import { execSync } from "node:child_process";
import type { NextConfig } from "next";

/** The commit being built, shown by /api/health. GIT_COMMIT names it where there is no git folder (Docker). */
function commit(): string {
  if (process.env.GIT_COMMIT) return process.env.GIT_COMMIT;
  const git = (args: string) => execSync(`git ${args}`, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  try {
    return git("rev-parse HEAD") + (git("status --porcelain --untracked-files=no") ? "-changed" : "");
  } catch {
    return "unknown";
  }
}

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  env: { VINNORA_COMMIT: commit() },
  // Embedded Postgres ships WASM/data files; load it from node_modules instead of bundling.
  serverExternalPackages: ["@electric-sql/pglite"],
  partialPrefetching: true,
  experimental: {
    // Spreadsheet imports go through Server Actions; attachments (up to 10 MB) through /api/files.
    serverActions: { bodySizeLimit: "12mb" },
    proxyClientMaxBodySize: "12mb",
  },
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
