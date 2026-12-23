// Cabinet proportions and lettering follow the front and rear National Register photographs:
// https://npgallery.nps.gov/AssetDetail/NRIS/09000284 . Local axes are east, up, south in metres.
const THREE = window.THREE;
import { latLonToXZ } from '../core/data.js';
import { theme } from '../core/theme.js';
import { ORIGIN, SIGN_LATLON } from '../places.js';
import { bakeStatic } from './bake.js';
export { SIGN_LATLON } from '../places.js';

const HALF_WIDTH = 3.05, HALF_HEIGHT = 1.50, CENTER_Y = 4.61;
const RED = '#d72633', BLUE = '#347bb2';

function outline(w, h) {
    const p = new THREE.Shape();
    p.moveTo(0, h);
    p.lineTo(w * .90, h * .32);
    p.bezierCurveTo(w * 1.035, h * .215, w * 1.035, -h * .215, w * .90, -h * .32);
    p.lineTo(0, -h);
    p.lineTo(-w * .90, -h * .32);
    p.bezierCurveTo(-w * 1.035, -h * .215, -w * 1.035, h * .215, -w * .90, h * .32);
    p.closePath();
    return p;
}

function canvasTexture(width, height, draw) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    draw(canvas.getContext('2d'));
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
}

// Paint into measured bounds so browser font metrics cannot push a line through the cabinet.
function block(ctx, text, x, y, w, h, color, font = 'bold 100px Arial', tracking = 0) {
    ctx.save();
    ctx.font = font;
    const metrics = ctx.measureText(text);
    const cap = metrics.actualBoundingBoxAscent;
    ctx.translate(x, y);
    ctx.scale(w / (metrics.width + tracking * (text.length - 1)), h / cap);
    ctx.fillStyle = color;
    if (tracking) {
        for (const letter of text) {
            ctx.fillText(letter, 0, cap);
            ctx.translate(ctx.measureText(letter).width + tracking, 0);
        }
    } else {
        ctx.fillText(text, 0, cap);
    }
    ctx.restore();
}

// The connected brush lettering is drawn in local sign coordinates. This keeps the
// strokes, high loops and exit swashes the same on phones without a script font.
function script(ctx, word, x, y, width, height) {
    const fabulous = 'M3 13 Q23 2 49 6 M27 7 Q21 23 9 43 M11 24 Q26 17 39 20 '
        + 'M53 22 C44 15 31 32 35 37 C40 43 53 26 57 20 L48 36 Q49 41 59 33 '
        + 'C71 24 83 4 80 3 C73 0 58 29 59 36 Q65 43 75 29 Q84 17 77 18 Q69 20 69 26 Q72 31 83 26 '
        + 'L94 20 L84 35 Q81 43 91 36 Q99 30 106 20 L98 35 Q99 42 109 32 '
        + 'C121 21 133 2 129 3 C121 3 108 30 109 35 Q111 42 123 30 '
        + 'C131 16 143 16 139 24 C136 32 125 42 122 35 Q121 31 129 24 Q137 28 147 21 '
        + 'L155 20 L145 35 Q143 42 152 37 Q161 31 168 20 L160 35 Q159 42 171 33 '
        + 'Q179 26 185 18 Q182 25 183 32 Q183 40 172 37 Q186 40 199 34';
    const comeBack = 'M34 11 C40 -4 17 1 7 19 C-5 43 16 49 34 30 '
        + 'C44 15 54 17 51 23 C48 32 38 41 35 35 Q33 29 42 22 Q49 27 56 22 '
        + 'L64 19 L57 37 Q70 19 75 20 Q78 20 70 34 Q85 17 89 21 L81 35 Q81 41 94 31 '
        + 'C110 22 106 15 98 21 C90 27 86 42 99 37 L111 29 '
        + 'M126 39 Q137 18 141 7 M130 10 C159 -3 168 6 158 15 Q152 20 140 21 '
        + 'C165 17 158 39 131 37 M177 22 C168 14 156 32 160 37 C165 42 177 26 181 20 '
        + 'L173 35 Q173 41 184 33 C190 25 195 16 201 21 Q204 25 197 26 '
        + 'M195 21 C180 28 178 43 193 37 Q200 34 206 28 L220 4 M202 37 '
        + 'Q210 22 220 21 Q227 20 210 30 Q215 37 226 37';
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(width / (word === 'Fabulous' ? 201 : 228), height / 45);
    ctx.strokeStyle = BLUE;
    ctx.lineWidth = 4.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke(new Path2D(word === 'Fabulous' ? fabulous : comeBack));
    ctx.restore();
}

function faceTexture(front) {
    return canvasTexture(1024, 512, ctx => {
        const enamel = ctx.createLinearGradient(0, 0, 0, 512);
        enamel.addColorStop(0, '#fffdf7');
        enamel.addColorStop(.55, '#fffcf9');
        enamel.addColorStop(1, '#e9e5e1');
        ctx.fillStyle = enamel;
        ctx.fillRect(0, 0, 1024, 512);
        if (front) {
            block(ctx, 'TO', 218, 152, 71, 35, BLUE, '500 100px Arial');
            script(ctx, 'Fabulous', 301, 131, 453, 77);
            block(ctx, 'LAS VEGAS', 118, 219, 788, 112, RED, '900 100px "Arial Black", Arial');
            block(ctx, 'NEVADA', 346, 358, 332, 38, BLUE, 'bold 100px Arial', 28);
        } else {
            block(ctx, 'DRIVE', 348, 68, 328, 80, RED);
            block(ctx, 'CAREFULLY', 90, 166, 844, 113, RED);
            script(ctx, 'Come Back', 205, 285, 612, 89);
            block(ctx, 'SOON', 365, 393, 294, 49, BLUE, 'italic bold 100px Arial', 7);
        }
    });
}

function coinAtlas(neon) {
    const size = 128;
    return canvasTexture(1024, size, ctx => {
        const tube = (r, stroke, weight) => {
            ctx.beginPath();
            ctx.arc(0, 0, r, 0, Math.PI * 2);
            ctx.strokeStyle = stroke;
            ctx.lineWidth = weight;
            ctx.stroke();
        };
        [...'WELCOME'].forEach((letter, index) => {
            ctx.save();
            ctx.translate(index * size + 64, 64);
            const silver = ctx.createLinearGradient(-36, -48, 42, 45);
            silver.addColorStop(0, '#a2aab1');
            silver.addColorStop(.42, '#f2f3ed');
            silver.addColorStop(1, '#a1a5a5');
            ctx.fillStyle = neon ? '#141a25' : silver;
            ctx.fillRect(-64, -64, size, size);
            if (!neon) {
                for (let j = 0; j < 52; ++j) {
                    ctx.save();
                    ctx.rotate(j * Math.PI * 2 / 52);
                    ctx.fillStyle = '#747e82';
                    ctx.fillRect(-1, -62, 1.8, 4.0);
                    ctx.restore();
                }
                // Shallow coin relief stays behind the red lettering in daylight.
                ctx.strokeStyle = 'rgba(94, 110, 121, .32)';
                ctx.lineWidth = 1.6;
                ctx.stroke(new Path2D('M-27 31 Q-16 26 -18 14 Q-29 5 -30 -9 Q-33 -35 -10 -39 Q4 -45 17 -32 Q27 -28 23 -14 L27 -6 L21 -4 L21 3 L15 6 Q11 14 2 12 Q1 23 20 29 L31 36 M-23 -23 Q-13 -35 1 -33 Q10 -34 17 -28 M-26 -16 Q-10 -26 3 -24'));
            }
            tube(54, neon ? '#b9d9ff' : '#fff9e9', 4);
            tube(54, '#ffffff', 1.5);
            ctx.font = '500 75px Arial';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'alphabetic';
            const cap = ctx.measureText(letter).actualBoundingBoxAscent;
            ctx.lineWidth = 4.5;
            ctx.strokeStyle = neon ? '#ff644a' : '#a52721';
            ctx.strokeText(letter, 0, cap / 2);
            ctx.fillStyle = neon ? '#ffc89c' : '#e54b39';
            ctx.fillText(letter, 0, cap / 2);
            ctx.restore();
        });
    });
}

function mesh(group, geometry, material, x = 0, y = 0, z = 0) {
    const obj = new THREE.Mesh(geometry, material);
    obj.position.set(x, y, z);
    group.add(obj);
    return obj;
}

function addSign(group) {
    const gold = new THREE.MeshPhongMaterial({ color: '#ffcf68', emissive: '#cf9a39', emissiveIntensity: .27, specular: '#705a32' });
    const blue = new THREE.MeshPhongMaterial({ color: '#2889d2', emissive: '#104771', specular: '#4388a2' });
    const red = new THREE.MeshPhongMaterial({ color: '#e14122', emissive: '#7d200e' });
    const silver = new THREE.MeshPhongMaterial({ color: '#b8c0c0', specular: '#aaaaaa' });
    const frontZ = .22;

    const profile = outline(HALF_WIDTH, HALF_HEIGHT);
    const cabinet = new THREE.ExtrudeGeometry(profile, { depth: 2 * frontZ, bevelEnabled: false });
    mesh(group, cabinet, gold, 0, CENTER_Y, -frontZ);
    const fw = HALF_WIDTH - .08, fh = HALF_HEIGHT - .077;
    const face = new THREE.ShapeGeometry(outline(fw, fh));
    const uv = face.getAttribute('uv'), p = face.getAttribute('position');
    for (let i = 0; i < p.count; ++i) uv.setXY(i, .5 + p.getX(i) / (2 * fw), .5 + p.getY(i) / (2 * fh));
    const acrylic = [true, false].map(front => {
        const map = faceTexture(front);
        const material = new THREE.MeshLambertMaterial({ map, emissive: '#ffffff', emissiveMap: map });
        mesh(group, face, material, 0, CENTER_Y, front ? frontZ + .012 : -frontZ - .012).rotation.y = front ? 0 : Math.PI;
        return material;
    });

    const postLeft = -1.73, postRight = -.40, frameTop = 7.33;
    const postWidth = .31;
    const post = new THREE.BoxGeometry(postWidth, frameTop, .245);
    for (const x of [postLeft, postRight]) mesh(group, post, blue, x, frameTop * .5);
    mesh(group, new THREE.BoxGeometry(.18, .32, .115), blue, postLeft - .055, 1.08, .145);
    mesh(group, new THREE.CylinderGeometry(.016, .016, 5.8, 6), blue, postLeft - .17, 4.22, .02);
    const frameWidth = postRight - postLeft + postWidth;
    const starX = (postLeft + postRight) * .5, starY = 6.64;
    mesh(group, new THREE.BoxGeometry(frameWidth, .25, .245), blue, starX, frameTop - .125);

    // The four long red rays wrap around the blue frame. Their yellow neon
    // outline stands proud of the metal and is visible from both approaches.
    const star = new THREE.Shape();
    const points = [];
    for (let i = 0; i < 16; ++i) {
        const angle = i * Math.PI / 8;
        const r = i % 2 ? .171 : i % 4 ? .64 : (i % 8 ? .90 : .98);
        points.push(new THREE.Vector2(r * Math.sin(angle), r * Math.cos(angle)));
    }
    star.setFromPoints(points);
    const redMetal = new THREE.ExtrudeGeometry(star, { depth: .37, bevelEnabled: false });
    mesh(group, redMetal, red, starX, starY, -.185);
    const yellow = new THREE.MeshBasicMaterial({ color: '#ffc323' });
    const pipeRim = new THREE.CurvePath();
    const tubePts = [];
    for (let i = 0; i < 8; ++i) {
        const a = i * Math.PI / 4, r = i % 2 ? .085 : (i % 4 ? .89 : .965);
        tubePts.push(new THREE.Vector3(Math.sin(a) * r, Math.cos(a) * r, 0));
    }
    tubePts.forEach((a, i) => pipeRim.add(new THREE.LineCurve3(a, tubePts[(i + 1) % tubePts.length])));
    const tubing = new THREE.TubeGeometry(pipeRim, 72, .014, 6, true);
    for (const z of [-.208, .208]) mesh(group, tubing, yellow, starX, starY, z);

    // These seven silver-dollar cans sit on a straight rail in front of the
    // south face. Only their backs and brackets project past the north face.
    const radius = .339, coinY = 5.61, coinZ = .37;
    const drum = new THREE.CylinderGeometry(radius, radius, .27, 32).rotateX(Math.PI / 2);
    const chromeRim = new THREE.TorusGeometry(radius - .006, .014, 6, 32);
    const coins = new THREE.MeshLambertMaterial({
        map: coinAtlas(false), emissiveMap: coinAtlas(true), emissive: '#ffffff'
    });
    mesh(group, new THREE.BoxGeometry(4.1, .12, .17), silver, 0, coinY, .20);
    for (let i = 0; i < 7; ++i) {
        const x = (i - 3) * .673;
        mesh(group, drum, silver, x, coinY, coinZ);
        mesh(group, new THREE.BoxGeometry(.43, .14, .13), silver, x, coinY, coinZ - .16);
        mesh(group, chromeRim, silver, x, coinY, coinZ + .138);
        const circle = new THREE.CircleGeometry(radius - .012, 32);
        const coinUV = circle.getAttribute('uv');
        for (let v = 0; v < coinUV.count; ++v) coinUV.setX(v, (i + coinUV.getX(v)) / 8);
        mesh(group, circle, coins, x, coinY, coinZ + .142);
    }

    // Bulbs project from the outside edge and follow its rounded ends. Each
    // phase is one instanced draw; the acrylic and tubing remain steadily lit.
    const perimeter = outline(HALF_WIDTH + .028, HALF_HEIGHT + .036);
    const phaseCount = 4, perPhase = 22;
    const bulb = new THREE.SphereGeometry(.032, 8, 6);
    const bulbs = [];
    for (let phase = 0; phase < phaseCount; ++phase) {
        const material = new THREE.MeshBasicMaterial({ color: '#ffd55f' });
        const lights = new THREE.InstancedMesh(bulb, material, perPhase * 2);
        const matrix = new THREE.Matrix4();
        for (let j = 0; j < perPhase; ++j) {
            const p = perimeter.getPointAt((j * phaseCount + phase) / (phaseCount * perPhase));
            lights.setMatrixAt(j, matrix.makeTranslation(p.x, CENTER_Y + p.y, frontZ - .02));
            lights.setMatrixAt(j + perPhase, matrix.makeTranslation(p.x, CENTER_Y + p.y, -frontZ + .02));
        }
        group.add(lights);
        bulbs.push(material);
    }
    const day = new THREE.Color('#f1bf46'), on = new THREE.Color('#fff1a6'), off = new THREE.Color('#bd7c28');
    return ({ t }) => {
        const night = theme.uniforms.uNight.value;
        for (const material of acrylic) material.emissiveIntensity = .43 + night * .73;
        coins.emissiveIntensity = .22 + night * .94;
        // Silver itself reflects ambient light; only the neon circles and the letters glow.
        coins.color.setScalar(1 - .82 * night);
        red.emissiveIntensity = .21 + night * .38;
        blue.emissiveIntensity = .36 + night * .30;
        yellow.color.setRGB(1, .57 + .22 * night, .035 + .13 * night);
        const darkPhase = Math.floor(t * 7) % phaseCount;
        bulbs.forEach((material, i) => material.color.copy(day).lerp(i === darkPhase ? off : on, night));
    };
}

// The surveyed turf, gravel, walk and parking aisle are already drawn by
// world/welcome-sign-roads.mjs. A second decorative ground mesh covers the turf.
function addPlazaFixtures(group) {
    const metal = new THREE.MeshPhongMaterial({ color: '#aeb7bb' });
    const dark = new THREE.MeshLambertMaterial({ color: '#333d42' });
    const cells = canvasTexture(128, 128, ctx => {
        ctx.fillStyle = '#233a54';
        ctx.fillRect(0, 0, 128, 128);
        ctx.fillStyle = '#798d9b';
        for (let k = 0; k < 128; k += 16) {
            ctx.fillRect(k, 0, 1, 128);
            ctx.fillRect(0, k, 128, 1);
        }
    });
    const silicon = new THREE.MeshLambertMaterial({ map: cells });
    const mast = new THREE.CylinderGeometry(.12, .17, 3.6, 10);
    const panel = new THREE.PlaneGeometry(1.54, .96).rotateX(-Math.PI / 2);
    const deck = new THREE.BoxGeometry(3.20, .095, 3.06);
    for (const z of [21, 28, 35]) {
        const tree = new THREE.Group();
        tree.position.set(2.35, 0, z);
        group.add(tree);
        mesh(tree, mast, metal, 0, 1.8);
        const crown = new THREE.Group();
        crown.position.y = 4.14;
        crown.rotation.x = .16;
        tree.add(crown);
        mesh(crown, deck, metal);
        for (const x of [-.79, .79]) {
            for (const offset of [-1, 0, 1]) mesh(crown, panel, silicon, x, .053, offset);
            mesh(tree, new THREE.BoxGeometry(.10, .98, .13), metal, x * .42, 3.76).rotation.z = -Math.sign(x) * .65;
        }
    }
    const bollard = new THREE.CylinderGeometry(.055, .065, .86, 10);
    for (const z of [18, 22.4, 26.8, 31.2, 35.6, 40]) mesh(group, bollard, dark, 4.15, .43, z);
}

export function welcomeSign(engine) {
    const [x, z] = latLonToXZ(ORIGIN, SIGN_LATLON.lat, SIGN_LATLON.lon);
    const site = new THREE.Group();
    site.name = 'Welcome sign';
    const illuminate = addSign(site);
    addPlazaFixtures(site);
    // Bake before translating to the map, keeping the local model and normals precise.
    const landmark = bakeStatic(site);
    landmark.position.set(x, .12, z);
    illuminate({ t: 0 });
    engine.animate(landmark, illuminate);
    return landmark;
}
