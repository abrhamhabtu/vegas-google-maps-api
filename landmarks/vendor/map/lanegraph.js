// Adapted from abrhamhabtu/vegas-strip-v2; see landmarks/PROVENANCE.md.
import { dropFoldedNodes, smoothCenterline } from '../../../world/lane-folds.mjs';
import { convexHull } from './geom.js';
import { isSouthStripRoad, roundSouthStripRoad, southStripLaneCount } from '../../../world/south-strip-roads.mjs';
import { openPullUpLane, parisCentredLanes, parisDriveLaneCount, parisDriveTurns } from '../../../world/paris-drive-roads.mjs';
import { bellagioWayHeights, isBellagioFlattenedBridge } from '../../../world/bellagio-drive-roads.mjs';
import { isStripCorridorRoad } from '../../../world/strip-corridor-pavement.mjs';
import { isSupersededStripSpan, opensFlush, stripLaneCount, stripLaneWidth, stripLeftEdge, wynnGateShape, wynnMedianInset } from '../../../world/strip-streets.mjs';
export const CLASS = {
    motorway: 'motorway',
    motorway_link: 'ramp',
    trunk: 'arterial',
    trunk_link: 'ramp',
    primary: 'arterial',
    primary_link: 'collector',
    secondary: 'arterial',
    secondary_link: 'collector',
    tertiary: 'collector',
    tertiary_link: 'collector',
    unclassified: 'local',
    residential: 'local',
    living_street: 'local',
    service: 'service',
    busway: 'service'
};
const DEFAULT_MPH = {
    motorway: 65,
    ramp: 45,
    arterial: 45,
    collector: 35,
    local: 25,
    service: 15
};
export const LANE_W = {
    motorway: 3.7,
    ramp: 3.7,
    arterial: 3.5,
    collector: 3.4,
    local: 3.3,
    service: 3.0
};
export function makeLine(pts, y) {
    const cum = [
        0
    ];
    for(let i = 1; i < pts.length; i++)cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    return {
        pts,
        y,
        cum,
        length: cum[cum.length - 1]
    };
}
export function boundaryAt(e, i, at) {
    if (e.joinAcross) {
        const t = Math.max(0, Math.min(1, at / e.ref.length));
        return e.jointStart[i] + (e.jointEnd[i] - e.jointStart[i]) * t;
    }
    const base = i * e.laneWidth;
    let d = 0;
    const ease = (t)=>{
        const k = Math.max(0, Math.min(1, t));
        return k * k * (3 - 2 * k);
    };
    if (e.jointStart && e.taperStart) d += (e.jointStart[i] - base) * ease(1 - at / e.taperStart);
    if (e.jointEnd && e.taperEnd) d += (e.jointEnd[i] - base) * ease(1 - (e.ref.length - at) / e.taperEnd);
    const inset = wynnMedianInset(e, at);
    return base + d + (inset ? inset * (1 - i / e.lanes.length) : 0);
}
export function offsetBy(line, f, mitreStart, mitreEnd) {
    const n = line.pts.length, out = [];
    for(let i = 0; i < n; i++){
        const [x, z] = line.pts[i];
        let nx = 0, nz = 0;
        const acc = (a, b)=>{
            const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1;
            nx += -dz / L;
            nz += dx / L;
        };
        if (i > 0) acc(line.pts[i - 1], line.pts[i]);
        if (i < n - 1) acc(line.pts[i], line.pts[i + 1]);
        const L = Math.hypot(nx, nz) || 1;
        nx /= L;
        nz /= L;
        let k = 1;
        if (i > 0 && i < n - 1) {
            const b = line.pts[i + 1], dx = b[0] - x, dz = b[1] - z, Ld = Math.hypot(dx, dz) || 1;
            k = Math.min(2, 1 / Math.max(0.5, nx * (-dz / Ld) + nz * (dx / Ld)));
        }
        const m = i === 0 ? mitreStart : i === n - 1 ? mitreEnd : undefined;
        if (m) {
            nx = m[0];
            nz = m[1];
            k = 1;
        }
        const d = f(line.cum[i]);
        out.push([
            x + nx * d * k,
            z + nz * d * k
        ]);
    }
    return makeLine(out, line.y.slice());
}
export function boundaryLine(e, i) {
    return edgeLine(e, (at)=>boundaryAt(e, i, at));
}
export function edgeLine(e, f) {
    return offsetBy(e.ref, f, e.mitreStart, e.mitreEnd);
}
function densify(line, a, b, step) {
    const pts = [], y = [];
    for(let i = 0; i < line.pts.length - 1; i++){
        pts.push(line.pts[i]);
        y.push(line.y[i]);
        const s0 = line.cum[i], s1 = line.cum[i + 1], n = Math.ceil((s1 - s0) / step);
        for(let k = 1; k < n; k++){
            const at = s0 + (s1 - s0) * k / n;
            if (at > a && at < b) continue;
            const t = k / n, p = line.pts[i], q = line.pts[i + 1];
            pts.push([
                p[0] + (q[0] - p[0]) * t,
                p[1] + (q[1] - p[1]) * t
            ]);
            y.push(line.y[i] + (line.y[i + 1] - line.y[i]) * t);
        }
    }
    pts.push(line.pts[line.pts.length - 1]);
    y.push(line.y[line.y.length - 1]);
    return makeLine(pts, y);
}

// A Strip way is often split a few metres after a turn pocket opens. Squeezing the whole lane
// shift into that stub makes every lane jog sideways, so let the shift run on into the next piece.
const SHIFT_LENGTH = 28;
function carryShortTapers(edges) {
    const ease = t => t * t * (3 - 2 * t);
    for (const e of edges) {
        if (!e.stripCorridor || e.joinAcross || e.ref.length > 24) continue;
        for (const atStart of [true, false]) {
            const joint = atStart ? e.jointStart : e.jointEnd;
            const on = edges[atStart ? e.next : e.prev];
            if (!joint || (atStart ? e.jointEnd : e.jointStart) || !on || on.lanes.length !== e.lanes.length) continue;
            if (on.laneWidth !== e.laneWidth || (atStart ? on.jointStart : on.jointEnd)) continue;
            const base = joint.map((_, i) => i * e.laneWidth);
            if (Math.max(...joint.map((v, i) => Math.abs(v - base[i]))) < 0.8) continue;
            const room = on.ref.length - ((atStart ? on.taperEnd : on.taperStart) ?? 0);
            const total = Math.min(SHIFT_LENGTH, e.ref.length + room * 0.9);
            const left = 1 - ease(Math.min(1, e.ref.length / total));
            const between = joint.map((v, i) => base[i] + (v - base[i]) * left);
            const rest = total - e.ref.length;
            e.jointStart = atStart ? joint : between;
            e.jointEnd = atStart ? between : joint;
            e.joinAcross = true;
            if (atStart) { on.jointStart = between; on.taperStart = rest; }
            else { on.jointEnd = between; on.taperEnd = rest; }
            on.ref = densify(on.ref, on.taperStart ?? 0, on.ref.length - (on.taperEnd ?? 0), 3);
            break;
        }
    }
}

// Some link ways meet at the mapped centreline even though they feed an outside lane.
// Use the added lane's cross-section when the lane counts and through alignment agree.
function alignRampBranches(edges, nodes) {
    const byRoad = new Map();
    const isMinor = (e)=>e.cls === 'service' || e.cls === 'local';
    const fitBranch = (road, branch, split, m, lo, hi, reachScale = 0.72)=>{
        const bAt = split ? 0 : branch.ref.length;
        const p = sample(road.ref, split ? road.ref.length : 0);
        const b = sample(branch.ref, bAt);
        const width = hi - lo;
        const dx = p.x + lo * m[0] - b.x, dz = p.z + lo * m[1] - b.z;
        const reach = Math.min(44, branch.ref.length * reachScale,
            branch.ref.length - (split ? branch.taperEnd ?? 0 : branch.taperStart ?? 0));
        const minorJoin = isMinor(road) || isMinor(branch);
        if (reach < Math.max(minorJoin ? 8 : 10, Math.hypot(dx, dz) * (minorJoin ? 2.2 : 3))) return null;
        return { branch, split, m, dx, dz, reach, width, tx: (p.hx - b.hx) * 0.72, tz: (p.hz - b.hz) * 0.72 };
    };
    const applyJoin = ({ branch, split, m, dx, dz, reach, width, tx, tz })=>{
        const { ref } = branch, end = split ? reach : ref.length - reach;
        const stations = [...ref.cum, end];
        const steps = Math.ceil(reach / 2);
        for (let i = 1; i < steps; i++) stations.push(split ? reach * i / steps : ref.length - reach * i / steps);
        stations.sort((a, b)=>a - b);
        const pts = [], y = [];
        let previous = -Infinity;
        for (const station of stations) {
            if (station - previous < 1e-5) continue;
            previous = station;
            const p = sample(ref, station), d = split ? station : ref.length - station;
            const t = Math.min(1, d / reach), u = 1 - t;
            const shift = u * u * (1 + 2 * t), tangent = u * u * d * (split ? 1 : -1);
            pts.push([p.x + dx * shift + tx * tangent, p.z + dz * shift + tz * tangent]);
            y.push(p.y);
        }
        branch.ref = makeLine(pts, y);
        const join = Array.from({ length: branch.lanes.length + 1 }, (_, i)=>i * width / branch.lanes.length);
        if (split) {
            branch.mitreStart = m;
            branch.jointStart = join;
            branch.taperStart = reach;
        } else {
            branch.mitreEnd = m;
            branch.jointEnd = join;
            branch.taperEnd = reach;
        }
        branch.rampJoin = true;
    };
    for (const node of nodes.values()) {
        if (node.id < 0) continue;
        // Handle multi-branch Y-fans (elevated valet fans + motorway_link Y-splits/merges)
        for (const split of [true, false]) {
            const singles = split ? node.inEdges : node.outEdges;
            const multis = split ? node.outEdges : node.inEdges;
            if (singles.length !== 1 || multis.length < 2) continue;
            const road = edges[singles[0]];
            const branches = multis.map(id=>edges[id]);
            if (!road.oneway || branches.some(b=>!b.oneway)) continue;
            const totalBranchLanes = branches.reduce((s, b)=>s + b.lanes.length, 0);
            const rampFork = road.cls === 'ramp' && branches.every(b=>b.cls === 'ramp');
            if (totalBranchLanes !== road.lanes.length) continue;
            if (!rampFork && (!(road.elevated || branches.some(b=>b.elevated)) || (!isMinor(road) && !branches.some(isMinor)))) continue;
            const roadAt = split ? road.ref.length : 0;
            const p = sample(road.ref, roadAt);
            const m = (split ? road.mitreEnd : road.mitreStart) ?? [-p.hz, p.hx];
            const minDot = rampFork ? 0.72 : 0.55;
            const ok = branches.every(b=>{
                const q = sample(b.ref, split ? 0 : b.ref.length);
                const qFar = sample(b.ref, split ? Math.min(14, b.ref.length) : Math.max(0, b.ref.length - 14));
                return Math.abs(p.y - q.y) <= 0.25 && p.hx * q.hx + p.hz * q.hz > minDot &&
                    (!rampFork || p.hx * qFar.hx + p.hz * qFar.hz > 0.58);
            });
            if (!ok) continue;
            const mLen2 = m[0] * m[0] + m[1] * m[1] || 1;
            const ordered = branches.map(b=>{
                const dAway = Math.min(18, b.ref.length * 0.65);
                const s = sample(b.ref, split ? dAway : b.ref.length - dAway);
                const lat = ((s.x - p.x) * m[0] + (s.z - p.z) * m[1]) / mLen2;
                return { b, lat };
            }).sort((a, b)=>a.lat - b.lat);
            let slot = 0;
            const plans = [];
            let allFit = true;
            for (const { b } of ordered) {
                const lo = boundaryAt(road, slot, roadAt);
                const hi = boundaryAt(road, slot + b.lanes.length, roadAt);
                slot += b.lanes.length;
                const plan = fitBranch(road, b, split, m, lo, hi, rampFork ? 0.72 : 0.85);
                if (!plan) { allFit = false; break; }
                plans.push(plan);
            }
            if (allFit && plans.length) {
                road.rampJoin = true;
                for (const plan of plans) applyJoin(plan);
            }
        }
        const split = node.inEdges.length === 1 && node.outEdges.length === 2;
        const merge = node.inEdges.length === 2 && node.outEdges.length === 1;
        if (!split && !merge) continue;
        const road = edges[(split ? node.inEdges : node.outEdges)[0]];
        const pair = (split ? node.outEdges : node.inEdges).map(id=>edges[id]);
        const minorNode = isMinor(road) || pair.some(isMinor);
        const through = pair.find(e=>split ? road.next === e.id : e.next === road.id) ??
            pair.find(e=>road.way.name && e.way.name === road.way.name && e.lanes.length >= road.lanes.length - 2);
        if (!through || !road.oneway || !through.oneway) continue;
        const branch = pair.find(e=>e !== through);
        if (branch.rampJoin) continue;
        const raised = minorNode && (road.elevated || branch.elevated || through.elevated);
        const motorwayRamp = road.cls === 'motorway' && through.cls === 'motorway' && branch.cls === 'ramp';
        const namedLink = !!road.way.name && road.way.name === through.way.name && (branch.way.hw.endsWith('_link') || branch.cls === 'ramp');
        if (!raised && !motorwayRamp && !namedLink) continue;
        const added = road.lanes.length - through.lanes.length;
        const roadAt = split ? road.ref.length : 0, throughAt = split ? 0 : through.ref.length;
        const p = sample(road.ref, roadAt), q = sample(through.ref, throughAt);
        const b = sample(branch.ref, split ? 0 : branch.ref.length);
        const m = (split ? road.mitreEnd : road.mitreStart) ?? [-p.hz, p.hx];
        const turn = p.hx * b.hz - p.hz * b.hx;
        if (Math.abs(p.y - b.y) > 0.25 || p.hx * b.hx + p.hz * b.hz < 0.72 || Math.abs(turn) < 0.035) continue;
        const left = split ? turn < 0 : turn > 0;
        let lo, hi;
        if (added === branch.lanes.length && added > 0) {
            const first = left ? 0 : through.lanes.length;
            const throughFirst = left ? added : 0;
            const roadLeft = boundaryAt(road, throughFirst, roadAt);
            const roadRight = boundaryAt(road, throughFirst + through.lanes.length, roadAt);
            const throughLeft = boundaryAt(through, 0, throughAt);
            const throughRight = boundaryAt(through, through.lanes.length, throughAt);
            const endpointGap = (a, c)=>Math.hypot(p.x - q.x + m[0] * (a - c), p.z - q.z + m[1] * (a - c));
            if (Math.max(endpointGap(roadLeft, throughLeft), endpointGap(roadRight, throughRight)) > 0.4) continue;
            lo = boundaryAt(road, first, roadAt);
            hi = boundaryAt(road, first + added, roadAt);
            if (Math.abs(hi - lo - added * branch.laneWidth) > 0.75) continue;
        } else if ((raised || motorwayRamp || namedLink && (road.elevated || through.elevated)) &&
            added === 0 && road.lanes.length === through.lanes.length && branch.lanes.length <= 2) {
            // Side exit/entry branch peeling off the outer edge of a motorway or elevated road
            const bw = branch.lanes.length * branch.laneWidth;
            if (left) {
                lo = boundaryAt(road, 0, roadAt);
                hi = lo + bw;
            } else {
                hi = boundaryAt(road, road.lanes.length, roadAt);
                lo = hi - bw;
            }
        } else {
            continue;
        }
        const plan = fitBranch(road, branch, split, m, lo, hi, 0.72);
        if (!plan) continue;
        if (!byRoad.has(road)) byRoad.set(road, []);
        byRoad.get(road).push({ ...plan, left });
    }
    for (const [road, joins] of byRoad) {
        const [a, b] = joins;
        // The same auxiliary lane can run from a merge straight to the next exit.
        // Keep that cross-section continuous through the intervening way.
        road.joinAcross = !!(b && a.left === b.left && road.jointStart && road.jointEnd &&
            road.jointStart.every((v, i)=>Math.abs(v - road.jointEnd[i]) < 0.4));
        if (road.joinAcross) road.rampJoin = true;
        for (const join of joins) {
            applyJoin(join);
            road.rampJoin = true;
        }
    }
}
export function offset(line, d) {
    const n = line.pts.length;
    const out = [];
    for(let i = 0; i < n; i++){
        const [x, z] = line.pts[i];
        let nx = 0, nz = 0;
        const acc = (a, b)=>{
            const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1;
            nx += -dz / L;
            nz += dx / L;
        };
        if (i > 0) acc(line.pts[i - 1], line.pts[i]);
        if (i < n - 1) acc(line.pts[i], line.pts[i + 1]);
        const L = Math.hypot(nx, nz) || 1;
        nx /= L;
        nz /= L;
        let s = 1;
        if (i > 0 && i < n - 1) {
            const b = line.pts[i + 1], dx = b[0] - x, dz = b[1] - z, Ld = Math.hypot(dx, dz) || 1;
            s = Math.min(2, 1 / Math.max(0.5, nx * (-dz / Ld) + nz * (dx / Ld)));
        }
        out.push([
            x + nx * d * s,
            z + nz * d * s
        ]);
    }
    return makeLine(out, line.y.slice());
}
export function sample(line, s) {
    s = Math.max(0, Math.min(line.length, s));
    let lo = 0, hi = line.cum.length - 1;
    while(hi - lo > 1){
        const m = lo + hi >> 1;
        if (line.cum[m] <= s) lo = m;
        else hi = m;
    }
    const L = line.cum[hi] - line.cum[lo];
    const t = L > 1e-6 ? (s - line.cum[lo]) / L : 0;
    const a = line.pts[lo], b = line.pts[hi];
    const dx = b[0] - a[0], dz = b[1] - a[1], D = Math.hypot(dx, dz) || 1;
    return {
        x: a[0] + dx * t,
        z: a[1] + dz * t,
        y: line.y[lo] + (line.y[hi] - line.y[lo]) * t,
        hx: dx / D,
        hz: dz / D
    };
}
function parseTurns(tag, n) {
    if (tag) {
        const parts = tag.split('|');
        while(parts.length > n && parts.filter((p)=>p === 'left').length >= 3 && parts[0] === 'left')parts.shift();
        while(parts.length > n && parts[parts.length - 1] === '')parts.pop();
        if (parts.length === n) {
            return parts.map((p)=>{
                const m = new Set();
                for (const t of p.split(';')){
                    if (/left/.test(t) && !/merge/.test(t)) m.add('left');
                    else if (/right/.test(t) && !/merge/.test(t)) m.add('right');
                    else if (t === 'reverse') m.add('uturn');
                    else if (/merge/.test(t)) m.add('merge');
                    else m.add('through');
                }
                return [
                    ...m
                ];
            });
        }
    }
    return Array.from({
        length: n
    }, (_, i)=>{
        const m = [
            'through'
        ];
        if (i === 0) m.push('left');
        if (i === n - 1) m.push('right');
        return m;
    });
}
export function isPassage(r) {
    if (!r.tn) return false;
    // Grade-separated underground tunnels (e.g. Wilbur Clark Desert Inn superarterial,
    // Vegas Loop / Resorts World Connectors) run beneath the Strip and must not cut y=0.
    if ((r.layer ?? 0) < 0 && (
        r.hw === 'primary' || r.hw === 'primary_link' || r.hw === 'motorway' || r.hw === 'motorway_link' ||
        /Loop|Connector/i.test(r.name ?? '')
    )) return false;
    let L = 0;
    for(let i = 1; i < r.pts.length; i++)L += Math.hypot(r.pts[i][0] - r.pts[i - 1][0], r.pts[i][1] - r.pts[i - 1][1]);
    return L <= 150;
}
export function isDrivable(r) {
    if (r.tn && !isPassage(r) || !CLASS[r.hw]) return false;
    if (r.hw === 'service' && (r.svc === 'drive-through' || r.svc === 'emergency_access')) return false;
    if (r.access === 'no') return false;
    return true;
}
function joinDanglingEnds(ways) {
    const inflow = new Map(), outflow = new Map();
    const bump = (m, n)=>m.set(n, (m.get(n) ?? 0) + 1);
    for (const w of ways)w.n.forEach((nd, i)=>{
        const first = i === 0, last = i === w.n.length - 1;
        if (w.ow === 1 ? !first : w.ow === -1 ? !last : true) bump(inflow, nd);
        if (w.ow === 1 ? !last : w.ow === -1 ? !first : true) bump(outflow, nd);
    });
    const stranded = (w, atStart, node)=>{
        if (!w.ow) return (inflow.get(node) ?? 0) + (outflow.get(node) ?? 0) <= 2;
        const entering = w.ow === 1 ? atStart : !atStart;
        return entering ? !inflow.get(node) : !outflow.get(node);
    };
    const cell = 40, grid = new Map();
    const entriesOf = new Map();
    const put = (w, i)=>{
        const a = w.pts[i], b = w.pts[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(L / cell));
        for(let k = 0; k <= n; k++){
            const key = `${Math.floor((a[0] + (b[0] - a[0]) * k / n) / cell)},${Math.floor((a[1] + (b[1] - a[1]) * k / n) / cell)}`;
            if (!grid.has(key)) grid.set(key, []);
            const entry = [
                w,
                i
            ];
            grid.get(key).push(entry);
            if (!entriesOf.has(w)) entriesOf.set(w, []);
            entriesOf.get(w).push(entry);
        }
    };
    for (const w of ways)for(let i = 0; i < w.pts.length - 1; i++)put(w, i);
    let nextId = -1, joined = 0;
    const tryEnd = (w, atStart)=>{
        const i = atStart ? 0 : w.n.length - 1, node = w.n[i];
        if (!stranded(w, atStart, node)) return;
        if (w.y && w.y[i] > 1.2) return;
        const p = w.pts[i];
        let best = w.hw === 'service' || w.hw.endsWith('_link') ? 34 : 16;
        let hit = null;
        const cx = Math.floor(p[0] / cell), cz = Math.floor(p[1] / cell);
        for(let a = -2; a <= 2; a++)for(let b = -2; b <= 2; b++)for (const [o, seg] of grid.get(`${cx + a},${cz + b}`) ?? []){
            if (o === w || w.layer !== o.layer) continue;
            const u = o.pts[seg], v = o.pts[seg + 1];
            if (!u || !v || o.y && (o.y[seg] > 1 || o.y[seg + 1] > 1)) continue;
            const dx = v[0] - u[0], dz = v[1] - u[1], t = Math.max(0, Math.min(1, ((p[0] - u[0]) * dx + (p[1] - u[1]) * dz) / (dx * dx + dz * dz || 1)));
            const x = u[0] + dx * t, z = u[1] + dz * t, d = Math.hypot(x - p[0], z - p[1]);
            const needIn = !w.ow || (w.ow === 1 ? atStart : !atStart);
            const L2 = Math.hypot(dx, dz), at = t * L2;
            const endNode = at < 2 ? o.n[seg] : L2 - at < 2 ? o.n[seg + 1] : null;
            if (endNode !== null && !(needIn ? inflow.get(endNode) : outflow.get(endNode))) continue;
            if (d < best) {
                best = d;
                hit = {
                    o,
                    seg,
                    t,
                    x,
                    z
                };
            }
        }
        if (!hit) return;
        const { o, seg } = hit;
        const L = Math.hypot(o.pts[seg + 1][0] - o.pts[seg][0], o.pts[seg + 1][1] - o.pts[seg][1]);
        let target;
        if (hit.t * L < 2) target = o.n[seg];
        else if ((1 - hit.t) * L < 2) target = o.n[seg + 1];
        else {
            target = nextId--;
            o.pts.splice(seg + 1, 0, [
                hit.x,
                hit.z
            ]);
            o.n.splice(seg + 1, 0, target);
            if (o.y) o.y.splice(seg + 1, 0, o.y[seg] + (o.y[seg + 1] - o.y[seg]) * hit.t);
            for (const e of entriesOf.get(o) ?? [])if (e[1] > seg) e[1]++;
            put(o, seg);
            put(o, seg + 1);
        }
        const nx = target;
        if (atStart) {
            w.n.unshift(nx);
            w.pts.unshift([
                hit.x,
                hit.z
            ]);
            if (w.y) w.y.unshift(w.y[0]);
        } else {
            w.n.push(nx);
            w.pts.push([
                hit.x,
                hit.z
            ]);
            if (w.y) w.y.push(w.y[w.y.length - 1]);
        }
        bump(inflow, node);
        bump(outflow, node);
        bump(inflow, nx);
        bump(outflow, nx);
        joined++;
    };
    for (const w of ways){
        tryEnd(w, true);
        tryEnd(w, false);
    }
    return joined;
}
export function buildLaneGraph(data) {
    const inheritedLanes = new Map();
    {
        const at = new Map();
        for (const r of data.roads)for (const n of [
            r.n[0],
            r.n[r.n.length - 1]
        ]){
            const l = at.get(n);
            if (l) l.push(r);
            else at.set(n, [
                r
            ]);
        }
        for(let pass = 0; pass < 4; pass++)for (const r of data.roads){
            if (r.lanes !== undefined || inheritedLanes.has(r.id) || !r.name) continue;
            let n = Infinity;
            for (const end of [
                r.n[0],
                r.n[r.n.length - 1]
            ])for (const o of at.get(end) ?? []){
                if (o === r || o.name !== r.name || !!o.ow !== !!r.ow) continue;
                n = Math.min(n, o.lanes ?? inheritedLanes.get(o.id) ?? Infinity);
            }
            if (n !== Infinity) inheritedLanes.set(r.id, n);
        }
    }
    const ways = data.roads.filter(isDrivable);
    joinDanglingEnds(ways);
    const use = new Map();
    for (const w of ways)w.n.forEach((nd, i)=>use.set(nd, (use.get(nd) ?? 0) + (i === 0 || i === w.n.length - 1 ? 1 : 2)));
    const edges = [];
    const lanes = [];
    const nodes = new Map();
    const nodeAt = (id, p, y)=>{
        let n = nodes.get(id);
        if (!n) nodes.set(id, n = {
            id,
            x: p[0],
            z: p[1],
            y,
            inEdges: [],
            outEdges: []
        });
        return n;
    };
    for (const w of ways){
        const southStrip = isSouthStripRoad(w);
        const stripCorridor = !southStrip && isStripCorridorRoad(w);
        const cuts = [
            0
        ];
        for(let i = 1; i < w.n.length - 1; i++)if ((use.get(w.n[i]) ?? 0) > 2) cuts.push(i);
        cuts.push(w.n.length - 1);
        const cls = CLASS[w.hw];
        const mph = w.mph ?? DEFAULT_MPH[cls];
        const ys = bellagioWayHeights(w) ?? w.y ?? w.pts.map(()=>0);
        for(let c = 0; c < cuts.length - 1; c++){
            const a = cuts[c], b = cuts[c + 1];
            if (isSupersededStripSpan(w, a, b)) continue;
            const pts = w.pts.slice(a, b + 1), y = ys.slice(a, b + 1);
            if (pts.length < 2) continue;
            const customTurn = parisDriveTurns(w);
            const rawTurn = customTurn ?? (w.ow === 1 ? w.turn ?? w.tf : w.ow === -1 ? w.turn ?? w.tb : undefined);
            const turnCount = rawTurn ? rawTurn.split('|').length : undefined;
            const known = parisDriveLaneCount(w) ?? (southStrip ? southStripLaneCount(w) : undefined) ?? stripLaneCount(w) ?? w.lanes ?? inheritedLanes.get(w.id);
            const turnInflatedByEmptyPipe = !!(rawTurn && w.lanes !== undefined && rawTurn.endsWith('||'));
            const total = (turnCount && known && turnCount > known && !turnInflatedByEmptyPipe ? turnCount : known) ?? turnCount ?? (w.ow ? cls === 'service' ? 1 : cls === 'ramp' ? 1 : 2 : cls === 'arterial' ? 4 : 2);
            let laneW = stripLaneWidth(w, total, cls, southStrip, stripCorridor) ?? LANE_W[cls];
            if (w.w && total > 0) laneW = Math.min(4.2, Math.max(2.8, w.w / total));
            let dirs;
            const rev = ()=>pts.slice().reverse();
            if (w.ow === 1) dirs = [
                {
                    pts,
                    y,
                    n: total,
                    turn: customTurn ?? (w.turn ?? w.tf),
                    from: w.n[a],
                    to: w.n[b]
                }
            ];
            else if (w.ow === -1) dirs = [
                {
                    pts: rev(),
                    y: y.slice().reverse(),
                    n: total,
                    turn: w.turn ?? w.tb,
                    from: w.n[b],
                    to: w.n[a]
                }
            ];
            else {
                const nf = w.lf ?? Math.max(1, Math.floor(total / 2));
                const nb = w.lb ?? Math.max(1, total - nf - (total % 2 === 1 && total >= 3 && !w.lf ? 1 : 0));
                dirs = [
                    {
                        pts,
                        y,
                        n: nf,
                        turn: w.tf,
                        from: w.n[a],
                        to: w.n[b]
                    },
                    {
                        pts: rev(),
                        y: y.slice().reverse(),
                        n: nb,
                        turn: w.tb,
                        from: w.n[b],
                        to: w.n[a]
                    }
                ];
            }
            const made = [];
            const centre = !w.ow && total % 2 === 1 && total >= 3 && !w.lf ? laneW / 2 : 0;
            for (const d of dirs){
                const oneway = !!w.ow;
                const shape = southStrip || stripCorridor ? roundSouthStripRoad(d.pts, d.y) : wynnGateShape(w, d.pts, d.y);
                const clean = dropFoldedNodes(shape.pts, shape.y, d.n * laneW * (w.ow ? 0.5 : 1));
                const base = makeLine(clean.pts, clean.y);
                const ref = oneway ? offset(base, -(stripLeftEdge(w) ?? (parisCentredLanes(w) ?? d.n) * laneW / 2)) : centre ? offset(base, centre) : base;
                const e = {
                    id: edges.length,
                    way: w,
                    cls,
                    fromNode: d.from,
                    toNode: d.to,
                    ref,
                    lanes: [],
                    laneWidth: laneW,
                    mph,
                    turns: parseTurns(d.turn, d.n),
                    explicitTurns: !!d.turn,
                    southStrip,
                    stripCorridor,
                    oneway,
                    elevated: !isBellagioFlattenedBridge(w) && d.y.some((v)=>v > 0.4)
                };
                edges.push(e);
                made.push(e.id);
                nodeAt(d.from, d.pts[0], d.y[0]).outEdges.push(e.id);
                nodeAt(d.to, d.pts[d.pts.length - 1], d.y[d.y.length - 1]).inEdges.push(e.id);
                for(let i = 0; i < d.n; i++){
                    const lane = {
                        id: lanes.length,
                        edge: e.id,
                        index: i,
                        line: offset(ref, (i + 0.5) * laneW),
                        width: laneW,
                        next: [],
                        prev: [],
                        connector: false,
                        movement: 'through'
                    };
                    lanes.push(lane);
                    e.lanes.push(lane.id);
                }
                e.lanes.forEach((lid, i)=>{
                    if (i > 0) lanes[lid].left = e.lanes[i - 1];
                    if (i < e.lanes.length - 1) lanes[lid].right = e.lanes[i + 1];
                });
            }
            if (made.length === 2) {
                edges[made[0]].twin = made[1];
                edges[made[1]].twin = made[0];
            }
        }
    }
    // Reconcile elevation mismatches across shared nodes (e.g. covered/tunnel continuations or ramps)
    // so vehicles and bridge decks transition smoothly instead of hitting vertical cliffs.
    {
        const yChanged = new Set();
        const adjustEnd = (e, atStart, targetY, maxBlend = 60)=>{
            const y = e.ref.y.slice(), last = y.length - 1;
            const oldY = atStart ? y[0] : y[last];
            const delta = targetY - oldY;
            if (Math.abs(delta) < 0.05) return;
            const len = Math.max(e.ref.length, 0.1);
            const blend = Math.min(len, maxBlend);
            for (let k = 0; k < y.length; k++) {
                const dist = atStart ? e.ref.cum[k] : len - e.ref.cum[k];
                if (dist >= blend) continue;
                const t = 1 - dist / blend;
                const smooth = t * t * (3 - 2 * t);
                y[k] = Math.max(0, y[k] + delta * smooth);
            }
            if (atStart) y[0] = targetY;
            else y[last] = targetY;
            e.ref = makeLine(e.ref.pts, y);
            e.elevated = y.some((v)=>v > 0.4);
            yChanged.add(e.id);
        };
        for (const [id, node] of nodes) {
            if (id < 0) continue;
            const ends = [];
            for (const ei of node.inEdges) ends.push({ e: edges[ei], atStart: false, y: edges[ei].ref.y.at(-1) });
            for (const ei of node.outEdges) ends.push({ e: edges[ei], atStart: true, y: edges[ei].ref.y[0] });
            if (ends.length < 2) continue;
            const min = Math.min(...ends.map(o=>o.y)), max = Math.max(...ends.map(o=>o.y));
            if (max - min <= 0.12) continue;
            const groundCount = ends.filter(o=>o.y <= 0.08).length;
            const raisedCount = ends.filter(o=>o.y > 0.2).length;
            let targetY;
            if (groundCount >= 2 && raisedCount === 1) {
                // Single ramp meeting a ground-level grid intersection (e.g. Bellagio edge 6594): anchor to ground
                targetY = 0;
            } else if (groundCount >= 1 && raisedCount >= 1 && ends.every(o=>o.y <= 0.08 || o.y > 0.2) && ends.length === 2) {
                // 1-to-1 continuation where one piece was tagged tunnel/ground (e.g. Bellagio 5960 -> 5963)
                targetY = max;
            } else if (groundCount >= 2 && raisedCount >= 2 && max - min > 1.2) {
                // Unrelated elevated bridge sharing an OSM node? Only adjust small mismatches cleanly
                continue;
            } else {
                const primary = ends.reduce((a, b)=>(b.e.lanes.length > a.e.lanes.length || b.y > a.y && b.e.lanes.length === a.e.lanes.length) ? b : a);
                targetY = primary.y;
            }
            for (const o of ends) {
                if (isBellagioFlattenedBridge(o.e.way)) continue;
                if (Math.abs(o.y - targetY) > 0.05) {
                    const maxB = targetY === 0 || o.y <= 0.08 ? Math.max(25, Math.min(70, o.e.ref.length)) : Math.min(28, o.e.ref.length * 0.85);
                    adjustEnd(o.e, o.atStart, targetY, maxB);
                }
            }
            node.y = targetY;
        }
        for (const eid of yChanged) {
            const e = edges[eid];
            e.lanes.forEach((lid, i)=>{
                lanes[lid].line = offset(e.ref, (i + 0.5) * e.laneWidth);
            });
        }
    }
    for(let pass = 0; pass < 2; pass++)for (const e of edges){
        if (e.ref.length > 45 || (e.way.turn ?? e.way.tf)) continue;
        const preds = (nodes.get(e.fromNode)?.inEdges ?? []).map((i)=>edges[i]).filter((p)=>(p.way.turn || p.way.tf) && p.lanes.length === e.lanes.length && p.twin !== e.id);
        const same = preds.filter((p)=>{
            if (p.way.name && e.way.name && p.way.name !== e.way.name) return false;
            const a = p.ref.pts, b = e.ref.pts, ax = a[a.length - 1][0] - a[a.length - 2][0], az = a[a.length - 1][1] - a[a.length - 2][1], bx = b[1][0] - b[0][0], bz = b[1][1] - b[0][1];
            return (ax * bx + az * bz) / ((Math.hypot(ax, az) || 1) * (Math.hypot(bx, bz) || 1)) > 0.7;
        });
        if (same.length === 1) {
            e.turns = same[0].turns.map((t)=>[
                    ...t
                ]);
            e.explicitTurns = true;
        }
    }
    const heading = (l, start)=>{
        const i = start ? 0 : l.pts.length - 2;
        const a = l.pts[i], b = l.pts[i + 1], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1;
        return [
            dx / L,
            dz / L
        ];
    };
    const isSideBranch = (e, hx, hz, out, mainIsLink)=>{
        if (e.cls === 'service') return true;
        if (!mainIsLink && e.cls !== 'ramp' && /_link$/.test(e.way.hw) && e.oneway) {
            const [ex, ez] = heading(e.ref, out);
            const cross = hx * ez - hz * ex;
            return hx * ex + hz * ez > 0.35 && (out ? cross > 0.05 : cross < -0.05);
        }
        return false;
    };
    const pedSigNodes = new Set(data.crossings.filter((c)=>/traffic_signals/.test(c.k ?? '')).map((c)=>c.id));
    for (const node of nodes.values()){
        for (const inId of node.inEdges){
            const A = edges[inId];
            const outs = node.outEdges.filter((o)=>edges[o].twin !== inId);
            if (!outs.length) continue;
            let B;
            if (outs.length === 1) {
                const cand = edges[outs[0]];
                if (node.inEdges.filter((i)=>edges[i].twin !== cand.id).length === 1) B = cand;
            }
            if (!B && A.cls !== 'service' && A.cls !== 'local' && !pedSigNodes.has(node.id)) {
                const aLink = /_link$/.test(A.way.hw);
                const [ax, az] = heading(A.ref, false);
                const mainOuts = outs.filter((o)=>{
                    const eo = edges[o];
                    return eo.cls === A.cls && /_link$/.test(eo.way.hw) === aLink && eo.oneway === A.oneway;
                });
                if (mainOuts.length === 1) {
                    const cand = edges[mainOuts[0]];
                    const [bx, bz] = heading(cand.ref, true);
                    const otherOuts = outs.filter((o)=>o !== cand.id);
                    const otherIns = node.inEdges.filter((i)=>i !== A.id && edges[i].twin !== cand.id);
                    if (otherOuts.every((o)=>isSideBranch(edges[o], ax, az, true, aLink)) && otherIns.every((i)=>isSideBranch(edges[i], bx, bz, false, aLink))) {
                        B = cand;
                    }
                }
            }
            if (!B || A.id === B.id) continue;
            const [ax, az] = heading(A.ref, false), [bx, bz] = heading(B.ref, true);
            if (ax * bx + az * bz < Math.cos(32 * Math.PI / 180) || A.oneway !== B.oneway) continue;
            A.next = B.id;
            B.prev = A.id;
        }
    }
    for (const A of edges){
        if (A.next === undefined) continue;
        const B = edges[A.next];
        const [ax, az] = heading(A.ref, false), [bx, bz] = heading(B.ref, true);
        let tx = ax + bx, tz = az + bz;
        const tl = Math.hypot(tx, tz) || 1;
        tx /= tl;
        tz /= tl;
        const pa = A.ref.pts[A.ref.pts.length - 1], pb = B.ref.pts[0];
        const r = ((pb[0] - pa[0]) * tx + (pb[1] - pa[1]) * tz) / 2;
        A.ref.pts[A.ref.pts.length - 1] = [
            pa[0] + tx * r,
            pa[1] + tz * r
        ];
        B.ref.pts[0] = [
            pb[0] - tx * r,
            pb[1] - tz * r
        ];
        A.ref = makeLine(A.ref.pts, A.ref.y);
        B.ref = makeLine(B.ref.pts, B.ref.y);
        const cos = Math.max(0.85, tx * ax + tz * az);
        const m = [
            -tz / cos,
            tx / cos
        ];
        A.mitreEnd = m;
        B.mitreStart = m;
    }
    const tapered = new Set();
    const oneways = new Map();
    for (const e of edges){
        if (!e.oneway || e.cls !== 'arterial' && e.cls !== 'collector') continue;
        for (const p of e.ref.pts){
            const k = `${Math.floor(p[0] / 40)},${Math.floor(p[1] / 40)}`;
            const l = oneways.get(k);
            if (!l) oneways.set(k, [
                e
            ]);
            else if (l[l.length - 1] !== e) l.push(e);
        }
    }
    const medianRoom = (e)=>{
        let room = 40;
        for (const d of [
            0.02,
            0.25,
            0.5,
            0.75,
            0.98
        ]){
            const m = sample(e.ref, e.ref.length * d), nx = -m.hz, nz = m.hx, cx = Math.floor(m.x / 40), cz = Math.floor(m.z / 40);
            for(let i = -1; i <= 1; i++)for(let j = -1; j <= 1; j++)for (const o of oneways.get(`${cx + i},${cz + j}`) ?? []){
                if (o === e) continue;
                const pts = o.ref.pts;
                for(let k = 0; k + 1 < pts.length; k++){
                    const a = pts[k], b = pts[k + 1], sx = b[0] - a[0], sz = b[1] - a[1], L2 = sx * sx + sz * sz || 1;
                    if (sx * m.hx + sz * m.hz > -0.5 * Math.sqrt(L2)) continue;
                    const t = Math.max(0, Math.min(1, ((m.x - a[0]) * sx + (m.z - a[1]) * sz) / L2));
                    const dx = a[0] + sx * t - m.x, dz = a[1] + sz * t - m.z, side = dx * nx + dz * nz;
                    if (side < 0 && Math.abs(dx * m.hx + dz * m.hz) < 30) room = Math.min(room, -side);
                }
            }
        }
        return room;
    };
    for (const A of edges){
        if (A.next === undefined) continue;
        const B = edges[A.next];
        const nA = A.lanes.length, nB = B.lanes.length;
        const pa = sample(A.ref, A.ref.length), pb = sample(B.ref, 0);
        const wideIsA = nA > nB || nA === nB && A.ref.length >= B.ref.length;
        const W = wideIsA ? A : B, N = wideIsA ? B : A;
        const pw = wideIsA ? pa : pb, pn = wideIsA ? pb : pa;
        const nW = W.lanes.length, nN = N.lanes.length, extra = nW - nN;
        const mj = wideIsA ? A.mitreEnd : B.mitreStart;
        const mj2 = mj[0] * mj[0] + mj[1] * mj[1];
        let D = ((pn.x - pw.x) * mj[0] + (pn.z - pw.z) * mj[1]) / mj2;
        const maxExtra = W.cls === 'motorway' || W.cls === 'ramp' ? 4 : 3;
        if (Math.abs(D) > 9 || extra > maxExtra) continue;
        const right = (t)=>!!t && t.length === 1 && t[0] === 'right';
        const left = (t)=>!!t && t.length > 0 && t.every((m)=>m === 'left' || m === 'uturn');
        const countLeft = (e)=>{
            const idx = e.turns.findIndex((t)=>!left(t));
            return idx < 0 ? left(e.turns[0]) ? e.lanes.length : 0 : idx;
        };
        const countRight = (e)=>{
            let c = 0;
            for(let i = e.lanes.length - 1; i >= 0; i--){
                if (right(e.turns[i])) c++;
                else break;
            }
            return c;
        };
        const jNode = nodes.get(A.toNode);
        const hasSlipAtJoint = [
            ...jNode.inEdges,
            ...jNode.outEdges
        ].some((ei)=>ei !== A.id && ei !== B.id && edges[ei].twin !== A.id && edges[ei].twin !== B.id && /_link$/.test(edges[ei].way.hw));
        const onRight = !W.oneway || right(W.turns[nW - 1]) && !left(W.turns[0]);
        const leftW = countLeft(W), leftN = countLeft(N), rightW = countRight(W), rightN = countRight(N);
        const tagged = W.turns.some((t)=>left(t) || right(t));
        const nTagged = N.turns.some((t)=>left(t) || right(t));
        const skip = !W.oneway ? 0 : hasSlipAtJoint ? Math.min(extra, Math.max(0, leftW - leftN)) : tagged && nTagged ? rightW > rightN && leftW <= leftN ? 0 : Math.min(extra, Math.max(0, leftW - leftN)) : tagged ? Math.min(extra, leftW) : onRight ? 0 : extra;
        const inStripReviewed = !!(W.southStrip || W.stripCorridor || N.southStrip || N.stripCorridor);
        if (extra > 0 && W.oneway && pw.y < 3 && (wideIsA ? A.prev : B.next) === undefined) {
            let S = D - skip * W.laneWidth;
            if (inStripReviewed) {
                const maxShift = Math.min(1.5, extra * W.laneWidth * 0.35);
                S = Math.max(-maxShift, Math.min(maxShift, S));
                if (S < 0) S = -Math.min(-S, Math.max(0, medianRoom(W) - 2.2));
            } else if (S < 0) {
                S = -Math.min(-S, Math.max(0, medianRoom(W) - 1));
            }
            if (Math.abs(S) > 0.05) {
                W.ref = makeLine(offsetBy(W.ref, ()=>S, W.mitreStart, W.mitreEnd).pts, W.ref.y);
                D -= S;
            }
        } else if (!inStripReviewed && extra > 0 && N.oneway && pn.y < 3) {
            const chain = [];
            let cur = N, len = 0;
            while(cur && cur.lanes.length === nN && len + cur.ref.length < 75 && chain.length < 2){
                chain.push(cur);
                len += cur.ref.length;
                const nxtId = wideIsA ? cur.next : cur.prev;
                cur = nxtId !== undefined ? edges[nxtId] : undefined;
            }
            if (!cur && chain.length) {
                let S = D - skip * W.laneWidth;
                if (-S < 0) {
                    const room = Math.min(...chain.map((e)=>Math.max(0, medianRoom(e) - 1)));
                    S = Math.min(S, room);
                }
                if (Math.abs(S) > 0.05) {
                    for (const e of chain)e.ref = makeLine(offsetBy(e.ref, ()=>-S, e.mitreStart, e.mitreEnd).pts, e.ref.y);
                    D -= S;
                }
            }
        }
        const joint = Array.from({
            length: nW + 1
        }, (_, i)=>D + Math.max(0, hasSlipAtJoint && skip === 0 ? i - skip : Math.min(nN, i - skip)) * N.laneWidth);
        const moved = joint.some((v, i)=>Math.abs(v - i * W.laneWidth) > 0.04);
        const map = Array.from({
            length: nA
        }, (_, i)=>nA >= nB ? i - skip >= 0 && i - skip < nB ? i - skip : -1 : i + skip);
        A.laneMap = map;
        if (!moved || !wideIsA && opensFlush(B.way)) continue;
        const move = Math.max(...joint.map((v, i)=>Math.abs(v - i * W.laneWidth)));
        const want = Math.max(36, Math.min(move * (W.cls === 'motorway' || W.cls === 'ramp' ? 28 : 16), W.cls === 'motorway' || W.cls === 'ramp' ? 400 : 110));
        const hasOtherTaper = wideIsA ? !!A.taperStart : !!B.taperEnd;
        const maxLen = W.ref.length * (hasOtherTaper ? 0.48 : 0.9);
        if (!W.southStrip && !W.stripCorridor && (W.cls === 'arterial' || W.cls === 'collector') && move > maxLen * 0.125) {
            const scale = maxLen * 0.125 / move;
            for(let i = 0; i <= nW; i++)joint[i] = i * W.laneWidth + (joint[i] - i * W.laneWidth) * scale;
        }
        if (wideIsA) {
            A.jointEnd = joint;
            A.taperEnd = want;
        } else {
            B.jointStart = joint;
            // The Paris Drive stop is 30 m upstream of the way end. Finish
            // opening all three left pockets before the approach markings.
            B.taperStart = B.way.id === 1016480470 ? Math.min(want, 28) : want;
        }
        tapered.add(W);
    }
    for (const e of tapered){
        const L = e.ref.length, both = e.taperStart && e.taperEnd;
        const maxSlope = (e.cls === 'arterial' || e.cls === 'collector') && e.jointStart ? 0.25 : 0.125;
        if (e.taperStart) {
            e.taperStart = Math.min(e.taperStart, both ? L * 0.48 : L * 0.9);
            if (!e.southStrip && !e.stripCorridor && (e.cls === 'arterial' || e.cls === 'collector') && e.jointStart) {
                const mv = Math.max(...e.jointStart.map((v, i)=>Math.abs(v - i * e.laneWidth)));
                const lim = Math.min(4.0, Math.max(e.taperStart * 0.125, mv <= 3.8 ? e.taperStart * maxSlope : e.taperStart * 0.125));
                if (mv > lim) {
                    const sc = lim / mv;
                    e.jointStart = e.jointStart.map((v, i)=>i * e.laneWidth + (v - i * e.laneWidth) * sc);
                }
            }
        }
        if (e.taperEnd) {
            e.taperEnd = Math.min(e.taperEnd, both ? L * 0.48 : L * 0.9);
            if (!e.southStrip && !e.stripCorridor && (e.cls === 'arterial' || e.cls === 'collector') && e.jointEnd) {
                const mv = Math.max(...e.jointEnd.map((v, i)=>Math.abs(v - i * e.laneWidth)));
                const lim = Math.min(4.0, Math.max(e.taperEnd * 0.125, mv <= 3.8 ? e.taperEnd * 0.25 : e.taperEnd * 0.125));
                if (mv > lim) {
                    const sc = lim / mv;
                    e.jointEnd = e.jointEnd.map((v, i)=>i * e.laneWidth + (v - i * e.laneWidth) * sc);
                }
            }
        }
        e.ref = densify(e.ref, e.taperStart ?? 0, L - (e.taperEnd ?? 0), 3);
    }
    // Guarantee opposing one-way Strip carriageways never overlap across the median.
    // Where wide turn pockets exceed raw centerline separation, gently shift outward
    // weighted toward the wider approach while keeping split joints aligned.
    {
        const stripOneway = edges.filter((e)=>e.oneway && !e.elevated && (e.southStrip || e.stripCorridor) &&
            e.cls === 'arterial' && e.way.name === 'South Las Vegas Boulevard');
        const MIN_MEDIAN = 1.05;
        for (let pass = 0; pass < 2; pass++){
            const shifts = new Map();
            for (const e of stripOneway){
                const samples = e.ref.length < 12 ? [0.5] : [0.15, 0.35, 0.5, 0.65, 0.85];
                let worstNeed = 0;
                for (const f of samples){
                    const s = e.ref.length * f;
                    const q = sample(e.ref, s), nx = -q.hz, nz = q.hx;
                    const b0 = boundaryAt(e, 0, s);
                    const px = q.x + nx * b0, pz = q.z + nz * b0;
                    const lx = q.hz, lz = -q.hx;
                    for (const o of stripOneway){
                        if (o === e) continue;
                        const opt = o.ref.pts;
                        for (let k = 0; k + 1 < opt.length; k++){
                            const a = opt[k], b = opt[k + 1];
                            const sx = b[0] - a[0], sz = b[1] - a[1], L2 = sx * sx + sz * sz || 1, L = Math.sqrt(L2);
                            if ((sx * q.hx + sz * q.hz) / L > -0.65) continue;
                            const t = Math.max(0, Math.min(1, ((px - a[0]) * sx + (pz - a[1]) * sz) / L2));
                            const oSt = o.ref.cum[k] + t * L;
                            const ob0 = boundaryAt(o, 0, oSt);
                            const onx = -sz / L, onz = sx / L;
                            const ox = a[0] + sx * t + onx * ob0, oz = a[1] + sz * t + onz * ob0;
                            const fwd = Math.abs((ox - px) * q.hx + (oz - pz) * q.hz);
                            if (fwd > 4) continue;
                            const gap = (ox - px) * lx + (oz - pz) * lz;
                            if (gap < MIN_MEDIAN && gap > -14) {
                                const need = MIN_MEDIAN - gap;
                                const share = e.lanes.length > o.lanes.length ? 0.78 : e.lanes.length < o.lanes.length ? 0.22 : 0.5;
                                worstNeed = Math.max(worstNeed, need * share);
                            }
                        }
                    }
                }
                if (worstNeed > 0.04) shifts.set(e, Math.min(worstNeed, 2.8));
            }
            if (!shifts.size) break;
            // Smooth shifts along connected Strip chains so adjacent same-width segments share gentle transitions.
            const smoothed = new Map(shifts);
            for (const e of stripOneway) {
                const sSelf = shifts.get(e) ?? 0;
                const prevE = e.prev !== undefined ? edges[e.prev] : null;
                const nextE = e.next !== undefined ? edges[e.next] : null;
                const sPrev = prevE && stripOneway.includes(prevE) ? (shifts.get(prevE) ?? 0) : sSelf;
                const sNext = nextE && stripOneway.includes(nextE) ? (shifts.get(nextE) ?? 0) : sSelf;
                const blended = Math.max(sSelf, 0.25 * sPrev + 0.5 * sSelf + 0.25 * sNext);
                if (blended > 0.04) smoothed.set(e, Math.min(blended, 2.8));
            }
            for (const [e, shift] of smoothed){
                e.ref = makeLine(offsetBy(e.ref, ()=>shift, e.mitreStart, e.mitreEnd).pts, e.ref.y);
                if (e.jointStart) {
                    const sp = e.prev !== undefined ? (smoothed.get(edges[e.prev]) ?? 0) : 0;
                    e.jointStart = e.jointStart.map((v)=>v + sp - shift);
                }
                if (e.jointEnd) {
                    const sn = e.next !== undefined ? (smoothed.get(edges[e.next]) ?? 0) : 0;
                    e.jointEnd = e.jointEnd.map((v)=>v + sn - shift);
                }
            }
            // Reconcile any residual shift differential across same-lane A -> B joints so midblock seams stay 0.00m flush.
            for (const A of stripOneway) {
                if (A.next === undefined) continue;
                const B = edges[A.next];
                if (!B || A.lanes.length !== B.lanes.length || A.jointEnd || B.jointStart) continue;
                const sA = smoothed.get(A) ?? 0, sB = smoothed.get(B) ?? 0;
                const diff = sA - sB;
                if (Math.abs(diff) <= 0.03) continue;
                const useA = A.ref.length >= B.ref.length;
                const T = useA ? A : B;
                const delta = useA ? -diff : diff;
                const joint = Array.from({ length: T.lanes.length + 1 }, (_, i)=>i * T.laneWidth + delta);
                const tLen = Math.min(T.ref.length * (T.taperStart || T.taperEnd ? 0.45 : 0.85), Math.max(18, Math.abs(delta) * 22));
                if (useA) { T.jointEnd = joint; T.taperEnd = tLen; }
                else { T.jointStart = joint; T.taperStart = tLen; }
                T.ref = densify(T.ref, T.taperStart ?? 0, T.ref.length - (T.taperEnd ?? 0), 3);
            }
        }
    }
    alignRampBranches(edges, nodes);
    carryShortTapers(edges);
    // Where hasSlipAtJoint left an outer lane untapered expecting a rampJoin, but the _link
    // could not geometrically align as a rampJoin, taper the extra outer lane cleanly to N's rim.
    for (const A of edges) {
        if (A.next === undefined) continue;
        const B = edges[A.next];
        if (A.lanes.length === B.lanes.length) continue;
        const jNode = nodes.get(A.toNode);
        const branchJoined = [...jNode.inEdges, ...jNode.outEdges].some((ei)=>
            ei !== A.id && ei !== B.id && edges[ei].twin !== A.id && edges[ei].twin !== B.id && edges[ei].rampJoin);
        if (branchJoined) continue;
        const wideIsA = A.lanes.length > B.lanes.length;
        const W = wideIsA ? A : B, N = wideIsA ? B : A;
        const curJoint = wideIsA ? A.jointEnd : B.jointStart;
        const p = sample(A.ref, A.ref.length), q = sample(B.ref, 0);
        const m = A.mitreEnd ?? [-p.hz, p.hx];
        const aR = boundaryAt(A, A.lanes.length, A.ref.length), bR = boundaryAt(B, B.lanes.length, 0);
        const stepR = Math.hypot(p.x + m[0] * aR - (q.x + m[0] * bR), p.z + m[1] * aR - (q.z + m[1] * bR));
        if (stepR <= 0.45) continue;
        const pw = wideIsA ? p : q, pn = wideIsA ? q : p;
        const mj2 = m[0] * m[0] + m[1] * m[1] || 1;
        const D = ((pn.x - pw.x) * m[0] + (pn.z - pw.z) * m[1]) / mj2;
        const nW = W.lanes.length, nN = N.lanes.length;
        const base0 = curJoint ? curJoint[0] : D;
        const clamped = Array.from({ length: nW + 1 }, (_, i)=>base0 + Math.min(nN, i) * N.laneWidth);
        const move = Math.max(...clamped.map((v, i)=>Math.abs(v - i * W.laneWidth)));
        const hasOther = wideIsA ? !!A.taperStart : !!B.taperEnd;
        const want = Math.min(W.ref.length * (hasOther ? 0.48 : 0.9), Math.max(24, Math.min(move * 16, 95)));
        if (wideIsA) { A.jointEnd = clamped; A.taperEnd = want; }
        else { B.jointStart = clamped; B.taperStart = want; }
        W.ref = densify(W.ref, W.taperStart ?? 0, W.ref.length - (W.taperEnd ?? 0), 3);
    }
    for (const e of edges) openPullUpLane(e, lanes);
    for (const e of edges){
        if (!e.southStrip && !e.stripCorridor && !e.rampJoin && e.next === undefined && e.prev === undefined) continue;
        e.lanes.forEach((id, i)=>{
            lanes[id].line = edgeLine(e, (at)=>(boundaryAt(e, i, at) + boundaryAt(e, i + 1, at)) / 2);
        });
    }
    // Cars follow the same curved centreline the pavement is drawn from.
    for (const e of edges){
        const curve = smoothCenterline(e, makeLine);
        if (curve === e.ref) continue;
        e.lanes.forEach((id, i)=>{
            lanes[id].line = offsetBy(curve, (at)=>(boundaryAt(e, i, at) + boundaryAt(e, i + 1, at)) / 2, e.mitreStart, e.mitreEnd);
        });
    }
    const connectorLine = (a, b)=>{
        const pa = sample(a.line, a.line.length), pb = sample(b.line, 0);
        const dist = Math.hypot(pb.x - pa.x, pb.z - pa.z);
        const pts = [], y = [];
        if (dist < 0.05) {
            pts.push([
                pa.x,
                pa.z
            ], [
                pa.x + pa.hx * 0.05,
                pa.z + pa.hz * 0.05
            ]);
            y.push(pa.y, pa.y);
        } else {
            const k = dist * 0.42, steps = Math.max(2, Math.min(16, Math.ceil(dist / 2.5)));
            for(let i = 0; i <= steps; i++){
                const t = i / steps, u = 1 - t;
                const bx = (p0, p1, p2, p3)=>u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
                pts.push([
                    bx(pa.x, pa.x + pa.hx * k, pb.x - pb.hx * k, pb.x),
                    bx(pa.z, pa.z + pa.hz * k, pb.z - pb.hz * k, pb.z)
                ]);
                y.push(pa.y + (pb.y - pa.y) * t);
            }
        }
        return makeLine(pts, y);
    };
    const connect = (fromLane, toLane, mv, node)=>{
        const a = lanes[fromLane], b = lanes[toLane];
        const conn = {
            id: lanes.length,
            edge: -1,
            index: 0,
            line: connectorLine(a, b),
            width: Math.min(a.width, b.width),
            next: [
                toLane
            ],
            prev: [
                fromLane
            ],
            connector: true,
            movement: mv,
            node
        };
        lanes.push(conn);
        a.next.push(conn.id);
        b.prev.push(conn.id);
    };
    for (const node of nodes.values()){
        for (const inId of node.inEdges){
            const ein = edges[inId];
            if (!ein.lanes.length) continue;
            const [hx, hz] = heading(ein.ref, false);
            const outs = [];
            let hairpin = null;
            for (const outId of node.outEdges){
                const eo = edges[outId];
                if (eo.twin === inId) continue;
                const [ox, oz] = heading(eo.ref, true);
                const ang = Math.atan2(hx * oz - hz * ox, hx * ox + hz * oz) * 180 / Math.PI;
                const isBranchOffThru = ein.next !== undefined && eo.id !== ein.next;
                const mv = Math.abs(ang) > 155 ? 'uturn' : isBranchOffThru ? ang >= -5 ? 'right' : 'left' : Math.abs(ang) < 35 ? 'through' : ang > 0 ? 'right' : 'left';
                if (mv !== 'uturn') outs.push({
                    e: eo,
                    mv
                });
                else hairpin = eo;
            }
            if (!outs.length && hairpin) outs.push({
                e: hairpin,
                mv: 'uturn'
            });
            if (!outs.length && ein.twin !== undefined && !edges[ein.twin].elevated) outs.push({
                e: edges[ein.twin],
                mv: 'uturn'
            });
            if (!outs.length) continue;
            const single = outs.length === 1;
            const avail = new Set(outs.map((o)=>o.mv));
            for (const o of outs){
                let src = ein.lanes.filter((l, i)=>{
                    if (lanes[l].pullUp) return false;
                    const al = ein.turns[i];
                    return single || al.includes(o.mv) || o.mv === 'through' && (al.includes('merge') || !al.some((m)=>avail.has(m)));
                });
                if (!src.length) src = [
                    o.mv === 'left' ? ein.lanes[0] : ein.lanes.findLast(l=>!lanes[l].pullUp)
                ];
                const dst = o.e.lanes.filter(l=>!lanes[l].pullUp), ns = src.length, nd = dst.length;
                if (!nd) continue;
                const goesOn = (e)=>{
                    const open = e.lanes.filter(l=>!lanes[l].pullUp);
                    const l = open.filter((_, i)=>e.turns[i].includes('through') || e.turns[i].includes('merge'));
                    return l.length ? l : open;
                };
                const thruIn = o.mv === 'through' ? goesOn(ein) : [], thruOut = o.mv === 'through' ? goesOn(o.e) : [];
                let thruShift = 0;
                if (thruIn.length) {
                    let bestGap = Infinity;
                    const lo = Math.min(0, thruOut.length - thruIn.length), hi = Math.max(0, thruOut.length - thruIn.length);
                    for(let off = lo; off <= hi; off++){
                        let gap = 0;
                        thruIn.forEach((l, q)=>{
                            const a = lanes[l].line, b = lanes[thruOut[Math.max(0, Math.min(thruOut.length - 1, q + off))]].line, pa = a.pts[a.pts.length - 1], pb = b.pts[0];
                            gap += Math.hypot(pa[0] - pb[0], pa[1] - pb[1]);
                        });
                        if (gap < bestGap) {
                            bestGap = gap;
                            thruShift = off;
                        }
                    }
                }
                for(let k = 0; k < ns; k++){
                    let j;
                    if (o.mv === 'left') j = Math.min(k, nd - 1);
                    else if (o.mv === 'right') j = Math.max(0, nd - ns + k);
                    else if (ein.next === o.e.id && ein.laneMap) {
                        j = ein.laneMap[ein.lanes.indexOf(src[k])];
                        if (j < 0) j = ein.lanes.indexOf(src[k]) < ein.laneMap.findIndex((v)=>v >= 0) ? 0 : nd - 1;
                    } else if (o.mv === 'through' && thruIn.includes(src[k])) {
                        j = dst.indexOf(thruOut[Math.max(0, Math.min(thruOut.length - 1, thruIn.indexOf(src[k]) + thruShift))]);
                    } else if (o.mv === 'through' && thruIn.length && thruOut.length) {
                        const me = ein.lanes.indexOf(src[k]), first = ein.lanes.indexOf(thruIn[0]), last = ein.lanes.indexOf(thruIn[thruIn.length - 1]);
                        const edge = me < first ? dst.indexOf(thruOut[Math.max(0, thruShift)]) + (me - first) : dst.indexOf(thruOut[Math.min(thruOut.length - 1, thruIn.length - 1 + thruShift)]) + (me - last);
                        j = Math.max(0, Math.min(nd - 1, edge));
                    } else {
                        j = nd - (ein.lanes.length - ein.lanes.indexOf(src[k]));
                        if (j < 0) j = single || ns === 1 ? 0 : -1;
                    }
                    if (j >= 0) connect(src[k], dst[j], o.mv, node.id);
                }
            }
        }
        const tidy = ()=>{
            const groups = new Map();
            for (const inId of node.inEdges)for (const l of edges[inId].lanes)for (const c of lanes[l].next){
                const to = lanes[c].next[0];
                if (lanes[c].movement !== 'through' || lanes[to].edge < 0) continue;
                const k = `${inId},${lanes[to].edge}`;
                const g = groups.get(k);
                if (g) g.push(c);
                else groups.set(k, [
                    c
                ]);
            }
            for (const [k, list] of groups){
                if (list.length < 2) continue;
                const [inId, outId] = k.split(',').map(Number);
                const srcAt = (c)=>edges[inId].lanes.indexOf(lanes[c].prev[0]), dstAt = (c)=>edges[outId].lanes.indexOf(lanes[c].next[0]);
                const bySrc = list.slice().sort((a, b)=>srcAt(a) - srcAt(b));
                const targets = bySrc.map(dstAt).sort((a, b)=>a - b);
                bySrc.forEach((c, i)=>{
                    const was = dstAt(c), want = targets[i];
                    if (was === want) return;
                    const a = lanes[lanes[c].prev[0]], oldTo = lanes[lanes[c].next[0]], newTo = lanes[edges[outId].lanes[want]];
                    oldTo.prev = oldTo.prev.filter((v)=>v !== c);
                    newTo.prev.push(c);
                    lanes[c].next = [
                        newTo.id
                    ];
                    lanes[c].line = connectorLine(a, newTo);
                });
            }
        };
        const nearest = (list, i, has)=>{
            for(let d = 1; d < list.length; d++)for (const k of [
                i - d,
                i + d
            ])if (k >= 0 && k < list.length && has(list[k])) return list[k];
            return -1;
        };
        for (const inId of node.inEdges){
            const ls = edges[inId].lanes;
            ls.forEach((l, i)=>{
                if (lanes[l].next.length || lanes[l].pullUp) return;
                const n = nearest(ls, i, (o)=>lanes[o].next.some((c)=>lanes[c].connector));
                if (n < 0) return;
                const via = lanes[lanes[n].next[0]], to = via.next[0];
                connect(l, to, via.movement ?? 'through', node.id);
            });
        }
        for (const outId of node.outEdges){
            const ls = edges[outId].lanes;
            ls.forEach((l, i)=>{
                if (lanes[l].prev.length || lanes[l].pullUp) return;
                const n = nearest(ls, i, (o)=>lanes[o].prev.some((c)=>lanes[c].connector));
                if (n < 0) return;
                const via = lanes[lanes[n].prev[0]], from = via.prev[0];
                connect(from, l, via.movement ?? 'through', node.id);
            });
        }
        tidy();
    }
    return {
        edges,
        lanes,
        nodes
    };
}
const masks = new WeakMap();
const airMasks = new WeakMap();
const fillets = new WeakMap();
export function cornerFillets(g) {
    const had = fillets.get(g);
    if (had && had.n === g.lanes.length) return had.list;
    const list = [], L = g.lanes, REACH = 10, seen = new Set();
    const minor = (id)=>{
        const c = g.edges[L[id].edge]?.cls;
        return c === 'service' || c === 'local';
    };
    for (const c of L){
        if (!c.connector || !c.prev.length || !c.next.length || c.line.y.some((v)=>v > 2.5)) continue;
        const before = c.prev[0], first = c.next[0];
        if (!minor(before) && !minor(first)) continue;
        if (L[before].line.y.some((v)=>v > 2.5) || L[first].line.y.some((v)=>v > 2.5)) continue;
        const pts = [];
        const back = L[before].line;
        for(let i = back.pts.length - 1, got = 0; i >= 0 && got < REACH; i--){
            pts.unshift(back.pts[i]);
            if (i > 0) got += Math.hypot(back.pts[i][0] - back.pts[i - 1][0], back.pts[i][1] - back.pts[i - 1][1]);
        }
        pts.push(...c.line.pts);
        let lane = first, got = 0;
        for(let hops = 0; hops < 8 && got < REACH; hops++){
            const line = L[lane].line;
            for(let i = 0; i < line.pts.length && got < REACH; i++){
                const q = pts[pts.length - 1], p = line.pts[i];
                got += Math.hypot(p[0] - q[0], p[1] - q[1]);
                pts.push(p);
            }
            const on = L[lane].next[0];
            if (on === undefined) break;
            lane = on;
        }
        const a = pts[0], b = pts[pts.length - 1], dx = b[0] - a[0], dz = b[1] - a[1], chord = Math.hypot(dx, dz) || 1;
        let depth = 0;
        for (const p of pts)depth = Math.max(depth, Math.abs((p[0] - a[0]) * dz - (p[1] - a[1]) * dx) / chord);
        if (depth < 1 || depth > 9 || chord > 34) continue;
        const k = `${Math.round(a[0])},${Math.round(a[1])},${Math.round(b[0])},${Math.round(b[1])}`;
        if (seen.has(k)) continue;
        seen.add(k);
        const hull = convexHull(pts);
        if (hull.length >= 3) list.push(hull);
    }
    fillets.set(g, {
        n: L.length,
        list
    });
    return list;
}
export function roadMask(g, withRaised = false) {
    const store = withRaised ? airMasks : masks, had = store.get(g);
    if (had && had.n === g.lanes.length) return had.test;
    const CELL = 24, grid = new Map();
    const key = (i, j)=>(i + 4096) * 8192 + (j + 4096);
    const ls = g.lanes;
    for(let id = 0; id < ls.length; id++){
        const l = ls[id];
        if (!withRaised && l.line.y.some((v)=>v > 2.5)) continue;
        let last = -1;
        const pts = l.raw ? [
            ...l.line.pts,
            ...l.raw.pts
        ] : l.line.pts;
        for(let k = 0; k < pts.length; k++){
            const a = pts[k], b = pts[Math.min(k + 1, pts.length - 1)], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (CELL * 0.5)) || 1;
            for(let t = 0; t <= n; t++){
                const c = key(Math.floor((a[0] + (b[0] - a[0]) * t / n) / CELL), Math.floor((a[1] + (b[1] - a[1]) * t / n) / CELL));
                if (c === last) continue;
                last = c;
                const cell = grid.get(c);
                if (!cell) grid.set(c, [
                    id
                ]);
                else if (cell[cell.length - 1] !== id) cell.push(id);
            }
        }
    }
    const hullGrid = new Map();
    for (const h of [
        ...g.hulls ?? [],
        ...cornerFillets(g)
    ]){
        let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
        for (const p of h){
            x0 = Math.min(x0, p[0]);
            x1 = Math.max(x1, p[0]);
            z0 = Math.min(z0, p[1]);
            z1 = Math.max(z1, p[1]);
        }
        for(let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++)for(let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++){
            const k = key(i, j), l = hullGrid.get(k);
            if (l) l.push(h);
            else hullGrid.set(k, [
                h
            ]);
        }
    }
    const inHull = (h, x, z)=>{
        let c = false;
        for(let i = 0, j = h.length - 1; i < h.length; j = i++){
            const a = h[i], b = h[j];
            if (a[1] > z !== b[1] > z && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
        }
        return c;
    };
    const hitPts = (pts, x, z, r2)=>{
        for(let k = 0, end = pts.length - 1; k < end; k++){
            const a = pts[k], b = pts[k + 1], dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz || 1;
            let t = ((x - a[0]) * dx + (z - a[1]) * dz) / L2;
            if (t < 0) t = 0; else if (t > 1) t = 1;
            const ex = x - a[0] - dx * t, ez = z - a[1] - dz * t;
            if (ex * ex + ez * ez < r2) return true;
        }
        return false;
    };
    const test = (x, z, margin = 0.8)=>{
        const ci = Math.floor(x / CELL), cj = Math.floor(z / CELL);
        const hulls = hullGrid.get(key(ci, cj));
        if (hulls) {
            for (let i = 0; i < hulls.length; i++) if (inHull(hulls[i], x, z)) return true;
        }
        for(let i = -1; i <= 1; i++)for(let j = -1; j <= 1; j++){
            const cell = grid.get(key(ci + i, cj + j));
            if (!cell) continue;
            for (let c = 0; c < cell.length; c++){
                const l = ls[cell[c]], r = l.width * 0.5 + margin, r2 = r * r;
                if (hitPts(l.line.pts, x, z, r2)) return true;
                if (l.raw && hitPts(l.raw.pts, x, z, r2)) return true;
            }
        }
        return false;
    };
    store.set(g, {
        n: g.lanes.length,
        test
    });
    return test;
}
