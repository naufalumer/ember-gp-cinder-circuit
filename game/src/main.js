// Ember GP main loop: race state machine, rival AI, item rules, chase
// camera with FOV kick and trauma shake, dynamic resolution, and the
// deterministic staged scenes used for screenshots.
import * as THREE from '../vendor/three.module.min.js';
import {
  TRACKS, RACERS, RACE_LAPS, ROAD_HALF_WIDTH, SAMPLE_COUNT, TUNING,
  rollItem, seededRandom, ordinal,
} from './config.js';
import { buildTrack, trackQuery, distanceToCut } from './track.js';
import { createKartState, stepKart, syncKartMesh } from './kart.js';
import { makeItemBox, animateItemBox, makeSeeker, makePeel, ParticlePool } from './items.js';
import { KartAudio } from './audio.js';
import { Hud, resultsRows } from './hud.js';

const params = new URLSearchParams(location.search);
const shotMode = params.get('shot');
const rand = seededRandom(Number(params.get('seed') || 1) * 7919 + 13);

const canvas = document.getElementById('game-canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
let pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
function applySize() {
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
}
applySize();
window.addEventListener('resize', applySize);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.1, 900);
const hemi = new THREE.HemisphereLight(0xfff2e0, 0x44543c, 1.25);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffd9a0, 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.camera.left = -55; sun.shadow.camera.right = 55;
sun.shadow.camera.top = 55; sun.shadow.camera.bottom = -55;
sun.shadow.camera.far = 260;
sun.shadow.bias = -0.0006;
scene.add(sun, sun.target);

const audio = new KartAudio();
const hud = new Hud();
const particles = new ParticlePool(scene);

const game = {
  phase: 'title', // title | countdown | race | finished
  paused: false,
  trackIndex: 0,
  track: null,
  karts: [],
  player: null,
  itemBoxes: [],
  seekers: [],
  peels: [],
  raceTime: 0,
  countdown: 0,
  lastCount: 4,
  laps: RACE_LAPS,
  wrongWay: false,
  trauma: 0,
  fovKick: 0,
  mapData: null,
  finishShownAt: 0,
};

const keys = {};
window.addEventListener('keydown', e => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  keys[e.code] = true;
  audio.unlock();
  if (e.code === 'KeyM') audio.muted = !audio.muted;
  if (e.code === 'KeyP' || e.code === 'Escape') togglePause();
  if (e.code === 'KeyR' && game.phase === 'race') resetKartToTrack(game.player);
  if ((e.code === 'Space' || e.code === 'KeyE') && game.phase === 'race' && !game.paused) {
    useItem(game.player);
  }
  if (e.code === 'Enter' && game.phase === 'title') startRace();
  if (e.code === 'F3') {
    e.preventDefault();
    document.getElementById('hud-perf').classList.toggle('hidden');
  }
});
window.addEventListener('keyup', e => { keys[e.code] = false; });

function playerInput() {
  const steer = (keys.KeyA || keys.ArrowLeft ? 1 : 0) - (keys.KeyD || keys.ArrowRight ? 1 : 0);
  const throttle = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0);
  return {
    steer,
    throttle,
    drift: !!(keys.ShiftLeft || keys.ShiftRight || keys.KeyK),
  };
}

// ------------------------------------------------------------------ setup
function loadTrack(index) {
  if (game.track) {
    scene.remove(game.track.group);
    for (const k of game.karts) scene.remove(k.mesh);
    for (const b of game.itemBoxes) scene.remove(b.mesh);
    for (const s of game.seekers) scene.remove(s.mesh);
    for (const p of game.peels) scene.remove(p.mesh);
  }
  game.trackIndex = index;
  const def = TRACKS[index];
  game.track = buildTrack(def);
  scene.add(game.track.group);
  scene.fog = new THREE.Fog(def.fog, 130, 420);
  scene.background = makeSkyTexture(def);
  sun.color.setHex(def.sun);
  sun.position.set(...def.sunPos);
  const samples = game.track.samples;
  let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
  for (const s of samples) {
    minX = Math.min(minX, s.x); maxX = Math.max(maxX, s.x);
    minZ = Math.min(minZ, s.z); maxZ = Math.max(maxZ, s.z);
  }
  game.mapData = {
    samples: samples.filter((_, i) => i % 4 === 0),
    bounds: { minX, minZ, w: maxX - minX, h: maxZ - minZ },
  };
  game.karts = RACERS.map((racer, i) => {
    const kart = createKartState(racer, i === 0);
    scene.add(kart.mesh);
    return kart;
  });
  game.player = game.karts[0];
  game.itemBoxes = game.track.itemSpots.map(spot => {
    const mesh = makeItemBox();
    mesh.position.set(spot.x, 1.25, spot.z);
    scene.add(mesh);
    return { mesh, x: spot.x, z: spot.z, active: true, respawn: 0, phase: rand() * 6 };
  });
  game.seekers = [];
  game.peels = [];
  placeGrid();
}

function makeSkyTexture(def) {
  const c = document.createElement('canvas');
  c.width = 4; c.height = 256;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 256);
  const top = '#' + def.sky[0].toString(16).padStart(6, '0');
  const horizon = '#' + def.sky[1].toString(16).padStart(6, '0');
  grad.addColorStop(0, top);
  grad.addColorStop(0.62, horizon);
  grad.addColorStop(1, horizon);
  g.fillStyle = grad;
  g.fillRect(0, 0, 4, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Two-by-two staggered grid behind the start line; player starts 5th so
// the first lap is a fight through the pack, not a parade.
function placeGrid() {
  const order = [1, 2, 3, 4, 0, 5, 6, 7];
  const samples = game.track.samples;
  order.forEach((kartIndex, slot) => {
    const k = game.karts[kartIndex];
    const row = Math.floor(slot / 2);
    const back = 14 + row * 9;
    const idx = ((SAMPLE_COUNT - Math.round(back / game.track.length * SAMPLE_COUNT)) % SAMPLE_COUNT + SAMPLE_COUNT) % SAMPLE_COUNT;
    const s = samples[idx];
    const lane = slot % 2 === 0 ? -3.4 : 3.4;
    k.x = s.x + s.nx * lane;
    k.z = s.z + s.nz * lane;
    k.heading = Math.atan2(s.tx, s.tz);
    k.vx = k.vz = k.speed = 0;
    k.sampleIndex = idx;
    k.progress = -back;
    k.lap = 1;
    k.bestLap = Infinity;
    k.lapStart = 0;
    k.finished = false;
    k.item = null;
    k.rouletteTime = 0;
    k.boostTime = k.spinTime = k.shieldTime = k.cometTime = 0;
    k.drifting = false;
    k.driftCharge = 0;
    k.aiLane = lane * 0.7;
    syncKartMesh(k, 0, 0);
  });
  updatePositions();
}

function startRace() {
  audio.unlock();
  placeGrid();
  for (const b of game.itemBoxes) { b.active = true; b.mesh.visible = true; }
  for (const s of game.seekers) scene.remove(s.mesh);
  for (const p of game.peels) scene.remove(p.mesh);
  game.seekers = [];
  game.peels = [];
  game.raceTime = 0;
  game.countdown = 3.6;
  game.lastCount = 4;
  game.phase = 'countdown';
  game.paused = false;
  document.getElementById('title-screen').classList.add('hidden');
  document.getElementById('finish-screen').classList.add('hidden');
  document.getElementById('pause-screen').classList.add('hidden');
  document.getElementById('hud').classList.remove('hidden');
  setGantryLamps(0);
}

function setGantryLamps(lit) {
  const lamps = game.track.group.userData.gantry.userData.lamps;
  lamps.forEach((lamp, i) => {
    const on = i < lit;
    lamp.material.color.setHex(on ? (lit === 3 ? 0x2eff6a : 0xff3b30) : 0x331111);
    lamp.material.emissive.setHex(on ? (lit === 3 ? 0x18c84a : 0xc81e14) : 0x000000);
    lamp.material.emissiveIntensity = on ? 1.6 : 0;
  });
}

function togglePause() {
  if (game.phase !== 'race' && game.phase !== 'countdown') return;
  game.paused = !game.paused;
  document.getElementById('pause-screen').classList.toggle('hidden', !game.paused);
}

function quitToTitle() {
  game.phase = 'title';
  game.paused = false;
  placeGrid();
  document.getElementById('pause-screen').classList.add('hidden');
  document.getElementById('finish-screen').classList.add('hidden');
  document.getElementById('hud').classList.add('hidden');
  document.getElementById('title-screen').classList.remove('hidden');
}

function resetKartToTrack(k) {
  const s = game.track.samples[k.sampleIndex];
  k.x = s.x; k.z = s.z;
  k.heading = Math.atan2(s.tx, s.tz);
  k.vx = k.vz = k.speed = 0;
  k.spinTime = 0;
  k.squash = 1;
  if (k.isPlayer) hud.announce('RESET!', 0.7);
}

// ------------------------------------------------------------------ items
function useItem(k) {
  if (!k.item || k.rouletteTime > 0 || k.spinTime > 0 || k.finished) return;
  const item = k.item;
  k.item = null;
  if (item === 'turbo') {
    k.boostTime = Math.max(k.boostTime, 2.3);
    if (k.isPlayer) { audio.boost(); game.fovKick = 1; }
  } else if (item === 'shield') {
    k.shieldTime = 9;
    if (k.isPlayer) audio.shieldPop();
  } else if (item === 'comet') {
    k.cometTime = 6;
    k.boostTime = Math.max(k.boostTime, 6);
    if (k.isPlayer) { audio.boost(); game.fovKick = 1; hud.announce('COMET!', 1); }
  } else if (item === 'peel') {
    const mesh = makePeel();
    const bx = k.x - Math.sin(k.heading) * 2.6;
    const bz = k.z - Math.cos(k.heading) * 2.6;
    mesh.position.set(bx, 0, bz);
    scene.add(mesh);
    game.peels.push({ mesh, x: bx, z: bz, owner: k, age: 0 });
  } else if (item === 'seeker') {
    const mesh = makeSeeker();
    mesh.position.set(k.x, 1, k.z);
    scene.add(mesh);
    game.seekers.push({
      mesh, x: k.x, z: k.z, owner: k, age: 0,
      heading: k.heading, speed: 26,
    });
    if (k.isPlayer) audio.tone(990, 0.3, 'sawtooth', 0.05, 1560);
  }
}

function hitKart(k, source) {
  if (k.finished || k.spinTime > 0) return;
  if (k.cometTime > 0) return;
  if (k.shieldTime > 0) {
    k.shieldTime = 0;
    particles.burst(k.x, 1, k.z, 22, 0x6fe3ff, 7, 0.6);
    if (k.isPlayer) { audio.shieldPop(); hud.announce('SHIELD SAVED YOU!', 1.1); }
    return;
  }
  k.spinTime = TUNING.spinTime;
  k.drifting = false;
  k.driftCharge = 0;
  k.item = null;
  k.squash = 1;
  particles.burst(k.x, 1.1, k.z, 30, 0xffd23c, 8, 0.8);
  if (k.isPlayer) {
    audio.hit();
    game.trauma = Math.min(1, game.trauma + 0.65);
    hud.announce(source === 'peel' ? 'CINDER PEEL!' : 'SPUN OUT!', 1.2);
  }
}

function updateItems(dt, time) {
  for (const box of game.itemBoxes) {
    if (!box.active) {
      box.respawn -= dt;
      if (box.respawn <= 0) { box.active = true; box.mesh.visible = true; }
      continue;
    }
    animateItemBox(box.mesh, time, box.phase);
    for (const k of game.karts) {
      if (k.item || k.rouletteTime > 0 || k.finished) continue;
      const dx = k.x - box.x, dz = k.z - box.z;
      if (dx * dx + dz * dz < 5.3) {
        box.active = false;
        box.respawn = 6;
        box.mesh.visible = false;
        k.rouletteTime = k.isPlayer ? 0.85 : 0.4;
        k.pendingItem = rollItem(k.position, rand);
        particles.burst(box.x, 1.3, box.z, 16, 0xffb03a, 5, 0.55);
        if (k.isPlayer) audio.pickup();
        break;
      }
    }
  }
  for (const k of game.karts) {
    if (k.rouletteTime > 0) {
      k.rouletteTime -= dt;
      if (k.isPlayer && Math.random() < 0.5) audio.rouletteTick();
      if (k.rouletteTime <= 0) {
        k.item = k.pendingItem;
        k.aiItemDelay = 0.8 + rand() * 2.4;
      }
    }
  }
  // Seeker sparks chase the kart directly ahead of their owner.
  for (let i = game.seekers.length - 1; i >= 0; i--) {
    const s = game.seekers[i];
    s.age += dt;
    let target = null, bestGap = Infinity;
    for (const k of game.karts) {
      if (k === s.owner || k.finished) continue;
      const gap = k.progress - s.owner.progress;
      if (gap > -6 && gap < bestGap) { bestGap = gap; target = k; }
    }
    if (target) {
      const want = Math.atan2(target.x - s.x, target.z - s.z);
      let turn = want - s.heading;
      while (turn > Math.PI) turn -= Math.PI * 2;
      while (turn < -Math.PI) turn += Math.PI * 2;
      s.heading += THREE.MathUtils.clamp(turn, -3.4 * dt, 3.4 * dt);
    }
    s.speed = Math.min(52, s.speed + 34 * dt);
    s.x += Math.sin(s.heading) * s.speed * dt;
    s.z += Math.cos(s.heading) * s.speed * dt;
    s.mesh.position.set(s.x, 1 + Math.sin(time * 9 + i) * 0.14, s.z);
    s.mesh.userData.ring.rotation.x = time * 7;
    s.mesh.userData.ring.rotation.y = time * 5;
    particles.spawn(s.x, 1, s.z, 0, 0.6, 0, 0.4, 0xffb03a, 0);
    let dead = s.age > 9;
    for (const k of game.karts) {
      if (k === s.owner && s.age < 0.6) continue;
      const dx = k.x - s.x, dz = k.z - s.z;
      if (dx * dx + dz * dz < 3.4) {
        hitKart(k, 'seeker');
        dead = true;
        break;
      }
    }
    if (dead) {
      particles.burst(s.x, 1, s.z, 18, 0xffd23c, 6, 0.5);
      scene.remove(s.mesh);
      game.seekers.splice(i, 1);
    }
  }
  for (let i = game.peels.length - 1; i >= 0; i--) {
    const p = game.peels[i];
    p.age += dt;
    p.mesh.rotation.y += dt * 0.7;
    let dead = p.age > 45;
    for (const k of game.karts) {
      if (k === p.owner && p.age < 1.2) continue;
      const dx = k.x - p.x, dz = k.z - p.z;
      if (dx * dx + dz * dz < 2.6) {
        hitKart(k, 'peel');
        dead = true;
        break;
      }
    }
    if (dead) {
      scene.remove(p.mesh);
      game.peels.splice(i, 1);
    }
  }
}

// ------------------------------------------------------------------ rivals
function aiInput(k, dt) {
  const samples = game.track.samples;
  k.aiThink -= dt;
  if (k.aiThink <= 0) {
    k.aiThink = 0.35 + rand() * 0.4;
    // Lane wander, plus a dodge if a peel sits right ahead.
    k.aiLane = THREE.MathUtils.clamp(k.aiLane + (rand() - 0.5) * 3.4, -4.6, 4.6);
    for (const p of game.peels) {
      const dx = p.x - k.x, dz = p.z - k.z;
      if (dx * dx + dz * dz < 90) k.aiLane = k.lateral > 0 ? -4.4 : 4.4;
    }
  }
  const lookAhead = 16 + Math.abs(k.speed) * 0.85;
  const steps = Math.round(lookAhead / game.track.length * SAMPLE_COUNT);
  const target = samples[(k.sampleIndex + steps) % SAMPLE_COUNT];
  const tx = target.x + target.nx * k.aiLane;
  const tz = target.z + target.nz * k.aiLane;
  const want = Math.atan2(tx - k.x, tz - k.z);
  let turn = want - k.heading;
  while (turn > Math.PI) turn -= Math.PI * 2;
  while (turn < -Math.PI) turn += Math.PI * 2;
  // Curvature ahead sets the throttle: brake for hairpins, drift the
  // medium corners when the temperament says so.
  const far = samples[(k.sampleIndex + steps * 2) % SAMPLE_COUNT];
  const bend = Math.abs(Math.atan2(far.tx, far.tz) - Math.atan2(target.tx, target.tz));
  const bendNorm = Math.min(bend, Math.PI * 2 - bend);
  const rubber = THREE.MathUtils.clamp(
    1 + (game.player.progress - k.progress) * 0.00045, 0.94, 1.07);
  const pace = k.racer.skill * rubber;
  let throttle = 1;
  if (bendNorm > 0.85 && k.speed > 21 * pace) throttle = -0.55;
  else if (bendNorm > 0.5 && k.speed > 27 * pace) throttle = 0.25;
  const drift = Math.abs(turn) > 0.42 && k.speed > 17 && rand() < 0.75 + k.racer.aggression * 0.25;
  if (k.item && k.rouletteTime <= 0) {
    k.aiItemDelay -= dt;
    if (k.aiItemDelay <= 0) useItem(k);
  }
  return { steer: THREE.MathUtils.clamp(turn * 2.1, -1, 1), throttle, drift };
}

// ------------------------------------------------------------------ race
function updateKartProgress(k, dt) {
  const q = trackQuery(game.track, k.x, k.z, k.sampleIndex);
  let delta = q.index - k.sampleIndex;
  if (delta > SAMPLE_COUNT / 2) delta -= SAMPLE_COUNT;
  if (delta < -SAMPLE_COUNT / 2) delta += SAMPLE_COUNT;
  // Clamp wild jumps (shortcut cut) so progress stays honest-ish.
  delta = THREE.MathUtils.clamp(delta, -60, 60);
  k.progress += delta / SAMPLE_COUNT * game.track.length;
  k.sampleIndex = q.index;
  k.lateral = q.lateral;
  k.onCut = distanceToCut(game.track, k.x, k.z) < game.track.cut.width;
  k.offroad = Math.abs(q.lateral) > ROAD_HALF_WIDTH + 0.4 && !k.onCut;
  // Soft barrier at the grass edge: slide along it, lose a little speed.
  const limit = ROAD_HALF_WIDTH + 8.5;
  if (Math.abs(q.lateral) > limit && !k.onCut) {
    const s = q.sample;
    const excess = Math.abs(q.lateral) - limit;
    k.x -= s.nx * Math.sign(q.lateral) * excess;
    k.z -= s.nz * Math.sign(q.lateral) * excess;
    k.vx *= 0.92; k.vz *= 0.92;
    if (k.isPlayer && Math.abs(k.speed) > 12) {
      game.trauma = Math.min(1, game.trauma + 0.22);
      audio.noise(0.12, 0.05, 500);
    }
  }
  // Boost pads.
  for (const pad of game.track.boostPads) {
    const dx = k.x - pad.x, dz = k.z - pad.z;
    if (dx * dx + dz * dz < 13 && k.boostTime < 0.4) {
      k.boostTime = 1.15;
      if (k.isPlayer) { audio.boost(); game.fovKick = Math.max(game.fovKick, 0.7); }
      particles.burst(k.x, 0.5, k.z, 12, 0xffb03a, 5, 0.45);
    }
  }
  // Laps: progress crossing each track-length boundary.
  const lapNow = Math.floor(k.progress / game.track.length) + 1;
  if (lapNow > k.lap && !k.finished) {
    const lapTime = game.raceTime - k.lapStart;
    if (k.lap >= 1 && lapTime > 8) k.bestLap = Math.min(k.bestLap, lapTime);
    k.lapStart = game.raceTime;
    k.lap = lapNow;
    if (k.isPlayer) {
      if (k.lap === game.laps) { hud.announce('FINAL LAP!', 1.8); audio.lap(); }
      else if (k.lap <= game.laps) { hud.announce('LAP ' + k.lap + '/' + game.laps, 1.4); audio.lap(); }
    }
    if (k.lap > game.laps) {
      k.finished = true;
      k.finishTime = game.raceTime;
      if (k.isPlayer) finishRace();
    }
  }
}

function updatePositions() {
  const sorted = [...game.karts].sort((a, b) => {
    if (a.finished && b.finished) return a.finishTime - b.finishTime;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.progress - a.progress;
  });
  sorted.forEach((k, i) => { k.position = i + 1; });
}

function kartCollisions() {
  for (let i = 0; i < game.karts.length; i++) {
    for (let j = i + 1; j < game.karts.length; j++) {
      const a = game.karts[i], b = game.karts[j];
      const dx = b.x - a.x, dz = b.z - a.z;
      const d2 = dx * dx + dz * dz;
      const min = TUNING.kartRadius * 2;
      if (d2 > min * min || d2 === 0) continue;
      const d = Math.sqrt(d2);
      const push = (min - d) / 2;
      const nx = dx / d, nz = dz / d;
      a.x -= nx * push; a.z -= nz * push;
      b.x += nx * push; b.z += nz * push;
      if (a.cometTime > 0 && b.cometTime <= 0) hitKart(b, 'comet');
      if (b.cometTime > 0 && a.cometTime <= 0) hitKart(a, 'comet');
      const bump = Math.abs(a.speed - b.speed);
      if (bump > 7) {
        const slower = a.speed < b.speed ? a : b;
        slower.squash = Math.max(slower.squash, 0.7);
        if (a.isPlayer || b.isPlayer) {
          game.trauma = Math.min(1, game.trauma + 0.3);
          audio.noise(0.14, 0.09, 420);
        }
        particles.burst((a.x + b.x) / 2, 0.8, (a.z + b.z) / 2, 10, 0xffffff, 4, 0.4);
      }
    }
  }
}

function finishRace() {
  game.phase = 'finished';
  game.finishShownAt = performance.now() / 1000;
  updatePositions();
  const p = game.player;
  hud.announce(p.position === 1 ? '🏆 YOU WIN!' : ordinal(p.position).toUpperCase() + ' PLACE', 2.6);
  audio.finishFanfare();
  for (let i = 0; i < 5; i++) {
    particles.burst(
      p.x + (rand() - 0.5) * 8, 4 + rand() * 3, p.z + (rand() - 0.5) * 8,
      36, [0xff7a1a, 0xffd23c, 0x19c2c2, 0xff4d7e][i % 4], 8, 1.4, -6);
  }
  document.getElementById('finish-kicker').textContent =
    TRACKS[game.trackIndex].name.toUpperCase() + ' · ' + game.laps + ' LAPS';
  document.getElementById('finish-headline').textContent =
    p.position === 1 ? '🏆 YOU WIN!' :
    p.position <= 3 ? 'PODIUM — ' + ordinal(p.position).toUpperCase() + '!' :
    ordinal(p.position).toUpperCase() + ' PLACE';
  document.getElementById('finish-results').innerHTML = resultsRows(game.karts);
  try {
    const key = 'ember-gp-best-' + TRACKS[game.trackIndex].id;
    const prev = Number(localStorage.getItem(key) || 0);
    if (!prev || p.finishTime < prev) localStorage.setItem(key, String(p.finishTime));
  } catch { /* private mode */ }
  setTimeout(() => {
    if (game.phase === 'finished') {
      document.getElementById('finish-screen').classList.remove('hidden');
    }
  }, shotMode ? 0 : 2400);
}

// ------------------------------------------------------------------ camera
const camPos = new THREE.Vector3(0, 26, -46);
const camTarget = new THREE.Vector3();
function updateCamera(dt, time) {
  const p = game.player;
  if (game.phase === 'title') {
    const s = game.track.samples[Math.floor(SAMPLE_COUNT * 0.985)];
    const ang = time * 0.07;
    camPos.set(s.x + Math.sin(ang) * 30, 13 + Math.sin(time * 0.3) * 2, s.z + Math.cos(ang) * 30);
    camera.position.lerp(camPos, 1 - Math.exp(-dt * 2));
    camTarget.set(p.x, 1.4, p.z);
    camera.lookAt(camTarget);
    camera.fov += (55 - camera.fov) * dt * 2;
    camera.updateProjectionMatrix();
    return;
  }
  const back = 10.5 + Math.abs(p.speed) * 0.09;
  const height = 4.6 + Math.abs(p.speed) * 0.02;
  const desired = new THREE.Vector3(
    p.x - Math.sin(p.heading) * back,
    height,
    p.z - Math.cos(p.heading) * back);
  camera.position.lerp(desired, 1 - Math.exp(-dt * 5.2));
  if (camera.position.y < 1.6) camera.position.y = 1.6;
  camTarget.set(
    p.x + Math.sin(p.heading) * 9,
    1.5,
    p.z + Math.cos(p.heading) * 9);
  game.trauma = Math.max(0, game.trauma - dt * 1.7);
  const shake = game.trauma * game.trauma * 0.55;
  camTarget.x += (Math.random() - 0.5) * shake;
  camTarget.y += (Math.random() - 0.5) * shake;
  camera.lookAt(camTarget);
  game.fovKick = Math.max(0, game.fovKick - dt * 1.4);
  const targetFov = 62 + Math.abs(p.speed) * 0.22 + game.fovKick * 9;
  camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 5);
  camera.updateProjectionMatrix();
  // Sun shadow frustum follows the player.
  sun.position.set(p.x + TRACKS[game.trackIndex].sunPos[0],
    TRACKS[game.trackIndex].sunPos[1],
    p.z + TRACKS[game.trackIndex].sunPos[2]);
  sun.target.position.set(p.x, 0, p.z);
}

// ------------------------------------------------------------------ loop
let lastTime = performance.now() / 1000;
let frameEma = 16.7;
let perfTimer = 0;
const perf = { frames: 0, fpsSamples: [], titleEma: 0 };

function step(dt, time) {
  const clouds = game.track.group.userData.clouds;
  if (clouds) clouds.rotation.y += dt * 0.004;

  if (game.phase === 'countdown') {
    game.countdown -= dt;
    const count = Math.ceil(game.countdown - 0.6);
    if (count !== game.lastCount && count >= 0) {
      game.lastCount = count;
      if (count > 0) {
        hud.announce(String(count), 0.85);
        setGantryLamps(4 - count);
        audio.countBeep(false);
      } else {
        hud.announce('GO!', 1.1);
        setGantryLamps(3);
        audio.countBeep(true);
        game.phase = 'race';
        game.raceTime = 0;
        for (const k of game.karts) k.lapStart = 0;
      }
    }
    // Revving on the grid: tiny squash bounce.
    for (const k of game.karts) {
      const input = k.isPlayer ? playerInput() : { throttle: 0, steer: 0, drift: false };
      k.steerVisual = input.steer * 0.45;
      syncKartMesh(k, dt, time);
    }
    updateCamera(dt, time);
    hud.update({ ...game, player: game.player, karts: game.karts }, time);
    return;
  }

  if (game.phase === 'race' || game.phase === 'finished') {
    if (game.phase === 'race') game.raceTime += dt;
    for (const k of game.karts) {
      let input;
      if (k.finished) {
        input = aiInput(k, dt);
        input.throttle = Math.min(input.throttle, 0.45);
      } else if (k.isPlayer && game.phase === 'race') {
        input = playerInput();
      } else {
        input = aiInput(k, dt);
      }
      k.steerVisual = input.steer * 0.45;
      const surface = k.offroad ? 'offroad' : 'road';
      const released = stepKart(k, input, dt, surface);
      if (released > 0) {
        k.boostTime = Math.max(k.boostTime, released);
        if (k.isPlayer) {
          audio.boost();
          game.fovKick = Math.max(game.fovKick, released > 1 ? 0.9 : 0.55);
          hud.announce(released > 1 ? 'SUPER TURBO!' : 'MINI-TURBO!', 0.8);
        }
      }
      updateKartProgress(k, dt);
      // Drift sparks: cyan, then gold, then magenta as charge builds.
      if (k.drifting && Math.abs(k.speed) > 10) {
        const color = k.driftCharge >= TUNING.driftChargeTime * 1.9 ? 0xff4dd2
          : k.driftCharge >= TUNING.driftChargeTime ? 0xffb03a : 0x19c2c2;
        for (const side of [-0.85, 0.85]) {
          particles.spawn(
            k.x + Math.cos(k.heading) * side - Math.sin(k.heading) * 1.1, 0.35,
            k.z - Math.sin(k.heading) * side - Math.cos(k.heading) * 1.1,
            (Math.random() - 0.5) * 3 - k.vx * 0.12, 1.6 + Math.random() * 2,
            (Math.random() - 0.5) * 3 - k.vz * 0.12,
            0.42, color, -7);
        }
      }
      if ((k.boostTime > 0 || k.cometTime > 0) && Math.abs(k.speed) > 6) {
        particles.spawn(
          k.x - Math.sin(k.heading) * 1.7, 0.45, k.z - Math.cos(k.heading) * 1.7,
          -Math.sin(k.heading) * 7 + (Math.random() - 0.5) * 2, 0.8,
          -Math.cos(k.heading) * 7 + (Math.random() - 0.5) * 2,
          0.34, k.cometTime > 0 ? 0xff4dd2 : 0xff7a1a, 2);
      }
      if (k.offroad && Math.abs(k.speed) > 9 && Math.random() < 0.6) {
        particles.spawn(k.x, 0.3, k.z,
          (Math.random() - 0.5) * 4, 2 + Math.random() * 2, (Math.random() - 0.5) * 4,
          0.55, 0x9a7a4a, -8);
      }
      syncKartMesh(k, dt, time);
    }
    kartCollisions();
    updatePositions();
    updateItems(dt, time);
    // Wrong-way: heading against the track tangent at speed.
    const p = game.player;
    const s = game.track.samples[p.sampleIndex];
    game.wrongWay = game.phase === 'race' && p.speed > 6 &&
      (Math.sin(p.heading) * s.tx + Math.cos(p.heading) * s.tz) < -0.45;
    audio.setEngine(Math.abs(p.speed) / TUNING.boostTopSpeed,
      p.boostTime > 0, p.drifting);
    audio.updateMusic(dt, game.phase === 'race');
    updateCamera(dt, time);
    hud.update({ ...game, player: p, karts: game.karts }, time);
  } else {
    // Title: karts idle on the grid behind the menu.
    for (const k of game.karts) syncKartMesh(k, dt, time);
    updateCamera(dt, time);
  }
  particles.update(dt);
}

function animate() {
  requestAnimationFrame(animate);
  const now = performance.now() / 1000;
  const rawDt = now - lastTime;
  let dt = Math.min(0.1, rawDt);
  lastTime = now;
  const frameMs = Math.max(1, rawDt * 1000);
  frameEma = frameEma * 0.94 + frameMs * 0.06;
  if (game.phase === 'title') perf.titleEma = 1000 / Math.max(1, frameEma);
  perf.frames++;
  if (game.phase === 'race') perf.fpsSamples.push(1000 / Math.max(1, frameMs));
  // Dynamic resolution: step pixel ratio down before frames get long.
  perfTimer += dt;
  if (perfTimer > 1.2 && !shotMode) {
    perfTimer = 0;
    if (frameEma > 21 && pixelRatio > 0.72) {
      pixelRatio = Math.max(0.72, pixelRatio - 0.18);
      applySize();
    } else if (frameEma < 12.5 && pixelRatio < Math.min(devicePixelRatio || 1, 1.5)) {
      pixelRatio = Math.min(Math.min(devicePixelRatio || 1, 1.5), pixelRatio + 0.12);
      applySize();
    }
    const el = document.getElementById('hud-perf');
    if (!el.classList.contains('hidden')) {
      el.textContent = 'fps ' + (1000 / frameEma).toFixed(0) +
        ' · pixelRatio ' + pixelRatio.toFixed(2) +
        ' · draw calls ' + renderer.info.render.calls;
    }
  }
  if (!game.paused && !shotMode) {
    // Substep so slow frames still simulate in real time, stably.
    const steps = Math.max(1, Math.ceil(dt / 0.034));
    for (let i = 0; i < steps; i++) step(dt / steps, now);
  }
  renderer.render(scene, camera);
  if (shotMode && window.__shotReady === 'pending') window.__shotReady = true;
}

// ------------------------------------------------------------------ UI wiring
const picker = document.getElementById('track-picker');
TRACKS.forEach((def, i) => {
  const card = document.createElement('button');
  card.className = 'track-card' + (i === 0 ? ' selected' : '');
  card.innerHTML = '<b>' + def.name + '</b><small>' + def.tagline + '</small>';
  card.addEventListener('click', () => {
    audio.unlock();
    picker.querySelectorAll('.track-card').forEach(c => c.classList.remove('selected'));
    card.classList.add('selected');
    loadTrack(i);
  });
  picker.appendChild(card);
});
document.getElementById('start-button').addEventListener('click', startRace);
document.getElementById('resume-button').addEventListener('click', togglePause);
document.getElementById('restart-button').addEventListener('click', startRace);
document.getElementById('quit-button').addEventListener('click', quitToTitle);
document.getElementById('again-button').addEventListener('click', startRace);
document.getElementById('finish-title-button').addEventListener('click', quitToTitle);

// ------------------------------------------------------------------ staged shots
// Deterministic scenes for the dossier screenshots: real game state,
// placed exactly, then frozen for the capture.
function placeKartAt(k, frac, lane, speed) {
  const idx = Math.floor(frac * SAMPLE_COUNT) % SAMPLE_COUNT;
  const s = game.track.samples[idx];
  k.x = s.x + s.nx * lane;
  k.z = s.z + s.nz * lane;
  k.heading = Math.atan2(s.tx, s.tz);
  k.sampleIndex = idx;
  k.progress = frac * game.track.length + (k.lap - 1) * game.track.length;
  k.vx = Math.sin(k.heading) * speed;
  k.vz = Math.cos(k.heading) * speed;
  k.speed = speed;
  syncKartMesh(k, 0, 0);
}

function stageShot(name) {
  document.getElementById('title-screen').classList.add('hidden');
  document.getElementById('hud').classList.remove('hidden');
  const p = game.player;
  if (name === 'grid') {
    game.phase = 'countdown';
    game.countdown = 2.4;
    game.lastCount = 3;
    setGantryLamps(2);
    hud.announce('2', 30);
    // Camera low behind the grid, gantry and grandstand in frame.
    const s = game.track.samples[0];
    camera.position.set(s.x - s.tx * 40 - s.nx * 10, 12.5, s.z - s.tz * 40 - s.nz * 10);
    camera.lookAt(s.x + s.tx * 12, 2.2, s.z + s.tz * 12);
  } else if (name === 'race' || name === 'drift' || name === 'finish') {
    game.phase = 'race';
    game.raceTime = 96.4;
    p.lap = 2;
    p.bestLap = 47.8;
    p.lapStart = 48.6;
    const frac = name === 'drift' ? 0.585 : 0.276;
    placeKartAt(p, frac, name === 'drift' ? 2.4 : -1.6, 31);
    const lanes = [-4.4, 3.8, -2.2, 4.6, 0.6, -4.8, 2.2];
    const offsets = [0.032, 0.024, 0.017, 0.010, 0.004, -0.007, -0.014];
    game.karts.slice(1).forEach((k, i) => {
      k.lap = 2;
      placeKartAt(k, frac + offsets[i], i >= 5 ? lanes[i] * 1.05 : lanes[i], 29 + i * 0.4);
    });
    if (name === 'race') {
      p.item = 'seeker';
      p.boostTime = 1.6;
      // A seeker already in flight toward the leader, item boxes ahead.
      const mesh = makeSeeker();
      const lead = game.karts[1];
      mesh.position.set((p.x + lead.x) / 2, 1.1, (p.z + lead.z) / 2);
      scene.add(mesh);
      game.seekers.push({
        mesh, x: mesh.position.x, z: mesh.position.z,
        owner: p, age: 0.4, heading: p.heading, speed: 40,
      });
      hud.announce('LAP 2/3', 30);
    }
    if (name === 'drift') {
      p.drifting = true;
      p.driftDir = 1;
      p.driftCharge = 2.3;
      p.item = 'turbo';
      p.heading += 0.42;
      for (let i = 0; i < 46; i++) {
        particles.spawn(
          p.x - Math.sin(p.heading) * (1 + i * 0.16) + (rand() - 0.5) * 1.6,
          0.3 + rand() * 0.5,
          p.z - Math.cos(p.heading) * (1 + i * 0.16) + (rand() - 0.5) * 1.6,
          (rand() - 0.5) * 2, 1.5, (rand() - 0.5) * 2,
          0.9, i % 3 ? 0xff4dd2 : 0xffb03a, -4);
      }
      hud.announce('SUPER TURBO!', 30);
    }
    if (name === 'finish') {
      p.lap = 3;
      p.progress = game.track.length * 3 - 4;
      placeKartAt(p, 0.998, 0, 33);
      p.progress = game.track.length * 3 - 4;
      p.item = null;
      game.karts.slice(1).forEach((k, i) => {
        k.lap = 3;
        placeKartAt(k, 0.985 - i * 0.008, lanes[i], 28);
        k.progress = game.track.length * 3 - 26 - i * 9;
        k.finished = true;
        k.finishTime = 145.6 + i * 2.3;
      });
      game.phase = 'finished';
      p.finished = true;
      p.finishTime = 143.2;
      updatePositions();
      p.position = 1;
      document.getElementById('finish-kicker').textContent = 'CINDER CIRCUIT · 3 LAPS';
      document.getElementById('finish-headline').textContent = '🏆 YOU WIN!';
      document.getElementById('finish-results').innerHTML = resultsRows(game.karts);
      document.getElementById('finish-screen').classList.remove('hidden');
      for (let i = 0; i < 90; i++) {
        particles.spawn(
          p.x + (rand() - 0.5) * 16, 3 + rand() * 6, p.z + (rand() - 0.5) * 16,
          (rand() - 0.5) * 3, -0.5, (rand() - 0.5) * 3,
          1.6, [0xff7a1a, 0xffd23c, 0x19c2c2, 0xff4d7e][i % 4], -3);
      }
    }
    updatePositions();
    if (name === 'finish') p.position = 1;
    // Chase camera snapped into place for the capture.
    const back = 11.5;
    camera.position.set(
      p.x - Math.sin(p.heading) * back, 5.1,
      p.z - Math.cos(p.heading) * back);
    camera.lookAt(p.x + Math.sin(p.heading) * 10, 1.5, p.z + Math.cos(p.heading) * 10);
    camera.fov = 68;
    camera.updateProjectionMatrix();
  }
  hud.update({ ...game, player: p, karts: game.karts }, performance.now() / 1000);
  particles.update(0.016);
  renderer.render(scene, camera);
  window.__shotReady = 'pending';
}

// ------------------------------------------------------------------ boot
loadTrack(0);
if (shotMode) {
  stageShot(shotMode);
} else {
  camera.position.set(0, 16, -60);
}
animate();

// Hooks for the headless playtest: real state, no test-only shortcuts.
window.__ember = {
  game, startRace, useItem, loadTrack,
  press: code => { keys[code] = true; },
  release: code => { keys[code] = false; },
  perf: () => {
    const sorted = [...perf.fpsSamples].sort((a, b) => a - b);
    const mean = sorted.length
      ? sorted.reduce((a, b) => a + b, 0) / sorted.length : 0;
    return {
      frames: perf.frames,
      driveMeanFps: Math.round(mean * 10) / 10,
      driveP5Fps: sorted.length ? Math.round(sorted[Math.floor(sorted.length * 0.05)] * 10) / 10 : 0,
      driveMinFps: sorted.length ? Math.round(sorted[0] * 10) / 10 : 0,
      titleEmaFps: Math.round(perf.titleEma * 10) / 10,
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
    };
  },
};
