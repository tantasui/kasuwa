/** @type {import('next').NextConfig} */
const nextConfig = {
  // These packages use Node APIs (crypto, ethers, fs) and should not be bundled for the server.
  serverExternalPackages: ["@selfxyz/agent-sdk", "@upstash/redis", "ioredis"],
};

export default nextConfig;
