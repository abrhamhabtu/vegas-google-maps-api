import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

globalThis.window ??= { THREE: {} };
const { decode } = await import('../landmarks/vendor/core/data.js');
const { buildLaneGraph } = await import('../landmarks/vendor/map/lanegraph.js');
const { dropFoldedNodes } = await import('../world/lane-folds.mjs');

const data = decode(JSON.parse(readFileSync(new URL('../landmarks/footprints.json', import.meta.url), 'utf8')));
const graph = buildLaneGraph(data);

test('a sliver between two mapped nodes cannot turn a multi-lane arc around', () => {
  const pts = [[-121.7, 985.3], [-122, 985.7], [-123.6, 989.4], [-124.4, 993.4], [-124.2, 997.4]];
  const clean = dropFoldedNodes(pts, pts.map(() => 0), 4.5);
  assert.deepEqual(clean.pts[0], pts[0]);
  assert.deepEqual(clean.pts.at(-1), pts.at(-1));
  assert.equal(clean.pts.length, 4);
  assert.equal(clean.y.length, 4);
  const straight = [[0, 0], [1, 0], [2, 0], [30, 0]];
  assert.equal(dropFoldedNodes(straight, [0, 0, 0, 0], 6).pts.length, 4);
});

test('ARIA valet lanes circle the Lumia fountain without entering it', () => {
  const ring = graph.edges.filter(e => e.way.id === 1436983783 || e.way.id === 1041360091);
  assert.equal(ring.length, 2);
  for (const edge of ring) for (const id of edge.lanes) {
    const lane = graph.lanes[id];
    for (const [x, z] of lane.line.pts) {
      const r = Math.hypot(x + 108, z - 994);
      assert.ok(r > 12 && r < 24, `lane ${id} is ${r.toFixed(1)} m from the fountain at ${x},${z}`);
    }
    for (const next of lane.next) assert.notEqual(graph.lanes[next].movement, 'uturn');
  }
});

const { planIntersections } = await import('../landmarks/vendor/map/intersections.js');
const { boundaryAt, sample } = await import('../landmarks/vendor/map/lanegraph.js');
const { mainValetStops } = await import('../landmarks/vendor/map/valetstops.js');
const { planPath, routeIndex } = await import('../landmarks/vendor/sim/driver.js');
const { arrivesAt, ridePlaces, stopOn } = await import('../landmarks/vendor/sim/places.js');
const { FLUSH_MEDIAN } = await import('../world/strip-streets.mjs');
planIntersections(data, graph);
graph.valets = mainValetStops(graph);
const index = routeIndex(graph), places = ridePlaces(graph, data);

const onStrip = e => e.way.name === 'South Las Vegas Boulevard' && !e.internal && e.lanes.length > 0;
const heading = e => Math.sign(e.ref.pts[0][1] - e.ref.pts.at(-1)[1]); // 1 north, -1 south
const CENTER = ['Bellagio', 'Paris Las Vegas', 'The Cosmopolitan', 'ARIA', 'Planet Hollywood', 'Caesars Palace',
  'Horseshoe', 'Flamingo Las Vegas', 'Park MGM', 'The LINQ', "Harrah's"];

for (const name of CENTER) test(`a taxi can reach the ${name} valet and leave again from either side of the Strip`, () => {
  const place = places.find(p => p.name === name);
  assert.ok(place, 'has a drop-off');
  for (const dir of [1, -1]) {
    const from = graph.edges.filter(e => {
      const away = (e.ref.pts[0][1] - place.z) * dir;
      return onStrip(e) && heading(e) === dir && away > 250 && away < 420;
    }).sort((a, b) => Math.abs(a.ref.pts[0][1] - place.z) - Math.abs(b.ref.pts[0][1] - place.z))[0];
    const arrive = planPath(graph, index, { from: from.lanes, goal: arrivesAt(graph, place), heur: [place.x, place.z], stopS: stopOn(place) });
    const leave = planPath(graph, index, { at: [place.x, place.z], from: [place.lane], heur: [140, place.z],
      goal: lane => !lane.connector && graph.edges[lane.edge] && onStrip(graph.edges[lane.edge]) && heading(graph.edges[lane.edge]) === dir });
    for (const [leg, path] of [['arrival', arrive], ['departure', leave]]) {
      assert.ok(path, `${leg} ${dir > 0 ? 'northbound' : 'southbound'}`);
      // No teleports and no spinning on the spot.
      for (let i = 1; i < path.xs.length; i++) {
        const step = Math.hypot(path.xs[i] - path.xs[i - 1], path.zs[i] - path.zs[i - 1]);
        assert.ok(step < 2, `${leg} jumps ${step.toFixed(1)} m`);
        const turn = Math.abs(Math.atan2(Math.sin(path.heading[i] - path.heading[i - 1]), Math.cos(path.heading[i] - path.heading[i - 1])));
        assert.ok(turn < 0.6, `${leg} swings ${(turn * 57.3).toFixed(0)} degrees at ${path.xs[i].toFixed(1)},${path.zs[i].toFixed(1)}`);
      }
    }
    const end = Math.hypot(arrive.xs.at(-1) - place.x, arrive.zs.at(-1) - place.z);
    assert.ok(end < 1.5, `arrival stops ${end.toFixed(1)} m from the valet`);
    const start = Math.hypot(leave.xs[0] - place.x, leave.zs[0] - place.z);
    assert.ok(start < 1.5, `departure starts ${start.toFixed(1)} m from the valet`);
  }
});

test('Paris drop-offs use the pull-up lane, which cars only enter by changing lanes', () => {
  const paris = places.find(p => p.name === 'Paris Las Vegas');
  const lane = graph.lanes[paris.lane];
  assert.equal(lane.pullUp, true);
  for (const other of graph.lanes) if (other.connector) assert.ok(!other.next.includes(lane.id) && !other.prev.includes(lane.id));
});

test('northbound lanes run straight through the pocket that opens before Harmon', () => {
  const across = (id, lane, at) => {
    const e = graph.edges.filter(q => q.way.id === id).sort((a, b) => b.ref.length - a.ref.length)[0];
    const s = e.ref.length * at, q = sample(e.ref, s);
    return q.x - q.hz * (boundaryAt(e, lane, s) + boundaryAt(e, lane + 1, s)) / 2;
  };
  for (let through = 0; through < 4; through++) {
    const before = across(421263419, through, 0.8), after = across(759070569, through + 3, 0.3);
    assert.ok(Math.abs(before - after) < 1, `through lane ${through + 1} shifts ${(after - before).toFixed(2)} m`);
  }
  // The striped median stays between the two carriageways.
  assert.ok(across(759070569, 0, 0.5) - 1.6 > FLUSH_MEDIAN.east - 0.5);
});
