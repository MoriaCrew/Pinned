// PIN-303: the entire public sitemap. Keep it independent of request
// hosts, search params, sessions and board data. A board URL grants access.
const ORIGIN = "https://pinneds.com";
export const PUBLIC_PAGES = { home: `${ORIGIN}/`, models: `${ORIGIN}/models` } as const;
export const SITEMAP_URL = `${ORIGIN}/sitemap.xml`;

// Both hosted environments run production builds. The Firebase project
// identifies the deployment even when reached via its hosted.app alias.
export function isPublicDeployment(projectId: string | null): boolean {
  return projectId === "moriacrew-pinned-prod";
}
