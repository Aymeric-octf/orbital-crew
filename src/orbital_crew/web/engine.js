// Orbital Crew, engine: the world (agents, paths, satellite), the data sources (demo, live, replay) and the
// interface. No content text ever arrives here: the server only sends the kind of action, the agent type, a file
// extension, the tag of a known connector and short work labels. Drawing is in station.js, shared pieces in common.js.
'use strict';

const PER = { edit: 2, write: 6 };

// ------------------------------------------------------------------ paths: A* on a fine grid
// A position is walkable if TH.inside says it is on the floor (the mask traced on the plate, see nav.js).
// The grid covers the screen (1.5 x 0.75 logical units, TH.grid) so that narrow passages, straight on screen,
// stay passable. A cell counts only if its center and four neighbor points are walkable; every segment of the
// final path is checked again point by point (steps of 0.02 tile).
let GRID = null, NX = 0, NY = 0, FREE = new Uint8Array(0), STEP = [];
const freePt = (x, y) => TH.inside(x, y);
function buildGrid() {
  GRID = TH.grid; NX = GRID.nx; NY = GRID.ny; FREE = new Uint8Array(NX * NY);
  const at = (u, v) => { const p = GRID.pt(u, v); return freePt(p.x, p.y); };
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const u = i + 0.5, v = j + 0.5;
    FREE[j * NX + i] = at(u, v) && at(u - 0.3, v - 0.3) && at(u + 0.3, v - 0.3) && at(u - 0.3, v + 0.3) && at(u + 0.3, v + 0.3) ? 1 : 0;
  }
  // cost of each step (real distance in tiles, the station grid is not square)
  const o = GRID.pt(0, 0);
  STEP = [];
  for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const p = GRID.pt(di, dj); STEP.push(Math.hypot(p.x - o.x, p.y - o.y)); }
  keepReachable();
  // rest slots and the home spot moved once and for all onto the connected floor
  TH.homeS = nearestFree(TH.home); TH.slotsS = TH.slots.map(([x, y]) => { const p = nearestFree({ x, y }); return [p.x, p.y]; });
}
// keep only the floor connected to the airlock (no isolated pocket behind equipment)
function keepReachable() {
  const [si, sj] = cell(TH.spawn.x, TH.spawn.y);
  let s0 = sj * NX + si;
  if (!FREE[s0]) { const c = nearestFree(TH.spawn); const [i, j] = cell(c.x, c.y); s0 = j * NX + i; }
  const seen = new Uint8Array(NX * NY), todo = [s0]; seen[s0] = 1;
  while (todo.length) {
    const k = todo.pop(), ki = k % NX, kj = (k / NX) | 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const ni = ki + di, nj = kj + dj; if ((!di && !dj) || ni < 0 || nj < 0 || ni >= NX || nj >= NY) continue;
      const n = nj * NX + ni; if (seen[n] || !FREE[n]) continue;
      if (di && dj && (!FREE[kj * NX + ni] || !FREE[nj * NX + ki])) continue;
      seen[n] = 1; todo.push(n);
    }
  }
  for (let k = 0; k < NX * NY; k++) if (!seen[k]) FREE[k] = 0;
}
const cell = (x, y) => { const [u, v] = GRID.uv(x, y); return [Math.max(0, Math.min(NX - 1, Math.floor(u))), Math.max(0, Math.min(NY - 1, Math.floor(v)))]; };
const center = k => GRID.pt(k % NX + 0.5, ((k / NX) | 0) + 0.5);
function sight(p, q) {
  const d = Math.hypot(q.x - p.x, q.y - p.y), n = Math.ceil(d / 0.02);
  for (let k = 1; k < n; k++) if (!freePt(p.x + (q.x - p.x) * k / n, p.y + (q.y - p.y) * k / n)) return false;
  return true;
}
// the nearest walkable point (a free grid cell), or the point itself if it already is
function nearestFree(p) {
  const [ci, cj] = cell(p.x, p.y);
  if (freePt(p.x, p.y) && FREE[cj * NX + ci]) return { x: p.x, y: p.y, z: p.z };
  let best = -1, bd = 1e9;
  for (let k = 0; k < NX * NY; k++) if (FREE[k]) { const c = center(k), d = (c.x - p.x) ** 2 + (c.y - p.y) ** 2; if (d < bd) { bd = d; best = k; } }
  return best < 0 ? { x: p.x, y: p.y, z: p.z } : Object.assign(center(best), { z: p.z });
}
// null if the goal is unreachable (never a straight line through a wall)
function astar(from, to) {
  if (sight(from, to)) return [];
  const [si, sj] = cell(from.x, from.y), [ti, tj] = cell(to.x, to.y);
  const N = NX * NY, g = new Float32Array(N).fill(1e9), f = new Float32Array(N), prev = new Int32Array(N).fill(-1), shut = new Uint8Array(N);
  const s = sj * NX + si, t = tj * NX + ti;
  const ok = k => FREE[k] || k === s || k === t;
  const tc = center(t), h = k => { const c = center(k); return Math.hypot(c.x - tc.x, c.y - tc.y); };
  const heap = [];                                   // binary heap on f = g + h
  const push = k => { heap.push(k); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (f[heap[p]] <= f[k]) break; heap[i] = heap[p]; i = p; } heap[i] = k; };
  const pop = () => { const top = heap[0], k = heap.pop(); if (heap.length) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= heap.length) break; if (c + 1 < heap.length && f[heap[c + 1]] < f[heap[c]]) c++; if (f[heap[c]] >= f[k]) break; heap[i] = heap[c]; i = c; } heap[i] = k; } return top; };
  g[s] = 0; f[s] = h(s); push(s);
  while (heap.length) {
    const k = pop();
    if (shut[k]) continue;
    if (k === t) break;
    shut[k] = 1;
    const ki = k % NX, kj = (k / NX) | 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue;
      const ni = ki + di, nj = kj + dj; if (ni < 0 || nj < 0 || ni >= NX || nj >= NY) continue;
      const n = nj * NX + ni; if (shut[n] || !ok(n)) continue;
      if (di && dj && (!ok(kj * NX + ni) || !ok(nj * NX + ki))) continue;
      const ng = g[k] + STEP[(dj + 1) * 3 + di + 1];
      if (ng < g[n]) { g[n] = ng; f[n] = ng + h(n); prev[n] = k; push(n); }
    }
  }
  if (s !== t && prev[t] < 0) return null;
  const pts = []; for (let k = prev[t]; k >= 0 && k !== s; k = prev[k]) pts.unshift(center(k));
  // pull the string tight: keep only useful corners (each kept segment is checked)
  const out = []; let cur = from;
  for (let i = 0; i < pts.length; i++) { const nxt = i + 1 < pts.length ? pts[i + 1] : to; if (!sight(cur, nxt)) { out.push(pts[i]); cur = pts[i]; } }
  return out;
}

// ------------------------------------------------------------------ the world
let tempo = 1;
class Agent {
  constructor(key, type, proj) {
    this.key = key; this.type = type; this.lead = key === 'lead' || key.startsWith('lead:'); this.proj = proj || null;
    this.x = TH.home.x; this.y = TH.home.y; this.z = 0; this.hidden = 0; this.back = false; this.flip = false;
    this.path = []; this.queue = []; this.cur = null; this.phase = null; this.workT = 0; this.workMax = 1;
    this.walkT = 0; this.skin = null; this.bubble = null; this.carry = null; this.leaving = false; this.gone = false;
    this.idleT = 0; this.shake = 0; this.slot = -1; this.placed = 0; this.blink = Math.random() * 4; this.climbing = false;
  }
}
function face(a, fx, fy) { const sx = fx - fy, sy = fx + fy; a.back = sy < 0; a.flip = sx < 0; }

class World {
  constructor(opts) {
    this.agents = new Map(); this.bricks = 0; this.parts = [];
    this.alarm = 0; this.shuttle = { t: 1, v: 0 }; this.project = '—'; this.lastEvent = performance.now();
    this.stats = { arrive: 0, leave: 0, events: 0 };
    this.bugs = [];                 // critters released by bugs (stuck agents), they linger a while
    this.waiting = new Map();       // session id -> { k: question | permission, since, slabel }: a session needs you
    this.messenger = 0;             // messenger ship: 0 far away, 1 in place
    if (!(opts && opts.noLead)) face(this.add('lead', 'lead'), 1, 0);      // merged live adds one main agent per session
  }
  add(key, type, proj) {
    let a = this.agents.get(key);
    if (a) return a;
    a = new Agent(key, type || 'agent', proj);
    // the spot near the core goes to the first main agent; the other main agents take a rest slot
    const homeTaken = [...this.agents.values()].some(o => o.lead && o.slot < 0);
    if (!a.lead || homeTaken) { const used = new Set([...this.agents.values()].map(x => x.slot)); a.slot = TH.slots.findIndex((_, i) => !used.has(i)); if (a.slot < 0) a.slot = this.agents.size % TH.slots.length; }
    const h = this.home(a); a.x = h.x; a.y = h.y;
    this.agents.set(key, a);
    return a;
  }
  home(a) { const sl = TH.slotsS || TH.slots; return a.slot < 0 ? (TH.homeS || TH.home) : { x: sl[a.slot][0], y: sl[a.slot][1] }; }
  cur() { return this.bricks % TH.cap; }
  done() { return Math.floor(this.bricks / TH.cap); }
  addBricks(n) {
    for (let i = 0; i < n; i++) {
      this.bricks++;
      if (this.cur() === 0 && this.live) TH.onComplete(this);
    }
  }
  screen(a, dz) { const [x, y] = S(a.x, a.y, (a.z || 0) + (dz || 0)); return [x, y]; }
  // ---------------------------------------------------------- events
  dispatch(e, animate) {
    this.live = animate;
    this.stats.events++;
    if (e.k === 'arrive') this.stats.arrive++;
    if (e.k === 'leave') this.stats.leave++;
    let a = this.agents.get(e.a);
    if (e.k === 'leave') {
      if (!a) return;
      if (!animate) { this.agents.delete(e.a); return; }
      a.queue.push({ k: 'leave' }); log(a, e); return;
    }
    if (e.h) e = Object.assign({}, e, { n: T().hidden });                                   // description masked by the config
    if (a && e.k === 'arrive' && e.n && a.name !== e.n) { a.name = e.n; a.tag = false; }   // name known afterwards
    if (!a) {
      a = this.add(e.a, e.k === 'arrive' ? e.s : 'agent', e.p);
      if (e.n) a.name = e.n;
      if (e.slabel) a.slabel = e.slabel;
      if (e.skin) a.skin = e.skin;
      if (animate && e.k === 'arrive') { a.x = TH.spawn.x; a.y = TH.spawn.y; a.path = this.route(a, this.home(a)); TH.onArrive(this, a); log(a, e); return; }
      if (e.k === 'arrive') return;
    } else if (e.k === 'arrive') return;
    if (!animate) { this.instant(e); return; }
    this.lastEvent = performance.now();
    if (e.k === 'error') { TH.onError(this, a, e); a.shake = 0.6; a.bubble = { icon: 'error', t: 1.2 }; log(a, e); return; }
    if (e.k === 'order') { const [x] = this.screen(a); this.parts.push({ t: 'packet', who: a, x, y: -8, vy: 70, life: 2.6 / tempo }); a.bubble = { icon: 'order', t: 1.4 }; log(a, e); return; }
    if (e.k === 'talk' || e.k === 'think') { if (!a.cur && !a.queue.length && !a.path.length) a.bubble = { icon: e.k, t: 0.9 }; return; }
    if (e.k === 'spawn') { a.bubble = { icon: 'spawn', t: 1.2 }; log(a, e); return; }
    while (a.queue.length >= 5) this.instant(a.queue.shift());
    a.queue.push({ k: e.k, x: e.x, s: e.s });
    log(a, e);
  }
  instant(e) {
    if (e.k === 'edit' || e.k === 'write') this.addBricks(PER[e.k]);
  }
  // ---------------------------------------------------------- paths
  route(a, to) {
    const p = [];
    to = nearestFree(to);                      // a station or slot off the floor becomes the nearest free point
    const via = astar({ x: a.x, y: a.y }, to);
    if (!via) { this.lost = (this.lost || 0) + 1; return p; }   // unreachable: stay where you are
    for (const q of via) p.push({ x: q.x, y: q.y, z: 0 });
    p.push({ x: to.x, y: to.y, z: 0 });
    return p;
  }
  start(a, act) {
    a.cur = act; a.phase = 'go'; a.idleT = 0; a.placed = 0;
    if (act.k === 'leave') { a.leaving = true; a.path = this.route(a, TH.spawn); return; }
    if (act.k === 'misc') { a.path = []; return; }
    const st = TH.stations[act.k === 'edit' || act.k === 'write' ? 'weld' : act.k];
    if (!st) { a.path = []; return; }
    const n = [...this.agents.values()].filter(o => o !== a && o.cur && (o.cur.k === act.k || ((o.cur.k === 'edit' || o.cur.k === 'write') && (act.k === 'edit' || act.k === 'write')))).length;
    const off = [0, 0.45, -0.45, 0.9, -0.9][n % 5];
    a.path = this.route(a, { x: st.x + st.row[0] * off, y: st.y + st.row[1] * off, z: st.z || 0 });
  }
  finish(a) {
    const k = a.cur && a.cur.k;
    if (k === 'mcp') a.carry = { life: 2.4 / tempo };
    if ((k === 'edit' || k === 'write') && a.placed < PER[k]) this.addBricks(PER[k] - a.placed);
    a.cur = null; a.phase = null; a.idleT = 0;
  }
  // ---------------------------------------------------------- time step
  step(dt) {
    for (const a of this.agents.values()) {
      a.blink += dt; if (a.shake > 0) a.shake -= dt;
      if (a.bubble) { a.bubble.t -= dt; if (a.bubble.t <= 0) a.bubble = null; }
      if (a.carry) { a.carry.life -= dt; if (a.carry.life <= 0) { a.carry = null; const [x, y] = this.screen(a, 30); this.parts.push({ t: 'spark', x, y, life: 0.5 }); } }
      if (a.hidden > 0) { a.hidden -= dt; if (a.hidden <= 0) a.fadeIn = TH.embark ? TH.embark / tempo : 0; continue; }   // still in the shuttle
      if (a.fadeIn > 0) a.fadeIn -= dt;
      if (a.fadeOut > 0) { a.fadeOut -= dt; if (a.fadeOut <= 0) { a.gone = true; TH.onGone(this, a); } continue; }   // going through the airlock
      if (!a.cur && a.queue.length) this.start(a, a.queue.shift());
      const rush = a.queue.length > 2 ? 2.5 : 1;
      if (a.path.length) {
        const p = a.path[0];
        const pz = p.z || 0, dx = p.x - a.x, dy = p.y - a.y, dz = pz - a.z, dh = Math.hypot(dx, dy);
        a.climbing = dh < 0.01 && Math.abs(dz) > 0.5;
        if (dh >= 0.01) {
          face(a, dx, dy);
          const step = 2.3 * tempo * rush * dt;
          if (dh <= step) { a.x = p.x; a.y = p.y; a.z = pz; } else { a.x += dx / dh * step; a.y += dy / dh * step; a.z += dz * step / dh; }
          a.walkT += dt;
        } else {
          a.x = p.x; a.y = p.y;                        // at the foot of the point: only the height changes
          if (Math.abs(dz) > 0.5) { a.back = true; a.flip = true; }
          const step = 34 * tempo * rush * dt;
          a.z = Math.abs(dz) <= step ? pz : a.z + Math.sign(dz) * step;
        }
        if (Math.abs(a.x - p.x) < 1e-6 && Math.abs(a.y - p.y) < 1e-6 && Math.abs(a.z - pz) < 0.01) a.path.shift();
        if (!a.path.length && a.leaving) this.depart(a);
        continue;
      }
      a.climbing = false;
      if (a.cur && a.phase === 'go') {
        if (a.cur.k === 'leave') { this.depart(a); continue; }
        a.phase = 'work';
        const base = { read: 1.4, search: 1.3, plan: 1.1, bash: 1.5, web: 1.6, mcp: 1.0, misc: 0.8, edit: 1.2, write: 1.9 }[a.cur.k] || 1;
        a.workMax = a.workT = base / tempo / rush;
        const st = TH.stations[a.cur.k === 'edit' || a.cur.k === 'write' ? 'weld' : a.cur.k]; if (st) face(a, st.face[0], st.face[1]);
      }
      if (a.cur && a.phase === 'work') {
        a.workT -= dt;
        const k = a.cur.k;
        if (k === 'edit' || k === 'write') {
          const want = Math.min(PER[k], Math.floor((1 - a.workT / a.workMax) * PER[k] + 0.5));
          while (a.placed < want) { a.placed++; this.addBricks(1); const [x, y] = this.screen(a, 2); for (let i = 0; i < 3; i++) this.parts.push({ t: 'dust', x: x + (a.flip ? -6 : 6) + Math.random() * 4 - 2, y, vy: -8, vx: Math.random() * 8 - 4, life: 0.4 }); }
        }
        TH.workFx(this, a, k, dt);
        if (a.workT <= 0) this.finish(a);
        continue;
      }
      // idle: back to its slot
      a.idleT += dt;
      const hm = this.home(a);
      const away = Math.hypot(a.x - hm.x, a.y - hm.y) > 0.05 || a.z > 0.1;
      if (!a.cur && !a.queue.length && a.idleT > 0.6 / tempo && away) { a.path = this.route(a, hm); a.idleT = 0; }
      else if (!a.cur && !away) face(a, a.lead ? 1 : 0, a.lead ? 0 : 1);
    }
    for (const [k, a] of this.agents) if (a.gone) this.agents.delete(k);
    const sh = this.shuttle; if (sh.v) { sh.t = Math.max(0, Math.min(1, sh.t + sh.v * dt * tempo / 1.1)); if (sh.t === 0 && sh.v < 0) sh.v = 1; if (sh.t === 1 && sh.v > 0) sh.v = 0; }
    for (const p of this.parts) {
      p.life -= dt;
      if (p.t === 'mail') { const [x, y] = this.screen(p.who, 34); p.x = x; p.y = Math.min(p.y + p.vy * tempo * dt, y); }
      else if (p.vy !== undefined) { p.y += p.vy * dt; p.x += (p.vx || 0) * dt; if (p.t === 'item' || p.t === 'dust') p.vy += 70 * dt; if (p.g) p.vy += p.g * dt; if (p.t === 'smoke') p.r = Math.min(4, (p.r || 0) + dt * 2.5); }
    }
    this.parts = this.parts.filter(p => p.life > 0);
  }
  depart(a) {
    if (a.fadeOut > 0 || a.gone) return;
    if (TH.embark) a.fadeOut = TH.embark / tempo; else { a.gone = true; TH.onGone(this, a); }
  }
  busy() { return this.parts.length > 0 || this.alarm > 0 || this.shuttle.v !== 0 || [...this.agents.values()].some(a => a.path.length || a.cur || a.queue.length || a.bubble || a.shake > 0 || a.carry || a.fadeIn > 0 || a.fadeOut > 0); }
}

// ------------------------------------------------------------------ path check (#debug=nav)
// 1. One agent walks between every pair of points: stations, home spot, arrival airlock, rest slots, plus each
//    station with the offsets used when several agents work there (to and from the airlock and the home spot).
// 2. A whole crew (shuttle arrivals, actions, departures) runs at the same time in a separate world.
// Positions whose feet are off the walkable floor are counted: there must be 0.
function navTest() {
  const keep = tickBuf.slice();
  const base = [...Object.values(TH.stations).map(st => ({ x: st.x, y: st.y })), TH.home, TH.spawn, ...TH.slots.map(([x, y]) => ({ x, y }))];
  const offs = [];
  for (const st of Object.values(TH.stations)) for (const o of [0.45, -0.45, 0.9, -0.9]) offs.push({ x: st.x + st.row[0] * o, y: st.y + st.row[1] * o });
  const pairs = [];
  for (const p of base) for (const q of base) if (p !== q) pairs.push([p, q]);
  for (const p of offs) for (const q of [TH.home, TH.spawn]) pairs.push([p, q], [q, p]);
  const r = { pairs: pairs.length, positions: 0, off: 0, unreachable: 0, crew: { positions: 0, off: 0, agents: 0 }, points: [], faults: [] };
  const floor = TH.floor || freePt;
  const look = (x, y) => { r.positions++; const okp = floor(x, y); if (!okp) { r.off++; if (r.faults.length < 60) r.faults.push([x, y]); } return okp; };
  const w = new World(), a = w.add('nav', 'Explore');
  for (const [p, q] of pairs) {
    const s0 = nearestFree(p); a.x = s0.x; a.y = s0.y;
    const lost = w.lost || 0;
    a.path = w.route(a, q);
    if ((w.lost || 0) > lost) r.unreachable++;
    let prev = { x: a.x, y: a.y };
    look(a.x, a.y);
    for (const wp of a.path) {                        // follow the path in steps of 0.02 tile
      const d = Math.hypot(wp.x - prev.x, wp.y - prev.y), n = Math.max(1, Math.ceil(d / 0.02));
      for (let k = 1; k <= n; k++) { const x = prev.x + (wp.x - prev.x) * k / n, y = prev.y + (wp.y - prev.y) * k / n; if (look(x, y) && k % 6 === 0 && r.points.length < 6000) r.points.push([x, y]); }
      prev = wp;
    }
  }
  // the crew: 8 sub-agents that arrive, work everywhere and leave, while the main agent works too
  const types = ['Explore', 'builder', 'reviewer', 'writer', 'general-purpose', 'Plan', 'web-fetch', 'Explore'];
  const kinds = ['read', 'search', 'edit', 'write', 'bash', 'web', 'mcp', 'plan'];
  const e = new World(); let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const dt = 1 / 30;
  for (let t = 0, i = 0; t < 120; t += dt, i++) {
    if (i % 15 === 0) {
      const who = Math.floor(rnd() * 9), key = who === 8 ? 'lead' : 'r' + who;
      if (t > 100 && key !== 'lead') e.dispatch({ a: key, k: 'leave' }, true);
      else if (key !== 'lead' && !e.agents.has(key)) e.dispatch({ a: key, k: 'arrive', s: types[who] }, true);
      else e.dispatch({ a: key, k: kinds[Math.floor(rnd() * kinds.length)], x: '.md' }, true);
    }
    e.step(dt);
    for (const b of e.agents.values()) if (!(b.hidden > 0)) { r.crew.positions++; if (!floor(b.x, b.y)) { r.crew.off++; if (r.faults.length < 60) r.faults.push([b.x, b.y]); } }
    r.crew.agents = Math.max(r.crew.agents, e.agents.size);
  }
  r.crew.unreachable = e.lost || 0;
  tickBuf.length = 0; tickBuf.push(...keep);
  return r;
}

// ------------------------------------------------------------------ action feed
const tickBuf = [];
function log(a, e) {
  const v = T().verbs[e.k]; if (!v) return;
  let s = v;
  if (e.k === 'mcp' && e.s) s += ' (' + e.s + ')';
  if ((e.k === 'read' || e.k === 'edit' || e.k === 'write') && e.x) s += ' ' + e.x;
  if (e.k === 'spawn' && (e.n || e.s)) s += ' : ' + (e.n || signLabel(e.s));
  if (e.k === 'error' && e.b) s = T().bugOn + (e.s || T().aTool);
  if (!a.tag) TH.looks(a);
  const who = world.multi && !a.lead && a.slabel ? a.label + ' (' + clip(a.slabel, 28) + ')' : a.label;
  tickBuf.unshift([who, s, e.k, a.lead ? '#ffb070' : a.helmet]);
  if (tickBuf.length > 3) tickBuf.length = 3;
}
const $ = id => document.getElementById(id);
let hudClock = '--:--';
function renderHud(now) {
  TH.hud(tickBuf, {
    clock: hudClock, done: world.done(), bricks: world.bricks, onSite: [...world.agents.values()].filter(a => !a.lead).length,
    mode: mode === 'demo' ? 'DEMO' : mode.toUpperCase(), project: norm(mode === 'demo' ? T().fakeData : world.project), blink: Math.floor(now / 600) % 2 === 0,
  });
}

// ------------------------------------------------------------------ the station theme object
const THEMES = {
  station: {
    name: 'station', ox: ST_OX, oy: ST_OY, sx: ST_SX, sy: ST_SY, cap: ST_CAP, stations: ST_STATIONS, home: ST_HOME, spawn: ST_SPAWN, slots: ST_SLOTS,
    inside: stFree, floor: stFloor, grid: ST_GRID, embark: 0.6,
    render: stRender, hud: stHud, looks: stLooks,
    workFx() {},
    onComplete(w) {
      const slot = ST_CONST[Math.min(w.done() - 1, ST_CONST.length - 1)];
      w.parts.push({ t: 'satfly', x0: ST_SAT[0], y0: ST_SAT[1], tx: slot[0], ty: slot[1], life: 2.6, max: 2.6 });
      for (let k = 0; k < 26; k++) w.parts.push({ t: 'spark', x: ST_SAT[0], y: ST_SAT[1] + 18, vx: (Math.random() - 0.5) * 50, vy: 20 + Math.random() * 30, life: 0.8, g: -20, c: k % 2 ? '110,200,255' : '255,255,255' });
      w.parts.push({ t: 'flash', x: ST_SAT[0], y: ST_SAT[1] + 14, life: 0.6, r: 22 });
      w.sat = null;
    },
    onError(w, a, e) {
      w.alarm = 1.2;
      const [x, y] = w.screen(a, 22);
      for (let k = 0; k < 18; k++) w.parts.push({ t: 'spark', x, y, vx: (Math.random() - 0.5) * 70, vy: -Math.random() * 50, life: 0.6, g: 120, c: k % 3 ? '255,214,140' : '255,77,94' });
      // a real bug (the server saw the agent get stuck: e.b): a critter crawls on the lens with the tool, agent and session at fault (bugs.js)
      if (!e || !e.b) return;
      if (!a.tag) TH.looks(a);
      lensBug(w, { tool: e && e.s, who: a.label, slabel: (e && e.slabel) || a.slabel || w.project, t: (e && e.t) || Date.now(), fx: x / W });
    },
    onArrive(w, a) { a.hidden = 1.1 / tempo; w.shuttle = { t: 0, v: 1 }; },
    onGone(w) { w.shuttle = { t: 1, v: -1 }; },
  },
};
const TH = THEMES.station;
// the layout (landscape or portrait): frame, plate, mask, stations; with "keep", agents already there take their
// place again in the new layout (nothing is reloaded, neither sessions nor feed)
function setLayout(layoutName, keep) {
  stUseLayout(layoutName);
  Object.assign(TH, { ox: ST_OX, oy: ST_OY, stations: ST_STATIONS, home: ST_HOME, spawn: ST_SPAWN, slots: ST_SLOTS });
  OX = TH.ox; OY = TH.oy; SXX = TH.sx; SYY = TH.sy; buildGrid();
  if (keep) {
    world.parts = [];
    for (const a of world.agents.values()) { a.path = []; a.cur = null; a.phase = null; const h = world.home(a); a.x = h.x; a.y = h.y; a.osx = undefined; }
  }
  cv.width = 0;                     // fit() rebuilds the canvas with the new proportions
}
(function initTheme() {
  setLayout(stLayoutFor(window.innerWidth, window.innerHeight), false);
  document.body.classList.add('station');
  buildLegend();
})();
function buildLegend() {
  applyStrings();
  const box = $('legend'); box.replaceChildren();
  for (const [ic, label] of T().legend) {
    const c = document.createElement('canvas'); c.width = 7; c.height = 7; c.getContext('2d').drawImage(icon(ic), 0, 0);
    const li = document.createElement('div'); li.append(c, label); box.append(li);
  }
}

// ------------------------------------------------------------------ loop
let world = new World();
let mode = 'demo';
let last = performance.now(), lastDraw = 0, hudT = 1;
const SHOT = /(^|[#&])shot\b/.test(location.hash);   // headless capture: a timer instead of requestAnimationFrame
const next = SHOT ? () => setTimeout(() => frame(performance.now()), 16) : () => requestAnimationFrame(frame);
function frame(now) {
  next();                                              // requestAnimationFrame pauses by itself when the window is hidden
  const busy = world.busy() || player.running();
  if (now - lastDraw < (busy ? 66 : 160)) return;      // ~15 fps when something moves, ~6 fps at rest
  const dt = Math.min(0.25, (now - last) / 1000); last = now; lastDraw = now;
  source.tick(dt * 1000, now);
  world.step(dt);
  TH.render(now, dt, source.hour());
  hudT += dt;
  if (hudT > 0.3) { hudT = 0; source.hud(); renderHud(now); if (SHOT) document.title = 'state ' + JSON.stringify(window.__station()) + ' end=' + player.done; }
}

// ------------------------------------------------------------------ sources: demo, live, replay
const noSource = { tick() {}, hour: () => new Date().getHours(), hud() { hudClock = new Date().toTimeString().slice(0, 5); } };
let source = noSource;

function makeDemo() {
  let seed = 42; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = arr => arr[Math.floor(rnd() * arr.length)];
  const TYPES = ['Explore', 'builder', 'general-purpose', 'reviewer', 'writer'];
  const NAMES = { builder: 'Refactor parser', reviewer: 'Review the diff', writer: 'Write changelog', Explore: 'Map the codebase' };
  const EXT = ['.ts', '.tsx', '.py', '.md', '.json', '.css', '.html'];
  const MCP = ['GitHub', 'Linear', 'Notion', 'Slack', 'Figma'];
  let t = 0, nextAt = 600, n = 0, live = new Map(), script = [];
  world.project = 'Demo project'; world.skin = 'orb';
  const sp = type => [{ a: 'lead', k: 'spawn', s: type, n: NAMES[type] }];
  script.push({ a: 'lead', k: 'order' }, { a: 'lead', k: 'think' }, { a: 'lead', k: 'read', x: '.md' }, { a: 'lead', k: 'plan' },
    ...sp('Explore'), { a: 'd1', k: 'arrive', s: 'Explore', n: NAMES.Explore }, ...sp('builder'), { a: 'd2', k: 'arrive', s: 'builder', n: NAMES.builder });
  live.set('d1', 6); live.set('d2', 9); n = 2;
  script.push(...sp('reviewer'), { a: 'd3', k: 'arrive', s: 'reviewer', n: NAMES.reviewer }, ...sp('writer'), { a: 'd4', k: 'arrive', s: 'writer', n: NAMES.writer });
  live.set('d3', 8); live.set('d4', 7); n = 4;          // every skin of the station, to show or film
  const dp = params();
  world.addBricks(dp.bricks ? +dp.bricks : Math.round(ST_CAP * 0.7));   // the satellite is already being assembled
  function emit(e) { world.dispatch(Object.assign({ x: null, s: null }, e), true); }
  function plan() {
    const crew = [...live.keys()];
    if (crew.length < 3 && rnd() < 0.16) {
      const type = pick(TYPES), key = 'd' + (++n);
      live.set(key, 4 + Math.floor(rnd() * 7));
      return [{ a: 'lead', k: 'spawn', s: type }, { a: key, k: 'arrive', s: type }];
    }
    const who = rnd() < 0.35 || !crew.length ? 'lead' : pick(crew);
    if (who !== 'lead') { const left = live.get(who) - 1; live.set(who, left); if (left <= 0) { live.delete(who); return [{ a: who, k: 'talk' }, { a: who, k: 'leave' }]; } }
    const r = rnd();
    const k = r < 0.18 ? 'read' : r < 0.3 ? 'search' : r < 0.52 ? 'edit' : r < 0.6 ? 'write' : r < 0.74 ? 'bash' : r < 0.82 ? 'web' : r < 0.9 ? 'mcp' : r < 0.95 ? 'plan' : 'misc';
    const out = [{ a: who, k, x: ['read', 'edit', 'write'].includes(k) ? pick(EXT) : null, s: k === 'mcp' ? pick(MCP) : null }];
    if (k === 'bash' && rnd() < 0.22) out.push({ a: who, k: 'error' });
    if (rnd() < 0.05 && who === 'lead') out.unshift({ a: 'lead', k: 'order' });
    return out;
  }
  return {
    tick(dtMs) {
      t += dtMs;
      if (t < nextAt) return;
      t = 0; nextAt = 500 + rnd() * 1300;
      if (!script.length) script = plan();
      emit(script.shift());
    },
    hour: () => ('hour' in params() ? +params().hour : new Date().getHours()),   // #demo&hour=23 fixes the clock
    hud() { hudClock = 'hour' in params() ? String(params().hour).padStart(2, '0') + ':00' : new Date().toTimeString().slice(0, 5); },
  };
}

// Filming mode (#demo&film): a scripted loop of about 30 s, fake data only.
// A sub-agent arrives by shuttle, the four characters work, a satellite gets finished and leaves, the sub-agent leaves.
function makeFilm() {
  const LOOP = 30;
  const EV = [
    [0.3, 'lead', 'think'], [1.6, 'f2', 'read', '.md'], [2.4, 'lead', 'spawn', null, 'Explore'], [2.5, 'f5', 'arrive', null, 'Explore'],
    [3.6, 'f3', 'mcp', null, 'GitHub'], [4.2, 'f4', 'bash'], [6.0, 'f5', 'search'], [6.6, 'f2', 'web'], [7.6, 'lead', 'plan'],
    [9.0, 'f3', 'read', '.md'], [9.6, 'f4', 'search'], [10.2, 'f2', 'bash'], [10.5, 'f2', 'error'], [11.4, 'f5', 'read', '.py'],
    [13.0, 'f3', 'mcp', null, 'Linear'], [13.6, 'f4', 'bash'], [16.0, 'f2', 'read', '.json'], [18.6, 'lead', 'order'], [19.6, 'f5', 'talk'],
    [20.0, 'f5', 'leave'], [20.6, 'f3', 'web'], [21.5, 'f4', 'mcp', null, 'Notion'], [22.4, 'f1', 'edit', '.css'], [23.5, 'lead', 'plan'],
    [24.5, 'f2', 'search'], [26.0, 'f3', 'read', '.md'], [27.5, 'lead', 'talk'],
  ];
  for (let k = 0; k < 9; k++) EV.push([0.8 + k * 2.1, 'f1', 'write', ['.ts', '.tsx', '.py'][k % 3]]);   // the builder welds the satellite
  EV.sort((p, q) => p[0] - q[0]);
  let t = 0, i = 0;
  function setup() {
    world = new World(); world.project = 'Demo project'; world.skin = 'orb'; tempo = 1; tickBuf.length = 0; t = 0; i = 0;
    world.addBricks(70);                                    // one wing unfolded: the other, the dish, then the departure on camera
    for (const [k, type] of [['f1', 'builder'], ['f2', 'reviewer'], ['f3', 'writer'], ['f4', 'general-purpose']]) world.dispatch({ t: 0, a: k, k: 'arrive', x: null, s: type }, false);
  }
  setup();
  return {
    tick(dtMs) {
      t += dtMs / 1000;
      while (i < EV.length && EV[i][0] <= t) { const [, a, k, x, s2] = EV[i++]; world.dispatch({ t: 0, a, k, x: x || null, s: s2 || null }, true); }
      if (t >= LOOP) setup();
    },
    hour: () => 12,
    hud() { hudClock = '00:' + String(Math.floor(t)).padStart(2, '0'); },
  };
}

const player = {
  events: [], i: 0, clock: 0, speed: 10, paused: false, done: false,
  running() { return mode === 'replay' && !this.paused && !this.done; },
};
function fmtClock(ms) { const d = new Date(ms); return d.toLocaleDateString(LOCALE(), { day: '2-digit', month: '2-digit' }) + ' ' + d.toTimeString().slice(0, 5); }

function makeReplay(data, at) {
  world = new World(); world.project = sessionLabel(data) || T().session; world.skin = data.skin;
  player.events = data.events; player.i = 0; player.done = false; player.paused = false;
  tempo = player.speed / 5;
  const n = player.events.length;
  const startAt = Math.floor((at || 0) * n);
  while (player.i < startAt) world.dispatch(player.events[player.i++], false);
  player.clock = n ? player.events[Math.min(player.i, n - 1)].t - 400 : 0;
  $('banner').style.display = 'none';
  return {
    tick(dtMs) {
      if (player.paused || player.done) return;
      player.clock += dtMs * player.speed;
      const ev = player.events;
      if (player.i < ev.length && ev[player.i].t - player.clock > 15000) player.clock = ev[player.i].t - 300;   // skip idle gaps
      while (player.i < ev.length && ev[player.i].t <= player.clock) world.dispatch(ev[player.i++], true);
      if (player.i >= ev.length && !world.busy() && [...world.agents.values()].every(x => { const h = world.home(x); return Math.hypot(x.x - h.x, x.y - h.y) < 0.1; })) {
        player.done = true;
        showBanner(T().replayEnd, T().replayStats(world.stats.arrive, world.stats.leave, world.bricks));
      }
    },
    hour: () => new Date(player.clock || Date.now()).getHours(),
    hud() {
      $('progress').firstElementChild.style.width = (player.events.length ? 100 * player.i / player.events.length : 0) + '%';
      hudClock = player.clock ? fmtClock(player.clock) : '--:--';
      $('play').textContent = player.paused ? '▶' : '❚❚';
    },
  };
}

// Merged live (default): every active session in the same station. Each session has its main agent (its skin from
// the config, else the generic hologram robot) labelled with the session; its sub-agents arrive by shuttle; the feed
// says which session an action comes from. The server only reads the end of big files.
function makeLiveAll() {
  const subs = new Map();          // session id -> { cursor, first, slabel, skin }
  let pending = [], stopped = false, lastPoll = 0, lastList = 0, inflight = false, firstList = true;
  world = new World({ noLead: true }); world.multi = true;
  const keyOf = (sid, a) => a === 'lead' ? 'lead:' + sid : sid.slice(0, 8) + ':' + a;
  async function list() {
    let l;
    try { l = await (await fetch('/api/sessions?scope=live')).json(); } catch (e) { return; }
    if (stopped || !Array.isArray(l)) return;
    const pick = forStation(withLabels(l).sort((p, q) => q.last - p.last));
    world.skipped = pick.skipped;
    l = pick.kept;
    const ids = new Set(l.map(x => x.id));
    for (const [id] of subs) if (!ids.has(id)) {          // session over: its crew leaves through the airlock
      for (const k of world.agents.keys()) if (k === 'lead:' + id || k.startsWith(id.slice(0, 8) + ':')) pending.push({ e: { a: k, k: 'leave' }, due: performance.now() });
      subs.delete(id); world.waiting.delete(id);
    }
    for (const x of l) if (!subs.has(x.id)) {
      subs.set(x.id, { cursor: 0, first: true, slabel: x.label, skin: x.skin });
      const k = keyOf(x.id, 'lead');
      if (firstList) { const a = world.add(k, 'lead', x.id); a.slabel = x.label; a.skin = x.skin; face(a, 1, 0); }
      else world.dispatch({ a: k, k: 'arrive', s: 'lead', p: x.id, slabel: x.label, skin: x.skin, x: null }, true);   // new session: its main agent arrives by shuttle
    }
    firstList = false;
    world.project = [...subs.values()].map(v => clip(v.slabel, 24)).join(' + ') || '—';
    if (!subs.size) showBanner(T().noLive, T().noLiveSub); else $('banner').style.display = 'none';
  }
  async function poll() {
    inflight = true;
    if (performance.now() - lastList > 8000 || firstList) { lastList = performance.now(); await list(); }
    for (const [id, st] of [...subs]) {
      try {
        const r = await fetch('/api/events?mode=live&id=' + encodeURIComponent(id) + '&cursor=' + st.cursor);
        if (!r.ok) continue;
        const d = await r.json();
        if (stopped) break;
        st.cursor = d.cursor;
        if (d.waiting) world.waiting.set(id, Object.assign({ slabel: st.slabel }, d.waiting)); else world.waiting.delete(id);
        const evs = d.events.map(e => Object.assign({}, e, { a: keyOf(id, e.a), p: id, slabel: st.slabel, skin: st.skin }));
        if (st.first) { for (const e of evs) world.dispatch(e, false); st.first = false; }
        else if (evs.length) { const t0 = evs[0].t, base = performance.now(); for (const e of evs) pending.push({ e, due: base + Math.min(1400, Math.max(0, e.t - t0)) }); }
      } catch (err) { /* server down: try again next round */ }
    }
    pending.sort((p, q) => p.due - q.due);
    inflight = false;
  }
  poll();
  return {
    tick(dtMs, now) {
      if (!inflight && now - lastPoll > 1500) { lastPoll = now; poll(); }
      while (pending.length && pending[0].due <= now) world.dispatch(pending.shift().e, true);
    },
    hour: () => new Date().getHours(),
    hud() { hudClock = new Date().toTimeString().slice(0, 5); },
    stop() { stopped = true; },
  };
}

function makeLive(id) {
  let cursor = 0, first = true, pending = [], stopped = false, lastPoll = 0, inflight = false;
  world = new World();
  async function poll() {
    inflight = true;
    try {
      const r = await fetch('/api/events?mode=live&id=' + encodeURIComponent(id) + '&cursor=' + cursor);
      if (!r.ok) throw new Error(r.status);
      const d = await r.json();
      if (stopped) return;
      world.project = sessionLabel(d) || T().session; world.skin = d.skin;
      if (d.waiting) world.waiting.set(id, Object.assign({ slabel: world.project }, d.waiting)); else world.waiting.delete(id);
      cursor = d.cursor;
      if (first) { for (const e of d.events) world.dispatch(e, false); first = false; if (d.events.length) world.lastEvent = performance.now() - Math.max(0, d.now - d.events[d.events.length - 1].t); }
      else if (d.events.length) {
        const t0 = d.events[0].t, base = performance.now();
        for (const e of d.events) pending.push({ e, due: base + Math.min(1400, Math.max(0, e.t - t0)) });
      }
    } catch (err) { /* server down: try again next round */ }
    inflight = false;
  }
  poll();
  return {
    tick(dtMs, now) {
      if (!inflight && now - lastPoll > 1500) { lastPoll = now; poll(); }
      while (pending.length && pending[0].due <= now) world.dispatch(pending.shift().e, true);
      const lead = world.agents.get('lead');
      if (lead && !lead.bubble && performance.now() - world.lastEvent > 90000) lead.bubble = { icon: 'think', t: 2 };
    },
    hour: () => new Date().getHours(),
    hud() { hudClock = new Date().toTimeString().slice(0, 5); },
    stop() { stopped = true; },
  };
}

function showBanner(title, sub) {
  if (document.body.classList.contains('film')) return;     // nothing technical on camera in filming mode
  const b = $('banner'); b.replaceChildren(title); if (sub) { const s = document.createElement('small'); s.textContent = sub; b.append(s); } b.style.display = 'block'; }

// ------------------------------------------------------------------ interface
// Session entry: last activity (the start date stays in the tooltip), sub-agents, and "headless" for sessions
// started without an interface (claude -p, SDK), flagged by the server.
const hhmm = d => d.toLocaleTimeString(LOCALE(), { hour: '2-digit', minute: '2-digit' });
function when(ms) {
  const d = new Date(ms), min = Math.round((Date.now() - ms) / 60000);
  if (min < 1) return T().justNow;
  if (min < 60) return T().minAgo(min);
  if (d.toDateString() === new Date().toDateString()) return T().at(hhmm(d));
  return T().onDay(d.toLocaleDateString(LOCALE(), { weekday: 'short', day: '2-digit', month: '2-digit' }), hhmm(d));
}
function fmtSession(s) {
  return s.label + (s.auto ? ' · ' + T().headless : '') + ' · ' + when(s.last) + (s.subagents ? ' · ' + T().subagents(s.subagents) : '');
}
// Label of each session: "hidden" if the config masks it; else its project label from the config and/or its title;
// else a distinct anonymous name ("Session A", "B"..., in start order)
function withLabels(list) {
  const anon = list.filter(s => !s.hidden && !s.title_hidden && !s.project && !s.title).sort((p, q) => p.start - q.start);
  const letter = i => (i >= 26 ? letter(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + i % 26);   // A..Z, AA..
  return list.map(s => Object.assign({}, s, { label: sessionLabel(s) || T().session + ' ' + letter(anon.indexOf(s)) }));
}
function sessionLabel(s) {
  if (s.hidden) return T().hidden;
  const title = s.title_hidden ? T().hidden : s.title;
  return s.project && title ? s.project + ' · ' + title : s.project || title || null;
}
// Merged live: sessions with an interface, most recently active first, 5 at most (headless sessions stay in the
// selector but do not enter the station)
const LIVE_MAX = 5;
function forStation(list) {
  const real = list.filter(s => !s.auto);
  return { kept: real.slice(0, LIVE_MAX), skipped: Math.max(0, real.length - LIVE_MAX) };
}
function params() { const h = location.hash.slice(1); const o = {}; for (const kv of h.split('&')) { if (!kv) continue; const [k, v] = kv.split('='); o[decodeURIComponent(k)] = v === undefined ? '' : decodeURIComponent(v); } return o; }

async function setMode(m, opts) {
  opts = opts || {};
  if (CFG.demo_only) m = 'demo';
  if (source.stop) source.stop();
  mode = m; source = noSource; tickBuf.length = 0;
  $('banner').style.display = 'none';
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.mode === m));
  $('ctl-replay').classList.toggle('show', m === 'replay');
  const sel = $('sessions');
  const film = 'film' in params();
  document.body.classList.toggle('film', m === 'demo' && film);
  fit();
  if (m === 'demo') { sel.style.display = 'none'; world = new World(); tempo = 1; source = film ? makeFilm() : makeDemo(); fit(); return; }
  sel.style.display = '';
  let list = [];
  try { list = await (await fetch('/api/sessions?scope=' + m)).json(); } catch (e) { list = []; }
  if (mode !== m) return;
  if (!Array.isArray(list)) list = [];
  list = withLabels(list).sort((p, q) => q.last - p.last);       // most recently active on top
  sel.replaceChildren(...list.map(s => {
    const o = document.createElement('option'); o.value = s.id; o.textContent = fmtSession(s);
    o.title = T().started(new Date(s.start).toLocaleDateString(LOCALE()), hhmm(new Date(s.start)));
    return o;
  }));
  if (m === 'live' && list.length) {
    const { kept, skipped } = forStation(list);
    const o = document.createElement('option'); o.value = '*';
    o.textContent = T().all(kept.length, skipped);
    sel.prepend(o);
  }
  if (!list.length) {
    world = new World(); world.project = '—';
    showBanner(m === 'live' ? T().noLive : T().noSession, m === 'live' ? T().noLiveSub : '');
    // opened before any activity: ask for the list again every 8 s while it is empty
    if (m === 'live') setTimeout(() => { if (mode === 'live' && source === noSource) setMode('live'); }, 8000);
    return;
  }
  let id = opts.id && list.some(s => s.id === opts.id) ? opts.id : null;
  if (!id) id = m === 'replay' ? (list.find(s => s.subagents > 0) || list[0]).id : '*';
  sel.value = id;
  await load(id, opts);
}
async function load(id, opts) {
  opts = opts || {};
  if (source.stop) source.stop();
  tickBuf.length = 0;
  if (mode === 'live') { tempo = 1; source = id === '*' ? makeLiveAll() : makeLive(id); return; }
  if (mode === 'replay') {
    source = noSource; world = new World(); showBanner(T().loading);
    let d = null;
    try { const r = await fetch('/api/events?mode=replay&id=' + encodeURIComponent(id)); if (r.ok) d = await r.json(); } catch (e) { d = null; }
    if (mode !== 'replay') return;
    if (!d || !Array.isArray(d.events)) { showBanner(T().noSession); return; }
    source = makeReplay(d, opts.at);
  }
}

document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => setMode(b.dataset.mode));
$('sessions').onchange = e => load(e.target.value);
document.querySelectorAll('[data-speed]').forEach(b => b.onclick = () => { player.speed = +b.dataset.speed; tempo = player.speed / 5; markSpeed(); });
function markSpeed() { document.querySelectorAll('[data-speed]').forEach(b => b.classList.toggle('on', +b.dataset.speed === player.speed)); $('speed').textContent = 'x' + player.speed; }
$('play').onclick = () => { if (player.done) { load($('sessions').value); return; } player.paused = !player.paused; };
$('restart').onclick = () => load($('sessions').value);
$('progress').onclick = e => { const r = e.currentTarget.getBoundingClientRect(); load($('sessions').value, { at: (e.clientX - r.left) / r.width }); };
$('help').onclick = () => $('legend').classList.toggle('show');
document.addEventListener('keydown', e => {
  if (e.key === ' ' && mode === 'replay') { e.preventDefault(); $('play').click(); }
  if ((e.key === 'f' || e.key === 'F') && !e.metaKey && !e.ctrlKey && !e.altKey && e.target.tagName !== 'SELECT') { e.preventDefault(); fullScreen(); }
});
$('full').onclick = fullScreen;
$('speed').onclick = () => { player.speed = player.speed === 5 ? 10 : player.speed === 10 ? 20 : 5; tempo = player.speed / 5; markSpeed(); };

// The scene follows the window size, from a small window to full screen: proportions kept, continuous scale;
// the canvas follows the displayed size and the screen density (capped to stay light).
function fit() {
  const main = document.querySelector('main');
  const want = stLayoutFor(main.clientWidth, main.clientHeight);
  if (want !== ST_LAYOUT) setLayout(want, true);      // window taller than wide: the portrait plate
  const film = document.body.classList.contains('film');
  const hudH = film ? 0 : HUD_H + 4, pad = film ? 0 : 10;
  const r = Math.min((main.clientWidth - pad) / W, (main.clientHeight - pad) / (H + hudH));
  const s = Math.max(0.5, r);
  cv.style.width = Math.round(W * s) + 'px'; cv.style.height = Math.round(H * s) + 'px';
  hudCv.style.width = Math.round(W * s) + 'px'; hudCv.style.height = Math.round(HUD_H * s) + 'px';
  const k = Math.max(2, Math.min(Math.ceil(s * (window.devicePixelRatio || 1)), Math.floor(2900 / Math.max(W, H))));
  if (cv.width !== W * k || cv.height !== H * k) {
    for (const [c, h] of [[cv, H], [hudCv, HUD_H]]) {
      c.width = W * k; c.height = h * k;
      const g = c.getContext('2d'); g.setTransform(k, 0, 0, k, 0, 0); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    }
    // a resized canvas is blank: redraw it at once (otherwise a black frame flashes)
    try { hudT = 1; TH.render(performance.now(), 0, source.hour()); renderHud(performance.now()); } catch (e) { /* on the very first call the world does not exist yet */ }
  }
}
// Full screen: in the macOS app the window goes full screen; in a browser, the page.
function fullScreen() {
  const h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.station;
  if (h) h.postMessage('full-screen');
  else if (document.fullscreenElement) document.exitFullscreen();
  else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();
}
window.addEventListener('resize', fit);
fit();

function route() {
  const p0 = params();
  if (CFG.demo_only) {                                   // demo-only server: no live, no replay, nothing to read
    document.querySelectorAll('[data-mode="live"], [data-mode="replay"]').forEach(b => { b.style.display = 'none'; });
    setMode('demo');
    return;
  }
  if (p0.speed && [5, 10, 20].includes(+p0.speed)) player.speed = +p0.speed;
  markSpeed();
  if ('replay' in p0) setMode('replay', { id: p0.replay, at: p0.at ? +p0.at : 0 });
  else if ('live' in p0) setMode('live', { id: p0.live });
  else if ('demo' in p0) setMode('demo');
  else setMode('live');                                  // bare address: live
}
window.addEventListener('hashchange', route);
// the page starts at once in English (or #lang=fr), then follows the user's config when the server answers
fetch('/api/config').then(r => r.json()).then(c => {
  CFG = c || CFG;
  if (!/(^|[#&])lang=/.test(location.hash) && c && c.lang && STRINGS[c.lang] && c.lang !== LANG) { LANG = c.lang; buildLegend(); }
}).catch(() => {}).finally(route);
// keep-alive: a background server stops itself 10 min after the last page is closed
setInterval(() => fetch('/api/ping').catch(() => {}), 20000);
next();

// for checks: counters, never content
window.__station = () => ({ layout: ST_LAYOUT, nav: window.__nav || undefined, world: window.__navWorld || undefined, mode, project: world.project,
  leads: [...world.agents.values()].filter(a => a.lead).map(a => a.label || a.proj || '?'), onSite: [...world.agents.values()].filter(a => !a.lead).length, bricks: world.bricks, buildings: world.done(), stats: world.stats, replayIndex: player.i, replayTotal: player.events.length });
