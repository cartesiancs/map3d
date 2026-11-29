// map3d in another page: an iframe of map3d's embed.html, driven with postMessage. Works on web pages, web apps
// and Capacitor / Ionic apps. The map only loads where map3d lists the page (src/embed/clients.ts in map3d);
// anywhere else the `unauthorized` event fires.

export type Theme = "light" | "dark" | "system";

export type Options = {
  lat: number;
  lng: number;
  /** camera distance in meters (default 1000) */
  distance?: number;
  /** the key map3d gave this app (needed where the origin is shared, e.g. Capacitor) */
  key?: string;
  theme?: Theme;
  /** draw roads (off by default) */
  roads?: boolean;
  /** another map3d deployment's embed.html */
  src?: string;
};

export type Building = { id: number; tags: Record<string, string> };

export type Command =
  | { type: "flyTo"; lat: number; lng: number; distance?: number }
  | { type: "setTheme"; theme: Theme }
  | { type: "setRoads"; on: boolean };

export type Events = {
  ready: {};
  unauthorized: {};
  select: { building: Building | null };
  move: { lat: number; lng: number };
};

export type Map3D = ReturnType<typeof createMap3D>;

const SRC = "https://map.fleet.im/embed.html";

export function createMap3D(container: HTMLElement, { src = SRC, ...params }: Options) {
  const url = new URL(src);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, k === "roads" ? (v ? "1" : "0") : String(v));
  const iframe = document.createElement("iframe");
  iframe.src = url.href;
  iframe.title = "map3d";
  iframe.style.cssText = "border:0;width:100%;height:100%;display:block";

  const listeners = new Map<string, Set<(e: any) => void>>();
  const post = (m: Command | { type: "hello" }) => iframe.contentWindow?.postMessage({ map3d: 1, ...m }, url.origin);
  let markReady = () => {};
  const ready = new Promise<void>((resolve) => (markReady = resolve));
  // commands wait for the map: sent before it is up, they would be lost
  const command = (m: Command): void => void ready.then(() => post(m));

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
    flyTo: (lat: number, lng: number, distance?: number) => command({ type: "flyTo", lat, lng, distance }),
    setTheme: (theme: Theme) => command({ type: "setTheme", theme }),
    setRoads: (on: boolean) => command({ type: "setRoads", on }),
    /** returns a function that removes the listener */
    on<K extends keyof Events>(type: K, fn: (e: Events[K]) => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
      return (): void => void listeners.get(type)!.delete(fn);
    },
    destroy() {
      window.removeEventListener("message", onMessage);
      iframe.remove();
    },
  };
}
