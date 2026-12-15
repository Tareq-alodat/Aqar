/**
 * Dev-mode smoke check: the map page hydrates and renders the MapLibre canvas on a
 * **cold Vite cache**, with no browser console errors (`npm run check:dev-hydration`).
 *
 * It guards the dev dependency optimizer (`optimizeDeps` in vite.config.ts): a package
 * the browser imports (directly or through React Router) that is excluded from
 * pre-bundling and is CommonJS breaks hydration only in dev, e.g. "does not provide an
 * export named 'parse'" for `cookie`. The production build and `check:client` can't see it.
 *
 * Steps: delete `node_modules/.vite`, start the dev server on its own port, open each page
 * in headless Chromium, wait for the map canvas (MapView is client-only, so the canvas
 * proves hydration), and fail on console errors, uncaught page errors, failed module
 * requests or a refetch loop (too many search requests for one page load). Then, with
 * "search as I move" off, it pans and zooms out and checks that the pins drawn still equal
 * the results total and that the "results are for the previous area" prompt shows, and
 * again after "Search this area" (the page exposes both counts as data attributes). Needs the dev
 * database (migrated; seeded or not) and no running dev server (it clears the Vite cache and
 * needs the HMR port). Never run against production.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { rmSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import path from "node:path";
import { chromium, type ConsoleMessage, type Page } from "playwright";

const ROOT = path.resolve(import.meta.dirname, "..");
const PORT = Number(process.env.CHECK_PORT ?? 3199);
const BASE = `http://localhost:${PORT}`;
const PAGES = ["/ar/jo/map", "/en/jo/map"];
const SERVER_START_MS = 120_000;
const PAGE_MS = 90_000;
/** More search requests than this for one page load means a refetch loop (pins ↔ list). */
const MAX_SEARCH_REQUESTS = 8;
const SEARCH_PATHS = ["/api/v1/map/points", "/api/v1/listings"];

if (process.env.NODE_ENV === "production") throw new Error("check:dev-hydration runs the dev server only.");

function startServer(): ChildProcess {
  const child = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], {
    cwd: ROOT,
    env: { ...process.env, NODE_ENV: "development", PORT: String(PORT) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const log = (chunk: Buffer) => process.stdout.write(`[server] ${chunk}`);
  child.stdout?.on("data", log);
  child.stderr?.on("data", log);
  return child;
}

async function waitForHealth(child: ChildProcess): Promise<void> {
  const until = Date.now() + SERVER_START_MS;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error(`dev server exited with code ${child.exitCode}`);
    try {
      const res = await fetch(`${BASE}/api/v1/health`);
      if (res.ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("dev server did not become healthy in time");
}

/** Pins drawn and the results total once the list has loaded (map.tsx data attributes); null when truncated. */
async function pinsAndTotal(page: Page): Promise<{ pins: number; total: number } | null> {
  await page.waitForFunction(() => document.querySelector("[data-map-pins]")?.hasAttribute("data-map-total"), undefined, { timeout: PAGE_MS });
  // Let the pins request settle after the list.
  await page.waitForLoadState("networkidle", { timeout: PAGE_MS }).catch(() => undefined);
  const el = page.locator("[data-map-pins]");
  if ((await el.getAttribute("data-map-truncated")) !== null) return null;
  return { pins: Number(await el.getAttribute("data-map-pins")), total: Number(await el.getAttribute("data-map-total")) };
}

/**
 * Search as I move off: pan, then zoom out; the pins drawn must still equal the list total (the previous
 * search's box) and the stale-results prompt must show; then "Search this area" must agree again.
 */
async function checkPinsFollowList(page: Page, problems: string[]): Promise<void> {
  const agree = async (step: string) => {
    const counts = await pinsAndTotal(page);
    if (counts && counts.pins !== counts.total) problems.push(`pins/list disagree ${step}: ${counts.pins} pins drawn, list total ${counts.total}`);
  };
  await agree("on load");
  await page.locator('input[name="searchAsMove"]:visible').first().uncheck();
  // The map sits below the hero on the discovery page: centre it in the viewport so the drag stays on it.
  await page.locator("[data-map-pins]").evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.waitForTimeout(300);
  const box = await page.locator("canvas.maplibregl-canvas").boundingBox();
  if (!box) return void problems.push("map canvas has no size");
  // Grab the map in its lower part: with no results in view the empty-map card sits over the middle, and a drag that
  // starts on it does not move the map.
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height * 0.75;
  // Pan.
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + box.width / 4, cy - box.height / 5, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(1_500);
  if (!(await page.locator("[data-stale-results]:visible").count())) problems.push("no stale-results prompt after a pan with search-as-I-move off");
  await agree("after a pan (search-as-I-move off)");
  // Zoom out.
  await page.mouse.move(cx, cy);
  await page.mouse.wheel(0, 900);
  await page.waitForTimeout(1_500);
  await agree("after a zoom-out (search-as-I-move off)");
  // Search this area.
  await page.locator("[data-stale-results]:visible").first().click();
  await page.waitForTimeout(500);
  if (await page.locator("[data-stale-results]:visible").count()) problems.push("stale-results prompt still shown after 'Search this area'");
  await agree("after 'Search this area'");
}

/** Vite's HMR websocket (middleware mode) listens on 24678; a running dev server holds it. */
const HMR_PORT = 24678;

function portInUse(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createNetServer()
      .once("error", () => resolve(true))
      .once("listening", () => probe.close(() => resolve(false)))
      .listen(port);
  });
}

async function main(): Promise<void> {
  // The check clears the Vite cache and needs the HMR port, so it can't share them with a running dev server.
  if (await portInUse(HMR_PORT)) {
    console.error(`Port ${HMR_PORT} (Vite HMR) is in use: stop the dev server (npm run dev) before running this check.`);
    process.exit(1);
  }
  // Cold cache: the optimizer has to discover and pre-bundle every client dependency.
  rmSync(path.join(ROOT, "node_modules", ".vite"), { recursive: true, force: true });
  const server = startServer();
  const failures: string[] = [];
  const browser = await (async () => {
    await waitForHealth(server);
    return chromium.launch();
  })().catch((err) => {
    server.kill();
    throw err;
  });
  try {
    for (const url of PAGES) {
      const page = await browser.newPage({ viewport: { width: 1366, height: 820 } });
      const problems: string[] = [];
      const warnings: string[] = [];
      const searchRequests = new Map<string, number>();
      page.on("request", (req) => {
        const p = SEARCH_PATHS.find((sp) => req.url().startsWith(`${BASE}${sp}`));
        if (p) searchRequests.set(p, (searchRequests.get(p) ?? 0) + 1);
      });
      page.on("console", (msg: ConsoleMessage) => {
        if (msg.type() !== "error") return;
        // HTTP errors are reported with their URL by the "response" handler below.
        if (msg.text().startsWith("Failed to load resource")) return;
        problems.push(`console: ${msg.text()}`);
      });
      page.on("pageerror", (err) => problems.push(`page error: ${err.message}`));
      page.on("requestfailed", (req) => {
        // Map tiles and fonts come from OpenFreeMap; only our own module requests matter here.
        if (req.url().startsWith(BASE)) problems.push(`request failed: ${req.url()} (${req.failure()?.errorText})`);
      });
      page.on("response", (res) => {
        if (res.status() < 400) return;
        // Our server must not fail; the external tile/font service (OpenFreeMap) may rate-limit
        // repeated runs, which says nothing about hydration: a warning only.
        if (res.url().startsWith(BASE)) problems.push(`HTTP ${res.status()}: ${res.url()}`);
        else warnings.push(`HTTP ${res.status()} (external): ${res.url()}`);
      });
      try {
        await page.goto(`${BASE}${url}`, { waitUntil: "domcontentloaded", timeout: PAGE_MS });
        await page.waitForSelector("canvas.maplibregl-canvas", { state: "attached", timeout: PAGE_MS });
        // A cold optimizer may still reload the page once; wait until the network is quiet, then re-check.
        await page.waitForLoadState("networkidle", { timeout: PAGE_MS }).catch(() => undefined);
        await page.waitForSelector("canvas.maplibregl-canvas", { state: "attached", timeout: PAGE_MS });
        // Let any refetch loop show itself before counting.
        await page.waitForTimeout(5_000);
        for (const [p, n] of searchRequests) {
          if (n > MAX_SEARCH_REQUESTS) problems.push(`refetch loop: ${n} requests to ${p} for one page load`);
        }
      } catch (err) {
        problems.push(`map canvas not rendered: ${(err as Error).message.split("\n")[0]}`);
      }
      if (!problems.length) {
        try {
          await checkPinsFollowList(page, problems);
        } catch (err) {
          problems.push(`pins/list check failed: ${(err as Error).message.split("\n")[0]}`);
        }
      }
      await page.close();
      for (const w of warnings) console.warn(`warn ${url}: ${w}`);
      if (problems.length) failures.push(`${url}\n  ${problems.join("\n  ")}`);
      else console.log(`ok  ${url}: hydrated, map canvas rendered, no console errors; pins = list after a pan and a zoom-out (search-as-I-move off)`);
    }
  } finally {
    await browser.close();
    server.kill();
  }
  if (failures.length) {
    console.error(`\nDev hydration check failed:\n${failures.join("\n")}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
