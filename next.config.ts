import type { NextConfig } from "next";
import { resolveAppNetwork } from "./lib/config/network";

// Resolve the active Arc network ONCE at build/config time and inline it
// into both the server and client bundles. This is what lets the no-secret
// value `process.env.NEXT_PUBLIC_APP_NETWORK` be read from client
// components (chain pickers, deposit modal, …) without asking you to
// duplicate the decision in Vercel's env settings: production builds get
// "mainnet", local/preview builds get "testnet".
const appNetwork = resolveAppNetwork(process.env);

const nextConfig: NextConfig = {
  // Pin the Turbopack workspace root to this project. Without it, Next walks up
  // and finds C:\Users\HP\pnpm-lock.yaml, treating the home directory as root.
  turbopack: {
    root: import.meta.dirname,
  },
  env: {
    NEXT_PUBLIC_APP_NETWORK: appNetwork,
  },
  allowedDevOrigins: ["127.0.0.1"],
  async redirects() {
    // The wallet route is singular; users (and old bookmarks) commonly hit
    // the plural form and get a 404 + broken client bootstrap.
    return [
      { source: "/wallets", destination: "/wallet", permanent: false },
      { source: "/wallets/:path*", destination: "/wallet/:path*", permanent: false },
    ];
  },
  images: {
    remotePatterns: [{ protocol: "https", hostname: "flagcdn.com" }],
  },
};

export default nextConfig;
