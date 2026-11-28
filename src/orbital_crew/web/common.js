// Orbital Crew, shared pieces: scene frame, canvases, iso projection, 7 x 7 icons of the bubbles and of the feed,
// colors and signs of agent types. The station drawing is in station.js, the engine in engine.js.
'use strict';

let W = 416, H = 240, HUD_H = 24;      // logical frame of the scene and of the bar; the portrait layout changes it
let OX = 192, OY = 40;              // top of tile (0, 0)
const cv = document.getElementById('scene');
const ctx = cv.getContext('2d');
const hudCv = document.getElementById('hud');
const hudCtx = hudCv.getContext('2d');

// ------------------------------------------------------------------ primitives
let SXX = 16, SYY = 8;                  // half width and half height of a tile (set by the layout)
function S(x, y, z) { return [OX + (x - y) * SXX, OY + (x + y) * SYY - (z || 0)]; }
function mk(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').imageSmoothingEnabled = false; return c; }

function norm(s) { return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase(); }

// ------------------------------------------------------------------ 7 x 7 icons (bubbles and feed)
const ICO_COL = { b: '#3d7fc1', w: '#f6f4ee', k: '#1b1626', r: '#b9563e', m: '#7c3c2c', g: '#6b7487', G: '#c2cad6', t: '#d9a96a', o: '#7d5230', e: '#4f8a5b', y: '#f2c230', R: '#e0463a', s: '#9a9aa6', h: '#ffd23f' };
const ICONS = {
  read: ['.......', 'bbbbbbb', 'bwwbwwb', 'bbbbbbb', 'bwbbbwb', 'bbbbbbb', '.......'],
  search: ['.kkk...', 'kGGGk..', 'kGGGk..', 'kGGGk..', '.kkkk..', '....kk.', '.....kk'],
  edit: ['.......', 'rrrmrrr', 'rrrmrrr', 'mmmmmmm', 'rmrrrmr', 'rmrrrmr', '.......'],
  write: ['rrmrrmr', 'mmmmmmm', 'rmrrmrr', 'mmmmmmm', 'rrmrrmr', 'mmmmmmm', 'rmrrmrr'],
  bash: ['..g.g..', '.ggggg.', 'gg...gg', '.g.y.g.', 'gg...gg', '.ggggg.', '..g.g..'],
  web: ['.......', '..kkk..', '.kwbwk.', 'kwbkbwk', '.kwbwk.', '..kkk..', '.......'],
  mcp: ['.ttttt.', 'tttottt', 'tttottt', 'ooooooo', 'tttottt', 'tttottt', '.ttttt.'],
  plan: ['kkkkkk.', 'kewwwk.', 'kwwwwk.', 'kewwwk.', 'kwwwwk.', 'kewwwk.', 'kkkkkk.'],
  misc: ['.....gg', '....g.g', '...ggg.', '..ggg..', '.ggg...', 'ggg....', 'gg.....'],
  spawn: ['..hhh..', '.hkkkh.', '.h.k.h.', '.h.k.h.', '.h...h.', '.h.k.h.', '..hhh..'],
  order: ['.......', 'wwwwwww', 'wRwwwRw', 'wwRwRww', 'wwwRwww', 'wwwwwww', '.......'],
  error: ['...R...', '..RRR..', '..RRR..', '..RRR..', '...R...', '.......', '...R...'],
  talk: ['.......', '.......', '.......', 'k.k.k..', '.......', '.......', '.......'],
  think: ['.kkk...', 'k...k..', '...k...', '..k....', '..k....', '.......', '..k....'],
  arrive: ['...k...', '..kk...', '.kkkkkk', 'kkkkkkk', '.kkkkkk', '..kk...', '...k...'],
  leave: ['...k...', '...kk..', 'kkkkkk.', 'kkkkkkk', 'kkkkkk.', '...kk..', '...k...'],
};
const iconCache = {};
function icon(name) {
  if (iconCache[name]) return iconCache[name];
  const c = mk(7, 7), g = c.getContext('2d');
  (ICONS[name] || ICONS.misc).forEach((row, y) => [...row].forEach((ch, x) => { if (ch !== '.') { g.fillStyle = ICO_COL[ch]; g.fillRect(x, y, 1, 1); } }));
  return (iconCache[name] = c);
}

// ------------------------------------------------------------------ agents: colors and signs
const TYPE_COL = { Explore: '#4fb3ff', 'general-purpose': '#ffd23f', Plan: '#ff8fab', 'web-fetch': '#c49bff', fork: '#ff9f43' };
const PALETTE = ['#4fb3ff', '#ffd23f', '#7ed957', '#ff8fab', '#c49bff', '#ff9f43', '#5ee0c8'];
function hashStr(s) { let h = 7; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; }
// work label (session title, agent description) cut for the sign
function clip(s, n) { s = String(s || ''); return s.length <= n ? s : s.slice(0, n - 1).trimEnd() + '…'; }
function signLabel(type) { const t = norm(type).replace(/[^A-Z0-9-]/g, ''); return (t.startsWith('GENERAL') ? 'GENERAL' : t).slice(0, 10) || 'AGENT'; }
function bubbleFor(a) {
  if (a.bubble) return a.bubble.icon;
  if (a.phase === 'work' && a.cur) return a.cur.k;
  return null;
}
function project(a) { const [x, y] = S(a.x, a.y, a.z || 0); return [Math.round(x), Math.round(y)]; }
