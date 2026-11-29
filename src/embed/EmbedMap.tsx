// The embedded map (loaded by main.ts once the parent is allowed): the 3D view and the license credits, no
// account, editing or panels. Commands come from the parent, events go to it (packages/map3d), both only with
// the parent's checked origin.

import { css } from "@emotion/react";
import { createRoot } from "react-dom/client";
import "../index.css";
import type { Command } from "../../packages/map3d/src";
import { Space, goToPlace } from "@/three/Space";
import { Credits } from "@/components/ui/Credits";
import { useViewStore } from "@/state/viewStore";
import { useAreaStore } from "@/state/areaStore";
import { ThemeChoice, useThemeStore } from "@/state/theme";
import { sceneDistance, validLatLng } from "./view";

const THEMES: unknown[] = ["light", "dark", "system"];
/** a host flying around in a loop loads new tiles each time: at most one flight per second */
const FLY_INTERVAL_MS = 1000;

export function mount(origin: string, params: URLSearchParams) {
  const send = (type: string, data: object = {}) => window.parent.postMessage({ map3d: 1, type, ...data }, origin);

  let lastFly = -Infinity;
  const run = (c: Command) => {
    if (c.type === "flyTo") {
      const lat = Number(c.lat ?? NaN), lng = Number(c.lng ?? NaN);
      if (!validLatLng(lat, lng) || performance.now() - lastFly < FLY_INTERVAL_MS) return;
      lastFly = performance.now();
      goToPlace(lat, lng, sceneDistance(c.distance));
    } else if (c.type === "setTheme" && THEMES.includes(c.theme)) useThemeStore.getState().setChoice(c.theme as ThemeChoice);
    else if (c.type === "setRoads") useViewStore.getState().setShowRoads(!!c.on);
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

  const theme = params.get("theme");
  if (theme) run({ type: "setTheme", theme: theme as ThemeChoice });
  useViewStore.getState().setShowRoads(params.get("roads") === "1");

  createRoot(document.getElementById("root")!).render(
    <div css={css({ position: "fixed", inset: 0 })}>
      <Space />
      <Credits />
    </div>,
  );
  send("ready");
}
