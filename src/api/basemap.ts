// Street map tiles: OpenFreeMap's public instance (https://openfreemap.org), OpenMapTiles vector tiles of
// OpenStreetMap data. No key, CORS open to every origin, commercial use allowed; attribution is required
// (components/ui/Credits.tsx). Not billed to map3d: browsers load them straight from OpenFreeMap, and only while
// Settings → Street map is on. There is no SLA: when it fails, the ground keeps its land / sea colors.

import { HttpError, fetchBytes, isTransient } from "./retry";

const TILEJSON_URL = "https://tiles.openfreemap.org/planet";

/** optional layer: give up sooner than for the map data (TileManager tries again later) */
const LIMITS = { tries: 2, stallMs: 10_000 };

/** a failed TileJSON answers for all tiles asked in this time: one request, not one per tile */
const FAILED_MS = 1500;
/** a missing tile asks for the current build again, but not more often than this */
const RECHECK_MS = 60_000;

let template: Promise<string> | null = null;
let askedAt = 0;

/** the current planet's tile URL (it carries the build date, so tiles can be cached for good) */
function tileUrl(): Promise<string> {
  if (template) return template;
  askedAt = performance.now();
  template = fetchBytes(TILEJSON_URL, LIMITS)
    .then((buf) => {
      const url = JSON.parse(new TextDecoder().decode(buf!)).tiles?.[0];
      if (typeof url !== "string") throw new Error("OpenFreeMap: no tile URL in the TileJSON");
      return url;
    })
    .catch((err) => {
      setTimeout(() => (template = null), FAILED_MS); // then the next request tries again
      throw err;
    });
  return template;
}

/** one vector tile (bytes of a .pbf); x may lie past the antimeridian */
export async function fetchBasemapTile(z: number, x: number, y: number): Promise<ArrayBuffer> {
  const n = 2 ** z;
  const url = (await tileUrl())
    .replace("{z}", String(z))
    .replace("{x}", String(((x % n) + n) % n))
    .replace("{y}", String(y));
  try {
    return (await fetchBytes(url, LIMITS))!;
  } catch (err) {
    // an old build may be gone: ask for the current one
    if (err instanceof HttpError && !isTransient(err) && performance.now() - askedAt > RECHECK_MS) template = null;
    throw err;
  }
}
