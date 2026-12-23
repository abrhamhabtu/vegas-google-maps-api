// Every lane a car can drive gets asphalt under both wheels, and nothing raised on it.
//
// The resort courts, the Strip corridor and the generic roads are drawn by separate finishers, each
// with its own hand-set edges. Where one of those edges cuts inside a lane, this pass widens the
// asphalt to the lane, trims the kerb, median or footway back, and draws a new kerb along the join.
import {
  clipOp, ctDifference, ctIntersection, ctUnion, emitCurbFaces, emitPolygons, exToPaths, offsetPaths, pt, toClipRing,
} from './resort-drive-kit.mjs';
import clipper from '../landmarks/vendor/clipper/clipper.mjs';

// Reviewed section: Harrah's to Park MGM, Frank Sinatra Drive to LINQ Lane.
export const CENTER_STRIP = [-400, -440, 640, 1480];

const PAVED = ['major', 'asphalt', 'service', 'slipPavement', 'medianApron', 'aisle', 'reviewedAisles', 'parkingBase'];
const RAISED = ['concreteMedians', 'medians', 'medianPaving', 'medianPlanting', 'curb'];
const GROUND = ['sidewalk', 'frontagePlanting'];
const HALF_LANE = 1.5;  // m either side of the lane line kept clear (estimate: car 2.1 m + margin)
const TURN_ROOM = 0.35;  // m more on turns, where the inside wheel tracks inside the lane line
const TEST_MARGIN = 0.2;
const LEAD_IN = 11;     // m over which a trimmed edge returns to its old line
// Tight turns where a car swings off the mapped line by up to 0.6 m on its way to or from a valet.
// Points follow the driven path (estimates from the simulator).
const SWINGS = [
  [[413, 640.9], [411.2, 638.9], [410.9, 638.1]],                                        // Planet Hollywood
  [[340.4, 204.4], [341.3, 201.8], [343.1, 199.8], [344.8, 199]],                        // Horseshoe
  [[439.6, 178.9], [440.8, 177]], [[422.1, 160], [420.2, 158.3], [419.1, 155.9]],
  [[168, 192.4], [169.4, 190.2], [171.5, 188.7], [174.1, 188.2], [179.5, 188.7], [185.4, 188.6], [191.3, 188.2]], // Strip to Flamingo
  [[176.2, 172.8], [174.2, 172.7]], [[521, -68.5], [521.5, -70.4]],                      // Flamingo
  [[-140.6, 1373.6], [-141.5, 1371.2], [-141.5, 1369.5]], [[-167.2, 1339.1], [-166.4, 1340.8]], [[38.1, 1388.7], [40, 1388]], // Park MGM
  [[490.3, -289.4], [493.2, -288.7], [496.1, -287.8], [499, -287.1]],                    // The LINQ
  [[523.5, -285.3], [525.7, -284.2], [527.3, -282.4], [527.6, -281.7]],
  [[422.9, -300.6], [421.5, -298.4], [419.3, -297], [418.5, -296.8]], [[174, -367.6], [173.6, -365.7]], // Harrah's
];
const LONGEST_GAP = 26;  // m; a longer gap is a planning shortcut across a junction, not a drivable lane
const OPEN_PASSAGES = new Set([920891817]); // Harrah's porte-cochere: mapped as a passage, open at the sides
const CELL = 4;

const cell = (x, z) => Math.floor(x / CELL) * 100003 + Math.floor(z / CELL);
const inTriangle = (x, z, t) => {
  const side = (ax, az, bx, bz) => (bx - ax) * (z - az) - (bz - az) * (x - ax);
  const u = side(t.x0, t.z0, t.x1, t.z1), v = side(t.x1, t.z1, t.x2, t.z2), w = side(t.x2, t.z2, t.x0, t.z0);
  return (u >= -1e-3 && v >= -1e-3 && w >= -1e-3) || (u <= 1e-3 && v <= 1e-3 && w <= 1e-3);
};

function indexTriangles(layers, names, [west, north, east, south], grid, upright = false) {
  for (const name of names) {
    const layer = layers[name];
    if (!layer) continue;
    for (const soup of new Set(layer.m.values())) {
      const { pos, idx } = soup;
      for (let i = 0; i < idx.length; i += 3) {
        const a = idx[i] * 3, b = idx[i + 1] * 3, c = idx[i + 2] * 3;
        const t = { name, layer, soup, i, y: pos[a + 1],
          x0: pos[a], z0: pos[a + 2], x1: pos[b], z1: pos[b + 2], x2: pos[c], z2: pos[c + 2] };
        const minX = Math.min(t.x0, t.x1, t.x2), maxX = Math.max(t.x0, t.x1, t.x2);
        const minZ = Math.min(t.z0, t.z1, t.z2), maxZ = Math.max(t.z0, t.z1, t.z2);
        if (maxX < west || minX > east || maxZ < north || minZ > south) continue;
        if (!upright && Math.abs((t.x1 - t.x0) * (t.z2 - t.z0) - (t.z1 - t.z0) * (t.x2 - t.x0)) < 1e-4) continue;
        for (let gx = Math.floor(minX / CELL); gx <= Math.floor(maxX / CELL); gx++) {
          for (let gz = Math.floor(minZ / CELL); gz <= Math.floor(maxZ / CELL); gz++) {
            const k = gx * 100003 + gz, list = grid.get(k);
            if (list) list.push(t); else grid.set(k, [t]);
          }
        }
      }
    }
  }
}

function drivable(lane, graph, [west, north, east, south]) {
  if (lane.line.y.some(y => Math.abs(y) > 0.3)) return false;
  if (!lane.line.pts.some(([x, z]) => x > west && x < east && z > north && z < south)) return false;
  if (lane.connector && (!lane.prev.length || !lane.next.length)) return false;
  const ends = lane.connector ? [...lane.prev, ...lane.next].map(id => graph.lanes[id].edge) : [lane.edge];
  return ends.every(id => {
    const edge = graph.edges[id], way = edge?.way;
    return edge && !edge.elevated && (!way.tn || OPEN_PASSAGES.has(way.id));
  });
}

const smooth = t => { const c = Math.max(0, Math.min(1, t)); return c * c * (3 - 2 * c); };

// Stretches of a lane where a wheel would leave the asphalt or touch something raised.
function badRuns(lane, half, sample, clear, [west, north, east, south]) {
  const runs = [], reach = half - TEST_MARGIN;
  let run = null, gap = 0;
  for (let s = 0; s <= lane.line.length; s++) {
    const q = sample(lane.line, s);
    if (q.x < west || q.x > east || q.z < north || q.z > south) continue;
    const side = k => clear(q.x - q.hz * k, q.z + q.hx * k);
    const centre = side(0);
    if (centre && side(-reach) && side(reach)) continue;
    if (!centre) gap++;
    if (run && s - run[1] <= LEAD_IN * 2) run[1] = s;
    else runs.push(run = [s, s]);
  }
  return lane.connector && gap > LONGEST_GAP ? [] : runs;
}

// A turn pocket starts from nothing beside the median, so a trim that begins with its lane leads in
// along the lane's own heading. Otherwise the median edge would step back by a whole lane.
function easedRibbon(line, halfWidth, sample, [from, to]) {
  const s0 = from - LEAD_IN, s1 = to + LEAD_IN, left = [], right = [];
  const steps = Math.max(2, Math.ceil(s1 - s0));
  for (let i = 0; i <= steps; i++) {
    const s = s0 + (s1 - s0) * i / steps, q = sample(line, Math.max(0, Math.min(line.length, s)));
    const past = s < 0 ? s : Math.max(0, s - line.length);
    const x = q.x + q.hx * past, z = q.z + q.hz * past;
    const open = s < from ? smooth((s - s0) / LEAD_IN) : s > to ? smooth((s1 - s) / LEAD_IN) : 1;
    const half = Math.max(0.03, halfWidth * open);
    left.push([x - q.hz * half, z + q.hx * half]);
    right.push([x + q.hz * half, z - q.hx * half]);
  }
  return toClipRing([...left, ...right.reverse()]);
}

// A swing, led in and out along its own direction so the edge it trims stays smooth.
function swept(points) {
  const lead = (a, b) => { const d = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1; return k => [a[0] + (a[0] - b[0]) / d * k, a[1] + (a[1] - b[1]) / d * k]; };
  const before = lead(points[0], points[1]), after = lead(points.at(-1), points.at(-2));
  const line = [before(5), before(2), ...points, after(2), after(5)];
  const half = i => i === 0 || i === line.length - 1 ? 0.5 : 1.25;
  const left = [], right = [];
  line.forEach(([x, z], i) => {
    const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)], d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const nx = -(b[1] - a[1]) / d * half(i), nz = (b[0] - a[0]) / d * half(i);
    left.push([x + nx, z + nz]);
    right.push([x - nx, z - nz]);
  });
  return [toClipRing([...left, ...right.reverse()])];
}

const triangleRing = t => {
  const ring = [pt(t.x0, t.z0), pt(t.x1, t.z1), pt(t.x2, t.z2)];
  return clipper.Clipper.Area(ring) < 0 ? ring.reverse() : ring;
};
const areaOf = paths => paths.reduce((sum, path) => sum + clipper.Clipper.Area(path), 0) / 1e6;

// Corners the planner lets a car round (`corners`) need asphalt too, unless something raised stands there.
const MAX_CORNER_ISLAND = 3; // m2 of raised island that marks a corner as a real island, not a gap
const MIN_CORNER_DEPTH = 5;  // m; gentler corners are already covered by the lane itself
function depthOf(hull) {
  let chord = 0, a = hull[0], b = hull[0];
  for (const p of hull) for (const q of hull) {
    const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
    if (d > chord) { chord = d; a = p; b = q; }
  }
  return Math.max(...hull.map(p => Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) / (chord || 1)));
}
function openCorners(corners, covers, paved, raised, [west, north, east, south]) {
  const found = [];
  for (const hull of corners) {
    if (!hull.every(([x, z]) => x > west && x < east && z > north && z < south)) continue;
    if (depthOf(hull) < MIN_CORNER_DEPTH) continue;
    const xs = hull.map(p => p[0]), zs = hull.map(p => p[1]), ring = toClipRing(hull);
    let gap = 0, island = 0;
    for (let x = Math.min(...xs) + 0.5; x < Math.max(...xs); x++) {
      for (let z = Math.min(...zs) + 0.5; z < Math.max(...zs); z++) {
        if (!clipper.Clipper.PointInPolygon(pt(x, z), ring)) continue;
        if (covers(raised, x, z)) island++;
        else if (!covers(paved, x, z)) gap++;
      }
    }
    if (gap && island <= MAX_CORNER_ISLAND) found.push(...offsetPaths([ring], 1.2));
  }
  return found;
}

export async function finishLanePavement(layers, graph, { sample, corners, pause, bounds = CENTER_STRIP }) {
  const paved = new Map(), raised = new Map(), ground = new Map(), faces = new Map();
  indexTriangles(layers, PAVED, bounds, paved);
  indexTriangles(layers, RAISED, bounds, raised);
  indexTriangles(layers, GROUND, bounds, ground);
  indexTriangles(layers, ['curbFaces'], bounds, faces, true);
  if (pause) await pause();
  const covers = (grid, x, z) => (grid.get(cell(x, z)) ?? []).some(t => inTriangle(x, z, t));
  const clear = (x, z) => covers(paved, x, z) && !covers(raised, x, z);

  const ribbons = [];
  for (const lane of graph.lanes) {
    if (!drivable(lane, graph, bounds)) continue;
    const half = HALF_LANE + (lane.connector && lane.movement !== 'through' ? TURN_ROOM : 0);
    for (const run of badRuns(lane, half, sample, clear, bounds)) ribbons.push(easedRibbon(lane.line, half, sample, run));
  }
  for (const path of SWINGS) ribbons.push(...swept(path));
  ribbons.push(...openCorners(corners, covers, paved, raised, bounds));
  if (pause) await pause();

  const patches = clipOp(ctUnion, ribbons);
  const sites = clipOp(ctUnion, offsetPaths(exToPaths(patches), 3));
  // Each patch lies wholly inside one site.
  const patchesIn = sites.map(() => []);
  for (const patch of patches) {
    const k = sites.findIndex(({ outer, holes }) => clipper.Clipper.PointInPolygon(patch.outer[0], outer) &&
      !holes.some(hole => clipper.Clipper.PointInPolygon(patch.outer[0], hole)));
    if (k >= 0) patchesIn[k].push(patch.outer, ...patch.holes);
  }
  const removed = new Map();
  const trimmed = new Map();
  const drop = t => {
    if (!removed.has(t.soup)) removed.set(t.soup, new Set());
    removed.get(t.soup).add(t.i);
  };
  let sliceStart = performance.now();
  for (const [k, site] of sites.entries()) {
    const sitePaths = [site.outer, ...site.holes];
    const lane = patchesIn[k];
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const { X, Y } of site.outer) {
      x0 = Math.min(x0, X / 1000); x1 = Math.max(x1, X / 1000);
      z0 = Math.min(z0, Y / 1000); z1 = Math.max(z1, Y / 1000);
    }
    const near = grid => {
      const found = new Set();
      for (let gx = Math.floor(x0 / CELL); gx <= Math.floor(x1 / CELL); gx++) {
        for (let gz = Math.floor(z0 / CELL); gz <= Math.floor(z1 / CELL); gz++) {
          for (const t of grid.get(gx * 100003 + gz) ?? []) found.add(t);
        }
      }
      return [...found];
    };
    const roads = near(paved), blocks = near(raised), walks = near(ground);
    const union = list => list.length ? exToPaths(clipOp(ctUnion, list.map(triangleRing))) : [];
    const road = exToPaths(clipOp(ctIntersection, union(roads), sitePaths));
    const island = union(blocks.filter(t => t.name !== 'curb'));
    const verge = exToPaths(clipOp(ctUnion, [...island, ...union(walks)]));

    // Fill the notch between the old road edge and the lane, but never swallow an island.
    const joined = exToPaths(clipOp(ctUnion, [...road, ...lane]));
    const filled = exToPaths(clipOp(ctIntersection, offsetPaths(offsetPaths(joined, 2.2), -2.2), offsetPaths(lane, 1.6)));
    const notch = exToPaths(clipOp(ctDifference, filled, [...joined, ...offsetPaths(island, 0.05)]));
    let cut = exToPaths(clipOp(ctUnion, [...lane, ...notch]));
    // Trimming can leave a sliver of footway or island too thin to be real. Pave it as well.
    // Judge thinness on the whole footway: a clipped piece of it would look thin along every cut.
    const left = verge.length ? exToPaths(clipOp(ctDifference, verge, cut)) : [];
    const thin = left.length ? clipOp(ctIntersection,
      exToPaths(clipOp(ctDifference, left, offsetPaths(offsetPaths(left, -0.3), 0.36))), offsetPaths(cut, 1.4)) : [];
    const beside = thin.length ? offsetPaths(cut, 0.05) : [];
    const slivers = exToPaths(thin.filter(piece => clipOp(ctIntersection, [piece.outer], beside).length));
    if (slivers.length) cut = exToPaths(clipOp(ctUnion, [...cut, ...offsetPaths(slivers, 0.03)]));
    const added = clipOp(ctDifference, cut, road);
    const addedPaths = exToPaths(added);

    const cutNear = tiled(cut);
    for (const t of [...blocks, ...walks]) {
      const nearby = cutNear(t);
      if (!nearby.length) continue;
      // One triangle can reach several sites, so keep cutting what the last one left.
      const before = trimmed.get(t) ?? [triangleRing(t)];
      const rest = exToPaths(clipOp(ctDifference, before, nearby));
      if (Math.abs(areaOf(rest) - areaOf(before)) < 1e-4) continue;
      trimmed.set(t, rest);
      drop(t);
    }
    if (addedPaths.length) {
      // Match the surface it widens, so the join does not show.
      const rim = offsetPaths(addedPaths, 0.6);
      const touching = names => areaOf(exToPaths(clipOp(ctIntersection, union(roads.filter(t => names.includes(t.name))), rim)));
      const major = touching(['major', 'asphalt', 'slipPavement', 'medianApron']) >= touching(['service', 'aisle', 'reviewedAisles', 'parkingBase']);
      emitPolygons(major ? layers.major : layers.service, added, 0, 0.004);
    }
    // A new kerb only where the lane now meets a footway or an island.
    const kerbBand = exToPaths(clipOp(ctDifference, offsetPaths(cut, 0.18), [...road, ...cut]));
    const kerb = kerbBand.length && verge.length ? clipOp(ctIntersection, kerbBand, offsetPaths(verge, 0.12)) : [];
    emitPolygons(layers.curb, kerb, 0.17, 0.02);
    emitCurbFaces(layers.curbFaces, exToPaths(kerb).filter(path => Math.abs(clipper.Clipper.Area(path)) > 2e4));
    // Old kerb risers would otherwise stand in the widened lane.
    const inLane = within(cut);
    for (const t of near(faces)) {
      if (inLane((t.x0 + t.x1 + t.x2) / 3, (t.z0 + t.z1 + t.z2) / 3)) drop(t);
    }
    if (pause && performance.now() - sliceStart > 28) {
      await pause();
      sliceStart = performance.now();
    }
  }
  // Hair-thin remains of a trimmed triangle would show as scratches on the asphalt.
  for (const [t, rest] of trimmed) {
    const kept = rest.filter(path => offsetPaths([path], -0.025).length);
    if (kept.length) emitPolygons(t.layer, clipOp(ctUnion, kept), t.y, 0.01);
  }
  for (const [soup, gone] of removed) {
    const keep = [];
    for (let i = 0; i < soup.idx.length; i += 3) if (!gone.has(i)) keep.push(soup.idx[i], soup.idx[i + 1], soup.idx[i + 2]);
    soup.idx = keep;
  }
  return sites.length;
}

// The part of a long cut that can reach a triangle, so each clip stays small.
const TILE = 24, REACH = 12;
function tiled(paths) {
  const tiles = new Map();
  return t => {
    const minX = Math.min(t.x0, t.x1, t.x2), maxX = Math.max(t.x0, t.x1, t.x2);
    const minZ = Math.min(t.z0, t.z1, t.z2), maxZ = Math.max(t.z0, t.z1, t.z2);
    const i = Math.floor((minX + maxX) / 2 / TILE), j = Math.floor((minZ + maxZ) / 2 / TILE);
    const west = i * TILE - REACH, north = j * TILE - REACH, east = (i + 1) * TILE + REACH, south = (j + 1) * TILE + REACH;
    if (minX < west || maxX > east || minZ < north || maxZ > south) return paths;
    const key = `${i},${j}`;
    if (!tiles.has(key)) {
      tiles.set(key, exToPaths(clipOp(ctIntersection, paths, [toClipRing([[west, north], [east, north], [east, south], [west, south]])])));
    }
    return tiles.get(key);
  };
}

// Is a point well inside a set of clipped paths?
function within(paths) {
  const inner = offsetPaths(paths, -0.03);
  return (x, z) => {
    const p = pt(x, z);
    let depth = 0;
    for (const path of inner) if (clipper.Clipper.PointInPolygon(p, path)) depth++;
    return depth % 2 === 1;
  };
}
