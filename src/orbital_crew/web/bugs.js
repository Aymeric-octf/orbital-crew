// The camera lens: bugs (an agent stuck on real tool errors) crawl on it like critters on the glass, above the whole
// station. One critter = one bug: it carries the tool at fault, the agent and the session.
// Hover: the bug card; click: squash it. Nothing is simulated: no critter in demo mode.
// Images: web/assets/station/bug-<1..4>-<a|b>.webp.
'use strict';

const OBJ_MAX = 24, OBJ_LIFE = 150;         // at most 24 on screen; each stays 2 min 30 then leaves by an edge
const OBJ_IMG = {};
for (let n = 1; n <= 4; n++) for (const f of ['a', 'b']) { const im = new Image(); im.src = 'assets/station/bug-' + n + '-' + f + '.webp'; OBJ_IMG[n + f] = im; }
// one critter family per kind of tool: at a glance you know where the failure comes from
function objKind(tool) {
  const o = String(tool || '');
  if (o === 'Bash' || o === 'Monitor') return 1;                         // green: command
  if (/^(Edit|Write|Read|MultiEdit|NotebookEdit|Grep|Glob)$/.test(o)) return 2;   // red: files
  if (/^(Agent|Task|Skill|Workflow)$/.test(o)) return 3;                  // purple: agents
  return 4;                                                               // robot: web, browser, connectors
}

const objCv = document.createElement('canvas');
objCv.id = 'lens';
objCv.style.cssText = 'position:fixed;left:0;top:0;pointer-events:none;z-index:40;';
document.body.appendChild(objCv);
const objG = objCv.getContext('2d');
let objBox = { x: 0, y: 0, w: 1, h: 1 }, objHover = null, objSplats = [], objLast = performance.now(), objRunning = false;

function objFit() {
  const a = document.getElementById('scene').getBoundingClientRect(), b = document.getElementById('hud').getBoundingClientRect();
  const hudOn = b.height > 0 && getComputedStyle(document.getElementById('hud')).display !== 'none';
  const box = { x: a.left, y: a.top, w: a.width, h: (hudOn ? b.bottom : a.bottom) - a.top };
  const dpr = window.devicePixelRatio || 1;
  if (box.x !== objBox.x || box.y !== objBox.y || box.w !== objBox.w || box.h !== objBox.h || objCv.width !== Math.round(box.w * dpr)) {
    objBox = box;
    objCv.style.left = box.x + 'px'; objCv.style.top = box.y + 'px'; objCv.style.width = box.w + 'px'; objCv.style.height = box.h + 'px';
    objCv.width = Math.round(box.w * dpr); objCv.height = Math.round(box.h * dpr);
    objG.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
}

// A real bug just happened: a critter comes in from an edge of the screen, on the side of the agent at fault.
// src: { who, slabel, tool, t, fx } (fx: position of the agent, 0 to 1 from left to right)
function lensBug(w, src) {
  if (mode === 'demo') return;
  objFit();
  const { w: W0, h: H0 } = objBox, size = Math.max(44, H0 * 0.12) * (0.85 + Math.random() * 0.3);
  const side = Math.random() < 0.6 ? (src.fx < 0.5 ? 0 : 1) : 2 + Math.floor(Math.random() * 2);   // left, right, top, bottom
  const along = Math.random();
  const x = side === 0 ? -size : side === 1 ? W0 + size : along * W0, y = side === 2 ? -size : side === 3 ? H0 + size : along * H0;
  const ang = Math.atan2(H0 / 2 - y, W0 / 2 - x) + (Math.random() - 0.5) * 0.8;
  const live = w.bugs.filter(b => !b.part);
  if (live.length >= OBJ_MAX) live[0].part = true;                                  // the oldest one makes room
  w.bugs.push({ x, y, ang, size, v: 38 + Math.random() * 34, kind: objKind(src.tool), ph: Math.random() * 10, pause: 0, life: OBJ_LIFE,
    src: Object.assign({ t: Date.now() }, src) });
  objStart();
}

function objStep(dt, now) {
  const { w: W0, h: H0 } = objBox, t = now / 1000;
  world.bugs = world.bugs.filter(b => {
    b.life -= dt;
    if (b.life <= 0) b.part = true;
    if (b === objHover) return true;                                                 // hovered: it stays still to be read
    if (b.pause > 0) { b.pause -= dt; b.ang += Math.sin(t * 30 + b.ph) * 0.02; return true; }
    if (!b.part && Math.random() < dt * 0.25) { b.pause = 0.4 + Math.random() * 1.6; return true; }   // stops, wriggles
    const m = b.size;
    if (b.part) {                                                                    // leaves by the nearest edge
      const exits = [[-m * 2, b.y], [W0 + m * 2, b.y], [b.x, -m * 2], [b.x, H0 + m * 2]];
      const [ex, ey] = exits.sort((p, q) => Math.hypot(p[0] - b.x, p[1] - b.y) - Math.hypot(q[0] - b.x, q[1] - b.y))[0];
      b.ang += Math.atan2(Math.sin(Math.atan2(ey - b.y, ex - b.x) - b.ang), Math.cos(Math.atan2(ey - b.y, ex - b.x) - b.ang)) * Math.min(1, dt * 3);
      if (b.x < -m * 1.5 || b.x > W0 + m * 1.5 || b.y < -m * 1.5 || b.y > H0 + m * 1.5) return false;
    } else {
      b.ang += (Math.sin(t * 0.9 + b.ph) * 0.9 + (Math.random() - 0.5) * 2) * dt;    // hesitant path, like an insect
      const pad = m * 0.8;                                                           // stays on the glass
      if (b.x < pad || b.x > W0 - pad || b.y < pad || b.y > H0 - pad) {
        const to = Math.atan2(H0 / 2 - b.y, W0 / 2 - b.x);
        b.ang += Math.atan2(Math.sin(to - b.ang), Math.cos(to - b.ang)) * Math.min(1, dt * 2.5);
      }
    }
    b.x += Math.cos(b.ang) * b.v * dt; b.y += Math.sin(b.ang) * b.v * dt;
    return true;
  });
  objSplats = objSplats.filter(s => (s.life -= dt) > 0);
}

const OBJ_GOO = { 1: '125,255,90', 2: '255,120,70', 3: '200,120,255', 4: '255,80,220' };
function objDraw(now) {
  const g = objG, { w: W0, h: H0 } = objBox;
  g.clearRect(0, 0, W0, H0);
  for (const s of objSplats) {                                                       // a squashed critter leaves a stain
    const a = Math.min(1, s.life / 1.2);
    g.fillStyle = 'rgba(' + OBJ_GOO[s.kind] + ',' + (0.55 * a).toFixed(2) + ')';
    for (const d of s.drops) { g.beginPath(); g.arc(s.x + d[0], s.y + d[1], d[2], 0, Math.PI * 2); g.fill(); }
  }
  for (const b of world.bugs) {
    const moving = b.pause <= 0 && b !== objHover, f = moving ? (Math.floor(now / 110 + b.ph) % 2 ? 'b' : 'a') : 'a';
    const im = OBJ_IMG[b.kind + f];
    if (!im || !im.complete || !im.naturalWidth) continue;
    const h = b.size, w = h * im.naturalWidth / im.naturalHeight;
    // shadow on the glass (light comes from the top of the station)
    const sh = g.createRadialGradient(b.x + h * 0.12, b.y + h * 0.18, 0, b.x + h * 0.12, b.y + h * 0.18, h * 0.6);
    sh.addColorStop(0, 'rgba(0,0,0,0.45)'); sh.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = sh; g.fillRect(b.x - h, b.y - h, h * 2.2, h * 2.2);
    g.save(); g.translate(b.x, b.y); g.rotate(b.ang - Math.PI / 2);                  // head (bottom of the image) towards the direction of travel
    g.drawImage(im, -w / 2, -h / 2, w, h);
    g.restore();
    // the tag: where this bug comes from
    const tag = (b.src.tool || T().tool) + ' · ' + (b.src.who || '?');
    g.font = '600 ' + Math.max(10, Math.round(H0 * 0.016)) + 'px -apple-system, "SF Pro Text", "Helvetica Neue", sans-serif';
    const tw = g.measureText(tag).width + 10, tx = b.x - tw / 2, ty = b.y + h * 0.62;
    g.fillStyle = b === objHover ? 'rgba(255,77,94,0.95)' : 'rgba(8,10,20,0.72)';
    objRound(g, tx, ty, tw, Math.max(15, H0 * 0.024), 4); g.fill();
    g.fillStyle = b === objHover ? '#fff' : '#ff9aa5'; g.textBaseline = 'middle';
    g.fillText(tag, tx + 5, ty + Math.max(15, H0 * 0.024) / 2 + 0.5);
  }
  if (objHover) objCard(g, objHover, W0, H0);
}
function objRound(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
function objCard(g, b, W0, H0) {
  const s = b.src, d = new Date(s.t);
  const lines = [T().bug + (s.tool || T().unknownTool), T().agent + (s.who || '?'), T().sessionL + (s.slabel || '?'),
    T().time + d.toTimeString().slice(0, 8), T().squash];
  const fs = Math.max(11, Math.round(H0 * 0.018));
  g.font = '600 ' + fs + 'px -apple-system, "SF Pro Text", "Helvetica Neue", sans-serif';
  const w = Math.max(...lines.map(l => g.measureText(l).width)) + 20, h = lines.length * (fs + 5) + 14;
  let x = b.x + b.size * 0.7, y = b.y - h - b.size * 0.3;
  if (x + w > W0 - 6) x = b.x - b.size * 0.7 - w;
  if (y < 6) y = b.y + b.size * 0.8;
  g.fillStyle = 'rgba(14,6,10,0.92)'; objRound(g, x, y, w, h, 6); g.fill();
  g.strokeStyle = 'rgba(255,77,94,0.9)'; g.lineWidth = 1.2; objRound(g, x, y, w, h, 6); g.stroke();
  g.textBaseline = 'top';
  lines.forEach((l, i) => { g.fillStyle = i === 0 ? '#ff6b7a' : i === lines.length - 1 ? '#9aa4b8' : '#f2f4ff'; g.fillText(l, x + 10, y + 8 + i * (fs + 5)); });
}

// the lens has its own loop (30 fps), only while there are critters or stains
function objStart() { if (!objRunning) { objRunning = true; objLast = performance.now(); requestAnimationFrame(objTick); } }
function objTick(now) {
  const dt = Math.min(0.1, (now - objLast) / 1000);
  if (dt >= 1 / 32 || !world.bugs.length) {
    objLast = now; objFit(); objStep(dt, now); objDraw(now);
  }
  if (world.bugs.length || objSplats.length) requestAnimationFrame(objTick);
  else { objRunning = false; objG.clearRect(0, 0, objBox.w, objBox.h); }
}

// mouse: hover to read, click to squash (without getting in the way of the rest of the page)
function objAt(e) {
  const x = e.clientX - objBox.x, y = e.clientY - objBox.y;
  let best = null, bd = Infinity;
  for (const b of world.bugs) { const d = Math.hypot(b.x - x, b.y - y); if (d < b.size * 0.55 && d < bd) { best = b; bd = d; } }
  return best;
}
addEventListener('pointermove', e => {
  if (!world.bugs.length) { if (objHover) objHover = null; return; }
  const b = objAt(e);
  if (b !== objHover) { objHover = b; document.body.style.cursor = b ? 'crosshair' : ''; objStart(); }
}, true);
addEventListener('pointerdown', e => {
  const b = world.bugs.length && objAt(e);
  if (!b) return;
  e.preventDefault(); e.stopPropagation();
  world.bugs = world.bugs.filter(x => x !== b);
  if (objHover === b) { objHover = null; document.body.style.cursor = ''; }
  const drops = Array.from({ length: 9 }, () => [(Math.random() - 0.5) * b.size, (Math.random() - 0.5) * b.size, 2 + Math.random() * b.size * 0.12]);
  objSplats.push({ x: b.x, y: b.y, kind: b.kind, life: 2.4, drops });
  objStart();
}, true);
