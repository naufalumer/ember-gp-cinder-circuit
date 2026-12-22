// Kart mesh + arcade physics. Velocity is split into forward and lateral
// parts; grip kills the lateral part, drifting lowers grip so the kart
// slides with intent and charges a mini-turbo.
import * as THREE from '../vendor/three.module.min.js';
import { TUNING } from './config.js';

function roundedBox(w, h, d, color, roughness = 0.45) {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(w, h, d),
    new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.08 }));
  return mesh;
}

export function makeKartMesh(color, isPlayer) {
  const detail = isPlayer; // rivals skip tiny parts: half the draw calls
  const kart = new THREE.Group();
  const body = new THREE.Group();
  kart.add(body);
  const paint = new THREE.MeshStandardMaterial({
    color, roughness: 0.32, metalness: 0.15,
  });
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.42, 2.5), paint);
  chassis.position.y = 0.42;
  chassis.castShadow = true;
  body.add(chassis);
  const nose = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.3, 0.85), paint);
  nose.position.set(0, 0.36, 1.55);
  nose.castShadow = true;
  body.add(nose);
  const stripe = roundedBox(0.42, 0.1, 2.9, 0xf4f4f8, 0.4);
  stripe.position.set(0, 0.66, 0.25);
  if (detail) body.add(stripe);
  const seat = roundedBox(0.95, 0.75, 0.32, 0x23232e, 0.8);
  seat.position.set(0, 0.85, -0.78);
  seat.rotation.x = -0.18;
  body.add(seat);
  // Driver: suit torso, helmet with visor, arms to the wheel.
  const torso = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.34, 0.42, 4, 10),
    new THREE.MeshStandardMaterial({ color: isPlayer ? 0xff7a1a : color, roughness: 0.7 }));
  torso.position.set(0, 0.98, -0.42);
  torso.castShadow = true;
  body.add(torso);
  const helmet = new THREE.Mesh(
    new THREE.SphereGeometry(0.37, 18, 14),
    new THREE.MeshStandardMaterial({ color: 0xf4f4f8, roughness: 0.25 }));
  helmet.position.set(0, 1.52, -0.42);
  helmet.castShadow = true;
  body.add(helmet);
  const visor = roundedBox(0.52, 0.2, 0.1, 0x141824, 0.2);
  visor.position.set(0, 1.54, -0.08);
  if (detail) body.add(visor);
  const helmetStripe = roundedBox(0.16, 0.08, 0.72, color, 0.3);
  helmetStripe.position.set(0, 1.86, -0.42);
  if (detail) body.add(helmetStripe);
  const wheel = new THREE.Mesh(
    new THREE.TorusGeometry(0.3, 0.06, 8, 18),
    new THREE.MeshStandardMaterial({ color: 0x1c1c26, roughness: 0.7 }));
  wheel.position.set(0, 0.95, 0.28);
  wheel.rotation.x = -0.5;
  if (detail) body.add(wheel);
  // Rear wing + exhausts.
  const wing = roundedBox(1.7, 0.1, 0.55, color, 0.35);
  wing.position.set(0, 1.02, -1.32);
  body.add(wing);
  for (const side of [-1, 1]) {
    const strut = roundedBox(0.1, 0.5, 0.1, 0x23232e, 0.6);
    strut.position.set(side * 0.55, 0.75, -1.3);
    body.add(strut);
    const exhaust = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.13, 0.4, 10),
      new THREE.MeshStandardMaterial({ color: 0x9aa2b5, roughness: 0.35, metalness: 0.7 }));
    exhaust.rotation.x = Math.PI / 2;
    exhaust.position.set(side * 0.38, 0.42, -1.42);
    body.add(exhaust);
  }
  // Wheels spin and front pair steers; stored for the animation step.
  const wheels = [];
  const tyreGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.36, 16);
  const hubGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.38, 10);
  const tyreMat = new THREE.MeshStandardMaterial({ color: 0x17171f, roughness: 0.95 });
  const hubMat = new THREE.MeshStandardMaterial({ color: 0xd8dce8, roughness: 0.4 });
  for (const [x, z, front] of [[-0.85, 0.95, 1], [0.85, 0.95, 1], [-0.88, -0.95, 0], [0.88, -0.95, 0]]) {
    const pivot = new THREE.Group();
    pivot.position.set(x, 0.42, z);
    const tyre = new THREE.Mesh(tyreGeo, tyreMat);
    tyre.rotation.z = Math.PI / 2;
    tyre.castShadow = true;
    const hub = new THREE.Mesh(hubGeo, hubMat);
    hub.rotation.z = Math.PI / 2;
    pivot.add(tyre);
    if (detail) pivot.add(hub);
    body.add(pivot);
    wheels.push({ pivot, tyre, hub, front: !!front });
  }
  // Shield bubble + comet aura, hidden until the item is live.
  const bubble = new THREE.Mesh(
    new THREE.SphereGeometry(1.75, 20, 14),
    new THREE.MeshStandardMaterial({
      color: 0x6fe3ff, transparent: true, opacity: 0.28,
      roughness: 0.1, emissive: 0x1a7ea8, emissiveIntensity: 0.7,
    }));
  bubble.position.y = 0.8;
  bubble.visible = false;
  kart.add(bubble);
  kart.userData = { body, wheels, bubble, wheel };
  return kart;
}

export function createKartState(racer, isPlayer) {
  return {
    racer, isPlayer,
    mesh: makeKartMesh(racer.color, isPlayer),
    x: 0, z: 0, heading: 0,
    vx: 0, vz: 0, speed: 0,
    sampleIndex: 0, lateral: 0, progress: 0, lap: 1,
    lapStart: 0, bestLap: Infinity, finished: false, finishTime: 0,
    position: 8,
    drifting: false, driftDir: 0, driftCharge: 0,
    boostTime: 0, spinTime: 0, shieldTime: 0, cometTime: 0,
    item: null, rouletteTime: 0,
    offroad: false, onCut: false,
    aiLane: 0, aiThink: 0, aiItemDelay: 0,
    squash: 0, wheelSpin: 0,
  };
}

// One physics step. input: {throttle -1..1, steer -1..1, drift bool}
export function stepKart(k, input, dt, surface) {
  const T = TUNING;
  const fwdX = Math.sin(k.heading), fwdZ = Math.cos(k.heading);
  let fwdSpeed = k.vx * fwdX + k.vz * fwdZ;
  const latX = k.vx - fwdX * fwdSpeed;
  const latZ = k.vz - fwdZ * fwdSpeed;

  if (k.spinTime > 0) {
    k.spinTime -= dt;
    k.heading += dt * 11;
    fwdSpeed *= Math.max(0, 1 - dt * 3.2);
  } else {
    const steerAuthority = Math.min(1, Math.abs(fwdSpeed) / 9) *
      (fwdSpeed < -0.5 ? -1 : 1);
    const rate = k.drifting ? T.driftSteerRate : T.steerRate;
    k.heading += input.steer * rate * steerAuthority * dt *
      (1 - Math.min(0.35, Math.abs(fwdSpeed) / T.boostTopSpeed * 0.35));

    const boosting = k.boostTime > 0 || k.cometTime > 0;
    let cap = boosting ? T.boostTopSpeed : T.topSpeed;
    if (surface === 'offroad') cap = Math.min(cap, T.offroadTopSpeed);
    if (input.throttle > 0) {
      const headroom = Math.max(0, 1 - fwdSpeed / cap);
      fwdSpeed += T.engineAccel * input.throttle * (0.35 + headroom) * dt;
      if (boosting) fwdSpeed += 30 * dt;
    } else if (input.throttle < 0) {
      if (fwdSpeed > 1) fwdSpeed -= T.brakeDecel * dt;
      else fwdSpeed = Math.max(-T.reverseTopSpeed, fwdSpeed - 14 * dt);
    }
    if (fwdSpeed > cap) fwdSpeed = Math.max(cap, fwdSpeed - 22 * dt);
  }
  fwdSpeed -= fwdSpeed * T.drag * dt * (input.throttle === 0 ? 1.6 : 0.35);
  if (Math.abs(fwdSpeed) < 0.04 && input.throttle === 0) fwdSpeed = 0;

  // Drift state: hold drift while steering at speed to charge; release
  // for a mini-turbo. Charging past the mark earns the super turbo.
  const wantDrift = input.drift && Math.abs(input.steer) > 0.25 &&
    fwdSpeed > T.driftMinSpeed && k.spinTime <= 0;
  let releasedBoost = 0;
  if (wantDrift && !k.drifting) {
    k.drifting = true;
    k.driftDir = Math.sign(input.steer);
    k.driftCharge = 0;
  } else if (k.drifting && (!input.drift || fwdSpeed < 8)) {
    k.drifting = false;
    if (k.driftCharge >= T.driftChargeTime * 1.9) releasedBoost = T.superTurboTime;
    else if (k.driftCharge >= T.driftChargeTime) releasedBoost = T.miniTurboTime;
    k.driftCharge = 0;
  }
  if (k.drifting) k.driftCharge += dt;

  const grip = k.drifting ? T.driftGrip : T.grip;
  const latKeep = Math.exp(-grip * dt);
  const nfX = Math.sin(k.heading), nfZ = Math.cos(k.heading);
  k.vx = nfX * fwdSpeed + latX * latKeep;
  k.vz = nfZ * fwdSpeed + latZ * latKeep;
  k.x += k.vx * dt;
  k.z += k.vz * dt;
  k.speed = fwdSpeed;
  if (k.boostTime > 0) k.boostTime -= dt;
  if (k.shieldTime > 0) k.shieldTime -= dt;
  if (k.cometTime > 0) k.cometTime -= dt;
  return releasedBoost;
}

export function syncKartMesh(k, dt, time) {
  const { body, wheels, bubble, wheel } = k.mesh.userData;
  k.mesh.position.set(k.x, 0, k.z);
  const driftLean = k.drifting ? -k.driftDir * 0.16 : 0;
  k.mesh.rotation.y = k.heading + (k.drifting ? k.driftDir * 0.38 : 0);
  k.squash = Math.max(0, k.squash - dt * 4);
  const bounce = Math.abs(k.speed) > 2 ? Math.sin(time * 22 + k.x) * 0.012 : 0;
  body.position.y = bounce;
  body.rotation.z = driftLean + Math.sin(time * 3 + k.z) * 0.004;
  body.rotation.x = THREE.MathUtils.clamp(-k.speed * 0.0012, -0.05, 0.05) +
    (k.boostTime > 0 ? -0.045 : 0);
  const squashScale = 1 - k.squash * 0.18;
  body.scale.set(2 - squashScale > 1.18 ? 1.18 : 1 + k.squash * 0.1, squashScale, 1);
  k.wheelSpin += (k.speed / 0.42) * dt;
  for (const w of wheels) {
    w.tyre.rotation.x = k.wheelSpin;
    w.hub.rotation.x = k.wheelSpin;
    if (w.front) w.pivot.rotation.y = k.steerVisual || 0;
  }
  wheel.rotation.z = -(k.steerVisual || 0) * 1.6;
  bubble.visible = k.shieldTime > 0;
  if (bubble.visible) {
    const pulse = 1 + Math.sin(time * 6) * 0.05;
    bubble.scale.setScalar(pulse);
  }
}
