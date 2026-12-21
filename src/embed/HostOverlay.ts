// What the host page draws on an embedded map (packages/map3d `setOverlays`): markers, paths (tracks) and areas
// (radio ranges). Like the review overlay (three/edit/ReviewOverlay.ts) it lives next to the tiles, never in
// tileManager.group (a rebase empties that), and is rebuilt on a change, a rebase, terrain on / off, and while
// part of it still waits for the ground under it.
//
// Paths and areas are drawn over everything (no depth test), as on a 2D map: a track behind a hill or a building
// stays readable. Markers and labels are DOM elements placed over the canvas each rendered frame: crisp at any
// pixel ratio, and a tap on one never reaches the building picker under it.

import * as THREE from "three";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import type { TileManager } from "@/three/tiles/TileManager";
import { H_UNIT_M, M_PER_DEG, toScene } from "@/three/tiles/geo";
import { EMPTY_OVERLAYS, HostArea, HostMarker, HostOverlays } from "./overlays";

/** drawn this far above the ground (scene units), so nothing flickers into it */
const LIFT = 1.5;
/** a path segment longer than this (scene units) is split, so the line follows the relief */
const STEP = 20;
/** splits of one segment, and vertices of one path, at most */
const MAX_SPLIT = 64;
const MAX_PATH_VERTICES = 20_000;
/** the area's disc (rings from the center out, segments around) and its edge line */
const AREA_RINGS = 16;
const AREA_SEGMENTS = 64;
const EDGE_SEGMENTS = 128;
/** dashes around an area's edge */
const EDGE_DASHES = 120;
/** fill alpha from the center to the edge, as Landlink's 2D map draws it */
const FILL_STOPS: [number, number][] = [
  [0, 0.18],
  [0.6, 0.09],
  [1, 0.03],
];
/** the fill fades out once the area is this many times wider than the view (everything in view is inside it) */
const FILL_FADE_END = 2;
/** a marker past the fog is still drawn this faintly: a far peer stays findable */
const FAR_MARKER_OPACITY = 0.4;
const ORDER = { area: 900, edge: 901, path: 902 };

const STYLE = `
.m3-host { position: fixed; inset: 0; z-index: 5; pointer-events: none; overflow: hidden; }
.m3-pin { position: absolute; left: 0; top: 0; will-change: transform; }
.m3-dot { position: absolute; left: 0; top: 0; border-radius: 9999px; pointer-events: auto; cursor: pointer;
  -webkit-tap-highlight-color: transparent; }
.m3-chip { position: absolute; left: 0; top: 0; white-space: nowrap; padding: 2px 8px; border-radius: 9999px;
  font: 500 11px/1.45 Pretendard, system-ui, -apple-system, sans-serif; color: var(--m3-text);
  background: var(--m3-floating); box-shadow: 0 1px 3px var(--m3-shadow-strong); }
.m3-pin .m3-label { display: none; }
.m3-pin.m3-open .m3-label { display: block; }
@media (hover: hover) { .m3-pin:hover .m3-label { display: block; } }
`;

type Pin = {
  key: string;
  lat: number;
  lng: number;
  root: HTMLDivElement;
  dot: HTMLDivElement | null;
  chip: HTMLDivElement;
  /** scene position for `originId` */
  x: number;
  z: number;
  originId: number;
};

type Fill = { material: THREE.MeshBasicMaterial; x: number; z: number; radius: number };

/** fill alpha at `t` (0: center, 1: edge) */
const fillAlpha = (t: number) => {
  for (let i = 1; i < FILL_STOPS.length; i++) {
    const [t1, a1] = FILL_STOPS[i];
    const [t0, a0] = FILL_STOPS[i - 1];
    if (t <= t1) return a0 + ((a1 - a0) * (t - t0)) / (t1 - t0);
  }
  return FILL_STOPS[FILL_STOPS.length - 1][1];
};

function disposeGroup(group: THREE.Group) {
  for (const o of [...group.children]) {
    group.remove(o);
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
    else mat?.dispose();
  }
}

export class HostOverlay {
  readonly group = new THREE.Group();
  /** markers and labels, over the canvas */
  readonly dom = document.createElement("div");
  private data: HostOverlays = EMPTY_OVERLAYS;
  private dirty = false;
  /** what the 3D part was built for; `pending`: vertices whose ground was not loaded yet */
  private built = { originId: -1, terrain: false, pending: 0, groundReady: -1 };
  private fills: Fill[] = [];
  private pins = new Map<string, Pin>();
  private open: Pin | null = null;
  private v = new THREE.Vector3();

  constructor(private tm: TileManager) {
    this.group.name = "host-overlay";
    this.dom.className = "m3-host";
    const style = document.createElement("style");
    style.textContent = STYLE;
    document.head.append(style);
    // a tap anywhere else closes the label a tap opened (as a 2D map's tooltip)
    document.addEventListener(
      "pointerdown",
      (e) => {
        if (this.open && !(e.target instanceof Element && e.target.closest(".m3-dot"))) this.setOpen(null);
      },
      true,
    );
  }

  /** replace everything drawn (a new frame is asked for) */
  set(data: HostOverlays) {
    this.data = data;
    this.dirty = true;
    this.syncPins();
    this.tm.onChange();
  }

  /** each rendered frame: rebuild the 3D part when needed, then place markers and labels */
  update(camera: THREE.Camera, width: number, height: number, fog: THREE.Fog | null) {
    const b = this.built;
    const groundReady = this.groundReady();
    const stale = b.originId !== this.tm.originId || b.terrain !== this.tm.terrain || (b.pending > 0 && b.groundReady !== groundReady);
    if (this.dirty || stale) {
      this.dirty = false;
      this.rebuild(groundReady);
    }
    this.fade(camera, width, height);
    this.place(camera, width, height, fog);
  }

  /** ground tiles loaded so far: when it changes, vertices that had no ground may have it now */
  private groundReady() {
    let n = 0;
    for (const g of this.tm.ground.values()) if (g.state === "ready") n++;
    return n;
  }

  private height(x: number, z: number, missing: { n: number }) {
    const h = this.tm.groundHeightAt(x, z);
    if (h === null) missing.n++;
    return (h ?? 0) + LIFT;
  }

  private rebuild(groundReady: number) {
    disposeGroup(this.group);
    this.fills = [];
    const missing = { n: 0 };
    for (const a of this.data.areas) this.addArea(a, missing);
    for (const p of this.data.paths) {
      const positions = this.drape(p.points, missing);
      const geometry = new LineGeometry();
      geometry.setPositions(positions);
      const material = new LineMaterial({
        color: new THREE.Color(p.color),
        linewidth: p.width,
        transparent: true,
        opacity: p.opacity,
        depthTest: false,
        depthWrite: false,
      });
      const line = new Line2(geometry, material);
      line.renderOrder = ORDER.path;
      line.frustumCulled = false;
      this.group.add(line);
    }
    this.built = { originId: this.tm.originId, terrain: this.tm.terrain, pending: missing.n, groundReady };
  }

  /** [lat, lng] points -> scene vertices on the ground, long segments split so the line follows the relief */
  private drape(points: [number, number][], missing: { n: number }): number[] {
    const o = this.tm.origin;
    const out: number[] = [];
    const push = (x: number, z: number) => out.push(x, this.height(x, z, missing), z);
    let px = 0;
    let pz = 0;
    points.forEach(([lat, lng], i) => {
      const [x, z] = toScene(o, lat, lng);
      if (i > 0 && out.length / 3 < MAX_PATH_VERTICES) {
        const n = Math.min(MAX_SPLIT, Math.floor(Math.hypot(x - px, z - pz) / STEP));
        for (let k = 1; k <= n; k++) push(px + ((x - px) * k) / (n + 1), pz + ((z - pz) * k) / (n + 1));
      }
      push(x, z);
      px = x;
      pz = z;
    });
    return out;
  }

  /** a disc on the ground, fading out toward its dashed edge */
  private addArea(a: HostArea, missing: { n: number }) {
    const [cx, cz] = toScene(this.tm.origin, a.lat, a.lng);
    const r = a.radiusM / H_UNIT_M;
    const count = 1 + AREA_RINGS * AREA_SEGMENTS;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 4);
    const put = (i: number, x: number, z: number, t: number) => {
      positions.set([x, this.height(x, z, missing), z], i * 3);
      colors.set([1, 1, 1, fillAlpha(t)], i * 4);
    };
    put(0, cx, cz, 0);
    for (let ring = 1; ring <= AREA_RINGS; ring++) {
      const t = ring / AREA_RINGS;
      for (let s = 0; s < AREA_SEGMENTS; s++) {
        const angle = (s / AREA_SEGMENTS) * Math.PI * 2;
        put(1 + (ring - 1) * AREA_SEGMENTS + s, cx + Math.cos(angle) * r * t, cz + Math.sin(angle) * r * t, t);
      }
    }
    const index: number[] = [];
    const at = (ring: number, s: number) => 1 + (ring - 1) * AREA_SEGMENTS + (s % AREA_SEGMENTS);
    for (let s = 0; s < AREA_SEGMENTS; s++) index.push(0, at(1, s + 1), at(1, s));
    for (let ring = 1; ring < AREA_RINGS; ring++) {
      for (let s = 0; s < AREA_SEGMENTS; s++) {
        const a0 = at(ring, s), a1 = at(ring, s + 1), b0 = at(ring + 1, s), b1 = at(ring + 1, s + 1);
        index.push(a0, a1, b1, a0, b1, b0);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    // white with alpha: the material's color tints it, the alpha makes the fade
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 4));
    geometry.setIndex(index);
    const material = new THREE.MeshBasicMaterial({
      color: new THREE.Color(a.color),
      vertexColors: true,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
    });
    const fill = new THREE.Mesh(geometry, material);
    fill.renderOrder = ORDER.area;
    fill.frustumCulled = false;
    this.group.add(fill);
    this.fills.push({ material, x: cx, z: cz, radius: r });

    const edge: number[] = [];
    for (let s = 0; s <= EDGE_SEGMENTS; s++) {
      const angle = (s / EDGE_SEGMENTS) * Math.PI * 2;
      const x = cx + Math.cos(angle) * r;
      const z = cz + Math.sin(angle) * r;
      edge.push(x, this.height(x, z, missing), z);
    }
    const dash = (2 * Math.PI * r) / EDGE_DASHES;
    const lineGeometry = new LineGeometry();
    lineGeometry.setPositions(edge);
    const line = new Line2(
      lineGeometry,
      new LineMaterial({
        color: new THREE.Color(a.color),
        linewidth: 1.5,
        transparent: true,
        opacity: 0.6,
        depthTest: false,
        depthWrite: false,
        dashed: true,
        dashSize: dash * 0.4,
        gapSize: dash * 0.6,
      }),
    );
    line.computeLineDistances();
    line.renderOrder = ORDER.edge;
    line.frustumCulled = false;
    this.group.add(line);
  }

  /** an area's fill fades out when the camera is well inside it, so it does not tint the whole view */
  private fade(camera: THREE.Camera, width: number, height: number) {
    const fov = camera instanceof THREE.PerspectiveCamera ? camera.fov : 60;
    const aspect = height > 0 ? width / height : 1;
    for (const f of this.fills) {
      const d = this.v.set(f.x, this.tm.groundHeightAt(f.x, f.z) ?? 0, f.z).distanceTo(camera.position);
      const halfDiagonal = Math.max(1, d * Math.tan((fov * Math.PI) / 360) * Math.hypot(1, aspect));
      const ratio = f.radius / halfDiagonal;
      f.material.opacity = Math.min(1, Math.max(0, (FILL_FADE_END - ratio) / (FILL_FADE_END - 1)));
    }
  }

  /** markers (dot + label shown on tap / hover) and area labels (always shown), by a stable key */
  private syncPins() {
    const seen = new Set<string>();
    const unique = (base: string, i: number) => (base && !seen.has(base) ? base : `${base}#${i}`);
    this.data.markers.forEach((m, i) => {
      const key = unique(`m:${m.id}`, i);
      seen.add(key);
      this.marker(this.pin(key, m.lat, m.lng, true), m);
    });
    this.data.areas.forEach((a, i) => {
      if (!a.label) return;
      const key = unique(`a:${a.id}`, i);
      seen.add(key);
      const pin = this.pin(key, a.lat + a.radiusM / M_PER_DEG, a.lng, false);
      pin.chip.textContent = a.label;
      pin.chip.style.transform = "translate(-50%, -50%)";
    });
    for (const [key, pin] of this.pins) {
      if (seen.has(key)) continue;
      if (this.open === pin) this.open = null;
      pin.root.remove();
      this.pins.delete(key);
    }
    // later entries draw on top (the host sends its own position last): keep the DOM in the data's order, moving
    // nodes only when it differs (a moved node loses its hover)
    const order = [...seen].map((key) => this.pins.get(key)!.root);
    if (order.some((el, i) => this.dom.children[i] !== el)) this.dom.append(...order);
  }

  private pin(key: string, lat: number, lng: number, marker: boolean): Pin {
    let pin = this.pins.get(key);
    if (!pin) {
      const root = document.createElement("div");
      root.className = "m3-pin";
      const chip = document.createElement("div");
      chip.className = marker ? "m3-chip m3-label" : "m3-chip";
      let dot: HTMLDivElement | null = null;
      if (marker) {
        dot = document.createElement("div");
        dot.className = "m3-dot";
        dot.addEventListener("click", () => this.setOpen(this.open === pin ? null : pin!));
        root.append(dot);
      }
      root.append(chip);
      this.dom.append(root);
      pin = { key, lat, lng, root, dot, chip, x: 0, z: 0, originId: -1 };
      this.pins.set(key, pin);
    }
    if (pin.lat !== lat || pin.lng !== lng) {
      pin.lat = lat;
      pin.lng = lng;
      pin.originId = -1;
    }
    return pin;
  }

  /** the dot as Landlink's 2D map draws it: a round dot with a halo (wider for the viewer), or a diamond */
  private marker(pin: Pin, m: HostMarker) {
    const s = pin.dot!.style;
    const halo = m.ring ? 4 : 2;
    s.width = s.height = `${m.size}px`;
    s.background = m.color;
    s.borderRadius = m.shape === "diamond" ? "0" : "9999px";
    s.transform = `translate(-50%, -50%)${m.shape === "diamond" ? " rotate(45deg)" : ""}`;
    s.boxShadow = `0 0 0 ${halo}px rgba(255,255,255,${m.ring ? 0.15 : 0.25}), 0 0 0 1px rgba(0,0,0,0.4)`;
    pin.chip.textContent = m.label;
    pin.chip.style.transform = `translate(-50%, calc(-100% - ${m.size / 2 + 6}px))`;
    pin.chip.style.visibility = m.label ? "" : "hidden";
  }

  private setOpen(pin: Pin | null) {
    this.open?.root.classList.remove("m3-open");
    this.open = pin;
    pin?.root.classList.add("m3-open");
  }

  /** project every pin onto the canvas; behind the camera or far off screen it is hidden */
  private place(camera: THREE.Camera, width: number, height: number, fog: THREE.Fog | null) {
    const o = this.tm.origin;
    const missing = { n: 0 };
    for (const pin of this.pins.values()) {
      if (pin.originId !== this.tm.originId) {
        [pin.x, pin.z] = toScene(o, pin.lat, pin.lng);
        pin.originId = this.tm.originId;
      }
      const p = this.v.set(pin.x, this.height(pin.x, pin.z, missing), pin.z);
      const distance = p.distanceTo(camera.position);
      p.project(camera);
      const shown = p.z > -1 && p.z < 1 && Math.abs(p.x) < 1.5 && Math.abs(p.y) < 1.5;
      pin.root.style.display = shown ? "" : "none";
      if (!shown) continue;
      const x = ((p.x + 1) / 2) * width;
      const y = ((1 - p.y) / 2) * height;
      pin.root.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
      let opacity = 1;
      if (fog && distance > fog.near) {
        const t = Math.min(1, (distance - fog.near) / Math.max(1, fog.far - fog.near));
        opacity = 1 - t * (1 - FAR_MARKER_OPACITY);
      }
      pin.root.style.opacity = opacity.toFixed(2);
    }
  }
}
