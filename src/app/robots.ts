import type { MetadataRoute } from "next";
import { getConfig } from "../config";
import { isPublicDeployment, SITEMAP_URL } from "../domain/search-indexing";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/" },
    ...(isPublicDeployment(getConfig().firebaseProjectId) ? { sitemap: SITEMAP_URL } : {}),
  };
}
