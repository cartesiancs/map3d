import { describe, expect, it } from "vitest";
import { MAX_DEPTH, MapNode, NODE_SIZE, drawRanges, mortonCells, nodeKey, nodeRange, nodeUv, selectNodes } from "./basemapLod";
import { GRID, buildGroundMesh, sampleGrid } from "./terrain";
import { makeOrigin, tileXfToLng, tileYfToLat, toScene } from "./geo";

const TILE = { x: 6985, y: 3172 }; // Seoul
const origin = makeOrigin(37.64, 126.99);
const heights = Float32Array.from({ length: (GRID + 1) ** 2 }, (_, i) => 50 + 40 * Math.sin(i * 0.37) + (i % 7));
const grid = { ...TILE, heights };
const relief = buildGroundMesh(grid, TILE.x, TILE.y, origin);
const flat = buildGroundMesh(null, TILE.x, TILE.y, origin);

describe("ground mesh in Morton order", () => {
  it("visits every cell once", () => {
    const seen = new Set(mortonCells(GRID).map(([i, j]) => j * GRID + i));
    expect(seen.size).toBe(GRID * GRID);
  });

  it("has the triangles of the row by row mesh, unchanged", () => {
    const W = GRID + 1;
    const want = new Set<string>();
    for (let j = 0; j < GRID; j++)
      for (let i = 0; i < GRID; i++) {
        const a = j * W + i;
        want.add([a, a + W, a + 1].join()).add([a + 1, a + W, a + W + 1].join());
      }
    const got = new Set<string>();
    for (let k = 0; k < GRID * GRID * 6; k += 3) got.add([...relief.index.subarray(k, k + 3)].join());
    expect(got).toEqual(want);
  });

  it("sampleGrid still gives the height of the drawn mesh at every vertex", () => {
    for (let v = 0; v < (GRID + 1) ** 2; v += 13) {
      const [x, y, z] = relief.positions.subarray(v * 3, v * 3 + 3);
      expect(sampleGrid(grid, origin, x, z)).toBeCloseTo(y, 1);
    }
  });

  for (const [name, mesh, G] of [["relief", relief, GRID], ["flat", flat, 32]] as const) {
    it(`a node's index range covers exactly its part of the tile (${name})`, () => {
      for (const [depth, ix, iy] of [[0, 0, 0], [1, 1, 0], [2, 1, 3], [3, 6, 2], [MAX_DEPTH, 17, 30]]) {
        const n = 2 ** depth;
        const { start, count } = nodeRange(depth, ix, iy, G);
        let u0 = 1, u1 = 0, v0 = 1, v1 = 0, area = 0;
        for (let k = start; k < start + count; k += 3) {
          const [a, b, c] = [0, 1, 2].map((q) => [mesh.uvs[2 * mesh.index[k + q]], mesh.uvs[2 * mesh.index[k + q] + 1]]);
          [u0, u1] = [Math.min(u0, a[0], b[0], c[0]), Math.max(u1, a[0], b[0], c[0])];
          [v0, v1] = [Math.min(v0, a[1], b[1], c[1]), Math.max(v1, a[1], b[1], c[1])];
          area += Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
        }
        expect([u0, u1, v0, v1]).toEqual([ix / n, (ix + 1) / n, iy / n, (iy + 1) / n]);
        expect(area).toBeCloseTo(1 / n ** 2, 6);
      }
    });
  }

  it("positions follow the tile's longitudes and latitudes", () => {
    const [x, z] = toScene(origin, tileYfToLat(TILE.y, 13), tileXfToLng(TILE.x, 13));
    expect(relief.positions[0]).toBeCloseTo(x, 1);
    expect(relief.positions[2]).toBeCloseTo(z, 1);
  });
});

describe("node textures", () => {
  it("map the node's edges onto the centers of the first and last texel", () => {
    const { repeat, offset } = nodeUv(3, 5, 2);
    const at = (t: number, k: number) => (t * repeat + offset[k]) * NODE_SIZE - 0.5; // texel index
    expect(at(5 / 8, 0)).toBeCloseTo(0, 6);
    expect(at(6 / 8, 0)).toBeCloseTo(NODE_SIZE - 1, 6);
    expect(at(2 / 8, 1)).toBeCloseTo(0, 6);
    expect(at(3 / 8, 1)).toBeCloseTo(NODE_SIZE - 1, 6);
  });
});

/** share of the tile a node covers */
const share = (n: MapNode) => 1 / 4 ** n.depth;

describe("node selection", () => {
  const roots = [TILE, { x: TILE.x + 1, y: TILE.y }];

  it("keeps whole tiles when their texels are small enough", () => {
    const s = selectNodes(roots, 96, () => 0.5);
    expect(s.leaves.map((n) => n.depth)).toEqual([0, 0]);
    expect(s.inner).toEqual([]);
  });

  it("splits towards the camera, covers every tile once and stays in the budget", () => {
    for (const budget of [24, 48, 96]) {
      // the camera stands over the north-west corner of the first tile
      const size = (n: MapNode) => {
        const w = 1 / 2 ** n.depth;
        return (w * 60) / Math.max(0.02, Math.hypot(n.x - TILE.x + n.ix * w, n.iy * w));
      };
      const s = selectNodes(roots, budget, size);
      expect(s.leaves.length + s.inner.length).toBeLessThanOrEqual(budget);
      for (const r of roots) expect(s.leaves.filter((n) => n.x === r.x).reduce((a, n) => a + share(n), 0)).toBe(1);
      const deepest = s.leaves.reduce((a, n) => (n.depth > a.depth ? n : a));
      expect([deepest.x, deepest.ix, deepest.iy]).toEqual([TILE.x, 0, 0]);
      expect(Math.max(...s.leaves.map((n) => n.depth))).toBeLessThanOrEqual(MAX_DEPTH);
    }
  });

  it("drops the last tiles rather than going over the budget", () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ x: i, y: 0 }));
    expect(selectNodes(many, 24, () => 9).leaves.length).toBe(24);
  });
});

describe("draw ranges", () => {
  const inner = new Set([nodeKey({ ...TILE, depth: 0, ix: 0, iy: 0 }), nodeKey({ ...TILE, depth: 1, ix: 1, iy: 1 })]);
  const total = GRID * GRID * 6;
  const covered = (r: { start: number; count: number }[]) => {
    let at = 0;
    for (const { start, count } of r) {
      expect(start).toBe(at);
      at += count;
    }
    return at;
  };

  it("is one range in the fallback material while nothing is loaded", () => {
    expect(drawRanges(TILE, GRID, inner, () => null, "land")).toEqual([{ start: 0, count: total, material: "land" }]);
  });

  it("uses the nearest loaded ancestor for missing nodes, without holes or overlaps", () => {
    const ready: Record<string, string> = {
      [nodeKey({ ...TILE, depth: 0, ix: 0, iy: 0 })]: "root",
      [nodeKey({ ...TILE, depth: 1, ix: 1, iy: 0 })]: "ne",
      [nodeKey({ ...TILE, depth: 2, ix: 3, iy: 3 })]: "corner",
    };
    const r = drawRanges<string>(TILE, GRID, inner, (n) => ready[nodeKey(n)] ?? null, "land");
    expect(covered(r)).toBe(total);
    expect(r.map((x) => x.material)).toEqual(["root", "ne", "root", "corner"]);
  });
});
