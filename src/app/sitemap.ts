import type { MetadataRoute } from "next";
import { notFound } from "next/navigation";
import { getConfig } from "../config";
import { isPublicDeployment, PUBLIC_PAGES } from "../domain/search-indexing";

export default function sitemap(): MetadataRoute.Sitemap {
  if (!isPublicDeployment(getConfig().firebaseProjectId)) notFound();
  return Object.values(PUBLIC_PAGES).map((url) => ({ url }));
}
