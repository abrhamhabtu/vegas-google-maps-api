import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decode } from '../landmarks/vendor/core/data.js';

globalThis.window = { THREE: {} };
const { buildLaneGraph, sample } = await import('../landmarks/vendor/map/lanegraph.js');
const { planIntersections } = await import('../landmarks/vendor/map/intersections.js');
const { planSignals } = await import('../landmarks/vendor/map/signalplan.js');
const data = decode(JSON.parse(readFileSync(new URL('../landmarks/footprints.json', import.meta.url))));
const graph = buildLaneGraph(data);
planIntersections(data, graph);
const approaches = new Set([1016480470, 423686315, 114697075, 423686233, 1016480469, 1436542129]);
const junctions = graph.intersections.filter(i => i.control === 'signal' &&
  i.legs.some(l => l.approaches.some(a => a.inbound && approaches.has(graph.edges[a.edge].way.id))));

test('both offset junctions have one supported signal for every incoming lane, tied to its movements', () => {
  const { arms, heads } = planSignals(graph);
  assert.equal(junctions.length, 2);
  for (const i of junctions) {
    const lanes = i.legs.flatMap(l => l.approaches.filter(a => a.inbound).flatMap(a => graph.edges[a.edge].lanes));
    const group = heads.filter(h => h.i === i);
    assert.equal(group.length, lanes.length);
    for (const id of lanes) {
      const head = group.find(h => h.greens.has(graph.lanes[id].next[0]));
      assert.ok(head, 'missing signal for lane ' + id);
      assert.deepEqual(head.greens, new Set(graph.lanes[id].next));
      assert.ok(arms.some(a => a.yaw === head.yaw &&
        Math.hypot(head.x - a.px, head.z - a.pz) + Math.hypot(head.x - a.ax, head.z - a.az)
          <= Math.hypot(a.px - a.ax, a.pz - a.az) + 0.01), 'unattached signal for lane ' + id);
    }
  }
});

test('the shared boulevard has an open path through both junctions and a single mapped south crossing', async () => {
  const { junctionPlan } = await import('../world/bellagio-paris.mjs');
  const { pointInRing, fromClipRing } = await import('../world/resort-drive-kit.mjs');
  const plan = junctionPlan(graph);
  const contains = polygons => {
    const shapes = polygons.map(p => [fromClipRing(p.outer), p.holes.map(fromClipRing)]);
    return (x, z) => shapes.some(([ring, holes]) => pointInRing(x, z, ring) && !holes.some(h => pointInRing(x, z, h)));
  };
  const paved = contains(plan.pavement);
  const paint = contains(plan.white);
  for (const { px, pz } of planSignals(graph).arms) {
    if (pointInRing(px, pz, plan.section)) assert.ok(!paved(px, pz), 'signal pole on the roadway');
  }
  for (const i of junctions) for (const leg of i.legs) for (const a of leg.approaches) {
    if (!a.inbound) continue;
    for (const id of graph.edges[a.edge].lanes) for (const k of graph.lanes[id].next) {
      const line = graph.lanes[k].line;
      for (let d = 0; d <= line.length; d += 0.4) {
        const q = sample(line, d);
        for (const side of [-1.19, 0, 1.19]) {
          const x = q.x - q.hz * side, z = q.z + q.hx * side;
          if (pointInRing(x, z, plan.section)) assert.ok(paved(x, z), 'blocked turn at ' + [x, z]);
        }
      }
    }
  }
  const bars = z => Array.from({ length: 420 }, (_, i) => paint(122 + i / 10, z)).filter(Boolean).length;
  assert.ok(bars(587.8) > 100);
  for (const z of [499, 541, 545]) assert.ok(bars(z) < 20);
});

test('all three left-turn pockets reach usable width before the ONLY stencil', async () => {
  const { boundaryAt } = await import('../landmarks/vendor/map/lanegraph.js');
  for (const i of junctions) for (const leg of i.legs) for (const a of leg.approaches) {
    const edge = graph.edges[a.edge];
    if (!a.inbound || edge.lanes.length < 7) continue;
    const station = edge.ref.length - a.stopAt - 13;
    for (let j = 0; j < 3; j++) {
      const width = boundaryAt(edge, j + 1, station) - boundaryAt(edge, j, station);
      assert.ok(width >= 2.95, 'turn lane ' + j + ' is only ' + width + ' m wide');
    }
  }
});
