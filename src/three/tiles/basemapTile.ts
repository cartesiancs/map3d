// The street map of one node (basemapLod.ts), drawn in the tile worker from an OpenMapTiles vector tile.
//
// The texture holds no colors but what covers each texel; the shader (BasemapLayer.ts) paints it in the colors of
// the theme, so switching light / dark needs no new texture:
//   red    roads: 0.5 small streets and the outline of large roads, 1 large roads
//   green  parks and woods
//   blue   water
// Only z13 tiles are read: they have the whole street network (footpaths aside, which are not drawn) at a
// fraction of the size of the z14 tiles, and vectors stay sharp however far a node is zoomed in.

import { VectorTile } from "@mapbox/vector-tile";
import { PbfReader } from "pbf";
import { fetchBasemapTile } from "@/api/basemap";
import { M_PER_DEG, tileYfToLat } from "./geo";
import { MapNode, NODE_SIZE } from "./basemapLod";
import { TERRAIN_Z } from "./terrain";

export type BasemapResult = { kind: "streets"; bitmap: ImageBitmap; stats: { loadMs: number; drawMs: number } };

/** road widths in meters (a dual carriageway is two roads in the data) */
const MAJOR: Record<string, number> = { motorway: 13, trunk: 12, primary: 12, secondary: 10, tertiary: 8 };
const MINOR: Record<string, number> = { minor: 6, busway: 6, service: 3.5, track: 3 };
const RAMP = 7;
const AEROWAY: Record<string, number> = { runway: 45, taxiway: 15 };
const WATERWAY: Record<string, number> = { river: 10, canal: 8, stream: 3 };
/** outline on each side of a large road, meters */
const CASING = 1.2;
/** lines are at least this many texels wide (the outline: CASING_TEXELS more on each side) */
const MIN_TEXELS = 1.2;
const CASING_TEXELS = 0.7;
/** service roads (driveways, alleys) are left out where a texel covers more than this many meters */
const SERVICE_TEXEL_M = 4;

type Box = [x0: number, y0: number, x1: number, y1: number];
/** one line, or the rings of one polygon feature: [x, y, x, y, …] in tile units */
type Shape = { box: Box; parts: Float32Array[] };
/** lines of one width, meters */
type Lines = Map<number, Shape[]>;
export type StreetTile = {
  extent: number;
  major: Lines;
  minor: Lines;
  service: Lines;
  waterways: Lines;
  /** piers, bridge decks, aprons: in the color of small streets */
  paved: Shape[];
  green: Shape[];
  water: Shape[];
};

function shape(parts: { x: number; y: number }[][]): Shape {
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  const out = parts.map((p) => {
    const a = new Float32Array(p.length * 2);
    p.forEach(({ x, y }, i) => {
      a[2 * i] = x;
      a[2 * i + 1] = y;
      if (x < box[0]) box[0] = x;
      if (y < box[1]) box[1] = y;
      if (x > box[2]) box[2] = x;
      if (y > box[3]) box[3] = y;
    });
    return a;
  });
  return { box, parts: out };
}

const LINE = 2;
const POLYGON = 3;

/** what the street map shows of a vector tile */
export function decodeStreets(data: ArrayBuffer | Uint8Array): StreetTile {
  const { layers } = new VectorTile(new PbfReader(data));
  const tile: StreetTile = { extent: 4096, major: new Map(), minor: new Map(), service: new Map(), waterways: new Map(), paved: [], green: [], water: [] };
  const addLines = (to: Lines, width: number, lines: { x: number; y: number }[][]) => {
    let list = to.get(width);
    if (!list) to.set(width, (list = []));
    for (const l of lines) list.push(shape([l])); // one by one: a node draws only the lines that reach it
  };
  const each = (name: string, fn: (p: Record<string, unknown>, type: number, geometry: () => { x: number; y: number }[][]) => void) => {
    const layer = layers[name];
    if (!layer) return;
    tile.extent = layer.extent;
    for (let i = 0; i < layer.length; i++) {
      const f = layer.feature(i);
      fn(f.properties, f.type, () => f.loadGeometry());
    }
  };

  each("transportation", (p, type, geometry) => {
    const cls = p.class as string;
    if (p.brunnel === "tunnel") return;
    if (type === POLYGON) {
      if (cls === "pier" || cls === "bridge") tile.paved.push(shape(geometry()));
    } else if (type === LINE) {
      if (cls in MAJOR) addLines(tile.major, p.ramp ? RAMP : MAJOR[cls], geometry());
      else if (cls in MINOR) addLines(cls === "service" ? tile.service : tile.minor, MINOR[cls], geometry());
    }
  });
  each("aeroway", (p, type, geometry) => {
    const width = AEROWAY[p.class as string];
    if (!width) return;
    if (type === POLYGON) tile.paved.push(shape(geometry()));
    else if (type === LINE) addLines(tile.minor, width, geometry());
  });
  each("landcover", (p, type, geometry) => {
    if (type === POLYGON && (p.class === "grass" || p.class === "wood")) tile.green.push(shape(geometry()));
  });
  each("water", (p, type, geometry) => {
    if (type === POLYGON && p.brunnel !== "tunnel" && p.class !== "swimming_pool") tile.water.push(shape(geometry()));
  });
  each("waterway", (p, type, geometry) => {
    const width = WATERWAY[p.class as string];
    if (type === LINE && width && p.brunnel !== "tunnel") addLines(tile.waterways, width, geometry());
  });
  return tile;
}

/** meters per tile unit in the middle of a z13 tile */
export function metersPerUnit(y: number, extent: number) {
  const lat = tileYfToLat(y + 0.5, TERRAIN_Z);
  return (360 * M_PER_DEG * Math.cos((lat * Math.PI) / 180)) / 2 ** TERRAIN_Z / extent;
}

type Context = OffscreenCanvasRenderingContext2D;

/** draws the mask of a node onto a NODE_SIZE² canvas */
export function drawStreets(ctx: Context, t: StreetTile, n: MapNode) {
  const size = t.extent / 2 ** n.depth; // node side in tile units
  const ox = n.ix * size;
  const oy = n.iy * size;
  const k = (NODE_SIZE - 1) / size; // the first and last texel centers sit on the node's edges
  const texel = 1 / k; // tile units
  const m = metersPerUnit(n.y, t.extent);

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, NODE_SIZE, NODE_SIZE);
  ctx.setTransform(k, 0, 0, k, 0.5 - ox * k, 0.5 - oy * k);
  ctx.lineCap = ctx.lineJoin = "round";

  const near = ({ box }: Shape, pad: number) => box[2] >= ox - pad && box[0] <= ox + size + pad && box[3] >= oy - pad && box[1] <= oy + size + pad;
  const trace = (parts: Float32Array[], close: boolean) => {
    for (const p of parts) {
      ctx.moveTo(p[0], p[1]);
      for (let i = 2; i < p.length; i += 2) ctx.lineTo(p[i], p[i + 1]);
      if (close) ctx.closePath();
    }
  };
  const fill = (shapes: Shape[], color: string) => {
    ctx.fillStyle = color;
    for (const s of shapes) {
      if (!near(s, texel)) continue;
      ctx.beginPath();
      trace(s.parts, true);
      ctx.fill(); // nonzero: holes wind the other way (vector tile specification)
    }
  };
  const stroke = (lines: Lines, color: string, extraM = 0, extraTexels = 0) => {
    ctx.strokeStyle = color;
    for (const [width, shapes] of lines) {
      ctx.lineWidth = Math.max(width / m, MIN_TEXELS * texel) + 2 * Math.max(extraM / m, extraTexels * texel);
      ctx.beginPath();
      for (const s of shapes) if (near(s, ctx.lineWidth)) trace(s.parts, false);
      ctx.stroke();
    }
  };

  // each color channel on its own. "lighter" adds: two parks sharing an edge leave no line between them
  ctx.globalCompositeOperation = "lighter";
  fill(t.green, "#0f0");
  fill(t.water, "#00f");
  stroke(t.waterways, "#00f");
  // "lighten" keeps the larger value: a small street never cuts into a large road
  ctx.globalCompositeOperation = "lighten";
  fill(t.paved, "#7f0000");
  if (texel * m <= SERVICE_TEXEL_M) stroke(t.service, "#7f0000");
  stroke(t.minor, "#7f0000");
  stroke(t.major, "#7f0000", CASING, CASING_TEXELS);
  stroke(t.major, "#f00");
}

// worker-local: all nodes of a ground tile are drawn by the same worker (tileClient route) from one download
const tiles = new Map<string, Promise<StreetTile>>();
const KEEP = 16;

function getStreets(x: number, y: number): Promise<StreetTile> {
  const key = `${x}/${y}`;
  let t = tiles.get(key);
  if (t) tiles.delete(key); // re-inserted below: the map stays in order of last use
  else {
    t = fetchBasemapTile(TERRAIN_Z, x, y).then(decodeStreets);
    t.catch(() => tiles.delete(key));
  }
  tiles.set(key, t);
  if (tiles.size > KEEP) tiles.delete(tiles.keys().next().value!);
  return t;
}

let canvas: OffscreenCanvas | null = null;

export async function loadStreets(n: MapNode): Promise<BasemapResult> {
  const t0 = performance.now();
  const t = await getStreets(n.x, n.y);
  const t1 = performance.now();
  canvas ??= new OffscreenCanvas(NODE_SIZE, NODE_SIZE);
  drawStreets(canvas.getContext("2d", { alpha: false })!, t, n);
  const bitmap = canvas.transferToImageBitmap();
  return { kind: "streets", bitmap, stats: { loadMs: t1 - t0, drawMs: performance.now() - t1 } };
}
