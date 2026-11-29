// The first view of an embedded map: the host's ?lat&lng&distance, set by the embed gate (main.ts) before the
// map's modules load. areaStore starts there instead of at this browser's last view.

import type { LastView } from "@/state/lastView";
import { H_UNIT_M } from "@/three/tiles/geo";

export const embedStart: { view: LastView | null } = { view: null };

/** a lat / lng the map can show */
export const validLatLng = (lat: number, lng: number) => Math.abs(lat) <= 85 && Math.abs(lng) <= 180;

/** camera distance in meters (default 1000) -> scene units, within the camera's limits (lastView.ts) */
export const sceneDistance = (meters: unknown) => Math.min(5000, Math.max(20, (Number(meters) || 1000) / H_UNIT_M));

/** null when lat / lng are missing or out of range */
export function viewFromParams(p: URLSearchParams): LastView | null {
  const lat = Number(p.get("lat") ?? NaN);
  const lng = Number(p.get("lng") ?? NaN);
  if (!validLatLng(lat, lng)) return null;
  const d = sceneDistance(p.get("distance"));
  return { lat, lng, height: 0, offset: [0, d * 0.67, d * 0.74] };
}
