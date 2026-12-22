// The FPV drone in the browser: flying your own (its camera, the video feed's overlay) and drawing everyone's from the
// snapshot. main.js calls initDrone() once, onDroneSnapshot() with the snapshot's 'dn', endDrone() on 'droneEnd', the
// launch / bomb / dive / release functions from its input, and the update functions every frame.
import { DRONE, JAMMER, droneSignal } from '/shared/weapons.js';
import { PLAYER, overlapsAny } from '/shared/physics.js';
import { buildDrone } from './guns.js';
import { jammerModels } from './placeables.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, f) => a + (b - a) * f;
const angleDiff = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

// c: { me, scene, camera, hud, audio, net, fx, game, ui, keys, remotes, coll(), map(), locked() (the pointer is locked),
//      switchSlot, bestSlot, eyePos, stopEmote, renderTime }
export function initDrone(c) { ({ me, scene, camera, hud, audio, net, fx, game, ui, keys, remotes, coll, map, locked, switchSlot, bestSlot, eyePos, stopEmote, renderTime } = c); }

let me, scene, camera, hud, audio, net, fx, game, ui, keys, remotes, coll, map, locked, switchSlot, bestSlot, eyePos, stopEmote, renderTime; // from main.js, set by the init above

// ---------------------------------------------------------------- FPV drone
// Terrorists: 6 takes out the remote, Mouse1 launches the drone, and you fly it through its camera (grainy video, a
// signal bar, the battery) while you crouch with the remote and can't move or shoot. WASD flies, the mouse steers,
// Space climbs, Ctrl descends; Mouse1 drops its bomb, right mouse dives (kamikaze), E lets go (it falls); land it by
// yourself to put it back in the bag. The flight is worked out here and sent to the server (like a car's driver),
// which checks the battery, the signal and jammers, and ends it ('droneEnd'). Everyone sees and hears the drones from
// the snapshot's 'dn' list.
const DRONE_WHY = {
  signal: 'Signal lost — the drone fell', battery: 'Battery flat — the drone fell', jammer: 'The drone flew into a signal jammer and fell',
  shot: 'Your drone was shot down', blast: 'Your drone was caught in a blast', released: 'You let go of the drone — it fell',
  landed: 'The drone landed out of your reach — it\'s lost', recovered: 'The drone is back in your bag', nolaunch: 'You can\'t launch the drone now',
};
export function launchDrone(now) {
  if (me.drone || !(me.inv.drone > 0)) return;
  if (!me.onGround) { hud.small('Stand on the ground to launch the drone', 2); return; }
  const eye = eyePos(), f = [-Math.sin(me.yaw), 0, -Math.cos(me.yaw)];
  let start = [eye[0] + f[0] * 0.6, eye[1] + 0.1, eye[2] + f[2] * 0.6];
  if (coll().raycast(eye, f, 0.9, 'move')) start = [eye[0], eye[1] + 0.35, eye[2]];
  me.drone = { id: null, p: start, v: [0, 2.5, 0], yaw: me.yaw, pitch: -0.15, roll: 0, state: 'fly', bomb: DRONE.bombs, hp: DRONE.hits, hitAt: 0, until: now + DRONE.battery * 1000, t: 0, sentAt: 0, sig: 1, sigAt: 0, jam: false };
  me.inv.drone = 0;
  stopEmote();
  net.send({ t: 'drone', launch: 1, p: start.map(v => Math.round(v * 1000) / 1000), yaw: me.yaw });
  audio.play('dronestart', start);
}
export function endDrone(why) {
  if (!me.drone) return;
  me.drone = null;
  droneOverlay().el.style.display = 'none';
  if (why && DRONE_WHY[why]) hud.small(DRONE_WHY[why], 3);
  if (me.alive) switchSlot(why === 'recovered' ? 'drone' : bestSlot(), true);
}
export function droneBomb() {
  const d = me.drone;
  if (!d || d.state !== 'fly') return;
  if (!d.bomb) { hud.small('No bombs left: dive into them (right mouse), or fly back and land by yourself', 2.5); return; }
  d.bomb--;
  net.send({ t: 'drone', drop: 1, p: d.p });
}
export function droneDive() {
  const d = me.drone;
  if (!d || d.state !== 'fly') return;
  d.state = 'dive';
  net.send({ t: 'drone', dive: 1, p: d.p });
}
export function releaseDrone() {
  if (!me.drone) return;
  net.send({ t: 'drone', release: 1 });
  endDrone('released');
}

export function updateDroneFlight(dt, now) {
  const d = me.drone;
  me.crouch = true;
  me.v = [0, 0, 0];
  d.t += dt;
  if (d.state !== 'fly' && d.state !== 'dive') return;
  const free = !ui.chat && locked() && game.phase !== 'freeze';
  const fw = free ? (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0) : 0;
  const st = free ? (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0) : 0;
  const up = free ? (keys.has('Space') ? 1 : 0) - (keys.has('ControlLeft') || keys.has('ControlRight') ? 1 : 0) : 0;
  if (d.state === 'fly') {
    const sy = Math.sin(d.yaw), cy = Math.cos(d.yaw), n = Math.hypot(fw, st) || 1;
    const tx = ((-sy * fw + cy * st) / n) * DRONE.speed, tz = ((-cy * fw - sy * st) / n) * DRONE.speed, ty = up * DRONE.climb;
    const k = Math.min(1, dt * 3.2); // it takes a moment to speed up and to stop
    d.v[0] += (tx - d.v[0]) * k; d.v[1] += (ty - d.v[1]) * k; d.v[2] += (tz - d.v[2]) * k;
    d.roll += (-st * 0.25 - d.roll) * Math.min(1, dt * 5);
  } else {
    const cp = Math.cos(d.pitch), sp = Math.min(DRONE.dive, Math.hypot(...d.v) + 30 * dt);
    d.v = [-Math.sin(d.yaw) * cp * sp, Math.sin(d.pitch) * sp, -Math.cos(d.yaw) * cp * sp];
  }
  // fly into the world's boxes (a small box round its middle): stop there; in a dive, that's the impact
  const boxes = coll().move(null, d.p, 4);
  let hit = false, landed = false;
  for (const ax of [0, 1, 2]) {
    const step = d.v[ax] * dt;
    if (!step) continue;
    d.p[ax] += step;
    if (overlapsAny(boxes, d.p[0], d.p[1] - 0.1, d.p[2], 0.22, 0.2)) {
      d.p[ax] -= step;
      if (ax === 1 && d.v[1] < -0.5 && d.state === 'fly' && d.t > 1 && Math.hypot(d.v[0], d.v[2]) < 3) landed = true;
      d.v[ax] = 0;
      hit = true;
    }
  }
  const b = map().bounds;
  d.p[0] = clamp(d.p[0], b.min, b.max); d.p[2] = clamp(d.p[2], b.min, b.max); d.p[1] = Math.min(d.p[1], 30);
  if (d.state === 'dive') {
    for (const r of remotes.values()) {
      if (r.alive && Math.hypot(r.p[0] - d.p[0], r.p[2] - d.p[2]) < 0.6 && d.p[1] > r.p[1] - 0.2 && d.p[1] < r.p[1] + 1.9) hit = true;
    }
    if (hit) { net.send({ t: 'drone', p: d.p, boom: d.p }); d.state = 'gone'; return; }
  }
  if (landed) { net.send({ t: 'drone', p: d.p, land: 1 }); d.state = 'gone'; return; }
  if (now - d.sentAt > 30) {
    d.sentAt = now;
    const r3 = v => Math.round(v * 1000) / 1000;
    net.send({ t: 'drone', p: d.p.map(r3), yaw: r3(d.yaw), pitch: r3(d.pitch) });
  }
  // the signal, as the server works it out (shown as bars and as noise in the picture)
  if (now - d.sigAt > 100) {
    d.sigAt = now;
    const eye = [me.p[0], me.p[1] + PLAYER.crouchEye, me.p[2]], to = [d.p[0] - eye[0], d.p[1] - eye[1], d.p[2] - eye[2]], dist = Math.hypot(...to) || 1;
    d.sig = droneSignal(dist, !!coll().raycast(eye, to.map(v => v / dist), dist, 'solid'));
    d.jam = [...jammerModels.values()].some(e => Math.hypot(d.p[0] - e.p[0], d.p[1] - e.p[1], d.p[2] - e.p[2]) < JAMMER.radius);
  }
}

export function droneCamera() {
  const d = me.drone;
  camera.position.set(d.p[0], d.p[1], d.p[2]);
  camera.rotation.set(d.pitch, d.yaw, d.roll);
}

// The video feed's look: noise (more as the signal weakens), scan lines and a dark edge, and the pilot's readouts.
let droneHud = null;
function droneOverlay() {
  if (droneHud) return droneHud;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d'), img = g.createImageData(128, 128);
  for (let i = 0; i < 128 * 128; i++) { const v = Math.random() * 255; img.data.set([v, v, v, Math.random() < 0.55 ? 90 : 0], i * 4); }
  g.putImageData(img, 0, 0);
  const el = document.createElement('div');
  el.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:4;display:none;font:bold 15px Consolas,monospace;color:#d8f0d0;text-shadow:0 0 3px #000';
  const noise = document.createElement('div');
  noise.style.cssText = `position:absolute;inset:0;background:url(${c.toDataURL()});image-rendering:pixelated;opacity:0.2`;
  const tint = document.createElement('div');
  tint.style.cssText = 'position:absolute;inset:0;background:repeating-linear-gradient(0deg,rgba(0,0,0,0.16) 0 2px,transparent 2px 4px),radial-gradient(ellipse at center,transparent 55%,rgba(0,0,0,0.65) 100%)';
  const tl = document.createElement('div');
  tl.style.cssText = 'position:absolute;left:24px;bottom:150px';
  const tr = document.createElement('div');
  tr.style.cssText = 'position:absolute;right:24px;top:24px;text-align:right';
  const mid = document.createElement('div');
  mid.style.cssText = 'position:absolute;left:0;right:0;top:46%;text-align:center;font-size:28px;color:#ffd030;display:none';
  const help = document.createElement('div');
  help.style.cssText = 'position:absolute;left:0;right:0;bottom:120px;text-align:center;font-size:13px;opacity:0.85';
  help.textContent = 'WASD fly · mouse steer · Space up · Ctrl down · Mouse1 drop the bomb · right mouse dive · E let go · land by yourself to pack it up';
  el.append(noise, tint, tl, tr, mid, help);
  document.body.appendChild(el);
  return (droneHud = { el, noise, tl, tr, mid, at: 0 });
}
export function updateDroneHud(now) {
  const d = me.drone;
  if (!d) return;
  const o = droneOverlay();
  o.el.style.display = '';
  o.noise.style.backgroundPosition = `${(Math.random() * 128) | 0}px ${(Math.random() * 128) | 0}px`;
  const hit = now - (d.hitAt || 0) < 250; // just hit: the picture breaks up for a moment
  o.noise.style.opacity = d.jam || hit ? 0.85 : (0.14 + (1 - d.sig) * 0.6).toFixed(2);
  if (now - o.at < 100 && !hit) return;
  o.at = now;
  const bars = d.jam ? 0 : Math.ceil(d.sig * 5), left = Math.max(0, (d.until - now) / 1000), hp = d.hp ?? DRONE.hits;
  const ground = coll().raycast(d.p, [0, -1, 0], 60, 'move');
  o.tl.innerHTML = `<span style="color:#ff4a3a">●</span> REC<br>SIG ${'▮'.repeat(bars)}${'▯'.repeat(5 - bars)}<br>BAT ${Math.round((left / DRONE.battery) * 100)}% (${Math.ceil(left)} s)` +
    `<br><span style="color:${hp < DRONE.hits ? '#ff7a4a' : 'inherit'}">HULL ${'▮'.repeat(hp)}${'▯'.repeat(DRONE.hits - hp)}</span>`;
  o.tr.innerHTML = `${d.bomb ? `BOMBS ${d.bomb}` : 'NO BOMBS'}<br>ALT ${ground ? ground.t.toFixed(1) : '--'} m${d.state === 'dive' ? '<br><span style="color:#ff4a3a">DIVE</span>' : ''}`;
  o.mid.style.display = d.jam || d.sig < 0.25 || left < 6 ? '' : 'none';
  o.mid.textContent = d.jam ? 'SIGNAL JAMMED' : d.sig < 0.25 ? 'WEAK SIGNAL — TURN BACK' : 'BATTERY LOW';
}

// Everyone's drones from the snapshot: drawn where they fly (a moment in the past, like the players), props
// spinning, buzzing; your own isn't drawn while you fly it (you're its camera).
const droneModels = new Map(); // id -> { obj, buf, owner, state, bomb }
export function onDroneSnapshot(list, time) {
  const seen = new Set();
  for (const [id, owner, x, y, z, yaw, state, bomb, hp = DRONE.hits] of list || []) {
    seen.add(id);
    let e = droneModels.get(id);
    if (!e) {
      e = { obj: buildDrone(), buf: [], smokeAt: 0 };
      scene.add(e.obj);
      droneModels.set(id, e);
    }
    Object.assign(e, { owner, state, bomb, hp });
    if (owner === me.id && me.drone) me.drone.hp = hp;
    e.buf.push({ t: time, p: [x, y, z], yaw });
    if (e.buf.length > 20) e.buf.shift();
  }
  for (const [id, e] of droneModels) if (!seen.has(id)) { scene.remove(e.obj); audio.buzz(id, null); droneModels.delete(id); }
}
export function clearDroneModels() { onDroneSnapshot([], 0); }
export function updateDroneModels(dt, now) {
  const rt = renderTime();
  for (const [id, e] of droneModels) {
    const own = e.owner === me.id && me.drone;
    let p, yaw;
    if (own) { p = me.drone.p; yaw = me.drone.yaw; } else {
      const b = e.buf;
      let a = b[0], n = b[b.length - 1], f = 0;
      if (rt <= a.t) n = a;
      else if (rt >= n.t) a = n;
      else for (let i = b.length - 1; i > 0; i--) if (b[i - 1].t <= rt && rt <= b[i].t) { a = b[i - 1]; n = b[i]; f = (rt - a.t) / (n.t - a.t || 1); break; }
      p = [lerp(a.p[0], n.p[0], f), lerp(a.p[1], n.p[1], f), lerp(a.p[2], n.p[2], f)];
      yaw = a.yaw + angleDiff(a.yaw, n.yaw) * f;
    }
    e.obj.visible = !own;
    e.obj.position.set(p[0], p[1], p[2]);
    e.obj.rotation.set(e.state === 1 ? -0.5 : 0, yaw, e.state === 2 ? now * 0.01 : 0);
    if (e.state !== 2) for (const pr of e.obj.userData.props) pr.rotation.y += dt * 90;
    e.obj.userData.bomb.visible = !!e.bomb;
    e.obj.userData.led.visible = Math.floor(now / 250) % 2 === 0;
    // hit but still flying: it trails smoke, thicker the closer it is to coming down
    if (e.hp < DRONE.hits && e.state !== 2 && now - e.smokeAt > 280 - (DRONE.hits - e.hp) * 60) {
      e.smokeAt = now;
      fx.puff(p, 0x2e2c2a, 0.5 + (DRONE.hits - e.hp) * 0.2, 1.1, 0.25);
    }
    audio.buzz(id, e.state === 2 ? null : p, e.state === 1);
  }
}
