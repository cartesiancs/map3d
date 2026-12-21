// What the host draws on the map (packages/map3d `setOverlays`), checked before it reaches the scene. The parent
// is an allowed page, but its data still decides how much the map builds: bad entries are dropped and the
// counts are capped (OVERLAY_LIMITS), so a host bug cannot stall the map or fill the GPU.

import { OVERLAY_LIMITS } from "../../packages/map3d/src";
import { validLatLng } from "./view";

export type HostMarker = { id: string; lat: number; lng: number; color: string; shape: "dot" | "diamond"; size: number; ring: boolean; label: string };
export type HostPath = { id: string; points: [number, number][]; color: string; width: number; opacity: number };
export type HostArea = { id: string; lat: number; lng: number; radiusM: number; color: string; label: string };
export type HostOverlays = { markers: HostMarker[]; paths: HostPath[]; areas: HostArea[] };

export const EMPTY_OVERLAYS: HostOverlays = { markers: [], paths: [], areas: [] };

/** the largest area: a radio range, not a country (the scene covers a few km around the camera) */
const MAX_RADIUS_M = 100_000;

const COLOR = /^#[0-9a-fA-F]{6}$/;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const list = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);

function marker(v: unknown): HostMarker | null {
  if (!isObject(v) || !finite(v.lat) || !finite(v.lng) || !validLatLng(v.lat, v.lng)) return null;
  if (typeof v.color !== "string" || !COLOR.test(v.color)) return null;
  return {
    id: text(v.id, 64),
    lat: v.lat,
    lng: v.lng,
    color: v.color,
    shape: v.shape === "diamond" ? "diamond" : "dot",
    size: finite(v.size) ? clamp(v.size, 6, 32) : 14,
    ring: v.ring === true,
    label: text(v.label, OVERLAY_LIMITS.label),
  };
}

function path(v: unknown): HostPath | null {
  if (!isObject(v) || typeof v.color !== "string" || !COLOR.test(v.color)) return null;
  const points: [number, number][] = [];
  for (const p of list(v.points, OVERLAY_LIMITS.pathPoints)) {
    if (Array.isArray(p) && finite(p[0]) && finite(p[1]) && validLatLng(p[0], p[1])) points.push([p[0], p[1]]);
  }
  if (points.length < 2) return null;
  return {
    id: text(v.id, 64),
    points,
    color: v.color,
    width: finite(v.width) ? clamp(v.width, 1, 12) : 3,
    opacity: finite(v.opacity) ? clamp(v.opacity, 0, 1) : 0.6,
  };
}

function area(v: unknown): HostArea | null {
  if (!isObject(v) || !finite(v.lat) || !finite(v.lng) || !validLatLng(v.lat, v.lng)) return null;
  if (!finite(v.radiusM) || v.radiusM <= 0 || typeof v.color !== "string" || !COLOR.test(v.color)) return null;
  return {
    id: text(v.id, 64),
    lat: v.lat,
    lng: v.lng,
    radiusM: Math.min(v.radiusM, MAX_RADIUS_M),
    color: v.color,
    label: text(v.label, OVERLAY_LIMITS.label),
  };
}

const keep = <T>(items: unknown[], read: (v: unknown) => T | null) => items.map(read).filter((x): x is T => x !== null);

/** the host's overlays as the map draws them (anything that does not fit is left out) */
export function sanitizeOverlays(raw: unknown): HostOverlays {
  if (!isObject(raw)) return EMPTY_OVERLAYS;
  return {
    markers: keep(list(raw.markers, OVERLAY_LIMITS.markers), marker),
    paths: keep(list(raw.paths, OVERLAY_LIMITS.paths), path),
    areas: keep(list(raw.areas, OVERLAY_LIMITS.areas), area),
  };
}

/** "t,r,b,l" (the SDK's URL parameter) or a setInsets command -> px, each 0 to 400 */
export type HostInsets = { top: number; right: number; bottom: number; left: number };
export const NO_INSETS: HostInsets = { top: 0, right: 0, bottom: 0, left: 0 };
const inset = (v: unknown) => (finite(v) ? clamp(Math.round(v), 0, 400) : 0);

export function insetsFromParam(p: string | null): HostInsets {
  if (!p) return NO_INSETS;
  const [top, right, bottom, left] = p.split(",").map(Number);
  return { top: inset(top), right: inset(right), bottom: inset(bottom), left: inset(left) };
}

export function insetsFromCommand(c: unknown): HostInsets {
  if (!isObject(c)) return NO_INSETS;
  return { top: inset(c.top), right: inset(c.right), bottom: inset(c.bottom), left: inset(c.left) };
}
