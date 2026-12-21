// The embedded map (loaded by main.ts once the parent is allowed): the 3D view, the host's overlays and the
// license credits, no account, editing or panels. Commands come from the parent, events go to it
// (packages/map3d), both only with the parent's checked origin.

import { css } from "@emotion/react";
import { createRoot } from "react-dom/client";
import "../index.css";
import type { Command } from "../../packages/map3d/src";
import { Space, goToPlace, tileManager } from "@/three/Space";
import { Credits } from "@/components/ui/Credits";
import { useViewStore } from "@/state/viewStore";
import { useAreaStore } from "@/state/areaStore";
import { useEmbedStore } from "@/state/embedStore";
import { ThemeChoice, useThemeStore } from "@/state/theme";
import { sceneDistance, validLatLng } from "./view";
import { insetsFromCommand, insetsFromParam, sanitizeOverlays } from "./overlays";
import { HostOverlay } from "./HostOverlay";
import { HostLayer } from "./HostLayer";

const THEMES: unknown[] = ["light", "dark", "system"];
/** a host flying around in a loop loads new tiles each time: at most one flight per second (the latest waits) */
const FLY_INTERVAL_MS = 1000;
/** `input` events: the host only needs to know the user took over, not every move */
const INPUT_INTERVAL_MS = 500;

/**
 * Ground layers set by the host. Written to the store directly: the store's setters also save the choice for
 * the map3d app (localStorage), which an embedding page must not change.
 */
function setGround(g: { terrain?: unknown; groundMap?: unknown; streetMap?: unknown }) {
  const next: { terrain?: boolean; groundMap?: boolean; streetMap?: boolean } = {};
  for (const k of ["terrain", "groundMap", "streetMap"] as const) if (typeof g[k] === "boolean") next[k] = g[k];
  useViewStore.setState(next);
}

export function mount(origin: string, params: URLSearchParams) {
  const send = (type: string, data: object = {}) => window.parent.postMessage({ map3d: 1, type, ...data }, origin);

  let lastFly = -Infinity;
  let flyTimer: number | null = null;
  let nextFly: { lat: number; lng: number; distance: number } | null = null;
  const fly = () => {
    flyTimer = null;
    if (!nextFly) return;
    lastFly = performance.now();
    goToPlace(nextFly.lat, nextFly.lng, nextFly.distance);
    nextFly = null;
  };

  const run = (c: Command) => {
    if (c.type === "flyTo") {
      const lat = Number(c.lat ?? NaN), lng = Number(c.lng ?? NaN);
      if (!validLatLng(lat, lng)) return;
      nextFly = { lat, lng, distance: sceneDistance(c.distance) };
      const wait = FLY_INTERVAL_MS - (performance.now() - lastFly);
      if (wait <= 0) fly();
      else flyTimer ??= window.setTimeout(fly, wait);
    } else if (c.type === "setTheme" && THEMES.includes(c.theme)) useThemeStore.getState().setChoice(c.theme as ThemeChoice);
    else if (c.type === "setRoads") useViewStore.getState().setShowRoads(!!c.on);
    else if (c.type === "setGround") setGround(c);
    else if (c.type === "setInsets") useEmbedStore.setState({ insets: insetsFromCommand(c) });
    else if (c.type === "setOverlays") useEmbedStore.setState({ overlays: sanitizeOverlays(c.overlays) });
  };
  window.addEventListener("message", (e) => {
    if (e.source === window.parent && e.origin === origin && e.data?.map3d === 1) run(e.data);
  });

  useViewStore.subscribe((s, prev) => {
    if (s.selected !== prev.selected) send("select", { building: s.selected && { id: s.selected.id, tags: s.selected.tags } });
  });
  useAreaStore.subscribe((s, prev) => {
    if (s.center !== prev.center) send("move", s.center);
  });

  // the user took the map over (the host stops moving it, e.g. following a position)
  let lastInput = -Infinity;
  const onInput = () => {
    if (performance.now() - lastInput < INPUT_INTERVAL_MS) return;
    lastInput = performance.now();
    send("input");
  };
  for (const type of ["pointerdown", "wheel", "keydown"]) window.addEventListener(type, onInput, { capture: true, passive: true });

  const theme = params.get("theme");
  if (theme) run({ type: "setTheme", theme: theme as ThemeChoice });
  useViewStore.getState().setShowRoads(params.get("roads") === "1");
  // every ground layer is on unless the host turns it off (before the first frame: no tiles of the wrong kind)
  const on = (k: string) => params.get(k) !== "0";
  setGround({ terrain: on("terrain"), groundMap: on("groundMap"), streetMap: on("streetMap") });
  useEmbedStore.setState({ insets: insetsFromParam(params.get("insets")) });

  const overlay = new HostOverlay(tileManager);
  createRoot(document.getElementById("root")!).render(
    <div css={css({ position: "fixed", inset: 0 })}>
      <Space>
        <HostLayer overlay={overlay} />
      </Space>
      <Credits foldable />
    </div>,
  );
  document.body.append(overlay.dom);
  send("ready");
}
