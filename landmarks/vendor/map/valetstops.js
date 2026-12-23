// Each stop belongs to a particular motor court in the project's OSM snapshot.
// The point chooses a station when a mapped way is split into several graph edges.
// In particular, parallel through roads, parking aisles and adjacent ground floors
// are often closer to the hotel pin than the driveway at its front desk.
export const MAIN_VALET = {
    'Mandalay Bay':      { way: 399554467,  point: [38, 2681] },
    'Luxor':             { way: 1228777218, point: [17, 2311] },
    'Excalibur':         { way: 567108267,  point: [4, 1841] },
    'New York-New York': { way: 567194712,  point: [-12, 1644] },
    'MGM Grand':         { way: 1314999420, point: [556, 1626] },
    'Park MGM':          { way: 960103362,  point: [-189, 1311] },
    'ARIA':              { way: 1041360091, point: [-122, 994] },
    'The Cosmopolitan':  { way: 1001701294, point: [-139, 750] },
    'Planet Hollywood':  { way: 1523651522, point: [322, 708] },
    'Paris Las Vegas':   { way: 111367827,  point: [256, 485] }, // Hotel side of the Arc de Triomphe rotary.
    'Horseshoe':         { way: 997393197,  point: [337, 236] },
    'Bellagio':          { way: 789702810,  point: [-63, 471] },
    'Caesars Palace':    { way: 1419057399, point: [4, 11] },
    'Flamingo Las Vegas':{ way: 402543957,  point: [515, -48] }, // East valet, entered from LINQ Lane.
    'The LINQ':          { way: 1013779501, point: [474, -269] },
    "Harrah's":          { way: 920891814,  point: [409, -349] },
    'The Venetian':      { way: 895497289,  point: [364, -558] }, // Front drive, beside the hotel lobby.
    'The Palazzo':       { way: 707357742,  point: [464, -863] },
    'Treasure Island':   { way: 936649572,  point: [296, -864] },
    'Wynn Las Vegas':    { way: 960111418,  point: [699, -1204] },
    'Encore':            { way: 931038118,  point: [917, -1469] },
    'Resorts World':     { way: 1016814798, point: [832, -2069] },
    'Fontainebleau':     { way: 1570482839, point: [1325, -2499] }, // Hotel check-in at the north entrance.
    'Circus Circus':     { way: 909954134,  point: [1048, -2272] },
    'Sahara':            { way: 476426293,  point: [1517, -2884] },
    'The STRAT':         { way: 730904172,  point: [1656, -3414] },
    'Rio':               { way: 909568673,  point: [-1218, -22] },
    'Palms':             { way: 611485170,  point: [-1827, 156] },
};

// Return a station on the actual polyline, including the interior of a long
// straight drive whose only OSM vertices may be well outside the arrival bay.
export function projectToDrive(line, x, z) {
    let best = Infinity, hit = null;
    for (let i = 0; i + 1 < line.pts.length; i++) {
        const [ax, az] = line.pts[i], [bx, bz] = line.pts[i + 1];
        const dx = bx - ax, dz = bz - az;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
        const px = ax + dx * t, pz = az + dz * t;
        const d2 = (x - px) ** 2 + (z - pz) ** 2;
        if (d2 < best) {
            best = d2;
            hit = { x: px, z: pz, s: line.cum[i] + t * (line.cum[i + 1] - line.cum[i]), d2 };
        }
    }
    return hit;
}

const indexes = new WeakMap();
const CELL = 64;
const key = (x, z) => (x + 32768) * 65536 + z + 32768;
function driveIndex(g) {
    if (indexes.has(g)) return indexes.get(g);
    const cells = new Map();
    for (const e of g.edges) {
        if (!['service', 'collector', 'local'].includes(e.cls) || !e.lanes.length || e.internal) continue;
        let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
        for (const [x, z] of e.ref.pts) {
            x0 = Math.min(x0, x); x1 = Math.max(x1, x);
            z0 = Math.min(z0, z); z1 = Math.max(z1, z);
        }
        for (let x = Math.floor(x0 / CELL); x <= Math.floor(x1 / CELL); x++) {
            for (let z = Math.floor(z0 / CELL); z <= Math.floor(z1 / CELL); z++) {
                const k = key(x, z);
                if (!cells.has(k)) cells.set(k, []);
                cells.get(k).push(e);
            }
        }
    }
    indexes.set(g, cells);
    return cells;
}

export function nearestDrive(g, [x, z], reach = 40, accepts = null) {
    const cells = driveIndex(g), seen = new Set();
    let best = reach * reach, hit = null;
    for (let i = Math.floor((x - reach) / CELL); i <= Math.floor((x + reach) / CELL); i++) {
        for (let j = Math.floor((z - reach) / CELL); j <= Math.floor((z + reach) / CELL); j++) {
            for (const e of cells.get(key(i, j)) ?? []) {
                if (seen.has(e)) continue;
                seen.add(e);
                const p = projectToDrive(e.ref, x, z);
                if (p && p.d2 < best && (!accepts || accepts(e))) {
                    best = p.d2;
                    hit = { edge: e.id, s: p.s, x: p.x, z: p.z };
                }
            }
        }
    }
    return hit;
}

export function mainValetStops(g) {
    const stops = [];
    for (const [name, { way, point }] of Object.entries(MAIN_VALET)) {
        const hit = nearestDrive(g, point, 40, e => e.way.id === way);
        if (!hit) continue;
        const e = g.edges[hit.edge], lane = g.lanes[e.lanes.at(-1)];
        const bay = projectToDrive(lane.line, ...point);
        if (bay) stops.push({ ...hit, name, main: true, lane: lane.id, x: bay.x, z: bay.z });
    }
    return stops;
}
