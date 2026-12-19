import type { MetadataRoute } from "next";

const siteUrl = "https://parquetconverter.com";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    {
      url: siteUrl,
      priority: 1,
    },
  ];
}
