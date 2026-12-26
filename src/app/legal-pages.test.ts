import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppConfig } from "../config";
import en from "../i18n/messages/en.json";
import { DEFAULT_POLICY, resolvePolicy, type Policy } from "../policy/policy";

// Privacy + terms (PIN-26): the text follows this deploy's config and
// Policy, never literals, and never claims more than the code does.
const state = vi.hoisted(() => ({
  cfg: {} as Partial<AppConfig>,
  policy: null as Policy | null,
  locale: "en" as string,
}));

vi.mock("../config", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../config")>();
  return { ...actual, getConfig: () => ({ ...actual.getConfig(), ...state.cfg }) };
});
vi.mock("../policy/server", () => ({ getPolicy: () => state.policy ?? DEFAULT_POLICY }));
vi.mock("../i18n/server", () => ({ getLocale: async () => state.locale }));

const { default: PrivacyPage, generateMetadata: privacyMetadata } = await import("./privacy/page");
const { default: TermsPage, generateMetadata: termsMetadata } = await import("./terms/page");
const { ISSUES_URL, META_TERMS_URL, SOURCE_URL } = await import("./_legal/LegalParts");

const privacy = async () => renderToStaticMarkup(await PrivacyPage());
const terms = async () => renderToStaticMarkup(await TermsPage());
/** Text only, so assertions read like the page (apostrophes unescaped). */
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ");

beforeEach(() => {
  state.cfg = { authMode: "optional", plusMode: "stripe", legalContactEmail: null };
  state.policy = null;
  state.locale = "en";
});

describe("privacy page (PIN-26)", () => {
  it("has every section, names the four Meta models and the processors", async () => {
    const page = text(await privacy());
    for (const heading of [
      "Who runs Pinneds",
      "What we keep, and why",
      "AI processing",
      "Where your data lives",
      "Who can see what",
      "Cookies and browser storage",
      "Your controls",
      "People in photos",
      "Contact",
    ]) {
      expect(page).toContain(heading);
    }
    for (const model of ["Muse Spark", "SAM 3.1", "Muse Image", "Muse Voice"]) expect(page).toContain(model);
    expect(page).toContain("The photo you uploaded is never stored");
    expect(page).toContain("EXIF");
    expect(page).toContain("Standard mode, where Meta does not use this data to train its models");
    expect(page).toContain("We never store your email address");
    expect(page).toContain("Stripe");
    expect(page).toContain("no advertising or analytics cookies");
    expect(await privacy()).toContain(`href="${SOURCE_URL}"`);
  });

  it("says reported content may be kept and shared with authorities (PIN-239)", async () => {
    const page = text(await privacy());
    expect(page).toContain(
      "When content is reported to us, we may keep it while we handle the report, even after it is deleted from the board, and share it with the competent authorities where the law requires.",
    );
    expect(page).not.toMatch(/zero (data )?retention/i);
  });

  it("takes every duration from Policy, none from a literal", async () => {
    state.policy = resolvePolicy({
      workingCopyTtlHours: 7,
      aiCallLogRetentionDays: 33,
      participantCookieDays: 11,
      userSessionDays: 12,
      localeCookieDays: 99,
      dictationMaxSeconds: 17,
      plus: { hostCookieDays: 222 },
    });
    const page = text(await privacy());
    for (const value of ["7 hours", "33 days", "11 days", "12 days", "99 days", "17 seconds", "222 days"]) {
      expect(page).toContain(value);
    }
    // The defaults (24 h, 90 / 30 / 365 days, 30 s) are not written anywhere.
    for (const value of ["24 hours", "90 days", "30 days", "365 days", "30 seconds"]) {
      expect(page).not.toContain(value);
    }
    state.policy = resolvePolicy({ workingCopyTtlHours: 1, aiCallLogRetentionDays: 1 });
    expect(text(await privacy())).toMatch(/after 1 hour and/);
    expect(text(await privacy())).toContain("deleted 1 day after the request");
  });

  it("never claims zero retention, and never says we ask Meta not to store a scene (PIN-296)", async () => {
    for (const html of [await privacy(), await terms()]) {
      expect(html).not.toMatch(/zero[- ]?(data[- ])?retention/i);
      expect(html).not.toMatch(/Meta (never|does not|doesn't) (store|keep)/i);
    }
    // Muse Image 2 has no such option, whatever Policy says about the cut-outs.
    const scenes = "Scenes are made with Muse Image 2, which gives us no way to ask Meta not to store a request.";
    const cutouts = "When cutting things out, we also ask Meta not to store the request.";
    const html = await privacy();
    expect(html).toContain(`<a href="${META_TERMS_URL}">`);
    expect(text(html)).toContain(scenes);
    expect(text(html)).toContain("scenes moved from Muse Image 1 to Muse Image 2");
    // Default: the SAM call sends no flag (PIN-213), so nothing is claimed for it.
    expect(text(html)).not.toContain("we also ask Meta not to store");
    state.policy = resolvePolicy({ samStore: false });
    expect(text(await privacy())).toContain(cutouts);
    expect(text(await privacy())).toContain(scenes);
  });

  it("shows sign-in and payment lines only where this deploy has them", async () => {
    state.cfg = { ...state.cfg, authMode: "link-only", plusMode: "off" };
    const page = text(await privacy());
    expect(page).not.toContain("pinned_user");
    expect(page).not.toContain("Google sign-in");
    expect(page).not.toContain("card number");
    expect(page).toContain("pinned_player_");
    // The cookies paragraph and the processors line follow the same flags.
    expect(page).not.toContain("Stripe");
    expect(page).not.toContain("sign-in window");
    expect(page).not.toContain("checkout in progress");
    expect(page).toContain("Meta's model API handles requests");
  });

  it("names only the outside cookie pages this deploy opens", async () => {
    state.cfg = { ...state.cfg, authMode: "optional", plusMode: "off" };
    let page = text(await privacy());
    expect(page).toContain("Google's sign-in window is run by Google under its own cookie and privacy policies.");
    expect(page).not.toContain("Stripe");

    state.cfg = { ...state.cfg, authMode: "link-only", plusMode: "stripe" };
    page = text(await privacy());
    expect(page).toContain("Stripe's checkout page is run by Stripe under its own cookie and privacy policies.");
    expect(page).not.toContain("sign-in window");
    expect(page).toContain("Meta's model API and Stripe handle requests");

    state.cfg = { ...state.cfg, authMode: "link-only", plusMode: "mock" };
    page = text(await privacy());
    expect(page).toContain("or a checkout in progress");
    expect(page).not.toContain("Stripe");
  });

  it("keeps a space between sentences around every optional line", async () => {
    const glued = /[a-z)]\.(?:<!-- -->)?[A-Z]/;
    const variants: Array<[Partial<AppConfig>, Policy | null]> = [
      [{ authMode: "optional", plusMode: "stripe" }, resolvePolicy({ credits: { enabled: true }, samStore: false })],
      [{ authMode: "link-only", plusMode: "off" }, resolvePolicy({ faces: "allow" })],
    ];
    for (const [cfg, policy] of variants) {
      state.cfg = { ...state.cfg, ...cfg };
      state.policy = policy;
      expect(await privacy()).not.toMatch(glued);
      expect(await terms()).not.toMatch(glued);
    }
  });

  it("never calls a hash anonymous, and names the maker counter only when credits are on", async () => {
    expect(text(await privacy())).not.toMatch(/one-way|anonymi[sz]/i);
    expect(text(await privacy())).not.toContain("new boards each person starts");
    state.policy = resolvePolicy({ credits: { enabled: true } });
    expect(text(await privacy())).toContain("we also count the new boards each person starts");
  });

  it("names the face reminder only when Policy shows it", async () => {
    expect(text(await privacy())).toContain("the app reminds you to pin it only if the people in it are happy");
    state.policy = resolvePolicy({ faces: "allow" });
    expect(text(await privacy())).not.toContain("reminds you");
  });
});

describe("contact (PIN-26)", () => {
  it("falls back to a public GitHub issue when LEGAL_CONTACT_EMAIL is unset", async () => {
    for (const html of [await privacy(), await terms()]) {
      expect(html).toContain(`href="${ISSUES_URL}"`);
      expect(html).not.toContain("mailto:");
      expect(text(html)).toContain("Issues are public");
    }
  });

  it("shows the configured address, and only that", async () => {
    state.cfg = { ...state.cfg, legalContactEmail: "hello@example.org" };
    for (const html of [await privacy(), await terms()]) {
      expect(html).toContain('href="mailto:hello@example.org"');
      expect(html).not.toContain(`href="${ISSUES_URL}"`);
      expect(html.match(/mailto:/g)).toHaveLength(1);
    }
  });
});

describe("terms page (PIN-26)", () => {
  it("has every section", async () => {
    const page = text(await terms());
    for (const heading of [
      "About these terms",
      "Using Pinneds",
      "Your content",
      "Board Plus",
      "No warranty",
      "Open source",
      "Changes",
      "Governing law",
      "Reporting abuse and takedowns",
      "Contact",
    ]) {
      expect(page).toContain(heading);
    }
    expect(page).toContain("You keep the rights to what you upload");
    expect(page).toContain("hides the scenes that used it");
    expect(page).toContain("GNU AGPL-3.0");
  });

  it("prices Board Plus from the Policy pack with the app's money format", async () => {
    expect(text(await terms())).toContain("€2.99 for Board Plus and 20 creations");
    state.policy = resolvePolicy({
      credits: { packs: [{ lookupKey: "pinneds_plus_20", credits: 7, eurCents: 450, label: "unused" }] },
    });
    const page = text(await terms());
    expect(page).toContain("€4.50 for Board Plus and 7 creations");
    expect(page).not.toContain("€2.99");
    expect(page).not.toContain("unused");
  });

  it("says how refunds and disputes work, as shipped (creations taken back)", async () => {
    const page = text(await terms());
    expect(page).toContain("to ask for one, contact us with the date and amount of the payment");
    expect(await terms()).toContain('<a href="#contact">contact us</a>');
    expect(page).toContain("the creations it added are taken off the board in proportion to the refund");
    expect(page).toContain("those creations are on hold until the dispute ends");
  });

  it("promises the Policy takedown time and names the abuse contact (PIN-239)", async () => {
    state.cfg = { ...state.cfg, legalContactEmail: "contact@example.com" };
    const page = text(await terms());
    expect(page).toContain("we remove it within 24 hours of confirming it");
    expect(page).toContain("The same address is our abuse contact");
    expect(page).toContain("never attach or forward illegal images");
    expect(await terms()).toContain('href="mailto:contact@example.com"');
    // The number is Policy's, never a literal.
    state.policy = resolvePolicy({ takedownHours: 5 });
    expect(text(await terms())).toContain("within 5 hours");
    expect(text(await terms())).not.toContain("within 24 hours");
  });

  it("follows PLUS_MODE: not on sale when off, a demo note when mock", async () => {
    expect(text(await terms())).not.toContain("not on sale");
    state.cfg = { ...state.cfg, plusMode: "off" };
    expect(text(await terms())).toContain("Board Plus is not on sale on this site right now");
    state.cfg = { ...state.cfg, plusMode: "mock" };
    expect(text(await terms())).toContain("demo checkout: nothing is charged");
  });
});

describe("legal page chrome (PIN-26)", () => {
  it("titles come from the catalog", async () => {
    expect((await privacyMetadata()).title).toBe(`${en["legal.privacyTitle"]} — Pinneds`);
    expect((await termsMetadata()).title).toBe(`${en["legal.termsTitle"]} — Pinneds`);
  });

  it("marks the body English and adds the English-only note in other languages", async () => {
    expect(await privacy()).not.toContain(en["legal.englishOnly"]);
    state.locale = "fr";
    for (const html of [await privacy(), await terms()]) {
      expect(html).toContain('class="pn-legal-body" lang="en"');
      expect(html).toContain('class="pn-legal-note"');
    }
  });

  it("links both pages and the source from the footer, current page marked", async () => {
    const html = await privacy();
    expect(html).toContain('href="/privacy" aria-current="page"');
    expect(html).toContain('href="/terms"');
    expect(html).toContain(`>${en["footer.source"]}</a>`);
    expect(await terms()).toContain('href="/terms" aria-current="page"');
  });
});
