import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // /api/card reads its fonts from disk by a computed path (lib/cards/fonts.ts),
  // which file tracing can't follow — without this the function deploys
  // without them and every card is a 500.
  outputFileTracingIncludes: {
    "/api/card": [
      "./node_modules/@fontsource/inter/files/inter-*-400-normal.woff",
      "./lib/cards/fonts/*.ttf",
      "./public/cards/*.jpg",
      "./public/cards/tape-*.png",
    ],
  },
  images: {
    formats: ["image/avif", "image/webp"],
    minimumCacheTTL: 86400,
    // Only places that hold covers. Not a host where anyone can put a file
    // (it was open to all of CloudFront and Supabase storage): every picture
    // allowed here is one a stranger can have resized on this site's account.
    // A cover from anywhere else is looked up by name instead (Artwork).
    remotePatterns: [
      { protocol: "https", hostname: "i.scdn.co" },
      { protocol: "https", hostname: "**.mzstatic.com" },
      { protocol: "https", hostname: "**.bcbits.com" },
      { protocol: "https", hostname: "**.ytimg.com" },
      { protocol: "https", hostname: "upload.wikimedia.org" },
      { protocol: "https", hostname: "**.dzcdn.net" },
      { protocol: "https", hostname: "coverartarchive.org" },
      { protocol: "https", hostname: "**.archive.org" },
    ],
  },
};

export default nextConfig;
