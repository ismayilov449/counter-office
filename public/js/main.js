// Counter-Office client: input, local movement/shooting prediction, remote interpolation, rendering.
import * as THREE from 'three';
import { MAPS, DEFAULT_MAP, siteAt, inBuyZone } from '/shared/maps/index.js';
import { WEAPONS, ITEMS, BUY_COLUMNS, GRENADES, FIRE, GUNGAME, availableTo, itemInfo, slotKey, ammoCost, MILS, milsText, bearingOf, mortarRange, mortarElev, MINES, MINE, CAMO, PING, JAMMER, SATCHEL, DRONE, droneSignal } from '/shared/weapons.js';
import { SurfaceGrid } from './surfaces.js';
import { RADIO } from '/shared/radio.js';
import { PLAYER, movePlayer, overlapsAny, overlapsBox, raycastMap, rayPlayer, ladderAt, ladderPull, ladderExit, inWater } from '/shared/physics.js';
import { CAR, seatPos, stepCar, carForward } from '/shared/vehicles.js';
import { CollisionWorld } from '/shared/collision.js';
import { doorCenter, doorBox, GONE } from '/shared/doors.js';
import { buildWorld, QUALITY, createCarModel, createPickupModel, animateCar } from './world.js';
import { setRooms, setGlow, ambientAt, glowAt, maskLamps, setNvg } from './roomlight.js';
import { ESCAPE } from '/shared/hostage-escape.js'; // escape: hostages try to escape, zip ties
import { adaptEyes, resetEyes, nightEyes } from './eyes.js';
import { initBreath, breathe } from './breath.js'; // visible breath in the cold (ROADMAP 9.3) // eyes adjust to darkness (ROADMAP 9.1)
import { initCarry, carrying, carrySlotOk, carryLimitKeys, carrySpeed, carryPose, carryRay } from './hostage-carry.js'; // carry: wounded hostages
import { createPlayerModel, createHostageModel, setPlayerWeapon, posePlayer, poseEmote, clearEmote, createNameTag, createViewModel, createDropModel, createPlantedBomb, createGibPieces, tearOff, mendModel, setFaded } from './models.js';
import { buildMortarSetup, buildPlacedMine, buildPlacedJammer, buildPlacedSatchel, buildDrone } from './guns.js';
import { skyOf } from '/shared/maps/sky.js';
import { EMOTES, EMOTE } from '/shared/emotes.js';
import { RANKS } from '/shared/ranks.js';
import { ACHIEVEMENT } from '/shared/achievements.js';
import { Effects, nadeFuse } from './effects.js';
import { AutoQuality, LEVELS } from './autoquality.js';
import { TeamBar, shrinkPicture } from './teambar.js';
import { BuyMenu } from './buymenu.js';
import { BetPanel } from './bet.js'; // bet feature: F3 bet on yourself
import { makeBuyIcons } from './buyicons.js';
import { disposeOwn } from './batch.js';
import { audio } from './audio.js';
import { Hud, TEAM_NAME, TEAM_COLOR, esc } from './hud.js';
import { MenuPanel } from './menus.js';
import { SprayEditor, loadSpray, defaultSpray, sprayTexture, getSprayTexture } from './spray.js';
import { Net } from './net.js';
import { catLoadMap, catSync, catUpdate, catSound, catWarmModel } from './cat.js'; // the mansion's cat
import { createGadgets } from './gadgets.js';
import { BloodTrails } from './blood.js'; // blood trails
import * as gore from './gore.js'; // gore: blood & horror (ROADMAP group 12)
import { warOn } from '/shared/war.js'; // war: ROADMAP group 13 (admin switches, Mansion maps)
import { initShield, shieldSnap, shieldHeldBy, shieldSlotOk, shieldLimitKeys, shieldSpeed, shieldRay, shieldHint, shieldHolding, shieldPoseRemote, shieldPoseHostage } from './shield.js'; // shield: the human shield
import { disguise } from './disguise.js'; // Disguise
import { initBody, body } from './body.js'; // body: "Downed, not dead" + "Play dead"
import { initWounds, wounds } from './wounds.js'; // wounds: drag a downed mate, interrogate, the downed suicide, wounds, adrenaline
import { createTrackerClient } from './phonetracker.js';
import { createHaunt } from './haunt.js';
import { createLocks } from './locks.js';
import { glint, dropGlint } from './glint.js';
import { createSafe } from './safe.js';
import { createRope } from './rope.js';
import { createHeli } from './heli.js';
import { createStorm } from './storm.js'; // Hotel Meridian's storm: rain, lightning, thunder // phone tracker (ROADMAP 14): the CTs' scans, the holder's screen
import { TRACKER } from '/shared/phonetracker.js';
import { createGasClient } from './gas.js'; // gas: Mansion's gas pipes, the gas in the rooms, its blast
import * as flood from './flood.js'; // Floodgate: the storm drain's valve floods the underground (Mansion)
import { createElevator } from './elevator.js'; // elevator
import { createPower } from './power.js'; // power: the breaker panel, the generator, the lift's winch, bulbs bursting (Mansion)
import * as stealth from './stealth.js'; // stealth: the chimney, the creaking boards, hiding in a car's trunk
import * as ug from './underground.js'; // underground: no radar underground, the echo, the air vents (Mansion)
import * as walls from './walls.js'; // walls: see-through bullet holes, burst pipes, live wires, floating bodies (Mansion)
import * as cc from './closecombat.js'; // closecombat: suppressors, disarming from behind, door fights
import * as xp from './explosives.js'; // explosives: throw a grenade back, booby-trapped bodies, the dead man's switch, cut the wire

const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, f) => a + (b - a) * f;
const angleDiff = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

// ---------------------------------------------------------------- settings

const SETTINGS_KEY = 'counter-office-settings';
const settings = { name: '', sens: 1, volume: 0.6, quality: 'medium', fullscreen: true, rawInput: true, radioVoice: true, killcam: true, announcer: true, chGap: 3, chLen: 7, chThick: 2, chColor: '#50ff50', chDynamic: true, autoQuality: true, showPerf: false, teamBar: true, doubleScope: true, avatar: null };
try { Object.assign(settings, JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')); } catch { /* storage unavailable */ }
if (!QUALITY[settings.quality]) settings.quality = 'medium';
const saveSettings = () => { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* ignore */ } };
audio.setVolume(settings.volume);
const Q = QUALITY[settings.quality];

// ---------------------------------------------------------------- rendering setup

const renderer = new THREE.WebGLRenderer({ antialias: Q.antialias, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, Q.pixelRatio));
renderer.setSize(innerWidth, innerHeight);
renderer.autoClear = false;
renderer.shadowMap.enabled = Q.shadows;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
// the sun's shadows are redrawn when the frame asks for it (every frame, or every 2nd or 3rd on a struggling PC)
renderer.shadowMap.autoUpdate = false;
$('game').appendChild(renderer.domElement);

const BASE_FOV = 74;
// Other players are drawn a little in the past, between two snapshots, so they move smoothly. How far back adapts
// to the network: the longest gap between snapshots plus how late they've been arriving (Wi-Fi hiccups), between
// 70 and 250 ms — too short and they freeze and jump when a snapshot is late, too long and they lag behind. Shots
// tell the server the same time, so it checks hits where you saw them (lag compensation).
let interpMs = 100;
const net$ = { lastTime: 0, gap: 50, late: 20 };
const SLOW_SNAP = ['sc', 'dr', 'b', 'hs', 'cars'], snapKeep = {};
function trackSnapshot(time) {
  const late = Math.max(0, performance.now() + (serverOffset ?? 0) - time);
  if (net$.lastTime) net$.gap = Math.max(time - net$.lastTime, net$.gap * 0.995);
  net$.lastTime = time;
  net$.late = Math.max(late, net$.late * 0.995);
  const want = Math.min(250, Math.max(70, net$.gap + net$.late + 15));
  interpMs += (want - interpMs) * (want > interpMs ? 0.2 : 0.02); // quick to grow, slow to shrink
}

const scene = new THREE.Scene();
maskLamps(scene); // (integration 2026-11-08: a lamp lights only its own room, not the rooms round it through the walls)
const camera = new THREE.PerspectiveCamera(BASE_FOV, innerWidth / innerHeight, 0.05, 900);
camera.rotation.order = 'YXZ';

const vmScene = new THREE.Scene();
const vmCamera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.01, 10);
vmScene.add(vmCamera);
const vmHemi = new THREE.HemisphereLight(0xffffff, 0x705f48, 2.2);
vmScene.add(vmHemi);
const vmSun = new THREE.DirectionalLight(0xfff0d6, 1.6);
vmSun.position.set(1, 2, 1);
vmScene.add(vmSun);

// The flashlight always exists (intensity 0 when off) so toggling it never recompiles shaders.
const flashlight = new THREE.SpotLight(0xfff4e0, 0, 35, 0.36, 0.45, 1.3);
scene.add(flashlight, flashlight.target);

let map = MAPS[DEFAULT_MAP];
let world = null;
let coll = new CollisionWorld(map);
const fx = new Effects(scene, () => coll);
const hud = new Hud();
const menu = new MenuPanel($('menu'));

function loadMap(id) {
  const next = MAPS[id] || MAPS[DEFAULT_MAP];
  if (world && next === map) return;
  if (world) world.dispose();
  audio.stopEngines(); // (the old map's cars and helicopter)
  map = next;
  coll = new CollisionWorld(map);
  surfaces = new SurfaceGrid(map);
  world = buildWorld(scene, map, settings.quality);
  game.lights = {};
  game.broken = [];
  game.brk = new Set();
  game.doors = [];
  setGlow(map.theme.roomGlow, new Set([...(map.switches || []).map(s => s.group), ...(map.theme.glowRooms || [])]));
  setRooms(map.rooms, game.lights);
  buildCars();
  clearHostages();
  renderer.toneMappingExposure = map.theme.exposure || 1;
  hud.setMap(map);
  clearMineModels();
  clearJammerModels();
  clearSatchelModels();
  clearDroneModels();
  endDrone(null);
  catLoadMap(scene, map); // the mansion's cat (only on its maps)
  gadgets.load(map);
  elevator.load(map); // elevator
  safeC.load(); // safe: its door
  heliC.load(); // heli: its model and pad
  circuits.load(map); // power
  world.setLampFilter?.(circuits.lampFilter); // power: in the house, only the camera's storey's lamps shine (no light through the floors)
  fx.reset();
  gas.setMap(map); // gas: this map's pipes (Mansion)
  for (const d of drops.values()) scene.remove(d);
  drops.clear();
  if (plantedBomb) { scene.remove(plantedBomb); plantedBomb = null; }
  renderMapVotes();
  world.setShadowSize(qlevel.shadowSize);
  flood.setMap(map); // Floodgate
  stealth.setMap(map); // stealth: the chimney's rungs, the creaky spots
  ug.setMap(map); // underground
  walls.setMap(map); // walls:
  prewarm();
}

// ---- shader warm-up
// three.js compiles a shader the first time something new is drawn, and on some graphics cards that takes a good
// part of a second. In the middle of a fight it freezes the game: a first explosion needed about twenty (soot,
// scorch, craters, rubble, flames, and their shadows). So when a map loads, one of everything is drawn once, high
// above the middle of the map (inside the sun's shadow, out of sight), and all of it is compiled while it loads instead.
const warmCam = new THREE.PerspectiveCamera(80, 16 / 9, 0.05, 60);
function prewarm() {
  const at = [0, 15, 0], by = (dx, dy = 0, dz = 0) => [at[0] + dx, at[1] + dy, at[2] + dz];
  warmCam.position.set(at[0], at[1] + 2, at[2] + 9);
  warmCam.lookAt(at[0], at[1] + 0.5, at[2]);
  warmCam.updateMatrixWorld();
  const extra = new THREE.Group();
  const place = (obj, dx, dz = 0) => { obj.position.set(...by(dx, 0, dz)); extra.add(obj); return obj; };
  // models
  ['T', 'CT', 'Z'].forEach((team, i) => { const m = createPlayerModel(team); setPlayerWeapon(m, ['ak47', 'm4a1', 'claws'][i]); m.userData.light.visible = true; place(m, -4 + i * 1.2); }); // (the flashlight glow too)
  // a camouflaged player (see-through: other shaders) and a fixed-size sprite (the scope glint, the helicopter's tags and
  // marker): both compiled at their first sight mid-fight before (2026-12-22)
  ['T', 'CT'].forEach((team, i) => { const m = createPlayerModel(team); setPlayerWeapon(m, ['ak47', 'm4a1'][i]); setFaded(m, true); place(m, -6 + i * 1.2, 1); });
  { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: Object.assign(new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1), { needsUpdate: true }), transparent: true, depthWrite: false, sizeAttenuation: false })); s.scale.setScalar(0.05); place(s, 0, -1.5).position.y += 1; }
  place(createHostageModel(), 0);
  place(createDropModel('ak47'), 1);
  place(createPlantedBomb(), 1.6);
  place(buildMortarSetup(60), 2.4);
  place(buildPlacedMine('pmn', MINE.mon50.wire, MINE.mon50.wireHalf), 3.2);
  place(buildPlacedMine('mon50', MINE.mon50.wire, MINE.mon50.wireHalf), 3.8);
  place(buildPlacedJammer(), 4.4);
  place(buildDrone(), 2.5, -1);
  place(catWarmModel(), 1.5, -1); // the cat (a skinned mesh: its own shaders, and its shadow's)
  scene.add(extra);
  // effects
  fx.crater(by(-2, 0, -2), 1, true);
  fx.crater(by(2, 0, -2), 1, false);
  fx.soot(by(0, 0.01, -1), [0, 1, 0], 1, null);
  fx.decal(by(0.5, 0.01, -1), [0, 1, 0]);
  walls.warm(by(1.2, 0.01, -1)); // walls: a hole's ring, a wet patch, a spray, a radiator
  bleed.warm(by(0.8, 0.01, -1)); // blood trails
  fx.debris(by(-0.5, 0, -1), by(0.5, 1, 0), null, 4);
  fx.gib(createGibPieces('T', ['head', 'torso', 'rArm', 'lArm', 'lLeg', 'rLeg'], 4), by(0, 0, 1), 0, () => [0, 1, 0], true);
  fx.fire(-1, by(0, 0, -3), 1, 2, at[1] + 3);
  fx.explosion(by(-1, 0, -3), true);
  fx.explosion(by(1, 0, -3), false);
  fx.dust(by(0, 1, -3), 2);
  fx.glassShatter(by(0, 1, -2), [1, 1, 0.1]);
  fx.rubble(by(0, 0.5, -2), by(-0.5, 0, -2.5), by(0.5, 1, -1.5));
  fx.flashPop(by(0, 1, -2));
  fx.shell(by(0, 5, 0), by(0, 0, -1), 1000);
  fx.rocket(by(-3, 1, 0), [1, 0, 0], 6, 10);
  fx.tracer(by(-3, 1.5, 0), by(3, 1.5, 0));
  fx.update(0.05, warmCam);
  makeBuyIcons(renderer, BUY_COLUMNS.flatMap(c => c.items));
  // draw it all, shadows included (the sun's shadow follows the camera)
  world.update(0, warmCam.position);
  renderer.shadowMap.needsUpdate = true;
  renderer.render(scene, warmCam);
  // and every gun as seen in your own hands
  for (const look of ['T', 'CT']) {
    for (const id of Object.keys(WEAPONS)) {
      const m = viewModelOf(id, look);
      if (m === vm) continue;
      m.userData.flash.visible = true; // the muzzle flash, or it's built at your first shot
      vmCamera.add(m);
      renderer.render(vmScene, vmCamera);
      vmCamera.remove(m);
      m.userData.flash.visible = false;
    }
  }
  // three.js builds the shadow pass's shaders with the lights of the render before it: after the first-person
  // weapon's scene (every normal frame) or after the world's own (when no weapon is drawn — dead, mortar set up).
  // Both kinds, so neither is compiled mid-fight.
  renderer.shadowMap.needsUpdate = true;
  renderer.render(scene, warmCam);
  renderer.shadowMap.needsUpdate = true;
  renderer.render(scene, warmCam);
  // the renders above only compile what warmCam sees; this compiles every material in the scene, hidden or far
  // (walls across the map, the blood pools, footprints, the flood and gas meshes), so none compiles mid-fight
  renderer.compile(scene, camera);
  scene.remove(extra);
  fx.reset();
  world.update(0, camera.position);
}

addEventListener('resize', () => {
  renderer.setSize(innerWidth, innerHeight);
  camera.aspect = vmCamera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  vmCamera.updateProjectionMatrix();
});

// ---------------------------------------------------------------- state

const me = {
  id: null, joined: false, team: 'SPEC', alive: false, hp: 0, armor: 0, helmet: false, kit: false, nvg: false, money: 0,
  inv: { primary: null, secondary: null, he: 0, flash: 0, smoke: 0, molotov: 0, pmn: 0, mon50: 0, jammer: 0, satchel: 0, drone: 0, c4: false },
  slot: 'knife', lastSlot: 'knife', pendingSlot: false,
  p: [0, 0, 0], v: [0, 0, 0], onGround: false, crouch: false, eyeH: PLAYER.eye, airSpeed: 0,
  yaw: 0, pitch: 0, punchP: 0, punchY: 0, lastYaw: 0, sway: 0, bobT: 0,
  shotsFired: 0, nextShot: 0, lastFire: 0, drawUntil: 0, reload: null,
  scope: 0, resumeScope: 0, resumeAt: 0, flashUntil: 0, kick: 0, swing: 0, swingAlt: false,
  spawnSeq: 0, stepDist: 0, deathAt: 0, specId: null, act: null, jumpQueued: false,
  triggerFresh: false, usingKey: false, usingMouse: false, shake: 0, nadeHold: null,
  flashlight: false, nvgOn: false, roundBuys: [], lastBuys: [], spray: null,
  driving: null, car: null, carCam: 'chase', camYaw: 0, camPitch: 0.25, camIdle: 0, lastCarSend: 0, riding: null,
};

const game = {
  phase: 'warmup', mode: 'bomb', tl: -1, el: 0, snapRecv: 0, score: { T: 0, CT: 0 },
  bomb: { s: 'none', p: null, tl: 0 }, cfg: { roundTime: 115, buyTime: 25, freezeTime: 3 }, roster: [], carrier: null, maps: [],
  lights: {}, broken: [], doors: [],
};
// gas (Mansion): see gas.js
const gas = createGasClient({ scene, camera, fx, audio, me, brk: () => game.brk, indoors: p => indoors(p), shellShock: s => shellShock(s), realBlast: m => realBlast(m) });

const remotes = new Map();
const drops = new Map();
const storm = createStorm({ scene, renderer, audio, camera, map: () => map });
// haunt: ghosts, grenades tied to doors and the lift (Mansion maps)
const haunt = createHaunt({ me, game, hud, audio, send: m => net.send(m), map: () => map, keys: () => keys, coll: () => coll, scene,
  liftY: () => elevator.cabinY(), showLights: L => { world?.setLights(L); setRooms(map.rooms, L); } });
const safeC = createSafe({ me, game, scene, map: () => map }); // safe: ROADMAP 16.1
const rope = createRope({ me, game, scene, map: () => map, remotes }); // rope: ROADMAP 16.2
const heliC = createHeli({ me, game, scene, audio, hud, send: m => net.send(m), map: () => map, coll: () => coll, keys: () => keys, remotes, camera }); // heli: ROADMAP 18
const locks = createLocks({ me, game, send: m => net.send(m), map: () => map }); // locks: locked doors (Mansion maps)
const trk = createTrackerClient({ me, hud, audio, send: m => net.send(m), remotes, cfg: () => game.cfg, map: () => map, current: () => current(), jammers: () => jammerModels, scene });
let dropList = [];
let plantedBomb = null;
let nextBeep = 0;
let serverOffset = null;
let shotRequested = false;

function serverNow() {
  return performance.now() + (serverOffset ?? 0);
}

function nameOf(id) {
  return game.roster.find(p => p.id === id)?.name || `Player${id}`;
}

function teamOf(id) {
  if (id === me.id) return me.team;
  return remotes.get(id)?.team || game.roster.find(p => p.id === id)?.team || 'SPEC';
}

// ---------------------------------------------------------------- weapons & inventory

function weaponOf(slot) {
  switch (slot) {
    case 'primary': return me.inv.primary?.id || null;
    case 'secondary': return me.inv.secondary?.id || null;
    case 'knife': return me.zombie ? 'claws' : 'knife';
    case 'c4': return me.inv.c4 ? 'c4' : null;
    case 'satchel': return me.inv.satchel > 0 ? 'satchel' : null;
    case 'phone': return phoneLive() ? 'phone' : null;
    case 'drone': return me.inv.drone > 0 || me.drone ? 'drone' : null;
    default: return (GRENADES.includes(slot) || MINES.includes(slot) || slot === 'jammer' || slot === 'tracker') && me.inv[slot] > 0 ? slot : null;
  }
}
// The pickup's gunner always uses the mounted machine gun.
const current = () => (me.riding?.gunner || heliC.gunner() || heliC.piloting() ? 'pkt' : weaponOf(me.slot) || 'knife'); // (heli: its door gunners and its pilot's nose gun too)
const currentItem = () => (me.slot === 'primary' || me.slot === 'secondary' ? me.inv[me.slot] : null);
const bestSlot = () => (me.inv.primary ? 'primary' : me.inv.secondary ? 'secondary' : 'knife');
const SLOT_ORDER = ['primary', 'secondary', 'knife', ...GRENADES, ...MINES, 'jammer', 'drone', 'satchel', 'phone', 'tracker', 'c4'];

// The gun in your hands: one model per weapon and look, made once and kept (building a new one at every switch was a
// small hitch each time, and the old ones were never freed). prewarm fills it while the map loads.
let vm = null, vmId = null, vmTeam = null;
const vmCache = new Map();
function viewModelOf(id, look) {
  const key = id + '|' + look;
  let m = vmCache.get(key);
  if (!m) { m = createViewModel(id, look); vmCache.set(key, m); return m; }
  // back to rest: a reload cut short leaves the magazine or the bolt out
  for (const k of ['mag', 'action', 'pump']) if (m.userData[k] && m.userData[k + 'Base']) m.userData[k].position.copy(m.userData[k + 'Base']);
  return m;
}
function refreshViewModel() {
  const id = current();
  const look = disguise.look() || (me.zombie ? 'Z' : me.team); // Disguise: the enemy's sleeves while you wear their uniform
  if (vm && vmId === id && vmTeam === look) return;
  if (vm) vmCamera.remove(vm);
  vm = viewModelOf(id, look);
  vmCamera.add(vm);
  vmId = id;
  vmTeam = look;
}

function switchSlot(slot, silent = false) {
  if (!weaponOf(slot) || me.drone) return;
  if (!shieldSlotOk(slot)) return; // shield: only the pistol while holding a hostage
  if (!carrySlotOk(slot)) return; // carry: only the pistol while carrying a hostage
  if (body.blocksSlot(slot)) return; // body: only the pistol while down
  if (wounds.blocksSlot(slot)) return; // wounds: only the pistol while dragging a teammate
  if (slot === me.slot && vmId === current()) return;
  if (slot !== me.slot) me.lastSlot = me.slot;
  me.slot = slot;
  me.nadeHold = null;
  me.reload = null;
  me.scope = 0;
  me.resumeScope = 0;
  me.shotsFired = 0;
  me.drawUntil = performance.now() + (me.lastSlot === 'tracker' && slot !== 'tracker' ? TRACKER.draw : slot === 'knife' ? 300 : 600); // (phone tracker: two hands to free first)
  if (me.usingMouse) stopUse('mouse');
  refreshViewModel();
  if (!silent) audio.play('draw');
}

function cycleWeapon(dir) {
  const avail = SLOT_ORDER.filter(s => weaponOf(s));
  const i = avail.indexOf(me.slot);
  switchSlot(avail[(i + dir + avail.length) % avail.length]);
}

// Key 4 cycles through the grenades you carry, like CS.
function cycleGrenades(list = GRENADES) {
  const owned = list.filter(g => weaponOf(g));
  if (!owned.length) return;
  const i = owned.indexOf(me.slot);
  switchSlot(owned[(i + 1) % owned.length]);
}

const eyePos = () => [me.p[0], me.p[1] + me.eyeH, me.p[2]];

function aimDir(yaw, pitch) {
  const cp = Math.cos(pitch);
  return [-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp];
}

function computeSpread(def) {
  let s = def.spread ?? 0;
  if (def.sniper && !me.scope) s = def.unscoped;
  const hs = Math.hypot(me.v[0], me.v[2]);
  if (hs > 1.6) s += (def.moveSpread || 0) * Math.min(1, hs / 5);
  if (!me.onGround) s += (def.moveSpread || 0) * 1.5 + 0.03;
  else if (me.crouch) s *= 0.7;
  s += Math.min(me.shotsFired, 10) * (def.spreadInc || 0) * 0.55;
  s = wounds.spread(s); // wounds: an arm wound (or adrenaline) spreads the shots
  return s;
}

// The spread of a weapon held still on the ground: the crosshair's gap is the player's own setting there, and only
// what moving, jumping and spraying add on top opens it up (when the crosshair is dynamic).
function restSpread(def) {
  const s = def.sniper && !me.scope ? def.unscoped : def.spread ?? 0;
  return me.onGround && me.crouch ? s * 0.7 : s;
}

function applySpread(d, s) {
  const a = Math.random() * Math.PI * 2, r = s * Math.random();
  let rx = -d[2], rz = d[0];
  const rl = Math.hypot(rx, rz) || 1;
  rx /= rl; rz /= rl;
  const u = [-rz * d[1], rz * d[0] - rx * d[2], rx * d[1]];
  const c = Math.cos(a) * r, sn = Math.sin(a) * r;
  const o = [d[0] + rx * c + u[0] * sn, d[1] + u[1] * sn, d[2] + rz * c + u[2] * sn];
  const l = Math.hypot(...o);
  return o.map(v => v / l);
}

const _v = new THREE.Vector3(), _earP = new THREE.Vector3(), _earF = new THREE.Vector3();
function viewMuzzleWorld() {
  if (!vm || me.scope) {
    const e = eyePos();
    return [e[0], e[1] - 0.15, e[2]];
  }
  vmCamera.updateMatrixWorld();
  vm.updateMatrixWorld(true);
  vm.userData.muzzle.getWorldPosition(_v);
  _v.applyMatrix4(camera.matrixWorld);
  return [_v.x, _v.y, _v.z];
}

// Trace against the map and enemy players for instant local feedback.
function localTrace(o, d, range) {
  const wall = coll.raycast(o, d, range, 'bullet', heliC.seated() ? 'heli' : me.driving ?? me.riding?.id ?? null); // (heli: from inside it, it's not in the way)
  let t = wall ? wall.t : range, hitR = null;
  for (const r of remotes.values()) {
    if (!r.alive || (!game.cfg.friendlyFire && isMate(r))) continue;
    const h = body.lying(r) ? body.ray(r, o, d, t) : rayPlayer(o, d, r.p, r.c, t, bigHeads()); // body: lying on the floor
    if (h) { t = h.t; hitR = r; }
  }
  for (const hs of hostages.values()) {
    if (hs.state > 1) continue;
    if (shieldHeldBy(hs.id) != null) { const h = shieldRay(hs, o, d, t); if (h) { t = h.t; hitR = hs; } continue; } // shield: a held hostage's hitboxes
    if (hs.carrier) { const h = carryRay(hs, o, d, t); if (h) { t = h.t; hitR = hs; } continue; } // carry: across its carrier's shoulders
    const h = rayPlayer(o, d, hs.p, hs.duck, t);
    if (h) { t = h.t; hitR = hs; }
  }
  return { t, wall: hitR ? null : wall, hitR, end: [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t] };
}

function ejectCasing() {
  const sy = Math.sin(me.yaw), cy = Math.cos(me.yaw);
  const right = [cy, 0, -sy], fwd = aimDir(me.yaw, me.pitch);
  const e = eyePos();
  fx.casing([e[0] + right[0] * 0.14 + fwd[0] * 0.35, e[1] - 0.1 + fwd[1] * 0.35, e[2] + right[2] * 0.14 + fwd[2] * 0.35], right, fwd);
}

function fireRocket(id, def, now) {
  const d = applySpread(aimDir(me.yaw + me.punchY, me.pitch + me.punchP), computeSpread(def));
  const muzzle = viewMuzzleWorld();
  fx.flashLight(muzzle, 60, 0.08);
  fx.puff(muzzle, 0xd8d4cc, 1.6, 1.2, 0.2);
  me.flashUntil = now + 60;
  net.send({ t: 'shoot', o: eyePos(), d, w: id, rt: serverNow() - interpMs });
  audio.play('shot', null, id);
  me.punchP = Math.min(0.12, me.punchP + def.recoil);
  me.kick = 1;
  me.shotsFired++;
}

function fireBullet(id, def, now) {
  if (def.rocket) { fireRocket(id, def, now); return; }
  const nose = heliC.aim(camera); // heli: the pilot's nose gun, from under the nose to the marker
  const o = nose ? nose.o : eyePos();
  const base = nose ? nose.d : aimDir(me.yaw + me.punchY, me.pitch + me.punchP);
  const spread = computeSpread(def);
  const dirs = def.pellets
    ? Array.from({ length: def.pellets }, () => applySpread(base, def.pelletSpread + spread))
    : [applySpread(base, spread)];
  const muzzle = nose ? nose.o : viewMuzzleWorld();
  for (const d of dirs) {
    const tr = localTrace(o, d, 250);
    walls.localShot(o, d, id, tr.hitR ? tr.t : 250); // walls: holes in the walls it goes through (not past someone it hit)
    if (tr.hitR) { fx.blood(tr.end); gore.hit(o, d, tr.end, id); } // gore: the splatter on the wall behind
    else if (tr.wall) { fx.decal(tr.end, tr.wall.n); if (!def.pellets || Math.random() < 0.4) fx.sparks(tr.end, tr.wall.n); }
    if (def.sniper || Math.random() < (def.pellets ? 0.25 : 0.5)) fx.tracer(muzzle, tr.end);
  }
  const sup = cc.sup(id); // closecombat: a suppressor (quiet, no muzzle flash)
  if (!sup) fx.flashLight(muzzle, 40, 0.05);
  me.flashUntil = now + 45;
  ejectCasing();
  net.send(def.pellets ? { t: 'shoot', o, ds: dirs, w: id, rt: serverNow() - interpMs } : { t: 'shoot', o, d: dirs[0], w: id, rt: serverNow() - interpMs });
  audio.play(sup ? 'sshot' : 'shot', null, id === 'm4a1' ? 'm4a1s' : id); // closecombat: (sshot)
  if (!sup) ug.shot(o, id); // underground: its echo (closecombat: none suppressed)

  me.punchP = Math.min(0.075, me.punchP + def.recoil * 0.45 * (1 + Math.min(me.shotsFired, 6) * 0.07));
  if (me.shotsFired > 3) me.punchY = clamp(me.punchY + (Math.random() - 0.5) * def.recoil * 0.5, -0.025, 0.025);
  me.shotsFired++;
  me.kick = 1;
  if (def.sniper && me.scope && !def.autoSniper) {
    me.resumeScope = me.scope;
    me.scope = 0;
    me.resumeAt = now + def.rate * 1000;
  }
}

function knife(alt) {
  const now = performance.now();
  if (now < me.nextShot || now < me.drawUntil || game.phase === 'freeze') return;
  const w = me.zombie ? 'claws' : 'knife';
  const def = WEAPONS[w];
  me.nextShot = now + (alt ? def.altRate : def.rate) * 1000;
  me.swing = 1;
  me.swingAlt = alt;
  const o = eyePos(), d = aimDir(me.yaw, me.pitch);
  audio.play('knife');
  const tr = localTrace(o, d, def.range);
  if (tr.hitR) fx.blood(tr.end);
  else if (tr.wall) fx.sparks(tr.end, tr.wall.n);
  net.send({ t: 'shoot', o, d, w, alt, rt: serverNow() - interpMs });
  stopEmote();
}

function throwNade(kind, strong = true) {
  if (me.inv[kind] <= 0) return;
  const o = eyePos(), d = aimDir(me.yaw, me.pitch + (strong ? 0.08 : 0.2));
  const wall = coll.raycast(o, d, 0.6, 'move');
  const k = wall ? 0 : 0.4;
  const start = [o[0] + d[0] * k, o[1] + d[1] * k - 0.1, o[2] + d[2] * k];
  const sp = strong ? 21 : 10;
  const v = [d[0] * sp + me.v[0] * 0.5, d[1] * sp + (strong ? 1.5 : 1) + me.v[1] * 0.3, d[2] * sp + me.v[2] * 0.5];
  net.send({ t: 'nade', k: kind, o: start, v });
  audio.play('throw');
  me.inv[kind]--;
  me.nextShot = performance.now() + 500;
  me.swing = 1;
  me.swingAlt = false;
  switchSlot(me.inv[kind] > 0 ? kind : bestSlot(), true);
}

// Grenades: pressing the button pulls the pin and holds the grenade ready; letting go throws it.
function holdNade(strong) {
  const id = current();
  if (!WEAPONS[id].grenade || me.nadeHold || !me.alive || me.driving != null) return;
  const now = performance.now();
  if (now < me.nextShot || now < me.drawUntil || game.phase === 'freeze' || ui.chat) return;
  me.nadeHold = { kind: id, strong, at: now };
  audio.play('pin');
}
function releaseNade(strong) {
  const h = me.nadeHold;
  if (!h || h.strong !== strong) return;
  me.nadeHold = null;
  if (!me.alive || current() !== h.kind || game.phase === 'freeze') return;
  throwNade(h.kind, strong);
}

function tryFire(now) {
  const id = current(), def = WEAPONS[id];
  stopEmote();
  if (now < me.nextShot || now < me.drawUntil || me.reload || id === 'c4') return;
  if (def.melee) { knife(false); return; }
  if (def.grenade) return; // thrown when the button is released (see holdNade)
  if (!def.auto && !me.triggerFresh) return;
  me.triggerFresh = false;
  if (def.mortar) { mortarFire(now); return; }
  if (id === 'drone') { launchDrone(now); return; }
  if (id === 'tracker') { trk.scan(); return; } // phone tracker: a scan
  if (def.device) { placeJammer(now); return; }
  if (def.mine) { layMine(id, now); return; }
  if (def.satchel) { throwSatchel(now); return; }
  if (id === 'phone') { detonateSatchels(now); return; }
  if (def.mounted) {
    me.nextShot = now + def.rate * 1000;
    me.lastFire = now;
    fireBullet(id, def, now);
    return;
  }
  const item = currentItem();
  if (!item) return;
  if (item.mag <= 0) {
    audio.play('empty');
    me.nextShot = now + 250;
    if (item.res > 0) startReload();
    return;
  }
  item.mag--;
  me.nextShot = now + def.rate * 1000;
  me.lastFire = now;
  fireBullet(id, def, now);
}

// ---------------------------------------------------------------- mines
// Laying (Mouse1 with a mine in hand: on the floor a step in front of you), showing the ones down (your team's
// always, with a green ring; an enemy's only within MINE.seen metres), and defusing an enemy's (hold E nearby).
// The server owns them: 'mines' messages carry the list; it sets them off (see updateMines in server.js).
function layMine(k, now) {
  if (!me.onGround) return;
  const fx_ = -Math.sin(me.yaw), fz = -Math.cos(me.yaw);
  const from = [me.p[0], me.p[1] + 0.3, me.p[2]];
  if (coll.raycast(from, [fx_, 0, fz], 1.1, 'move')) { hud.small('No room to lay a mine here', 2); return; }
  const at = [me.p[0] + fx_ * 0.9, me.p[1] + 0.3, me.p[2] + fz * 0.9];
  const floor = coll.raycast(at, [0, -1, 0], 1.2, 'solid');
  if (!floor) { hud.small('Lay the mine on the ground', 2); return; }
  net.send({ t: 'mine', k, p: [at[0], at[1] - floor.t, at[2]], yaw: me.yaw });
  audio.play('plant');
  me.inv[k]--;
  me.nextShot = now + 1000;
  if (me.inv[k] <= 0) switchSlot(bestSlot(), true);
}

const mineModels = new Map(); // id -> { obj, m }
const mineFriendly = m => m.owner === me.id || (!isDM() && m.team === me.team);
function clearMineModels() {
  for (const { obj } of mineModels.values()) scene.remove(obj);
  mineModels.clear();
}
const mineModelOf = {}, mineRing = {};
function syncMines(list) {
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
function updateMineModels() {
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
function mineToDefuse() {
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
function placeJammer(now) {
  if (!me.onGround) return;
  const fx_ = -Math.sin(me.yaw), fz = -Math.cos(me.yaw);
  const clear = !coll.raycast([me.p[0], me.p[1] + 0.3, me.p[2]], [fx_, 0, fz], 1.0, 'move');
  const at = clear ? [me.p[0] + fx_ * 0.7, me.p[1] + 0.3, me.p[2] + fz * 0.7] : [me.p[0], me.p[1] + 0.3, me.p[2]];
  const floor = coll.raycast(at, [0, -1, 0], 1.2, 'solid');
  if (!floor) { hud.small('Put the jammer down on the ground', 2); return; }
  net.send({ t: 'jammer', p: [at[0], at[1] - floor.t, at[2]], yaw: me.yaw });
  audio.play('plant');
  me.inv.jammer--;
  me.nextShot = now + 1000;
  if (me.inv.jammer <= 0) switchSlot(bestSlot(), true);
}
const jammerModels = new Map(); // id -> { obj, p }
let jammerModel = null;
function syncJammers(list) {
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
function clearJammerModels() { syncJammers([]); }
// Per frame: the blinking light and the hum.
function updateJammers(now) {
  const on = Math.floor(now / 450) % 3 === 0;
  for (const [id, e] of jammerModels) {
    e.led.visible = on;
    audio.hum(id, e.hum);
  }
}
function jammedHere() {
  if (!me.alive || (me.team !== 'CT' && !(me.team === 'T' && trk.on()))) return false; // (phone tracker: a jammer cuts the Ts' phones too)
  for (const e of jammerModels.values()) if (Math.hypot(me.p[0] - e.p[0], me.p[1] - e.p[1], me.p[2] - e.p[2]) < JAMMER.radius) return true;
  return false;
}
const JAM_HINT = 'Radar jammed — a signal jammer is near (listen for the hum and shoot it)';

// ---------------------------------------------------------------- satchel charge
// Mouse1 throws it (the server flies it and sticks it to what it hits, see onSatchel in server.js); from then on 6
// gives the phone, and Mouse1 with the phone sets off all of ours. Everyone sees them (a red light blinking, a quiet
// chirp); an enemy's can be defused with E. On a car the model rides on the car's own model.
const satchelModels = new Map(); // id -> { obj, s }
let satchelThrownAt = -1e9;
// Our own, set off-able: thrown in this life (or just thrown and still flying).
const phoneLive = () => me.alive && (performance.now() - satchelThrownAt < 3000 || [...satchelModels.values()].some(({ s }) => s.owner === me.id && s.seq === me.spawnSeq));
function throwSatchel(now) {
  if (!(me.inv.satchel > 0)) return;
  const o = eyePos(), d = aimDir(me.yaw, me.pitch + 0.08);
  const k = coll.raycast(o, d, 0.6, 'move') ? 0 : 0.4;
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
function detonateSatchels(now) {
  net.send({ t: 'satchel', det: 1 });
  audio.play('click');
  me.nextShot = now + 500;
  me.kick = 0.3;
}
function clearSatchelModels() {
  for (const { obj } of satchelModels.values()) obj.parent?.remove(obj);
  satchelModels.clear();
}
const _up = new THREE.Vector3(0, 1, 0), _sn = new THREE.Vector3();
function syncSatchels(list) {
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
function updateSatchelModels(now) {
  for (const e of satchelModels.values()) {
    const ph = (now / 1000 + e.s.id * 0.37) % 1.2;
    e.obj.userData.led.visible = ph < 0.15;
    if (ph < 0.15 && !e.chirped) { e.chirped = true; if ((now / 1200 + e.s.id) % 2 < 1) audio.play('satbeep', satchelPos(e)); }
    else if (ph >= 0.15) e.chirped = false;
  }
}
// An enemy satchel close enough to defuse (E).
function satchelToDefuse() {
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
const satchelFlights = [];
function updateSatchelFlights(now) {
  for (let i = satchelFlights.length - 1; i >= 0; i--) {
    const f = satchelFlights[i], t = (now - f.at) / 1000;
    if (t * 1000 >= f.ms) { scene.remove(f.obj); satchelFlights.splice(i, 1); continue; }
    f.obj.position.set(f.o[0] + f.v[0] * t, f.o[1] + f.v[1] * t - 7.5 * t * t, f.o[2] + f.v[2] * t); // (NADE gravity 15)
    f.obj.rotation.x += 0.2;
  }
}

// Ghillie camouflage: H switches it on and off. We can't see ourselves fade, so the HUD says when we're hidden
// (same rule as the server: on, and not just after a shot).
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
function launchDrone(now) {
  if (me.drone || !(me.inv.drone > 0)) return;
  if (!me.onGround) { hud.small('Stand on the ground to launch the drone', 2); return; }
  const eye = eyePos(), f = [-Math.sin(me.yaw), 0, -Math.cos(me.yaw)];
  let start = [eye[0] + f[0] * 0.6, eye[1] + 0.1, eye[2] + f[2] * 0.6];
  if (coll.raycast(eye, f, 0.9, 'move')) start = [eye[0], eye[1] + 0.35, eye[2]];
  me.drone = { id: null, p: start, v: [0, 2.5, 0], yaw: me.yaw, pitch: -0.15, roll: 0, state: 'fly', bomb: DRONE.bombs, hp: DRONE.hits, hitAt: 0, until: now + DRONE.battery * 1000, t: 0, sentAt: 0, sig: 1, sigAt: 0, jam: false };
  me.inv.drone = 0;
  stopEmote();
  net.send({ t: 'drone', launch: 1, p: start.map(v => Math.round(v * 1000) / 1000), yaw: me.yaw });
  audio.play('dronestart', start);
}
function endDrone(why) {
  if (!me.drone) return;
  me.drone = null;
  droneOverlay().el.style.display = 'none';
  if (why && DRONE_WHY[why]) hud.small(DRONE_WHY[why], 3);
  if (me.alive) switchSlot(why === 'recovered' ? 'drone' : bestSlot(), true);
}
function droneBomb() {
  const d = me.drone;
  if (!d || d.state !== 'fly') return;
  if (!d.bomb) { hud.small('No bombs left: dive into them (right mouse), or fly back and land by yourself', 2.5); return; }
  d.bomb--;
  net.send({ t: 'drone', drop: 1, p: d.p });
}
function droneDive() {
  const d = me.drone;
  if (!d || d.state !== 'fly') return;
  d.state = 'dive';
  net.send({ t: 'drone', dive: 1, p: d.p });
}
function releaseDrone() {
  if (!me.drone) return;
  net.send({ t: 'drone', release: 1 });
  endDrone('released');
}

function updateDroneFlight(dt, now) {
  const d = me.drone;
  me.crouch = true;
  me.v = [0, 0, 0];
  d.t += dt;
  if (d.state !== 'fly' && d.state !== 'dive') return;
  const free = !ui.chat && locked && game.phase !== 'freeze';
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
  const boxes = coll.move(null, d.p, 4);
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
  const b = map.bounds;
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
    d.sig = droneSignal(dist, !!coll.raycast(eye, to.map(v => v / dist), dist, 'solid'));
    d.jam = [...jammerModels.values()].some(e => Math.hypot(d.p[0] - e.p[0], d.p[1] - e.p[1], d.p[2] - e.p[2]) < JAMMER.radius);
  }
}

function droneCamera() {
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
function updateDroneHud(now) {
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
  const ground = coll.raycast(d.p, [0, -1, 0], 60, 'move');
  o.tl.innerHTML = `<span style="color:#ff4a3a">●</span> REC<br>SIG ${'▮'.repeat(bars)}${'▯'.repeat(5 - bars)}<br>BAT ${Math.round((left / DRONE.battery) * 100)}% (${Math.ceil(left)} s)` +
    `<br><span style="color:${hp < DRONE.hits ? '#ff7a4a' : 'inherit'}">HULL ${'▮'.repeat(hp)}${'▯'.repeat(DRONE.hits - hp)}</span>`;
  o.tr.innerHTML = `${d.bomb ? `BOMBS ${d.bomb}` : 'NO BOMBS'}<br>ALT ${ground ? ground.t.toFixed(1) : '--'} m${d.state === 'dive' ? '<br><span style="color:#ff4a3a">DIVE</span>' : ''}`;
  o.mid.style.display = d.jam || d.sig < 0.25 || left < 6 ? '' : 'none';
  o.mid.textContent = d.jam ? 'SIGNAL JAMMED' : d.sig < 0.25 ? 'WEAK SIGNAL — TURN BACK' : 'BATTERY LOW';
}

// Everyone's drones from the snapshot: drawn where they fly (a moment in the past, like the players), props
// spinning, buzzing; your own isn't drawn while you fly it (you're its camera).
const droneModels = new Map(); // id -> { obj, buf, owner, state, bomb }
function onDroneSnapshot(list, time) {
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
function clearDroneModels() { onDroneSnapshot([], 0); }
function updateDroneModels(dt, now) {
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

function toggleCamo() {
  if (!me.camo) { hud.small('You do not own ghillie camouflage (buy menu -> Mines & camo).', 2); return; }
  me.camoOn = !me.camoOn;
  net.send({ t: 'camo', on: me.camoOn });
  audio.play('click');
  hud.small(me.camoOn ? 'Camouflage ON' : 'Camouflage OFF', 1.5);
}
const camoHidden = now => !!(me.camo && me.camoOn && me.alive && now - (me.lastFire || 0) >= CAMO.still * 1000);

// Radar red dots (not in Deathmatch or Hide and Seek): the enemies someone on our team (a player or a bot) sees
// right now — the server decides and sends only those (m.sp) — and, when sight of one is lost, a hollow ring where it
// was last seen, fading over SPOT_FADE seconds. Dead players and spectators see everyone, like the team bar.
const SPOT_FADE = 3;
const spotted = new Map(), lostSpots = new Map(); // id -> [x, 0, z]; id -> { p, at }
const spotsOn = () => !isDM() && !isHNS();
function onSpotted(list) {
  const now = performance.now(), cur = new Set();
  for (const [id, x, z] of list || []) { cur.add(id); spotted.set(id, [x, 0, z]); lostSpots.delete(id); }
  for (const [id, p] of spotted) {
    if (cur.has(id)) continue;
    spotted.delete(id);
    if (remotes.get(id)?.alive) lostSpots.set(id, { p, at: now }); // (no ring for one that just died)
  }
}
function radarEnemies(now) {
  const out = [];
  if (!spotsOn() || !inTeamName(me.team)) return out;
  if (!me.alive) {
    for (const r of remotes.values()) if (r.alive && !isMate(r)) out.push({ p: r.p });
    return out;
  }
  for (const p of spotted.values()) out.push({ p });
  for (const [id, s] of lostSpots) {
    const age = (now - s.at) / 1000;
    if (age >= SPOT_FADE || !remotes.get(id)?.alive) { lostSpots.delete(id); continue; }
    out.push({ p: s.p, fade: 1 - age / SPOT_FADE });
  }
  return out;
}

// Pings: the middle mouse button puts a "!" on the team's radar where we're looking.
const pings = [];
function sendPing() {
  if (ug.blocked()) return; // underground: no signal down there
  const o = eyePos(), d = aimDir(me.yaw, me.pitch);
  const t = coll.raycast(o, d, PING.range, 'bullet')?.t ?? 60;
  net.send({ t: 'mark', p: [o[0] + d[0] * t, o[1] + d[1] * t, o[2] + d[2] * t] });
}

// ---------------------------------------------------------------- 82-BM-37 mortar
// Aimed like a real one. Mouse1 sets it up (on open ground: a couple of seconds, then you stay crouched and still).
// You look along the tube: the mouse turns it (the bearing) and raises or lowers it (the elevation, both in Soviet
// mils); the firing table on the panel says how far each elevation throws. Mouse1 fires, E (or switching weapons)
// packs it up. Teammates (or you) press V on a spot to call in a target: its bearing and distance from the mortar
// show on the panel and the radar. After each shell the panel says where it landed: exactly, with a correction, if
// someone on the team saw it go off; roughly if nobody did. The server fires the shell (onMortar in server.js).
// The easy way: right mouse opens a big map — click where the shell should land and the tube lays itself there.
const MORTAR = WEAPONS.mortar;
const skyOpen = p => skyOf(map, coll).open(p);
// open sky, or only a roof the first shell can blast through (cs_mansion's house and shed)
const mortarCanSetUp = p => skyOpen(p) || !!skyOf(map, coll).roofOver(p);
const NO_SKY = 'The mortar needs open sky above it (or just a roof the shell can blast through)';
const elevDeg = mils => (mils * 360) / MILS;
const mortarInfo = { target: null, impact: null };

function mortarFire(now) {
  const m = me.mortar;
  if (!m) {
    if (!me.onGround || inWater(map.water, me.p)) return;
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
function updateMortar(now) {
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
const mortarMap = { open: false, cursor: [0, 0] };
const mortarMin = () => mortarRange(MORTAR.elev[1]);
// Where the tube's bearing and elevation drop the next shell (x, z).
function mortarAimPoint() {
  const b = (mortarBearing() / MILS) * Math.PI * 2, d = mortarRange(me.mortar.elev);
  return [me.p[0] + Math.sin(b) * d, me.p[2] - Math.cos(b) * d];
}
function openMortarMap(open) {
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
  const size = map.bounds.max - map.bounds.min;
  let snap = null, best = size * 0.025;
  for (const t of mortarSnapTargets(now)) {
    const d = Math.hypot(t.p[0] - cx, t.p[2] - cz);
    if (d < best) { best = d; snap = t; }
  }
  const at = snap ? [snap.p[0], snap.p[2]] : [cx, cz];
  const d = Math.hypot(at[0] - me.p[0], at[1] - me.p[2]);
  return { snap, at, d, ok: d >= mortarMin() - 0.5 && d <= MORTAR.maxRange + 0.5 };
}
function moveMortarCursor(dx, dy) {
  // a pixel of mouse is a pixel on the map, whatever its size on screen
  const px = $('mortar-map-canvas').getBoundingClientRect().width || 600;
  const k = (map.bounds.max - map.bounds.min) / px;
  mortarMap.cursor[0] = clamp(mortarMap.cursor[0] + dx * k, map.bounds.min, map.bounds.max);
  mortarMap.cursor[1] = clamp(mortarMap.cursor[1] + dy * k, map.bounds.min, map.bounds.max);
}
function pickMortarSpot() {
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
function drawMortarMap(now, mates) {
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
function aimMortar(dBearing, dElev) {
  const m = me.mortar;
  m.goal = null; // turning it by hand stops laying it on a map spot
  me.yaw -= (dBearing / MILS) * Math.PI * 2;
  me.yaw = Math.atan2(Math.sin(me.yaw), Math.cos(me.yaw));
  m.elev = clamp(m.elev + dElev, MORTAR.elev[0], MORTAR.elev[1]);
}

// Calling in a target (V): the spot you're looking at, for the team's mortar.
function spotTarget() {
  if (ug.blocked()) return; // underground: no signal down there
  const o = eyePos(), d = aimDir(me.yaw, me.pitch);
  const hit = coll.raycast(o, d, 250, 'bullet');
  if (!hit) { hud.small('Look at a spot on the ground to call in a target', 2); return; }
  net.send({ t: 'spot', p: [o[0] + d[0] * hit.t, o[1] + d[1] * hit.t, o[2] + d[2] * hit.t] });
}

// Bearing (mils) and distance from the mortar to a point.
const fromMortar = p => ({ b: bearingOf(p[0] - me.p[0], p[2] - me.p[2]), d: Math.hypot(p[0] - me.p[0], p[2] - me.p[2]) });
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
function updateMortarHud() {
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
function mortarRadarMarks(now) {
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
function placeMortarModel(holder, p, yaw, elev) {
  mortarModel(holder, elevDeg(elev));
  // in front and a little to the right: the gunner sits beside the tube
  holder.position.set(p[0] - Math.sin(yaw) * 0.55 + Math.cos(yaw) * 0.4, p[1], p[2] - Math.cos(yaw) * 0.55 - Math.sin(yaw) * 0.4);
  holder.rotation.set(0, yaw, 0);
}
let ownMortar = null;
function updateOwnMortarModel() {
  const m = me.mortar;
  if (m && !ownMortar) { ownMortar = new THREE.Group(); scene.add(ownMortar); }
  if (!ownMortar) return;
  ownMortar.visible = !!m && m.phase === 'aim';
  if (ownMortar.visible) placeMortarModel(ownMortar, me.p, me.yaw, m.elev);
}

function startReload() {
  const item = currentItem(), id = current(), def = WEAPONS[id];
  if (!me.alive || !item || me.reload || !def.mag || item.mag >= def.mag || item.res <= 0) return;
  const now = performance.now();
  me.reload = { slot: me.slot, start: now, until: now + def.reload * 1000, dur: def.reload * 1000 };
  me.scope = 0;
  me.resumeScope = 0;
  me.shotsFired = 0;
  net.send({ t: 'reload', w: id });
  audio.play('reload', null, id);
}

function finishReload() {
  const r = me.reload;
  me.reload = null;
  const item = me.inv[r.slot];
  if (!item) return;
  const n = Math.min(WEAPONS[item.id].mag - item.mag, item.res);
  item.mag += n;
  item.res -= n;
}

function secondary() {
  if (!me.alive) return;
  const id = current(), def = WEAPONS[id];
  if (def.zoom && !me.reload && performance.now() >= me.drawUntil) {
    const steps = def.sniper && settings.doubleScope === false ? 1 : def.zoom.length; // (off: snipers only zoom once)
    me.scope = (me.scope + 1) % (steps + 1);
    me.resumeScope = 0;
    audio.play('click');
  } else if (id === 'knife' || id === 'claws') {
    knife(true);
  } else if (def.grenade) {
    holdNade(false);
  } else if (def.mortar && me.mortar?.phase === 'aim') {
    openMortarMap(true);
  } else if (id === 'phone') xp.dms(); // explosives: the dead man's switch

}

function canPlantHere() {
  return me.alive && me.inv.c4 && game.phase === 'live' && !!siteAt(map, me.p) && me.onGround;
}
function canDefuseHere() {
  const b = game.bomb;
  return me.alive && me.team === 'CT' && b.s === 'planted' && game.phase === 'live' &&
    Math.hypot(me.p[0] - b.p[0], me.p[1] - b.p[1], me.p[2] - b.p[2]) < 1.8;
}
function nearestDrop() {
  let best = null, bd = 1.8;
  for (const [, w, x, y, z] of dropList) {
    const d = Math.hypot(me.p[0] - x, me.p[2] - z);
    if (d < bd && Math.abs(me.p[1] - y) < 1.3 && (w !== 'c4' || me.team === 'T')) { bd = d; best = w; }
  }
  return best;
}

function startUse(src) {
  if (src === 'key') me.usingKey = true; else me.usingMouse = true;
  net.send({ t: 'use', on: true });
}
function stopUse(src) {
  const was = me.usingKey || me.usingMouse;
  if (src === 'key') me.usingKey = false; else me.usingMouse = false;
  if (was && !me.usingKey && !me.usingMouse) net.send({ t: 'use', on: false });
}

function die() {
  if (!me.alive) return;
  if (me.drone) endDrone(null);
  gadgets.died();
  rope.died(); // rope
  heliC.died(); // heli
  if (me.emote) stopEmote();
  if (me.driving != null || me.riding) leaveCar(null);
  me.alive = false;
  me.deathAt = performance.now();
  me.reload = null;
  me.scope = 0;
  me.act = null;
  me.specId = null;
  me.flashlight = false;
  stopUse('key');
  stopUse('mouse');
  audio.play('death');
  closeBuy();
}

// ---------------------------------------------------------------- buying

function buyBlockReason() {
  if (!me.alive) return 'You must be alive to buy.';
  if (game.phase === 'warmup') return '';
  if (isGG()) return 'There is no buying in Gun Game — kill to get the next weapon.';
  if (isHNS()) return 'There is no buying in Hide and Seek.';
  if (isDM()) return '';
  if (game.cfg.party?.weapon && game.cfg.gameMode === 'classic') return `Party mode: ${WEAPONS[game.cfg.party.weapon].name} only — no buying.`;
  if (game.phase !== 'freeze' && game.phase !== 'live') return 'You cannot buy right now.';
  if (isZM()) {
    if (me.zombie) return 'Zombies can\'t buy anything.';
    const el = game.el + (performance.now() - game.snapRecv) / 1000;
    return el > game.cfg.freezeTime + (game.cfg.zombieCountdown || 12) + game.cfg.buyTime ? 'Buy time is over.' : '';
  }
  const elapsed = game.el + (performance.now() - game.snapRecv) / 1000;
  if (elapsed > game.cfg.freezeTime + game.cfg.buyTime) return `${game.cfg.buyTime} seconds have passed. You can't buy anything now!`;
  if (!inBuyZone(map, me.team, me.p)) return 'You are not in a buy zone.';
  return '';
}

function priceOf(id) {
  if (isDM()) return 0;
  if (id === 'vesthelm' && me.armor >= 100 && !me.helmet) return 350;
  return itemInfo(id).price;
}

function owns(id) {
  const def = WEAPONS[id];
  if (def?.grenade || def?.mine || def?.device || def?.satchel) return me.inv[id] >= def.max;
  if (id === 'camo') return me.camo;
  if (def) return me.inv[slotKey(id)]?.id === id;
  if (id === 'vest') return me.armor >= 100;
  if (id === 'vesthelm') return me.armor >= 100 && me.helmet;
  if (id === 'kit') return me.kit;
  if (id === 'nvg') return me.nvg;
  if (id === 'adren') return !!me.inv?.adren; // wounds: the adrenaline syringe
  if (id === 'sup') return !!me.inv?.sup; // closecombat: the suppressor
  return false;
}

function buy(id) {
  net.send({ t: 'buy', item: id });
  me.roundBuys.push(id);
}

function ammoLabel(action) {
  const cost = ammoCost(action === 'ammo1' ? me.inv.primary : me.inv.secondary);
  return cost ? `$${cost.price}` : 'full';
}

// Why an item can't be bought at all (shown on it, greyed), or ''.
function cantBuy(id) {
  const i = itemInfo(id);
  if (!availableTo(id, me.team)) return `${i.team === 'CT' ? 'CT' : 'T'} only`;
  if (id === 'rpg' && !game.cfg.rpg7) return 'Off (admin)';
  if (id === 'kit' && (game.mode !== 'bomb' || game.cfg.gameMode !== 'classic')) return 'Bomb maps only';
  if (id === 'adren' && (game.mode === 'elim' || game.cfg.gameMode !== 'classic')) return 'Classic only'; // wounds: no downed state elsewhere
  if (isZM() && (MINES.includes(id) || id === 'camo' || id === 'mortar' || id === 'jammer' || id === 'satchel' || id === 'drone')) return 'Not in Zombie';
  return '';
}

// Bought this round and still yours, while you can still buy: it can be sold back (right-click).
const refundable = id => !buyBlockReason() && me.roundBuys.includes(id) &&
  (WEAPONS[id]?.grenade || WEAPONS[id]?.mine || WEAPONS[id]?.device || WEAPONS[id]?.satchel ? me.inv[id] > 0 : id === 'vest' || id === 'vesthelm' ? me.armor > 0 : owns(id));

// The buy menu (buymenu.js). Open, it frees the mouse to point and click; closed, the game takes it back.
const buyUI = new BuyMenu($('buymenu'), {
  money: () => me.money,
  owns,
  price: priceOf,
  why: cantBuy,
  blocked: buyBlockReason,
  refundable,
  ammo: ammoLabel,
  buy: id => { if (!cantBuy(id) && !buyBlockReason()) buy(id); else if (buyBlockReason()) hud.small(buyBlockReason()); },
  sell: id => { if (refundable(id)) net.send({ t: 'sell', item: id }); },
  autobuy: () => autobuy(),
  rebuy: () => rebuy(),
  close: () => closeBuy(),
  bet: { open: () => betUI.open(), shown: () => betUI.shown() }, // bet feature: the footer's "F3 Bet"
});

// bet feature: the F3 bet panel, the bet lines in the chat and the HUD tracker (bet.js)
const betUI = new BetPanel({
  me: () => me, game: () => game, send: m => net.send(m), lock: () => lock(), overlays: () => updateOverlays(),
  buyOpen: () => buyUI.isOpen, small: (text, secs) => hud.small(text, secs), play: s => audio.play(s),
});

function openBuy(column = null) {
  if (!me.alive || me.team === 'SPEC') return;
  if (buyUI.isOpen) { closeBuy(); return; }
  if (menu.isOpen) menu.close();
  buyUI.open(column);
  if (document.pointerLockElement) document.exitPointerLock();
}

function closeBuy() {
  if (!buyUI.isOpen) return;
  buyUI.close();
  lock();
}

// F1: best rifle you can afford, then armor, kit and grenades.
function autobuy() {
  if (buyBlockReason()) { hud.small(buyBlockReason()); return; }
  let money = me.money;
  const list = [];
  const want = (id, price) => { if (price <= money) { list.push(id); money -= price; return true; } return false; };
  if (!me.inv.primary) {
    const prefs = me.team === 'CT' ? ['m4a1', 'famas', 'mp5', 'tmp'] : ['ak47', 'galil', 'mp5', 'mac10'];
    for (const id of prefs) if (want(id, WEAPONS[id].price)) break;
  }
  if (me.armor < 100 || !me.helmet) want('vesthelm', me.armor >= 100 ? 350 : 1000) || (me.armor < 100 && want('vest', 650));
  if (me.team === 'CT' && !me.kit) want('kit', 200);
  list.push('ammo1', 'ammo2');
  if (!me.inv.flash) want('flash', 200);
  if (!me.inv.he) want('he', 300);
  list.forEach(buy);
}

function rebuy() {
  if (buyBlockReason()) { hud.small(buyBlockReason()); return; }
  if (!me.lastBuys.length) { hud.small('Nothing to rebuy yet.'); return; }
  me.lastBuys.forEach(buy);
}

function radioMenu(key) {
  const r = RADIO[key];
  return {
    id: `radio-${key}`,
    title: r.title,
    build: () => ({ items: r.items.map((text, n) => ({ label: text, select: () => net.send({ t: 'radio', menu: key, n }) })) }),
  };
}

const teamMenu = {
  id: 'team',
  title: 'Select team',
  build: () => ({
    items: [
      { label: 'Terrorist Forces', select: () => net.send({ t: 'team', team: 'T' }) },
      { label: 'Counter-Terrorist Forces', select: () => net.send({ t: 'team', team: 'CT' }) },
      { label: 'Auto-select', select: () => net.send({ t: 'team', team: pickTeam('auto') }) },
      { label: 'Spectate', select: () => net.send({ t: 'team', team: 'SPEC' }) },
    ],
  }),
};

function pickTeam(team) {
  if (team === 'auto') {
    const nt = game.roster.filter(p => p.team === 'T' && p.id !== me.id).length;
    const nct = game.roster.filter(p => p.team === 'CT' && p.id !== me.id).length;
    team = nt < nct ? 'T' : nct < nt ? 'CT' : Math.random() < 0.5 ? 'T' : 'CT';
  }
  return team;
}

// ---------------------------------------------------------------- remote players

function updateTag(r) {
  if (r.tag) {
    r.model.remove(r.tag);
    r.tag.material.map.dispose();
    r.tag.material.dispose();
    r.tag = null;
  }
  if (isMate(r)) {
    r.tag = createNameTag(r.name, TEAM_COLOR[r.team]);
    r.model.add(r.tag);
  }
}

// Zombie mode: Terrorists are the zombies (after warmup).
const lookFor = team => (isZM() && team === 'T' && game.phase !== 'warmup' ? 'Z' : team);

function addRemote(id, team) {
  const look = lookFor(team);
  const model = createPlayerModel(look);
  scene.add(model);
  const r = { id, team, look, model, buf: [], alive: true, w: null, fl: 0, name: nameOf(id), tag: null, p: [0, 0, 0], c: 0, yaw: 0, pitch: 0, walk: 0, stepAcc: 0, lastP: null, deadT: 0, radioUntil: 0 };
  remotes.set(id, r);
  updateTag(r);
  return r;
}

function removeRemote(r) {
  scene.remove(r.model);
  dropGlint(scene, r); // scope glint
  disposeOwn(r.model);
  if (r.mortarSet) scene.remove(r.mortarSet);
  remotes.delete(r.id);
}

function sampleRemote(r, rt) {
  const b = r.buf;
  let a = b[0], c = b[b.length - 1], f = 0;
  if (rt <= a.t) c = a;
  else if (rt >= c.t && b.length > 1 && c.alive && b[b.length - 2].alive && rt - c.t < 150) {
    // the next snapshot is late: keep them going the way they were (up to 150 ms) instead of freezing them
    const p = b[b.length - 2], k = Math.min(rt - c.t, 150) / (c.t - p.t || 1);
    return { p: [c.p[0] + (c.p[0] - p.p[0]) * k, c.p[1], c.p[2] + (c.p[2] - p.p[2]) * k], yaw: c.yaw, pitch: c.pitch, c: c.c, alive: c.alive, w: c.w, pose: c.pose };
  } else if (rt >= c.t) a = c;
  else {
    for (let i = b.length - 1; i > 0; i--) {
      if (b[i - 1].t <= rt && rt <= b[i].t) {
        a = b[i - 1]; c = b[i];
        f = (rt - a.t) / (c.t - a.t || 1);
        break;
      }
    }
  }
  return {
    p: [lerp(a.p[0], c.p[0], f), lerp(a.p[1], c.p[1], f), lerp(a.p[2], c.p[2], f)],
    yaw: a.yaw + angleDiff(a.yaw, c.yaw) * f,
    pitch: lerp(a.pitch, c.pitch, f),
    c: f < 0.5 ? a.c : c.c,
    alive: (f < 0.5 ? a : c).alive,
    w: (f < 0.5 ? a : c).w,
    pose: (f < 0.5 ? a : c).pose,
  };
}

// Render time for other players: normally slightly in the past for smooth interpolation;
// during the kill cam it is the replay clock.
const renderTime = () => (killcam ? killcam.t : serverNow() - interpMs);

let specActive = false;

function updateRemotes(dt) {
  const rt = renderTime();
  for (const r of remotes.values()) {
    if (!r.buf.length) { r.model.visible = false; continue; }
    const s = sampleRemote(r, rt);
    elevator.remote(s.p, rt); // elevator: someone in the lift is drawn where the lift is now
    const alive = killcam ? s.alive !== 0 : r.alive;
    if (killcam && s.w && s.w !== r.model.userData.gunId) setPlayerWeapon(r.model, s.w);
    const moved = r.lastP ? Math.hypot(s.p[0] - r.lastP[0], s.p[2] - r.lastP[2]) : 0;
    const speed = dt > 0 ? moved / dt : 0;
    r.lastP = s.p;
    Object.assign(r, { p: s.p, c: s.c, yaw: s.yaw, pitch: s.pitch });
    r.model.position.set(...s.p);
    r.model.rotation.y = s.yaw;
    if (alive) {
      if (r.model.userData.torn) { mendModel(r.model); r.model.userData.gibAll = false; }
      r.walk += moved * 3.2;
      r.model.rotation.x = 0;
      r.deadT = 0;
      posePlayer(r.model, s.c, s.pitch, r.walk, Math.min(1, speed / 4));
      const em = r.emote && EMOTE[r.emote.id];
      if (em && performance.now() - r.emote.start < em.secs * 1000) poseEmote(r.model, r.emote.id, (performance.now() - r.emote.start) / 1000);
      else if (r.emote) { r.emote = null; clearEmote(r.model); showEmoteLabel(r, null); }
      shieldPoseRemote(r); // shield: the arm round a held hostage's neck
      if (!killcam) breathe(r, speed, dt); // breath: puffs in the cold
      if (speed > 4 && speed < 15 && !killcam) {
        r.stepAcc += moved;
        if (r.stepAcc > 2.4) { r.stepAcc = 0; audio.play('step', s.p, surfaceAt(s.p)); }
      }
    } else {
      r.deadT += dt;
      r.model.rotation.x = Math.min(Math.PI / 2, r.deadT * 5);
    }
    r.model.userData.light.visible = alive && !!(r.fl & 1);
    glint(scene, r, alive && !!(r.fl & 2) && !!WEAPONS[s.w]?.sniper && !killcam, camera.position); // scope glint: scoped in with a sniper rifle (snapshot flags: 2)
    setFaded(r.model, alive && r.hidden && !isMate(r));
    // far away, a body's shadow isn't worth drawing
    const near = camera.position.distanceToSquared(r.model.position) < 900;
    if (r.model.userData.shadow !== near) { r.model.userData.shadow = near; r.model.traverse(o => { if (o.isMesh) o.castShadow = near; }); }
    const deployed = alive && !!r.mo && !killcam;
    if (deployed && !r.mortarSet) { r.mortarSet = new THREE.Group(); scene.add(r.mortarSet); }
    if (r.mortarSet) { r.mortarSet.visible = deployed; if (deployed) placeMortarModel(r.mortarSet, s.p, s.yaw, r.mo); }
    if (r.model.userData.gun) r.model.userData.gun.visible = !deployed;
    gadgets.pose(r, alive ? s.pose || 0 : 0); // (hanging from the zip line...)
    r.model.userData.headG.scale.setScalar(bigHeads());
    if (r.tag) r.tag.visible = alive;
    r.model.visible = !(!me.alive && me.specId === r.id && specActive) && !(killcam && killcam.killer === r.id) && !(!alive && r.model.userData.gibAll);
  }
}

// ---------------------------------------------------------------- world objects

function syncDrops(list) {
  dropList = list;
  const seen = new Set();
  for (const [id, w, x, y, z] of list) {
    seen.add(id);
    let d = drops.get(id);
    if (!d) {
      d = createDropModel(w);
      d.rotation.y = (id * 2.399) % (Math.PI * 2);
      scene.add(d);
      drops.set(id, d);
    }
    d.position.set(x, y, z);
  }
  for (const [id, d] of drops) if (!seen.has(id)) { scene.remove(d); drops.delete(id); }
}

function syncBomb(b) {
  if (b.s === 'planted' || (b.s === 'defused' && plantedBomb)) {
    if (!plantedBomb) {
      plantedBomb = createPlantedBomb();
      scene.add(plantedBomb);
      nextBeep = 0;
    }
    plantedBomb.position.set(...b.p);
  } else if (plantedBomb) {
    scene.remove(plantedBomb);
    plantedBomb = null;
  }
}

function updateBomb(now) {
  if (!plantedBomb) return;
  const led = plantedBomb.userData.led;
  if (game.bomb.s !== 'planted') { led.visible = false; return; }
  const tl = Math.max(0, game.bomb.tl - (now - game.snapRecv) / 1000);
  if (now >= nextBeep) {
    audio.play('beep', game.bomb.p);
    led.visible = true;
    setTimeout(() => { led.visible = false; }, 90);
    nextBeep = now + (0.12 + 0.9 * clamp(tl / 40, 0, 1)) * 1000;
  }
}

// ---------------------------------------------------------------- cars & light switches

const cars = new Map(); // id -> { id, model, buf, p, yaw, speed, steer, driver }

function buildCars() {
  for (const c of cars.values()) scene.remove(c.model);
  cars.clear();
  me.driving = null;
  me.car = null;
  (map.vehicles || []).forEach((v, id) => {
    const model = v.type === 'pickup' ? createPickupModel(v.color) : createCarModel(v.color);
    model.scale.setScalar(CAR.scale); // (smaller cars, shared/vehicles.js)
    scene.add(model);
    cars.set(id, { id, type: v.type || 'car', model, buf: [], p: [v.p[0], 0, v.p[1]], yaw: v.yaw, speed: 0, steer: 0, driver: 0, hp: CAR.hp, riders: v.type === 'pickup' ? [0] : [0, 0], wrecked: false, smokeAt: 0 });
  });
  syncCollisionCars();
}

function syncCollisionCars() {
  coll.cars = [...cars.values()].map(c => (me.car && c.id === me.driving ? { id: c.id, p: me.car.p, yaw: me.car.yaw } : { id: c.id, p: c.p, yaw: c.yaw }));
}

function onCarSnapshot(list, time) {
  for (const [id, x, y, z, yaw, speed, steer, driver, hp = CAR.hp, r1 = 0, r2 = 0, wrecked = 0] of list || []) {
    const c = cars.get(id);
    if (!c) continue;
    c.hp = hp;
    c.riders = c.type === 'pickup' ? [r1] : [r1, r2];
    if (!!wrecked !== c.wrecked) { c.wrecked = !!wrecked; setWrecked(c.model, c.wrecked); }
    const last = c.buf[c.buf.length - 1];
    if (last && Math.hypot(last.p[0] - x, last.p[2] - z) > 6) c.buf = [];
    c.buf.push({ t: time, p: [x, y, z], yaw, speed, steer });
    if (c.buf.length > 30) c.buf.shift();
    c.driver = driver;
  }
}

function updateCars(dt) {
  const rt = renderTime();
  for (const c of cars.values()) {
    if (me.car && c.id === me.driving) {
      Object.assign(c, { p: me.car.p.slice(), yaw: me.car.yaw, speed: me.car.speed, steer: me.car.steer });
    } else if (c.buf.length) {
      const b = c.buf;
      let a = b[0], n = b[b.length - 1], f = 0;
      if (rt <= a.t) n = a;
      else if (rt >= n.t) a = n;
      else for (let i = b.length - 1; i > 0; i--) if (b[i - 1].t <= rt && rt <= b[i].t) { a = b[i - 1]; n = b[i]; f = (rt - a.t) / (n.t - a.t || 1); break; }
      c.p = [lerp(a.p[0], n.p[0], f), lerp(a.p[1], n.p[1], f), lerp(a.p[2], n.p[2], f)];
      c.yaw = a.yaw + angleDiff(a.yaw, n.yaw) * f;
      c.speed = lerp(a.speed, n.speed, f);
      c.steer = lerp(a.steer, n.steer, f);
    }
    c.model.position.set(c.p[0], c.p[1], c.p[2]);
    c.model.rotation.y = c.yaw;
    animateCar(c.model, c.speed, c.steer, dt);
    const driven = (me.car && c.id === me.driving) || c.driver;
    audio.engine(c.id, [c.p[0], c.p[1] + 0.8, c.p[2]], c.speed, !!driven && !c.wrecked);
    // A damaged car smokes from the bonnet; a wreck burns.
    const now = performance.now();
    if ((c.wrecked || c.hp < CAR.hp * 0.45) && now > c.smokeAt) {
      const f = [-Math.sin(c.yaw), -Math.cos(c.yaw)];
      const hood = [c.p[0] + f[0] * 1.5, c.p[1] + 1.0, c.p[2] + f[1] * 1.5];
      if (c.wrecked) {
        c.smokeAt = now + 90;
        fx.puff([c.p[0] + (Math.random() - 0.5) * 1.2, c.p[1] + 1.2, c.p[2] + (Math.random() - 0.5) * 2.5], 0x1e1c1a, 2.6, 2.4, 1.2);
        fx.puff([c.p[0] + (Math.random() - 0.5) * 1.2, c.p[1] + 0.9, c.p[2] + (Math.random() - 0.5) * 2.5], 0xff7a20, 0.9, 0.35, 0.8);
      } else {
        const heavy = c.hp < CAR.hp * 0.2;
        c.smokeAt = now + (heavy ? 110 : 220);
        fx.puff(hood, heavy ? 0x2a2826 : 0x9a9690, 1.4, 1.8, 0.9);
      }
    }
  }
  syncCollisionCars();
}

// Burnt-out look for a wrecked car (and back to normal when it is repaired).
function setWrecked(model, wrecked) {
  model.traverse(o => {
    if (!o.isMesh) return;
    if (!o.userData.origMat) o.userData.origMat = o.material;
    o.material = wrecked ? new THREE.MeshLambertMaterial({ color: 0x1c1a18 }) : o.userData.origMat;
  });
}

function nearestCar() {
  let best = null, bd = CAR.enterRange;
  for (const c of cars.values()) {
    const d = Math.hypot(me.p[0] - c.p[0], me.p[2] - c.p[2]);
    if (!c.wrecked && (!c.driver || c.riders.includes(0)) && d < bd && Math.abs(me.p[1] - c.p[1]) < 1.5) { bd = d; best = c; }
  }
  return best;
}

function nearestDoor() {
  let best = null, bd = 1.9;
  (map.doors || []).forEach((d, i) => {
    const c = doorCenter(d);
    const dist = Math.hypot(me.p[0] - c[0], me.p[2] - c[2]);
    if (dist < bd && Math.abs(me.p[1] + 1 - c[1]) < 1.6 && game.doors[i] !== 9) { bd = dist; best = { i, dist }; }
  });
  return best;
}

function applyDoors(states) {
  game.doors = states || [];
  coll.setDoors(game.doors);
  world?.setDoors(game.doors);
}

// A light switch faces its room (rot: the plate's facing, [sin, 0, cos]); from behind it (the far side of its wall)
// you can't reach it. Every switch on both Mansion maps faces open floor (checked at the integration, 2026-11-08).
const switchBehind = (sw, p) => (p[0] - sw.p[0]) * Math.sin(sw.rot || 0) + (p[2] - sw.p[2]) * Math.cos(sw.rot || 0) < -0.05;
function nearestSwitch() {
  if (elevator.walledIn(me.p)) return null; // elevator: not through the shaft's walls (the switch is on its outside)
  let best = null, bd = 1.8;
  for (const sw of map.switches || []) {
    const d = Math.hypot(me.p[0] - sw.p[0], me.p[2] - sw.p[2]);
    if (switchBehind(sw, me.p)) continue; // (not from behind its wall, as on the server)
    if (d < bd && Math.abs(me.p[1] + 1.2 - sw.p[1]) < 1.6) { bd = d; best = sw; }
  }
  return best;
}

// Mansion's fuse box: everyone hears the power go down (or come back); coming back, the lights flicker first.
function powerChange(m) {
  audio.play(m.power === 'off' ? 'powerdown' : 'powerup');
  if (m.power === 'off') { applyLights(m.lights); return; }
  const dark = { ...m.lights, power: false };
  for (const g of map.fusebox?.groups || []) dark[g] = false;
  [[0, m.lights], [90, dark], [230, m.lights], [330, dark], [600, m.lights], [680, dark], [900, m.lights]]
    .forEach(([ms, l]) => setTimeout(() => applyLights(l), ms));
}
const atFuseBox = () => !!map.fusebox && me.alive && Math.hypot(me.p[0] - map.fusebox.p[0], me.p[2] - map.fusebox.p[2]) < 1.4 && Math.abs(me.p[1] - map.fusebox.floor) < 0.6;

function applyLights(lights) {
  game.lights = lights || {};
  world?.setLights(game.lights);
  setRooms(map.rooms, game.lights);
}

// Broken walls and furniture (cs_mansion): no collision, not drawn.
function applyBrokenPieces(ids) {
  game.brk = new Set(ids || []);
  coll.setGone(game.brk);
  world?.setBrokenPieces([...game.brk]);
}

function applyBrokenGlass(ids) {
  game.broken = ids || [];
  coll.setBroken(game.broken);
  world?.setBrokenGlass(game.broken);
}

// Local driving: arcade physics on the driver's machine, sent to the server 30x per second.
function updateDriving(dt, now) {
  const c = me.car;
  const frozen = game.phase === 'freeze' || ui.chat || !locked;
  const input = {
    throttle: frozen ? 0 : (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0),
    steer: frozen ? 0 : (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0),
    handbrake: keys.has('Space'),
  };
  ramDoors(c);
  const crash = stepCar(c, input, dt, coll.move(c.id, c.p, 8));
  if (crash > 5) {
    audio.play('crash', [c.p[0], c.p[1] + 0.5, c.p[2]]);
    me.shake = Math.max(me.shake, Math.min(1, crash / 15));
  }
  me.p = seatPos(c);
  me.v = [0, 0, 0];
  me.crouch = true;
  me.eyeH = CAR.scale; // (seated: under the smaller car's roof)
  me.onGround = true;
  // The chase camera drifts back behind the car when you stop moving the mouse.
  me.camIdle += dt;
  if (me.carCam === 'chase' && me.camIdle > 0.8 && Math.abs(c.speed) > 2) me.camYaw -= me.camYaw * Math.min(1, dt * 2.5);
  if (now - me.lastCarSend > 33) {
    me.lastCarSend = now;
    const r3 = v => Math.round(v * 1000) / 1000;
    net.send({ t: 'car', id: c.id, p: c.p.map(r3), yaw: r3(c.yaw), speed: r3(c.speed), steer: r3(c.steer) });
  }
}

// A closed door marked ram just ahead of the car's nose at speed: it's smashed (here at once, so we drive on through;
// the server checks and tells everyone).
function ramDoors(c) {
  if (Math.abs(c.speed) < CAR.ram) return;
  const f = carForward(c.yaw).map(v => v * Math.sign(c.speed)), reach = CAR.offsets[2] + CAR.radius + 0.35;
  const nose = [c.p[0] + f[0] * reach, c.p[2] + f[2] * reach];
  (map.doors || []).forEach((d, i) => {
    if (!d.ram || game.doors?.[i] !== 0) return;
    const b = doorBox(d, 0), dx = Math.max(b.min[0] - nose[0], 0, nose[0] - b.max[0]), dz = Math.max(b.min[2] - nose[1], 0, nose[1] - b.max[2]);
    if (Math.hypot(dx, dz) > 0.45 || c.p[1] + 0.5 < b.min[1] || c.p[1] > b.max[1]) return;
    net.send({ t: 'ram', car: c.id, door: i, speed: Math.round(c.speed * 100) / 100 });
    const s = game.doors.slice();
    s[i] = GONE;
    applyDoors(s);
  });
}

// Passenger: sit in the car, look around freely and shoot out of the window.
function updateRiding() {
  const c = cars.get(me.riding.id);
  if (!c) return;
  me.p = seatPos(c, me.riding.seat);
  me.v = [0, 0, 0];
  // the pickup's gunner stands behind the machine gun; passengers sit
  me.crouch = !me.riding.gunner;
  me.eyeH = me.riding.gunner ? PLAYER.eye : CAR.scale;
  me.onGround = true;
}

function carCamera() {
  const c = me.car;
  const yaw = c.yaw + me.camYaw;
  if (me.carCam === 'seat') {
    camera.position.set(me.p[0], me.p[1] + CAR.scale, me.p[2]);
    camera.rotation.set(me.camPitch - 0.25, yaw, 0);
    return;
  }
  const target = new THREE.Vector3(c.p[0], c.p[1] + 1.3, c.p[2]);
  const pitch = clamp(me.camPitch, -0.1, 1.0);
  const dir = [Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)];
  const hit = coll.raycast([target.x, target.y, target.z], dir, 7, 'solid');
  const dist = hit ? Math.max(1.2, hit.t - 0.3) : 7;
  camera.position.set(target.x + dir[0] * dist, target.y + dir[1] * dist, target.z + dir[2] * dist);
  camera.lookAt(target);
}

function enterCar(id, state) {
  me.riding = null;
  me.driving = id;
  me.car = { id, type: cars.get(id)?.type || 'car', p: state.p.slice(), yaw: state.yaw, speed: 0, steer: 0, vy: 0 };
  refreshViewModel();
  me.camYaw = 0;
  me.camPitch = 0.25;
  me.reload = null;
  me.scope = 0;
  stopUse('mouse');
  audio.play('door');
  hud.small(`Driving — W/S gas & brake, A/D steer, Space handbrake, V camera, Mouse 1 horn, ${me.car.type === 'pickup' ? 'Q the machine gun, ' : ''}E get out`, 5);
}

function enterRide(id, seat, gunner) {
  if (me.driving != null) { const c = cars.get(me.driving); if (c && me.car) Object.assign(c, { p: me.car.p.slice(), yaw: me.car.yaw, speed: 0, buf: [] }); me.driving = null; me.car = null; } // (from the wheel to the PKT: Q)
  me.riding = { id, seat, gunner: !!gunner };
  me.reload = null;
  me.scope = 0;
  stopUse('mouse');
  audio.play('door');
  refreshViewModel();
  hud.small(gunner ? 'You are on the PKT machine gun — aim with the mouse, hold Mouse 1 to fire (unlimited ammo), Q to drive (when the seat is free), E to get off'
    : 'You are a passenger — look around and shoot out of the windows, E to get out', 5);
}

function leaveCar(p, yaw) {
  const c = cars.get(me.driving);
  if (c && me.car) Object.assign(c, { p: me.car.p.slice(), yaw: me.car.yaw, speed: 0, buf: [] });
  me.driving = null;
  me.car = null;
  me.riding = null;
  refreshViewModel();
  if (p) {
    me.p = p.slice();
    me.v = [0, 0, 0];
    me.yaw = yaw ?? me.yaw;
  }
  me.crouch = false;
  me.pitch = 0;
  audio.play('door');
}

// ---------------------------------------------------------------- hostages

const hostages = new Map(); // id -> { model, buf, p, state (0 idle, 1 follow, 2 rescued, 3 dead), leader }

function clearHostages() {
  for (const h of hostages.values()) { scene.remove(h.model); disposeOwn(h.model); }
  hostages.clear();
}

function syncHostages(list, time) {
  const seen = new Set();
  for (const [id, x, y, z, yaw, st, leader, tied, hurt, carrier, duck] of list || []) {
    seen.add(id);
    let h = hostages.get(id);
    if (!h) {
      const model = createHostageModel();
      scene.add(model);
      h = { id, model, buf: [], p: [x, y, z], state: st, leader, walk: 0, deadT: 0, lastP: null };
      hostages.set(id, h);
    }
    if (st < h.state || (h.state === 3 && st !== 3)) { h.buf = []; h.deadT = 0; } // new round
    h.buf.push({ t: time, p: [x, y, z], yaw, pitch: 0, c: 0 });
    if (h.buf.length > 300) h.buf.shift();
    h.state = st;
    h.leader = leader;
    h.tied = !!tied; // escape: zip-tied (arms down behind its back)
    if (carrier && carrier === me.id && h.carrier !== me.id) switchSlot('secondary', true); // carry: picked up, out comes the pistol
    h.hurt = !!hurt; // carry: badly hurt, it can't walk
    h.carrier = carrier || 0;
    h.duck = !!duck; // realism 11.2: panicked, ducking with its hands over its head
  }
  for (const [id, h] of hostages) if (!seen.has(id)) { scene.remove(h.model); disposeOwn(h.model); hostages.delete(id); } // new ones each round
}

function updateHostageModels(dt) {
  const rt = renderTime();
  for (const h of hostages.values()) {
    if (!h.buf.length) continue;
    const s = sampleRemote(h, rt);
    const moved = h.lastP ? Math.hypot(s.p[0] - h.lastP[0], s.p[2] - h.lastP[2]) : 0;
    h.lastP = s.p;
    h.p = s.p;
    h.model.position.set(...s.p);
    h.model.rotation.y = s.yaw;
    h.model.visible = h.state !== 2;
    if (h.state === 3) {
      h.deadT += dt;
      h.model.rotation.x = Math.min(Math.PI / 2, h.deadT * 5);
    } else {
      h.model.rotation.x = 0;
      h.walk += moved * 3.2;
      posePlayer(h.model, h.duck, h.tied ? -0.4 : h.duck ? 2.6 : h.state === 1 ? 0 : 1.1, h.walk, Math.min(1, moved / dt / 4));
    }
    shieldPoseHostage(h); // shield: a held hostage leans against its holder
    carryPose(h); // carry: across its carrier's shoulders
  }
}

// escape: a Terrorist by a hostage that isn't tied: crouched, E zip-ties it; standing, the shield's hint says so too.
function tieHint(hint) {
  if (me.team !== 'T' || shieldHolding() || !(game.phase === 'live' || game.phase === 'warmup')) return hint;
  const h = [...hostages.values()].find(x => x.state <= 1 && !x.tied && !x.carrier && Math.hypot(me.p[0] - x.p[0], me.p[1] - x.p[1], me.p[2] - x.p[2]) < ESCAPE.reach && hostageInSight(x));
  if (!h) return hint;
  return me.crouch ? `Hold E to zip-tie the hostage (${ESCAPE.tie} s)` : `${hint || 'A hostage'} · crouch + hold E to zip-tie it`;
}

function nearestHostage() {
  let best = null, bd = 2.2;
  for (const h of hostages.values()) {
    if (h.state > 1 || h.carrier) continue; // (carry: not one on a CT's shoulders)
    const d = Math.hypot(me.p[0] - h.p[0], me.p[1] - h.p[1], me.p[2] - h.p[2]);
    if (d < bd && hostageInSight(h)) { bd = d; best = h; }
  }
  return best;
}
// (as the server's hostageInReach: from the eyes to its chest, not through a wall, a shut door or a window)
function hostageInSight(h) {
  const e = eyePos(), c = [h.p[0], h.p[1] + 1.1, h.p[2]], d = [c[0] - e[0], c[1] - e[1], c[2] - e[2]], len = Math.hypot(...d);
  if (len < 0.05) return true;
  const hit = coll.raycast(e, d.map(v => v / len), len, 'move');
  return !hit || hit.t >= len - 0.2;
}

// ---------------------------------------------------------------- heavy kills: the body bursts apart

// m: a kill message with gib { k: 'blast' | 'shot', part, from, p, c, yaw } (see gibOf in server.js);
// body: the model left lying there (pieces torn off it, or hidden for a blast); look: its team colors.
function gibBody(m, body, look) {
  const { k, part, from, p, c, yaw } = m.gib;
  const blast = k === 'blast';
  const parts = blast ? ['head', 'torso', 'rArm', 'lArm', 'lLeg', 'rLeg']
    : part === 'head' ? ['head']
    : part === 'legs' ? [Math.random() < 0.5 ? 'lLeg' : 'rLeg']
    : [Math.random() < 0.5 ? 'rArm' : 'lArm'];
  const pieces = createGibPieces(look, parts, blast ? 14 : 5);
  if (c) for (const pc of pieces) pc.at[1] *= 0.55;
  const rnd = (a, b) => a + Math.random() * (b - a);
  // A blast throws everything away from its center, harder the closer it was; a bullet carries on along its path.
  const dir = (a, b) => { const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...d) || 1; return [d[0] / l, d[1] / l, d[2] / l, l]; };
  const push = blast
    ? q => { const [x, y, z, l] = dir(from, q), s = clamp(10 - l, 3, 8) * rnd(0.6, 1.1); return [x * s + rnd(-1.2, 1.2), Math.max(y, 0) * s + rnd(2.5, 5.5), z * s + rnd(-1.2, 1.2)]; }
    : q => { const [x, y, z] = dir(from, [p[0], q[1], p[2]]), s = rnd(4, 7.5); return [x * s + rnd(-1, 1), y * s + rnd(2, 3.5), z * s + rnd(-1, 1)]; };
  fx.gib(pieces, p, yaw, push, blast);
  audio.play('gib', [p[0], p[1] + 1, p[2]]);
  if (body) {
    if (blast) { body.userData.gibAll = true; if (body === killcam?.ghost) body.visible = false; } else tearOff(body, parts);
    body.userData.torn = true;
  }
}
fx.onSplat = p => audio.play('splat', p);

// ---------------------------------------------------------------- kill cam

let killcam = null;
const selfHistory = [];

function recordSelf() {
  if (!me.alive) return;
  const t = serverNow();
  if (t - (selfHistory[selfHistory.length - 1]?.t ?? -1e9) < 30) return; // (30 a second is plenty for the killcam)
  selfHistory.push({ t, p: me.p.slice(), yaw: me.yaw, pitch: me.pitch, c: me.crouch ? 1 : 0, w: current(), alive: 1 });
  while (selfHistory.length && selfHistory[0].t < t - 9000) selfHistory.shift();
}

const killcamGhosts = {};
function startKillcam(killerId, weapon, hs) {
  const r = remotes.get(killerId);
  if (!settings.killcam || !r || r.buf.length < 10) return;
  const death = serverNow() - interpMs;
  // one figure per team, reused for every kill cam (a new one each death was never freed)
  const ghost = (killcamGhosts[me.team] ||= createPlayerModel(me.team));
  mendModel(ghost);
  ghost.userData.gibAll = false;
  ghost.visible = true;
  ghost.rotation.set(0, 0, 0);
  setPlayerWeapon(ghost, selfHistory[selfHistory.length - 1]?.w || 'knife');
  scene.add(ghost);
  killcam = { killer: killerId, t: Math.max(death - 3500, r.buf[0].t), death, end: death + 900, ghost, walk: 0, lastP: null };
  hud.killcam({ name: r.name, team: r.team, weapon: WEAPONS[weapon]?.name || weapon, hs });
  audio.play('killcam');
}

function stopKillcam() {
  if (!killcam) return;
  if (killcam.gib) gibBody(killcam.gib, null, me.zombie ? 'Z' : me.team);
  scene.remove(killcam.ghost);
  killcam = null;
  hud.killcam(null);
  me.deathAt = performance.now() - 2600; // go straight to spectating
}

function updateKillcam(dt) {
  if (!killcam) return;
  const slow = killcam.t > killcam.death - 700 && killcam.t < killcam.death + 300;
  killcam.t += dt * 1000 * (slow ? 0.35 : 1);
  if (killcam.t >= killcam.end || !remotes.get(killcam.killer)) { stopKillcam(); return; }
  // Our own body at the replay time
  const g = killcam.ghost;
  if (killcam.gib && killcam.t >= killcam.death) { gibBody(killcam.gib, g, me.zombie ? 'Z' : me.team); killcam.gib = null; }
  if (selfHistory.length) {
    const s = sampleRemote({ buf: selfHistory }, Math.min(killcam.t, killcam.death));
    const moved = killcam.lastP ? Math.hypot(s.p[0] - killcam.lastP[0], s.p[2] - killcam.lastP[2]) : 0;
    killcam.lastP = s.p;
    g.position.set(...s.p);
    g.rotation.y = s.yaw;
    if (killcam.t > killcam.death) g.rotation.x = Math.min(Math.PI / 2, (killcam.t - killcam.death) / 120);
    else { killcam.walk += moved * 3.2; posePlayer(g, s.c, s.pitch, killcam.walk, Math.min(1, moved / dt / 4)); }
  }
}

function killcamCamera() {
  const r = remotes.get(killcam.killer);
  const s = sampleRemote(r, killcam.t);
  camera.position.set(s.p[0], s.p[1] + (s.c ? PLAYER.crouchEye : PLAYER.eye), s.p[2]);
  camera.rotation.set(s.pitch, s.yaw, 0);
}

// ---------------------------------------------------------------- announcer & leaderboard

const STREAK = { 2: 'DOUBLE KILL', 3: 'TRIPLE KILL', 4: 'ULTRA KILL' };

function announce(text, sub) {
  hud.announce(text, sub);
  audio.play('announce');
  if (settings.announcer) audio.speak(text.toLowerCase(), true);
}

function announceKill(m, killer) {
  if (!killer || hideKills()) return; // (war 13.2)
  const mine = m.k === me.id;
  if (m.ace) announce('ACE!', `${killer.name} wiped out the enemy team`);
  else if (mine && m.streak >= 5) announce('UNSTOPPABLE', `${m.streak} kills this round`);
  else if (mine && STREAK[m.streak]) announce(STREAK[m.streak]);
  else if (m.first) announce('FIRST BLOOD', killer.name);
  else if (m.w === 'knife') announce('HUMILIATION', `${killer.name} knifed ${nameOf(m.v)}`);
  else if (mine && m.hs) announce('HEADSHOT');
}

async function refreshLeaderboard() {
  try {
    const list = await (await fetch('/api/leaderboard', { cache: 'no-store' })).json();
    hud.leaderboard($('leaderboard'), list, settings.name);
    hud.leaderboard($('leaderboard-2'), list, settings.name);
  } catch { /* server offline */ }
}

// ---------------------------------------------------------------- input: pointer lock, fullscreen, keyboard lock

const ui = { chat: false, chatTeam: false, scores: false, paused: false };
let locked = false;
let mouse1 = false;
const keys = new Set();
const sprayEditor = new SprayEditor(data => {
  me.spray = data;
  if (me.joined) net.send({ t: 'sprayimg', data });
  hud.small('Spray saved. Press T in game to spray it.');
});

function lock() {
  if (!me.joined) return;
  const el = renderer.domElement;
  try {
    const r = settings.rawInput ? el.requestPointerLock({ unadjustedMovement: true }) : el.requestPointerLock();
    if (r && r.catch) r.catch(() => { try { el.requestPointerLock()?.catch?.(() => {}); } catch { /* ignore */ } });
  } catch { updateOverlays(); }
}

// Fullscreen + Keyboard Lock stop the browser from handling Ctrl+W, Ctrl+T, Esc, etc. (HTTPS only).
function enterGame() {
  audio.init();
  ui.paused = false;
  if (settings.fullscreen && !document.fullscreenElement && document.documentElement.requestFullscreen) {
    document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
  }
  lock();
  updateOverlays();
}

document.addEventListener('fullscreenchange', () => {
  if (document.fullscreenElement && navigator.keyboard?.lock) navigator.keyboard.lock().catch(() => {});
  else if (!document.fullscreenElement && navigator.keyboard?.unlock) navigator.keyboard.unlock();
});

function pause() {
  ui.paused = true;
  if (document.pointerLockElement) document.exitPointerLock();
  updateOverlays();
}

function updateOverlays() {
  const show = me.joined && !locked && !sprayEditor.isOpen && !buyUI.isOpen;
  if (show && betUI.isOpen) { $('paused').classList.add('hidden'); return; } // bet feature: its panel frees the mouse without pausing
  $('paused').classList.toggle('hidden', !show);
  if (show) { renderMapVotes(); refreshLeaderboard(); refreshAchievements(); }
}

document.addEventListener('pointerlockchange', () => {
  locked = document.pointerLockElement === renderer.domElement;
  if (!locked) {
    openMortarMap(false);
    keys.clear();
    mouse1 = false;
    me.nadeHold = null;
    stopUse('key');
    stopUse('mouse');
    if (ui.chat) closeChat();
    gadgets.leave(); // (Esc out of the game gets you up from the CCTV desk too)
  }
  updateOverlays();
});

function openChat(team) {
  ui.chat = true;
  ui.chatTeam = team;
  keys.clear();
  hud.openChat(team);
}
function closeChat() {
  ui.chat = false;
  hud.closeChat();
}
function sendChat() {
  const text = $('chat-input').value.trim();
  if (text) net.send({ t: 'chat', text, team: ui.chatTeam });
  closeChat();
}

function toggleMenu(m) {
  if (menu.id === m.id) menu.close();
  else menu.open(m);
}

function spray() {
  if (!me.alive) return;
  if (!me.spray) {
    me.spray = defaultSpray(settings.name);
    net.send({ t: 'sprayimg', data: me.spray });
  }
  net.send({ t: 'spray', d: aimDir(me.yaw, me.pitch) });
}

function takeScreenshot() {
  shotRequested = true;
}

document.addEventListener('mousemove', e => {
  if (!locked || (!me.alive && !haunt.floating())) return; // (haunt: a ghost looks round with the mouse too)
  const k = 0.0022 * settings.sens * (camera.fov / BASE_FOV);
  if (gadgets.mouseMove(e.movementX, e.movementY, k)) return; // (watching a camera: it turns)
  if (heliC.mouse(e.movementX, e.movementY, k)) return; // heli: flying, the mouse turns it
  if (me.drone) {
    me.drone.yaw = Math.atan2(Math.sin(me.drone.yaw - e.movementX * k), Math.cos(me.drone.yaw - e.movementX * k));
    me.drone.pitch = clamp(me.drone.pitch - e.movementY * k, -1.45, 0.6);
    return;
  }
  if (me.driving != null) {
    me.camYaw -= e.movementX * k;
    me.camPitch = clamp(me.camPitch + e.movementY * k * (me.carCam === 'seat' ? -1 : 1), -0.8, 1.0);
    me.camIdle = 0;
    return;
  }
  if (mortarMap.open) { moveMortarCursor(e.movementX, e.movementY); return; }
  if (me.mortar?.phase === 'aim') { aimMortar(e.movementX * 0.6 * settings.sens, -e.movementY * 0.6 * settings.sens); return; }
  me.yaw -= e.movementX * k;
  me.yaw = Math.atan2(Math.sin(me.yaw), Math.cos(me.yaw));
  me.pitch = clamp(me.pitch - e.movementY * k, -1.55, 1.55);
});

document.addEventListener('mousedown', e => {
  if (!locked) return;
  audio.init();
  if (mortarMap.open) {
    if (e.button === 0) pickMortarSpot();
    else if (e.button === 2) openMortarMap(false);
    return;
  }
  if (gadgets.busy() && me.alive && e.button !== 1) { gadgets.mouseDown(e.button); return; }
  if (heliC.piloting() && e.button === 2) return; // heli: the pilot's Mouse1 fires the nose gun (below, as any gun) // (on a gadget: no shooting or throwing; at the CCTV desk the buttons switch cameras)
  if (me.drone && me.alive) {
    if (e.button === 0) droneBomb();
    else if (e.button === 2) droneDive();
    return;
  }
  if (e.button === 0 && xp.throwBack()) return; // explosives: the grenade in our hand goes back
  if (e.button === 0) {
    mouse1 = true;
    me.triggerFresh = true;
    if (killcam) stopKillcam();
    else if (!me.alive) cycleSpectate();
    else if (me.driving != null) net.send({ t: 'horn' });
    else if (current() === 'c4') startUse('mouse');
    else if (WEAPONS[current()].grenade) holdNade(true);
  } else if (e.button === 2) {
    secondary();
  } else if (e.button === 1) {
    e.preventDefault();
    if (me.alive && me.team !== 'SPEC') { if (jammedHere()) hud.small(JAM_HINT, 2); else sendPing(); }
  }
});
document.addEventListener('mouseup', e => {
  if (e.button === 2) { releaseNade(false); return; }
  if (e.button !== 0) return;
  mouse1 = false;
  if (me.usingMouse) stopUse('mouse');
  releaseNade(true);
});
document.addEventListener('contextmenu', e => e.preventDefault());
document.addEventListener('dragstart', e => e.preventDefault());
document.addEventListener('wheel', e => {
  if (e.ctrlKey) e.preventDefault();
  if (locked && me.alive && !ui.chat && !mortarMap.open && !me.drone) cycleWeapon(e.deltaY > 0 ? 1 : -1);
}, { passive: false });
renderer.domElement.addEventListener('click', () => {
  if (!locked && me.joined && !sprayEditor.isOpen) enterGame();
});

const SLOT_KEYS = { Digit1: 'primary', Digit2: 'secondary', Digit3: 'knife', Digit5: 'c4' };
const TEXT_KEYS = ['KeyA', 'KeyC', 'KeyV', 'KeyX', 'KeyZ'];

document.addEventListener('keydown', e => {
  const typing = document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName);
  // Block browser shortcuts (reload, find, save, bookmarks, help...) while playing.
  if (me.joined) {
    const fKey = /^F\d+$/.test(e.code) && e.code !== 'F11' && e.code !== 'F12';
    if (fKey || (e.ctrlKey && !(typing && TEXT_KEYS.includes(e.code))) || e.altKey || (!typing && !sprayEditor.isOpen)) e.preventDefault();
  }
  if (sprayEditor.isOpen) { if (e.code === 'Escape') { sprayEditor.close(); updateOverlays(); } return; }
  if (ui.chat) {
    if (e.code === 'Enter') sendChat();
    else if (e.code === 'Escape') closeChat();
    return;
  }
  if (typing) return;
  if (betUI.onKey(e)) return; // bet feature: F3, and the keys of the open bet panel
  if (e.code === 'Tab') {
    if (me.joined && !e.repeat) {
      ui.scores = true;
      hud.scoreboard(shownRoster(), me.id, game.score, game.carrier, map.title); // (war 13.2)
      hud.show('scoreboard', true);
    }
    return;
  }
  if (e.code === 'Escape') {
    if (!$('match-summary').classList.contains('hidden')) $('match-summary').classList.add('hidden');
    else if (buyUI.isOpen) { if (!buyUI.back()) closeBuy(); }
    else if (menu.isOpen) menu.close();
    else if (gadgets.watching()) gadgets.leave();
    else if (me.joined && locked) pause();
    return;
  }
  const vd = /^(Digit|Numpad)(\d)$/.exec(e.code);
  if (vd && endVote && !$('match-summary').classList.contains('hidden')) {
    const m = endVote.maps[+vd[2] - 1];
    if (m && !e.repeat) voteNextMap(m.id);
    if (m) return;
  }
  // the buy menu, open (the mouse is free then): its number keys, B to close, F1 / F2 and the ammo keys
  if (buyUI.isOpen) {
    const d = /^(Digit|Numpad)(\d)$/.exec(e.code);
    if (d) { if (!e.repeat) buyUI.key(+d[2]); }
    else if (e.code === 'KeyB' || e.code === 'KeyO') closeBuy();
    else if (e.code === 'F1') autobuy();
    else if (e.code === 'F2') rebuy();
    else if (e.code === 'Comma') buy('ammo1');
    else if (e.code === 'Period') buy('ammo2');
    else if (e.code === 'Backspace') buyUI.back();
    return;
  }
  if (!locked) return;
  const digit = /^(Digit|Numpad)(\d)$/.exec(e.code);
  if (menu.isOpen && digit) { if (!e.repeat) menu.key(+digit[2]); return; }

  keys.add(e.code);
  if (me.mortar?.phase === 'aim') {
    const step = { KeyW: [0, 10], KeyS: [0, -10], KeyA: [-5, 0], KeyD: [5, 0] }[e.code];
    if (step) { aimMortar(...step); return; }
  }
  if (e.repeat) return;
  if (me.alive && xp.key(e.code)) return; // explosives: 1 / 2 cut the red / blue wire while defusing
  if (me.alive && gadgets.key(e.code)) return; // (1-4 switch cameras at the CCTV desk)
  if (!me.alive && haunt.key(e.code)) return; // haunt: a ghost's 1 / 2 / 3
  if (SLOT_KEYS[e.code]) { if (me.alive) switchSlot(SLOT_KEYS[e.code]); return; }
  switch (e.code) {
    case 'Digit4': if (me.alive) cycleGrenades(); break;
    case 'Digit6': if (me.alive) cycleGrenades([...MINES, 'jammer', 'drone', 'satchel', 'phone', 'tracker']); break;
    case 'Space': if (killcam) stopKillcam(); else me.jumpQueued = true; break;
    case 'KeyQ':
      if (me.alive && heliC.seated()) { heliC.swap(); break; } // heli: on the ground, to a door gun and back
      if (me.alive && (me.car?.type === 'pickup' || me.riding?.gunner)) {
        if (me.car && Math.abs(me.car.speed) > 2) hud.small('Stop the truck first', 1.5);
        else net.send({ t: 'seat' });
        break;
      }
      if (me.alive) switchSlot(weaponOf(me.lastSlot) ? me.lastSlot : bestSlot()); break;
    case 'KeyR': if (me.drone && me.team === 'CT' && trk.on()) trk.scan(true); else startReload(); break; // (phone tracker: flying a drone, R scans from it)
    case 'KeyE': if (me.mortar) me.mortar = null; else if (me.drone) releaseDrone(); else if (me.alive) startUse('key'); break;
    case 'KeyG': if (!me.alive) { haunt.toggle(); break; } if (heliC.piloting()) { heliC.flare(); break; } if (me.alive && !me.drone && !['knife', ...GRENADES, ...MINES, 'jammer', 'drone', 'satchel', 'phone', 'tracker'].includes(current())) net.send({ t: 'drop', w: current() }); break; // (heli: the pilot's G fires flares)
    case 'KeyB': openBuy(); break;
    case 'KeyO': openBuy(5); break; // straight to the equipment
    case 'KeyM': toggleMenu(teamMenu); break;
    case 'KeyZ': case 'KeyX': case 'KeyC':
      if (me.alive && me.team !== 'SPEC') toggleMenu(radioMenu(e.code[3].toLowerCase()));
      break;
    case 'KeyY': openChat(false); break;
    case 'KeyU': openChat(true); break;
    case 'KeyT': if (heliC.piloting()) heliC.smoke(); else spray(); break; // (heli: the pilot's T fires a smoke screen)
    case 'KeyJ': if (me.alive && me.team !== 'SPEC') toggleMenu(emoteMenu); break;
    case 'KeyV':
      if (heliC.piloting()) heliC.toggleView(); // heli: the cockpit or the chase camera
      else if (me.driving != null) me.carCam = me.carCam === 'chase' ? 'seat' : 'chase';
      else if (me.alive && inTeamName(me.team)) { if (jammedHere()) hud.small(JAM_HINT, 2); else spotTarget(); }
      break;
    case 'KeyF':
      if (me.alive) { me.flashlight = !me.flashlight; audio.play('click'); }
      break;
    case 'KeyH': if (me.alive) toggleCamo(); break;
    case 'KeyL': locks.key(); break; // locks: a Terrorist locks / unlocks the door he's at
    case 'KeyP': bleed.bandage(); break; // blood trails: bandage
    case 'KeyK': body.key(); break; // body: play dead
    case 'KeyN':
      if (!me.nvg) hud.small('You do not own nightvision goggles.');
      else { me.nvgOn = !me.nvgOn; audio.play('nvg'); }
      break;
    case 'Comma': buy('ammo1'); break;
    case 'Period': buy('ammo2'); break;
    case 'F1': autobuy(); break;
    case 'F2': rebuy(); break;
    case 'F5': takeScreenshot(); break;
  }
});

document.addEventListener('keyup', e => {
  keys.delete(e.code);
  if (e.code === 'Tab') { ui.scores = false; hud.show('scoreboard', false); }
  if (e.code === 'KeyE') stopUse('key');
});

addEventListener('beforeunload', e => {
  if (me.joined) { e.preventDefault(); e.returnValue = ''; }
});

// ---------------------------------------------------------------- join screen & pause menu

const nameInput = $('name');
nameInput.value = settings.name || '';
const joinButtons = document.querySelectorAll('#join .team-btn');

function join(team) {
  audio.init();
  const name = nameInput.value.trim() || `Player${me.id}`;
  settings.name = name;
  saveSettings();
  net.send({ t: 'join', name, team: pickTeam(team) });
  me.spray = loadSpray() || defaultSpray(name);
  net.send({ t: 'sprayimg', data: me.spray });
  me.joined = true;
  $('join').classList.add('hidden');
  hud.show('hud', true);
  enterGame();
}

joinButtons.forEach(b => {
  b.disabled = true;
  b.addEventListener('click', () => join(b.dataset.team));
});
nameInput.addEventListener('keydown', e => {
  if (e.code === 'Enter' && !joinButtons[0].disabled) join('auto');
});

for (const id of ['draw-spray', 'draw-spray-2']) {
  $(id).addEventListener('click', () => sprayEditor.open(me.spray || loadSpray()));
}

const sens = $('sens'), vol = $('vol'), quality = $('quality'), fullscreen = $('fullscreen'), rawInput = $('rawinput'), radioVoice = $('radiovoice'), killcamBox = $('killcam-setting'), announcerBox = $('announcer-setting');
sens.value = settings.sens;
vol.value = settings.volume;
quality.value = settings.quality;
fullscreen.checked = settings.fullscreen;
rawInput.checked = settings.rawInput;
radioVoice.checked = settings.radioVoice;
killcamBox.checked = settings.killcam;
announcerBox.checked = settings.announcer;
killcamBox.addEventListener('change', () => { settings.killcam = killcamBox.checked; saveSettings(); });
const teamBarBox = $('team-bar-setting');
teamBarBox.checked = settings.teamBar;
teamBarBox.addEventListener('change', () => { settings.teamBar = teamBarBox.checked; saveSettings(); });
const doubleScopeBox = $('double-scope-setting');
doubleScopeBox.checked = settings.doubleScope !== false;
doubleScopeBox.addEventListener('change', () => { settings.doubleScope = doubleScopeBox.checked; if (!settings.doubleScope && me.scope > 1) me.scope = 1; saveSettings(); });
// Your picture on the team bar: chosen on the join screen, kept in this browser, sent when you connect.
function showAvatar() {
  if (settings.avatar) $('avatar-preview').src = settings.avatar;
  else $('avatar-preview').removeAttribute('src');
  $('avatar-clear').classList.toggle('hidden', !settings.avatar);
}
showAvatar();
$('avatar-file').addEventListener('change', async e => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  try {
    settings.avatar = await shrinkPicture(file);
  } catch {
    return;
  }
  saveSettings();
  showAvatar();
  net.send({ t: 'avatar', img: settings.avatar });
});
$('avatar-clear').addEventListener('click', () => { settings.avatar = null; saveSettings(); showAvatar(); });
const autoQBox = $('auto-quality'), perfBox = $('show-perf');
autoQBox.checked = settings.autoQuality;
perfBox.checked = settings.showPerf;
$('perf').classList.toggle('hidden', !settings.showPerf);
autoQBox.addEventListener('change', () => { settings.autoQuality = autoQBox.checked; autoQ.setEnabled(settings.autoQuality); saveSettings(); });
perfBox.addEventListener('change', () => { settings.showPerf = perfBox.checked; $('perf').classList.toggle('hidden', !settings.showPerf); saveSettings(); });
announcerBox.addEventListener('change', () => { settings.announcer = announcerBox.checked; saveSettings(); });
$('match-summary').addEventListener('click', e => {
  const b = e.target.closest('button[data-map]');
  if (b) { voteNextMap(b.dataset.map); return; }
  if (e.target === $('match-summary')) $('match-summary').classList.add('hidden');
});

// ---- end-of-match map vote
let endVote = null;
function voteNextMap(id) {
  if (!endVote || performance.now() > endVote.endsAt) return;
  endVote.mine = id;
  net.send({ t: 'endvote', id });
  renderEndVote();
}
function renderEndVote() {
  if (endVote) hud.endVote({ ...endVote, left: Math.max(0, (endVote.endsAt - performance.now()) / 1000) }, endVote.mine);
}
setInterval(() => {
  if (!endVote) return;
  const el = $('ev-left');
  const left = Math.max(0, Math.ceil((endVote.endsAt - performance.now()) / 1000));
  if (el) el.textContent = left;
  if (performance.now() > endVote.endsAt + 4000) endVote = null;
}, 250);
const showSettings = () => {
  $('sens-val').textContent = Number(settings.sens).toFixed(2);
  $('vol-val').textContent = Math.round(settings.volume * 100) + '%';
};
showSettings();
sens.addEventListener('input', () => { settings.sens = +sens.value; showSettings(); saveSettings(); });
vol.addEventListener('input', () => { settings.volume = +vol.value; audio.setVolume(settings.volume); showSettings(); saveSettings(); });
quality.addEventListener('change', () => { settings.quality = quality.value; saveSettings(); $('quality-note').classList.remove('hidden'); });
fullscreen.addEventListener('change', () => { settings.fullscreen = fullscreen.checked; saveSettings(); });
rawInput.addEventListener('change', () => { settings.rawInput = rawInput.checked; saveSettings(); });
radioVoice.addEventListener('change', () => { settings.radioVoice = radioVoice.checked; saveSettings(); });
// Crosshair: gap, length, thickness and color, with a live preview in the menu.
const chInputs = { chGap: $('ch-gap'), chLen: $('ch-len'), chThick: $('ch-thick'), chColor: $('ch-color') };
function applyCrosshair() {
  const preview = $('crosshair-preview');
  hud.crosshairStyle({ len: settings.chLen, thick: settings.chThick, color: settings.chColor }, [$('crosshair'), preview, $('scope')]);
  preview.style.setProperty('--gap', `${settings.chGap}px`);
  $('scope').style.setProperty('--gap', `${settings.chGap}px`);
  $('ch-gap-val').textContent = settings.chGap;
  $('ch-len-val').textContent = settings.chLen;
  $('ch-thick-val').textContent = settings.chThick;
}
for (const [key, el] of Object.entries(chInputs)) {
  el.value = settings[key];
  el.addEventListener('input', () => { settings[key] = key === 'chColor' ? el.value : +el.value; applyCrosshair(); saveSettings(); });
}
applyCrosshair();
const chDynamic = $('ch-dynamic');
chDynamic.checked = settings.chDynamic !== false;
chDynamic.addEventListener('change', () => { settings.chDynamic = chDynamic.checked; saveSettings(); });
// Start money is a server setting: changing it tells the server, which tells everyone.
const startMoney = $('start-money');
function renderStartMoney() {
  const list = game.cfg.startMoneyChoices || [800];
  startMoney.innerHTML = list.map(v => `<option value="${v}">$${v}</option>`).join('');
  startMoney.value = String(game.cfg.startMoney ?? 800);
}
startMoney.addEventListener('change', () => net.send({ t: 'startmoney', value: +startMoney.value }));
$('resume').addEventListener('click', enterGame);
$('open-admin').addEventListener('click', () => window.open('/admin', '_blank'));
$('change-team').addEventListener('click', () => { enterGame(); menu.open(teamMenu); });

function renderMapVotes() {
  const box = $('map-votes');
  if (!box || !game.maps.length) return;
  box.innerHTML = game.maps.map(m => {
    const votes = game.roster.filter(p => p.vote === m.id).length;
    const cur = m.id === map.id;
    return `<button data-map="${m.id}" ${cur ? 'disabled' : ''}>${m.title}${cur ? ' (playing)' : votes ? ` — ${votes} vote${votes > 1 ? 's' : ''}` : ''}</button>`;
  }).join('');
  box.querySelectorAll('button[data-map]').forEach(b => b.addEventListener('click', () => net.send({ t: 'votemap', id: b.dataset.map })));
}

function shortcutNote() {
  const el = $('shortcut-note');
  if (window.isSecureContext && navigator.keyboard?.lock) {
    el.textContent = 'Browser shortcuts (Ctrl+W, Ctrl+T, Esc...) are blocked while the game is fullscreen. Hold Esc to leave fullscreen.';
  } else if (game.cfg.httpsPort) {
    const url = `https://${location.hostname}:${game.cfg.httpsPort}`;
    el.innerHTML = `Ctrl+W / Ctrl+T can still close the tab on plain HTTP. Open <a href="${url}">${url}</a> to block them.`;
  } else {
    el.textContent = 'Ctrl+W / Ctrl+T can only be blocked over HTTPS in fullscreen.';
  }
}

// ---------------------------------------------------------------- network

function applyServerInv(inv) {
  // Keep locally predicted ammo for the held weapon so in-flight shots aren't refunded.
  const local = currentItem();
  if (local && !me.reload) {
    const srv = inv[me.slot];
    if (srv && srv.id === local.id) srv.mag = Math.min(srv.mag, local.mag);
  }
  me.inv = inv;
}

function radioSpeak(text) {
  if (!settings.radioVoice) return;
  // The recorded CS 1.6 line where we have one, the speech voice otherwise.
  if (text === 'Go go go!' && audio.voice('com_go')) return;
  audio.speak(text);
}

const ROUND_START_VOICES = ['moveout', 'locknload', 'letsgo', 'go'];

disguise.init({ me, game, remotes, hud, refreshViewModel: () => refreshViewModel() }); // Disguise
const net = new Net({
  open() { $('conn-status').textContent = 'Connected. Pick a team to join.'; },
  close(e) {
    const reasons = {
      1009: 'The server rejected a message as too large. The server is probably an older version — restart it (close the server window and run start-server.bat again).',
      1013: 'The server is full.',
      1006: 'The server stopped or the network connection was lost. Check that the server window is still running.',
      4001: 'You were kicked by the admin.',
    };
    $('disconnect-reason').textContent = reasons[e?.code] || `Lost connection to the server (code ${e?.code ?? '?'}).`;
    me.joined = false;
    if (document.pointerLockElement) document.exitPointerLock();
    $('disconnected').classList.remove('hidden');
    // Not kicked and not full: reload by itself as soon as the server answers again (e.g. after a restart).
    if (e?.code !== 4001 && e?.code !== 1013) {
      $('disconnect-reason').textContent += ' Reconnecting automatically when the server is back…';
      const retry = () => fetch('/api/build', { cache: 'no-store' }).then(r => (r.ok ? location.reload() : setTimeout(retry, 2000)), () => setTimeout(retry, 2000));
      setTimeout(retry, 2000);
    }
  },
  sold(m) {
    const i = me.roundBuys.lastIndexOf(m.item);
    if (i >= 0) me.roundBuys.splice(i, 1);
    hud.small(`Sold back: ${itemInfo(m.item).name}`, 2);
  },
  bar(m) {
    game.bar = m.l;
  },
  avatar(m) {
    (game.avatars ||= {})[m.id] = m.img;
  },
  welcome(m) {
    // The server runs a newer version of the game than this page: reload to get it (once, so it can't loop).
    const pageBuild = document.querySelector('meta[name="build"]')?.content;
    if (m.build && pageBuild && pageBuild !== 'dev' && m.build !== pageBuild) {
      let tried = null;
      try { tried = sessionStorage.getItem('reloadedFor'); sessionStorage.setItem('reloadedFor', m.build); } catch { /* no storage: reload anyway */ }
      if (tried !== m.build) { location.reload(); return; }
      hud.small('The game was updated — press Ctrl+F5 to load the new version', 8);
    }
    me.id = m.id;
    game.cfg = { ...game.cfg, ...m.cfg };
    applyModeNames();
    renderStartMoney();
    game.maps = m.maps;
    game.mode = m.mode || 'bomb';
    loadMap(m.map);
    refreshLeaderboard();
    applyLights(m.lights);
    applyBrokenGlass(m.glass);
    applyBrokenPieces(m.brk);
    applyDoors(m.doors);
    for (const [id, data] of Object.entries(m.sprayImgs || {})) sprayTexture(+id, data);
    game.avatars = m.avatars || {};
    if (settings.avatar) net.send({ t: 'avatar', img: settings.avatar });
    for (const s of m.sprays || []) { const tex = getSprayTexture(s.id); if (tex) fx.spray(s.id, tex, s.p, s.n, s.yaw); }
    joinButtons.forEach(b => { b.disabled = false; });
    shortcutNote();
    if (!nameInput.value) nameInput.focus();
  },
  map(m) {
    endVote = null;
    $('match-summary').classList.add('hidden');
    game.mode = m.mode || 'bomb';
    stopKillcam();
    loadMap(m.id);
  },
  roster(m) {
    game.roster = m.list;
    game.carrier = m.carrier;
    $('online').textContent = `${m.list.length} player${m.list.length === 1 ? '' : 's'} in game · map ${map.title}`;
    for (const r of remotes.values()) {
      const n = nameOf(r.id);
      if (n !== r.name) { r.name = n; updateTag(r); }
    }
    if (ui.scores) hud.scoreboard(shownRoster(), me.id, game.score, game.carrier, map.title); // (war 13.2)
    if (!$('paused').classList.contains('hidden')) renderMapVotes();
  },
  infect(m) {
    const victim = { name: nameOf(m.v), team: 'T' };
    const pos = m.v === me.id ? null : remotes.get(m.v)?.p;
    if (!m.respawn) {
      const killer = m.k != null ? { name: nameOf(m.k), team: 'T' } : null;
      hud.killfeed(killer, victim, m.mother ? 'first zombie' : 'infected', false, m.k === me.id || m.v === me.id);
      audio.play('infect', pos || null);
    }
    if (m.v === me.id) {
      me.zombie = true;
      stopEmote();
      if (!m.respawn) {
        hud.center('YOU ARE A ZOMBIE', 'Claw the humans to infect them — you are fast, tough and see in the dark (N).', 4, '#7fd04a');
        me.nvgOn = true;
      }
      switchSlot('knife', true);
      refreshViewModel();
    }
  },
  zstart(m) {
    if (!m.ids.includes(me.id)) hud.center('INFECTION!', 'The first zombies are among you — survive until the time runs out!', 4, '#ff6a50');
  },
  knock(m) {
    // Shot as a zombie: bullets push you back.
    if (!me.alive) return;
    me.v[0] += m.v[0];
    me.v[2] += m.v[2];
    const hs = Math.hypot(me.v[0], me.v[2]);
    if (hs > 12) { me.v[0] *= 12 / hs; me.v[2] *= 12 / hs; }
    if (m.v[1] > 0.3 && me.onGround) { me.v[1] = m.v[1]; me.onGround = false; }
    if (m.aim) {
      // a blast throws the aim off
      me.pitch = clamp(me.pitch + (Math.random() - 0.3) * m.aim, -1.55, 1.55);
      me.yaw += (Math.random() - 0.5) * m.aim * 1.6;
    }
    me.airSpeed = Math.max(me.airSpeed || 0, Math.hypot(me.v[0], me.v[2]));
  },
  emote(m) {
    const r = remotes.get(m.id);
    if (!r) return;
    if (m.e === 'stop') { r.emote = null; clearEmote(r.model); showEmoteLabel(r, null); return; }
    r.emote = { id: m.e, start: performance.now() };
    showEmoteLabel(r, EMOTE[m.e].label);
    const d = Math.hypot(r.p[0] - me.p[0], r.p[2] - me.p[2]);
    if (EMOTE[m.e].say && d < 30 && settings.radioVoice) audio.speak(EMOTE[m.e].say);
  },
  ach(m) {
    const a = ACHIEVEMENT[m.id];
    if (!a) return;
    if (m.pid === me.id) {
      hud.achievement(a.title, a.desc);
      audio.play('achieve');
    }
    hud.chat('🏆', 'SPEC', `${m.name} unlocked ${a.title}`, { radio: true });
  },
  rankup(m) {
    const name = RANKS[m.rank]?.name || '';
    if (m.id === me.id) {
      hud.center(m.placed ? 'RANKED!' : 'RANK UP!', `You are now ${name}`, 5, '#ffc440');
      audio.play('rankup');
    }
    hud.chat('⭐', 'SPEC', m.placed ? `${m.name} got ranked: ${name}` : `${m.name} ranked up to ${name}!`, { radio: true });
  },
  me(m) {
    const prevPrimary = me.inv.primary?.id, prevSecondary = me.inv.secondary?.id, prevTeam = me.team;
    const wasZombie = me.zombie;
    me.zombie = !!m.zombie;
    if (wasZombie !== me.zombie) { vmId = null; refreshViewModel(); }
    if (me.alive && !m.alive) die();
    Object.assign(me, { team: m.team, hp: m.hp, armor: m.armor, helmet: m.helmet, kit: m.kit, nvg: m.nvg, camo: m.camo, camoOn: m.camoOn, money: m.money });
    if (!me.nvg) me.nvgOn = false;
    applyServerInv(m.inv);
    if (me.team !== prevTeam) {
      for (const r of remotes.values()) updateTag(r);
      refreshViewModel();
    }
    if (me.pendingSlot) {
      me.pendingSlot = false;
      me.slot = bestSlot();
      vmId = null;
      refreshViewModel();
    } else if (me.alive) {
      if (m.inv.primary && m.inv.primary.id !== prevPrimary) switchSlot('primary', true);
      else if (m.inv.secondary && m.inv.secondary.id !== prevSecondary && !m.inv.primary) switchSlot('secondary', true);
      if (!weaponOf(me.slot)) switchSlot(bestSlot(), true);
    }
    if (menu.isOpen) menu.render();
  },
  gg(m) {
    me.ggLevel = m.level;
    const w = m.w;
    if (m.quiet) { if (me.alive) setTimeout(() => switchSlot(w === 'knife' ? 'knife' : w === 'he' ? 'he' : slotKey(w), true), 50); return; }
    hud.small(m.level === GUNGAME.length - 1 ? 'KNIFE LEVEL — a knife kill wins!' : `Level ${m.level + 1}: ${WEAPONS[w]?.name || w}`, 3);
    audio.play('ggup');
    // Hold the new weapon right away.
    if (me.alive) setTimeout(() => switchSlot(w === 'knife' ? 'knife' : w === 'he' ? 'he' : slotKey(w), true), 50);
  },
  ggStart(m) {
    me.ggLevel = 0;
    hud.center('GUN GAME', `${m.levels} weapons — one kill each. A knife kill on the last level wins.`, 5);
  },
  hns(m) {
    game.hideUntil = m.hideUntil;
    if (me.team === 'CT') hud.center('SEEKER', `The hiders get ${m.hide} seconds — then find them and knife them!`, 4, TEAM_COLOR.CT);
    else if (me.team === 'T') hud.center('HIDE!', `You have ${m.hide} seconds before the seekers come out. Flashbangs and a smoke help you get away.`, 5, TEAM_COLOR.T);
  },
  halftime(m) {
    me.halftimeAt = performance.now(); // the 'round' message right after shows it
    audio.play('go');
  },
  cfg(m) {
    const was = game.cfg.gameMode;
    game.cfg = { ...game.cfg, ...m.cfg };
    applyModeNames();
    if (was && m.cfg.gameMode && was !== m.cfg.gameMode) me.ggLevel = 0;
    renderStartMoney();
  },
  world(m) {
    applyLights(m.lights);
    applyBrokenGlass(m.glass);
    applyBrokenPieces(m.brk);
    applyDoors(m.doors);
  },
  doors(m) {
    // a stiff door (Mansion): it starts to swing while it creaks, and lets people through when it's open
    if (m.creak) {
      const s = game.doors.slice();
      s[m.i] = m.side;
      world?.setDoors(s);
      audio.play(map.doors[m.i]?.roller ? 'roller' : 'creak', m.p, m.creak);
      return;
    }
    applyDoors(m.doors);
    if (m.quiet) return;
    if (m.blown) {
      const d = map.doors[m.i];
      fx.debris([m.p[0] - 0.4, m.p[1] - 1, m.p[2] - 0.4], [m.p[0] + 0.4, m.p[1] + 1, m.p[2] + 0.4], null, 10);
      audio.play('crumble', m.p, 0.5);
      if (d) fx.puff(m.p, 0x8a7a66, 2, 2);
      return;
    }
    if (map.doors[m.i]?.roller) audio.play('roller', m.p, 1);
    else audio.play(m.open ? 'dooropen' : 'doorclose', m.p);
  },
  brk(m) {
    for (const id of m.ids) game.brk.add(id);
    applyBrokenPieces([...game.brk]);
    if (map.realism) {
      fx.dropSoot(game.brk);
      const each = Math.max(2, Math.min(6, Math.floor(140 / m.ids.length)));
      for (const id of m.ids.slice(0, 60)) {
        const pc = map.breakables[id];
        if (pc) fx.debris(pc.min, pc.max, m.from, each);
      }
      if (m.from) {
        const pc = map.breakables[m.ids[(Math.random() * m.ids.length) | 0]];
        if (pc) fx.smolder([0, 1, 2].map(k => (pc.min[k] + pc.max[k]) / 2), 14);
      }
    }
    // chunks bursting into dust and debris, and the crash of it
    let at = null;
    for (const id of m.ids.slice(0, 12)) {
      const pc = map.breakables?.[id];
      if (!pc) continue;
      const c = [0, 1, 2].map(k => (pc.min[k] + pc.max[k]) / 2);
      at ||= c;
      fx.rubble(c, pc.min, pc.max);
    }
    if (at) audio.play('crumble', at, Math.min(1, 0.4 + m.ids.length * 0.1));
  },
  glass(m) {
    for (const id of m.ids) {
      coll.breakGlass(id);
      game.broken.push(id);
      const pane = world?.pane(id);
      if (pane) { fx.glassShatter(pane.center, pane.size); audio.play('glass', pane.center); }
    }
    world?.setBrokenGlass(game.broken);
  },
  lights(m) {
    if (m.storm) { applyLights(m.lights); return; } // (the storm's power cut and its return: no switch's click)
    // (the same fuse box state again — power's circuits repeat the flood's blown fuse with the lamps worked out —
    // only the lamps: no second power-down sound; integration 2026-11-08)
    if (m.power && (m.power === 'off') === (game.lights?.power === false)) { applyLights(m.lights); return; }
    if (m.power) { powerChange(m); return; }
    applyLights(m.lights);
    audio.play('switch', m.p);
  },
  drive(m) {
    enterCar(m.id, m.car);
    if (m.moved) hud.small('The driver got out — you are driving now', 4);
  },
  ride(m) {
    enterRide(m.id, m.seat, m.gunner);
  },
  exited(m) {
    leaveCar(m.p, m.yaw);
  },
  gadgets(m) {
    gadgets.onState(m);
  },
  zip(m) {
    gadgets.onZip(m);
  },
  zipEnd(m) {
    gadgets.onZipEnd(m);
  },
  cctv(m) {
    gadgets.onCctv(m);
  },
  elevState(m) { elevator.onState(m); }, elevSfx(m) { elevator.onSfx(m); }, elevTo(m) { elevator.onTo(m); }, // elevator
  spawn(m) {
    if (me.driving != null || me.riding) leaveCar(null);
    gadgets.died();
    rope.died(); // rope
    heliC.died(); // heli
    if (isGG()) setTimeout(() => { const w = GUNGAME[me.ggLevel || 0]; if (me.alive && w === 'he') switchSlot('he', true); }, 150);
    Object.assign(me, {
      p: m.p.slice(), v: [0, 0, 0], yaw: m.yaw, pitch: 0, alive: true, spawnSeq: m.sq, reload: null, scope: 0,
      resumeScope: 0, punchP: 0, punchY: 0, crouch: false, onGround: true, act: null, pendingSlot: true, specId: null, mortar: null,
    });
    hud.spectating(null);
  },
  s(m) {
    // the parts that rarely change come only when they do: keep the last ones
    for (const k of SLOW_SNAP) { if (k in m) snapKeep[k] = m[k]; else m[k] = snapKeep[k]; }
    const est = m.time - performance.now();
    if (serverOffset === null || est > serverOffset) serverOffset = est;
    else serverOffset += (est - serverOffset) * 0.02;
    trackSnapshot(m.time);
    Object.assign(game, { phase: m.ph, tl: m.tl, el: m.el, score: m.sc, bomb: m.b, snapRecv: performance.now() });
    me.act = m.me;
    hud.score(m.sc);
    const seen = new Set();
    for (const [id, x, y, z, yaw, pitch, c, w, alive, tc, fl, mo, hid, pose = 0] of m.pl) {
      if (id === me.id) continue;
      seen.add(id);
      const team = tc === 1 ? 'T' : 'CT';
      let r = remotes.get(id);
      if (!r || r.team !== team || r.look !== lookFor(team)) {
        if (r) removeRemote(r);
        r = addRemote(id, team);
      }
      if (alive && !r.alive) { r.buf = []; r.lastP = null; r.deadT = 0; }
      if (!alive && r.alive) r.deadT = 0;
      r.alive = !!alive;
      r.fl = fl;
      r.mo = mo;
      r.hidden = !!hid;
      r.buf.push({ t: m.time, p: [x, y, z], yaw, pitch, c, w, alive, pose });
      if (r.buf.length > 300) r.buf.shift();
      if (w !== r.w) { r.w = w; setPlayerWeapon(r.model, w); }
    }
    for (const r of [...remotes.values()]) if (!seen.has(r.id)) removeRemote(r);
    // The rest once a frame, from the newest snapshot: after a Wi-Fi hiccup a burst of them arrives together, and
    // running all of this for each one froze the game (2026-12-22)
    pendingSnap = m;
  },
  catMeow(m) {
    catSound(m); // the mansion's cat: meow, mrrp, screech or hiss
  },
  shot(m) {
    const r = remotes.get(m.id);
    if (WEAPONS[m.w]?.melee) {
      audio.play('knife', m.o);
      for (const [dx, dy, dz, e, b] of m.tr) if (b) fx.blood([m.o[0] + dx * e, m.o[1] + dy * e, m.o[2] + dz * e]);
      return;
    }
    audio.play(m.sup ? 'sshot' : 'shot', m.o, m.w === 'm4a1' ? 'm4a1s' : m.w); // closecombat: (sshot: suppressed, heard only nearby)
    if (!m.sup) ug.shot(m.o, m.w); // underground: its echo
    // realism 11.1: a shotgun fired by our ear (within 3 m) leaves us half deaf for a moment
    if (WEAPONS[m.w]?.pellets && me.alive) { const e = eyePos(), d = Math.hypot(m.o[0] - e[0], m.o[1] - e[1], m.o[2] - e[2]); if (d < 3) audio.play('shellshock', null, 0.45 - d * 0.1); }
    let from = m.o;
    const muzzle = r?.model.userData.gun?.userData.muzzle;
    if (muzzle && r.model.visible) {
      muzzle.getWorldPosition(_v);
      from = [_v.x, _v.y, _v.z];
      if (!m.sup) fx.thirdPersonFlash(muzzle); // closecombat: no flash suppressed
    }
    if (!m.sup) fx.flashLight(from, 30, 0.05); // closecombat: (nor its light in the dark)
    for (const [dx, dy, dz, e, b, hw] of m.tr) {
      const d = [dx, dy, dz];
      const end = [m.o[0] + dx * e, m.o[1] + dy * e, m.o[2] + dz * e];
      if (Math.random() < (m.tr.length > 1 ? 0.25 : 0.6)) fx.tracer(from, end);
      if (b) { fx.blood(end); gore.hit(m.o, d, end, m.w); } // gore: the splatter on the wall behind
      else if (hw) {
        const hit = coll.raycast(m.o, d, e + 0.1);
        if (hit) { fx.decal(end, hit.n); if (m.tr.length === 1 || Math.random() < 0.4) fx.sparks(end, hit.n); }
      }
    }
    walls.remoteShot(m); // walls: holes in the walls the bullets went through
  },
  hit(m) {
    if (hideKills()) return; // war 13.2: no hit marker, no hit sound
    hud.hitmarker(m.hs);
    audio.play(m.hs ? 'hs' : 'hit');
  },
  dmg(m) {
    me.hp = m.hp;
    me.armor = m.armor;
    let side = null;
    if (m.from) {
      const rel = angleDiff(me.yaw, Math.atan2(-(m.from[0] - me.p[0]), -(m.from[2] - me.p[2])));
      side = Math.abs(rel) < Math.PI / 4 ? 'up' : Math.abs(rel) > (3 * Math.PI) / 4 ? 'down' : rel > 0 ? 'left' : 'right';
    }
    hud.damage(side);
    audio.play('hurt');
    me.punchP += 0.025;
  },
  kill(m) {
    const killer = m.k != null ? { name: nameOf(m.k), team: teamOf(m.k) } : null;
    const victim = { name: nameOf(m.v), team: teamOf(m.v) };
    hud.killfeed(killer, victim, m.w, m.hs, m.k === me.id || m.v === me.id);
    if (m.v === me.id) {
      die();
      if (killer && m.k !== me.id) {
        hud.small(`Killed by ${killer.name}`, 4);
        startKillcam(m.k, m.w, m.hs);
      }
    }
    announceKill(m, killer);
    const r = remotes.get(m.v);
    gore.kill(m, m.v === me.id ? me.p : r?.p); // gore: blood on our screen up close, the dying groan
    if (r && r.alive) { r.alive = false; r.deadT = 0; }
    if (m.gib) {
      // Our own death in the kill cam: the body bursts when the replay gets there.
      if (m.v === me.id && killcam) killcam.gib = m;
      else gibBody(m, r?.model, r?.look || teamOf(m.v));
    }
  },
  mines(m) {
    syncMines(m.list);
  },
  jammers(m) {
    syncJammers(m.list);
  },
  droneStart(m) {
    if (!me.drone) return;
    me.drone.id = m.id;
    me.drone.until = performance.now() + m.left;
    me.drone.bomb = +m.bomb || 0;
  },
  droneEnd(m) {
    endDrone(m.why);
  },
  droneHit(m) {
    // a bullet that didn't bring it down yet: sparks and a clack; its pilot's picture jumps
    fx.sparks(m.p, [0, 1, 0]);
    audio.play('dronehit', m.p);
    if (me.drone && me.drone.id === m.id) { me.drone.hp = m.hp; me.drone.hitAt = performance.now(); }
  },
  droneDown(m) {
    // shot down, caught in a blast or fallen: sparks, bits and a crack
    fx.sparks(m.p, [0, 1, 0]);
    fx.debris(m.p.map(v => v - 0.2), m.p.map(v => v + 0.2), null, 6);
    fx.puff(m.p, 0x3a3836, 0.8, 1, 0.6);
    audio.play('dronedown', m.p);
  },
  jamdown(m) {
    // shot to pieces: sparks, a crack and a puff of smoke
    fx.sparks(m.p, [0, 1, 0]);
    fx.sparks([m.p[0], m.p[1] + 0.3, m.p[2]], [0, 1, 0]);
    fx.puff([m.p[0], m.p[1] + 0.3, m.p[2]], 0x3a3836, 1, 1.2, 0.8);
    audio.play('crash', m.p);
  },
  satchels(m) {
    syncSatchels(m.list);
  },
  satchelThrow(m) {
    const obj = (syncSatchels.model ||= buildPlacedSatchel()).clone();
    obj.position.set(...m.o);
    scene.add(obj);
    satchelFlights.push({ obj, o: m.o, v: m.v, ms: m.ms, at: performance.now() });
  },
  mark(m) {
    const at = performance.now();
    for (let i = pings.length - 1; i >= 0; i--) if (pings[i].by === m.by) pings.splice(i, 1); // one each
    pings.push({ p: m.p, by: m.by, at });
    audio.play('radio');
    if (m.by !== me.id) hud.small(`${m.name} marked a spot on the radar (!)`, 2);
  },
  spot(m) {
    mortarInfo.target = { p: m.p, name: m.name, at: performance.now() };
    audio.play('radio');
    hud.chat(m.name, me.team, `Target! ${current() === 'mortar' ? (() => { const t = fromMortar(m.p); return `${milsText(t.b)}, ${Math.round(t.d)} m`; })() : 'Marked on the radar'}`, { teamOnly: true, radio: true });
  },
  impact(m) {
    // Nobody saw it: only a rough idea where (a few metres off).
    const p = m.seen ? m.p : [m.p[0] + (Math.random() - 0.5) * 8, m.p[1], m.p[2] + (Math.random() - 0.5) * 8];
    mortarInfo.impact = { p, seen: m.seen, at: performance.now() };
  },
  shell(m) {
    fx.shell(m.o, m.at, m.flight);
    audio.muffled = !!map.realism && indoors(me.p) !== indoors(m.o);
    audio.play('mortarfire', m.o);
    audio.muffled = false;
    // The scream of it coming down for the last few seconds, near where it lands: louder the closer it is to us
    const dur = Math.min(3.6, m.flight / 1000 - 0.3);
    setTimeout(() => {
      const d = Math.hypot(me.p[0] - m.at[0], me.p[2] - m.at[2]);
      audio.muffled = indoors(me.p);
      audio.play('whistle', m.at, { dur, close: clamp(1 - d / 40, 0, 1) });
      audio.muffled = false;
    }, m.flight - dur * 1000);
  },
  rocket(m) {
    fx.rocket(m.o, m.d, m.dist, m.speed);
    if (m.owner !== me.id) audio.play('shot', m.o, m.w || 'rpg');
  },
  nade(m) {
    fx.nade(m.k, m.o, m.v, m.fu ?? nadeFuse(m.k), p => audio.play('bounce', p)); // underground: (m.fu: up to an air vent's grille, or what's left coming out of one)
    xp.tagNade(m); // explosives: its id and kind (grabbing it)
    // 'Fire in the hole!' goes out on the thrower's team radio.
    if (m.vent == null && settings.radioVoice && m.k !== 'dronebomb' && (m.owner === me.id || teamOf(m.owner) === me.team)) audio.voice('ct_fireinhole'); // underground: (not again out of a vent)
  },
  boom(m) {
    audio.muffled = !!map.realism && indoors(me.p) !== indoors(m.p);
    try {
      this.boomInner(m);
    } finally {
      audio.muffled = false;
    }
    realBlast(m);
    ug.boom(m.p, m.k); // underground: its echo
  },
  boomInner(m) {
    if (m.k === 'flash') { fx.flashPop(m.p); audio.play('flashpop', m.p); return; }
    if (m.k === 'pmn' || m.k === 'mon50') {
      fx.explosion(m.p, false);
      audio.play('heboom', m.p);
      // the MON-50's fan of fragments
      if (m.k === 'mon50') {
        const base = Math.atan2(m.d[0], m.d[1]);
        for (let i = 0; i < 90; i++) {
          const a = base + (Math.random() - 0.5) * MINE.mon50.cone * 2, sp = 25 + Math.random() * 20;
          fx.emit([m.p[0], m.p[1] + 0.2, m.p[2]], [Math.sin(a) * sp, (Math.random() - 0.3) * 4, Math.cos(a) * sp], [1, 0.75, 0.35], 0.25 + Math.random() * 0.25, 2);
        }
      }
      const d = Math.hypot(me.p[0] - m.p[0], me.p[2] - m.p[2]);
      me.shake = Math.max(me.shake, clamp(1 - d / 15, 0, 1) * 0.7);
      if (me.alive && d < 8) shellShock(clamp(1.2 - d / 8, 0.3, 0.8)); // ringing ears, as for an HE
      return;
    }
    if (m.k === 'mortar') {
      fx.explosion(m.p, true);
      blastMark(m.p, 1.5);
      audio.play('mortarboom', m.p);
      const d = Math.hypot(me.p[0] - m.p[0], me.p[1] - m.p[1], me.p[2] - m.p[2]);
      me.shake = Math.max(me.shake, clamp(1 - d / 45, 0, 1) * 1.8);
      if (me.alive && d < 16) shellShock(clamp(1.3 - d / 16, 0.3, 1));
      return;
    }
    if (m.k === 'rpg' || m.k === 'rpg26') {
      const s = m.k === 'rpg26' ? 0.75 : 1; // the RPG-26's smaller warhead
      fx.explosion(m.p, true);
      blastMark(m.p, 1.0 * s);
      audio.play('rpgboom', m.p);
      const d = Math.hypot(me.p[0] - m.p[0], me.p[1] - m.p[1], me.p[2] - m.p[2]);
      me.shake = Math.max(me.shake, clamp(1 - d / (30 * s), 0, 1) * 1.2 * s);
      if (me.alive && d < 12 * s) shellShock(clamp(1.3 - d / (12 * s), 0.3, 1)); // ringing ears up close
      return;
    }
    if (m.k === 'satchel') {
      fx.explosion(m.p, true);
      blastMark(m.p, 0.9);
      audio.play('rpgboom', m.p);
      const d = Math.hypot(me.p[0] - m.p[0], me.p[1] - m.p[1], me.p[2] - m.p[2]);
      me.shake = Math.max(me.shake, clamp(1 - d / 25, 0, 1) * 1.0);
      if (me.alive && d < 10) shellShock(clamp(1.2 - d / 10, 0.3, 0.9));
      return;
    }
    if (m.k === 'drone') {
      fx.explosion(m.p, true);
      blastMark(m.p, 0.8);
      audio.play('rpgboom', m.p);
      const d = Math.hypot(me.p[0] - m.p[0], me.p[1] - m.p[1], me.p[2] - m.p[2]);
      me.shake = Math.max(me.shake, clamp(1 - d / 22, 0, 1) * 0.9);
      if (me.alive && d < 9) shellShock(clamp(1.2 - d / 9, 0.3, 0.9));
      return;
    }
    if (m.k === 'car') {
      fx.explosion(m.p, true);
      audio.play('carboom', m.p);
      const d = Math.hypot(me.p[0] - m.p[0], me.p[2] - m.p[2]);
      me.shake = Math.max(me.shake, clamp(1 - d / 30, 0, 1) * 1.1);
      return;
    }
    if (m.k === 'smoke') { fx.smoke(m.p); audio.play('smoke', m.p); return; }
    if (m.k === 'molotov') { audio.play('molotov', m.p); return; } // the fire itself arrives as a 'fire' message
    const big = m.k === 'c4';
    fx.explosion(m.p, big);
    audio.play(big ? 'c4boom' : 'heboom', m.p);
    const d = Math.hypot(me.p[0] - m.p[0], me.p[2] - m.p[2]);
    me.shake = Math.max(me.shake, clamp(1 - d / (big ? 40 : 15), 0, 1) * (big ? 1.2 : 0.6));
    // ringing ears when an HE goes off close by, or the bomb (much further, full strength)
    if (m.k === 'he' && me.alive && d < 8) shellShock(clamp(1.2 - d / 8, 0.3, 0.8));
    if (big && me.alive && d < 25) shellShock(clamp(1.3 - d / 25, 0.3, 1));
  },
  flashed(m) {
    hud.flashbang(m.a, m.dur);
    audio.play('ring', null, m.dur * 0.8);
  },
  fire(m) {
    let ceil = null;
    if (map.realism && indoors(m.p)) {
      const up = coll.raycast([m.p[0], m.p[1] + 0.5, m.p[2]], [0, 1, 0], 8, 'solid');
      if (up) ceil = m.p[1] + 0.5 + up.t;
    }
    fx.fire(m.id, m.p, m.life, m.r, ceil);
  },
  fireOut(m) {
    fx.fireOut(m.id);
  },
  round(m) {
    trk.reset(); // phone tracker
    haunt.reset(); // haunt: a fresh haunt
    mortarInfo.target = mortarInfo.impact = null;
    spotted.clear();
    lostSpots.clear();
    fx.clearDecals();
    walls.round(); // walls: the holes, pipes, cables and floors are as new
    fx.clearCraters();
    fx.clearGibs();
    bleed.clear(); // blood trails
    heldFeed = []; startKD = new Map((game.roster || []).map(p => [p.id, { k: p.k, d: p.d }])); // war 13.2
    gore.round(); // gore: clean walls, no bodies
    me.daze = null;
    fx.clearFires();
    fx.clearSmoke(); // (the last round's smoke mustn't hang under the ceiling into the new one)
    if (me.roundBuys.length) me.lastBuys = me.roundBuys;
    me.roundBuys = [];
    if (performance.now() - (me.halftimeAt || 0) < 2000) {
      hud.center('HALFTIME', `Teams switched sides — you are now ${me.team === 'T' ? 'a Terrorist' : 'a Counter-Terrorist'}. Round ${m.n}, buy time.`, 5);
    } else if (!isHNS()) hud.center(`Round ${m.n}`, 'Buy time — press B to buy (F1 autobuy, F2 rebuy)', 3);
  },
  roundEnd(m) {
    for (const a of heldFeed.splice(0)) killfeed0(...a); // war 13.2: the round's kills, now
    if (m.solo) hud.center(`${m.solo} wins!`, m.reason, 9, TEAM_COLOR[m.winner]);
    else hud.center(`${TEAM_NAME[m.winner]} Win`, m.matchMsg ? `${m.reason}\n${m.matchMsg}` : m.reason, m.matchMsg ? 9 : 5, TEAM_COLOR[m.winner]);
    audio.play(me.team === 'SPEC' || (m.solo ? m.mvp?.id === me.id : me.team === m.winner) ? 'win' : 'lose');
    // 'Counter-Terrorists win' / 'Terrorists win' — after 'Bomb has been defused' when that ended the round.
    const winVoice = isZM() || m.solo ? null : m.winner === 'CT' ? 'ctwin' : m.winner === 'T' ? 'terwin' : null;
    if (winVoice) setTimeout(() => audio.voice(winVoice), /defused/i.test(m.reason || '') ? 1900 : 300);
    hud.mvp(m.mvp, m.mvp?.id === me.id);
    if (m.mvp?.id === me.id) setTimeout(() => audio.play('mvp'), 600);
  },
  matchEnd(m) {
    stopKillcam();
    hud.matchSummary(m, me.id);
    endVote = m.vote ? { ...m.vote, mine: null, endsAt: performance.now() + m.vote.left * 1000 } : null;
    renderEndVote();
    if (document.pointerLockElement) document.exitPointerLock();
    setTimeout(refreshLeaderboard, 2500);
  },
  endvote(m) {
    if (!endVote) return;
    Object.assign(endVote, m.vote, { endsAt: performance.now() + m.vote.left * 1000 });
    renderEndVote();
    audio.play('click');
  },
  hostageKilled(m) {
    const killer = m.k != null ? { name: nameOf(m.k), team: teamOf(m.k) } : null;
    hud.killfeed(killer, { name: 'Hostage', team: 'H' }, m.w, false, m.k === me.id);
  },
  msg(m) {
    if (m.big) hud.center(m.text, '', 3);
    else hud.small(m.text, 3);
  },
  chat(m) {
    hud.chat(m.name, m.team, m.text, { teamOnly: m.teamOnly, dead: m.dead });
    audio.play('chat');
  },
  radio(m) {
    hud.chat(m.name, m.team, m.text, { radio: true });
    audio.play('radio');
    radioSpeak(m.text);
    const r = remotes.get(m.id);
    if (r) r.radioUntil = performance.now() + 2500;
  },
  sprayimg(m) {
    sprayTexture(m.id, m.data);
  },
  spray(m) {
    const tex = getSprayTexture(m.id);
    if (tex) fx.spray(m.id, tex, m.p, m.n, m.yaw);
    audio.play('spray', m.p);
  },
  sfx(m) {
    if (m.s === 'planted') { audio.play('beep'); audio.voice('bombpl'); }
    else if (m.s === 'defused') audio.voice('bombdef') || audio.play('defused');
    else if (m.s === 'go') audio.voice(ROUND_START_VOICES[Math.floor(Math.random() * ROUND_START_VOICES.length)]) || audio.play('go');
    else if (m.s === 'defusing') hud.small('A teammate is defusing the bomb', 2);
    else audio.play(m.s, m.p || null);
  },
  ping(m) { net.send({ t: 'pong', ts: m.ts, buf: Math.round(interpMs) }); },
  left(m) {
    const r = remotes.get(m.id);
    if (r) removeRemote(r);
    fx.removeSpray(m.id);
  },
  ...disguise.handlers, // Disguise: disguiseOn / disguiseOff / disguiseFx
  ...xp.handlers, // explosives: xpGrab, xpHot, xpTraps, xpDms
  ...cc.handlers, // closecombat: ccDisarmed, ccDoor, ccShove
});
const bleed = new BloodTrails(scene, { me, remotes, net, hud, audio, coll: () => coll, map: () => map, downed: () => body.downed() }); // blood trails (public/js/blood.js)
initShield({ me, net, hud, audio, hostages, game, switchSlot, coll: () => coll }); // shield: its messages and state
initCarry({ me, remotes, hostages }); // carry
initWounds({ net, me, game, remotes, hud, keys, audio, switchSlot, weaponOf, nameOf, canvas: renderer.domElement, busy: () => gadgets.busy() || !!me.drone || stealth.inTrunk(), blockE: () => shieldHolding() || canPlantHere() || canDefuseHere() }); // wounds: (before initBody: body.js's hints go over these)
initBody({ net, me, game, remotes, hud, keys, firing: () => mouse1, switchSlot, weaponOf, nameOf, teamOf, audio, busy: () => gadgets.busy() || !!me.drone || stealth.inTrunk() }); // body (integration: + in a trunk: E gets out first, as on the server)
gore.initGore({ scene, me, remotes, audio, coll: () => coll, floor: (x, y, z) => (bleed.coll ? bleed.floor(x, y, z) : null), lying: r => body.lying(r), medic: () => warOn(game.cfg.medicCalls, map) }); // gore (war 13.1: medic)
// war 13.2: no kill confirmation while the round is on (dead or alive): the kill feed (kills, downs, hostages) is held
// back and shown when the round ends; the scoreboard shows the round-start kills and every enemy alive.
const hideKills = () => game.phase === 'live' && warOn(game.cfg.noKillConfirm, map);
let heldFeed = [], startKD = new Map();
const killfeed0 = hud.killfeed.bind(hud);
hud.killfeed = (...a) => (hideKills() ? heldFeed.push(a) : killfeed0(...a));
const shownRoster = () => !hideKills() ? game.roster : (game.roster || []).map(p => ({ ...p, ...(startKD.get(p.id) || {}), alive: p.team === me.team ? p.alive : true }));
cc.initCloseCombat({ me, game, net, hud, remotes, switchSlot, eyePos, coll: () => coll, isMate: r => isMate(r), lying: r => body.lying(r), off: () => isGG() || isZM() }); // closecombat
xp.initExplosives({ me, game, net, hud, fx, audio, scene, remotes, current: () => current(), coll: () => coll, eyePos, aimDir, busy: () => gadgets.busy() || !!me.drone || stealth.inTrunk() }); // explosives: (after initBody: grabbing a grenade's hint goes over a revive's)

// The Mansion's gadgets: the zip line (see gadgets.js).
const gadgets = createGadgets({
  scene, me, net, audio, hud, fx, remotes, serverNow, stopEmote: () => stopEmote(),
  power: () => circuits.powered('cctv'), jammers: () => [...jammerModels.values()].map(e => e.p), // (power: the CCTV's circuit)
});
Object.assign(net.handlers, locks.handlers); // locks
Object.assign(net.handlers, safeC.handlers, rope.handlers, heliC.handlers); // (heli: heliIn, heliOut, heliFuel, slide, slideEnd)
for (const k of ['heliIn', 'heliOut', 'slide']) { const f = net.handlers[k]; net.handlers[k] = m => { f(m); refreshViewModel(); }; } // (heli: a seat changed: the gun in our hands, the door gunner's PKT) // safe: safe; rope: rope, ropeEnd
Object.assign(net.handlers, haunt.handlers); // haunt: haunt, hauntUsed, rigs
Object.assign(net.handlers, trk.handlers); // phone tracker: trk, trkScan, trkInfo, trkHit
Object.assign(net.handlers, storm.handlers); // storm: a lightning strike
Object.assign(net.handlers, gas.handlers); // gas: gasLeak, gasBoom, gasCough
// elevator: the lift in the Mansion (see elevator.js)
const elevator = createElevator({ scene, me, net, audio, serverNow, coll: () => coll, mines: mineModels, satchels: satchelModels });
// power: the breakers, the generator, the lift's cable (see power.js); circuits.powered(c) / poweredAt(pos) for others
const circuits = createPower({ scene, me, net, audio, fx, game, serverNow, coll: () => coll });
Object.assign(net.handlers, circuits.handlers); // power: power, pwPop, pwSfx
Object.assign(net.handlers, betUI.handlers); // bet feature: betOk, betNo, betNew, betTrack, betEnd, betRound

// ---------------------------------------------------------------- per-frame updates

// Sitting in a car or the helicopter: shooting out of it (the pickup's and the helicopter's gunners on their PKT).
function seatedFire(dt, now) {
  const canFire = game.phase !== 'freeze' && !ui.chat && locked && !me.act;
  if (mouse1 && canFire) tryFire(now);
  if (me.reload && now >= me.reload.until) finishReload();
  if (now - me.lastFire > (WEAPONS[current()].rate || 0.1) * 1000 + 150) {
    if (!mouse1) me.shotsFired = 0;
    const k = Math.min(1, dt * 7);
    me.punchP -= me.punchP * k;
    me.punchY -= me.punchY * k;
  }
}

function updateLocal(dt, now) {
  if (!me.alive) return;
  elevator.local(dt, now); // elevator: in the lift we ride up and down with it (before we move)
  if (gadgets.local(dt, now)) return;
  if (rope.local()) return; // rope: swinging in, along the server's path
  if (heliC.local(dt)) { seatedFire(dt, now); return; } // heli: the pilot flies it and fires the nose PKT; a passenger sits, a door gunner fires the PKT (as in a car)
  if (stealth.local(dt, now)) return; // stealth: in a car's trunk you go where it goes (no walking, no shooting)
  if (me.drone) { updateDroneFlight(dt, now); return; }
  if (me.driving != null && me.car) { updateDriving(dt, now); return; }
  if (me.riding) {
    updateRiding();
    seatedFire(dt, now);
    return;
  }
  const moveBoxes = coll.move(null, me.p, 2);
  const id = current(), def = WEAPONS[id];
  const localUse = (me.usingKey || me.usingMouse) && (canPlantHere() || canDefuseHere() || !!mineToDefuse() || atFuseBox() || !!satchelToDefuse() || gadgets.holdSpot() || !!flood.hint() || !!gas.hint()); // (Floodgate, gas: their valves too)
  const frozen = game.phase === 'freeze' || !!me.act || localUse || ui.chat || !locked || seekerWaiting() || !!me.mortar || body.frozen(); // body: playing dead

  shieldLimitKeys(keys); // shield: no ducking or jumping while holding a hostage
  carryLimitKeys(keys); // carry: nor while carrying one
  const wantCrouch = (!ui.chat && (keys.has('ControlLeft') || keys.has('ControlRight'))) || !!me.mortar || body.crouched(); // body: crawling
  // Ducking in the air pulls the legs up half way, as in CS: a crouch-jump reaches higher (into vents and windows).
  // Standing up in the air lets them down again, if there's room below.
  const tuck = (PLAYER.height - PLAYER.crouchHeight) / 2;
  if (wantCrouch && !me.crouch) {
    if (!me.onGround && !me.riding && !ladderAt(map.ladders, me.p, PLAYER.height) && !inWater(map.water, me.p) && !overlapsAny(moveBoxes, me.p[0], me.p[1] + tuck, me.p[2], PLAYER.radius, PLAYER.crouchHeight)) {
      me.p[1] += tuck;
      me.eyeH -= tuck;
    }
    me.crouch = true;
  } else if (!wantCrouch && me.crouch) {
    if (!overlapsAny(moveBoxes, me.p[0], me.p[1] + 0.01, me.p[2], PLAYER.radius, PLAYER.height)) me.crouch = false;
    else if (!me.onGround && !overlapsAny(moveBoxes, me.p[0], me.p[1] - tuck, me.p[2], PLAYER.radius, PLAYER.height)) {
      me.p[1] -= tuck;
      me.eyeH += tuck;
      me.crouch = false;
    }
  }

  let fw = 0, st = 0;
  if (!frozen) {
    if (keys.has('KeyW')) fw++;
    if (keys.has('KeyS')) fw--;
    if (keys.has('KeyD')) st++;
    if (keys.has('KeyA')) st--;
  }
  const sy = Math.sin(me.yaw), cy = Math.cos(me.yaw);
  let wx = -sy * fw + cy * st, wz = -cy * fw - sy * st;
  const len = Math.hypot(wx, wz);
  if (len > 0) { wx /= len; wz /= len; }
  const walking = keys.has('ShiftLeft') || keys.has('ShiftRight');
  let speed = def.speed * (me.scope ? 0.55 : 1);
  if (me.crouch) speed *= 0.34;
  else if (walking) speed *= 0.52;
  speed = shieldSpeed(speed, def); // shield: walking pace while holding a hostage
  speed = carrySpeed(speed, def); // carry: walking pace while carrying a hostage
  const wet = inWater(map.water, me.p);
  if (wet) speed *= 0.7;
  speed *= 1 - 0.45 * Math.min(1, dazed(performance.now()));
  speed *= bleed.speedMul(); // blood trails: slow while bandaging
  speed = body.move(speed); // body: a crawl while down, no jumping
  speed = wounds.speed(speed); // wounds: a limp, dragging (slow), being dragged or ending it (still)
  // Swim up: hold Space in water to rise to the surface and climb out over the edge.
  if (wet && keys.has('Space') && !frozen) { me.v[1] = Math.max(me.v[1], 3.2); me.onGround = false; }

  // Ladders: look up + W climbs, look down + W descends, Space jumps off.
  let ladder = now > (me.ladderFree || 0) ? ladderAt(map.ladders, me.p, me.crouch ? PLAYER.crouchHeight : PLAYER.height) : null;
  // Standing at the foot of a ladder and facing away from it: just walk.
  if (ladder && me.onGround && (-sy * -ladder.n[0] + -cy * -ladder.n[1]) < 0.3) ladder = null;
  if (ladder) {
    if (me.jumpQueued && !frozen) {
      me.v = [ladder.n[0] * 4, 3.5, ladder.n[1] * 4];
      me.ladderFree = now + 400;
      me.jumpQueued = false;
    } else {
      const climb = fw * (me.pitch > -0.45 ? 1 : -1);
      // W/S move along the ladder; A/D shuffle sideways. Near the top you step off forwards,
      // at the bottom you can walk away.
      let hx = cy * st * 1.5, hz = -sy * st * 1.5;
      // Hug the ladder (so you fit up through a hatch or into a vent at the top).
      const [px, pz] = ladderPull(ladder, me.p);
      hx += px; hz += pz;
      if ((climb > 0 && me.p[1] > ladder.max[1] - 0.6) || (me.onGround && climb <= 0)) { hx = wx * 2.5; hz = wz * 2.5; }
      // (A ladder that ends beside a ledge: shuffle off sideways onto it.)
      const off = climb > 0 && !st && me.p[1] > ladder.max[1] - 0.6 ? ladderExit(ladder, me.p, moveBoxes) : null;
      if (off) { hx = off[0]; hz = off[1]; }
      // Duck at the top so you fit through a window (like crouch-climbing in CS).
      if (climb > 0 && me.p[1] > ladder.max[1] - 0.6) me.crouch = true;
      me.v[0] = hx;
      me.v[2] = hz;
      // At the top, stay put just above the ladder end so you can step off forwards.
      me.v[1] = climb > 0 && me.p[1] > ladder.max[1] - 0.12 ? 0 : climb * 3.4;
      if (Math.abs(me.v[1]) > 0.1) {
        me.ladderDist = (me.ladderDist || 0) + Math.abs(me.v[1]) * dt;
        if (me.ladderDist > 0.7) { me.ladderDist = 0; audio.play('ladder'); }
      }
    }
  } else if (me.onGround) {
    const k = Math.min(1, dt * 10);
    me.v[0] += (wx * speed - me.v[0]) * k;
    me.v[2] += (wz * speed - me.v[2]) * k;
    me.airSpeed = Math.hypot(me.v[0], me.v[2]);
    if (me.jumpQueued && !frozen) {
      me.v[1] = PLAYER.jump * (me.zombie ? 1.12 : 1);
      me.onGround = false;
    }
  } else if (len) {
    me.v[0] += wx * speed * dt * 2;
    me.v[2] += wz * speed * dt * 2;
    const hs = Math.hypot(me.v[0], me.v[2]), max = Math.max(speed, me.airSpeed);
    if (hs > max) { me.v[0] *= max / hs; me.v[2] *= max / hs; }
  }
  me.jumpQueued = false;

  const wasGround = me.onGround, vy = me.v[1];
  me.climbing = !!ladder;
  movePlayer(me, dt, moveBoxes, ladder ? 0 : PLAYER.gravity * (game.cfg.party?.lowGravity ? 0.4 : 1));
  if (me.emote && (fw || st || me.v[1] > 0.5)) stopEmote();
  // A car that drove into us pushes us out of the way.
  for (const b of coll.carBoxes()) {
    const h = me.crouch ? PLAYER.crouchHeight : PLAYER.height;
    if (!overlapsBox(me.p[0], me.p[1], me.p[2], PLAYER.radius, h, b)) continue;
    const pushes = [[b.min[0] - PLAYER.radius - me.p[0], 0], [b.max[0] + PLAYER.radius - me.p[0], 0], [0, b.min[2] - PLAYER.radius - me.p[2]], [0, b.max[2] + PLAYER.radius - me.p[2]]];
    const [dx, dz] = pushes.sort((a, c) => Math.hypot(...a) - Math.hypot(...c))[0];
    me.p[0] += dx;
    me.p[2] += dz;
  }
  if (!wasGround && me.onGround && vy < -5) audio.play('land', null, surfaceAt(me.p));
  // Ease the view over small steps (stairs, slopes) instead of popping up and down.
  const viewY = Number.isFinite(me.viewY) ? me.viewY : me.p[1], dy = me.p[1] - viewY;
  me.viewY = me.onGround && Math.abs(dy) < 0.6 ? viewY + dy * Math.min(1, dt * 16) : me.p[1];

  const hs = Math.hypot(me.v[0], me.v[2]);
  if (me.onGround && !walking && !me.crouch && hs > (wet ? 2.5 : 3.5)) {
    me.stepDist += hs * dt;
    if (me.stepDist > (wet ? 1.8 : 2.4)) { me.stepDist = 0; audio.play(wet ? 'splash' : 'step', null, surfaceAt(me.p)); }
  }
  me.eyeH += ((me.crouch ? PLAYER.crouchEye : PLAYER.eye) - me.eyeH) * Math.min(1, dt * 14);
  body.eye(dt); // body: low on the floor while down

  if (me.reload && now >= me.reload.until) finishReload();
  if (me.resumeScope && now >= me.resumeAt) {
    if (WEAPONS[current()].sniper && !me.reload) me.scope = me.resumeScope;
    me.resumeScope = 0;
  }
  const canFire = game.phase !== 'freeze' && !ui.chat && locked && !me.act && !body.frozen(); // body: not while playing dead
  if (mouse1 && canFire) tryFire(now);
  if (now - me.lastFire > (def.rate || 0.1) * 1000 + 150) {
    if (!mouse1) me.shotsFired = 0;
    const k = Math.min(1, dt * 9);
    me.punchP -= me.punchP * k;
    me.punchY -= me.punchY * k;
  } else {
    // the view settles back even while spraying
    const k = Math.min(1, dt * 3);
    me.punchP -= me.punchP * k;
    me.punchY -= me.punchY * k;
  }
  const item = currentItem();
  if (item && item.mag === 0 && item.res > 0 && !me.reload && now >= me.nextShot) startReload();
}

function specCandidates() {
  return [...remotes.values()].filter(r => r.alive && r.buf.length && disguise.watchable(r.id) && (me.team === 'SPEC' || isMate(r) || (isDM() && inTeamName(me.team)))); // Disguise: watchable
}
function cycleSpectate() {
  const list = specCandidates();
  if (!list.length) { me.specId = null; return; }
  const i = list.findIndex(r => r.id === me.specId);
  me.specId = list[(i + 1) % list.length].id;
}

function updateCamera(dt, now) {
  let fov = BASE_FOV, gfov = null;
  specActive = false;
  if (killcam) {
    killcamCamera();
    hud.spectating(null);
  } else if (me.alive && (gfov = gadgets.camera(camera))) {
    fov = gfov; // (watching a security camera)
    hud.spectating(null);
  } else if (me.alive && me.drone) {
    droneCamera();
    fov = 95;
    hud.spectating(null);
  } else if (me.alive && me.driving != null && me.car) {
    carCamera();
    hud.spectating(null);
  } else if (me.alive && heliC.camera(camera)) {
    hud.spectating(null); // heli: the pilot's chase camera
  } else if (me.alive && me.emote) {
    emoteCamera(now);
    hud.spectating(null);

  } else if (me.alive) {
    camera.position.set(me.p[0], (me.driving == null && !me.riding && Number.isFinite(me.viewY) ? me.viewY : me.p[1]) + me.eyeH, me.p[2]);
    camera.rotation.set(me.pitch + me.punchP, me.yaw + me.punchY, 0);
    const z = WEAPONS[current()].zoom;
    if (me.scope && z) fov = z[me.scope - 1];
    hud.spectating(null);
  } else if (haunt.camera(camera, dt)) {
    hud.spectating(null); // haunt: floating as a ghost
  } else {
    const since = me.deathAt ? now - me.deathAt : Infinity;
    const canSpec = me.joined && since > 2500;
    let target = me.specId != null ? remotes.get(me.specId) : null;
    if (target && !target.alive) target = null;
    if (!target && canSpec) {
      const list = specCandidates();
      if (list.length) { target = list[0]; me.specId = target.id; }
    }
    if (target && canSpec) {
      specActive = true;
      camera.position.set(target.p[0], target.p[1] + (target.c ? PLAYER.crouchEye : PLAYER.eye), target.p[2]);
      camera.rotation.set(target.pitch, target.yaw, 0);
      hud.spectating(target.name);
    } else if (me.joined && since <= 2500) {
      camera.position.set(me.p[0], me.p[1] + 0.5, me.p[2]);
      camera.rotation.set(me.pitch * 0.5 - 0.3, me.yaw, 0.3);
      hud.spectating(null);
    } else {
      const a = now * 0.00004;
      camera.position.set(Math.sin(a) * 55, 48, Math.cos(a) * 55);
      camera.lookAt(0, 0, 0);
      hud.spectating(null);
    }
  }
  if (me.shake > 0) {
    camera.position.x += (Math.random() - 0.5) * me.shake * 0.25;
    camera.position.y += (Math.random() - 0.5) * me.shake * 0.25;
    me.shake = Math.max(0, me.shake - dt * 1.5);
  }
  if (camera.fov !== fov) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
  camera.updateMatrixWorld();
  camera.getWorldDirection(_v);
  const ear = gadgets.ear(); // (at the CCTV desk we hear from our own head, not the camera)
  if (ear) audio.listener(_earP.fromArray(ear.p), _earF.fromArray(ear.fwd));
  else audio.listener(camera.position, _v);

  // Flashlight follows the view
  flashlight.intensity = me.alive && me.flashlight && !gadgets.watching() ? 70 : 0;
  if (flashlight.intensity) {
    flashlight.position.copy(camera.position).addScaledVector(_v, 0.2);
    flashlight.position.y -= 0.1;
    flashlight.target.position.copy(camera.position).addScaledVector(_v, 10);
  }
}

// Eyes adjust to darkness (eyes.js): how bright it is here (the sky light that gets into the room, against Mansion by
// day's; a lit room's glow; the flashlight and nightvision count as bright), through the exposure. Dead or at the
// CCTV: plain.
const skyLight = th => { const c = parseInt(th.hemi.sky.slice(1), 16); return Math.min(1, th.hemi.intensity * (0.3 * (c >> 16) + 0.59 * ((c >> 8) & 255) + 0.11 * (c & 255)) / 255 / 1.76); };
function updateEyes(dt) {
  const base = map.theme.exposure || 1;
  if (!me.alive || gadgets.watching()) { resetEyes(); renderer.toneMappingExposure = base; return; }
  const light = me.nvgOn ? 1 : Math.max(ambientAt(camera.position) * skyLight(map.theme), Math.min(1, glowAt(camera.position) * 0.7), me.flashlight ? 0.8 : 0);
  renderer.toneMappingExposure = base * adaptEyes(light, dt);
}

function updateViewModel(dt, now) {
  if (!vm) return;
  vm.visible = me.alive && me.driving == null && !me.drone && !gadgets.hidesWeapon() && !heliC.piloting() && !(me.scope && WEAPONS[current()].sniper);
  // (dimmer on a night map outdoors, map.theme.viewmodel; lit by a room's glow indoors)
  const amb = ambientAt(camera.position), k = map.theme.viewmodel ?? 1, glow = glowAt(camera.position);
  vmHemi.intensity = 2.2 * Math.max(0.12, amb) * Math.max(k, Math.min(1, glow * 0.7));
  vmSun.intensity = amb < 1 ? 0.15 : 1.6 * k;
  if (!vm.visible) return;
  const u = vm.userData;
  const hs = Math.hypot(me.v[0], me.v[2]);
  me.bobT += dt * hs * 1.6;
  const bob = me.onGround ? Math.min(1, hs / 6) : 0;
  let x = u.base.x + Math.sin(me.bobT) * 0.012 * bob;
  let y = u.base.y + Math.abs(Math.cos(me.bobT)) * 0.012 * bob;
  let z = u.base.z, rx = 0, ry = 0, rz = 0;

  me.kick = Math.max(0, me.kick - dt * 12);
  z += me.kick * 0.04;
  rx += me.kick * 0.06;

  if (now < me.drawUntil) {
    const f = (me.drawUntil - now) / 600;
    y -= f * 0.25;
    rx -= f * 0.6;
  }
  if (me.reload) {
    const f = clamp((now - me.reload.start) / me.reload.dur, 0, 1);
    const k = Math.sin(f * Math.PI);
    y -= k * 0.06;
    rx -= k * 0.25;
    rz += k * 0.45;
    // magazine drops out and a fresh one goes in; then the bolt/slide is worked
    if (u.mag) {
      const out = f < 0.2 ? f / 0.2 : f < 0.45 ? 1 : f < 0.6 ? 1 - (f - 0.45) / 0.15 : 0;
      u.mag.position.y = u.magBase.y - out * 0.25;
      u.mag.visible = !(f > 0.25 && f < 0.4);
    }
    if (u.action) u.action.position.z = u.actionBase.z + (f > 0.72 && f < 0.85 ? 0.05 : 0);
    if (u.pump) u.pump.position.z = u.pumpBase.z + (f > 0.8 && f < 0.92 ? 0.08 : 0);
  } else {
    if (u.mag) { u.mag.position.copy(u.magBase); u.mag.visible = true; }
    if (u.action) u.action.position.z = u.actionBase.z + (now < me.flashUntil + 30 ? 0.04 : 0);
    if (u.pump) {
      const since = now - me.lastFire, def = WEAPONS[current()];
      u.pump.position.z = u.pumpBase.z + (def.after === 'pump' || current() === 'm3' ? (since > 250 && since < 600 ? 0.08 : 0) : 0);
    }
  }
  if (me.nadeHold) {
    const k = Math.min(1, (now - me.nadeHold.at) / 200);
    y += k * (me.nadeHold.strong ? 0.03 : -0.04);
    z += k * 0.04;
    x += k * 0.03;
    rx += k * (me.nadeHold.strong ? 0.5 : -0.3);
  }
  if (me.swing > 0) {
    me.swing = Math.max(0, me.swing - dt * 4);
    const k = Math.sin(me.swing * Math.PI);
    if (me.swingAlt) z -= k * 0.15;
    else { ry += k * 0.9; x -= k * 0.08; rz -= k * 0.4; }
  }
  const dyaw = angleDiff(me.lastYaw, me.yaw);
  me.lastYaw = me.yaw;
  me.sway += (clamp(dyaw * 2, -0.08, 0.08) - me.sway) * Math.min(1, dt * 10);
  x += me.sway * 0.3;
  ry += me.sway;

  vm.position.set(x, y, z);
  vm.rotation.set(rx, ry, rz);
  if (u.flash) {
    u.flash.visible = now < me.flashUntil && !cc.sup(current()); // closecombat: no flash suppressed
    u.flash.material.rotation = Math.random() * Math.PI;
  }
}

const fmtTime = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

let radarAt = 0, radarMates = [];
function updateHud(now) {
  hud.overlays(now, me.alive && me.nvgOn && !gadgets.watching());
  // (watching a security camera: its black and white picture instead)
  const nvgFilter = (me.alive && gadgets.screenFilter()) || (me.alive && me.nvgOn ? 'brightness(1.5) contrast(1.15) grayscale(1) sepia(1) hue-rotate(50deg) saturate(3.5)' : '');
  if (renderer.domElement.style.filter !== nvgFilter) renderer.domElement.style.filter = nvgFilter; // only when it changes
  setNvg(!me.alive || gadgets.watching() ? 0 : me.nvgOn ? 0.5 : nightEyes());
  if (!me.joined) return;
  const id = current(), def = WEAPONS[id];
  hud.status(me, me.alive ? id : null);
  if ((isGG() || isDM() || isHNS()) && game.phase !== 'warmup') hud.set('money', ''); // nothing to pay for
  hud.blind(seekerWaiting() ? Math.ceil((game.hideUntil - serverNow()) / 1000) : null);

  const tl = Math.max(0, game.tl - (now - game.snapRecv) / 1000);
  let phase = '';
  if (game.phase === 'warmup') { hud.timer('WARMUP'); phase = 'Waiting for players on both teams — free buying'; }
  else if (isGG() && game.phase === 'live') { hud.timer('GUN GAME'); phase = ggStatus(); }
  else if (isDM() && game.phase === 'live') { hud.timer(fmtTime(Math.ceil(tl))); phase = dmStatus(); }
  else if (isHNS() && (game.phase === 'live' || game.phase === 'freeze')) { hud.timer(fmtTime(Math.ceil(tl))); phase = hnsStatus(); }
  else if (isZM() && (game.phase === 'live' || game.phase === 'freeze')) { hud.timer(fmtTime(Math.ceil(tl))); phase = zmStatus(); }
  else if (game.phase === 'live' && game.bomb.s === 'planted') {
    hud.timer(fmtTime(Math.ceil(Math.max(0, game.bomb.tl - (now - game.snapRecv) / 1000))), true);
    phase = 'The bomb has been planted';
  }
  else {
    hud.timer(fmtTime(Math.ceil(tl)));
    if (game.phase === 'freeze') phase = 'Buy time';
    else if (game.mode === 'hostage' && game.phase === 'live') {
      const left = [...hostages.values()].filter(h => h.state < 2).length;
      phase = me.team === 'T' ? `Guard the hostages (${left} left)` : `Rescue the hostages — ${left} left`;
    }
    else if (game.phase === 'end') phase = 'Round over';
  }
  const party = partyLabel();
  hud.set('phase', party ? `${phase}${phase ? ' · ' : ''}🎉 ${party}` : phase);

  const pxPerRad = innerHeight / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  const sniperScoped = me.alive && me.scope > 0 && def.sniper;
  const opening = settings.chDynamic !== false ? Math.max(0, computeSpread(def) - restSpread(def)) * pxPerRad : 0;
  hud.crosshair(settings.chGap + opening, me.alive && !def.sniper && !gadgets.watching());
  hud.scope(sniperScoped);

  let hint = '', gh = null;
  if (me.alive && !me.act) {
    const drop = nearestDrop();
    const sw = nearestSwitch(), car = nearestCar(), door = nearestDoor();
    const hostage = me.team === 'CT' ? nearestHostage() : null;
    if (me.driving != null) hint = '';
    else if (me.mortar?.phase === 'aim') {
      hint = ''; // (the controls are on the mortar panel)
    } else if (me.mortar) hint = '';
    else if (current() === 'mortar') hint = skyOpen(me.p) ? 'Click to set up the mortar' : mortarCanSetUp(me.p) ? 'Click to set up the mortar (the first shell blasts through the roof)' : NO_SKY;
    else if (me.riding) hint = 'Press E to get out of the car';
    else if (me.team === 'CT' && carrying()) hint = 'Press E to put the hostage down — carry it to the CT base'; // carry
    else if (hostage?.tied) hint = `Hold E to cut the hostage's zip ties (${ESCAPE.untie} s)`; // escape
    else if (hostage?.hurt) hint = "Press E to carry the wounded hostage (it can't walk)"; // carry
    else if (hostage) hint = hostage.state === 1 && hostage.leader === me.id ? 'Press E to tell the hostage to wait' : 'Press E to lead the hostage to the CT base';
    else if (canPlantHere()) hint = 'Hold E to plant the bomb';
    else if ((gh = gadgets.hint())) hint = gh;
    else if ((gh = elevator.hint())) hint = gh; // elevator
    else if ((gh = trk.hint())) hint = gh; // phone tracker
    else if (current() === 'jammer') hint = 'Click to put the signal jammer down — no enemy radar, pings or drones within 15 m';
    else if (jammedHere()) hint = JAM_HINT;
    else if (mineToDefuse()) hint = `Hold E to defuse the mine (${me.kit ? MINE.kitDefuse : MINE.defuse} s)`;
    else if (atFuseBox()) hint = game.lights.power === false ? (me.team === 'CT' ? 'Hold E to bring the power back (5 s)' : 'The power is off') : me.team === 'T' ? 'Hold E to cut the power to the house (3 s)' : 'The fuse box — the Terrorists can cut the power here';
    else if (satchelToDefuse()) hint = `Hold E to defuse the satchel charge (${me.kit ? SATCHEL.kitDefuse : SATCHEL.defuse} s)`;
    else if (current() === 'phone') hint = 'Click to set off your satchel charge';
    else if (camoHidden(performance.now())) hint = 'Camouflaged — enemies can barely see you (H to switch off)';
    else if (!canDefuseHere() && door && (!sw || door.dist < Math.hypot(me.p[0] - sw.p[0], me.p[2] - sw.p[2]))) hint = `Press E to ${game.doors[door.i] ? 'close' : 'open'} the ${map.doors[door.i]?.hatch ? (map.doors[door.i].grate ? 'grate' : 'trapdoor') : map.doors[door.i]?.roller ? 'garage door' : 'door'}`;
    else if (!canDefuseHere() && sw) hint = `Press E to switch the lights ${game.lights[sw.group] === false ? 'on' : 'off'}`;
    else if (!canDefuseHere() && car && game.phase !== 'freeze') hint = !car.driver ? 'Press E to drive the car' : car.type === 'pickup' ? 'Press E to man the machine gun' : 'Press E to get in as a passenger';
    else if (ladderAt(map.ladders, me.p, PLAYER.height) && !me.onGround) hint = 'Ladder: look up/down + W to climb, Space to jump off';
    else if (canDefuseHere()) hint = me.kit ? 'Hold E to defuse (kit: 5 s)' : 'Hold E to defuse (10 s, buy a kit to halve it)';
    else if (drop && drop !== 'c4' && !(drop === 'tracker' && me.team !== 'CT')) hint = me.inv[slotKey(drop)] ? `Press E to swap for the ${WEAPONS[drop].name}` : `Press E to pick up the ${WEAPONS[drop].name}`;
    else if (game.phase === 'freeze' && !menu.isOpen && !isHNS()) hint = 'Press B to buy';
    else if (isDM() && !me.inv.primary && !menu.isOpen) hint = 'Press B for a free gun';
  } else if (!me.alive && me.team !== 'SPEC' && game.phase !== 'warmup') {
    hint = isGG() || isDM() ? 'Respawning...' : 'You will respawn next round';
  }
  // The new features' E uses go over the old ones above, in the server's order (onUse): out of a car's trunk (stealth,
  // below: over everything) > a revive (body.js, at hud.hint; walking with E held drags him: wounds) > interrogating a
  // downed enemy (wounds.js, at hud.hint, under body.js's) > a lift target aimed at > the hostage shield > a uniform >
  // the valves > power's aimed uses (breakers, generator, winch) > the fireplace / the chimney's top (stealth) > the old
  // uses (... doors, switches, then a car's trunk (stealth) just before the cars) > an air vent's hint (underground: no
  // E use, only when nothing else is said). On a gadget, in a car, flying the drone or with the mortar, E does that first.
  // (Each line below goes over the ones before it.)
  if (me.alive && !me.act && me.driving == null && !me.riding && !me.drone && !me.mortar && !gadgets.busy()) {
    if ((gh = stealth.hint(hint))) hint = gh; // stealth: the fireplace and the chimney's top (under the valves, as on the server), a trunk (under the doors and switches, over the cars)
    hint = circuits.hint(hint); // power: aimed at a breaker, the generator or the lift's winch (after the valves, before the old uses); a dead switch says why
    if ((gh = flood.hint()) || (gh = gas.hint())) hint = gh; // Floodgate, gas: their valves
    hint = disguise.hint(hint, () => canPlantHere() || canDefuseHere()); // Disguise: crouched over a dead enemy (not where E plants or defuses)
    hint = xp.hint(hint); // explosives: a crouched Terrorist with an HE over a dead mate (over the uniform, under the shield, as on the server)
    hint = shieldHint(hint); // shield: grab / let go / held
    hint = tieHint(hint); // escape: a crouched Terrorist zip-ties (before the shield, as on the server)
    if (!shieldHolding() && elevator.aiming() && (gh = elevator.hint())) hint = gh; // elevator: aimed at the lift, E goes to it first (as on the server; holding a hostage, E lets go)
    hint = safeC.hint(rope.hint(hint)); // safe, rope: their E (before the haunt's and the locks', as on the server)
    hint = locks.hint(hint); // locks: a locked door from outside, L for Terrorists
    hint = haunt.useHint(hint, current()); // haunt: a grenade tied to a door or the lift (before the doors, as on the server)
    hint = cc.hint(hint); // closecombat: an enemy's back within reach (over the lift, as on the server); a door: kick it running, crouch + hold E to hold it shut
  }
  if (!hint && (gh = ug.hint())) hint = gh; // underground: by an air vent (no E use: only when nothing else is said)
  if ((gh = heliC.hint())) hint = gh; // heli: in it (fuel, hull, keys), or by it
  if ((gh = haunt.hint())) hint = gh; // haunt: dead this round, G floats as a ghost
  if ((gh = stealth.inside())) hint = gh; // stealth: in a trunk, E jumps out (before anything else, as on the server)
  hud.hint(hint);
  if (me.act && gadgets.progress(me.act.a)) hud.progress(gadgets.progress(me.act.a), me.act.pr);
  else if (me.act && elevator.progress(me.act.a)) hud.progress(elevator.progress(me.act.a), me.act.pr); // elevator
  else if (me.act && (safeC.progress(me.act.a) || rope.progress(me.act.a))) hud.progress(safeC.progress(me.act.a) || rope.progress(me.act.a), me.act.pr); // safe, rope
  else if (me.act && locks.progress(me.act.a)) hud.progress(locks.progress(me.act.a), me.act.pr); // locks: picking
  else if (me.act && haunt.progress(me.act.a)) hud.progress(haunt.progress(me.act.a), me.act.pr); // haunt: tying a grenade, taking one off
  else if (me.act) hud.progress(me.act.a === 'plant' ? 'Planting the bomb...' : me.act.a === 'mine' ? 'Defusing the mine...' : me.act.a === 'satchel' ? 'Defusing the satchel charge...' : me.act.a === 'fuse' ? (game.lights.power === false ? 'Restoring the power...' : 'Cutting the power...') : 'Defusing the bomb...', me.act.pr);
  else if (me.mortar?.phase === 'setup') hud.progress('Setting up the mortar...', clamp((now - me.mortar.start) / (me.mortar.until - me.mortar.start), 0, 1));
  else hud.progress(null);
  if (me.act?.a === 'disguise') hud.progress(disguise.progressLabel(), me.act.pr); // Disguise
  if (me.act?.a === 'gasValve') hud.progress('Closing the gas valve...', me.act.pr); // gas
  if (me.act?.a === 'tie' || me.act?.a === 'untie') hud.progress(me.act.a === 'tie' ? 'Zip-tying the hostage...' : 'Cutting the zip ties...', me.act.pr); // escape
  if (me.act?.a === 'flood') hud.progress(flood.actLabel(), me.act.pr); // Floodgate
  if (me.act && circuits.progress(me.act.a)) hud.progress(circuits.progress(me.act.a), me.act.pr); // power
  if (me.act && trk.progress(me.act.a)) hud.progress(trk.progress(me.act.a), me.act.pr); // phone tracker: repairing a cell tower
  if (me.act && stealth.progressLabel(me.act.a)) hud.progress(stealth.progressLabel(me.act.a), me.act.pr); // stealth: lighting the fireplace
  if (me.act && cc.progress(me.act.a)) hud.progress(cc.progress(me.act.a), me.act.pr); // closecombat: holding a door shut, pushing it

  let target = null;
  if (me.alive) {
    const o = eyePos(), d = aimDir(me.yaw + me.punchY, me.pitch + me.punchP);
    const wall = coll.raycast(o, d, 120);
    let best = wall ? wall.t : 120;
    for (const r of remotes.values()) {
      if (!r.alive) continue;
      const h = body.lying(r) ? body.ray(r, o, d, best) : rayPlayer(o, d, r.p, r.c, best, bigHeads()); // body: lying on the floor
      if (h) { best = h.t; target = r; }
    }
  }
  hud.targetName(target?.name, target?.team);

  // the radar: 30 times a second (a full canvas redraw, and the dot lists built new each time)
  if (now - radarAt >= 33) {
    radarAt = now;
    const showAll = me.team === 'SPEC';
    radarMates = [...remotes.values()].filter(r => r.alive && (showAll || isMate(r)))
      .map(r => ({ p: r.p, team: r.team, carrier: r.id === game.carrier, radio: r.radioUntil > now }));
    let bomb = null;
    if ((me.team === 'T' || showAll) && game.bomb.p && (game.bomb.s === 'dropped' || game.bomb.s === 'planted')) {
      bomb = { p: game.bomb.p, planted: game.bomb.s === 'planted' };
    }
    const hostageDots = me.team === 'T' ? [] : [...hostages.values()].filter(h => h.state < 2).map(h => ({ p: h.p, follow: h.state === 1 }));
    if (heliC.piloting()) heliC.radar(radarMates, radarEnemies(performance.now()), hostageDots); // heli: the same dots on the cockpit's display
    hud.radar(me.alive ? { p: me.p, yaw: heliC.piloting() ? heliC.yaw() : me.yaw } : null, radarMates, bomb, hostageDots, [...mortarRadarMarks(performance.now()), ...trk.radarMarks(performance.now())], radarEnemies(performance.now()), jammedHere() || ug.noSignal()); // underground: (|| ug.noSignal())
  }
  drawMortarMap(performance.now(), radarMates);
  safeC.frame(1 / 60); rope.frame(); heliC.frame(performance.now()); // (heli: its model, rotor, sound) // safe: its door and dial; rope: the ropes
  haunt.frame(performance.now()); // haunt: a ghost's flicker, the rigged grenades
  trk.frame(performance.now()); // phone tracker: the holder's screen, the direction finder's beep
  storm.frame(performance.now()); // storm: rain, the flash, the thunder
  if (menu.isOpen && Math.floor(now / 250) !== Math.floor((now - 16) / 250)) menu.render();
}

let lastSend = 0;
// Your position goes to the server every frame, up to ~60 times a second, so each of its 32 snapshots a second has a
// fresh one. (At "every 33 ms", a 60 FPS game sent every 2nd or 3rd frame — frames are 16.7 ms, a hair either side —
// and everyone else saw you move in small jerks.)
function sendState(now) {
  if (!me.alive || now - lastSend < 15) return;
  lastSend = now;
  const r3 = v => Math.round(v * 1000) / 1000;
  const yaw = me.car ? me.car.yaw + me.camYaw : me.yaw;
  if (me.riding) me.crouch = !me.riding.gunner;
  if (me.drone) me.crouch = true;
  net.send({ t: 'state', sq: me.spawnSeq, p: me.p.map(r3), yaw: r3(yaw), pitch: r3(me.car ? 0 : me.pitch), c: me.crouch ? 1 : 0, w: current(), fl: (me.flashlight ? 1 : 0) | (me.scope && WEAPONS[current()].sniper ? 2 : 0), mo: me.mortar ? Math.round(me.mortar.elev) : 0 });
}

function saveScreenshot() {
  shotRequested = false;
  const a = document.createElement('a');
  a.href = renderer.domElement.toDataURL('image/png');
  a.download = `counter-office-${new Date().toISOString().replace(/[:.]/g, '-')}.png`;
  a.click();
  hud.small('Screenshot saved');
}

let last = performance.now();
// Molotov fires: crackling, the burning screen when you stand in one, flames on anyone caught in it.
let burnUntil = 0, nextCrackle = 0;
function updateFires(dt, now) {
  if (!fx.fires.length && now > burnUntil) { $('burn').style.opacity = 0; return; }
  if (now > nextCrackle) {
    nextCrackle = now + 280;
    for (const f of fx.fires) audio.play('fire', [f.p[0], f.p[1] + 0.5, f.p[2]]);
  }
  if (me.alive && fx.fireAt(me.p)) burnUntil = now + FIRE.afterburn * 1000;
  const burning = me.alive && now < burnUntil;
  $('burn').style.opacity = burning ? (0.55 + 0.2 * Math.sin(now / 70)).toFixed(2) : 0;
  if (burning && Math.random() < dt * 30) fx.burn(me.p);
  for (const r of remotes.values()) {
    if (!r.alive || !r.p) continue;
    if (fx.fireAt(r.p)) r.burnUntil = now + FIRE.afterburn * 1000;
    if (now < (r.burnUntil || 0)) for (let i = 0; i < 2; i++) fx.burn(r.p);
  }
}

// ---- Gun Game
const isGG = () => game.cfg.gameMode === 'gungame';
const isZM = () => game.cfg.gameMode === 'zombie';
const isDM = () => game.cfg.gameMode === 'deathmatch';
const isHNS = () => game.cfg.gameMode === 'hns';
const inTeamName = t => t === 'T' || t === 'CT';
// Teammates: same side (in Deathmatch nobody is).
const isMate = r => r.team === me.team && !isDM();
// Hide and Seek: seekers can't move or see until the hiders have had their time.
const seekerWaiting = () => isHNS() && me.alive && me.team === 'CT' && game.phase === 'live' && serverNow() < (game.hideUntil || 0);

function dmStatus() {
  const list = game.roster.filter(p => inTeamName(p.team)).sort((a, b) => b.k - a.k);
  const lead = list[0], mine = game.roster.find(p => p.id === me.id);
  const goal = game.cfg.dmFrags || 30;
  if (!lead) return `Deathmatch — first to ${goal} kills`;
  return `Deathmatch — first to ${goal} · leader ${lead.name} (${lead.k})${mine && inTeamName(mine.team) ? ` · you ${mine.k}` : ''}`;
}

function hnsStatus() {
  const left = Math.ceil(((game.hideUntil || 0) - serverNow()) / 1000);
  const hiders = game.roster.filter(p => p.team === 'T' && p.alive).length;
  if (game.phase === 'freeze' || left > 0) return me.team === 'T' ? `Hide! The seekers come out in ${Math.max(0, left)} s` : `Hiders are hiding — you're out in ${Math.max(0, left)} s`;
  return me.team === 'T' ? `Stay hidden! ${hiders} hider${hiders === 1 ? '' : 's'} left` : `Find them! ${hiders} hider${hiders === 1 ? '' : 's'} left`;
}
const bigHeads = () => (game.cfg.party?.bigHeads ? 2 : 1);

// Zombie mode calls the teams Zombies and Humans.
function applyModeNames() {
  Object.assign(TEAM_NAME, isZM() ? { T: 'Zombies', CT: 'Humans' } : isHNS() ? { T: 'Hiders', CT: 'Seekers' } : { T: 'Terrorists', CT: 'Counter-Terrorists' });
}

function zmStatus() {
  const el = game.el + (performance.now() - game.snapRecv) / 1000;
  const left = Math.ceil(game.cfg.freezeTime + (game.cfg.zombieCountdown || 12) - el);
  const humans = game.roster.filter(p => p.team === 'CT' && p.alive).length;
  if (left > 0 && !game.roster.some(p => p.z)) return `Infection in ${left} s — buy guns (anywhere) and find a spot to hold`;
  return me.zombie ? `Infect the humans! ${humans} left` : me.team === 'CT' ? `Survive! ${humans} human${humans === 1 ? '' : 's'} left` : '';
}

const PARTY_NAMES = { lowGravity: 'Low gravity', headshotsOnly: 'Headshots only', bigHeads: 'Big heads' };
function partyLabel() {
  const p = game.cfg.party;
  if (!p) return '';
  const on = Object.keys(PARTY_NAMES).filter(k => p[k]).map(k => PARTY_NAMES[k]);
  if (p.weapon && game.cfg.gameMode === 'classic') on.push(`${WEAPONS[p.weapon].name} only`);
  return on.join(' · ');
}

// Zombies nearby growl now and then, so you hear them coming.
let nextGrowl = 0;
function updateZombieGrowls(now) {
  if (!isZM() || now < nextGrowl) return;
  nextGrowl = now + 1500 + Math.random() * 2500;
  const near = [...remotes.values()].filter(r => r.alive && r.look === 'Z' && Math.hypot(r.p[0] - me.p[0], r.p[2] - me.p[2]) < 28);
  if (near.length) audio.play('zgrowl', near[Math.floor(Math.random() * near.length)].p);
}

// ---- emotes (J): you see yourself from the front while the emote plays
const emoteMenu = {
  id: 'emote',
  title: 'Emotes',
  build: () => ({ items: EMOTES.map(e => ({ label: e.label, select: () => startEmote(e.id) })) }),
};
let selfModel = null, selfLook = null;
function startEmote(id) {
  if (!me.alive || me.driving != null || me.riding) return;
  const e = EMOTE[id];
  me.emote = { id, start: performance.now(), yaw: me.yaw };
  net.send({ t: 'emote', e: id });
  if (e.say && settings.radioVoice) audio.speak(e.say);
}
function stopEmote() {
  if (!me.emote) return;
  me.emote = null;
  net.send({ t: 'emote', e: 'stop' });
  if (selfModel) selfModel.visible = false;
}
function emoteCamera(now) {
  const e = me.emote, def = EMOTE[e.id];
  const t = (now - e.start) / 1000;
  if (t > def.secs) { me.emote = null; if (selfModel) selfModel.visible = false; return; }
  const look = me.zombie ? 'Z' : me.team;
  if (!selfModel || selfLook !== look) {
    if (selfModel) scene.remove(selfModel);
    selfModel = createPlayerModel(look);
    selfLook = look;
    scene.add(selfModel);
  }
  selfModel.visible = true;
  selfModel.position.set(me.p[0], me.p[1], me.p[2]);
  selfModel.rotation.set(0, e.yaw, 0);
  setPlayerWeapon(selfModel, current());
  posePlayer(selfModel, me.crouch, 0, 0, 0);
  poseEmote(selfModel, e.id, t);
  selfModel.userData.headG.scale.setScalar(bigHeads());
  // Orbit with the mouse; it starts in front of you.
  const fx = -Math.sin(me.yaw), fz = -Math.cos(me.yaw);
  camera.position.set(me.p[0] + fx * 3, me.p[1] + 1.7, me.p[2] + fz * 3);
  camera.lookAt(me.p[0], me.p[1] + 1.1, me.p[2]);
}
function showEmoteLabel(r, text) {
  if (r.emoteTag) { r.model.remove(r.emoteTag); r.emoteTag.material.map.dispose(); r.emoteTag.material.dispose(); r.emoteTag = null; }
  if (!text) return;
  r.emoteTag = createNameTag(`*${text.toLowerCase()}*`, '#ffe08a');
  r.emoteTag.position.y = 2.45;
  r.model.add(r.emoteTag);
}

// ---- achievements in the Esc menu
async function refreshAchievements() {
  try {
    const r = await fetch(`/api/achievements?name=${encodeURIComponent(settings.name || '')}`, { cache: 'no-store' });
    hud.achievements($('achievements'), await r.json());
  } catch { /* server unreachable */ }
}
function ggStatus() {
  const lv = me.ggLevel || 0, w = GUNGAME[lv], next = GUNGAME[lv + 1];
  const others = game.roster.filter(p => p.id !== me.id && p.lv);
  const best = others.sort((a, b) => b.lv - a.lv)[0];
  const lead = best ? (best.lv > lv + 1 ? ` · leader: ${best.name} (level ${best.lv})` : best.lv === lv + 1 ? ' · tied for the lead' : ' · you lead') : '';
  return `Level ${lv + 1}/${GUNGAME.length}: ${WEAPONS[w]?.name || w}${next ? ` → next: ${WEAPONS[next]?.name || next}` : ' — knife kill wins!'}${lead}`;
}

// ---- footsteps: the floor under someone decides the sound (sand, grass, wood, metal, tile, carpet, concrete)
let surfaces = null;
// Where a shell or a rocket went off on the ground: a crater in soft ground, a scorch mark on anything else.
// ---- realism (map.realism: cs_mansion)
const indoors = p => !!map.realism && !skyOf(map, coll).open(p);

// Close to a blast: ringing ears and, with realism, a few dazed seconds (hazy, swaying, slower).
function shellShock(s) {
  audio.play('shellshock', null, s);
  if (map.realism) me.daze = { at: performance.now(), until: performance.now() + 4500 * s, s };
}
const dazed = now => (me.daze && now < me.daze.until ? me.daze.s * (me.daze.until - now) / (me.daze.until - me.daze.at) : 0);
let dazeShown = 0;
function updateDaze(now) {
  const k = me.alive ? dazed(now) : 0;
  if (k > 0) {
    const t = now / 1000;
    camera.rotation.z += Math.sin(t * 2.1) * 0.07 * k;
    camera.rotation.x += Math.sin(t * 1.3) * 0.03 * k;
  }
  // the edges of the view go dark and hazy (an overlay: a CSS blur on the canvas cost a whole extra pass over the
  // screen every frame, right when an explosion was already the heaviest thing to draw)
  const o = Math.round(Math.min(1, k) * 20) / 20;
  if (o !== dazeShown) { dazeShown = o; $('daze').style.opacity = o; }
}

// Soot sprayed over everything around a blast, a hanging cloud of dust, and inside, the room shakes and dust
// comes down from the ceiling.
const SOOT = { c4: 5, mortar: 3.5, rpg: 2.5, rpg26: 2, satchel: 2.2, car: 3, he: 2, pmn: 1.4, mon50: 1.8 };
function realBlast(m) {
  const R = SOOT[m.k];
  if (!map.realism || !R) return;
  const N = 48;
  for (let i = 0; i < N; i++) {
    const y = 1 - (2 * (i + 0.5)) / N, rr = Math.sqrt(1 - y * y), a = i * 2.39996;
    const h = coll.raycast(m.p, [Math.cos(a) * rr, y, Math.sin(a) * rr], R, 'solid');
    if (!h) continue;
    const at = [m.p[0] + Math.cos(a) * rr * h.t, m.p[1] + y * h.t, m.p[2] + Math.sin(a) * rr * h.t];
    fx.soot(at, h.n, (1 - h.t / R) * R * 0.6 + 0.4, h.box.brk ?? null);
  }
  fx.dust(m.p, R);
  const d = Math.hypot(me.p[0] - m.p[0], me.p[1] - m.p[1], me.p[2] - m.p[2]);
  if (me.alive && d < 35 && indoors(me.p)) {
    me.shake = Math.max(me.shake, (1 - d / 35) * 0.9);
    const up = coll.raycast([me.p[0], me.p[1] + 1.5, me.p[2]], [0, 1, 0], 4, 'solid');
    if (up) fx.ceilingDust(me.p, me.p[1] + 1.5 + up.t);
  }
}

function blastMark(p, r) {
  const h = coll.raycast([p[0], p[1] + 0.2, p[2]], [0, -1, 0], 1.4, 'solid');
  if (!h || h.n[1] < 0.5) return;
  const at = [p[0], p[1] + 0.2 - h.t, p[2]];
  fx.crater(at, r, ['grass', 'sand'].includes(surfaceAt(at)));
}

function surfaceAt(p) {
  // Standing on a car roof or bonnet: metal.
  for (const c of cars.values()) {
    if (Math.hypot(p[0] - c.p[0], p[2] - c.p[2]) < 2.2 && p[1] > c.p[1] + 0.6 && p[1] < c.p[1] + 2) return 'metal';
  }
  return surfaces ? surfaces.at(p[0], p[1], p[2]) : 'concrete';
}

// ---- automatic quality and the FPS / ping readout (see autoquality.js)
let qlevel = { scale: 1, shadowEvery: 1, shadowSize: 1, detail: 1 }, frameNo = 0;
function applyQuality(lv) {
  qlevel = lv;
  // at the bottom of auto quality and still on Medium/High: only Low (no shadows, fewer lamps) helps more, and that
  // needs a reload (every shader again), so we say so once instead of switching by ourselves
  if (lv === LEVELS[LEVELS.length - 1] && settings.quality !== 'low' && !applyQuality.told) { applyQuality.told = true; hud.small('This computer is struggling: set Graphics to Low in the settings', 8); }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, Q.pixelRatio) * lv.scale);
  world?.setShadowSize(lv.shadowSize);
  fx.detail = lv.detail;
}
const autoQ = new AutoQuality(applyQuality, () => !me.alive || game.phase !== 'live'); // (steps up never mid-fight)
autoQ.setEnabled(settings.autoQuality);
let perfAt = 0, perfFrames = 0;
// The team bar (classic matches; see teambar.js) in place of the plain score and timer.
const teamBar = new TeamBar($('teambar'));
hud.onTimer = (text, bomb) => teamBar.timer(text, bomb);
function updateTeamBar() {
  const on = settings.teamBar && me.joined && !isDM() && !isGG() && !isZM() && !isHNS() && !!game.bar?.length;
  if (on !== updateTeamBar.on) {
    updateTeamBar.on = on;
    $('teambar').classList.toggle('hidden', !on);
    $('top').classList.toggle('hidden', on);
    document.body.classList.toggle('teambar', on);
  }
  // (10 times a second: its rows only change 4 times a second, and every update builds a map, sorts and compares keys)
  const now = performance.now();
  if (!on || now - (updateTeamBar.at || 0) < 100) return;
  updateTeamBar.at = now;
  teamBar.update(game.roster || [], game.bar, game.avatars || {}, game.score || { T: 0, CT: 0 }, me.id, me.team);
}

function updatePerf(now) {
  perfFrames++;
  if (!settings.showPerf || now - perfAt < 500) return;
  const fps = Math.round((perfFrames * 1000) / (now - perfAt || 1));
  perfAt = now;
  perfFrames = 0;
  const ping = game.roster?.find(p => p.id === me.id)?.ping;
  $('perf').textContent = `${fps} FPS · ${ping != null ? ping + ' ms' : '— ms'} · buffer ${Math.round(interpMs)} ms${qlevel.scale < 1 ? ' · ' + Math.round(qlevel.scale * 100) + '% res' : ''}`;
}

// A warning when your connection is the problem: no updates from the server for a moment, a high ping, or Wi-Fi so
// unsteady that other players have to be drawn far in the past. It shows after a couple of seconds of it and goes
// a few seconds after it's fine again. (The scoreboard marks everyone's weak connection the same way.)
const WEAK = { ping: 150, buf: 150 };
const netWarn = { bad: 0, good: 0, shown: false, at: 0 };
function updateNetWarn(now) {
  if (now - netWarn.at < 250) return;
  netWarn.at = now;
  let why = '';
  if (me.joined && net.ws.readyState === 1) {
    const ping = game.roster?.find(p => p.id === me.id)?.ping;
    if (game.snapRecv && now - game.snapRecv > 700) why = 'No updates from the server';
    else if (ping >= WEAK.ping) why = `High ping: ${ping} ms`;
    else if (interpMs >= WEAK.buf) why = `Unsteady Wi-Fi: players drawn ${Math.round(interpMs)} ms late`;
  }
  if (why) { netWarn.good = 0; netWarn.bad ||= now; } else { netWarn.bad = 0; netWarn.good ||= now; }
  const show = why ? (netWarn.shown || now - netWarn.bad > 2000 || why.startsWith('No')) : netWarn.shown && now - netWarn.good < 4000;
  if (show && why) $('netwarn').textContent = '⚠ ' + why;
  if (show !== netWarn.shown) { netWarn.shown = show; $('netwarn').classList.toggle('hidden', !show); }
}

let pendingSnap = null;
function applySnap() {
  const m = pendingSnap;
  if (!m) return;
  pendingSnap = null;
  disguise.onSnapshot(m.dg); // Disguise: our team's disguised players (markers, badge), used uniforms, stripped bodies
  onSpotted(m.sp);
  syncDrops(m.dr);
  syncBomb(m.b);
  onCarSnapshot(m.cars, m.time);
  onDroneSnapshot(m.dn, m.time);
  bleed.onSnapshot(m.bl); // blood trails
  syncHostages(m.hs, m.time);
  catSync(m.cat, m.time); // the mansion's cat
  shieldSnap(m.sh); // shield: who holds which hostage
  gas.snapshot(m.gs); // gas: the pipes and the gas in each room (none: clean air)
  flood.onSnapshot(m.fl); // Floodgate: the water level and the valve
  stealth.onSnapshot(m.st); // stealth: the fireplace's fire, who is sooty, who hides in a trunk
  trk.snapshot(m.tw); // phone tracker: which cell towers are down
  heliC.snapshot(m.hl); // heli: where it is
  walls.onSnapshot(m.wa); // walls: wet patches, burst pipes' sprays, cut cables
}

function frame() {
  requestAnimationFrame(frame);
  const now = performance.now();
  autoQ.frame((now - last) / 1000, now);
  updatePerf(now);
  updateNetWarn(now);
  updateTeamBar();
  if (buyUI.isOpen && now - (buyUI.drawnAt || 0) > 150) { buyUI.drawnAt = now; buyUI.render(); }
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;

  applySnap();
  updateLocal(dt, now);
  updateMortar(now);
  updateKillcam(dt);
  recordSelf();
  updateRemotes(dt);
  gadgets.update(dt, now);
  elevator.update(dt, now); // elevator
  circuits.update(dt, now); // power: the generator running, what E is aimed at
  body.frame(dt, now); // body: bodies on the floor, overlays
  updateCars(dt);
  updateHostageModels(dt);
  updateBomb(now);
  updateCamera(dt, now);
  body.camera(camera); // body: the view from the floor
  wounds.frame(dt, now, camera); // wounds: drag/suicide input, being dragged, the limp, sway and blur, remote poses, badges
  flood.update(dt, now, camera); // Floodgate
  stealth.frame(dt, now, camera); // stealth: the fire, the sooty footprints, creaks, the trunk's view
  ug.update(dt, now, camera); // underground
  walls.update(dt, now, camera); // walls:
  xp.frame(); // explosives: booby traps' pins up close, dead man's switch lights and warnings
  cc.frame(vm, current()); // closecombat: the suppressor on the gun in our hands
  updateDaze(now);
  updateMortarHud();
  updateOwnMortarModel();
  updateMineModels();
  updateJammers(now);
  updateSatchelModels(now);
  updateSatchelFlights(now);
  updateDroneModels(dt, now);
  catUpdate(dt, now, renderTime(), camera.position); // the mansion's cat
  updateDroneHud(now);
  updateFires(dt, now);
  updateZombieGrowls(now);
  bleed.update(dt, now, !!killcam); // blood trails
  gore.frame(now, !!killcam); // gore: the pools under the dead, the moans, the heartbeat
  fx.update(dt, camera);
  gas.update(dt, now); // gas: the shimmer, the hiss, "You smell gas"
  world?.update(dt, camera.position);
  updateViewModel(dt, now);
  updateEyes(dt);
  if (vm && body.frozen()) vm.visible = false; // body: nothing in your hands while playing dead
  if (vm && stealth.inTrunk()) vm.visible = false; // stealth: nothing in your hands in a trunk
  updateHud(now);
  sendState(now);

  renderer.clear();
  renderer.shadowMap.needsUpdate = ++frameNo % qlevel.shadowEvery === 0;
  if (!gadgets.skipRender()) renderer.render(scene, camera); // (a dead CCTV feed: nothing to draw)
  if (vm && vm.visible && !me.emote && me.mortar?.phase !== 'aim') {
    renderer.clearDepth();
    renderer.render(vmScene, vmCamera);
  }
  if (shotRequested) saveScreenshot();
}
flood.init({ scene, net, fx, me, game, applyLights: l => applyLights(l) }); // Floodgate
initBreath({ fx, map: () => map, level: flood.level, camera }); // breath
stealth.init({ scene, me, net, hud, fx, game, remotes, cars, coll: () => coll, map: () => map, replay: () => !!killcam }); // stealth: its browser side (public/js/stealth.js)
ug.init({ scene, net, me, hud, fx, coll: () => coll, indoors: p => indoors(p) }); // underground
walls.init({ scene, net, fx, me, game, coll: () => coll, remotes, hud, map: () => map }); // walls:
loadMap(DEFAULT_MAP);
refreshViewModel();
frame();
