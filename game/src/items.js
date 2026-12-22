// Item boxes, seeker sparks and cinder peels: meshes plus the small
// simulation that moves them. Race rules (who spins) live in main.js.
import * as THREE from '../vendor/three.module.min.js';

export function makeItemBox() {
  const group = new THREE.Group();
  const core = new THREE.Mesh(
    new THREE.BoxGeometry(1.15, 1.15, 1.15),
    new THREE.MeshStandardMaterial({
      color: 0xffb03a, emissive: 0xff7a1a, emissiveIntensity: 0.85,
      roughness: 0.3, transparent: true, opacity: 0.92,
    }));
  const shell = new THREE.Mesh(
    new THREE.BoxGeometry(1.5, 1.5, 1.5),
    new THREE.MeshStandardMaterial({
      color: 0xffe9b0, transparent: true, opacity: 0.22,
      roughness: 0.1, emissive: 0xffb03a, emissiveIntensity: 0.4,
    }));
  const mark = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.42),
    new THREE.MeshStandardMaterial({
      color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.9, roughness: 0.2,
    }));
  group.add(core, shell, mark);
  group.userData = { core, shell, mark };
  return group;
}

export function animateItemBox(box, time, phase) {
  const { core, shell, mark } = box.userData;
  box.position.y = 1.25 + Math.sin(time * 2.6 + phase) * 0.22;
  core.rotation.y = time * 1.9 + phase;
  core.rotation.x = Math.sin(time * 1.4 + phase) * 0.35;
  shell.rotation.y = -time * 1.2 + phase;
  mark.rotation.y = time * 3.4 + phase;
  const s = 1 + Math.sin(time * 4 + phase) * 0.07;
  shell.scale.setScalar(s);
}

export function makeSeeker() {
  const group = new THREE.Group();
  const orb = new THREE.Mesh(
    new THREE.SphereGeometry(0.42, 16, 12),
    new THREE.MeshStandardMaterial({
      color: 0xffd23c, emissive: 0xff9a00, emissiveIntensity: 1.6, roughness: 0.2,
    }));
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(0.62, 0.09, 8, 20),
    new THREE.MeshStandardMaterial({
      color: 0xff7a1a, emissive: 0xff5500, emissiveIntensity: 1.1, roughness: 0.3,
    }));
  group.add(orb, ring);
  group.userData = { orb, ring };
  return group;
}

export function makePeel() {
  const group = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({
    color: 0xb8e62e, roughness: 0.55, emissive: 0x3a5c00, emissiveIntensity: 0.35,
  });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.7, 0.22, 10), mat);
  base.position.y = 0.12;
  group.add(base);
  for (let i = 0; i < 4; i++) {
    const flap = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.85, 6), mat);
    const ang = (i / 4) * Math.PI * 2;
    flap.position.set(Math.cos(ang) * 0.38, 0.42, Math.sin(ang) * 0.38);
    flap.rotation.z = Math.cos(ang) * 0.85;
    flap.rotation.x = -Math.sin(ang) * 0.85;
    group.add(flap);
  }
  return group;
}

// A pooled particle system: drift sparks, boost flames, confetti, hits.
// One Points draw call, zero allocation after construction.
export class ParticlePool {
  constructor(scene, capacity = 900) {
    this.capacity = capacity;
    this.positions = new Float32Array(capacity * 3);
    this.colors = new Float32Array(capacity * 3);
    this.velocities = new Float32Array(capacity * 3);
    this.life = new Float32Array(capacity);
    this.maxLife = new Float32Array(capacity);
    this.gravity = new Float32Array(capacity);
    this.cursor = 0;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.colors, 3));
    this.points = new THREE.Points(geo, new THREE.PointsMaterial({
      size: 0.27, vertexColors: true, transparent: true, opacity: 0.95,
      depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this.points.frustumCulled = false;
    scene.add(this.points);
    for (let i = 0; i < capacity; i++) this.positions[i * 3 + 1] = -50;
  }

  spawn(x, y, z, vx, vy, vz, life, color, gravity = 0) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.capacity;
    this.positions.set([x, y, z], i * 3);
    this.velocities.set([vx, vy, vz], i * 3);
    const c = new THREE.Color(color);
    this.colors.set([c.r, c.g, c.b], i * 3);
    this.life[i] = this.maxLife[i] = life;
    this.gravity[i] = gravity;
  }

  burst(x, y, z, count, color, speed = 6, life = 0.7, gravity = -9) {
    for (let n = 0; n < count; n++) {
      const ang = Math.random() * Math.PI * 2;
      const up = Math.random() * 0.9 + 0.25;
      const sp = speed * (0.35 + Math.random() * 0.85);
      this.spawn(x, y, z,
        Math.cos(ang) * sp, up * sp, Math.sin(ang) * sp,
        life * (0.6 + Math.random() * 0.7), color, gravity);
    }
  }

  update(dt) {
    for (let i = 0; i < this.capacity; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      const j = i * 3;
      if (this.life[i] <= 0) {
        this.positions[j + 1] = -50;
        continue;
      }
      this.velocities[j + 1] += this.gravity[i] * dt;
      this.positions[j] += this.velocities[j] * dt;
      this.positions[j + 1] += this.velocities[j + 1] * dt;
      this.positions[j + 2] += this.velocities[j + 2] * dt;
      if (this.positions[j + 1] < 0.05) this.positions[j + 1] = 0.05;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
    this.points.geometry.attributes.color.needsUpdate = true;
  }
}
