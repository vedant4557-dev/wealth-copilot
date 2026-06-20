/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "standalone",
  experimental: {
    ppr: true,           // Partial Pre-rendering
    reactCompiler: true,
  },
  images: {
    domains: ["cdn.amfiindia.com"],
  },
};

export default nextConfig;
