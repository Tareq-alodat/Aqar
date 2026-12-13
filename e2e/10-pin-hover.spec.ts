import { expect, test, type Page } from "@playwright/test";
import { expectPinsMatchList, waitForMap, waitHydrated } from "./helpers";

/**
 * Journey 10 — hovering a pin (SPEC §5.7, §14.3): a building drawn as a dot becomes its larger price pin while
 * hovered, and stays that way while the mouse rests on it. It used to flicker: the dot and its hit disc were
 * hidden while the pin was active, so the cursor left the hit area as soon as the pin grew, which cleared the
 * hover and brought the dot back (grow, leave, shrink, enter…). A resting hand still sends sub-pixel mouse
 * moves, so the mouse is nudged by half a pixel every 100 ms while the active layer's filter is read every frame.
 */

type MapHandle = {
  getSource(id: string): { getData(): Promise<{ features: Array<{ geometry: { coordinates: [number, number] }; properties: Record<string, unknown> }> }> } | undefined;
  project(c: [number, number]): { x: number; y: number };
  getCanvas(): HTMLCanvasElement;
  getFilter(id: string): unknown;
  queryRenderedFeatures(p: [number, number], o: { layers: string[] }): Array<{ properties: Record<string, unknown> }>;
};
type Win = Window & { __aqarMap?: MapHandle; __activeLog?: boolean[] };

type Target = { key: string; layer: string; on: string; at: [number, number] };

/** The pin data's features (dev builds expose the map as `window.__aqarMap`): buildings and single listings. */
async function features(page: Page): Promise<{ buildings: Target[]; listings: Target[] }> {
  // The source exists from the map's load; the pins arrive with the first search.
  await page.waitForFunction(async () => ((await (window as Win).__aqarMap?.getSource("aqar-points")?.getData())?.features.length ?? 0) > 0, null, {
    timeout: 60_000,
  });
  const all = await page.evaluate(async () => {
    const data = await (window as Win).__aqarMap!.getSource("aqar-points")!.getData();
    return data.features.map((f) => ({ id: f.properties.id, group: f.properties.group_id, count: f.properties.count, at: f.geometry.coordinates }));
  });
  // `on` is how the active layer's filter names the feature while it is active.
  return {
    buildings: all
      .filter((f) => f.count !== undefined && f.group)
      .map((f) => ({ key: `b:${String(f.group)}`, layer: "aqar-building-active", on: JSON.stringify(String(f.group)), at: f.at })),
    listings: all
      .filter((f) => f.count === undefined && f.id !== undefined)
      .map((f) => ({ key: `l:${Number(f.id)}`, layer: "aqar-pin-active", on: `"id"],${Number(f.id)}]`, at: f.at })),
  };
}

/** Opens the map centred on the feature at `zoom` (through the URL, the map's source of truth); its screen point once `layer` draws it there, or null. */
async function onScreen(page: Page, f: Target, zoom: number, layer: string): Promise<{ x: number; y: number } | null> {
  await page.goto(`/en/jo/map?lat=${f.at[1]}&lng=${f.at[0]}&z=${zoom}`);
  await waitForMap(page);
  await waitHydrated(page);
  await page.waitForFunction(() => Boolean((window as Win).__aqarMap?.getSource("aqar-points")), null, { timeout: 60_000 });
  // The view's pins are fetched and labelled after the move settles: look for the feature for a few seconds.
  for (let i = 0; i < 24; i++) {
    await page.waitForTimeout(250);
    const at = await page.evaluate(
      ([key, c, l]) => {
        const map = (window as Win).__aqarMap!;
        const p = map.project(c);
        const keyOf = (q: Record<string, unknown>) => (q.count !== undefined ? `b:${String(q.group_id)}` : `l:${Number(q.id)}`);
        if (!map.queryRenderedFeatures([p.x, p.y], { layers: [l] }).some((q) => keyOf(q.properties) === key)) return null;
        const r = map.getCanvas().getBoundingClientRect();
        return { x: r.left + p.x, y: r.top + p.y };
      },
      [f.key, f.at, layer] as const,
    );
    if (at) {
      await page.waitForLoadState("networkidle").catch(() => undefined);
      return at;
    }
  }
  return null;
}

/** Rests the mouse at (x, y) for about 2 s and returns each change of the feature's active state, read every frame. */
async function restAndWatch(page: Page, f: Target, x: number, y: number): Promise<boolean[]> {
  await page.mouse.move(x - 60, y - 60);
  await page.mouse.move(x, y, { steps: 5 });
  await page.evaluate(
    ([layer, on]) => {
      const map = (window as Win).__aqarMap!;
      const log: boolean[] = [];
      (window as Win).__activeLog = log;
      const t0 = performance.now();
      const tick = () => {
        const active = JSON.stringify(map.getFilter(layer)).includes(on);
        if (log[log.length - 1] !== active) log.push(active);
        if (performance.now() - t0 < 2_200) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    },
    [f.layer, f.on] as const,
  );
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(100);
    await page.mouse.move(x + (i % 2 ? 0.5 : 0), y);
  }
  await page.waitForTimeout(400);
  const log = await page.evaluate(() => (window as Win).__activeLog!);
  await page.mouse.move(x, y - 250);
  return log;
}

/**
 * Rests on the point and at offsets across the 44 px hit disc (where the enlarged pin does and does not cover it;
 * where it flickered depends on the pin's drawn size). Each rest must keep one state; on the point it is active.
 */
async function expectSteady(page: Page, f: Target, at: { x: number; y: number }, what: string) {
  for (const dy of [0, -20, -10, 10, 15, 20]) {
    const log = await restAndWatch(page, f, at.x, at.y + dy);
    if (dy === 0) expect(log, `${what}: active while resting on the point`).toEqual([true]);
    else expect(log, `${what}: no flicker while resting ${dy} px (down) from the point`).toHaveLength(1);
  }
}

test("a hovered pin stays active while the mouse rests on it", async ({ page }) => {
  await page.goto("/en/jo/map?lat=31.95&lng=35.9&z=12");
  await waitForMap(page);
  await waitHydrated(page);
  await expectPinsMatchList(page, "on load");
  const { buildings, listings } = await features(page);

  // A building's price pin (unclustered from zoom 14.5; the demo buildings get a price pin there).
  let building: { f: Target; at: { x: number; y: number } } | null = null;
  for (const f of buildings) {
    const at = await onScreen(page, f, 15, "aqar-building-hit");
    if (at) {
      building = { f, at };
      break;
    }
  }
  expect(building, "a building drawn as a price pin").not.toBeNull();
  await expectSteady(page, building!.f, building!.at, "building pin");

  // A listing drawn as a dot (below the price-pin zoom, outside any cluster): hovering turns it into its larger
  // price pin, the case that flickered. Buildings never stand alone below zoom 14.5 in the test data.
  let dot: { f: Target; at: { x: number; y: number } } | null = null;
  for (const f of listings.slice(0, 8)) {
    const at = await onScreen(page, f, 12.5, "aqar-dot-hit");
    if (at) {
      dot = { f, at };
      break;
    }
  }
  expect(dot, "a listing drawn as a dot").not.toBeNull();
  await expectSteady(page, dot!.f, dot!.at, "dot");
});
