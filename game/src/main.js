// Wowotou's Fish-Delivery Grand Prix — a four-cat kart racer in one apartment.
//
// Wowotou, the orange-and-white working cat in a black tie, has promised to
// deliver a dried fish before breakfast. The delivery route is the kitchen–
// living-room loop, and Pudding (self-appointed captain), Wusi (ledger
// detective) and Kele (head of the household) all want the fish first.
// Three laps, item boxes with dried-fish boosts, yarn-ball traps and milk
// shields, a starting grid, a lap counter and a finish line to cross first.
//
// Everything is drawn with Canvas 2D vector shapes plus one character sprite
// (assets/wowotou.png, rendered for this cat family and cut out to a
// transparent PNG). Sounds are synthesized with WebAudio. No libraries, no
// network requests: the game plays fully offline from static files.
//
// Controls: W/↑ accelerate, S/↓ brake and reverse, A D / ← → steer,
// Space or click the item slot to use an item, hold the mouse on the track
// to steer toward the pointer, P pause, M mute, R restart, Enter start.

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot'); // grid | race | item | finish (screenshot staging)

let W = 1280, H = 800, DPR = 1;
function resize() {
  DPR = Math.min(2, window.devicePixelRatio || 1);
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
}
window.addEventListener('resize', resize); resize();

// ---------------------------------------------------------------- track ---
// The apartment loop: kitchen straight, rug hairpin, sofa tunnel bend,
// cat-tree climb and the hallway dash back to the start/finish line.
const CONTROL = [
  [0, -620], [520, -640], [900, -470], [980, -120], [760, 120],
  [880, 430], [560, 640], [120, 560], [-160, 700], [-620, 620],
  [-900, 360], [-760, 40], [-960, -300], [-640, -560], [-300, -430],
];
const SAMPLES = 720;
const ROAD_HALF = 96;

function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return [
    0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
    0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
  ];
}
const center = [];
for (let i = 0; i < SAMPLES; i++) {
  const u = (i / SAMPLES) * CONTROL.length;
  const seg = Math.floor(u) % CONTROL.length, t = u - Math.floor(u);
  const p = (k) => CONTROL[(seg + k + CONTROL.length) % CONTROL.length];
  center.push(catmull(p(-1), p(0), p(1), p(2), t));
}
const tangent = center.map((c, i) => {
  const a = center[(i + 2) % SAMPLES], b = center[(i - 2 + SAMPLES) % SAMPLES];
  const dx = a[0] - b[0], dy = a[1] - b[1], len = Math.hypot(dx, dy) || 1;
  return [dx / len, dy / len];
});
const normal = tangent.map(([x, y]) => [-y, x]);
let trackLength = 0;
for (let i = 0; i < SAMPLES; i++) {
  const a = center[i], b = center[(i + 1) % SAMPLES];
  trackLength += Math.hypot(b[0] - a[0], b[1] - a[1]);
}
function pointAt(idx, lateral = 0) {
  const i = ((Math.round(idx) % SAMPLES) + SAMPLES) % SAMPLES;
  return [center[i][0] + normal[i][0] * lateral, center[i][1] + normal[i][1] * lateral];
}
function nearestIndex(x, y, hint) {
  // Search a window around the hint so progress unwraps cleanly lap to lap.
  let best = hint, bestD = Infinity;
  for (let k = -70; k <= 90; k++) {
    const i = (((hint + k) % SAMPLES) + SAMPLES) % SAMPLES;
    const dx = center[i][0] - x, dy = center[i][1] - y, d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = hint + k; }
  }
  return { index: best, dist: Math.sqrt(bestD) };
}

// ----------------------------------------------------------------- cats ---
const CATS = [
  { name: 'Wowotou', role: 'the working cat', fur: '#f39c3c', patch: '#fff6ea', kart: '#e4572e', trim: '#2b2b2b', eye: '#3f7d3a', player: true },
  { name: 'Pudding', role: 'the pretend captain', fur: '#b9c2cc', patch: '#ffffff', kart: '#3a86ff', trim: '#8a5a2b', eye: '#c98a1b', skill: 0.965 },
  { name: 'Wusi', role: 'the ledger detective', fur: '#9aa5b1', patch: '#f4f6f8', kart: '#8338ec', trim: '#5b4a68', eye: '#3f7d3a', skill: 0.945 },
  { name: 'Kele', role: 'head of household', fur: '#7d8590', patch: '#aeb6bf', kart: '#2a9d8f', trim: '#1d3557', eye: '#e07b24', skill: 0.985 },
];
const TOTAL_LAPS = 3;
const ITEM_KINDS = ['fish', 'yarn', 'milk', 'bell'];
const ITEM_LABEL = { fish: 'Dried-fish boost', yarn: 'Yarn-ball trap', milk: 'Milk shield', bell: 'Golden bell rush' };

const wowotouImg = new Image();
wowotouImg.src = './assets/wowotou.png';

// ---------------------------------------------------------------- audio ---
let audio = null, muted = false;
function ensureAudio() {
  if (!audio) { try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch { audio = null; } }
  if (audio && audio.state === 'suspended') audio.resume();
}
function beep(freq, dur = 0.12, type = 'sine', gain = 0.08, slide = 0) {
  if (!audio || muted) return;
  const t = audio.currentTime, osc = audio.createOscillator(), g = audio.createGain();
  osc.type = type; osc.frequency.setValueAtTime(freq, t);
  if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t + dur);
  g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(audio.destination); osc.start(t); osc.stop(t + dur + 0.02);
}
const sfx = {
  count: (go) => beep(go ? 880 : 440, go ? 0.35 : 0.15, 'square', 0.05),
  pickup: () => { beep(990, 0.09, 'sine', 0.07); setTimeout(() => beep(1320, 0.12, 'sine', 0.07), 70); },
  boost: () => beep(320, 0.4, 'sawtooth', 0.045, 720),
  spin: () => beep(700, 0.45, 'triangle', 0.07, -520),
  lap: () => { beep(660, 0.1, 'square', 0.05); setTimeout(() => beep(990, 0.16, 'square', 0.05), 110); },
  win: () => [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => beep(f, 0.28, 'triangle', 0.08), i * 150)),
  bump: () => beep(140, 0.08, 'square', 0.05),
};

// ----------------------------------------------------------------- race ---
let state = 'title'; // title | countdown | racing | paused | finished
let karts = [], boxes = [], traps = [], particles = [], banners = [];
let raceTime = 0, countdownT = 0, lastCount = 4, message = '', messageT = 0;
let camX = 0, camY = 0, shake = 0, finishOrder = [];
const keys = new Set();
let pointer = null; // {x,y,down} in screen space, for mouse steering

function makeKart(cat, gridSlot) {
  // Grid: two columns behind the start line (sample 0), pole on the inside.
  const row = Math.floor(gridSlot / 2), col = gridSlot % 2;
  const idx = -26 - row * 30, lateral = col === 0 ? -42 : 42;
  const [x, y] = pointAt(idx, lateral);
  const i = ((idx % SAMPLES) + SAMPLES) % SAMPLES;
  return {
    cat, x, y, angle: Math.atan2(tangent[i][1], tangent[i][0]), speed: 0,
    hint: idx, progress: idx, lap: 1, lapStart: 0, bestLap: null, lastLap: null,
    item: null, boostT: 0, shieldT: 0, spinT: 0, finished: false, finishTime: null,
    aiOffset: (gridSlot - 1.5) * 26, aiWobble: Math.random() * Math.PI * 2,
    drift: 0, wheel: 0,
  };
}
function resetRace() {
  karts = CATS.map((cat, i) => makeKart(cat, i));
  boxes = [];
  for (let s = 60; s < SAMPLES; s += 72) {
    for (const lateral of [-44, 44]) {
      const [x, y] = pointAt(s, lateral);
      boxes.push({ x, y, active: true, respawn: 0, bob: Math.random() * Math.PI * 2 });
    }
  }
  traps = []; particles = []; banners = []; finishOrder = [];
  raceTime = 0; message = ''; messageT = 0; shake = 0;
  const p = karts[0]; camX = p.x; camY = p.y;
}
function say(text, seconds = 2.2) { message = text; messageT = seconds; statusEl.textContent = text; }
function player() { return karts[0]; }
function standings() {
  return [...karts].sort((a, b) => {
    if (a.finished && b.finished) return a.finishTime - b.finishTime;
    if (a.finished) return -1; if (b.finished) return 1;
    return b.progress - a.progress;
  });
}
function placeOf(kart) { return standings().indexOf(kart) + 1; }

function startRace() {
  ensureAudio(); resetRace();
  state = 'countdown'; countdownT = 3.6; lastCount = 4;
  say('On your marks… the dried fish is waiting!');
}
function useItem(kart) {
  if (!kart.item || kart.spinT > 0) return;
  const kind = kart.item; kart.item = null;
  if (kind === 'fish') { kart.boostT = Math.max(kart.boostT, 1.5); if (kart.cat.player) sfx.boost(); burst(kart, '#ffb703', 14); }
  if (kind === 'bell') { kart.boostT = Math.max(kart.boostT, 2.6); kart.shieldT = Math.max(kart.shieldT, 2.6); if (kart.cat.player) sfx.boost(); burst(kart, '#ffd60a', 22); }
  if (kind === 'milk') { kart.shieldT = Math.max(kart.shieldT, 6); burst(kart, '#caf0f8', 12); }
  if (kind === 'yarn') {
    const bx = kart.x - Math.cos(kart.angle) * 46, by = kart.y - Math.sin(kart.angle) * 46;
    traps.push({ x: bx, y: by, owner: kart, age: 0, hue: kart.cat.kart });
    if (kart.cat.player) say('Yarn ball dropped behind you!', 1.4);
  }
}
function burst(kart, color, n) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = 40 + Math.random() * 130;
    particles.push({ x: kart.x, y: kart.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.5 + Math.random() * 0.5, color, r: 2 + Math.random() * 3 });
  }
}
function spinOut(kart, why) {
  if (kart.shieldT > 0) { kart.shieldT = 0; burst(kart, '#caf0f8', 16); if (kart.cat.player) say('Milk shield saved you!', 1.6); return; }
  kart.spinT = 1.15; kart.speed *= 0.25;
  if (kart.cat.player) { sfx.spin(); shake = 7; say(why, 1.8); }
  burst(kart, '#e63946', 12);
}

// ------------------------------------------------------------- physics ----
function stepKart(kart, dt) {
  const near = nearestIndex(kart.x, kart.y, kart.hint);
  kart.hint = near.index;
  const prevProgress = kart.progress;
  kart.progress = near.index;
  const offRoad = near.dist > ROAD_HALF - 6;

  // Lap bookkeeping: progress is unwrapped, start line sits at multiples of SAMPLES.
  const lapNow = Math.floor(kart.progress / SAMPLES) + 1;
  if (lapNow > kart.lap && prevProgress > -SAMPLES) {
    const lapTime = raceTime - kart.lapStart;
    if (kart.lap >= 1 && raceTime > 3) {
      kart.lastLap = lapTime;
      if (!kart.bestLap || lapTime < kart.bestLap) kart.bestLap = lapTime;
    }
    kart.lapStart = raceTime; kart.lap = lapNow;
    if (kart.cat.player && !kart.finished) {
      if (lapNow === TOTAL_LAPS) { say('Final lap! The fish smells close…'); sfx.lap(); }
      else if (lapNow < TOTAL_LAPS) { say(`Lap ${lapNow} of ${TOTAL_LAPS}`); sfx.lap(); }
    }
  }
  if (!kart.finished && kart.progress >= TOTAL_LAPS * SAMPLES) {
    kart.finished = true; kart.finishTime = raceTime; finishOrder.push(kart);
    if (kart.cat.player) finishRace();
    else say(`${kart.cat.name} crossed the finish line!`, 2);
  }

  kart.boostT = Math.max(0, kart.boostT - dt);
  kart.shieldT = Math.max(0, kart.shieldT - dt);
  if (kart.spinT > 0) {
    kart.spinT -= dt; kart.angle += dt * 11; kart.speed *= Math.pow(0.12, dt);
  } else if (kart.cat.player) {
    stepPlayer(kart, dt, offRoad);
  } else {
    stepAI(kart, dt, offRoad);
  }
  kart.x += Math.cos(kart.angle) * kart.speed * dt;
  kart.y += Math.sin(kart.angle) * kart.speed * dt;
  kart.wheel += kart.speed * dt * 0.09;
  kart.drift *= Math.pow(0.001, dt);

  // Item boxes
  for (const box of boxes) {
    if (!box.active) continue;
    if (Math.hypot(box.x - kart.x, box.y - kart.y) < 34 && !kart.item) {
      box.active = false; box.respawn = 6;
      kart.item = ITEM_KINDS[Math.floor(Math.random() * ITEM_KINDS.length)];
      if (kart.cat.player) { sfx.pickup(); say(`Picked up: ${ITEM_LABEL[kart.item]} — Space to use`, 1.8); }
      burst(kart, '#ffe66d', 8);
    }
  }
  // Yarn traps
  for (const trap of traps) {
    if (trap.owner === kart && trap.age < 1.2) continue;
    if (Math.hypot(trap.x - kart.x, trap.y - kart.y) < 30 && kart.spinT <= 0) {
      trap.dead = true; spinOut(kart, 'Tangled in a yarn ball!');
    }
  }
  // Exhaust puffs while boosting
  if (kart.boostT > 0 && Math.random() < 0.75) {
    particles.push({
      x: kart.x - Math.cos(kart.angle) * 30, y: kart.y - Math.sin(kart.angle) * 30,
      vx: -Math.cos(kart.angle) * 90 + (Math.random() - 0.5) * 40,
      vy: -Math.sin(kart.angle) * 90 + (Math.random() - 0.5) * 40,
      life: 0.35, color: Math.random() < 0.5 ? '#ffb703' : '#fb8500', r: 4 + Math.random() * 4,
    });
  }
}
function stepPlayer(kart, dt, offRoad) {
  const up = keys.has('arrowup') || keys.has('w');
  const down = keys.has('arrowdown') || keys.has('s');
  const left = keys.has('arrowleft') || keys.has('a');
  const right = keys.has('arrowright') || keys.has('d');
  const maxSpeed = (offRoad ? 245 : 415) + (kart.boostT > 0 ? 190 : 0);
  if (up) kart.speed += 350 * dt;
  else if (down) kart.speed -= (kart.speed > 8 ? 460 : 190) * dt;
  else kart.speed -= kart.speed * 0.55 * dt;
  kart.speed = Math.max(-130, Math.min(maxSpeed, kart.speed));
  if (offRoad && kart.boostT <= 0) kart.speed -= kart.speed * 1.15 * dt;

  let steer = (right ? 1 : 0) - (left ? 1 : 0);
  if (pointer && pointer.down) {
    // Mouse steering: aim the kart at the pointer's world position.
    const wx = camX + (pointer.x - W / 2), wy = camY + (pointer.y - H / 2);
    let diff = Math.atan2(wy - kart.y, wx - kart.x) - kart.angle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    steer = Math.max(-1, Math.min(1, diff * 2.2));
    if (!up && !down) kart.speed += 260 * dt; // holding the mouse also drives
  }
  const grip = 2.95 * Math.min(1, Math.abs(kart.speed) / 150 + 0.18);
  kart.angle += steer * grip * dt * (kart.speed < 0 ? -1 : 1);
  kart.drift = steer * Math.min(1, Math.abs(kart.speed) / 385);
}
function stepAI(kart, dt, offRoad) {
  kart.aiWobble += dt * 0.7;
  const look = kart.hint + 34 + Math.abs(kart.speed) * 0.055;
  const lateral = kart.aiOffset + Math.sin(kart.aiWobble) * 20;
  const [tx, ty] = pointAt(look, lateral);
  let diff = Math.atan2(ty - kart.y, tx - kart.x) - kart.angle;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  kart.angle += Math.max(-2.4 * dt, Math.min(2.4 * dt, diff * 3.2 * dt));
  // Gentle rubber-banding keeps the pack honest but beatable.
  const gap = player().progress - kart.progress;
  const band = Math.max(-0.045, Math.min(0.06, gap / 9000));
  let target = 372 * kart.cat.skill * (1 + band) * (1 - Math.min(0.42, Math.abs(diff) * 0.55));
  if (offRoad) target = Math.min(target, 200);
  if (kart.boostT > 0) target += 175;
  kart.speed += Math.max(-420 * dt, Math.min(265 * dt, (target - kart.speed) * dt * 1.6));
  kart.drift = Math.max(-1, Math.min(1, diff * 1.6));
  if (kart.item && Math.random() < dt * 0.55) useItem(kart);
}
function collideKarts() {
  for (let i = 0; i < karts.length; i++) for (let j = i + 1; j < karts.length; j++) {
    const a = karts[i], b = karts[j];
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
    if (d > 0.01 && d < 44) {
      const push = (44 - d) / 2, ux = dx / d, uy = dy / d;
      a.x -= ux * push; a.y -= uy * push; b.x += ux * push; b.y += uy * push;
      const avg = (a.speed + b.speed) / 2;
      a.speed = avg * 0.94; b.speed = avg * 0.94;
      if ((a.cat.player || b.cat.player) && Math.abs(a.speed) > 60) { sfx.bump(); shake = Math.max(shake, 3); }
    }
  }
}
function finishRace() {
  state = 'finished'; sfx.win();
  const place = placeOf(player());
  say(place === 1 ? 'You delivered the fish first!' : `Finished ${ordinal(place)} — the fish still counts.`, 4);
}
function ordinal(n) { return ['1st', '2nd', '3rd', '4th'][n - 1] || `${n}th`; }
function fmtTime(t) {
  if (t == null) return '—';
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}

// -------------------------------------------------------------- drawing ---
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function drawRoom() {
  // Warm wooden floor with plank seams, clipped to the camera view.
  ctx.fillStyle = '#c98d54'; ctx.fillRect(camX - W / 2 - 40, camY - H / 2 - 40, W + 80, H + 80);
  ctx.strokeStyle = 'rgba(120,72,32,0.35)'; ctx.lineWidth = 2;
  const x0 = Math.floor((camX - W / 2) / 180) * 180, y0 = Math.floor((camY - H / 2) / 90) * 90;
  for (let x = x0; x < camX + W / 2 + 180; x += 180) { ctx.beginPath(); ctx.moveTo(x, camY - H / 2 - 40); ctx.lineTo(x, camY + H / 2 + 40); ctx.stroke(); }
  for (let y = y0; y < camY + H / 2 + 90; y += 90) { ctx.beginPath(); ctx.moveTo(camX - W / 2 - 40, y); ctx.lineTo(camX + W / 2 + 40, y); ctx.stroke(); }
  // Big living-room rug under the southern loop.
  ctx.fillStyle = '#a63d40'; rr(-780, 180, 1560, 760, 90); ctx.fill();
  ctx.strokeStyle = '#e9c46a'; ctx.lineWidth = 10; rr(-740, 220, 1480, 680, 70); ctx.stroke();
  ctx.strokeStyle = 'rgba(233,196,106,0.5)'; ctx.lineWidth = 4; rr(-690, 270, 1380, 580, 55); ctx.stroke();
  // Kitchen tiles under the northern straight.
  ctx.fillStyle = '#e8e3d5'; rr(-1180, -880, 2360, 560, 40); ctx.fill();
  ctx.strokeStyle = 'rgba(140,150,160,0.4)'; ctx.lineWidth = 2;
  for (let x = -1180; x < 1180; x += 90) { ctx.beginPath(); ctx.moveTo(x, -880); ctx.lineTo(x, -320); ctx.stroke(); }
  for (let y = -880; y < -320; y += 90) { ctx.beginPath(); ctx.moveTo(-1180, y); ctx.lineTo(1180, y); ctx.stroke(); }
  drawFurniture();
}
function drawFurniture() {
  // Sofa (the tunnel bend runs around it), cat tree, kitchen counters, fish stall.
  ctx.save();
  ctx.fillStyle = '#5b7553'; rr(430, 250, 430, 190, 42); ctx.fill();
  ctx.fillStyle = '#6d8a63'; rr(455, 272, 180, 146, 30); ctx.fill(); rr(655, 272, 180, 146, 30); ctx.fill();
  ctx.fillStyle = '#e9c46a'; rr(520, 300, 90, 90, 18); ctx.fill();
  ctx.fillStyle = '#e76f51'; rr(700, 300, 90, 90, 18); ctx.fill();
  ctx.fillStyle = '#8a5a2b'; ctx.fillRect(-330, -60, 26, 300); // cat tree post
  ctx.fillStyle = '#b08968'; rr(-430, -120, 230, 70, 24); ctx.fill(); rr(-410, 210, 190, 60, 20); ctx.fill();
  ctx.fillStyle = '#dda15e'; ctx.beginPath(); ctx.arc(-315, -85, 34, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#606c38'; rr(-1080, -860, 700, 130, 18); ctx.fill(); // kitchen counter
  ctx.fillStyle = '#283618'; rr(-1010, -838, 150, 86, 12); ctx.fill();
  ctx.fillStyle = '#bc6c25'; [0, 1, 2, 3].forEach(i => { ctx.beginPath(); ctx.arc(-975 + i * 36, -795, 13, 0, Math.PI * 2); ctx.fill(); });
  ctx.fillStyle = '#fefae0'; rr(-820, -838, 120, 86, 12); ctx.fill();
  ctx.fillStyle = '#e63946'; ctx.font = 'bold 34px system-ui'; ctx.textAlign = 'center'; ctx.fillText('FISH', -760, -782);
  ctx.fillStyle = '#457b9d'; rr(700, -860, 420, 130, 18); ctx.fill(); // fridge row
  ctx.fillStyle = '#a8dadc'; rr(730, -838, 160, 86, 10); ctx.fill(); rr(920, -838, 160, 86, 10); ctx.fill();
  // Paw-print decals scattered on the floor.
  ctx.fillStyle = 'rgba(90,50,20,0.35)';
  for (const [px, py, a] of [[-150, -180, 0.4], [260, 60, 1.2], [-520, 300, 2.1], [180, -300, 0.9], [40, 330, 1.7]]) {
    ctx.save(); ctx.translate(px, py); ctx.rotate(a);
    ctx.beginPath(); ctx.ellipse(0, 6, 13, 10, 0, 0, Math.PI * 2); ctx.fill();
    for (const [tx, ty] of [[-14, -8], [-5, -13], [5, -13], [14, -8]]) { ctx.beginPath(); ctx.ellipse(tx, ty, 5, 7, 0, 0, Math.PI * 2); ctx.fill(); }
    ctx.restore();
  }
  ctx.restore();
}
function roadPath(half) {
  ctx.beginPath();
  for (let i = 0; i <= SAMPLES; i++) {
    const [x, y] = pointAt(i, half);
    i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
  }
  for (let i = SAMPLES; i >= 0; i--) {
    const [x, y] = pointAt(i, -half);
    ctx.lineTo(x, y);
  }
  ctx.closePath();
}
function drawTrack() {
  // Curbs: red/white dashes along both edges.
  for (const side of [1, -1]) {
    for (let i = 0; i < SAMPLES; i += 12) {
      ctx.strokeStyle = (i / 12) % 2 === 0 ? '#d62828' : '#f8f9fa';
      ctx.lineWidth = 15; ctx.beginPath();
      for (let k = 0; k <= 12; k++) {
        const [x, y] = pointAt(i + k, side * (ROAD_HALF + 5));
        k === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }
  roadPath(ROAD_HALF); ctx.fillStyle = '#4a4e57'; ctx.fill();
  roadPath(ROAD_HALF - 14); ctx.fillStyle = '#565b66'; ctx.fill();
  // Centre dashes.
  ctx.strokeStyle = 'rgba(255,240,200,0.85)'; ctx.lineWidth = 5; ctx.setLineDash([26, 30]);
  ctx.beginPath();
  for (let i = 0; i <= SAMPLES; i += 4) { const [x, y] = pointAt(i, 0); i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y); }
  ctx.closePath(); ctx.stroke(); ctx.setLineDash([]);
  // Start/finish checker band + grid slots.
  for (let r = 0; r < 4; r++) for (let c = 0; c < 8; c++) {
    const [x, y] = pointAt(r * 3 - 4, -ROAD_HALF + 12 + c * 24);
    ctx.save(); ctx.translate(x, y); ctx.rotate(Math.atan2(tangent[0][1], tangent[0][0]));
    ctx.fillStyle = (r + c) % 2 ? '#141414' : '#ffffff'; ctx.fillRect(-7, -12, 14, 24); ctx.restore();
  }
  ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = 4;
  for (let slot = 0; slot < 4; slot++) {
    const row = Math.floor(slot / 2), col = slot % 2;
    const [x, y] = pointAt(-26 - row * 30, col === 0 ? -42 : 42);
    const i = ((-26 - row * 30) % SAMPLES + SAMPLES) % SAMPLES;
    ctx.save(); ctx.translate(x, y); ctx.rotate(Math.atan2(tangent[i][1], tangent[i][0]));
    ctx.strokeRect(-34, -26, 68, 52); ctx.restore();
  }
  // Fish-market banner over the start line.
  const [bx, by] = pointAt(0, 0);
  const ba = Math.atan2(tangent[0][1], tangent[0][0]);
  ctx.save(); ctx.translate(bx, by); ctx.rotate(ba + Math.PI / 2);
  ctx.fillStyle = '#7f4f24'; ctx.fillRect(-ROAD_HALF - 26, -6, 12, 12); ctx.fillRect(ROAD_HALF + 14, -6, 12, 12);
  ctx.fillStyle = '#e63946'; rr(-ROAD_HALF - 20, -30, (ROAD_HALF + 20) * 2, 42, 10); ctx.fill();
  ctx.fillStyle = '#ffffff'; ctx.font = 'bold 19px system-ui'; ctx.textAlign = 'center';
  ctx.fillText('🐟 FISH-DELIVERY GRAND PRIX 🐟', 0, -2);
  ctx.restore();
}
function drawFish(x, y, s, color) {
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s); ctx.fillStyle = color;
  ctx.beginPath(); ctx.ellipse(0, 0, 16, 8, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.moveTo(-14, 0); ctx.lineTo(-26, -9); ctx.lineTo(-26, 9); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(8, -2, 3, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#222'; ctx.beginPath(); ctx.arc(9, -2, 1.6, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}
function drawBoxesAndTraps(now) {
  for (const box of boxes) {
    if (!box.active) continue;
    const bob = Math.sin(now * 3 + box.bob) * 4;
    ctx.save(); ctx.translate(box.x, box.y + bob);
    ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.beginPath(); ctx.ellipse(0, 20 - bob, 20, 7, 0, 0, Math.PI * 2); ctx.fill();
    ctx.rotate(Math.sin(now * 2 + box.bob) * 0.16);
    const grad = ctx.createLinearGradient(-20, -20, 20, 20);
    grad.addColorStop(0, '#ffe66d'); grad.addColorStop(1, '#ff9f1c');
    ctx.fillStyle = grad; rr(-20, -20, 40, 40, 9); ctx.fill();
    ctx.strokeStyle = '#9a3412'; ctx.lineWidth = 3; rr(-20, -20, 40, 40, 9); ctx.stroke();
    drawFish(0, 0, 0.95, '#c1440e');
    ctx.restore();
  }
  for (const trap of traps) {
    ctx.save(); ctx.translate(trap.x, trap.y);
    ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.beginPath(); ctx.ellipse(0, 12, 18, 6, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = trap.hue; ctx.beginPath(); ctx.arc(0, 0, 17, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 2.5;
    for (const a of [0.3, 1.2, 2.2]) { ctx.beginPath(); ctx.arc(0, 0, 12, a, a + 2.4); ctx.stroke(); }
    ctx.beginPath(); ctx.moveTo(14, 10); ctx.quadraticCurveTo(34, 22, 44, 8); ctx.stroke();
    ctx.restore();
  }
}
function drawKart(kart, now) {
  const { cat } = kart;
  ctx.save(); ctx.translate(kart.x, kart.y);
  ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.beginPath(); ctx.ellipse(2, 16, 34, 13, 0, 0, Math.PI * 2); ctx.fill();
  ctx.rotate(kart.angle);
  // Wheels
  ctx.fillStyle = '#1b1b1b';
  for (const [wx, wy] of [[19, -21], [19, 21], [-19, -22], [-19, 22]]) {
    ctx.save(); ctx.translate(wx, wy); if (wx > 0) ctx.rotate(kart.drift * 0.4);
    rr(-10, -6, 20, 12, 5); ctx.fill();
    ctx.fillStyle = '#adb5bd'; ctx.beginPath(); ctx.arc(0, 0, 4, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = '#1b1b1b';
    ctx.restore();
  }
  // Body: nose, seat, side pods, rear wing, delivery fish on the back.
  ctx.fillStyle = cat.kart;
  rr(-30, -19, 62, 38, 15); ctx.fill();
  ctx.beginPath(); ctx.moveTo(28, -13); ctx.lineTo(46, 0); ctx.lineTo(28, 13); ctx.closePath(); ctx.fill();
  ctx.fillStyle = cat.trim; rr(-38, -24, 12, 48, 5); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.85)'; rr(8, -14, 20, 28, 8); ctx.fill();
  drawFish(18, 0, 0.62, cat.kart);
  ctx.fillStyle = '#343a40'; rr(-22, -15, 26, 30, 9); ctx.fill(); // seat
  // Cat driver: body, head, ears, muzzle, eyes looking into the turn.
  ctx.fillStyle = cat.fur; ctx.beginPath(); ctx.ellipse(-8, 0, 15, 13, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = cat.patch; ctx.beginPath(); ctx.ellipse(-4, 0, 9, 8, 0, 0, Math.PI * 2); ctx.fill();
  const look = kart.drift * 4;
  ctx.fillStyle = cat.fur;
  for (const s of [-1, 1]) {
    ctx.beginPath(); ctx.moveTo(2, s * 12); ctx.lineTo(10, s * 19); ctx.lineTo(14, s * 7); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#ffb4a2'; ctx.beginPath(); ctx.moveTo(6, s * 12); ctx.lineTo(10, s * 16); ctx.lineTo(12, s * 9); ctx.closePath(); ctx.fill();
    ctx.fillStyle = cat.fur;
  }
  ctx.beginPath(); ctx.arc(9, 0, 14.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = cat.patch; ctx.beginPath(); ctx.ellipse(16, 0, 8.5, 9.5, 0, 0, Math.PI * 2); ctx.fill();
  if (cat.name === 'Wowotou') { // black tie + gold fish clip
    ctx.fillStyle = '#1b1b1b'; ctx.beginPath(); ctx.moveTo(2, -4); ctx.lineTo(2, 4); ctx.lineTo(-13, 0); ctx.closePath(); ctx.fill();
    drawFish(4, -13, 0.34, '#ffb703');
  }
  if (cat.name === 'Pudding') { // aviator goggles pushed up
    ctx.strokeStyle = '#8a5a2b'; ctx.lineWidth = 3;
    for (const s of [-1, 1]) { ctx.beginPath(); ctx.arc(13, s * 7, 5.5, 0, Math.PI * 2); ctx.stroke(); }
  }
  if (cat.name === 'Wusi') { // magnifier on a strap
    ctx.strokeStyle = '#5b4a68'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-2, -12); ctx.lineTo(-16, 10); ctx.stroke();
    ctx.strokeStyle = '#ffd60a'; ctx.beginPath(); ctx.arc(-17, 12, 6, 0, Math.PI * 2); ctx.stroke();
  }
  if (cat.name === 'Kele') { // little graduation cap
    ctx.fillStyle = '#1d3557'; ctx.save(); ctx.translate(7, 0); ctx.rotate(0.2); ctx.fillRect(-9, -9, 18, 18); ctx.restore();
    ctx.strokeStyle = '#ffd60a'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(7, 0); ctx.lineTo(16, 10); ctx.stroke();
  }
  ctx.fillStyle = cat.eye;
  for (const s of [-1, 1]) { ctx.beginPath(); ctx.arc(18, s * 5.5 + look * 0.4, 2.6, 0, Math.PI * 2); ctx.fill(); }
  ctx.fillStyle = '#e56b6f'; ctx.beginPath(); ctx.arc(23.5, 0, 2.2, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  if (kart.shieldT > 0) {
    ctx.save(); ctx.translate(kart.x, kart.y);
    ctx.strokeStyle = `rgba(120,200,255,${0.55 + Math.sin(now * 6) * 0.25})`; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(0, 0, 42, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
  }
  // Name plate (player gets a bouncing marker instead).
  ctx.save(); ctx.translate(kart.x, kart.y - 52);
  if (cat.player) {
    const bob = Math.sin(now * 5) * 4;
    ctx.fillStyle = '#ffd60a'; ctx.beginPath();
    ctx.moveTo(0, 8 + bob); ctx.lineTo(-10, -8 + bob); ctx.lineTo(10, -8 + bob); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = '#9a3412'; ctx.lineWidth = 2; ctx.stroke();
  } else {
    ctx.font = 'bold 15px system-ui'; ctx.textAlign = 'center';
    const w = ctx.measureText(cat.name).width + 16;
    ctx.fillStyle = 'rgba(20,16,12,0.72)'; rr(-w / 2, -13, w, 22, 11); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillText(cat.name, 0, 3);
  }
  ctx.restore();
}

function drawMinimap() {
  const mw = 210, mh = 168, mx = W - mw - 18, my = 18;
  ctx.save();
  ctx.fillStyle = 'rgba(24,18,14,0.78)'; rr(mx, my, mw, mh, 14); ctx.fill();
  ctx.strokeStyle = 'rgba(255,214,165,0.6)'; ctx.lineWidth = 2; rr(mx, my, mw, mh, 14); ctx.stroke();
  const sx = (x) => mx + mw / 2 + x * 0.088, sy = (y) => my + mh / 2 + y * 0.088;
  ctx.strokeStyle = '#e9c46a'; ctx.lineWidth = 7; ctx.lineJoin = 'round'; ctx.beginPath();
  for (let i = 0; i <= SAMPLES; i += 8) { const [x, y] = center[i % SAMPLES]; i === 0 ? ctx.moveTo(sx(x), sy(y)) : ctx.lineTo(sx(x), sy(y)); }
  ctx.closePath(); ctx.stroke();
  for (const kart of karts) {
    ctx.fillStyle = kart.cat.kart; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(sx(kart.x), sy(kart.y), kart.cat.player ? 7 : 5.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }
  ctx.restore();
}
function drawHUD(now) {
  const p = player(), place = placeOf(p);
  ctx.save();
  // Lap + position, top-left.
  ctx.fillStyle = 'rgba(24,18,14,0.82)'; rr(18, 18, 252, 104, 16); ctx.fill();
  ctx.strokeStyle = 'rgba(255,214,165,0.6)'; ctx.lineWidth = 2; rr(18, 18, 252, 104, 16); ctx.stroke();
  ctx.fillStyle = '#ffd60a'; ctx.font = '900 44px system-ui'; ctx.textAlign = 'left';
  ctx.fillText(ordinal(place), 36, 68);
  ctx.fillStyle = '#fff'; ctx.font = 'bold 21px system-ui';
  ctx.fillText(`Lap ${Math.min(p.lap, TOTAL_LAPS)} / ${TOTAL_LAPS}`, 128, 52);
  ctx.font = '17px system-ui'; ctx.fillStyle = '#ffe5c2';
  ctx.fillText(`Time ${fmtTime(raceTime)}   Best ${fmtTime(p.bestLap)}`, 36, 102);
  // Standings chips under the lap box.
  standings().forEach((kart, i) => {
    const y = 134 + i * 34;
    ctx.fillStyle = kart.cat.player ? 'rgba(255,183,3,0.92)' : 'rgba(24,18,14,0.72)';
    rr(18, y, 196, 28, 9); ctx.fill();
    ctx.fillStyle = kart.cat.kart; ctx.beginPath(); ctx.arc(38, y + 14, 8, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = kart.cat.player ? '#3a2200' : '#fff'; ctx.font = 'bold 16px system-ui';
    ctx.fillText(`${i + 1}. ${kart.cat.name}${kart.finished ? ' 🏁' : ''}`, 54, y + 20);
  });
  // Item slot + speed, bottom-right.
  const ix = W - 128, iy = H - 128;
  ctx.fillStyle = 'rgba(24,18,14,0.85)'; rr(ix, iy, 104, 104, 18); ctx.fill();
  ctx.strokeStyle = p.item ? '#ffd60a' : 'rgba(255,255,255,0.35)'; ctx.lineWidth = 3; rr(ix, iy, 104, 104, 18); ctx.stroke();
  if (p.item === 'fish') drawFish(ix + 52, iy + 46, 1.7, '#ffb703');
  else if (p.item === 'bell') { ctx.font = '52px system-ui'; ctx.textAlign = 'center'; ctx.fillText('🔔', ix + 52, iy + 66); }
  else if (p.item === 'milk') { ctx.font = '52px system-ui'; ctx.textAlign = 'center'; ctx.fillText('🥛', ix + 52, iy + 66); }
  else if (p.item === 'yarn') { ctx.font = '52px system-ui'; ctx.textAlign = 'center'; ctx.fillText('🧶', ix + 52, iy + 66); }
  else { ctx.fillStyle = 'rgba(255,255,255,0.45)'; ctx.font = 'bold 30px system-ui'; ctx.textAlign = 'center'; ctx.fillText('—', ix + 52, iy + 60); }
  ctx.fillStyle = '#ffe5c2'; ctx.font = 'bold 14px system-ui'; ctx.textAlign = 'center';
  ctx.fillText(p.item ? 'SPACE / CLICK' : 'ITEM', ix + 52, iy + 92);
  ctx.fillStyle = '#fff'; ctx.font = '900 34px system-ui'; ctx.textAlign = 'right';
  ctx.fillText(`${Math.round(Math.abs(p.speed) * 0.36)}`, ix - 16, H - 52);
  ctx.font = 'bold 14px system-ui'; ctx.fillStyle = '#ffe5c2'; ctx.fillText('km/h', ix - 16, H - 30);
  // Controls hint, bottom-left.
  ctx.textAlign = 'left'; ctx.font = '15px system-ui'; ctx.fillStyle = 'rgba(255,244,224,0.92)';
  ctx.fillText('W/↑ drive · A D steer · Space item · hold mouse to steer · P pause · R restart', 20, H - 20);
  drawMinimap();
  if (messageT > 0 && message) {
    ctx.font = '900 34px system-ui'; ctx.textAlign = 'center';
    const w = ctx.measureText(message).width + 52;
    ctx.fillStyle = 'rgba(24,18,14,0.85)'; rr(W / 2 - w / 2, 30, w, 58, 16); ctx.fill();
    ctx.fillStyle = '#ffd60a'; ctx.fillText(message, W / 2, 70);
  }
  if (state === 'countdown') {
    const n = Math.ceil(countdownT - 0.6);
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(24,18,14,0.45)'; ctx.fillRect(0, H / 2 - 120, W, 240);
    ctx.fillStyle = n <= 0 ? '#80ed99' : '#ffd60a'; ctx.font = '900 130px system-ui';
    ctx.fillText(n <= 0 ? 'GO!' : String(n), W / 2, H / 2 + 46);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 24px system-ui';
    ctx.fillText('Deliver the dried fish — three laps, first home wins breakfast!', W / 2, H / 2 + 96);
  }
  ctx.restore();
}
function drawTitle(now) {
  ctx.save();
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, 'rgba(43,29,22,0.55)'); grad.addColorStop(1, 'rgba(43,29,22,0.88)');
  ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd60a'; ctx.font = '900 64px system-ui';
  ctx.fillText("Wowotou's Fish-Delivery", W / 2, 118);
  ctx.fillText('Grand Prix', W / 2, 186);
  ctx.fillStyle = '#fff3e0'; ctx.font = 'bold 22px system-ui';
  ctx.fillText('Four cats. One dried fish. Three laps around the apartment.', W / 2, 232);
  if (wowotouImg.complete && wowotouImg.naturalWidth) {
    const ih = Math.min(360, H * 0.46), iw = ih * wowotouImg.naturalWidth / wowotouImg.naturalHeight;
    ctx.drawImage(wowotouImg, W / 2 - iw / 2, 252 + Math.sin(now * 2.2) * 5, iw, ih);
  }
  const by = H - 168;
  ctx.fillStyle = '#e4572e'; rr(W / 2 - 170, by, 340, 68, 20); ctx.fill();
  ctx.strokeStyle = '#ffd60a'; ctx.lineWidth = 3; rr(W / 2 - 170, by, 340, 68, 20); ctx.stroke();
  ctx.fillStyle = '#fff'; ctx.font = '900 32px system-ui';
  ctx.fillText('🏁 START RACE', W / 2, by + 45);
  ctx.font = '17px system-ui'; ctx.fillStyle = '#ffe5c2';
  ctx.fillText('W/↑ accelerate · S/↓ brake · A D / ← → steer · Space use item · or hold the mouse to steer', W / 2, by + 104);
  ctx.fillText('Grab item boxes: 🐟 boost · 🧶 yarn trap · 🥛 milk shield · 🔔 golden bell rush', W / 2, by + 132);
  ctx.restore();
}
function drawFinish(now) {
  ctx.save();
  ctx.fillStyle = 'rgba(30,20,14,0.72)'; ctx.fillRect(0, 0, W, H);
  const pw = 560, ph = 470, px = W / 2 - pw / 2, py = H / 2 - ph / 2;
  ctx.fillStyle = '#fff8ec'; rr(px, py, pw, ph, 26); ctx.fill();
  ctx.strokeStyle = '#e4572e'; ctx.lineWidth = 5; rr(px, py, pw, ph, 26); ctx.stroke();
  ctx.textAlign = 'center';
  const place = placeOf(player());
  ctx.fillStyle = '#9a3412'; ctx.font = '900 46px system-ui';
  ctx.fillText(place === 1 ? '🏆 Fish delivered first!' : `🏁 Finished ${ordinal(place)}`, W / 2, py + 68);
  ctx.fillStyle = '#5b4636'; ctx.font = 'bold 19px system-ui';
  ctx.fillText(`Your time ${fmtTime(player().finishTime)} · best lap ${fmtTime(player().bestLap)}`, W / 2, py + 104);
  standings().forEach((kart, i) => {
    const y = py + 150 + i * 62;
    ctx.fillStyle = kart.cat.player ? '#ffe8b3' : '#f1e6d2'; rr(px + 44, y - 34, pw - 88, 50, 14); ctx.fill();
    ctx.fillStyle = kart.cat.kart; ctx.beginPath(); ctx.arc(px + 82, y - 9, 15, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#33241a'; ctx.font = 'bold 23px system-ui'; ctx.textAlign = 'left';
    ctx.fillText(`${ordinal(i + 1)}  ${kart.cat.name}`, px + 112, y);
    ctx.font = '17px system-ui'; ctx.fillStyle = '#7a5c48';
    ctx.fillText(kart.cat.role, px + 262, y);
    ctx.textAlign = 'right'; ctx.fillStyle = '#33241a'; ctx.font = 'bold 19px system-ui';
    ctx.fillText(kart.finished ? fmtTime(kart.finishTime) : `lap ${Math.min(kart.lap, TOTAL_LAPS)}`, px + pw - 64, y);
    ctx.textAlign = 'center';
  });
  const by = py + ph - 76;
  ctx.fillStyle = '#e4572e'; rr(W / 2 - 150, by, 300, 56, 16); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.font = '900 26px system-ui';
  ctx.fillText('↻ RACE AGAIN (R)', W / 2, by + 38);
  ctx.restore();
}
function render(now) {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  const p = player();
  const lead = state === 'title' ? 0 : 90;
  const tx = p.x + Math.cos(p.angle) * lead, ty = p.y + Math.sin(p.angle) * lead;
  if (SHOT) { /* staged camera holds */ } else { camX += (tx - camX) * 0.12; camY += (ty - camY) * 0.12; }
  const shX = shake ? (Math.random() - 0.5) * shake : 0, shY = shake ? (Math.random() - 0.5) * shake : 0;
  ctx.save();
  ctx.translate(W / 2 - camX + shX, H / 2 - camY + shY);
  drawRoom(); drawTrack(); drawBoxesAndTraps(now);
  for (const pt of particles) {
    ctx.globalAlpha = Math.max(0, pt.life * 1.6); ctx.fillStyle = pt.color;
    ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
  [...karts].sort((a, b) => a.y - b.y).forEach(k => drawKart(k, now));
  ctx.restore();
  if (state === 'title') drawTitle(now);
  else { drawHUD(now); if (state === 'finished') drawFinish(now); }
  if (state === 'paused') {
    ctx.fillStyle = 'rgba(20,14,10,0.6)'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#fff'; ctx.font = '900 54px system-ui'; ctx.textAlign = 'center';
    ctx.fillText('Paused — P to resume', W / 2, H / 2);
  }
}

// --------------------------------------------------------------- input ----
window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  ensureAudio();
  if (k === 'enter' && (state === 'title' || state === 'finished')) startRace();
  else if (k === 'r' && state !== 'title') startRace();
  else if (k === 'm') { muted = !muted; say(muted ? 'Sound off' : 'Sound on', 1); }
  else if (k === 'p' || k === 'escape') {
    if (state === 'racing') state = 'paused';
    else if (state === 'paused') state = 'racing';
  } else if (k === ' ' && state === 'racing') useItem(player());
  keys.add(k);
});
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
canvas.addEventListener('pointerdown', (e) => {
  ensureAudio();
  pointer = { x: e.clientX, y: e.clientY, down: true };
  if (state === 'title' || state === 'finished') { startRace(); return; }
  if (state === 'racing' && e.clientX > W - 140 && e.clientY > H - 140) useItem(player());
});
canvas.addEventListener('pointermove', (e) => { if (pointer) { pointer.x = e.clientX; pointer.y = e.clientY; } });
window.addEventListener('pointerup', () => { if (pointer) pointer.down = false; });

// -------------------------------------------------------- shot staging ----
// ?shot=grid|race|item|finish stages a real race moment for screenshots:
// the same physics and renderer, parked at a photogenic point of the loop.
function stageShot() {
  resetRace(); state = 'racing';
  const place = (kart, idx, lateral, speed) => {
    const [x, y] = pointAt(idx, lateral);
    const i = ((idx % SAMPLES) + SAMPLES) % SAMPLES;
    kart.x = x; kart.y = y; kart.angle = Math.atan2(tangent[i][1], tangent[i][0]);
    kart.hint = idx; kart.progress = idx; kart.speed = speed;
    kart.lap = Math.floor(idx / SAMPLES) + 1;
  };
  if (SHOT === 'grid') {
    state = 'racing'; raceTime = 0;
    say('On your marks… the dried fish is waiting!', 9);
  } else if (SHOT === 'race') {
    raceTime = 41.6;
    place(karts[0], SAMPLES + 150, -18, 372); karts[0].item = 'fish'; karts[0].bestLap = 38.4;
    place(karts[1], SAMPLES + 186, 34, 360);
    place(karts[2], SAMPLES + 118, 40, 348);
    place(karts[3], SAMPLES + 205, -38, 366);
    say('Lap 2 of 3 — Pudding is right there!', 9);
  } else if (SHOT === 'item') {
    raceTime = 74.2;
    place(karts[0], SAMPLES * 2 + 470, 6, 520); karts[0].boostT = 1.4; karts[0].bestLap = 36.9;
    place(karts[1], SAMPLES * 2 + 430, -44, 330);
    place(karts[2], SAMPLES * 2 + 505, 48, 355);
    place(karts[3], SAMPLES * 2 + 398, 10, 340);
    traps.push({ x: karts[1].x - 70, y: karts[1].y + 30, owner: karts[0], age: 2, hue: '#e4572e' });
    say('Final lap! Dried-fish boost!', 9);
  } else if (SHOT === 'finish') {
    raceTime = 112.4;
    place(karts[0], TOTAL_LAPS * SAMPLES + 60, -10, 300);
    place(karts[1], TOTAL_LAPS * SAMPLES - 130, 36, 350);
    place(karts[2], TOTAL_LAPS * SAMPLES - 260, -40, 340);
    place(karts[3], TOTAL_LAPS * SAMPLES + 20, 42, 320);
    karts[0].finished = true; karts[0].finishTime = 112.4; karts[0].bestLap = 35.8;
    karts[3].finished = true; karts[3].finishTime = 113.1;
    finishOrder = [karts[0], karts[3]];
    state = 'finished';
  }
  const p = player();
  if (SHOT === 'grid') { const [gx, gy] = pointAt(-24, 0); camX = gx; camY = gy; }
  else { camX = p.x + Math.cos(p.angle) * 60; camY = p.y + Math.sin(p.angle) * 60; }
}

// ----------------------------------------------------------------- loop ---
resetRace();
if (SHOT) stageShot();
let last = performance.now();
function frame(nowMs) {
  const now = nowMs / 1000;
  let dt = Math.min(0.05, (nowMs - last) / 1000); last = nowMs;
  if (SHOT) dt = 0; // staged screenshots hold still; rendering stays live
  shake = Math.max(0, shake - dt * 26);
  messageT = Math.max(0, messageT - dt);
  if (state === 'countdown' && !SHOT) {
    countdownT -= dt;
    const n = Math.ceil(countdownT - 0.6);
    if (n !== lastCount && n >= 0) { lastCount = n; sfx.count(n === 0); }
    if (countdownT <= 0.6) { state = 'racing'; say('GO! Deliver that fish!', 1.6); }
  }
  if (state === 'racing' && dt > 0) {
    raceTime += dt;
    for (const kart of karts) if (!kart.finished || kart.cat.player) stepKart(kart, dt);
    collideKarts();
    for (const box of boxes) if (!box.active) { box.respawn -= dt; if (box.respawn <= 0) box.active = true; }
    for (const trap of traps) trap.age += dt;
    traps = traps.filter(t => !t.dead && t.age < 25);
  }
  for (const pt of particles) { pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.life -= dt; }
  particles = particles.filter(pt => pt.life > 0);
  render(now);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Small handle for automated play-tests (not used by the game itself).
window.__kart = { get state() { return state; }, karts: () => karts, startRace, useItem, keys, standings, pointAt };
