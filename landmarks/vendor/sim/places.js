// Adapted from abrhamhabtu/vegas-strip-v2; see landmarks/PROVENANCE.md.
import { latLonToXZ } from '../core/data.js';
import { mainValetStops, nearestDrive, projectToDrive } from '../map/valetstops.js';
import { ORIGIN, PLACES } from '../places.js';
const FROM_PLACES = [
    [
        'Sphere',
        'Sphere'
    ],
    [
        'T-Mobile Arena',
        'T-Mobile Arena'
    ],
    [
        'Allegiant Stadium',
        'Allegiant Stadium'
    ],
    [
        'Fremont Street',
        'Fremont Street Experience'
    ],
    [
        'Convention Center',
        'Las Vegas Convention Center'
    ],
    [
        'Welcome Sign',
        'Welcome to Fabulous Las Vegas'
    ]
];
export function ridePlaces(g, data) {
    const out = mainValetStops(g);
    const linked = (edge)=>{
        const flood = (dir)=>{
            const seen = new Set(g.edges[edge].lanes), stack = [
                ...seen
            ];
            while(stack.length && seen.size < 600)for (const w of g.lanes[stack.pop()][dir])if (!seen.has(w)) {
                seen.add(w);
                stack.push(w);
            }
            return seen.size >= 600;
        };
        return flood('next') && flood('prev');
    };
    const add = (name, c, reach)=>{
        const hit = nearestDrive(g, c, reach, e => linked(e.id));
        if (hit) out.push({ name, ...hit });
    };
    for (const [name, id] of FROM_PLACES){
        const p = PLACES.find((q)=>q.name === id);
        if (p) add(name, latLonToXZ(ORIGIN, p.lat, p.lon), 220);
    }
    return out.sort((a, b)=>a.name.replace(/^The /, '').localeCompare(b.name.replace(/^The /, '')));
}
export function arrivesAt(g, p) {
    if (p.lane !== undefined) return l => l.id === p.lane;
    const e = g.edges[p.edge];
    return (l)=>{
        if (l.connector) return false;
        if (l.edge === p.edge || e.twin !== undefined && l.edge === e.twin) return true;
        const edge = g.edges[l.edge];
        if (!edge || edge.internal || edge.elevated || edge.cls !== 'service' && edge.cls !== 'local' && edge.cls !== 'collector') return false;
        return l.line.pts.some((q)=>Math.hypot(q[0] - p.x, q[1] - p.z) < 16);
    };
}
export function stopOn(p) {
    return lane => projectToDrive(lane.line, p.x, p.z)?.s ?? null;
}
