/** @type {import('next').NextConfig} */
const nextConfig = {
  // Self-contained server bundle for the Cloud Run container (see infra/dashboard.Dockerfile)
  output: "standalone",
};

export default nextConfig;
