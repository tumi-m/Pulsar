import type { MetadataRoute } from "next";
import { MIXTAPES } from "@/lib/mixtapes";

const base =
  process.env.NEXT_PUBLIC_APP_URL ?? "https://pulsar-ten-sigma.vercel.app";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${base}/`, changeFrequency: "daily", priority: 1 },
    { url: `${base}/clips`, changeFrequency: "daily", priority: 0.8 },
    { url: `${base}/listen`, changeFrequency: "monthly", priority: 0.7 },
    { url: `${base}/mixtapes`, changeFrequency: "monthly", priority: 0.7 },
    ...MIXTAPES.map((t) => ({ url: `${base}/mixtapes/${t.slug}`, changeFrequency: "monthly" as const, priority: 0.6 })),
    { url: `${base}/samples`, changeFrequency: "weekly", priority: 0.7 },
    { url: `${base}/experience`, changeFrequency: "monthly", priority: 0.4 },
  ];
}
