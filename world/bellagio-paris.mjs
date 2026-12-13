import { offsetStation } from './road-visuals.mjs';
import { boundaryLine, sample } from '../landmarks/vendor/map/lanegraph.js';
import {
  addDashed, addRibbon, addZebra, arrowPolysWorld, boundsOfPoly, clearLayersInPoly,
  clipOp, ctDifference, ctIntersection, ctUnion, emitCurbFaces, emitPolygons, exToPaths,
  offsetPaths, onlyTextPolys, roundCorners, slicePoly, smoothPoly, toClipRing,
} from './resort-drive-kit.mjs';

// The two signalized junctions are only 45 m apart. Searching for an opposing
// approach within 70 m can pick the other resort or omit the Bellagio exit.
// Mast locations are estimates on the curb/median in local east/south metres.
// Each row is [support x, z, tip x, z, street]. Heads project onto these arms
// from the actual inbound lanes. Phases still belong to the lane graph.
const masts = new Map([
  [1016480470, [[115, 535, 132, 535, 'Paris Dr'], [145.8, 535, 132, 535]]],
  [423686315, [[164.4, 495, 149.8, 495, 'Paris Dr']]],
  [114697075, [[168, 500, 168, 515, 'S Las Vegas Blvd']]],
  [423686233, [[166, 549, 152, 549, 'Bellagio Dr'], [141, 549, 152, 549]]],
  [1016480469, [[115.2, 585.7, 135, 585.7, 'Bellagio Dr']]],
  [1436542129, [[167.3, 583.5, 167.3, 572, 'S Las Vegas Blvd']]],
]);

export function resortSignals(graph, junction, edge, height) {
  const layout = masts.get(edge.way.id);
  if (!layout) return;
  const [px, pz, , az] = layout[0];
  const horizontal = pz === az;
  const [x, z] = edge.ref.pts.at(-1);
  const [x0, z0] = edge.ref.pts[0];
  const yaw = horizontal ? (z > z0 ? Math.PI : 0) : (x > x0 ? -Math.PI / 2 : Math.PI / 2);
  const arms = layout.map(([px, pz, ax, az, name]) => ({ px, pz, ax, az, name, yaw }));
  const heads = edge.lanes.map((id, index) => {
    const lane = graph.lanes[id];
    const [lx, lz] = lane.line.pts.at(-1);
    return { x: horizontal ? lx : px, z: horizontal ? pz : lz,
      turn: edge.turns[index].length === 1 && ['left', 'right'].includes(edge.turns[index][0]) ? edge.turns[index][0] : null,
      y: height, yaw, i: junction, greens: new Set(lane.next) };
  });
  return { arms, heads };
}

// Join the ends of both resort finishers. Cut beyond the curbs so the
// boulevard's generic intersection aprons can't show through the sidewalks.
const section = [
  [110, 494], [162.4, 494], [162.4, 535], [174, 535], [174, 592],
  [118.6, 592], [118.6, 541.6], [110, 541.6],
];
const clip = [toClipRing(section)];
const inside = paths => clipOp(ctIntersection, paths, clip);
const union = paths => exToPaths(clipOp(ctUnion, paths));

// The street and resort frames meet at different angles. Carry the curb
// beyond each join before clipping to avoid a lip across an open lane.
function junctionSurface() {
  const perimeter = [
    ...smoothPoly([[119.75, 490], [119.3, 500], [119.3, 519], [119, 528], [117.1, 535], [113.6, 539], [109.7, 541.6], [105, 543]]),
    [105, 598], [121, 605], [165.7, 605],
    ...smoothPoly([[165.5, 592], [165, 578], [164.9, 570], [166, 566], [173, 562], [179, 561]]),
    ...smoothPoly([[179, 557], [172, 558], [165, 560], [163.1, 557], [162.7, 545], [163.3, 535], [168, 530]]),
    [170, 502], [163, 499], [162.9, 490],
  ];
  const islands = [
    ...roundCorners([toClipRing([[144.8, 486], [144.5, 501], [149.6, 501], [149.8, 486]])], 2.4),
    ...roundCorners([toClipRing([[135.9, 534], [149, 534], [148.7, 552], [135.5, 552]])], 4.5),
    ...roundCorners([toClipRing([[134.6, 584.5], [143.3, 584.5], [143.7, 600], [134.2, 600]])], 4),
  ];
  const street = [toClipRing(perimeter)];
  const pavement = inside(exToPaths(clipOp(ctDifference, street, islands)));
  const walks = clipOp(ctDifference, clip, street);
  const rims = [
    ...exToPaths(clipOp(ctDifference, offsetPaths(street, 0.2), street)),
    ...exToPaths(clipOp(ctDifference, islands, offsetPaths(islands, -0.21))),
  ];
  return { pavement, walks, curbs: inside(rims), islands: inside(islands), planting: inside(offsetPaths(islands, -0.52)) };
}

// Midway between two adjacent movement splines, sampled by normalized
// arclength so an inner and outer turn can have different radii.
function guides(target, graph, edge, movement, destination, first, count) {
  const lines = edge.lanes.slice(first, first + count).map(id => {
    const turn = graph.lanes[id].next.map(k => graph.lanes[k]).find(k =>
      k.movement === movement && graph.edges[graph.lanes[k.next[0]].edge].way.id === destination);
    return turn?.line;
  });
  for (let i = 1; i < lines.length; i++) {
    const a = lines[i - 1], b = lines[i];
    if (!a || !b) continue;
    const path = Array.from({ length: 29 }, (_, j) => {
      const t = j / 28, p = sample(a, a.length * t), q = sample(b, b.length * t);
      return [(p.x + q.x) / 2, (p.z + q.z) / 2];
    });
    addDashed(target, path, 1.08, 2.18, movement === 'through' ? 0.069 : 0.058);
  }
}

export function junctionPlan(graph) {
  const surface = junctionSurface();
  const white = [], dim = [];
  const edges = new Map();
  for (const edge of graph.edges) {
    if (masts.has(edge.way.id) && !edge.internal) edges.set(edge.way.id, edge);
  }
  const sb = edges.get(1016480470), nb = edges.get(423686233);
  const southLink = edges.get(1016480469), northLink = edges.get(423686315);
  guides(dim, graph, sb, 'through', 1016480469, 3, 4);
  guides(dim, graph, southLink, 'through', 423686234, 0, 4);
  guides(dim, graph, nb, 'through', 423686315, 3, 4);
  guides(dim, graph, northLink, 'through', 1043641540, 0, 4);
  guides(dim, graph, nb, 'left', 1035080512, 0, 3);
  guides(dim, graph, edges.get(1436542129), 'left', 423686315, 0, 3);
  guides(dim, graph, sb, 'left', 1016480468, 0, 2);
  for (const edge of [southLink, northLink]) {
    for (let i = 1; i < edge.lanes.length; i++) {
      const line = boundaryLine(edge, i);
      const [a, b] = edge === southLink ? [14, 19] : [15, 21];
      addDashed(white, slicePoly(line.pts, line.cum, a, b), 1.9, 2.8);
    }
    const [x, z] = graph.lanes[edge.lanes[1]].line.pts[0];
    const dir = edge === southLink ? 1 : -1;
    dim.push(...arrowPolysWorld(x, z + dir * 2.6, 0, dir, ['through']));
  }

  // The mapped pedestrian route crosses both carriageways south of
  // Bellagio. The short link between signals has no Strip crossing.
  addZebra(white, [121.1, 588], [134.3, 588], 3);
  addZebra(white, [143.7, 587.8], [165.3, 587.6], 3);
  addZebra(white, [168.3, 559.6], [170.2, 563.9], 2.4);
  for (const edge of [sb, nb, southLink, northLink]) {
    const ends = edge.lanes.map(id => graph.lanes[id].line.pts.at(-1));
    const [x, z] = ends[0], [u, v] = ends.at(-1);
    const dx = (u - x) / (ends.length - 1), dz = (v - z) / (ends.length - 1);
    const pad = edge === nb ? 0.68 : 0;
    addRibbon(white, [[x - dx * 0.45, z - dz * 0.45 + pad], [u + dx * 0.45, v + dz * 0.45 + pad]], 0.23);
  }
  const asphalt = exToPaths(surface.pavement);
  const stripes = clipOp(ctIntersection, union(white), asphalt);
  const clear = exToPaths(clipOp(ctDifference, asphalt, offsetPaths(exToPaths(stripes), 0.45)));
  return { section, sb, nb, ...surface, white: stripes, dim: clipOp(ctIntersection, union(dim), clear) };
}

// Do not borrow generic approach paint across lane fans. Rebuild the last
// 30 metres from the same tapered boundaries the fleet uses.
function approachPaint(layers, graph, edge, bounds) {
  const region = [toClipRing(bounds)];
  const { paint, paintDim, paintYellow } = layers;
  clearLayersInPoly({ paint, paintDim, paintYellow }, boundsOfPoly(bounds), region, bounds);
  const marks = [];
  const stop = graph.lanes[edge.lanes[3]].line.pts.at(-1)[1];
  const end = edge.ref.length * (stop - edge.ref.pts[0][1]) / (edge.ref.pts.at(-1)[1] - edge.ref.pts[0][1]);
  for (let i = 1; i < edge.lanes.length; i++) {
    const line = boundaryLine(edge, i);
    const divide = i === 3 || i === 7;
    const finish = offsetStation(edge.ref, line, end);
    const path = slicePoly(line.pts, line.cum, 0, finish);
    if (divide) addRibbon(marks, path, 0.085);
    else addDashed(marks, path, 2.5, 4.4);
  }
  for (const i of [0, 1, 2, 7]) {
    if (!edge.lanes[i]) continue;
    const a = boundaryLine(edge, i), b = boundaryLine(edge, i + 1);
    for (const [distance, word] of [[6, false], [13, true], [21, false]]) {
      const d = end - distance;
      const p = sample(a, offsetStation(edge.ref, a, d)), q = sample(b, offsetStation(edge.ref, b, d));
      const width = Math.hypot(p.x - q.x, p.z - q.z);
      if (width < (word ? 2.55 : 1.95)) continue;
      const x = (p.x + q.x) / 2, z = (p.z + q.z) / 2;
      const angle = Math.atan2(p.hz + q.hz, p.hx + q.hx);
      const hx = Math.cos(angle), hz = Math.sin(angle);
      marks.push(...(word ? onlyTextPolys(x, z, hx, hz) : arrowPolysWorld(x, z, hx, hz, edge.turns[i], width)));
    }
  }
  emitPolygons(paint, clipOp(ctIntersection, union(marks), region), 0, 0.005);
}

export function finishBellagioParis(layers, graph) {
  const plan = junctionPlan(graph);
  approachPaint(layers, graph, plan.sb, [[119, 465], [144, 465], [144, 494], [119, 494]]);
  approachPaint(layers, graph, plan.nb, [[143, 592], [166, 592], [166, 622], [143, 622]]);
  clearLayersInPoly(layers, boundsOfPoly(section), clip, section);
  emitPolygons(layers.major, plan.pavement, 0);
  emitPolygons(layers.sidewalk, plan.walks, 0.11);
  emitPolygons(layers.concreteMedians, plan.islands, 0.11);
  emitPolygons(layers.medianPlanting, plan.planting, 0.124);
  emitPolygons(layers.curb, plan.curbs, 0.17);
  emitCurbFaces(layers.curbFaces, exToPaths(plan.curbs), 0, 0.17, section);
  emitPolygons(layers.paint, plan.white, 0, 0.005);
  emitPolygons(layers.paintDim, plan.dim, 0, 0.005);
}
