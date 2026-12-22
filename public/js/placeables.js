// Mines, signal jammers and satchel charges in the browser: laying / placing / throwing them, the models of the ones
// down (from the server's 'mines', 'jammers' and 'satchels' messages), their lights and sounds, and which enemy one is
// close enough to defuse. main.js calls initPlaceables() once, the sync/clear functions from its messages and loadMap,
// and the update functions every frame.
import * as THREE from 'three';
import { MINE, JAMMER, SATCHEL } from '/shared/weapons.js';
import { buildPlacedMine, buildPlacedJammer, buildPlacedSatchel } from './guns.js';

// c: { me, scene, camera, hud, audio, net, cars, trk, coll(), switchSlot, bestSlot, weaponOf, eyePos, aimDir, isDM }
export function initPlaceables(c) { ({ me, scene, camera, hud, audio, net, cars, trk, coll, switchSlot, bestSlot, weaponOf, eyePos, aimDir, isDM } = c); }

let me, scene, camera, hud, audio, net, cars, trk, coll, switchSlot, bestSlot, weaponOf, eyePos, aimDir, isDM; // from main.js, set by the init above

// ---------------------------------------------------------------- mines
// Laying (Mouse1 with a mine in hand: on the floor a step in front of you), showing the ones down (your team's
// always, with a green ring; an enemy's only within MINE.seen metres), and defusing an enemy's (hold E nearby).
// The server owns them: 'mines' messages carry the list; it sets them off (see updateMines in server.js).
export function layMine(k, now) {
  if (!me.onGround) return;
  const fx_ = -Math.sin(me.yaw), fz = -Math.cos(me.yaw);
  const from = [me.p[0], me.p[1] + 0.3, me.p[2]];
  if (coll().raycast(from, [fx_, 0, fz], 1.1, 'move')) { hud.small('No room to lay a mine here', 2); return; }
  const at = [me.p[0] + fx_ * 0.9, me.p[1] + 0.3, me.p[2] + fz * 0.9];
  const floor = coll().raycast(at, [0, -1, 0], 1.2, 'solid');
  if (!floor) { hud.small('Lay the mine on the ground', 2); return; }
  net.send({ t: 'mine', k, p: [at[0], at[1] - floor.t, at[2]], yaw: me.yaw });
  audio.play('plant');
  me.inv[k]--;
  me.nextShot = now + 1000;
  if (me.inv[k] <= 0) switchSlot(bestSlot(), true);
}

export const mineModels = new Map(); // id -> { obj, m }
const mineFriendly = m => m.owner === me.id || (!isDM() && m.team === me.team);
export function clearMineModels() {
  for (const { obj } of mineModels.values()) scene.remove(obj);
  mineModels.clear();
}
const mineModelOf = {}, mineRing = {};
export function syncMines(list) {
  const seen = new Set();
  for (const [id, k, tc, x, y, z, yaw, owner, armed] of list) {
    seen.add(id);
    let e = mineModels.get(id);
    if (!e) {
      // a copy of one model per kind, and one ring for all (each mine used to build its own, never freed)
      const obj = (mineModelOf[k] ||= buildPlacedMine(k, MINE.mon50.wire, MINE.mon50.wireHalf)).clone();
      const ring = new THREE.Mesh(mineRing.geo ||= new THREE.RingGeometry(0.22, 0.28, 24).rotateX(-Math.PI / 2), mineRing.mat ||= new THREE.MeshBasicMaterial({ color: 0x50ff70, transparent: true, opacity: 0.7, depthWrite: false }));
      ring.position.y = 0.02;
      obj.add(ring);
      obj.userData.ring = ring;
      obj.position.set(x, y, z);
      obj.rotation.y = yaw;
      scene.add(obj);
      e = { obj };
      mineModels.set(id, e);
    }
    e.m = { id, k, team: tc === 1 ? 'T' : 'CT', p: [x, y, z], yaw, owner, armed };
  }
  for (const [id, e] of mineModels) if (!seen.has(id)) { scene.remove(e.obj); mineModels.delete(id); }
}
// Per frame: which mines we can see from where we are (or from whoever we're watching).
export function updateMineModels() {
  const eye = camera.position;
  for (const { obj, m } of mineModels.values()) {
    const friendly = mineFriendly(m);
    // (a MON-50 shows when you get near the mine or its tripwire)
    const near = (x, z) => Math.hypot(eye.x - x, eye.y - m.p[1], eye.z - z) < MINE.seen + 1;
    const W = MINE.mon50, wx = m.p[0] - Math.sin(m.yaw) * W.wire, wz = m.p[2] - Math.cos(m.yaw) * W.wire;
    obj.visible = friendly || near(m.p[0], m.p[2]) || (m.k === 'mon50' && near(wx, wz));
    obj.userData.ring.visible = friendly;
  }
}
// An enemy mine close enough to defuse (E).
export function mineToDefuse() {
  if (!me.alive) return null;
  let best = null, bd = 1.4;
  for (const { m } of mineModels.values()) {
    if (mineFriendly(m)) continue;
    const d = Math.hypot(me.p[0] - m.p[0], me.p[1] - m.p[1], me.p[2] - m.p[2]);
    if (d < bd) { bd = d; best = m; }
  }
  return best;
}

// ---- Signal jammer (Terrorists): 6 takes it out, Mouse1 puts it down a step in front of you (like a mine). The server
// keeps the list ('jammers' messages: [id, team, x, y, z, yaw]); everyone sees it, its light blinks and it hums. A CT
// within JAMMER.radius of one has static on the radar and can't call in targets or ping (the server says no too).
export function placeJammer(now) {
  if (!me.onGround) return;
  const fx_ = -Math.sin(me.yaw), fz = -Math.cos(me.yaw);
  const clear = !coll().raycast([me.p[0], me.p[1] + 0.3, me.p[2]], [fx_, 0, fz], 1.0, 'move');
  const at = clear ? [me.p[0] + fx_ * 0.7, me.p[1] + 0.3, me.p[2] + fz * 0.7] : [me.p[0], me.p[1] + 0.3, me.p[2]];
  const floor = coll().raycast(at, [0, -1, 0], 1.2, 'solid');
  if (!floor) { hud.small('Put the jammer down on the ground', 2); return; }
  net.send({ t: 'jammer', p: [at[0], at[1] - floor.t, at[2]], yaw: me.yaw });
  audio.play('plant');
  me.inv.jammer--;
  me.nextShot = now + 1000;
  if (me.inv.jammer <= 0) switchSlot(bestSlot(), true);
}
export const jammerModels = new Map(); // id -> { obj, p }
let jammerModel = null;
export function syncJammers(list) {
  const seen = new Set();
  for (const [id, , x, y, z, yaw] of list) {
    seen.add(id);
    if (jammerModels.has(id)) continue;
    const obj = (jammerModel ||= buildPlacedJammer()).clone();
    obj.position.set(x, y, z);
    obj.rotation.y = yaw;
    scene.add(obj);
    jammerModels.set(id, { obj, led: obj.getObjectByName('led'), p: [x, y, z], hum: [x, y + 0.3, z] });
  }
  for (const [id, e] of jammerModels) if (!seen.has(id)) { scene.remove(e.obj); audio.hum(id, null); jammerModels.delete(id); }
}
export function clearJammerModels() { syncJammers([]); }
// Per frame: the blinking light and the hum.
export function updateJammers(now) {
  const on = Math.floor(now / 450) % 3 === 0;
  for (const [id, e] of jammerModels) {
    e.led.visible = on;
    audio.hum(id, e.hum);
  }
}
export function jammedHere() {
  if (!me.alive || (me.team !== 'CT' && !(me.team === 'T' && trk.on()))) return false; // (phone tracker: a jammer cuts the Ts' phones too)
  for (const e of jammerModels.values()) if (Math.hypot(me.p[0] - e.p[0], me.p[1] - e.p[1], me.p[2] - e.p[2]) < JAMMER.radius) return true;
  return false;
}
export const JAM_HINT = 'Radar jammed — a signal jammer is near (listen for the hum and shoot it)';

// ---------------------------------------------------------------- satchel charge
// Mouse1 throws it (the server flies it and sticks it to what it hits, see onSatchel in server.js); from then on 6
// gives the phone, and Mouse1 with the phone sets off all of ours. Everyone sees them (a red light blinking, a quiet
// chirp); an enemy's can be defused with E. On a car the model rides on the car's own model.
export const satchelModels = new Map(); // id -> { obj, s }
let satchelThrownAt = -1e9;
// Our own, set off-able: thrown in this life (or just thrown and still flying).
export const phoneLive = () => me.alive && (performance.now() - satchelThrownAt < 3000 || [...satchelModels.values()].some(({ s }) => s.owner === me.id && s.seq === me.spawnSeq));
export function throwSatchel(now) {
  if (!(me.inv.satchel > 0)) return;
  const o = eyePos(), d = aimDir(me.yaw, me.pitch + 0.08);
  const k = coll().raycast(o, d, 0.6, 'move') ? 0 : 0.4;
  const v = [d[0] * SATCHEL.throw + me.v[0] * 0.5, d[1] * SATCHEL.throw + 1 + me.v[1] * 0.3, d[2] * SATCHEL.throw + me.v[2] * 0.5];
  net.send({ t: 'satchel', o: [o[0] + d[0] * k, o[1] + d[1] * k - 0.1, o[2] + d[2] * k], v });
  audio.play('throw');
  me.inv.satchel--;
  me.nextShot = now + 600;
  me.swing = 1;
  me.swingAlt = false;
  satchelThrownAt = now;
  switchSlot('phone', true);
}
export function detonateSatchels(now) {
  net.send({ t: 'satchel', det: 1 });
  audio.play('click');
  me.nextShot = now + 500;
  me.kick = 0.3;
}
export function clearSatchelModels() {
  for (const { obj } of satchelModels.values()) obj.parent?.remove(obj);
  satchelModels.clear();
}
const _up = new THREE.Vector3(0, 1, 0), _sn = new THREE.Vector3();
export function syncSatchels(list) {
  const seen = new Set();
  for (const [id, tc, owner, seq, x, y, z, nx, ny, nz, car] of list) {
    seen.add(id);
    let e = satchelModels.get(id);
    if (!e) {
      const obj = (syncSatchels.model ||= buildPlacedSatchel()).clone();
      obj.userData.led = obj.children[1];
      obj.position.set(x, y, z);
      obj.quaternion.setFromUnitVectors(_up, _sn.set(nx, ny, nz).normalize());
      (car >= 0 && cars.get(car) ? cars.get(car).model : scene).add(obj);
      e = { obj };
      satchelModels.set(id, e);
    }
    e.s = { id, team: tc === 1 ? 'T' : 'CT', owner, seq, local: [x, y, z], car };
  }
  for (const [id, e] of satchelModels) if (!seen.has(id)) { e.obj.parent?.remove(e.obj); satchelModels.delete(id); }
  if (!weaponOf(me.slot) && me.alive) switchSlot(bestSlot(), true);
}
// Where one is now (in the world, also when it rides on a car).
const _sw = new THREE.Vector3();
const satchelPos = e => { e.obj.getWorldPosition(_sw); return [_sw.x, _sw.y, _sw.z]; };
// Per frame: the red light blinks, and now and then a quiet chirp.
export function updateSatchelModels(now) {
  for (const e of satchelModels.values()) {
    const ph = (now / 1000 + e.s.id * 0.37) % 1.2;
    e.obj.userData.led.visible = ph < 0.15;
    if (ph < 0.15 && !e.chirped) { e.chirped = true; if ((now / 1200 + e.s.id) % 2 < 1) audio.play('satbeep', satchelPos(e)); }
    else if (ph >= 0.15) e.chirped = false;
  }
}
// An enemy satchel close enough to defuse (E).
export function satchelToDefuse() {
  if (!me.alive) return null;
  const chest = [me.p[0], me.p[1] + 1, me.p[2]];
  let best = null, bd = SATCHEL.reach;
  for (const e of satchelModels.values()) {
    if (isDM() ? e.s.owner === me.id : e.s.team === me.team) continue;
    const p = satchelPos(e), d = Math.hypot(chest[0] - p[0], chest[1] - p[1], chest[2] - p[2]);
    if (d < bd) { bd = d; best = e; }
  }
  return best;
}
// A thrown one in the air: the bag flying along its arc for ms (then the stuck one arrives in a 'satchels' message).
export const satchelFlights = [];
export function updateSatchelFlights(now) {
  for (let i = satchelFlights.length - 1; i >= 0; i--) {
    const f = satchelFlights[i], t = (now - f.at) / 1000;
    if (t * 1000 >= f.ms) { scene.remove(f.obj); satchelFlights.splice(i, 1); continue; }
    f.obj.position.set(f.o[0] + f.v[0] * t, f.o[1] + f.v[1] * t - 7.5 * t * t, f.o[2] + f.v[2] * t); // (NADE gravity 15)
    f.obj.rotation.x += 0.2;
  }
}
