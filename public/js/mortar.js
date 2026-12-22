// The 82-BM-37 mortar in the browser: setting it up, aiming and firing it, the aiming map, the gunner's panel, the
// radar marks and the set-up mortar models. main.js calls initMortar() once, the fire / aim / map functions from its
// input, sets mortarInfo from the 'spot', 'impact' and 'round' messages, and calls the update functions every frame.
import * as THREE from 'three';
import { WEAPONS, MILS, milsText, bearingOf, mortarRange, mortarElev, PING } from '/shared/weapons.js';
import { inWater } from '/shared/physics.js';
import { skyOf } from '/shared/maps/sky.js';
import { buildMortarSetup } from './guns.js';
import { esc } from './hud.js';
import * as ug from './underground.js';

const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// c: { me, scene, hud, audio, net, game, remotes, pings, coll(), map(), current, currentItem, eyePos, aimDir, stopEmote }
export function initMortar(c) { ({ me, scene, hud, audio, net, game, remotes, pings, coll, map, current, currentItem, eyePos, aimDir, stopEmote } = c); }

let me, scene, hud, audio, net, game, remotes, pings, coll, map, current, currentItem, eyePos, aimDir, stopEmote; // from main.js, set by the init above

// ---------------------------------------------------------------- 82-BM-37 mortar
// Aimed like a real one. Mouse1 sets it up (on open ground: a couple of seconds, then you stay crouched and still).
// You look along the tube: the mouse turns it (the bearing) and raises or lowers it (the elevation, both in Soviet
// mils); the firing table on the panel says how far each elevation throws. Mouse1 fires, E (or switching weapons)
// packs it up. Teammates (or you) press V on a spot to call in a target: its bearing and distance from the mortar
// show on the panel and the radar. After each shell the panel says where it landed: exactly, with a correction, if
// someone on the team saw it go off; roughly if nobody did. The server fires the shell (onMortar in server.js).
// The easy way: right mouse opens a big map — click where the shell should land and the tube lays itself there.
const MORTAR = WEAPONS.mortar;
export const skyOpen = p => skyOf(map(), coll()).open(p);
// open sky, or only a roof the first shell can blast through (cs_mansion's house and shed)
export const mortarCanSetUp = p => skyOpen(p) || !!skyOf(map(), coll()).roofOver(p);
export const NO_SKY = 'The mortar needs open sky above it (or just a roof the shell can blast through)';
const elevDeg = mils => (mils * 360) / MILS;
export const mortarInfo = { target: null, impact: null };

export function mortarFire(now) {
  const m = me.mortar;
  if (!m) {
    if (!me.onGround || inWater(map().water, me.p)) return;
    if (!mortarCanSetUp(me.p)) { hud.small(NO_SKY, 2); audio.play('deny'); return; }
    if (!skyOpen(me.p)) hud.small('Under a roof: the first shell blasts a hole through it', 3);
    stopEmote();
    me.mortar = { phase: 'setup', start: now, until: now + MORTAR.setup * 1000, elev: 1000 };
    me.scope = 0;
    audio.play('draw');
    return;
  }
  if (m.phase !== 'aim' || mortarMap.open) return;
  if (m.goal) { hud.small('Still laying the tube...', 1); return; }
  const item = currentItem();
  if (!item || item.mag <= 0) { audio.play('empty'); me.nextShot = now + 400; return; }
  net.send({ t: 'mortar', b: Math.round(mortarBearing() * 10) / 10, e: Math.round(m.elev * 10) / 10 });
  item.mag--;
  me.nextShot = now + MORTAR.rate * 1000;
}

// The way the tube points: our facing, as a bearing in mils.
const mortarBearing = () => bearingOf(-Math.sin(me.yaw), -Math.cos(me.yaw));

// Per frame: finish setting up; pack up when the mortar is put away, dropped, or you die.
export function updateMortar(now) {
  const m = me.mortar;
  if (!m) return;
  if (!me.alive || current() !== 'mortar' || me.driving != null || me.riding || game.phase === 'end') { me.mortar = null; openMortarMap(false); return; }
  if (m.phase === 'setup' && now >= m.until) {
    m.phase = 'aim';
    me.pitch = 0.06; // look out along the bearing, just over the horizon
    audio.play('pickup');
  }
  // Laying the tube on a spot picked on the map: it swings round and tilts at a crank's pace (about a second).
  const dt = Math.min(0.1, (now - (m.slewAt ?? now)) / 1000);
  m.slewAt = now;
  if (m.goal) {
    const dy = Math.atan2(Math.sin(m.goal.yaw - me.yaw), Math.cos(m.goal.yaw - me.yaw)), de = m.goal.elev - m.elev;
    const sy = 4 * dt, se = 600 * dt;
    if (Math.abs(dy) <= sy && Math.abs(de) <= se) {
      me.yaw = m.goal.yaw; m.elev = m.goal.elev; m.goal = null;
      audio.play('pickup');
    } else {
      me.yaw = Math.atan2(Math.sin(me.yaw + clamp(dy, -sy, sy)), Math.cos(me.yaw + clamp(dy, -sy, sy)));
      m.elev += clamp(de, -se, se);
    }
  }
}

// ---- the aiming map
// Right mouse while aiming opens it (it shows what the radar does, no more). The mouse moves a cursor; a click
// lays the tube on that spot (or on a called-in target / ping when the cursor is on one) and closes it.
export const mortarMap = { open: false, cursor: [0, 0] };
const mortarMin = () => mortarRange(MORTAR.elev[1]);
// Where the tube's bearing and elevation drop the next shell (x, z).
function mortarAimPoint() {
  const b = (mortarBearing() / MILS) * Math.PI * 2, d = mortarRange(me.mortar.elev);
  return [me.p[0] + Math.sin(b) * d, me.p[2] - Math.cos(b) * d];
}
export function openMortarMap(open) {
  if (open === mortarMap.open) return;
  if (open && me.mortar?.phase !== 'aim') return;
  mortarMap.open = open;
  if (open) {
    const t = mortarInfo.target;
    mortarMap.cursor = t && performance.now() - t.at < 60000 ? [t.p[0], t.p[2]] : mortarAimPoint();
    moveMortarCursor(0, 0); // (on a small map the tube may point past its edge)
    audio.play('click');
  } else hud.mortarMap(null);
}
function mortarSnapTargets(now) {
  const list = [];
  const t = mortarInfo.target;
  if (t && now - t.at < 60000) list.push({ kind: 'target', p: t.p, name: t.name });
  for (const pg of pings) if (now - pg.at < PING.life * 1000) list.push({ kind: 'ping', p: pg.p, name: remotes.get(pg.by)?.name || '' });
  return list;
}
// The spot under the cursor: a target or ping within a few metres, else the cursor itself.
function mortarMapPick(now) {
  const [cx, cz] = mortarMap.cursor;
  const size = map().bounds.max - map().bounds.min;
  let snap = null, best = size * 0.025;
  for (const t of mortarSnapTargets(now)) {
    const d = Math.hypot(t.p[0] - cx, t.p[2] - cz);
    if (d < best) { best = d; snap = t; }
  }
  const at = snap ? [snap.p[0], snap.p[2]] : [cx, cz];
  const d = Math.hypot(at[0] - me.p[0], at[1] - me.p[2]);
  return { snap, at, d, ok: d >= mortarMin() - 0.5 && d <= MORTAR.maxRange + 0.5 };
}
export function moveMortarCursor(dx, dy) {
  // a pixel of mouse is a pixel on the map, whatever its size on screen
  const px = $('mortar-map-canvas').getBoundingClientRect().width || 600;
  const k = (map().bounds.max - map().bounds.min) / px;
  mortarMap.cursor[0] = clamp(mortarMap.cursor[0] + dx * k, map().bounds.min, map().bounds.max);
  mortarMap.cursor[1] = clamp(mortarMap.cursor[1] + dy * k, map().bounds.min, map().bounds.max);
}
export function pickMortarSpot() {
  const m = me.mortar, now = performance.now();
  if (m?.phase !== 'aim') { openMortarMap(false); return; }
  const pick = mortarMapPick(now);
  if (!pick.ok) {
    audio.play('deny');
    hud.small(pick.d < mortarMin() ? `Too close: the mortar can't hit nearer than ${Math.ceil(mortarMin())} m` : `Too far: the mortar reaches ${MORTAR.maxRange} m`, 2);
    return;
  }
  const dx = pick.at[0] - me.p[0], dz = pick.at[1] - me.p[2];
  m.goal = { yaw: Math.atan2(-dx, -dz), elev: mortarElev(Math.max(mortarMin(), Math.min(MORTAR.maxRange, pick.d))) };
  m.slewAt = now;
  openMortarMap(false);
  audio.play('click');
}
export function drawMortarMap(now, mates) {
  if (!mortarMap.open) return;
  const pick = mortarMapPick(now), i = mortarInfo.impact;
  hud.mortarMap({
    me: { p: me.p, yaw: me.yaw }, mates, min: mortarMin(), max: MORTAR.maxRange,
    cursor: pick.snap ? pick.at : mortarMap.cursor, ok: pick.ok, spread: 1 + pick.d * 0.03,
    aim: mortarAimPoint(), targets: mortarSnapTargets(now), snap: pick.snap,
    impact: i && now - i.at < 15000 ? { p: i.p, rough: !i.seen } : null,
  });
}

// Turning and tilting the tube: slow and fine with the mouse, or 0-05 / 0-10 a step with A D / W S.
export function aimMortar(dBearing, dElev) {
  const m = me.mortar;
  m.goal = null; // turning it by hand stops laying it on a map spot
  me.yaw -= (dBearing / MILS) * Math.PI * 2;
  me.yaw = Math.atan2(Math.sin(me.yaw), Math.cos(me.yaw));
  m.elev = clamp(m.elev + dElev, MORTAR.elev[0], MORTAR.elev[1]);
}

// Calling in a target (V): the spot you're looking at, for the team's mortar.
export function spotTarget() {
  if (ug.blocked()) return; // underground: no signal down there
  const o = eyePos(), d = aimDir(me.yaw, me.pitch);
  const hit = coll().raycast(o, d, 250, 'bullet');
  if (!hit) { hud.small('Look at a spot on the ground to call in a target', 2); return; }
  net.send({ t: 'spot', p: [o[0] + d[0] * hit.t, o[1] + d[1] * hit.t, o[2] + d[2] * hit.t] });
}

// Bearing (mils) and distance from the mortar to a point.
export const fromMortar = p => ({ b: bearingOf(p[0] - me.p[0], p[2] - me.p[2]), d: Math.hypot(p[0] - me.p[0], p[2] - me.p[2]) });
const turnText = mils => (Math.abs(mils) < 5 ? 'on line' : `${milsText(Math.abs(mils))} ${mils > 0 ? 'right' : 'left'}`);

// Where the last shell landed, compared to the called-in target (or just where, without one).
function impactText() {
  const i = mortarInfo.impact;
  if (!i) return '';
  const at = fromMortar(i.p), t = mortarInfo.target;
  if (!i.seen) return `Last shell: not observed — roughly ${milsText(at.b)}, ${Math.round(at.d)} m`;
  if (!t) return `Last shell: ${milsText(at.b)}, ${Math.round(at.d)} m (seen by ${esc(i.seen)})`;
  const tt = fromMortar(t.p);
  const dd = at.d - tt.d, db = ((at.b - tt.b + MILS * 1.5) % MILS) - MILS / 2;
  const range = Math.abs(dd) < 1.5 ? 'on range' : `${Math.round(Math.abs(dd))} m ${dd > 0 ? 'over' : 'short'}`;
  return `Last shell: ${range}, ${turnText(db)} of the target (seen by ${esc(i.seen)})`;
}

// The gunner's panel: bearing, elevation and its range, the firing table, the target and the last shell.
const TABLE = [750, 800, 900, 1000, 1100, 1200, 1300, 1400];
export function updateMortarHud() {
  const m = me.mortar;
  if (!m || m.phase !== 'aim' || !me.alive) { hud.mortarPanel(null); return; }
  const item = currentItem(), range = mortarRange(m.elev);
  const near = TABLE.reduce((a, b) => (Math.abs(b - m.elev) < Math.abs(a - m.elev) ? b : a));
  const rows = TABLE.map(e => `<span class="${e === near ? 'on' : ''}">${milsText(e)} <b>${Math.round(mortarRange(e))} m</b></span>`).join('');
  const t = mortarInfo.target;
  let target = '<div class="mp-dim">No target — teammates press V on a spot to call one in</div>';
  if (t) {
    const tt = fromMortar(t.p);
    const off = ((tt.b - mortarBearing() + MILS * 1.5) % MILS) - MILS / 2;
    target = `<div class="mp-target">Target from ${esc(t.name)}: <b>${milsText(tt.b)}</b>, <b>${Math.round(tt.d)} m</b>` +
      `${tt.d < mortarRange(MORTAR.elev[1]) || tt.d > MORTAR.maxRange ? ' (out of range)' : ` · turn ${turnText(off)}`}</div>`;
  }
  hud.mortarPanel(`<div class="mp-head">82-BM-37 <span>${item?.mag ?? 0} shells</span></div>` +
    `<div class="mp-row">Bearing <b>${milsText(mortarBearing())}</b></div>` +
    `<div class="mp-row">Elevation <b>${milsText(m.elev)}</b> (${Math.round(elevDeg(m.elev))}°) → <b>${Math.round(range)} m</b></div>` +
    `<div class="mp-table">${rows}</div>${target}` +
    (mortarInfo.impact ? `<div class="mp-impact">${impactText()}</div>` : '') +
    (m.goal ? '<div class="mp-target">Laying the tube...</div>' : '') +
    '<div class="mp-easy"><b>Right mouse: map</b> — click where the shell should land</div>' +
    '<div class="mp-dim">Mouse or A D: turn · Mouse or W S: elevation · Mouse1: fire · E: pack up</div>');
}

// Radar marks: the called-in target, where the last shell landed (a dashed ring when nobody saw it), and while
// aiming, live, where the tube's bearing and elevation will drop the next shell.
export function mortarRadarMarks(now) {
  const marks = [];
  const m = me.mortar;
  if (m?.phase === 'aim' && me.alive) {
    const [x, z] = mortarAimPoint();
    marks.push({ kind: 'aim', p: [x, 0, z] });
  }
  if (mortarInfo.target && now - mortarInfo.target.at < 60000) marks.push({ kind: 'target', p: mortarInfo.target.p });
  if (mortarInfo.impact && now - mortarInfo.impact.at < 15000) marks.push({ kind: 'impact', p: mortarInfo.impact.p, rough: !mortarInfo.impact.seen });
  for (const pg of pings) if (now - pg.at < PING.life * 1000) marks.push({ kind: 'ping', p: pg.p, age: (now - pg.at) / 1000 });
  return marks;
}

// Set-up mortars on the ground: ours (in front of us while aiming) and other players'. The tube shows the elevation;
// one model per degree is kept and copied.
const mortarModels = new Map();
function mortarModel(holder, deg) {
  deg = Math.round(deg);
  if (holder.userData.deg === deg) return;
  if (!mortarModels.has(deg)) mortarModels.set(deg, buildMortarSetup(deg));
  holder.clear();
  holder.add(mortarModels.get(deg).clone());
  holder.userData.deg = deg;
}
export function placeMortarModel(holder, p, yaw, elev) {
  mortarModel(holder, elevDeg(elev));
  // in front and a little to the right: the gunner sits beside the tube
  holder.position.set(p[0] - Math.sin(yaw) * 0.55 + Math.cos(yaw) * 0.4, p[1], p[2] - Math.cos(yaw) * 0.55 - Math.sin(yaw) * 0.4);
  holder.rotation.set(0, yaw, 0);
}
let ownMortar = null;
export function updateOwnMortarModel() {
  const m = me.mortar;
  if (m && !ownMortar) { ownMortar = new THREE.Group(); scene.add(ownMortar); }
  if (!ownMortar) return;
  ownMortar.visible = !!m && m.phase === 'aim';
  if (ownMortar.visible) placeMortarModel(ownMortar, me.p, me.yaw, m.elev);
}
