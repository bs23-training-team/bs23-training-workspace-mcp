import type { NextConfig } from "next";

const isProduction = process.env.NODE_ENV === "production";

// Where the API runs, for the server-side rewrite below. Not a NEXT_PUBLIC_ variable: the browser never sees it and never
// calls the API directly, it calls this site's /api path.
// The slashes at the end are cut with a loop: /\/+$/ is quadratic on a long run of slashes.
const withoutTrailingSlashes = (value: string) => {
  let end = value.length;
  while (end > 0 && value[end - 1] === "/") end -= 1;
  return value.slice(0, end);
};
const API_ORIGIN = withoutTrailingSlashes(process.env.API_ORIGIN ?? "http://localhost:4000");

// Content-Security-Policy. Next.js puts small inline scripts in every page (the bootstrap and the data it hydrates with), and a
// nonce for them would need every page to render per request, so script-src allows 'unsafe-inline' and nothing else but this
// site. 'unsafe-eval' is added only in development (React's debugging tools need it), never in production.
// connect-src 'self': the browser talks to this site only (the API is behind /api). Lesson images come from the AI's markdown, so
// img-src allows any https image; nothing else is loaded from another host.
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isProduction ? "" : " 'unsafe-eval'"}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  `connect-src 'self'${isProduction ? "" : " ws: wss:"}`,
  "media-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  ...(isProduction ? ["upgrade-insecure-requests"] : []),
].join("; ");

// Response headers for every route. HSTS is sent only in production: on http://localhost it would be ignored, and a browser
// that saw it on a local https proxy would keep forcing https for localhost.
const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()" },
  ...(isProduction ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }] : []),
];

const nextConfig: NextConfig = {
  /* config options here */
  // The browser calls /api/... on this site; the server forwards it to the API. One site, so the API's cookies are first-party.
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${API_ORIGIN}/:path*` }];
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // The emailed reset link holds a single-use token in its address: this page sends no Referer at all. It comes after the
      // site-wide rule on purpose, so its Referrer-Policy replaces the one above.
      { source: "/reset-password", headers: [{ key: "Referrer-Policy", value: "no-referrer" }] },
    ];
  },
  // No image optimization: the app uses plain <img> tags only (lesson images come from the AI's markdown and cannot go through
  // next/image anyway), and the optimizer needs the sharp package, which is not installed (see pnpm-workspace.yaml).
  images: { unoptimized: true },
  cacheComponents: true,
  partialPrefetching: true,
  // Next.js checks every page for "instant navigation" and shows an error panel for each one it cannot render.
  // Our screens wait for the browser's saved sign-in, so the panel covered every page, the sign-in form included.
  // 'manual-warning' keeps the check only for a segment that asks for it with `export const instant`.
  experimental: {
    instantInsights: {
      validationLevel: "manual-warning",
    },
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
