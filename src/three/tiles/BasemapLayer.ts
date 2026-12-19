import * as THREE from "three";
import { Origin, tileXfToLng, tileYfToLat, toScene } from "./geo";
import { MapNode, NODE_SIZE, drawRanges, nodeKey, nodeUv, selectNodes, tileOf } from "./basemapLod";
import type { BasemapResult } from "./basemapTile";
import { FLAT_GRID, GRID, TERRAIN_Z } from "./terrain";
import { tileClient } from "./tileClient";

/** requests at once: the street map never holds back the buildings */
const IN_FLIGHT = 2;
/** while the camera moves, the nodes are chosen again this often, not every frame */
const SELECT_MS = 120;

export type StreetColors = { land: string; sea: string; green: string; street: string; road: string };

/** the part of a ground tile (TileManager) this layer needs */
type Ground = { x: number; y: number; flat: boolean; mesh?: THREE.Mesh; box?: THREE.Box3 };

/** what the layer needs from its TileManager */
export type BasemapHost = {
  groundHeightAt: (x: number, z: number) => number | null;
  /** the lit ground material around a texture */
  material: (map: THREE.Texture) => THREE.Material;
  anisotropy: () => number;
  noteFailure: (id: string) => void;
  clearFailure: (id: string) => void;
  retryDue: (id: string, failedAt: number, now: number) => boolean;
  onChange: () => void;
};

type Node = { node: MapNode; state: "loading" | "ready"; texture?: THREE.Texture; material?: THREE.Material; lastUsed: number };

/** failures are per ground tile: all its nodes come from one vector tile */
export const streetsId = (tile: string) => `streets:${tile}`;

/**
 * The street map (Settings → Street map) on the ground: its textures (drawn by the worker, basemapTile.ts) go on
 * the triangles of the ground mesh itself, so it follows the relief exactly, takes its shading and cannot
 * flicker against it. Sharp where the camera is near, coarse far away (basemapLod.ts).
 */
export class BasemapLayer {
  on = false;
  private nodes = new Map<string, Node>();
  /** nodes the view needs, most important first */
  private order: MapNode[] = [];
  private wanted = new Set<string>();
  private inner = new Set<string>();
  private budget = 0;
  private inFlight = 0;
  /** ground tiles whose vector tile failed, and when */
  readonly failed = new Map<string, number>();
  /** the last load failed: the server is probably down or hanging */
  private down = false;
  private selectedAt = -Infinity;
  private selectedTiles = "";
  /** the view may have changed since the nodes were chosen */
  private stale = false;
  /** textures that came in, shown one per frame: their upload does not stack into one long frame */
  private arrived: (() => void)[] = [];
  /** bumps whenever other nodes are drawn or loaded; ground tiles painted at this version are up to date */
  private version = 0;
  /** materials of dropped nodes, used again for new ones: setting up a new material costs far more than a frame's
   *  share while panning, giving an existing one another texture costs nothing */
  private spare: THREE.Material[] = [];
  private painted = new WeakMap<THREE.Mesh, { version: number; base: THREE.Material; signature: string }>();
  private uniforms = {
    uLand: { value: new THREE.Color() },
    uSea: { value: new THREE.Color() },
    uGreen: { value: new THREE.Color() },
    uStreet: { value: new THREE.Color() },
    uRoad: { value: new THREE.Color() },
  };

  constructor(private host: BasemapHost) {}

  /** loads running, or loaded and not shown yet */
  get busy() {
    return this.inFlight + this.arrived.length;
  }

  /** another frame is needed, even if nothing moves */
  get needsFrame() {
    return this.stale || this.arrived.length > 0;
  }

  setOn(on: boolean) {
    if (on === this.on) return;
    this.on = on;
    this.version++;
    this.stale = false;
    this.selectedAt = -Infinity;
    if (on) return;
    for (const key of [...this.nodes.keys()]) this.drop(key);
    for (const show of this.arrived.splice(0)) show(); // their nodes are gone: this only frees the bitmaps
    this.disposeSpare();
    this.wanted.clear();
    this.inner.clear();
    this.order = [];
    this.failed.clear();
    this.down = false;
  }

  setColors(c: StreetColors) {
    this.uniforms.uLand.value.set(c.land);
    this.uniforms.uSea.value.set(c.sea);
    this.uniforms.uGreen.value.set(c.green);
    this.uniforms.uStreet.value.set(c.street);
    this.uniforms.uRoad.value.set(c.road);
  }

  /** performance level changed: other materials (lighting model) or texture filtering */
  refreshMaterials(rebuild: boolean) {
    if (rebuild) this.disposeSpare();
    this.version++;
    const a = this.host.anisotropy();
    for (const n of this.nodes.values()) {
      if (!n.texture) continue;
      if (n.texture.anisotropy !== a) {
        n.texture.anisotropy = a;
        n.texture.needsUpdate = true;
      }
      if (!rebuild) continue;
      n.material?.dispose();
      n.material = this.makeMaterial(n.texture);
    }
  }

  /** choose the nodes for this view. `tiles`: the ground tiles drawn, nearest first; `pixel`: size of a screen
   *  pixel at distance 1 */
  select(tiles: { x: number; y: number }[], ground: (tile: string) => Ground | undefined, o: Origin, camera: THREE.Vector3, frustum: THREE.Frustum, pixel: number, budget: number, now: number) {
    const visible = tiles.map(tileOf).join();
    const age = now - this.selectedAt;
    const same = visible === this.selectedTiles && budget === this.budget;
    const show = this.arrived.shift();
    show?.();
    // choosing nodes waits for its turn, and for a frame without an upload
    this.stale = same && (age < SELECT_MS || (!!show && age < 2 * SELECT_MS));
    if (this.stale) return;
    this.selectedAt = now;
    this.selectedTiles = visible;
    this.budget = budget;
    this.version++;
    const box = new THREE.Box3();
    const size = new Map<string, number>();
    const texelPixels = (n: MapNode) => {
      const s = 2 ** -n.depth;
      const [x0, z0] = toScene(o, tileYfToLat(n.y + n.iy * s, TERRAIN_Z), tileXfToLng(n.x + n.ix * s, TERRAIN_Z));
      const [x1, z1] = toScene(o, tileYfToLat(n.y + (n.iy + 1) * s, TERRAIN_Z), tileXfToLng(n.x + (n.ix + 1) * s, TERRAIN_Z));
      const relief = ground(tileOf(n))?.box;
      box.min.set(x0, relief?.min.y ?? 0, z0);
      box.max.set(x1, relief?.max.y ?? 0, z1);
      if (!frustum.intersectsBox(box)) return 0;
      const x = Math.min(x1, Math.max(x0, camera.x));
      const z = Math.min(z1, Math.max(z0, camera.z));
      const d = Math.hypot(camera.x - x, camera.y - (this.host.groundHeightAt(x, z) ?? 0), camera.z - z);
      const t = (x1 - x0) / (NODE_SIZE - 1) / Math.max(1e-3, d * pixel);
      size.set(nodeKey(n), t);
      return t;
    };
    const { leaves, inner } = selectNodes(tiles, budget, texelPixels);
    this.inner = new Set(inner.map(nodeKey));
    // whole tiles first (something everywhere), then the sharpest needed
    const rank = (n: MapNode) => (n.depth === 0 ? Infinity : (size.get(nodeKey(n)) ?? 0));
    const roots = inner.filter((n) => n.depth === 0);
    const near = new Map(tiles.map((t, i) => [tileOf(t), i]));
    this.order = [...roots, ...leaves].sort((a, b) => rank(b) - rank(a) || near.get(tileOf(a))! - near.get(tileOf(b))! || 0);
    this.wanted = new Set([...this.order, ...inner].map(nodeKey));
    for (const key of this.wanted) {
      const n = this.nodes.get(key);
      if (n) n.lastUsed = now;
    }
  }

  request(now: number) {
    for (const n of this.order) {
      if (this.inFlight >= IN_FLIGHT) return;
      if (this.nodes.has(nodeKey(n))) continue;
      const tile = tileOf(n);
      const failedAt = this.failed.get(tile);
      if (failedAt !== undefined && !this.host.retryDue(streetsId(tile), failedAt, now)) continue;
      this.load(n, now);
    }
  }

  private load(node: MapNode, now: number) {
    const key = nodeKey(node);
    const tile = tileOf(node);
    const entry: Node = { node, state: "loading", lastUsed: now };
    this.nodes.set(key, entry);
    this.inFlight++;
    tileClient
      .run<BasemapResult>({ kind: "streets", node }, node.x * 31 + node.y)
      .then(({ bitmap }) => {
        if (this.nodes.get(key) !== entry) return bitmap.close(); // switched off meanwhile
        this.down = false;
        this.failed.delete(tile);
        this.host.clearFailure(streetsId(tile));
        this.arrived.push(() => this.show(key, entry, bitmap));
      })
      .catch((err) => {
        if (this.nodes.get(key) !== entry) return;
        this.nodes.delete(key);
        this.down = true;
        console.warn(`street map ${tile}:`, err);
        this.failed.set(tile, performance.now());
        this.host.noteFailure(streetsId(tile));
      })
      .finally(() => {
        this.inFlight--;
        this.host.onChange();
      });
  }

  private show(key: string, entry: Node, bitmap: ImageBitmap) {
    if (this.nodes.get(key) !== entry) return bitmap.close();
    const { node } = entry;
    const texture = new THREE.Texture(bitmap);
    texture.flipY = false; // row 0 is the north edge = v 0, like the ground UVs
    texture.colorSpace = THREE.NoColorSpace; // coverage, not colors
    texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.anisotropy = this.host.anisotropy();
    const { repeat, offset } = nodeUv(node.depth, node.ix, node.iy);
    texture.repeat.set(repeat, repeat);
    texture.offset.set(...offset);
    texture.needsUpdate = true;
    entry.texture = texture;
    entry.material = this.makeMaterial(texture);
    entry.state = "ready";
    this.version++;
  }

  private makeMaterial(texture: THREE.Texture) {
    const used = this.spare.pop();
    if (used) return Object.assign(used, { map: texture });
    return withStreets(this.host.material(texture), this.uniforms);
  }

  private disposeSpare() {
    for (const m of this.spare) m.dispose();
    this.spare = [];
  }

  /** drop the textures used least recently, beyond the budget (drawing one again takes the worker ≈ 1 ms) */
  evict() {
    const over = this.nodes.size - this.budget;
    if (over <= 0) return;
    const old = [...this.nodes.entries()].filter(([key, n]) => n.state === "ready" && !this.wanted.has(key)).sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    for (const [key] of old.slice(0, over)) this.drop(key);
  }

  private drop(key: string) {
    const n = this.nodes.get(key);
    if (!n) return;
    this.version++;
    this.nodes.delete(key);
    if (n.material) this.spare.push(n.material);
    n.texture?.dispose();
    (n.texture?.image as ImageBitmap | undefined)?.close();
  }

  /** put the street map on a ground tile; where it is not loaded yet, `base` (the land / sea material) shows */
  paint(g: Ground, base: THREE.Material) {
    const mesh = g.mesh!;
    const last = this.painted.get(mesh);
    if (last?.version === this.version && last.base === base) return;
    const material = (n: MapNode) => this.nodes.get(nodeKey(n))?.material ?? null;
    const ranges = drawRanges<THREE.Material>(g, g.flat ? FLAT_GRID : GRID, this.inner, material, base);
    const end = ranges[ranges.length - 1];
    const cells = end.start + end.count;
    const total = mesh.geometry.getIndex()!.count;
    // the skirts under the edges run around the whole tile
    if (total > cells) ranges.push({ start: cells, count: total - cells, material: material({ x: g.x, y: g.y, depth: 0, ix: 0, iy: 0 }) ?? base });
    const signature = ranges.map((r) => `${r.start}:${r.material.id}`).join();
    this.painted.set(mesh, { version: this.version, base, signature });
    if (last?.signature === signature) return;
    mesh.geometry.clearGroups();
    ranges.forEach((r, i) => mesh.geometry.addGroup(r.start, r.count, i));
    mesh.material = ranges.map((r) => r.material);
  }

  /** back to one material */
  unpaint(g: Ground, base: THREE.Material) {
    const mesh = g.mesh!;
    if (this.painted.delete(mesh)) mesh.geometry.clearGroups();
    mesh.material = base;
  }

  /** nodes the view needs and how many are there. What is missing while the server fails is left out: the map
   *  works without it, and the loading ring must not wait for it */
  progress() {
    let done = 0;
    let total = 0;
    for (const n of this.order) {
      const ready = this.nodes.get(nodeKey(n))?.state === "ready";
      if (!ready && (this.down || this.failed.has(tileOf(n)))) continue;
      total++;
      if (ready) done++;
    }
    return { done, total };
  }
}

/** Colors of the street map from what each texel covers (see basemapTile.ts). */
function withStreets<M extends THREE.Material>(material: M, uniforms: Record<string, { value: THREE.Color }>): M {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    const names = Object.keys(uniforms);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${names.map((n) => `uniform vec3 ${n};`).join("\n")}`)
      .replace(
        "#include <map_fragment>",
        `#ifdef USE_MAP
          vec3 cover = texture2D(map, vMapUv).rgb;
          vec3 street = mix(mix(uLand, uGreen, cover.g), uSea, cover.b);
          street = mix(street, uStreet, min(2.0 * cover.r, 1.0));
          diffuseColor.rgb *= mix(street, uRoad, max(2.0 * cover.r - 1.0, 0.0));
        #endif`,
      );
  };
  material.customProgramCacheKey = () => "map3d-streets";
  return material;
}
