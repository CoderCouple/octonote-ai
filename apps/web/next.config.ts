import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@octonote/shared", "@octonote/content", "@octonote/api-client", "@octonote/design-tokens", "@octonote/octodraw", "@octonote/compose", "@octonote/interactive", "@octonote/widgets", "@octonote/infographic", "@octonote/motion", "@octonote/manim", "@octonote/slides"],
  // Phone testing: Next blocks cross-origin dev requests unless the LAN host is listed.
  allowedDevOrigins: process.env.LAN_HOST ? [process.env.LAN_HOST] : [],
  // The link-preview cards read Inter from disk; bundle it with those routes.
  // Product analytics (PostHog, US) through our own domain, so the requests aren't blocked as third-party.
  skipTrailingSlashRedirect: true,
  // Old addresses (2026-12-20 rename: splits/projects → stacks, notebooks → projects).
  // Shared and published links point at /p and /nb; query strings carry over.
  async redirects() {
    return [
      { source: "/p/:id", destination: "/stack/:id", permanent: true },
      { source: "/nb/:id", destination: "/project/:id", permanent: true },
      { source: "/workspace/splits", destination: "/workspace/stacks", permanent: true },
      { source: "/workspace/notebooks", destination: "/workspace/projects", permanent: true },
      { source: "/workspace/presentations", destination: "/workspace/decks", permanent: true },
    ];
  },
  async rewrites() {
    return [
      { source: "/f/:id(fig_[0-9a-f-]+).png", destination: "/api/figure-image/:id" },
      { source: "/ingest/static/:path*", destination: "https://us-assets.i.posthog.com/static/:path*" },
      { source: "/ingest/:path*", destination: "https://us.i.posthog.com/:path*" },
    ];
  },
  outputFileTracingIncludes: {
    "/pub/**": ["./assets/fonts/**"],
    "/opengraph-image": ["./assets/fonts/**"],
    "/cli/opengraph-image": ["./assets/fonts/**"],
  },
};

export default nextConfig;
