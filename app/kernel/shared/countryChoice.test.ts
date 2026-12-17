import { describe, expect, it } from "vitest";
import { countriesFromAcceptLanguage, countryCookieValue, countryFromCookie, isCrawler, resolveEntryCountry, type EntryCountryInput } from "./countryChoice";

/** The default country of the entry points (SPEC §2.1 "Default country"): first match wins. */

const BROWSER = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const base: EntryCountryInput = { enabled: true, active: ["jo", "kw", "eg"], userAgent: BROWSER, allowOverride: false };
const resolve = (over: Partial<EntryCountryInput>) => resolveEntryCountry({ ...base, ...over });

describe("resolveEntryCountry", () => {
  it("flag off: always Jordan, whatever the request says", () => {
    expect(resolve({ enabled: false, cookie: "country=kw", cfIpCountry: "KW", acceptLanguage: "ar-KW" })).toEqual({ country: "jo", source: "disabled" });
  });

  it("crawlers (and requests without a user agent) get Jordan, never a geo redirect", () => {
    for (const ua of ["Googlebot/2.1 (+http://www.google.com/bot.html)", "Mozilla/5.0 (compatible; bingbot/2.0)", "facebookexternalhit/1.1", "WhatsApp/2.23", null, ""]) {
      expect(resolve({ userAgent: ua, cfIpCountry: "KW" }), String(ua)).toEqual({ country: "jo", source: "crawler" });
    }
  });

  it("the remembered choice wins over the request's country", () => {
    expect(resolve({ cookie: "theme=dark; country=eg", cfIpCountry: "KW", acceptLanguage: "ar-KW" })).toEqual({ country: "eg", source: "cookie" });
  });

  it("a remembered country that is no longer active is skipped", () => {
    expect(resolve({ cookie: "country=de", cfIpCountry: "KW" })).toEqual({ country: "kw", source: "cf_ip_country" });
    expect(resolve({ cookie: "country=zz" })).toEqual({ country: "jo", source: "default" });
  });

  it("then CF-IPCountry, only for an active country", () => {
    expect(resolve({ cfIpCountry: "KW" })).toEqual({ country: "kw", source: "cf_ip_country" });
    expect(resolve({ cfIpCountry: "kw" }).country).toBe("kw");
    expect(resolve({ cfIpCountry: "SA", acceptLanguage: "ar-EG" })).toEqual({ country: "eg", source: "accept_language" });
    expect(resolve({ cfIpCountry: "XX" })).toEqual({ country: "jo", source: "default" });
    expect(resolve({ cfIpCountry: "T1" }).country).toBe("jo");
  });

  it("then the region of Accept-Language, by preference, only for an active country", () => {
    expect(resolve({ acceptLanguage: "en-US,ar-KW;q=0.8" })).toEqual({ country: "kw", source: "accept_language" });
    expect(resolve({ acceptLanguage: "ar-SA,ar-EG;q=0.5,ar-KW;q=0.7" }).country).toBe("kw");
    expect(resolve({ acceptLanguage: "ar,en" })).toEqual({ country: "jo", source: "default" });
  });

  it("only one active country: always Jordan (production until a second market goes live)", () => {
    expect(resolve({ active: ["jo"], cookie: "country=kw", cfIpCountry: "KW", acceptLanguage: "ar-KW" })).toEqual({ country: "jo", source: "default" });
  });

  it("?country= overrides everything where allowed (development, staging), and is ignored otherwise", () => {
    expect(resolve({ allowOverride: true, override: "EG", cookie: "country=kw" })).toEqual({ country: "eg", source: "override" });
    expect(resolve({ allowOverride: false, override: "eg", cookie: "country=kw" })).toEqual({ country: "kw", source: "cookie" });
    expect(resolve({ allowOverride: true, override: "de" })).toEqual({ country: "jo", source: "default" });
  });
});

describe("helpers", () => {
  it("reads the cookie's code only", () => {
    expect(countryFromCookie("a=1; country=KW; b=2")).toBe("kw");
    expect(countryFromCookie("xcountry=kw")).toBeNull();
    expect(countryFromCookie("country=<script>")).toBeNull();
    expect(countryFromCookie(null)).toBeNull();
  });

  it("writes a year-long, lax, first-party cookie with the code only", () => {
    expect(countryCookieValue("kw", true)).toBe("country=kw; Path=/; Max-Age=31536000; SameSite=Lax; Secure");
    expect(countryCookieValue("jo", false)).not.toContain("Secure");
  });

  it("parses Accept-Language regions", () => {
    expect(countriesFromAcceptLanguage("ar-JO,ar;q=0.9,en-KW;q=0.8,en-GB;q=0.7")).toEqual(["jo", "kw"]);
    expect(countriesFromAcceptLanguage("de-DE;q=0")).toEqual([]);
    expect(countriesFromAcceptLanguage(undefined)).toEqual([]);
  });

  it("tells crawlers from browsers", () => {
    expect(isCrawler(BROWSER)).toBe(false);
    expect(isCrawler("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1")).toBe(false);
    expect(isCrawler("Twitterbot/1.0")).toBe(true);
  });
});
