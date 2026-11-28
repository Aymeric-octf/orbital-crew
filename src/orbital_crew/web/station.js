// Orbital Crew, drawing: an illustrated orbital station (local image files, nothing from the network).
// The code only composes and animates: moves, glows, sparks, rings, a satellite that gets built and then leaves.
// The engine (world, paths, data sources) is in engine.js.
'use strict';

// ------------------------------------------------------------------ two plates: landscape (16:9) and portrait (vertical screen)
// Same scale in both (the core sphere is ~60 units): characters, satellite and shuttle keep their size.
// Each layout has its plate, its floor mask (nav.js), its stations and its landmarks; the window picks one
// (taller than wide: portrait) without reloading the sessions.
const ST_LAYOUTS = {
  landscape: {
    W: 416, H: 240, hud: 24, plate: 'assets/station/interior-landscape.webp', px: -4, pw: 424, ox: 208, oy: 0,
    // stations: [stand x, y, look x, y] (a station off the mask is moved to the nearest walkable point)
    pts: { read: [268, 86, 290, 62], search: [190, 77, 190, 58], plan: [178, 172, 207, 150], bash: [302, 138, 320, 121],
      web: [366, 133, 365, 108], mcp: [312, 176, 340, 172], weld: [152, 90, 130, 72] },
    home: [166, 140], spawn: [82, 152],                     // first session left of the core; sub-agents come out of the dock
    slots: [[192, 184], [228, 186], [258, 172], [112, 162], [96, 146], [124, 174], [376, 128], [268, 130], [162, 188]],
    sat: [138, 50], grip: [148, 52], satY: 89,              // satellite above the cradle, arm gripper, depth
    core: [207, 112], dock: [34, 138], lock: [64, 146],     // core; shuttle at the dock (left); airlock
    cons: [[70, 8], [100, 6], [130, 9], [160, 6], [190, 9], [250, 7], [280, 9], [310, 6], [340, 9], [404, 52], [408, 84], [24, 196]],
    occ: [   // pieces of the plate redrawn over characters walking behind them
      { front: 160, shape: [['e', 207, 112, 30, 30], ['e', 207, 150, 42, 17], ['r', 168, 128, 78, 24]] },   // core and base
      { front: 88, shape: [['e', 128, 77, 32, 11], ['r', 152, 30, 26, 42]] },                               // cradle and arm
      { front: 72, shape: [['r', 268, 28, 44, 46]] },                                                       // scanner
      { front: 130, shape: [['r', 292, 104, 60, 26]] },                                                     // console
      { front: 194, shape: [['r', 318, 150, 64, 42]] },                                                     // supply pod
      { front: 200, shape: [['r', 286, 176, 46, 26]] },                                                     // crates
    ],
  },
  portrait: {
    W: 240, H: 424, hud: 34, plate: 'assets/station/interior-portrait.webp', px: 0, pw: 240, ox: 120, oy: 0,
    pts: { read: [178, 122, 186, 104], search: [118, 116, 119, 95], plan: [110, 240, 141, 215], bash: [58, 342, 58, 312],
      web: [32, 344, 62, 285], mcp: [147, 312, 172, 304], weld: [96, 121, 72, 104] },
    home: [94, 200], spawn: [80, 214],
    slots: [[60, 246], [86, 247], [120, 250], [168, 250], [196, 236], [198, 192], [192, 172], [96, 178], [118, 300]],
    sat: [70, 87], grip: [80, 87], satY: 124,
    core: [141, 176], dock: [30, 198], lock: [62, 206],
    cons: [[20, 10], [45, 22], [72, 8], [98, 24], [124, 12], [150, 26], [176, 14], [30, 36], [205, 32], [226, 16], [60, 34], [112, 38]],
    occ: [
      { front: 226, shape: [['e', 141, 176, 30, 30], ['e', 145, 214, 43, 18], ['r', 102, 190, 86, 26]] },
      { front: 124, shape: [['e', 70, 112, 28, 12], ['r', 88, 66, 26, 46]] },
      { front: 117, shape: [['r', 160, 64, 52, 54]] },
      { front: 334, shape: [['r', 17, 296, 84, 38]] },
      { front: 328, shape: [['r', 154, 278, 66, 50]] },
      { front: 351, shape: [['r', 142, 322, 48, 30]] },
    ],
  },
};
const ST_SX = 18.1, ST_SY = 6.95;          // iso projection (same scale in both plates)
let ST_LAYOUT = null, ST_OX = 208, ST_OY = 0;
function stTile(lx, ly) { const u = (lx - ST_OX) / ST_SX, v = (ly - ST_OY) / ST_SY; return { x: (u + v) / 2, y: (v - u) / 2 }; }
// Walkable floors: a mask traced on the plate, room by room, passages included, equipment and a foot margin
// removed (nav.js). A point (in tiles) is walkable if the plate point under its feet is in the mask.
const ST_NAVS = (() => {
  const all = typeof ST_NAV_DATA !== 'undefined' ? ST_NAV_DATA : {}, out = {};
  for (const [layoutName, d] of Object.entries(all)) {
    const unpack = rows => { const m = new Uint8Array(d.w * d.h); rows.forEach((runs, y) => { let x = 0, v = 0; for (const n of runs) { if (v) m.fill(1, y * d.w + x, y * d.w + x + n); x += n; v ^= 1; } }); return m; };
    out[layoutName] = { res: d.res, w: d.w, h: d.h, m: unpack(d.rows), n: unpack(d.nav), floors: d.floors, passages: d.passages };
  }
  return out;
})();
let ST_NAV = null;
function stIn(mask, x, y) {
  if (!ST_NAV) return false;
  const lx = ST_OX + (x - y) * ST_SX, ly = ST_OY + (x + y) * ST_SY;
  const i = Math.floor(lx * ST_NAV.res), j = Math.floor(ly * ST_NAV.res);
  return i >= 0 && j >= 0 && i < ST_NAV.w && j < ST_NAV.h && mask[j * ST_NAV.w + i] === 1;
}
const stFloor = (x, y) => stIn(ST_NAV && ST_NAV.m, x, y);    // walkable floor: what the check verifies
const stFree = (x, y) => stIn(ST_NAV && ST_NAV.n, x, y);     // the same with one point of margin: paths are planned on it
// path grid aligned on the screen: cells of 1.5 x 0.75 logical units
const ST_GX = 1.5, ST_GY = 0.75;
const ST_GRID = { nx: 0, ny: 0, pt: (u, v) => stTile(u * ST_GX, v * ST_GY),
  uv: (x, y) => [(ST_OX + (x - y) * ST_SX) / ST_GX, (ST_OY + (x + y) * ST_SY) / ST_GY] };
const ST_CAP = 120;
const SAT_W = 64, SAT_H = 62;              // the image has margins: the body is a third of its width
let ST_STATIONS = {}, ST_HOME, ST_SPAWN, ST_SLOTS, ST_SAT, ST_GRIP, ST_SATY, ST_CORE, ST_DOCK, ST_LOCK, ST_CONST, ST_OCC;
// switch to a layout: frame, mask, stations, landmarks; the engine (engine.js) rebuilds its grid afterwards
function stUseLayout(layoutName) {
  const L = ST_LAYOUTS[layoutName];
  ST_LAYOUT = layoutName; ST_OX = L.ox; ST_OY = L.oy; W = L.W; H = L.H; HUD_H = L.hud;
  ST_NAV = ST_NAVS[layoutName] || null;
  ST_GRID.nx = Math.ceil(W / ST_GX); ST_GRID.ny = Math.ceil(H / ST_GY);
  ST_STATIONS = {};
  for (const [k, [sx, sy, lx, ly]] of Object.entries(L.pts)) {
    const a = stTile(sx, sy), b = stTile(lx, ly), fx = b.x - a.x, fy = b.y - a.y, n = Math.hypot(fx, fy) || 1;
    ST_STATIONS[k] = { x: a.x, y: a.y, face: [fx / n, fy / n], row: [-fy / n * 0.9, fx / n * 0.9], look: [lx, ly] };
  }
  ST_HOME = stTile(...L.home); ST_SPAWN = stTile(...L.spawn);
  ST_SLOTS = L.slots.map(([x, y]) => { const t = stTile(x, y); return [t.x, t.y]; });
  ST_SAT = L.sat; ST_GRIP = L.grip; ST_SATY = L.satY; ST_CORE = L.core; ST_DOCK = L.dock; ST_LOCK = L.lock; ST_CONST = L.cons;
  ST_OCC = L.occ.map(o => ({ front: o.front, shape: o.shape }));
  STI.plate = STI['plate-' + layoutName]; stOccDone = false; stNavImg = null;
  document.body.classList.toggle('portrait', layoutName === 'portrait');
}
const stLayoutFor = (w, h) => (h > w * 1.05 ? 'portrait' : 'landscape');

// ------------------------------------------------------------------ images
const STI = {};
function stLoad(name, path) { const im = new Image(); im.src = path; STI[name] = im; }
for (const [layoutName, L] of Object.entries(ST_LAYOUTS)) stLoad('plate-' + layoutName, L.plate);
for (let i = 1; i <= 4; i++) stLoad('sat' + i, 'assets/station/sat-' + i + '.webp');
for (const v of ['tq', 'back']) stLoad('drone-' + v, 'assets/station/drone-' + v + '.webp');
stLoad('shuttle', 'assets/station/shuttle.webp');
for (const v of ['front', 'tq', 'side', 'back']) stLoad('orb-' + v, 'assets/skins/orb-' + v + '.webp');   // the orb skin glides
// walking robots: still poses (three-quarter and back), walk cycles (8 frames, three-quarter front and back),
// work gesture (6 frames)
for (const n of ['engineer', 'analyst', 'creator', 'robot']) for (const v of ['tq', 'back', 'walk-front', 'walk-back', 'work']) stLoad(n + '-' + v, 'assets/skins/' + n + '-' + v + '.webp');
const CELL_W = 240, CELL_H = 330, CELL_FEET = 10, CELL_FIG = 300;   // cell of the animation strips, feet 10 px above the bottom
const ok = im => im && im.complete && im.naturalWidth > 0;
const DEBUG_GRILLE = /(^|[#&])debug\b/.test(location.hash);
const DEBUG_NAV = /(^|[#&])debug=nav\b/.test(location.hash);   // mask, check paths and count of positions off the floor

let stOccDone = false;
function stBuildOcc() {
  if (stOccDone || !ok(STI.plate)) return;
  const L = ST_LAYOUTS[ST_LAYOUT], kk = STI.plate.naturalWidth / L.pw;   // plate resolution, in pixels per logical unit
  for (const o of ST_OCC) {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const s2 of o.shape) {
      const [a0, b0, a1, b1] = s2[0] === 'e' ? [s2[1] - s2[3], s2[2] - s2[4], s2[1] + s2[3], s2[2] + s2[4]] : [s2[1], s2[2], s2[1] + s2[3], s2[2] + s2[4]];
      x0 = Math.min(x0, a0); y0 = Math.min(y0, b0); x1 = Math.max(x1, a1); y1 = Math.max(y1, b1);
    }
    const c = mk(Math.ceil((x1 - x0) * kk), Math.ceil((y1 - y0) * kk)), g = c.getContext('2d');
    g.setTransform(kk, 0, 0, kk, -x0 * kk, -y0 * kk);
    g.beginPath();
    for (const s2 of o.shape) { if (s2[0] === 'e') g.ellipse(s2[1], s2[2], s2[3], s2[4], 0, 0, Math.PI * 2); else g.rect(s2[1], s2[2], s2[3], s2[4]); }
    g.clip();
    g.drawImage(STI.plate, L.px, 0, L.pw, H);
    o.img = c; o.box = [x0, y0, x1 - x0, y1 - y0];
  }
  stOccDone = true;
}
const tintCache = new Map();
function tinted(img, rgba) {      // a tinted image (purple hologram of the generic session robot)
  const key = img.src + rgba;
  if (tintCache.has(key)) return tintCache.get(key);
  const c = mk(img.naturalWidth, img.naturalHeight), g = c.getContext('2d');
  g.drawImage(img, 0, 0); g.globalCompositeOperation = 'source-atop'; g.fillStyle = rgba; g.fillRect(0, 0, c.width, c.height);
  tintCache.set(key, c); return c;
}

// ------------------------------------------------------------------ characters
// Skins: each session's main agent is a generic purple hologram robot ("core") unless the config gives its project
// a skin; sub-agents get the skin of their type (config "agent_skins"), else a plain robot.
const SKINS = ['orb', 'engineer', 'analyst', 'creator', 'robot', 'drone'];
const DEMO_AGENT_SKINS = { builder: 'engineer', reviewer: 'analyst', writer: 'creator' };   // the fake crew of the demo
const CHAR_H = { orb: 47, analyst: 45, engineer: 41, creator: 41, robot: 39, core: 39 };
const CHAR_COL = { orb: '#e07cff', engineer: '#7ed957', analyst: '#5ee0c8', creator: '#ff9f43', core: '#9a5cff' };
function agentSkin(type) {
  const s = (CFG.agent_skins || {})[type] || (mode === 'demo' ? DEMO_AGENT_SKINS[type] : null);
  return SKINS.includes(s) ? s : 'robot';
}
function leadLabel(a) { return a.slabel || world.project || T().session; }
function stLooks(a) {
  const slabel = leadLabel(a);                        // merged live: each main agent carries the label of its session
  a.lookLabel = slabel;
  const skin = a.skin || world.skin;
  a.kind = a.lead ? (SKINS.includes(skin) ? skin : 'core') : agentSkin(a.type);
  a.helmet = CHAR_COL[a.kind] || TYPE_COL[a.type] || PALETTE[hashStr(a.type) % PALETTE.length];
  a.label = a.lead ? clip(norm(slabel), 22) : (a.name ? clip(norm(a.name), 22) : signLabel(a.type));
  a.tag = true;
}

function stGuy(a, sx, sy, now) {
  if (!a.tag || (a.lead && a.lookLabel !== leadLabel(a))) stLooks(a);
  const t = now / 1000, moving = a.path.length > 0, dir = a.flip ? -1 : 1;
  const work = a.phase === 'work' && a.cur ? a.cur.k : null;
  if (a.shake > 0) sx += Math.sin(now / 25) * 1.2;
  const g = ctx;
  if (a.kind === 'drone') return stDrone(a, sx, sy, now, dir, work);
  if (a.kind === 'orb' && ok(STI['orb-front'])) return stOrb(a, sx, sy, now, dir, work);
  const name = a.kind === 'core' || a.kind === 'orb' ? 'robot' : a.kind;
  if (ok(STI[name + '-walk-front'])) return stAnimGuy(a, sx, sy, now, dir, work, name);
  let img = STI[name + '-' + (a.back ? 'back' : 'tq')];
  if (!ok(img)) return sx;
  if (a.kind === 'core') img = tinted(img, 'rgba(154,92,255,0.5)');
  const holo = a.kind === 'core';
  const h = CHAR_H[a.kind] || 40, w = h * (img.width / img.height);
  // motion: a bouncing, swaying step; at work, leaning towards the station
  const ph = a.walkT * 9 * Math.max(1, tempo / 2);
  let bob = 0, rot = 0, sq = 1;
  if (holo) { bob = -3 - Math.sin(t * 2.2 + a.blink) * 1.5; rot = moving ? dir * 0.07 : Math.sin(t * 1.3) * 0.015; }
  else if (moving) { bob = -Math.abs(Math.sin(ph)) * 1.8; rot = Math.sin(ph) * 0.07; sq = 1 - 0.035 * Math.abs(Math.cos(ph)); }
  else if (work) { const k = Math.sin(t * 10 * tempo); rot = dir * 0.07 + k * 0.025; bob = -Math.max(0, k) * 0.8; }
  else { bob = -Math.sin(t * 1.6 + a.blink) * 0.4; }
  // shadow
  g.fillStyle = holo ? 'rgba(154,92,255,0.25)' : 'rgba(0,0,0,0.35)';
  g.beginPath(); g.ellipse(sx, sy, w * 0.32, 2.2, 0, 0, Math.PI * 2); g.fill();
  if (holo) { g.strokeStyle = 'rgba(226,176,74,0.9)'; g.lineWidth = 0.6; g.beginPath(); g.ellipse(sx, sy, w * 0.3, 2, 0, 0, Math.PI * 2); g.stroke(); }
  // the image, turned towards its direction (the three-quarter view looks left)
  g.save();
  g.translate(sx, sy + bob);
  g.rotate(rot);
  g.scale(a.back ? dir : -dir, sq);
  if (holo) g.globalAlpha *= 0.9;
  g.drawImage(img, -w / 2, -h, w, h);
  g.restore();
  if (holo && moving && Math.random() < 0.7) world.parts.push({ t: 'glow', x: sx - dir * (2 + Math.random() * 4), y: sy - 4 - Math.random() * 12, vx: -dir * 8, vy: -3, life: 0.7, c: Math.random() < 0.5 ? '185,140,255' : '255,214,140' });
  // gestures: one effect per action, at the hand
  const hx = sx + dir * w * 0.36, hy = sy + bob - h * 0.45;
  if (work) stGesture(a, work, hx, hy, dir, now);
  if (a.carry) stCrate(sx, sy + bob - h - 7);
  a.figH = h - bob; a.figW = w * 0.8;
  return sx;
}

// A frame-by-frame animated character: walk (8 frames) in the four diagonals (the cycles look left, mirrored
// for the right), work gesture (6 frames) seen from the front, rest pose.
function stAnimGuy(a, sx, sy, now, dir, work, name) {
  const g = ctx, t = now / 1000, moving = a.path.length > 0;
  const holo = a.kind === 'core';
  let strip = STI[name + (a.back ? '-walk-back' : moving ? '-walk-front' : '-work')], frame = 0;
  if (!ok(strip)) strip = STI[name + '-walk-front'];
  const n = Math.round(strip.naturalWidth / CELL_W);
  if (moving) frame = Math.floor(a.walkT * 11 * Math.max(1, tempo / 2)) % n;
  else if (work && !a.back) frame = Math.floor(t * 8 * Math.max(1, tempo / 2)) % n;
  let src = strip;
  if (holo) src = tinted(strip, 'rgba(154,92,255,0.5)');
  const h = CHAR_H[a.kind] || 40, sc = h / CELL_FIG, cw = CELL_W * sc, ch = CELL_H * sc;
  g.fillStyle = holo ? 'rgba(154,92,255,0.25)' : 'rgba(0,0,0,0.35)';
  g.beginPath(); g.ellipse(sx, sy, h * 0.24, 2.2, 0, 0, Math.PI * 2); g.fill();
  g.save();
  g.translate(sx, sy);
  if (dir > 0) g.scale(-1, 1);
  if (holo) g.globalAlpha *= 0.88;
  g.drawImage(src, frame * CELL_W, 0, CELL_W, CELL_H, -cw / 2, -(CELL_H - CELL_FEET) * sc, cw, ch);
  g.restore();
  const w = h * 0.55, hx = sx + dir * w * 0.5, hy = sy - h * 0.48;
  if (work) stGesture(a, work, hx, hy, dir, now);
  if (a.carry) stCrate(sx, sy - h - 7);
  a.figH = h; a.figW = w;
  return sx;
}

function stDrone(a, sx, sy, now, dir, work) {
  const g = ctx, t = now / 1000;
  const img = STI['drone-' + (a.back ? 'back' : 'tq')];
  const hover = 11 + Math.sin(t * 2.2 + a.blink * 3) * 2;
  g.fillStyle = 'rgba(0,0,0,0.32)'; g.beginPath(); g.ellipse(sx, sy, 6 - (hover - 9) * 0.3, 1.8, 0, 0, Math.PI * 2); g.fill();
  if (ok(img)) {
    const h = 20, w = h * img.width / img.height;
    g.save(); g.translate(sx, sy - hover); g.rotate(a.path.length ? dir * 0.12 : Math.sin(t * 1.7) * 0.04); g.scale(a.back ? 1 : dir, 1);
    g.drawImage(img, -w / 2, -h / 2, w, h); g.restore();
    g.save(); g.globalCompositeOperation = 'lighter';
    const rg = g.createRadialGradient(sx, sy - hover + 9, 0, sx, sy - hover + 9, 5);
    rg.addColorStop(0, 'rgba(90,200,255,0.8)'); rg.addColorStop(1, 'rgba(90,200,255,0)');
    g.fillStyle = rg; g.fillRect(sx - 6, sy - hover + 3, 12, 12);
    g.restore();
  }
  if (work) stGesture(a, work, sx + dir * 8, sy - hover, dir, now);
  if (a.carry) stCrate(sx, sy - hover + 9);
  a.figH = hover + 12; a.figW = 14;
  return sx;
}

// The orb skin: a robot orb that glides (no walking). Its eye looks where it goes (three-quarter, side or back
// view depending on the direction on screen, mirrored to the left), front view at rest; it sways, its purple ring turns.
const ORB_H = 34;
function stOrb(a, sx, sy, now, dir, work) {
  const g = ctx, t = now / 1000, moving = a.path.length > 0;
  if (a.osx === undefined) { a.osx = sx; a.osy = sy; a.vx = 0; a.vy = 0; }
  a.vx = a.vx * 0.8 + (sx - a.osx) * 0.2; a.vy = a.vy * 0.8 + (sy - a.osy) * 0.2; a.osx = sx; a.osy = sy;
  const sp = Math.hypot(a.vx, a.vy);
  let view = 'front', mir = false;
  if (moving && sp > 0.02) {
    if (a.vy < -0.45 * sp) view = 'back';
    else if (Math.abs(a.vx) > 2.2 * Math.abs(a.vy)) view = 'side';
    else view = 'tq';
    mir = a.vx < 0;
  } else if (work) { view = 'tq'; mir = dir < 0; }
  const img = STI['orb-' + view];
  if (!ok(img)) return sx;
  const h = ORB_H, w = h * img.width / img.height;
  const hover = 9 + Math.sin(t * 1.9 + a.blink) * 1.8;
  const rot = Math.sin(t * 1.3 + a.blink) * 0.05 + (moving ? (mir ? -1 : 1) * 0.06 : 0);
  // levitation glow on the floor
  g.save(); g.globalCompositeOperation = 'lighter';
  g.translate(sx, sy); g.scale(1, 0.32);
  const rg = g.createRadialGradient(0, 0, 0, 0, 0, 13 - (hover - 9) * 0.6);
  rg.addColorStop(0, 'rgba(186,110,255,0.75)'); rg.addColorStop(0.5, 'rgba(150,80,255,0.3)'); rg.addColorStop(1, 'rgba(150,80,255,0)');
  g.fillStyle = rg; g.beginPath(); g.arc(0, 0, 14, 0, Math.PI * 2); g.fill();
  g.restore();
  // the orb, swaying around its center
  const cy = sy - hover - h / 2;
  g.save();
  g.translate(sx, cy); g.rotate(rot);
  g.save(); if (mir) g.scale(-1, 1); g.drawImage(img, -w / 2, -h / 2, w, h); g.restore();
  // the holographic ring: flashes running around it (brighter in front than behind)
  const ry0 = 0.2 * h, rx = 0.47 * w, ry = 0.075 * h;
  g.globalCompositeOperation = 'lighter'; g.lineCap = 'round';
  for (let k = 0; k < 6; k++) {
    const th = t * 2.4 + k * Math.PI / 3, front = Math.sin(th) > 0;
    g.strokeStyle = front ? 'rgba(236,190,255,0.95)' : 'rgba(200,150,255,0.35)';
    g.lineWidth = front ? 0.9 : 0.6;
    g.beginPath(); g.ellipse(0, ry0, rx, ry, 0, th, th + 0.38); g.stroke();
  }
  g.restore();
  if (moving && Math.random() < 0.6) world.parts.push({ t: 'glow', x: sx - (mir ? -1 : 1) * (3 + Math.random() * 4), y: cy + Math.random() * 8, vx: -(mir ? -1 : 1) * 8, vy: -2, life: 0.7, c: Math.random() < 0.5 ? '185,140,255' : '255,214,140' });
  if (work) stGesture(a, work, sx + (mir ? -1 : 1) * w * 0.32, cy - h * 0.05, mir ? -1 : 1, now);
  if (a.carry) stCrate(sx, sy - hover - h - 6);
  a.figH = hover + h; a.figW = w * 0.85;
  return sx;
}

function stCrate(x, y) {
  const g = ctx;
  g.fillStyle = '#8a5a30'; g.fillRect(x - 6, y - 4, 12, 8);
  g.fillStyle = '#b98a4e'; g.fillRect(x - 5.5, y - 3.5, 11, 7);
  g.strokeStyle = '#6a4424'; g.lineWidth = 0.6; g.strokeRect(x - 5.5, y - 3.5, 11, 7);
  g.beginPath(); g.moveTo(x - 5.5, y - 3.5); g.lineTo(x + 5.5, y + 3.5); g.moveTo(x + 5.5, y - 3.5); g.lineTo(x - 5.5, y + 3.5); g.stroke();
}

function stGesture(a, work, hx, hy, dir, now) {
  const g = ctx, t = now / 1000, st = TH.stations[work === 'edit' || work === 'write' ? 'weld' : work];
  const look = st && st.look;
  g.save();
  g.globalCompositeOperation = 'lighter';
  if ((work === 'read' || work === 'search') && look) {        // scan beam, or lamp, towards the station
    const col = work === 'read' ? '70,240,255' : '255,236,170';
    const grd = g.createLinearGradient(hx, hy, look[0], look[1]);
    grd.addColorStop(0, 'rgba(' + col + ',0.55)'); grd.addColorStop(1, 'rgba(' + col + ',0.05)');
    g.fillStyle = grd; g.beginPath(); g.moveTo(hx, hy); g.lineTo(look[0], look[1] - 7); g.lineTo(look[0], look[1] + 7); g.closePath(); g.fill();
    const k = (t * 1.4) % 1; g.fillStyle = 'rgba(' + col + ',0.9)'; g.fillRect(hx + (look[0] - hx) * k - 0.5, hy + (look[1] - hy) * k - 3, 1, 6);
  } else if (work === 'edit' || work === 'write') {             // welding torch
    const r = 2 + Math.random() * 1.5; const grd = g.createRadialGradient(hx, hy, 0, hx, hy, r * 2);
    grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.4, 'rgba(255,200,110,0.8)'); grd.addColorStop(1, 'rgba(255,160,60,0)');
    g.fillStyle = grd; g.fillRect(hx - r * 2, hy - r * 2, r * 4, r * 4);
    if (Math.random() < 0.6) world.parts.push({ t: 'spark', x: hx, y: hy, vx: (Math.random() - 0.5) * 60, vy: -Math.random() * 50, life: 0.45, g: 120 });
  } else if (work === 'bash') {                                  // typing
    if (Math.sin(t * 22) > 0) { g.fillStyle = 'rgba(93,255,154,0.9)'; g.fillRect(hx + dir * 1, hy + 2, 2, 0.8); g.fillRect(hx + dir * 4, hy + 1, 1.5, 0.8); }
  } else if (work === 'web' && look) {                           // the antenna transmits
    for (let k = 0; k < 3; k++) { const r = 4 + ((t * 14 + k * 6) % 18); g.strokeStyle = 'rgba(70,240,255,' + Math.max(0, 0.7 - r / 26).toFixed(2) + ')'; g.lineWidth = 0.8; g.beginPath(); g.arc(look[0], look[1], r, -Math.PI * 0.95, -Math.PI * 0.05); g.stroke(); }
  } else if (work === 'plan') {                                  // mission update at the core
    g.strokeStyle = 'rgba(226,176,74,0.7)'; g.lineWidth = 0.7; g.setLineDash([2, 2]); g.lineDashOffset = -t * 20;
    g.beginPath(); g.moveTo(hx, hy); g.quadraticCurveTo((hx + ST_CORE[0]) / 2, hy - 18, ST_CORE[0], ST_CORE[1] + 10); g.stroke(); g.setLineDash([]);
  } else if (work === 'mcp') {                                   // the supply pod lights up
    const [mx, my] = look || [345, 170]; const grd = g.createRadialGradient(mx, my, 0, mx, my, 16); grd.addColorStop(0, 'rgba(255,214,140,0.6)'); grd.addColorStop(1, 'rgba(255,214,140,0)');
    g.fillStyle = grd; g.fillRect(mx - 16, my - 16, 32, 32);
  }
  g.restore();
}

// ------------------------------------------------------------------ the satellite and the constellation
function stSatellite(now) {
  const g = ctx, p = world.cur() / ST_CAP;
  const stage = p < 0.3 ? 1 : p < 0.6 ? 2 : p < 0.85 ? 3 : 4;
  const S2 = world.sat || (world.sat = { stage, since: -10, prev: stage });
  if (stage !== S2.stage) {
    S2.prev = S2.stage; S2.stage = stage; S2.since = now / 1000;
    if (stage > S2.prev && world.live) {        // a panel unfolds, the dish snaps on: golden flash
      const fx = ST_SAT[0] + SAT_W * (stage === 2 ? -0.31 : stage === 3 ? 0.31 : -0.03), fy = ST_SAT[1] + SAT_H * (stage === 4 ? -0.33 : 0.1);
      for (let k = 0; k < 22; k++) world.parts.push({ t: 'spark', x: fx, y: fy, vx: (Math.random() - 0.5) * 70, vy: (Math.random() - 0.7) * 60, life: 0.7, g: 40, c: k % 2 ? '255,230,160' : '255,255,255' });
      world.parts.push({ t: 'flash', x: fx, y: fy, life: 0.5, r: 16 });
    }
  }
  const k = Math.min(1, (now / 1000 - S2.since) / 0.7), ease = 1 - (1 - k) * (1 - k);
  const bobY = Math.sin(now / 900) * 0.8;
  const sw = SAT_W, sh = SAT_H, x0 = ST_SAT[0] - sw / 2, y0 = ST_SAT[1] - sh / 2 + bobY;
  // the holographic blueprint of what is missing
  g.save(); g.globalAlpha = 0.3; g.strokeStyle = '#46f0ff'; g.lineWidth = 0.5; g.setLineDash([1.5, 1.5]);
  const R2 = (a, b, c, d) => g.strokeRect(x0 + a * sw, y0 + b * sh, (c - a) * sw, (d - b) * sh);
  R2(0.34, 0.3, 0.66, 0.95); if (stage < 3) R2(0.68, 0.42, 0.94, 0.78); if (stage < 2) R2(0.06, 0.42, 0.32, 0.78);
  if (stage < 4) { g.beginPath(); g.ellipse(x0 + 0.47 * sw, y0 + 0.17 * sh, 0.1 * sw, 0.06 * sh, 0, 0, Math.PI * 2); g.stroke(); }
  g.restore();
  const draw = (n, alpha, dy, sxk) => {
    const im = STI['sat' + n]; if (!ok(im) || alpha <= 0 || n < 1) return;
    g.save(); g.globalAlpha = alpha;
    if (sxk !== undefined && sxk !== 1) { g.translate(ST_SAT[0], 0); g.scale(sxk, 1); g.translate(-ST_SAT[0], 0); }
    g.drawImage(im, x0, y0 + (dy || 0), sw, sh); g.restore();
  };
  if (stage === 1) {             // the body is welded, bottom to top
    // the body is the bottom of the image (72 %): it is revealed bottom to top
    const f2 = Math.min(1, 0.05 + 0.72 * Math.max(0.08, p / 0.3));
    g.save(); g.beginPath(); g.rect(x0, y0 + sh * (1 - f2) - 2, sw, sh * f2 + 2); g.clip(); draw(1, 1); g.restore();
    g.save(); g.globalCompositeOperation = 'lighter'; g.fillStyle = 'rgba(255,214,140,0.7)'; g.fillRect(x0 + 0.34 * sw, y0 + sh * (1 - f2) - 1.5, 0.32 * sw, 1); g.restore();
  } else {
    draw(stage - 1, 1 - ease);
    draw(stage, ease, stage === 4 ? -8 * (1 - ease) : 0, stage === 2 || stage === 3 ? 0.6 + 0.4 * ease : 1);
  }
  // sparks at the tip of the robot arm while welding
  if (busyAt('edit') || busyAt('write')) {
    g.save(); g.globalCompositeOperation = 'lighter';
    const r = 3 + Math.random() * 2, grd = g.createRadialGradient(ST_GRIP[0], ST_GRIP[1], 0, ST_GRIP[0], ST_GRIP[1], r * 2.4);
    grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.35, 'rgba(255,214,140,0.85)'); grd.addColorStop(1, 'rgba(255,160,60,0)');
    g.fillStyle = grd; g.fillRect(ST_GRIP[0] - r * 3, ST_GRIP[1] - r * 3, r * 6, r * 6); g.restore();
    if (Math.random() < 0.8) world.parts.push({ t: 'spark', x: ST_GRIP[0], y: ST_GRIP[1], vx: (Math.random() - 0.5) * 80, vy: -Math.random() * 60, life: 0.6, g: 140 });
  }
}
function stMiniSat(x, y, h, alpha) {
  const im = STI.sat4; if (!ok(im)) return;
  ctx.save(); ctx.globalAlpha = alpha || 1; ctx.drawImage(im, x - h / 2, y - h / 2, h, h); ctx.restore();
}
function stConstellation(now) {
  const flying = world.parts.filter(p => p.t === 'satfly').length;
  const n = Math.min(Math.max(0, world.done() - flying), ST_CONST.length);
  const g = ctx;
  g.save(); g.strokeStyle = 'rgba(70,240,255,0.35)'; g.lineWidth = 0.5;
  g.beginPath();
  for (let i = 1; i < n; i++) { const [x0, y0] = ST_CONST[i - 1], [x1, y1] = ST_CONST[i]; if (Math.hypot(x1 - x0, y1 - y0) < 70) { g.moveTo(x0, y0); g.lineTo(x1, y1); } }
  g.stroke(); g.restore();
  for (let i = 0; i < n; i++) { const [x, y] = ST_CONST[i]; stMiniSat(x, y + Math.sin(now / 1500 + i) * 0.6, 16); }
  if (world.done() > ST_CONST.length) { g.fillStyle = '#9ff8ff'; g.font = '600 5px ui-monospace, Menlo, monospace'; g.fillText('x' + world.done(), 6, 9); }
}

// ------------------------------------------------------------------ the shuttle (arrives or leaves when a sub-agent boards or lands)
function stShuttle() {
  const s = world.shuttle;
  if (!s || !ok(STI.shuttle)) return;
  const k = 1 - s.t, e = k * k;                                   // 0 = docked, 1 = far in space
  const x = ST_DOCK[0] - e * 120, y = ST_DOCK[1] - e * 40, w = 54, h = 32;
  const g = ctx;
  g.save(); g.translate(x, y); g.rotate(0.12 * e); g.scale(-1, 1); g.drawImage(STI.shuttle, -w / 2, -h / 2, w, h); g.restore();   // nose towards the station
  if (s.t < 1) {
    g.save(); g.globalCompositeOperation = 'lighter';
    const grd = g.createRadialGradient(x - 27, y - 2, 0, x - 27, y - 2, 10); grd.addColorStop(0, 'rgba(110,200,255,0.9)'); grd.addColorStop(1, 'rgba(110,200,255,0)');
    g.fillStyle = grd; g.fillRect(x - 39, y - 14, 24, 24); g.restore();
  }
}

// ------------------------------------------------------------------ core: spinning rings, glow, alarm
function stCoreFx(now) {
  const g = ctx, [cx, cy] = ST_CORE, t = now / 1000;
  g.save();
  const ring = (rx, ry, a, col, w, front) => { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.ellipse(cx, cy, rx, ry, a, front ? 0 : Math.PI, front ? Math.PI : Math.PI * 2); g.stroke(); };
  g.globalCompositeOperation = 'lighter';
  ring(38, 9 + Math.sin(t * 0.7) * 2, -0.18, 'rgba(255,214,140,0.85)', 1, true);
  ring(34, 7 + Math.cos(t * 0.9) * 2, 0.22, 'rgba(70,240,255,0.7)', 0.8, true);
  ring(38, 9 + Math.sin(t * 0.7) * 2, -0.18, 'rgba(255,214,140,0.35)', 1, false);
  ring(34, 7 + Math.cos(t * 0.9) * 2, 0.22, 'rgba(70,240,255,0.3)', 0.8, false);
  const pulse = 0.18 + Math.sin(t * 2) * 0.05;
  const alarm = world.alarm > 0 && Math.floor(now / 160) % 2;
  const grd = g.createRadialGradient(cx, cy, 4, cx, cy, 44);
  grd.addColorStop(0, alarm ? 'rgba(255,60,80,0.45)' : 'rgba(170,110,255,' + pulse.toFixed(2) + ')'); grd.addColorStop(1, 'rgba(170,110,255,0)');
  g.fillStyle = grd; g.fillRect(cx - 44, cy - 44, 88, 88);
  g.restore();
}

// ------------------------------------------------------------------ particles
function stParts() {
  const g = ctx;
  g.save(); g.globalCompositeOperation = 'lighter';
  for (const p of world.parts) {
    if (p.t === 'spark') { g.fillStyle = 'rgba(' + (p.c || '255,214,140') + ',' + Math.min(1, p.life * 2).toFixed(2) + ')'; g.fillRect(p.x - 0.4, p.y - 0.4, 0.9, 0.9); }
    else if (p.t === 'glow') { g.fillStyle = 'rgba(' + p.c + ',' + (p.life * 0.9).toFixed(2) + ')'; g.beginPath(); g.arc(p.x, p.y, 0.8, 0, Math.PI * 2); g.fill(); }
    else if (p.t === 'flash') { const r = p.r * (1.3 - p.life); const grd = g.createRadialGradient(p.x, p.y, 0, p.x, p.y, r); grd.addColorStop(0, 'rgba(255,240,200,' + Math.min(1, p.life * 1.6).toFixed(2) + ')'); grd.addColorStop(1, 'rgba(255,200,110,0)'); g.fillStyle = grd; g.fillRect(p.x - r, p.y - r, 2 * r, 2 * r); }
    else if (p.t === 'packet') { g.fillStyle = 'rgba(70,240,255,0.9)'; g.beginPath(); g.moveTo(p.x, p.y - 3); g.lineTo(p.x + 3, p.y); g.lineTo(p.x, p.y + 3); g.lineTo(p.x - 3, p.y); g.closePath(); g.fill(); }
  }
  g.restore();
  for (const p of world.parts) {
    if (p.t === 'smoke') { g.fillStyle = 'rgba(150,150,170,' + Math.min(0.6, p.life * 0.5).toFixed(2) + ')'; g.beginPath(); g.arc(p.x, p.y, 1 + (p.r || 0), 0, Math.PI * 2); g.fill(); }
    else if (p.t === 'satfly') {       // the finished satellite flies to the constellation, engine on
      const curve = k => { const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2; return [p.x0 + (p.tx - p.x0) * e, p.y0 + (p.ty - p.y0) * e - Math.sin(e * Math.PI) * 40, e]; };
      const k = 1 - p.life / p.max, [cx, cy, e] = curve(k), h = SAT_H - (SAT_H - 16) * e;
      g.save(); g.globalCompositeOperation = 'lighter';
      for (let i = 1; i <= 8; i++) { const [tx, ty] = curve(Math.max(0, k - i * 0.02)); g.fillStyle = 'rgba(110,200,255,' + (0.6 - i * 0.07).toFixed(2) + ')'; g.beginPath(); g.arc(tx, ty + h * 0.4, Math.max(0.3, 2.4 - i * 0.25), 0, Math.PI * 2); g.fill(); }
      g.restore();
      stMiniSat(cx, cy, h);
    }
  }
}

// ------------------------------------------------------------------ messenger ship: a session is waiting for you (question, permission)
function stMessenger(now, dt) {
  const want = world.waiting && world.waiting.size ? 1 : 0;
  world.messenger += Math.sign(want - world.messenger) * Math.min(Math.abs(want - world.messenger), dt * 0.7);
  const m = world.messenger;
  if (m < 0.01) return;
  const g = ctx, t = now / 1000, portrait = ST_LAYOUT === 'portrait';
  const e = 1 - Math.pow(1 - m, 3);
  const hx = portrait ? W * 0.5 : W * 0.72, hy = portrait ? 52 : 32;
  const x = hx + (1 - e) * (W * 0.45), y = hy - (1 - e) * 60 + Math.sin(t * 2) * 1.5;
  // amber call beam sweeping the station
  g.save(); g.globalCompositeOperation = 'lighter';
  const sweep = Math.sin(t * 1.3) * 30;
  const grd = g.createLinearGradient(x, y + 8, x + sweep, y + 90);
  grd.addColorStop(0, 'rgba(255,176,112,' + (0.35 * e).toFixed(2) + ')'); grd.addColorStop(1, 'rgba(255,176,112,0)');
  g.fillStyle = grd; g.beginPath(); g.moveTo(x - 4, y + 8); g.lineTo(x + 4, y + 8); g.lineTo(x + sweep + 26, y + 90); g.lineTo(x + sweep - 26, y + 90); g.closePath(); g.fill();
  g.restore();
  const w = 50, h = 30;
  if (ok(STI.shuttle)) g.drawImage(STI.shuttle, x - w / 2, y - h / 2, w, h);
  else { g.fillStyle = '#c9d4ff'; stRound(x - w / 2, y - 6, w, 12, 5); g.fill(); }
  const blink = Math.floor(now / 350) % 2;
  g.save(); g.globalCompositeOperation = 'lighter';
  for (const [bx, by] of [[x - 14, y - 7], [x + 12, y - 7]]) {
    const r = g.createRadialGradient(bx, by, 0, bx, by, 6); r.addColorStop(0, blink ? 'rgba(255,90,60,0.95)' : 'rgba(255,190,90,0.9)'); r.addColorStop(1, 'rgba(255,120,60,0)');
    g.fillStyle = r; g.fillRect(bx - 6, by - 6, 12, 12);
  }
  g.restore();
  // panel: what is waiting, and since when
  const rows = [...world.waiting.values()].sort((p, q) => p.since - q.since).slice(0, 3);
  const since = ms => { const s = Math.max(0, Math.round((Date.now() - ms) / 1000)); return s < 60 ? s + T().sec : Math.round(s / 60) + T().min; };
  const lines = rows.map(r => clip(norm(r.slabel || T().session), portrait ? 18 : 22) + ' · ' + norm(r.k === 'permission' ? T().permission : T().question) + ' · ' + since(r.since));
  if (world.waiting.size > 3) lines.push(norm(T().others(world.waiting.size - 3)));
  g.font = '700 5px ui-monospace, Menlo, monospace'; g.textBaseline = 'middle';
  const title = norm(T().needsYou);
  const pw = Math.min(W - 8, Math.max(g.measureText(title).width + 14, ...lines.map(s => g.measureText(s).width + 8)));
  const px = Math.max(4, Math.min(W - 4 - pw, x - pw / 2)), py = y + h / 2 + 2, ph = 10 + lines.length * 7;
  g.globalAlpha = e;
  g.fillStyle = 'rgba(30,14,8,0.88)'; stRound(px, py, pw, ph, 2); g.fill();
  g.strokeStyle = blink ? 'rgba(255,176,112,0.95)' : 'rgba(255,90,60,0.95)'; g.lineWidth = 0.6; stRound(px, py, pw, ph, 2); g.stroke();
  g.fillStyle = blink ? '#ffb070' : '#ffffff'; g.fillText('! ' + title, px + 4, py + 5);
  g.fillStyle = '#ffe2c8'; lines.forEach((s, i) => g.fillText(s, px + 4, py + 12 + i * 7));
  g.globalAlpha = 1;
}

// ------------------------------------------------------------------ rendering one frame
function busyAt(k) { return [...world.agents.values()].some(a => a.phase === 'work' && a.cur && a.cur.k === k); }
function stRender(now, dt) {
  const g = ctx;
  g.fillStyle = '#05060f'; g.fillRect(0, 0, W, H);
  const L = ST_LAYOUTS[ST_LAYOUT];
  if (ok(STI.plate)) g.drawImage(STI.plate, L.px, 0, L.pw, H);
  stBuildOcc();
  stConstellation(now);
  stShuttle();
  // characters and the pieces of the plate in front of them, sorted by depth
  const items = ST_OCC.filter(o => o.img).map(o => ({ y: o.front, occ: o }));
  for (const a of world.agents.values()) if (!(a.hidden > 0)) { const [sx, sy] = project(a); items.push({ y: sy, a, sx, sy }); }
  items.push({ y: ST_SATY, sat: true });           // just after the cradle, which it must not cover
  items.sort((p, q) => p.y - q.y);
  const drawn = [];
  for (const it of items) {
    if (it.occ) { const [bx, by, bw, bh] = it.occ.box; g.drawImage(it.occ.img, bx, by, bw, bh); if (it.occ === ST_OCC[0]) stCoreFx(now); }
    else if (it.sat) stSatellite(now);
    else {
      const a = it.a, e = TH.embark / tempo;
      const k = a.fadeOut > 0 ? a.fadeOut / e : a.fadeIn > 0 ? 1 - a.fadeIn / e : 1;   // going through the airlock: fade towards the shuttle
      if (k < 1) {
        g.save(); g.globalAlpha = Math.max(0, k);
        stGuy(a, it.sx + (ST_LOCK[0] - it.sx) * (1 - k) * 0.6, it.sy + (ST_LOCK[1] - it.sy) * (1 - k) * 0.6, now);
        g.restore();
        continue;                                   // no tag while going through the airlock
      }
      a.sx = stGuy(a, it.sx, it.sy, now); a.sy = it.sy; drawn.push(a);
    }
  }
  if (!ST_OCC[0].img) stCoreFx(now);
  stParts();
  if (DEBUG_GRILLE) stDebug();
  if (world.alarm > 0) {
    world.alarm -= dt;
    if (Math.floor(now / 160) % 2) { g.fillStyle = 'rgba(255,40,60,0.12)'; g.fillRect(0, 0, W, H); g.strokeStyle = 'rgba(255,77,94,0.9)'; g.lineWidth = 1.5; g.strokeRect(1, 1, W - 2, H - 2); }
  }
  // tags and bubbles: find a free spot (neither on another tag nor on a character)
  g.font = '700 5px ui-monospace, Menlo, monospace'; g.textBaseline = 'middle';
  const bodies = drawn.map(a => ({ a, x: a.sx - (a.figW || 14) / 2, y: a.sy - (a.figH || 40), w: a.figW || 14, h: a.figH || 40 }));
  const hit = (x, y, w, h, list) => list.some(r => x < r.x + r.w && r.x < x + w && y < r.y + r.h && r.y < y + h);
  const tags = [];
  for (const a of [...drawn].sort((p, q) => q.sy - p.sy)) {
    const tw = g.measureText(a.label).width + 6, b = bubbleFor(a), bw = b ? 12 : 0;
    const bx = Math.round(a.sx - tw / 2), by = a.sy - (a.figH || 40) - 9 - (a.carry ? 9 : 0);
    const side = tw / 2 + 10;
    const cands = [[0, 0], [0, -8], [-side, -3], [side, -3], [0, -16], [-side, -11], [side, -11], [0, -24], [-side, -19], [side, -19]];
    const others = bodies.filter(r => r.a !== a);
    const free = ([dx, dy], withBodies) => !hit(bx + dx, by + dy - 6, tw + bw, 13, tags) && (!withBodies || !hit(bx + dx, by + dy, tw + bw, 7, others)) && by + dy > 1;
    const [dx, dy] = cands.find(c => free(c, true)) || cands.find(c => free(c, false)) || [0, -32];
    const tx = bx + dx, ty = by + dy;
    tags.push({ x: tx, y: ty - 6, w: tw + bw, h: 13 });
    if (dx || dy < -8) { g.strokeStyle = 'rgba(70,240,255,0.45)'; g.lineWidth = 0.4; g.beginPath(); g.moveTo(tx + tw / 2, ty + 7); g.lineTo(a.sx, a.sy - (a.figH || 40) + 2); g.stroke(); }
    g.fillStyle = 'rgba(8,14,34,0.82)'; stRound(tx, ty, tw, 7, 1.5); g.fill();
    g.strokeStyle = 'rgba(70,240,255,0.85)'; g.lineWidth = 0.5; stRound(tx, ty, tw, 7, 1.5); g.stroke();
    g.fillStyle = a.helmet; g.fillText(a.label, tx + 3, ty + 3.7);
    if (b) stBubble(b, tx + tw + 1, ty - 6);
  }
  stMessenger(now, dt);
}
function stRound(x, y, w, h, r) { const g = ctx; g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
function stBubble(name, x, y) {
  const g = ctx;
  g.fillStyle = '#f6f8ff'; stRound(x, y, 11, 10, 2.5); g.fill();
  g.beginPath(); g.moveTo(x + 2, y + 9); g.lineTo(x + 1, y + 12); g.lineTo(x + 5, y + 9.5); g.fill();
  g.strokeStyle = 'rgba(70,240,255,0.9)'; g.lineWidth = 0.5; stRound(x, y, 11, 10, 2.5); g.stroke();
  g.save(); g.imageSmoothingEnabled = false; g.drawImage(icon(name), x + 2, y + 1.5, 7, 7); g.restore();
}

// ------------------------------------------------------------------ #debug and #debug=nav: the mask over the plate
let stNavImg = null;
function stDebug() {
  const g = ctx;
  if (ST_NAV && !stNavImg) {
    stNavImg = mk(ST_NAV.w, ST_NAV.h); const c = stNavImg.getContext('2d'), id = c.createImageData(ST_NAV.w, ST_NAV.h);
    for (let i = 0; i < ST_NAV.m.length; i++) if (ST_NAV.m[i]) { id.data[i * 4] = 60; id.data[i * 4 + 1] = 255; id.data[i * 4 + 2] = 120; id.data[i * 4 + 3] = 85; }
    c.putImageData(id, 0, 0);
  }
  if (stNavImg) g.drawImage(stNavImg, 0, 0, W, H);
  if (ST_NAV) {
    g.lineWidth = 0.4;
    for (const [k, pts] of [...Object.entries(ST_NAV.floors), ...Object.entries(ST_NAV.passages)]) {
      g.strokeStyle = k in ST_NAV.passages ? 'rgba(70,240,255,0.95)' : 'rgba(255,230,80,0.9)';
      g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath(); g.stroke();
    }
  }
  // the displayed world (demo, replay or live): every drawn position is counted too
  const mo = window.__navWorld || (window.__navWorld = { positions: 0, off: 0, agentsMax: 0 });
  for (const a of world.agents.values()) if (!(a.hidden > 0)) { mo.positions++; if (!stFloor(a.x, a.y)) mo.off++; }
  mo.agentsMax = Math.max(mo.agentsMax, world.agents.size);
  const r = window.__navRes;
  if (r) {
    g.fillStyle = 'rgba(255,255,255,0.55)';
    for (const [x, y] of r.points) { const [px, py] = S(x, y); g.fillRect(px - 0.25, py - 0.25, 0.5, 0.5); }
    g.fillStyle = '#ff2d4a';
    for (const [x, y] of r.faults) { const [px, py] = S(x, y); g.fillRect(px - 1.2, py - 1.2, 2.4, 2.4); }
  }
  const mark = (p, col, label) => { const [x, y] = S(p.x, p.y); g.fillStyle = col; g.beginPath(); g.arc(x, y, 1.6, 0, Math.PI * 2); g.fill(); if (label) { g.fillStyle = '#fff'; g.font = '4px Menlo'; g.fillText(label, x + 2.2, y + 1.2); } };
  for (const [k, st] of Object.entries(TH.stations)) mark(nearestFree(st), '#ff4d5e', k);
  mark(TH.home, '#e07cff', 'home'); mark(TH.spawn, '#46f0ff', 'airlock');
  TH.slots.forEach(([x, y]) => mark(nearestFree({ x, y }), '#ffd166'));
  if (r) {
    const ok0 = r.off === 0 && r.crew.off === 0 && r.unreachable === 0 && r.crew.unreachable === 0 && mo.off === 0;
    g.fillStyle = 'rgba(5,10,28,0.88)'; g.fillRect(4, H - 48, 168, 46);
    g.strokeStyle = ok0 ? '#5dff9a' : '#ff4d5e'; g.lineWidth = 0.6; g.strokeRect(4.5, H - 47.5, 167, 45);
    g.font = '700 5px ui-monospace, Menlo, monospace'; g.textBaseline = 'middle';
    g.fillStyle = ok0 ? '#5dff9a' : '#ff4d5e'; g.fillText('NAV CHECK: ' + (ok0 ? 'OK' : 'FAILED'), 8, H - 41);
    g.fillStyle = '#dff8ff';
    g.fillText(r.pairs + ' paths, ' + r.positions + ' positions, off floor: ' + r.off, 8, H - 33);
    g.fillText('unreachable: ' + r.unreachable + '; crew of ' + r.crew.agents + ': ' + r.crew.positions + ' pos.', 8, H - 25);
    g.fillText('crew off floor: ' + r.crew.off + ', unreachable: ' + r.crew.unreachable, 8, H - 17);
    g.fillText('on screen: ' + mo.positions + ' positions, off floor: ' + mo.off, 8, H - 9);
  }
}
if (DEBUG_NAV) setTimeout(() => {
  if (TH.name !== 'station') return;
  const t0 = performance.now(), r = navTest();
  window.__navRes = r;
  window.__nav = { pairs: r.pairs, positions: r.positions, off: r.off, unreachable: r.unreachable, crew: r.crew, ms: Math.round(performance.now() - t0) };
}, 200);

// ------------------------------------------------------------------ bottom bar, a glass panel
function stHud(lines, info) {
  // landscape: the feed on the left (3 lines), counters and project on the right; portrait: counters and project on top, feed below
  const g = hudCtx, port = H > W;
  g.clearRect(0, 0, W, HUD_H);
  g.fillStyle = 'rgba(7,12,31,0.96)'; g.fillRect(0, 0, W, HUD_H);
  g.strokeStyle = 'rgba(70,240,255,0.9)'; g.lineWidth = 0.6; g.strokeRect(0.5, 0.5, W - 1, HUD_H - 1);
  g.font = '700 5.2px ui-monospace, Menlo, monospace'; g.textBaseline = 'middle';
  lines.slice(0, 3).forEach(([who, verb, ic, col], i) => {
    const y = (port ? 14 : 4.5) + i * 7.2;
    g.globalAlpha = i === 0 ? 1 : i === 1 ? 0.7 : 0.45;
    if (ic) { g.save(); g.imageSmoothingEnabled = false; g.drawImage(icon(ic), 4, y - 3, 6, 6); g.restore(); }
    g.fillStyle = col || '#ffffff'; g.fillText(norm(who), 14, y);
    g.fillStyle = '#9fdfff'; g.fillText(verb, 14 + g.measureText(norm(who)).width + 5, y);
    g.globalAlpha = 1;
  });
  g.textAlign = 'right';
  let x = W - 5;
  const put = (s, col, ic) => { g.fillStyle = col; g.fillText(s, x, 6); x -= g.measureText(s).width + 2; if (ic) { g.save(); g.imageSmoothingEnabled = false; g.drawImage(icon(ic), x - 6, 3, 6, 6); g.restore(); x -= 8; } x -= 6; };
  put(info.clock, '#9fdfff'); put(String(info.done), '#ffffff', 'sat'); put(String(info.bricks), '#ffffff', 'edit'); put(String(info.onSite), '#ffffff', 'drone');
  const m = info.mode, mc = m === 'LIVE' ? '#ff4d5e' : m === 'DEMO' ? '#ffb347' : '#46f0ff';
  if (port) {                        // top left, cut before the counters
    g.textAlign = 'left';
    const x0 = m === 'LIVE' ? 9 : 5, room = x - x0 - g.measureText(m).width - 8;
    let p = info.project; while (p.length > 3 && g.measureText(p).width > room) p = p.slice(0, -2) + '…';
    g.fillStyle = mc; g.fillText(m, x0, 6);
    if (m === 'LIVE' && info.blink) { g.beginPath(); g.arc(5, 6, 1.3, 0, Math.PI * 2); g.fill(); }
    g.fillStyle = '#ffffff'; g.fillText(p, x0 + g.measureText(m).width + 5, 6);
    return;
  }
  g.fillStyle = '#ffffff'; g.fillText(info.project, W - 5, 16.5);
  const pw = g.measureText(info.project).width;
  g.fillStyle = mc; g.fillText(m, W - 5 - pw - 6, 16.5);
  if (m === 'LIVE' && info.blink) { g.beginPath(); g.arc(W - 5 - pw - 8 - g.measureText(m).width - 3, 16.5, 1.3, 0, Math.PI * 2); g.fill(); }
  g.textAlign = 'left';
}
ICONS.drone = ['..ggg..', '.gGGGg.', 'gGbbbGg', 'gGbwbGg', 'gGbbbGg', '.gGGGg.', '..ggg..'];
ICONS.sat = ['.......', 'bb.y.bb', 'bbyyybb', 'bbyyybb', 'bb.y.bb', '...g...', '.......'];
