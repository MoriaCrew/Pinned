import { afterEach, describe, expect, it, vi } from "vitest";
import * as config from "../config";
import { generateMetadata as walkthrough } from "./models/page";
import { generateMetadata as start } from "./new/page";
import { generateMetadata as home } from "./page";
import robots from "./robots";
import sitemap from "./sitemap";

vi.mock("../i18n/server", () => ({ getLocale: async () => "en" }));

function deployment(firebaseProjectId: string | null) {
  const cfg = config.parseConfig({ APP_BASE_URL: "https://untrusted.example" });
  vi.spyOn(config, "getConfig").mockReturnValue({ ...cfg, firebaseProjectId });
}

afterEach(() => vi.restoreAllMocks());

describe("public search metadata (PIN-303)", () => {
  it("lists exactly the two production canonicals, independent of the configured app host", async () => {
    deployment("moriacrew-pinned-prod");
    expect(robots()).toEqual({
      rules: { userAgent: "*", allow: "/" },
      sitemap: "https://pinneds.com/sitemap.xml",
    });
    expect(sitemap()).toEqual([{ url: "https://pinneds.com/" }, { url: "https://pinneds.com/models" }]);
    expect(home().alternates?.canonical).toBe("https://pinneds.com/");
    expect((await walkthrough()).alternates?.canonical).toBe("https://pinneds.com/models");
    const create = await start();
    expect(create.robots).toEqual({ index: false, follow: false });
    expect(create.alternates).toBeUndefined();
  });

  it.each(["moriacrew-pinned-dev", "preview", null])(
    "lets crawlers read noindex without publishing a sitemap or canonical on %s",
    async (project) => {
      deployment(project);
      expect(robots()).toEqual({ rules: { userAgent: "*", allow: "/" } });
      expect(sitemap).toThrow(/404/);
      expect(home().alternates).toBeUndefined();
      expect((await walkthrough()).alternates).toBeUndefined();
    },
  );
});
