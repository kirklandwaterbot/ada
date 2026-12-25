import type { NextConfig } from "next";

const exporting = process.env.ADA_EXPORT === "1";

const nextConfig: NextConfig = {
  ...(exporting ? { output: "export", experimental: { cpus: 2 } } : {}),
  env: { NEXT_PUBLIC_ADA_EXPORT: exporting ? "1" : "0" },
  images: {
    unoptimized: exporting,
    remotePatterns: [
      {
        hostname: "files.mta.info",
        pathname: "/s3fs-public/**",
        protocol: "https",
      },
      {
        hostname: "www.mta.info",
        pathname: "/modules/custom/mta_article/images/**",
        protocol: "https",
      },
    ],
  },
};

export default nextConfig;
