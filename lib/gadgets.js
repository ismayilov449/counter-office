// Gadgets on the server: anti-personnel mines, satchel charges, signal jammers and FPV drones (rules in
// shared/weapons.js). The lists live in game.mines / game.satchels / game.jammers / game.drones; server.js calls in
// for the messages ('mine', 'jammer', 'satchel', 'drone'), the tick, shots and blasts, and the snapshot.
import { MINES, MINE, JAMMER, REAL, SATCHEL, DRONE, WEAPONS, droneSignal } from '../shared/weapons.js';
import { NADE, rayAABB, simulateNade } from '../shared/physics.js';
import { doorReach } from '../shared/doors.js';
import { CCTV } from '../shared/gadgets.js';
import { dist3, r2 } from '../shared/util.js';

const isNum = v => typeof v === 'number' && Number.isFinite(v);
const vec3 = a => (Array.isArray(a) && a.length === 3 && a.every(isNum) ? a : null);

// api: { game, players, cfg, map(), world(), now, send, broadcast, notify, sendMe, isDM, isGG, busy, inTeam, mates,
//   other, eyeOf, carOf, applyDamage, lineOfSight, hurtHostage, damageCar, blastMap, breakGlass, blowDoor, blastCams,
//   disguise, elevator, heli, tracker }
export function createGadgets(api) {
  const { game, players, cfg: CFG, now, send, broadcast, notify, sendMe, isDM, isGG, busy, inTeam, mates, other, eyeOf, carOf,
    applyDamage, lineOfSight, hurtHostage, damageCar, blastMap, breakGlass, blowDoor, blastCams, disguise, elevator, heli, tracker } = api;

  // ---- Anti-personnel mines (see MINE in shared/weapons.js). A mine belongs to its owner's team (in Deathmatch only
  // to its owner): those never set it off and always see it; enemies see it only up close (the clients do that).
  const mineFriend = (mine, q) => (isDM() ? q.id === mine.owner : q.team === mine.team);

  function sendMines(to = null) {
    const list = game.mines.map(m => [m.id, m.k, m.team === 'T' ? 1 : 2, ...m.p.map(r2), r2(m.yaw), m.owner, m.armAt <= now() ? 1 : 0]);
    if (to) send(to, { t: 'mines', list });
    else broadcast({ t: 'mines', list });
  }

  function clearMines() {
    clearJammers();
    clearSatchels();
    clearDrones();
    if (!game.mines?.length) return;
    game.mines = [];
    sendMines();
  }

  // Laying a mine: on the floor within reach in front of you, not on top of another one.
  function onMine(p, m) {
    const t = now(), k = MINES.includes(m.k) ? m.k : null, pos = vec3(m.p);
    if (!k || !pos || !isNum(m.yaw) || !p.alive || p.inv[k] <= 0 || game.phase === 'freeze' || game.phase === 'end' || busy(p)) return;
    if (Math.hypot(pos[0] - p.p[0], pos[2] - p.p[2]) > 2.5 || Math.abs(pos[1] - p.p[1]) > 1.5) return;
    const floor = api.world().raycast([pos[0], pos[1] + 0.4, pos[2]], [0, -1, 0], 1, 'solid');
    if (!floor || floor.t < 0.01) return send(p, { t: 'msg', text: 'Lay the mine on the ground.' }); // (t = 0: inside something)
    pos[1] = pos[1] + 0.4 - floor.t;
    if (game.mines.some(x => dist3(x.p, pos) < 0.8)) return send(p, { t: 'msg', text: 'There is a mine there already.' });
    p.inv[k]--;
    p.protectUntil = 0;
    const own = game.mines.filter(x => x.owner === p.id);
    if (own.length >= MINE.perPlayer) game.mines.splice(game.mines.indexOf(own[0]), 1);
    game.mines.push({ id: game.nextMineId++, k, team: p.team, owner: p.id, p: pos, yaw: m.yaw, armAt: t + MINE.arm * 1000 });
    setTimeout(sendMines, MINE.arm * 1000 + 50);
    sendMe(p);
    sendMines();
  }

  // Each tick: an enemy stepping on a PMN, or walking into a MON-50's tripwire, sets it off.
  function updateMines(t) {
    for (const mine of [...game.mines]) {
      if (mine.armAt > t || !game.mines.includes(mine)) continue;
      for (const q of players.values()) {
        if (!q.alive || !inTeam(q) || mineFriend(mine, q)) continue;
        const dy = q.p[1] - mine.p[1];
        if (mine.k === 'pmn') {
          if (dy > -0.3 && dy < 0.5 && Math.hypot(q.p[0] - mine.p[0], q.p[2] - mine.p[2]) < MINE.pmn.trigger) { detonateMine(mine, q); break; }
        } else {
          const W = MINE.mon50, fx = -Math.sin(mine.yaw), fz = -Math.cos(mine.yaw);
          const cx = mine.p[0] + fx * W.wire, cz = mine.p[2] + fz * W.wire;
          // distance from the feet to the wire (a segment across the mine's front)
          const s = Math.max(-W.wireHalf, Math.min(W.wireHalf, (q.p[0] - cx) * -fz + (q.p[2] - cz) * fx));
          const wx = cx - fz * s, wz = cz + fx * s;
          if (dy > -0.4 && dy < 0.6 && Math.hypot(q.p[0] - wx, q.p[2] - wz) < 0.35) { detonateMine(mine, q); break; }
        }
      }
    }
  }

  function detonateMine(mine, stepper = null) {
    const i = game.mines.indexOf(mine);
    if (i < 0) return;
    game.mines.splice(i, 1);
    sendMines();
    const owner = players.get(mine.owner) || null;
    const at = [mine.p[0], mine.p[1] + 0.15, mine.p[2]];
    const fwd = [-Math.sin(mine.yaw), 0, -Math.cos(mine.yaw)];
    broadcast({ t: 'boom', p: at.map(r2), k: mine.k, d: [r2(fwd[0]), r2(fwd[2])] });
    blastMap(at, mine.k);
    const hurts = q => q.alive && inTeam(q) && (!mineFriend(mine, q) || (CFG.friendlyFire && q.id !== mine.owner));
    if (mine.k === 'pmn') {
      const P = MINE.pmn;
      if (stepper) applyDamage(stepper, owner, P.damage, 'legs', 'pmn', 1, null, [mine.p[0], mine.p[1] - 0.5, mine.p[2]]);
      for (const q of players.values()) {
        if (q === stepper || !hurts(q)) continue;
        const chest = [q.p[0], q.p[1] + 1.1, q.p[2]], d = dist3(at, chest);
        if (d < P.splash && lineOfSight(at, chest)) applyDamage(q, owner, P.splashDamage * (1 - d / P.splash), 'he', 'pmn', 1, null, at);
      }
    } else {
      // a fan of fragments forward, and a small blast behind
      const W = MINE.mon50, o = [mine.p[0], mine.p[1] + 0.3, mine.p[2]];
      for (const q of players.values()) {
        if (!hurts(q)) continue;
        const chest = [q.p[0], q.p[1] + 1.0, q.p[2]], d = dist3(o, chest);
        const h = Math.hypot(chest[0] - o[0], chest[2] - o[2]) || 1;
        const ahead = ((chest[0] - o[0]) * fwd[0] + (chest[2] - o[2]) * fwd[2]) / h;
        let dmg = 0;
        if (ahead > Math.cos(W.cone) && d < W.range) dmg = W.damage * (1 - d / W.range);
        else if (d < W.back) dmg = W.backDamage * (1 - d / W.back);
        if (dmg > 0 && lineOfSight(o, chest)) applyDamage(q, owner, dmg, 'he', 'mon50', 1, null, o);
      }
      breakGlass(api.world().intactGlass.filter(g => {
        const c = [(g.min[0] + g.max[0]) / 2, (g.min[1] + g.max[1]) / 2, (g.min[2] + g.max[2]) / 2], d = dist3(o, c);
        return d < W.range * 0.6 && ((c[0] - o[0]) * fwd[0] + (c[2] - o[2]) * fwd[2]) / (d || 1) > Math.cos(W.cone);
      }).map(g => g.id));
    }
    chainMines(at, MINE.chain);
    blastJammers(at, 3);
    blastDrones(at, 3);
  }

  // Mines near an explosion go off too (a moment later, one after another).
  function chainMines(at, r) {
    for (const mine of game.mines.filter(x => dist3(x.p, at) < r)) setTimeout(() => detonateMine(mine), 120 + Math.random() * 200);
    for (const s of game.satchels.filter(x => dist3(x.p, at) < Math.max(r, SATCHEL.chain))) setTimeout(() => explodeSatchel(s), 150 + Math.random() * 200);
  }

  // ---- Satchel charge (see SATCHEL in shared/weapons.js). Thrown, it flies until it hits something and sticks there
  // (on a car: in the car's own frame, so it rides along). Its owner's phone sets it off, in the same life only.
  // Everyone sees it (it blinks); its owner's team (in Deathmatch only its owner) can't defuse it.
  const satchelFriend = (s, q) => (isDM() ? q.id === s.owner : q.team === s.team);
  // A car's frame: its position and yaw (a model turned by yaw about y, like the clients draw it).
  const toCar = (c, v) => { const dx = v[0] - c.p[0], dz = v[2] - c.p[2], cs = Math.cos(c.yaw), sn = Math.sin(c.yaw); return [dx * cs - dz * sn, v[1] - c.p[1], dx * sn + dz * cs]; };
  const fromCar = (c, l) => { const cs = Math.cos(c.yaw), sn = Math.sin(c.yaw); return [c.p[0] + l[0] * cs + l[2] * sn, c.p[1] + l[1], c.p[2] - l[0] * sn + l[2] * cs]; };

  // A row: [id, team (1 T, 2 CT), owner, owner's life (spawnSeq), x, y, z, normal x, y, z, car or -1] — on a car the
  // position and the normal are in the car's frame.
  function sendSatchels(to = null) {
    const list = game.satchels.map(s => [s.id, s.team === 'T' ? 1 : 2, s.owner, s.seq, ...(s.car != null ? s.local : s.p).map(r2), ...(s.car != null ? s.ln : s.n).map(r2), s.car ?? -1]);
    if (to) send(to, { t: 'satchels', list });
    else broadcast({ t: 'satchels', list });
  }

  function clearSatchels() {
    if (!game.satchels?.length) return;
    game.satchels = [];
    sendSatchels();
  }

  // Mouse1 with the satchel: thrown from o at v (m.o, m.v); with the phone (m.det): set off all of ours.
  function onSatchel(p, m) {
    if (!p.alive || !inTeam(p) || busy(p)) return;
    if (m.det) {
      const mine = game.satchels.filter(s => s.owner === p.id && s.seq === p.spawnSeq);
      for (const s of mine) explodeSatchel(s);
      return;
    }
    if (!(p.inv.satchel > 0) || game.phase === 'freeze' || game.phase === 'end') return;
    const o = vec3(m.o), v = vec3(m.v);
    if (!o || !v || Math.hypot(...v) > SATCHEL.throw + 8 || dist3(o, eyeOf(p)) > 2.5) return;
    p.inv.satchel--;
    p.protectUntil = 0;
    disguise.reveal(p, 'nade'); // Disguise: so does throwing a satchel charge
    sendMe(p);
    // Fly it (gravity, no bounce) until it hits a wall, a door, the floor or a car body; windows it crosses break.
    const ownCar = p.heli ? 'heli' : carOf(p)?.id ?? null, dt = NADE.dt, pos = o.slice(), vel = v.slice();
    let hit = null, steps = 0;
    for (; steps < 240 && !hit; steps++) {
      vel[1] -= NADE.gravity * dt;
      const seg = vel.map(c => c * dt), len = Math.hypot(...seg), dir = seg.map(c => c / len);
      const h = api.world().raycast(pos, dir, len, 'bullet', ownCar);
      for (const g of api.world().intactGlass) if (rayAABB(pos, dir, g.min, g.max, h ? h.t : len)) breakGlass([g.id]);
      if (h) hit = { at: pos.map((c, k) => c + dir[k] * Math.max(0, h.t - 0.03)), n: h.n, box: h.box };
      else for (let k = 0; k < 3; k++) pos[k] += seg[k];
    }
    if (!hit) return; // (flew off the map)
    const flight = steps * dt * 1000, round = game.round, seq = p.spawnSeq;
    broadcast({ t: 'satchelThrow', o: o.map(r2), v: v.map(r2), at: hit.at.map(r2), ms: Math.round(flight) });
    setTimeout(() => {
      if (game.round !== round) return;
      const s = { id: game.nextMineId++, owner: p.id, seq, team: p.team, p: hit.at, n: hit.n, car: null };
      const car = hit.box.car != null ? api.world().cars[hit.box.car] : null;
      if (car && !car.wrecked) {
        s.car = hit.box.car;
        s.local = toCar(car, hit.at);
        s.ln = toCar({ p: [0, 0, 0], yaw: car.yaw }, hit.n);
      }
      if (api.map().elevator) elevator.stick(s, hit, flight); // elevator: stuck to the cabin, it rides along
      const own = game.satchels.filter(x => x.owner === p.id);
      if (own.length >= SATCHEL.perPlayer) game.satchels.splice(game.satchels.indexOf(own[0]), 1);
      game.satchels.push(s);
      sendSatchels();
    }, flight);
  }

  // Each tick: the ones on a car move with it.
  function updateSatchels() {
    for (const s of game.satchels) if (s.car != null && api.world().cars[s.car]) s.p = fromCar(api.world().cars[s.car], s.local);
  }

  // A bullet ray through a satchel (a small ball around it)?
  function raySatchel(o, d, s, maxT) {
    const c = [s.p[0] - o[0], s.p[1] - o[1], s.p[2] - o[2]], t = c[0] * d[0] + c[1] * d[1] + c[2] * d[2];
    if (t < 0 || t > maxT) return false;
    return Math.hypot(c[0] - d[0] * t, c[1] - d[1] * t, c[2] - d[2] * t) < 0.2;
  }

  // Boom: about 1.5 HE grenades (people in sight of it, cars, hostages, glass), it breaks the mansion's walls and blows
  // doors open, and sets off mines and other satchels nearby. Its owner gets the kills (also when someone shot it).
  function explodeSatchel(s) {
    const i = game.satchels.indexOf(s);
    if (i < 0) return;
    game.satchels.splice(i, 1);
    sendSatchels();
    const owner = players.get(s.owner) || null, n = s.car != null && api.world().cars[s.car] ? fromCar({ p: [0, 0, 0], yaw: api.world().cars[s.car].yaw }, s.ln) : s.n;
    const at = [s.p[0] + n[0] * 0.15, s.p[1] + n[1] * 0.15, s.p[2] + n[2] * 0.15], R = SATCHEL.radius;
    broadcast({ t: 'boom', p: at.map(r2), k: 'satchel' });
    blastMap(at, 'satchel');
    // (On maps without realism blastMap doesn't touch doors: blow them open here.)
    if (!api.map().realism) (api.map().doors || []).forEach((d, k) => { if (doorReach(d, at) < REAL.door.satchel) blowDoor(k); });
    breakGlass(api.world().intactGlass.filter(g => dist3(at, [(g.min[0] + g.max[0]) / 2, (g.min[1] + g.max[1]) / 2, (g.min[2] + g.max[2]) / 2]) < 6).map(g => g.id));
    for (const q of players.values()) {
      if (!q.alive || !inTeam(q)) continue;
      if (owner && q !== owner && mates(q, owner) && !CFG.friendlyFire) continue;
      const chest = [q.p[0], q.p[1] + 1.1, q.p[2]], d = dist3(at, chest);
      if (d > R || !lineOfSight(at, chest)) continue;
      applyDamage(q, owner, SATCHEL.damage * (1 - d / R), 'he', 'satchel', 1, null, at);
    }
    for (const h of game.hostages) {
      if (h.state === 'dead' || h.state === 'rescued') continue;
      const chest = [h.p[0], h.p[1] + 1.1, h.p[2]], d = dist3(at, chest);
      if (d < R && lineOfSight(at, chest)) hurtHostage(h, owner, SATCHEL.damage * (1 - d / R), 'satchel');
    }
    for (const c of api.world().cars) {
      const d = s.car === c.id ? 0 : dist3(at, [c.p[0], c.p[1] + 0.7, c.p[2]]);
      if (d < R * 0.6) damageCar(c, SATCHEL.car * (1 - d / (R * 0.6)), owner);
    }
    heli.blast(at, R * 0.6, SATCHEL.car, owner); // heli
    chainMines(at, MINE.chain);
    if (api.map().cctv) blastCams(at, CCTV.blast);
  }

  // ---- Signal jammer (Terrorists; see JAMMER in shared/weapons.js): a box with a blinking antenna, put down on the
  // floor like a mine. Until the round ends or it's destroyed (JAMMER.hits bullets, or a blast), within JAMMER.radius
  // metres: the CTs' radar shows static and they can't call in mortar targets or ping; nobody standing there is spotted
  // onto a radar (see spots); drones flying in lose their signal (jammedAt). Everyone sees it and hears it hum.
  const JAM_MSG = 'Signal jammed — no radar, pings or target calls here. Find the jammer (listen for the hum).';
  function jammedAt(pos) {
    for (const j of game.jammers) if (dist3(j.p, pos) < JAMMER.radius) return true;
    return false;
  }

  function sendJammers(to = null) {
    const list = game.jammers.map(j => [j.id, j.team === 'T' ? 1 : 2, ...j.p.map(r2), r2(j.yaw)]);
    if (to) send(to, { t: 'jammers', list });
    else broadcast({ t: 'jammers', list });
  }

  function clearJammers() {
    game.jamUsed = {};
    if (!game.jammers.length) return;
    game.jammers = [];
    sendJammers();
  }

  function onJammer(p, m) {
    const pos = vec3(m.p);
    if (!pos || !isNum(m.yaw) || !p.alive || !(p.inv.jammer > 0) || game.phase === 'freeze' || game.phase === 'end' || busy(p)) return;
    if (Math.hypot(pos[0] - p.p[0], pos[2] - p.p[2]) > 2.5 || Math.abs(pos[1] - p.p[1]) > 1.5) return;
    const floor = api.world().raycast([pos[0], pos[1] + 0.4, pos[2]], [0, -1, 0], 1, 'solid');
    if (!floor || floor.t < 0.01) return send(p, { t: 'msg', text: 'Put the jammer down on the ground.' });
    pos[1] = pos[1] + 0.4 - floor.t;
    p.inv.jammer--;
    p.protectUntil = 0;
    game.jamUsed[p.team] = true;
    game.jammers.push({ id: game.nextMineId++, team: p.team, owner: p.id, p: pos, yaw: m.yaw, hp: JAMMER.hits });
    sendMe(p);
    sendJammers();
    notify('Signal jammer on — their radar is blind around it.', false, q => q.team === p.team && q !== p);
  }

  // Shot to pieces or caught in a blast. (Without rounds — warmup, Deathmatch, Gun Game — the team can buy another.)
  function destroyJammer(j, by) {
    const i = game.jammers.indexOf(j);
    if (i < 0) return;
    game.jammers.splice(i, 1);
    if (game.phase === 'warmup' || isDM() || isGG()) delete game.jamUsed[j.team];
    sendJammers();
    broadcast({ t: 'jamdown', p: j.p.map(r2) });
    if (by) send(by, { t: 'msg', text: 'Signal jammer destroyed.' });
    notify('The signal jammer is down — the radar is back.', false, q => q.team === other(j.team));
  }

  function blastJammers(at, r) {
    if (api.map().cctv) blastCams(at, Math.max(CCTV.blast, r * 0.5)); // (every blast passes here: the cameras too)
    tracker.blast(at, r); // phone tracker: and the cell towers
    for (const j of [...game.jammers]) if (dist3(j.p, at) < r && lineOfSight(at, [j.p[0], j.p[1] + 0.3, j.p[2]])) destroyJammer(j, null);
  }

  // ---- FPV drone (Terrorists; see DRONE in shared/weapons.js). Launched with Mouse1, it's flown by its pilot's browser
  // (which sends where it is, like a car's driver) while the pilot crouches with the remote and can't move or shoot.
  // The server keeps the list, checks the battery, the signal (distance from the pilot, walls in between) and jammers,
  // takes the bomb drop and the kamikaze dive's impact, shoots it down, and lets it fall when control is lost. Its
  // camera spots enemies for the team's radar (see updateSpotting). Everyone sees it (the 'dn' part of the snapshot)
  // and hears it buzz.
  function onDrone(p, m, t) {
    const d = game.drones.find(x => x.owner === p.id && (x.state === 'fly' || x.state === 'dive'));
    if (m.launch) {
      const pos = vec3(m.p);
      if (!pos || !p.alive || !(p.inv.drone > 0) || d || game.phase === 'freeze' || game.phase === 'end' || busy(p) || dist3(pos, eyeOf(p)) > 1.5) return send(p, { t: 'droneEnd', why: 'nolaunch' });
      p.inv.drone--;
      const left = p.droneLeft ?? DRONE.battery * 1000;
      const nd = { id: game.nextMineId++, owner: p.id, team: p.team, p: pos, yaw: isNum(m.yaw) ? m.yaw : p.yaw, pitch: 0, state: 'fly', bomb: p.droneBomb ?? DRONE.bombs, hp: p.droneHp ?? DRONE.hits, until: t + left, at: t, vy: 0 };
      p.droneLeft = null; p.droneBomb = null; p.droneHp = null;
      game.drones.push(nd);
      p.piloting = nd.id;
      p.act = null;
      send(p, { t: 'droneStart', id: nd.id, left, bomb: nd.bomb });
      sendMe(p);
      return;
    }
    if (!d) return;
    if (m.p) {
      // where the pilot's browser flew it: believed up to a sane speed
      const pos = vec3(m.p);
      if (!pos) return;
      const dt = Math.max(0.03, (t - d.at) / 1000);
      if (dist3(pos, d.p) > (d.state === 'dive' ? DRONE.dive * 1.5 : 20) * dt + 1) return;
      d.p = pos;
      d.at = t;
      if (isNum(m.yaw)) d.yaw = m.yaw;
      if (isNum(m.pitch)) d.pitch = Math.max(-1.5, Math.min(1.5, m.pitch));
    }
    if (m.drop && d.bomb > 0 && d.state === 'fly') dropDroneBomb(d, p);
    if (m.dive && d.state === 'fly') { d.state = 'dive'; broadcast({ t: 'sfx', s: 'dronedive', p: d.p }); }
    if (m.boom && d.state === 'dive') {
      const at = vec3(m.boom);
      explodeDrone(d, at && dist3(at, d.p) < 6 ? at : d.p);
    }
    if (m.release) loseDrone(d, 'released');
    if (m.land && d.state === 'fly') {
      // landed: back in the bag if it's by the pilot, otherwise lost
      removeDrone(d);
      if (dist3(d.p, p.p) < DRONE.pickup) {
        p.inv.drone = 1;
        p.droneLeft = Math.max(0, d.until - t);
        p.droneBomb = d.bomb;
        p.droneHp = d.hp;
        endPiloting(p, 'recovered');
      } else endPiloting(p, 'landed');
      sendMe(p);
    }
  }

  function removeDrone(d) {
    const i = game.drones.indexOf(d);
    if (i >= 0) game.drones.splice(i, 1);
  }

  function endPiloting(p, why) {
    if (!p || p.piloting == null) return;
    p.piloting = null;
    send(p, { t: 'droneEnd', why });
  }

  // Control lost (the battery, the signal, a jammer, the pilot let go or died): it drops out of the air.
  function loseDrone(d, why) {
    if (d.state === 'fall') return;
    d.state = 'fall';
    d.vy = 0;
    endPiloting(players.get(d.owner), why);
  }

  // Shot down, or caught in a blast: it falls in pieces (it doesn't go off).
  function downDrone(d, by, why = 'shot') {
    removeDrone(d);
    endPiloting(players.get(d.owner), why);
    broadcast({ t: 'droneDown', p: d.p.map(r2) });
    if (by && by.id !== d.owner) send(by, { t: 'msg', text: 'Drone shot down.' });
  }

  // A bullet: it takes DRONE.hits of them; until then each one sparks, and the drone smokes (hp in the snapshot).
  function hitDrone(d, by) {
    if (--d.hp <= 0) return downDrone(d, by);
    broadcast({ t: 'droneHit', id: d.id, p: d.p.map(r2), hp: d.hp });
  }

  function blastDrones(at, r) {
    for (const d of [...game.drones]) if (dist3(d.p, at) < r && lineOfSight(at, d.p)) downDrone(d, null, 'blast');
  }

  // One of its bombs: dropped straight down (with the drone's way), it goes off where it lands — an HE grenade's blast.
  function dropDroneBomb(d, p) {
    d.bomb--;
    const o = [d.p[0], d.p[1] - 0.2, d.p[2]], v = [0, -1, 0];
    const path = [], end = simulateNade(api.world().nade(), o, v, WEAPONS.dronebomb.fuse, path, true);
    const id = game.nextNadeId++;
    game.nades.push({ id, k: 'he', owner: p.id, at: now() + path.length * NADE.dt * 1000, end });
    broadcast({ t: 'nade', id, k: 'dronebomb', o, v, owner: p.id });
  }

  // The kamikaze dive hits something: a blast stronger than an HE's.
  function explodeDrone(d, at) {
    removeDrone(d);
    const owner = players.get(d.owner) || null, R = DRONE.radius;
    endPiloting(owner, 'exploded');
    broadcast({ t: 'boom', p: at.map(r2), k: 'drone' });
    blastMap(at, 'drone');
    if (!api.map().realism) (api.map().doors || []).forEach((dr, k) => { if (doorReach(dr, at) < REAL.door.drone) blowDoor(k); });
    breakGlass(api.world().intactGlass.filter(g => dist3(at, [(g.min[0] + g.max[0]) / 2, (g.min[1] + g.max[1]) / 2, (g.min[2] + g.max[2]) / 2]) < 5).map(g => g.id));
    for (const q of players.values()) {
      if (!q.alive || !inTeam(q)) continue;
      if (owner && q !== owner && mates(q, owner) && !CFG.friendlyFire) continue;
      const chest = [q.p[0], q.p[1] + 1.1, q.p[2]], dd = dist3(at, chest);
      if (dd > R || !lineOfSight(at, chest)) continue;
      applyDamage(q, owner, DRONE.damage * (1 - dd / R), 'he', 'drone', 1, null, at);
    }
    for (const h of game.hostages) {
      if (h.state === 'dead' || h.state === 'rescued') continue;
      const chest = [h.p[0], h.p[1] + 1.1, h.p[2]], dd = dist3(at, chest);
      if (dd < R && lineOfSight(at, chest)) hurtHostage(h, owner, DRONE.damage * (1 - dd / R), 'drone');
    }
    for (const c of api.world().cars) {
      const dd = dist3(at, [c.p[0], c.p[1] + 0.7, c.p[2]]);
      if (dd < R * 0.7) damageCar(c, DRONE.car * (1 - dd / (R * 0.7)), owner);
    }
    heli.blast(at, R * 0.7, DRONE.car, owner); // heli
    chainMines(at, MINE.chain);
    blastJammers(at, JAMMER.blast);
    blastDrones(at, DRONE.blast * 1.5);
  }

  // Every tick: the battery, the signal, jammers, a pilot who died or left; falling drones fall and break.
  function updateDrones(t) {
    for (const d of [...game.drones]) {
      const pilot = players.get(d.owner);
      if (d.state === 'fall') {
        const dt = Math.min(0.1, (t - d.at) / 1000);
        d.at = t;
        d.vy -= 20 * dt;
        const h = api.world().raycast(d.p, [0, -1, 0], -d.vy * dt + 0.2, 'move');
        if (h) { removeDrone(d); broadcast({ t: 'droneDown', p: [r2(d.p[0]), r2(d.p[1] - h.t + 0.1), r2(d.p[2])] }); continue; }
        d.p[1] += d.vy * dt;
        if (d.p[1] < -60) removeDrone(d);
        continue;
      }
      if (!pilot || !pilot.alive || pilot.piloting !== d.id) { loseDrone(d, 'pilot'); continue; }
      if (t >= d.until) { loseDrone(d, 'battery'); continue; }
      if (jammedAt(d.p)) { loseDrone(d, 'jammer'); continue; }
      const eye = eyeOf(pilot);
      if (droneSignal(dist3(eye, d.p), !lineOfSight(eye, d.p)) <= 0) { loseDrone(d, 'signal'); continue; }
      if (t - d.at > 3000) loseDrone(d, 'signal'); // (nothing heard from the pilot's browser)
    }
  }

  function clearDrones() {
    for (const d of game.drones) endPiloting(players.get(d.owner), 'round');
    game.drones = [];
    for (const p of players.values()) { p.piloting = null; p.droneLeft = null; p.droneBomb = null; p.droneHp = null; }
  }

  return {
    mineFriend, sendMines, clearMines, onMine, updateMines, detonateMine, chainMines,
    satchelFriend, sendSatchels, onSatchel, updateSatchels, raySatchel, explodeSatchel,
    JAM_MSG, jammedAt, sendJammers, onJammer, destroyJammer, blastJammers,
    onDrone, loseDrone, hitDrone, blastDrones, updateDrones,
  };
}
