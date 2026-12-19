import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const TILEJSON = "https://tiles.openfreemap.org/planet";
const build = (date: string) => ({ tiles: [`https://tiles.openfreemap.org/planet/${date}/{z}/{x}/{y}.pbf`] });

describe("street map tiles", () => {
  let asked: string[];
  let answer: (url: string) => Response;
  let fetchBasemapTile: (z: number, x: number, y: number) => Promise<ArrayBuffer>;
  const count = (url: string) => asked.filter((u) => u === url).length;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules(); // the tile URL is kept per module
    asked = [];
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(url);
      return answer(url);
    });
    ({ fetchBasemapTile } = await import("./basemap"));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("asks for the tile URL once and wraps x at the antimeridian", async () => {
    answer = (url) => (url === TILEJSON ? Response.json(build("a")) : new Response(new Uint8Array([1, 2])));
    await Promise.all([fetchBasemapTile(13, 8192, 5), fetchBasemapTile(13, -1, 5)]);
    expect(count(TILEJSON)).toBe(1);
    expect(asked.slice(1).sort()).toEqual([`${TILEJSON}/a/13/0/5.pbf`, `${TILEJSON}/a/13/8191/5.pbf`]);
  });

  it("moves to a new build when the old one is gone, asking at most once a minute", async () => {
    let current = "old";
    answer = (url) => (url === TILEJSON ? Response.json(build(current)) : new Response(null, { status: url.includes(`/${current}/`) ? 200 : 404 }));
    await fetchBasemapTile(13, 1, 1);
    current = "new";
    for (let x = 0; x < 7; x++) await expect(fetchBasemapTile(13, x, 1)).rejects.toThrow("404");
    expect(count(TILEJSON)).toBe(1);
    await vi.advanceTimersByTimeAsync(61_000);
    await expect(fetchBasemapTile(13, 1, 1)).rejects.toThrow("404"); // notices
    await fetchBasemapTile(13, 1, 1);
    expect(count(TILEJSON)).toBe(2);
  });

  it("one failed request for the tile URL answers for all tiles, then it is tried again", async () => {
    let down = true;
    answer = (url) => (down ? new Response(null, { status: 403 }) : url === TILEJSON ? Response.json(build("a")) : new Response(null));
    for (let x = 0; x < 7; x++) await expect(fetchBasemapTile(13, x, 1)).rejects.toThrow("403");
    expect(asked).toEqual([TILEJSON]);
    down = false;
    await vi.advanceTimersByTimeAsync(2000);
    await fetchBasemapTile(13, 1, 1);
    expect(count(TILEJSON)).toBe(2);
  });
});
