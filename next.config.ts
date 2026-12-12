import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Classic dynamic rendering: every page reads the signed-in session, so
  // Cache Components / Partial Prefetching are left off on purpose.
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  experimental: { authInterrupts: true },
  serverExternalPackages: ["@prisma/client", "bcryptjs"],
};

export default nextConfig;
