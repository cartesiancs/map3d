import { describe, expect, it } from "vitest";
import { OVERLAY_LIMITS } from "../../packages/map3d/src";
import { EMPTY_OVERLAYS, insetsFromCommand, insetsFromParam, sanitizeOverlays } from "./overlays";

const marker = (over: object = {}) => ({ id: "a", lat: 37.5, lng: 127, color: "#3b82f6", ...over });

describe("sanitizeOverlays", () => {
  it("keeps valid entries and fills in defaults", () => {
    const o = sanitizeOverlays({
      markers: [marker({ label: "Phone", ring: true })],
      paths: [{ id: "p", points: [[37.5, 127], [37.51, 127.01]], color: "#f59e0b" }],
      areas: [{ id: "c", lat: 37.5, lng: 127, radiusM: 2000, color: "#3b82f6", label: "~2 km" }],
    });
    expect(o.markers).toEqual([{ id: "a", lat: 37.5, lng: 127, color: "#3b82f6", shape: "dot", size: 14, ring: true, label: "Phone" }]);
    expect(o.paths).toEqual([{ id: "p", points: [[37.5, 127], [37.51, 127.01]], color: "#f59e0b", width: 3, opacity: 0.6 }]);
    expect(o.areas).toEqual([{ id: "c", lat: 37.5, lng: 127, radiusM: 2000, color: "#3b82f6", label: "~2 km" }]);
  });

  it("drops entries with bad coordinates or colors", () => {
    const o = sanitizeOverlays({
      markers: [marker({ lat: 91 }), marker({ lng: Number.NaN }), marker({ color: "red" }), marker({ color: "#12345" }), "x", null],
      paths: [{ points: [[37.5, 127]], color: "#ffffff" }, { points: [[37.5, 127], [99, 0]], color: "#ffffff" }],
      areas: [{ lat: 37.5, lng: 127, radiusM: 0, color: "#ffffff" }, { lat: 37.5, lng: 127, radiusM: -5, color: "#ffffff" }],
    });
    expect(o).toEqual(EMPTY_OVERLAYS);
  });

  it("caps counts, sizes and label length", () => {
    const o = sanitizeOverlays({
      markers: Array.from({ length: OVERLAY_LIMITS.markers + 10 }, (_, i) => marker({ id: String(i), size: 999, label: "x".repeat(200) })),
      paths: [{ points: Array.from({ length: OVERLAY_LIMITS.pathPoints + 50 }, (_, i) => [37 + i * 1e-5, 127]), color: "#ffffff", width: 100, opacity: 3 }],
      areas: [{ lat: 37.5, lng: 127, radiusM: 1e9, color: "#ffffff" }],
    });
    expect(o.markers).toHaveLength(OVERLAY_LIMITS.markers);
    expect(o.markers[0].size).toBe(32);
    expect(o.markers[0].label).toHaveLength(OVERLAY_LIMITS.label);
    expect(o.paths[0].points).toHaveLength(OVERLAY_LIMITS.pathPoints);
    expect(o.paths[0].width).toBe(12);
    expect(o.paths[0].opacity).toBe(1);
    expect(o.areas[0].radiusM).toBe(100_000);
  });

  it("treats anything that is not an object as nothing", () => {
    expect(sanitizeOverlays(undefined)).toEqual(EMPTY_OVERLAYS);
    expect(sanitizeOverlays("markers")).toEqual(EMPTY_OVERLAYS);
    expect(sanitizeOverlays({ markers: "x" })).toEqual(EMPTY_OVERLAYS);
  });
});

describe("insets", () => {
  it("reads the URL parameter (top, right, bottom, left)", () => {
    expect(insetsFromParam("0,0,84,40")).toEqual({ top: 0, right: 0, bottom: 84, left: 40 });
    expect(insetsFromParam(null)).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    expect(insetsFromParam("x,-5,9999")).toEqual({ top: 0, right: 0, bottom: 400, left: 0 });
  });

  it("reads a setInsets command, rounding to whole pixels", () => {
    expect(insetsFromCommand({ type: "setInsets", bottom: 83.6 })).toEqual({ top: 0, right: 0, bottom: 84, left: 0 });
    expect(insetsFromCommand(null)).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  });
});
