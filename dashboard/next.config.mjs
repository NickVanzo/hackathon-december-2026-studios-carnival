/** @type {import('next').NextConfig} */
const nextConfig = {
  // Self-contained server bundle for the Cloud Run container (see infra/dashboard.Dockerfile)
  output: "standalone",
  async headers() {
    return [
      {
        // The carousel clips (~9 MB) never change under the same name. Browsers keep them a day
        // and a CDN such as Cloudflare a month; rename a file to ship a new cut of it.
        source: "/videos/:name.mp4",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=86400, s-maxage=2592000, stale-while-revalidate=604800",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
