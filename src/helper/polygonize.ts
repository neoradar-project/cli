// The faces a set of line segments encloses, as a sector file draws an airspace: the segments come in any order
// and direction, some twice, some crossing or ending on another's middle, and some dangling. Planar metres in, rings out.

export type PlanarPoint = [number, number];
export type PlanarSegment = [PlanarPoint, PlanarPoint];

// Points this close are one node, and a node this close to a segment lies on it; metres.
export const SNAP_M = 1;

interface Graph {
  nodes: PlanarPoint[];
  edges: Set<string>;
}

const edgeKey = (a: number, b: number): string => (a < b ? `${a}:${b}` : `${b}:${a}`);
const edgeEnds = (key: string): [number, number] => key.split(":").map(Number) as [number, number];

// One node per snapped point, so two segments meeting at a shared vertex share it exactly.
function buildGraph(segments: readonly PlanarSegment[]): Graph {
  const nodes: PlanarPoint[] = [];
  const index = new Map<string, number>();
  const nodeOf = (point: PlanarPoint): number => {
    const key = `${Math.round(point[0] / SNAP_M)},${Math.round(point[1] / SNAP_M)}`;
    let id = index.get(key);
    if (id === undefined) {
      id = nodes.length;
      nodes.push(point);
      index.set(key, id);
    }
    return id;
  };
  const edges = new Set<string>();
  for (const [from, to] of segments) {
    const a = nodeOf(from);
    const b = nodeOf(to);
    if (a !== b) edges.add(edgeKey(a, b));
  }
  return { nodes, edges };
}

// Where a crosses b strictly inside both, or undefined.
function crossing(p1: PlanarPoint, p2: PlanarPoint, p3: PlanarPoint, p4: PlanarPoint): PlanarPoint | undefined {
  const d = (p2[0] - p1[0]) * (p4[1] - p3[1]) - (p2[1] - p1[1]) * (p4[0] - p3[0]);
  if (d === 0) return undefined;
  const t = ((p3[0] - p1[0]) * (p4[1] - p3[1]) - (p3[1] - p1[1]) * (p4[0] - p3[0])) / d;
  const u = ((p3[0] - p1[0]) * (p2[1] - p1[1]) - (p3[1] - p1[1]) * (p2[0] - p1[0])) / d;
  const lengthA = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
  const lengthB = Math.hypot(p4[0] - p3[0], p4[1] - p3[1]);
  const marginA = SNAP_M / lengthA;
  const marginB = SNAP_M / lengthB;
  if (t <= marginA || t >= 1 - marginA || u <= marginB || u >= 1 - marginB) return undefined;
  return [p1[0] + t * (p2[0] - p1[0]), p1[1] + t * (p2[1] - p1[1])];
}

// The fraction along a-b of a point within SNAP_M of its middle, or undefined.
function onSegment(a: PlanarPoint, b: PlanarPoint, p: PlanarPoint): number | undefined {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length2 = dx * dx + dy * dy;
  if (length2 === 0) return undefined;
  const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length2;
  const margin = SNAP_M / Math.sqrt(length2);
  if (t <= margin || t >= 1 - margin) return undefined;
  const distance = Math.hypot(a[0] + t * dx - p[0], a[1] + t * dy - p[1]);
  return distance <= SNAP_M ? t : undefined;
}

// Every segment cut at each node lying on it and at each crossing, so faces meet only at nodes.
function split(segments: readonly PlanarSegment[]): PlanarSegment[] {
  const graph = buildGraph(segments);
  const edges = [...graph.edges].map(edgeEnds);
  const cuts: { t: number; point: PlanarPoint }[][] = edges.map(() => []);
  for (let i = 0; i < edges.length; i++) {
    const [a, b] = edges[i];
    const pa = graph.nodes[a];
    const pb = graph.nodes[b];
    graph.nodes.forEach((node, id) => {
      if (id === a || id === b) return;
      const t = onSegment(pa, pb, node);
      if (t !== undefined) cuts[i].push({ t, point: node });
    });
    for (let j = i + 1; j < edges.length; j++) {
      const [c, d] = edges[j];
      if (a === c || a === d || b === c || b === d) continue;
      const point = crossing(pa, pb, graph.nodes[c], graph.nodes[d]);
      if (point === undefined) continue;
      cuts[i].push({ t: onSegment(pa, pb, point) ?? 0.5, point });
      cuts[j].push({ t: onSegment(graph.nodes[c], graph.nodes[d], point) ?? 0.5, point });
    }
  }

  const result: PlanarSegment[] = [];
  edges.forEach(([a, b], i) => {
    const points = [graph.nodes[a], ...cuts[i].sort((x, y) => x.t - y.t).map((cut) => cut.point), graph.nodes[b]];
    for (let k = 1; k < points.length; k++) result.push([points[k - 1], points[k]]);
  });
  return result;
}

// Drops every edge that ends at a node no other edge reaches, until none is left: those enclose nothing.
function withoutDangles(graph: Graph): void {
  for (;;) {
    const degree = new Map<number, number>();
    for (const key of graph.edges) {
      for (const node of edgeEnds(key)) degree.set(node, (degree.get(node) ?? 0) + 1);
    }
    const dangling = [...graph.edges].filter((key) => edgeEnds(key).some((node) => degree.get(node) === 1));
    if (dangling.length === 0) return;
    for (const key of dangling) graph.edges.delete(key);
  }
}

export function signedArea(ring: readonly PlanarPoint[]): number {
  let area = 0;
  for (let i = 0; i < ring.length - 1; i++) area += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  return area / 2;
}

/** A face: its outer ring anticlockwise, then a ring for each group of lines inside it that touches it nowhere. */
export type PlanarFace = PlanarPoint[][];

/** Every bounded face, a hole cut for each separate group of lines it holds, so no two faces overlap. */
export function polygonize(segments: readonly PlanarSegment[]): PlanarFace[] {
  const graph = buildGraph(split(segments));
  withoutDangles(graph);

  // Each node's outgoing neighbours in anticlockwise order.
  const around = new Map<number, number[]>();
  for (const key of graph.edges) {
    const [a, b] = edgeEnds(key);
    if (!around.has(a)) around.set(a, []);
    if (!around.has(b)) around.set(b, []);
    around.get(a)!.push(b);
    around.get(b)!.push(a);
  }
  const angle = (from: number, to: number): number =>
    Math.atan2(graph.nodes[to][1] - graph.nodes[from][1], graph.nodes[to][0] - graph.nodes[from][0]);
  for (const [node, neighbours] of around) neighbours.sort((x, y) => angle(node, x) - angle(node, y));

  // The connected groups of lines, so a group's outline is a hole only of another group's face.
  const group = new Map<number, number>();
  for (const start of around.keys()) {
    if (group.has(start)) continue;
    const stack = [start];
    group.set(start, start);
    while (stack.length > 0) {
      for (const next of around.get(stack.pop()!)!) {
        if (group.has(next)) continue;
        group.set(next, start);
        stack.push(next);
      }
    }
  }

  // Arriving at v from u, the face on the left turns to the neighbour just clockwise of u.
  const visited = new Set<string>();
  const faces: { ring: PlanarPoint[]; group: number; holes: PlanarPoint[][] }[] = [];
  const outlines: { ring: PlanarPoint[]; group: number }[] = [];
  for (const key of graph.edges) {
    const [a, b] = edgeEnds(key);
    for (const [start, next] of [[a, b], [b, a]] as [number, number][]) {
      if (visited.has(`${start}>${next}`)) continue;
      const ring: PlanarPoint[] = [graph.nodes[start]];
      let u = start;
      let v = next;
      while (!visited.has(`${u}>${v}`)) {
        visited.add(`${u}>${v}`);
        ring.push(graph.nodes[v]);
        const neighbours = around.get(v)!;
        const back = neighbours.indexOf(u);
        const w = neighbours[(back - 1 + neighbours.length) % neighbours.length];
        u = v;
        v = w;
      }
      if (ring.length < 4) continue;
      if (signedArea(ring) > 0) faces.push({ ring, group: group.get(start)!, holes: [] });
      else outlines.push({ ring: [...ring].reverse(), group: group.get(start)! });
    }
  }

  // A group's outline is a hole in the smallest face of another group around it.
  const bySize = [...faces].sort((x, y) => signedArea(x.ring) - signedArea(y.ring));
  for (const outline of outlines) {
    const holder = bySize.find((face) => face.group !== outline.group && containsPoint([face.ring], outline.ring[0]));
    if (holder) holder.holes.push([...outline.ring].reverse());
  }
  return faces.map((face) => [face.ring, ...face.holes]);
}

/** Inside the outer ring and in no hole. */
export function containsPoint(face: readonly (readonly PlanarPoint[])[], point: PlanarPoint): boolean {
  return inRing(face[0], point) && !face.slice(1).some((hole) => inRing(hole, point));
}

function inRing(ring: readonly PlanarPoint[], point: PlanarPoint): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > point[1] !== yj > point[1] && point[0] < ((xj - xi) * (point[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
