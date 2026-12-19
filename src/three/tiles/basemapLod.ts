// Street map levels of detail: pure functions, no three.js and no canvas (tested in basemapLod.test.ts).
//
// A z13 ground tile is split into a quadtree: depth 0 is the whole tile (z13), depth 5 one 32nd of it (z18).
// Each node has its own texture, and is drawn on the triangles of the ground mesh it covers: the mesh cells are
// stored in Morton (Z) order (terrain.ts), so the cells of any node are one contiguous part of the index buffer.

/** deepest node below its z13 ground tile (z18). The ground grids (64 and 32 cells) are multiples of 2^5 */
export const MAX_DEPTH = 5;
/** texels per node side. Texel i is centered at i / (SIZE − 1) across the node, as in water.ts: the first and
 *  last texels sit on the node's edges, so neighbours store the same values there and no seam shows */
export const NODE_SIZE = 512;

/** node `ix`, `iy` (from the west, from the north) of 2^depth × 2^depth in ground tile x / y (z13) */
export type MapNode = { x: number; y: number; depth: number; ix: number; iy: number };

export const tileOf = (n: { x: number; y: number }) => `${n.x}/${n.y}`;
export const nodeKey = (n: MapNode) => `${n.x}/${n.y}/${n.depth}/${n.ix}/${n.iy}`;

/** Morton code: the bits of x and y interleaved (x lowest) */
export function morton(x: number, y: number) {
  let m = 0;
  for (let b = 0; b < 10; b++) m |= (((x >> b) & 1) << (2 * b)) | (((y >> b) & 1) << (2 * b + 1));
  return m;
}

/** cells of a grid × grid mesh in Morton order, as [i, j] (column, row); grid is a power of two */
export function mortonCells(grid: number): [number, number][] {
  const cells: [number, number][] = new Array(grid * grid);
  for (let j = 0; j < grid; j++) for (let i = 0; i < grid; i++) cells[morton(i, j)] = [i, j];
  return cells;
}

/** part of the index buffer (6 indices per cell) that draws a node */
export function nodeRange(depth: number, ix: number, iy: number, grid: number) {
  const count = (grid >> depth) ** 2 * 6;
  return { start: morton(ix, iy) * count, count };
}

/** uv of the ground tile (0…1, v from the north) → uv in the node's texture: uv × repeat + offset */
export function nodeUv(depth: number, ix: number, iy: number) {
  const k = (NODE_SIZE - 1) / NODE_SIZE;
  return { repeat: 2 ** depth * k, offset: [0.5 / NODE_SIZE - ix * k, 0.5 / NODE_SIZE - iy * k] as [number, number] };
}

export type Selection = {
  /** nodes to draw (they cover every root exactly once) */
  leaves: MapNode[];
  /** nodes that were split */
  inner: MapNode[];
};

/**
 * Which nodes to draw: starting from whole ground tiles (`roots`, most important first), the node whose texels
 * look largest on screen is split again and again, until every texel is at most one pixel or `budget` textures
 * are in use. `texelPixels` gives the size of a node's texel in screen pixels where it is nearest to the camera.
 * A split node keeps its texture (shown until its children have theirs), so it counts too.
 */
export function selectNodes(roots: { x: number; y: number }[], budget: number, texelPixels: (n: MapNode) => number): Selection {
  type Entry = { node: MapNode; size: number };
  const open: Entry[] = [];
  const leaves: MapNode[] = [];
  const inner: MapNode[] = [];
  const add = (node: MapNode) => {
    const size = node.depth < MAX_DEPTH ? texelPixels(node) : 0;
    if (size > 1) open.push({ node, size });
    else leaves.push(node);
  };
  let used = 0;
  for (const r of roots) {
    if (used >= budget) break;
    used++;
    add({ x: r.x, y: r.y, depth: 0, ix: 0, iy: 0 });
  }
  while (open.length && used + 4 <= budget) {
    let best = 0;
    for (let i = 1; i < open.length; i++) if (open[i].size > open[best].size) best = i;
    const { node } = open[best];
    open[best] = open[open.length - 1];
    open.pop();
    inner.push(node);
    used += 4;
    for (let k = 0; k < 4; k++) add({ x: node.x, y: node.y, depth: node.depth + 1, ix: node.ix * 2 + (k & 1), iy: node.iy * 2 + (k >> 1) });
  }
  for (const e of open) leaves.push(e.node);
  return { leaves, inner };
}

export type DrawRange<M> = { start: number; count: number; material: M };

/**
 * What to draw on one ground tile: every split down to the selected leaves, each with its own material, or with
 * the one of its nearest ancestor that has one, or `fallback`. Neighbouring ranges with the same material are
 * joined. `inner` are the keys of the split nodes.
 */
export function drawRanges<M>(tile: { x: number; y: number }, grid: number, inner: ReadonlySet<string>, material: (n: MapNode) => M | null, fallback: M): DrawRange<M>[] {
  const out: DrawRange<M>[] = [];
  const visit = (n: MapNode, inherited: M) => {
    const m = material(n) ?? inherited;
    if (inner.has(nodeKey(n))) {
      for (let k = 0; k < 4; k++) visit({ x: n.x, y: n.y, depth: n.depth + 1, ix: n.ix * 2 + (k & 1), iy: n.iy * 2 + (k >> 1) }, m);
      return;
    }
    const { start, count } = nodeRange(n.depth, n.ix, n.iy, grid);
    const last = out[out.length - 1];
    if (last && last.material === m && last.start + last.count === start) last.count += count;
    else out.push({ start, count, material: m });
  };
  visit({ x: tile.x, y: tile.y, depth: 0, ix: 0, iy: 0 }, fallback);
  return out;
}
