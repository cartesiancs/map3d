// map3d in another page: an iframe of map3d's embed.html, driven with postMessage. Works on web pages, web apps
// and Capacitor / Ionic apps. The map only loads where map3d lists the page (src/embed/clients.ts in map3d);
// anywhere else the `unauthorized` event fires.
//
// The protocol only grows: an app store build keeps the SDK it shipped with while the embed page moves on, so a
// new field is optional and the embed ignores commands it does not know.

export type Theme = "light" | "dark" | "system";

/** Ground layers. Each one is on unless it is set to false. */
export type Ground = {
  /** terrain relief under the city */
  terrain?: boolean;
  /** land / sea colors on the ground */
  groundMap?: boolean;
  /** streets, parks and water on the ground (OpenFreeMap) */
  streetMap?: boolean;
};

/** Pixels along the map's edges that the host's own UI covers (a bottom bar, a resize handle). The map's
 *  credits and loading ring stay clear of them. */
export type Insets = { top?: number; right?: number; bottom?: number; left?: number };

export type Options = Ground & {
  lat: number;
  lng: number;
  /** camera distance in meters (default 1000) */
  distance?: number;
  /** the key map3d gave this app (needed where the origin is shared, e.g. Capacitor) */
  key?: string;
  theme?: Theme;
  /** draw roads (off by default). Roads are read from an archive the CDN cannot cache, so every road tile is a
   *  billed read: leave them off unless the app needs them. */
  roads?: boolean;
  insets?: Insets;
  /** another map3d deployment's embed page */
  src?: string;
};

/** A point on the ground, drawn over everything else. `label` shows on tap or hover. */
export type Marker = {
  id: string;
  lat: number;
  lng: number;
  /** #rrggbb */
  color: string;
  shape?: "dot" | "diamond";
  /** px (default 14) */
  size?: number;
  /** a wider halo, for the viewer's own position */
  ring?: boolean;
  label?: string;
};

/** A line along the ground (a track). Points are [lat, lng]. */
export type Path = {
  id: string;
  points: [number, number][];
  /** #rrggbb */
  color: string;
  /** px (default 3) */
  width?: number;
  /** 0 to 1 (default 0.6) */
  opacity?: number;
};

/** A circle on the ground that fades out toward its dashed edge (a radio range). `label` sits on its north edge. */
export type Area = {
  id: string;
  lat: number;
  lng: number;
  radiusM: number;
  /** #rrggbb */
  color: string;
  label?: string;
};

/** Everything the host draws on the map. Each setOverlays replaces the whole set. */
export type Overlays = { markers?: Marker[]; paths?: Path[]; areas?: Area[] };

/** what the map draws at most; anything past these is dropped */
export const OVERLAY_LIMITS = { markers: 500, paths: 20, pathPoints: 2000, areas: 20, label: 64 } as const;

export type Building = { id: number; tags: Record<string, string> };

export type Command =
  | { type: "flyTo"; lat: number; lng: number; distance?: number }
  | { type: "setTheme"; theme: Theme }
  | { type: "setRoads"; on: boolean }
  | ({ type: "setGround" } & Ground)
  | ({ type: "setInsets" } & Insets)
  | { type: "setOverlays"; overlays: Overlays };

export type Events = {
  ready: {};
  unauthorized: {};
  /** the map cannot run here: "webgl" when the browser has no WebGL2 */
  error: { reason: "webgl" };
  /** the user started to move the map (touch, mouse, wheel or keys), at most twice a second */
  input: {};
  select: { building: Building | null };
  move: { lat: number; lng: number };
};

export type Map3D = ReturnType<typeof createMap3D>;

const SRC = "https://map.fleet.im/embed";

const insetsParam = (i: Insets) => [i.top, i.right, i.bottom, i.left].map((n) => Math.round(n ?? 0)).join(",");

export function createMap3D(container: HTMLElement, { src = SRC, ...params }: Options) {
  const url = new URL(src);
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined) continue;
    url.searchParams.set(k, k === "insets" ? insetsParam(v as Insets) : typeof v === "boolean" ? (v ? "1" : "0") : String(v));
  }
  const iframe = document.createElement("iframe");
  iframe.src = url.href;
  iframe.title = "map3d";
  iframe.style.cssText = "border:0;width:100%;height:100%;display:block";

  const listeners = new Map<string, Set<(e: unknown) => void>>();
  const post = (m: Command | { type: "hello" }) => iframe.contentWindow?.postMessage({ map3d: 1, ...m }, url.origin);
  let markReady = () => {};
  const ready = new Promise<void>((resolve) => (markReady = resolve));
  // commands wait for the map: sent before it is up, they would be lost
  const command = (m: Command): void => void ready.then(() => post(m));

  // overlays can change many times a second (live positions): only the latest set is sent, once per task
  let overlays: Overlays = {};
  let overlaysQueued = false;
  const sendOverlays = () => {
    overlaysQueued = false;
    post({ type: "setOverlays", overlays });
  };

  const onMessage = (e: MessageEvent) => {
    if (e.source !== iframe.contentWindow || e.origin !== url.origin || e.data?.map3d !== 1) return;
    if (e.data.type === "ready") markReady();
    listeners.get(e.data.type)?.forEach((fn) => fn(e.data));
  };
  window.addEventListener("message", onMessage);
  // tells the map who embeds it (the browser fills in our origin, which the map checks)
  iframe.addEventListener("load", () => post({ type: "hello" }));
  container.append(iframe);

  return {
    iframe,
    /** at most one flight per second: a newer one waits for the second to pass, an older waiting one is dropped */
    flyTo: (lat: number, lng: number, distance?: number) => command({ type: "flyTo", lat, lng, distance }),
    setTheme: (theme: Theme) => command({ type: "setTheme", theme }),
    setRoads: (on: boolean) => command({ type: "setRoads", on }),
    /** only the layers given change */
    setGround: (ground: Ground) => command({ type: "setGround", ...ground }),
    setInsets: (insets: Insets) => command({ type: "setInsets", ...insets }),
    /** replaces everything drawn by the host */
    setOverlays(next: Overlays) {
      overlays = next;
      if (overlaysQueued) return;
      overlaysQueued = true;
      void ready.then(sendOverlays);
    },
    /** returns a function that removes the listener */
    on<K extends keyof Events>(type: K, fn: (e: Events[K]) => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      const f = fn as (e: unknown) => void;
      listeners.get(type)!.add(f);
      return (): void => void listeners.get(type)!.delete(f);
    },
    destroy() {
      window.removeEventListener("message", onMessage);
      listeners.clear();
      iframe.remove();
    },
  };
}
