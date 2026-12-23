// Two mapped nodes can sit centimetres apart on a bend. Offsetting that sliver
// by half a multi-lane carriageway turns it around, so the joint heading reads
// as a U-turn and the taper throws every lane sideways (it put ARIA's valet
// lanes through the Lumia fountain). Drop the redundant node before offsetting.
const SLIVER = 2.5;

function normalAt(pts, i) {
  let nx = 0, nz = 0;
  for (const k of [i - 1, i]) {
    if (k < 0 || k + 1 >= pts.length) continue;
    const dx = pts[k + 1][0] - pts[k][0], dz = pts[k + 1][1] - pts[k][1];
    const length = Math.hypot(dx, dz) || 1;
    nx -= dz / length;
    nz += dx / length;
  }
  const length = Math.hypot(nx, nz) || 1;
  return [nx / length, nz / length];
}

function foldsAt(pts, i, reach) {
  const dx = pts[i + 1][0] - pts[i][0], dz = pts[i + 1][1] - pts[i][1];
  const length = Math.hypot(dx, dz);
  if (length > SLIVER) return false;
  const [ax, az] = normalAt(pts, i), [bx, bz] = normalAt(pts, i + 1);
  // Mitres lengthen an interior offset, so ask for a little more than zero.
  const margin = length * length * 0.2;
  return [-reach, reach].some(d =>
    (dx + (bx - ax) * d) * dx + (dz + (bz - az) * d) * dz <= margin);
}

export function dropFoldedNodes(points, heights, reach) {
  let pts = points, y = heights;
  for (let i = 0; pts.length > 2 && i < pts.length - 1;) {
    if (!foldsAt(pts, i, reach)) { i++; continue; }
    // Way ends are shared with the next road and must stay put.
    const drop = i === 0 ? 1 : i === pts.length - 2 ? i : i + 1;
    pts = pts.filter((_, k) => k !== drop);
    y = y.filter((_, k) => k !== drop);
    i = Math.max(0, i - 1);
  }
  return { pts, y };
}

const MAX_HANDLE = 7;
const visRefCache = new WeakMap();

// The curved centreline of a mapped road. The pavement, its paint and the lanes cars follow all
// come from this one line, so a car can never sit to the side of its own road.
export function smoothCenterline(e, makeLine) {
    let cached = visRefCache.get(e);
    if (cached) return cached;
    const ref = e.ref, pts = ref.pts, ys = ref.y, n = pts.length;
    if (n < 3 || e.southStrip || e.stripCorridor || e.joinAcross || e.rampJoin) {
        visRefCache.set(e, ref);
        return ref;
    }
    const tangents = new Array(n);
    for (let i = 1; i < n - 1; i++) {
        const ax = pts[i][0] - pts[i - 1][0], az = pts[i][1] - pts[i - 1][1], la = Math.hypot(ax, az) || 1;
        const bx = pts[i + 1][0] - pts[i][0], bz = pts[i + 1][1] - pts[i][1], lb = Math.hypot(bx, bz) || 1;
        if ((ax * bx + az * bz) / (la * lb) < 0.25) { tangents[i] = null; continue; }
        const ux = ax / la + bx / lb, uz = az / la + bz / lb, lu = Math.hypot(ux, uz) || 1;
        tangents[i] = [ux / lu, uz / lu];
    }
    const chordDir = (i, j)=>{
        const dx = pts[j][0] - pts[i][0], dz = pts[j][1] - pts[i][1], l = Math.hypot(dx, dz) || 1;
        return [dx / l, dz / l];
    };
    const d0 = chordDir(0, 1), d1 = chordDir(n - 2, n - 1);
    const reflect = (d, t)=>{
        if (!t) return d;
        const k = 2 * (d[0] * t[0] + d[1] * t[1]);
        const rx = k * d[0] - t[0], rz = k * d[1] - t[1], rl = Math.hypot(rx, rz) || 1;
        return (rx * d[0] + rz * d[1]) / rl > 0.4 ? [rx / rl, rz / rl] : d;
    };
    tangents[0] = reflect(d0, tangents[1]);
    tangents[n - 1] = reflect(d1, tangents[n - 2]);
    const outPts = [], outY = [];
    for (let i = 0; i < n - 1; i++) {
        const p0 = pts[i], p1 = pts[i + 1], y0 = ys[i], y1 = ys[i + 1];
        const dx = p1[0] - p0[0], dz = p1[1] - p0[1], L = Math.hypot(dx, dz);
        outPts.push(p0);
        outY.push(y0);
        if (L > 2.2) {
            const ux = dx / L, uz = dz / L;
            const ta = tangents[i] ?? [ux, uz], tb = tangents[i + 1] ?? [ux, uz];
            if (ta[0] * ux + ta[1] * uz < 0.9965 || tb[0] * ux + tb[1] * uz < 0.9965) {
                const steps = Math.max(2, Math.min(8, Math.ceil(L / 2.2)));
                // Bend near the ends only. A handle that grows with the segment bows a long straight sideways.
                const s = Math.min(L * 0.36, MAX_HANDLE);
                for (let k = 1; k < steps; k++) {
                    const u = k / steps, u2 = u * u, u3 = u2 * u;
                    const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
                    outPts.push([
                        h00 * p0[0] + h10 * ta[0] * s + h01 * p1[0] + h11 * tb[0] * s,
                        h00 * p0[1] + h10 * ta[1] * s + h01 * p1[1] + h11 * tb[1] * s
                    ]);
                    outY.push(y0 + (y1 - y0) * u);
                }
            }
        }
    }
    outPts.push(pts[n - 1]);
    outY.push(ys[n - 1]);
    const vis = makeLine(outPts, outY);
    if (vis.length > 1e-6 && ref.length > 0) {
        const scale = ref.length / vis.length;
        for (let i = 0; i < vis.cum.length; i++) vis.cum[i] *= scale;
        vis.length = ref.length;
    }
    visRefCache.set(e, vis);
    return vis;
}
