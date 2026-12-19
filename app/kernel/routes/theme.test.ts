import { describe, expect, it } from "vitest";
import type { AppLoadContext } from "react-router";
import { action } from "./theme";
import { isDocumentSubmission, sameOriginReturnPath } from "~/kernel/utils/documentSubmission.server";

const ORIGIN = "https://aqarest.example";
const context = { services: { publicOrigin: ORIGIN } } as unknown as AppLoadContext;

/** A document form POST: what a browser sends with JavaScript off. */
const DOCUMENT = { "Sec-Fetch-Dest": "document", "Sec-Fetch-Mode": "navigate", Accept: "text/html,*/*;q=0.8" };
/** React Router's fetcher: a fetch() to /theme.data. */
const FETCH = { "Sec-Fetch-Dest": "empty", "Sec-Fetch-Mode": "cors", Accept: "*/*" };

function post(headers: Record<string, string>, theme = "dark") {
  return new Request(`${ORIGIN}/theme`, { method: "POST", headers, body: new URLSearchParams({ theme }) });
}

async function run(request: Request): Promise<Response> {
  const result: unknown = await action({ request, context, params: {} } as Parameters<typeof action>[0]);
  if (result instanceof Response) return result;
  // data(): a DataWithResponseInit
  const d = result as { data: unknown; init: ResponseInit | null };
  return Response.json(d.data, d.init ?? undefined);
}

describe("POST /theme", () => {
  it("answers a fetcher with JSON and the cookie", async () => {
    const res = await run(post({ ...FETCH, Origin: ORIGIN, Referer: `${ORIGIN}/en/login` }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get("Set-Cookie")).toMatch(/^theme=/);
  });

  it("sends a plain form submission back to its same-origin referer (303) with the cookie", async () => {
    const res = await run(post({ ...DOCUMENT, Origin: ORIGIN, Referer: `${ORIGIN}/ar/jo/map?pt=apartment` }));
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/ar/jo/map?pt=apartment");
    expect(res.headers.get("Set-Cookie")).toMatch(/^theme=/);
  });

  it("keeps the login page (unlike safeNextPath)", async () => {
    const res = await run(post({ ...DOCUMENT, Origin: ORIGIN, Referer: `${ORIGIN}/en/login` }));
    expect(res.headers.get("Location")).toBe("/en/login");
  });

  it("sends a foreign or missing referer to /", async () => {
    const foreign = await run(post({ ...DOCUMENT, Origin: ORIGIN, Referer: "https://evil.example/ar/jo/map" }));
    expect(foreign.status).toBe(303);
    expect(foreign.headers.get("Location")).toBe("/");
    expect(foreign.headers.get("Set-Cookie")).toMatch(/^theme=/);
    const none = await run(post({ ...DOCUMENT, Origin: ORIGIN }));
    expect(none.headers.get("Location")).toBe("/");
  });

  it("still answers an invalid theme with 400 and no cookie, for both kinds", async () => {
    for (const headers of [DOCUMENT, FETCH]) {
      const res = await run(post({ ...headers, Origin: ORIGIN }, "purple"));
      expect(res.status).toBe(400);
      expect(res.headers.get("Set-Cookie")).toBeNull();
    }
  });
});

describe("isDocumentSubmission", () => {
  const req = (headers: Record<string, string>) => new Request(`${ORIGIN}/theme`, { method: "POST", headers });
  it("reads Sec-Fetch-* first", () => {
    expect(isDocumentSubmission(req(DOCUMENT))).toBe(true);
    expect(isDocumentSubmission(req(FETCH))).toBe(false);
    expect(isDocumentSubmission(req({ "Sec-Fetch-Mode": "same-origin", Accept: "text/html" }))).toBe(false);
  });
  it("falls back to Accept without Sec-Fetch-*", () => {
    expect(isDocumentSubmission(req({ Accept: "text/html,application/xhtml+xml" }))).toBe(true);
    expect(isDocumentSubmission(req({ Accept: "*/*" }))).toBe(false);
    expect(isDocumentSubmission(req({}))).toBe(false);
  });
});

describe("sameOriginReturnPath", () => {
  const req = (headers: Record<string, string>) => new Request(`${ORIGIN}/theme`, { method: "POST", headers });
  it("accepts the request's own (already origin-checked) Origin, e.g. localhost in development", () => {
    expect(sameOriginReturnPath(req({ Origin: "http://localhost:3000", Referer: "http://localhost:3000/en/jo/map" }), ORIGIN)).toBe("/en/jo/map");
  });
  it("never returns a path a browser could read as another host", () => {
    expect(sameOriginReturnPath(req({ Referer: `${ORIGIN}//evil.example/x` }), ORIGIN)).toBe("/");
    expect(sameOriginReturnPath(req({ Referer: `${ORIGIN}/%5Cevil` }), ORIGIN)).toBe("/%5Cevil");
    expect(sameOriginReturnPath(req({ Referer: "not a url" }), ORIGIN)).toBe("/");
    expect(sameOriginReturnPath(req({ Origin: "null", Referer: "null/x" }), undefined)).toBe("/");
  });
});
