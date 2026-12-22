// Track building: spline centreline, road ribbon with painted canvas
// texture, kerbs, start gantry, item rows, boost pads, a dirt shortcut
// and instanced scenery. One draw call per scenery kind.
import * as THREE from '../vendor/three.module.min.js';
import { ROAD_HALF_WIDTH, SAMPLE_COUNT, seededRandom } from './config.js';

function canvasTexture(w, h, paint) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  paint(c.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function roadTexture(def) {
  return canvasTexture(256, 256, (g, w, h) => {
    g.fillStyle = '#' + def.road.toString(16).padStart(6, '0');
    g.fillRect(0, 0, w, h);
    const rand = seededRandom(7);
    for (let i = 0; i < 900; i++) {
      g.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.16)';
      g.fillRect(rand() * w, rand() * h, 2, 2);
    }
    g.fillStyle = 'rgba(255,255,255,0.92)';
    g.fillRect(6, 0, 7, h);
    g.fillRect(w - 13, 0, 7, h);
    g.fillStyle = 'rgba(255,210,90,0.9)';
    for (let y = 0; y < h; y += 64) g.fillRect(w / 2 - 4, y, 8, 34);
  });
}

function groundTexture(def) {
  return canvasTexture(256, 256, (g, w, h) => {
    const a = '#' + def.ground.toString(16).padStart(6, '0');
    const b = '#' + def.groundAlt.toString(16).padStart(6, '0');
    g.fillStyle = a; g.fillRect(0, 0, w, h);
    g.fillStyle = b;
    g.fillRect(0, 0, w / 2, h / 2);
    g.fillRect(w / 2, h / 2, w / 2, h / 2);
    const rand = seededRandom(11);
    for (let i = 0; i < 500; i++) {
      g.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.05)';
      g.fillRect(rand() * w, rand() * h, 3, 3);
    }
  });
}

function bannerTexture(text, bg, fg) {
  return canvasTexture(1024, 128, (g, w, h) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.fillStyle = fg;
    g.font = '900 74px system-ui, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, w / 2, h / 2 + 4);
  });
}

function checkerTexture() {
  return canvasTexture(256, 64, (g, w, h) => {
    for (let y = 0; y < 4; y++) for (let x = 0; x < 16; x++) {
      g.fillStyle = (x + y) % 2 ? '#14141c' : '#f4f4f8';
      g.fillRect(x * 16, y * 16, 16, 16);
    }
  });
}

// Ribbon geometry along the centreline between two lateral offsets.
function ribbon(samples, from, to, y, vScale) {
  const n = samples.length;
  const pos = new Float32Array(n * 2 * 3);
  const uv = new Float32Array(n * 2 * 2);
  const idx = [];
  for (let i = 0; i < n; i++) {
    const s = samples[i];
    pos.set([s.x + s.nx * from, y, s.z + s.nz * from], i * 6);
    pos.set([s.x + s.nx * to, y, s.z + s.nz * to], i * 6 + 3);
    uv.set([0, i * vScale], i * 4);
    uv.set([1, i * vScale], i * 4 + 2);
    const a = i * 2, b = ((i + 1) % n) * 2;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const normals = geo.attributes.normal;
  for (let i = 0; i < normals.count; i++) normals.setXYZ(i, 0, 1, 0);
  return geo;
}

function kerbGeometry(samples, side) {
  // Alternating colour blocks: vertex colours along the strip.
  const n = samples.length;
  const inner = side * ROAD_HALF_WIDTH;
  const outer = side * (ROAD_HALF_WIDTH + 1.1);
  const pos = [], col = [], idx = [];
  for (let i = 0; i < n; i++) {
    const s = samples[i];
    pos.push(s.x + s.nx * inner, 0.04, s.z + s.nz * inner);
    pos.push(s.x + s.nx * outer, 0.04, s.z + s.nz * outer);
    const c = Math.floor(i / 6) % 2 === 0 ? [1, 1, 1] : [1, 0.25, 0.2];
    col.push(...c, ...c);
    const a = i * 2, b = ((i + 1) % n) * 2;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const normals = geo.attributes.normal;
  for (let i = 0; i < normals.count; i++) normals.setXYZ(i, 0, 1, 0);
  return geo;
}

export function buildTrack(def) {
  const group = new THREE.Group();
  const curve = new THREE.CatmullRomCurve3(
    def.points.map(([x, z]) => new THREE.Vector3(x, 0, z)), true, 'catmullrom', 0.55);
  const pts = curve.getSpacedPoints(SAMPLE_COUNT);
  const samples = [];
  let length = 0;
  for (let i = 0; i < SAMPLE_COUNT; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % SAMPLE_COUNT];
    const prev = pts[(i - 1 + SAMPLE_COUNT) % SAMPLE_COUNT];
    let tx = q.x - prev.x, tz = q.z - prev.z;
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl; tz /= tl;
    length += Math.hypot(q.x - p.x, q.z - p.z);
    samples.push({ x: p.x, z: p.z, tx, tz, nx: -tz, nz: tx, dist: length });
  }
  for (const s of samples) s.dist -= Math.hypot(pts[1].x - pts[0].x, pts[1].z - pts[0].z);

  const road = new THREE.Mesh(
    ribbon(samples, -ROAD_HALF_WIDTH, ROAD_HALF_WIDTH, 0.02, 0.055),
    new THREE.MeshStandardMaterial({ map: roadTexture(def), roughness: 0.94, side: THREE.DoubleSide }));
  // No shadow receive on the ribbon: shadow-map acne blacks it out.
  road.receiveShadow = false;
  group.add(road);

  const kerbMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide });
  // Tint the white blocks toward the track kerb colour via material colour.
  kerbMat.color.setHex(def.kerbA);
  group.add(new THREE.Mesh(kerbGeometry(samples, 1), kerbMat));
  group.add(new THREE.Mesh(kerbGeometry(samples, -1), kerbMat));

  const groundTex = groundTexture(def);
  groundTex.repeat.set(46, 46);
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(340, 48),
    new THREE.MeshStandardMaterial({ map: groundTex, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.05;
  ground.receiveShadow = true;
  group.add(ground);

  buildStartGantry(group, samples[0], def);
  buildShortcut(group, samples, def);
  buildBoostPads(group, samples, def);
  buildScenery(group, samples, def);
  buildSkyline(group, def);

  const itemSpots = [];
  for (const frac of def.itemRows) {
    const s = samples[Math.floor(frac * SAMPLE_COUNT) % SAMPLE_COUNT];
    for (const lane of [-4.2, 0, 4.2]) {
      itemSpots.push({ x: s.x + s.nx * lane, z: s.z + s.nz * lane });
    }
  }
  const cutA = samples[Math.floor(def.cut.from * SAMPLE_COUNT)];
  const cutB = samples[Math.floor(def.cut.to * SAMPLE_COUNT)];
  return {
    group, samples, length, def, itemSpots,
    cut: { ax: cutA.x, az: cutA.z, bx: cutB.x, bz: cutB.z, width: def.cut.width },
    boostPads: def.boostPads.map(f => {
      const s = samples[Math.floor(f * SAMPLE_COUNT) % SAMPLE_COUNT];
      return { x: s.x, z: s.z, tx: s.tx, tz: s.tz };
    }),
  };
}

function buildStartGantry(group, s, def) {
  const gantry = new THREE.Group();
  const postMat = new THREE.MeshStandardMaterial({ color: 0x2a2d38, roughness: 0.6 });
  const postGeo = new THREE.CylinderGeometry(0.45, 0.55, 9, 10);
  for (const side of [-1, 1]) {
    const post = new THREE.Mesh(postGeo, postMat);
    post.position.set(side * (ROAD_HALF_WIDTH + 1.6), 4.5, 0);
    post.castShadow = true;
    gantry.add(post);
  }
  const beam = new THREE.Mesh(
    new THREE.BoxGeometry((ROAD_HALF_WIDTH + 1.6) * 2 + 1, 2.1, 0.7),
    new THREE.MeshStandardMaterial({
      map: bannerTexture('EMBER GP · ' + def.name.toUpperCase(), '#1c1030', '#ffb03a'),
      roughness: 0.55,
    }));
  beam.position.y = 8.6;
  beam.castShadow = true;
  gantry.add(beam);
  // Start lights: three lamps that the race logic recolours.
  gantry.userData.lamps = [];
  const lampGeo = new THREE.SphereGeometry(0.42, 14, 12);
  for (let i = -1; i <= 1; i++) {
    const lamp = new THREE.Mesh(lampGeo,
      new THREE.MeshStandardMaterial({ color: 0x331111, emissive: 0x000000 }));
    lamp.position.set(i * 2.2, 6.9, 0.55);
    gantry.add(lamp);
    gantry.userData.lamps.push(lamp);
  }
  const line = new THREE.Mesh(
    new THREE.PlaneGeometry(ROAD_HALF_WIDTH * 2, 2.6),
    new THREE.MeshStandardMaterial({ map: checkerTexture(), roughness: 0.9 }));
  line.rotation.x = -Math.PI / 2;
  line.position.y = 0.045;
  gantry.add(line);
  gantry.position.set(s.x, 0, s.z);
  gantry.rotation.y = Math.atan2(s.tx, s.tz);
  group.add(gantry);
  group.userData.gantry = gantry;
}

function buildShortcut(group, samples, def) {
  const a = samples[Math.floor(def.cut.from * SAMPLE_COUNT)];
  const b = samples[Math.floor(def.cut.to * SAMPLE_COUNT)];
  const dx = b.x - a.x, dz = b.z - a.z;
  const len = Math.hypot(dx, dz);
  const dirt = new THREE.Mesh(
    new THREE.PlaneGeometry(def.cut.width * 2, len),
    new THREE.MeshStandardMaterial({ color: 0x9a6b3f, roughness: 1 }));
  dirt.rotation.x = -Math.PI / 2;
  dirt.rotation.z = Math.atan2(dx, dz) + Math.PI;
  dirt.position.set((a.x + b.x) / 2, 0.03, (a.z + b.z) / 2);
  dirt.receiveShadow = false;
  group.add(dirt);
  const sign = new THREE.Mesh(
    new THREE.BoxGeometry(4.6, 1.5, 0.25),
    new THREE.MeshStandardMaterial({
      map: bannerTexture('CINDER CUT →', '#5a3a16', '#ffe9b0'), roughness: 0.8,
    }));
  sign.position.set(a.x + a.nx * (ROAD_HALF_WIDTH + 2.4), 1.6, a.z + a.nz * (ROAD_HALF_WIDTH + 2.4));
  sign.rotation.y = Math.atan2(a.tx, a.tz);
  group.add(sign);
}

function buildBoostPads(group, samples, def) {
  const padTex = canvasTexture(128, 128, (g, w, h) => {
    g.fillStyle = '#20102e'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#ffb03a';
    for (let i = 0; i < 3; i++) {
      const y = 18 + i * 38;
      g.beginPath();
      g.moveTo(18, y + 26); g.lineTo(w / 2, y); g.lineTo(w - 18, y + 26);
      g.lineTo(w - 18, y + 40); g.lineTo(w / 2, y + 14); g.lineTo(18, y + 40);
      g.closePath(); g.fill();
    }
  });
  for (const frac of def.boostPads) {
    const s = samples[Math.floor(frac * SAMPLE_COUNT) % SAMPLE_COUNT];
    const pad = new THREE.Mesh(
      new THREE.PlaneGeometry(6.4, 7),
      new THREE.MeshStandardMaterial({
        map: padTex, emissive: 0xff8c1a, emissiveIntensity: 0.55, roughness: 0.5,
      }));
    pad.rotation.x = -Math.PI / 2;
    pad.rotation.z = Math.atan2(s.tx, s.tz) + Math.PI;
    pad.position.set(s.x, 0.05, s.z);
    group.add(pad);
  }
}

function buildScenery(group, samples, def) {
  const rand = seededRandom(def.id === 'cinder' ? 42 : 99);
  const dummy = new THREE.Object3D();
  const farFromRoad = (x, z, min) => {
    for (let i = 0; i < SAMPLE_COUNT; i += 6) {
      const s = samples[i];
      if ((s.x - x) ** 2 + (s.z - z) ** 2 < min * min) return false;
    }
    return true;
  };
  // Pine trees: trunk + two cones, instanced.
  const treeCount = 240;
  const trunks = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.28, 0.42, 2.2, 6),
    new THREE.MeshStandardMaterial({ color: def.trunk, roughness: 1 }), treeCount);
  const canopies = new THREE.InstancedMesh(
    new THREE.ConeGeometry(2.1, 5.6, 8),
    new THREE.MeshStandardMaterial({ color: def.tree, roughness: 0.95 }), treeCount);
  let placed = 0, guard = 0;
  while (placed < treeCount && guard++ < 4000) {
    const x = (rand() - 0.5) * 360, z = (rand() - 0.5) * 360;
    if (!farFromRoad(x, z, ROAD_HALF_WIDTH + 6)) continue;
    const scale = 0.8 + rand() * 1.1;
    dummy.position.set(x, 1.1 * scale, z);
    dummy.scale.setScalar(scale);
    dummy.rotation.y = rand() * Math.PI * 2;
    dummy.updateMatrix();
    trunks.setMatrixAt(placed, dummy.matrix);
    dummy.position.y = (2.2 + 2.6) * scale;
    dummy.updateMatrix();
    canopies.setMatrixAt(placed, dummy.matrix);
    placed++;
  }
  trunks.count = canopies.count = placed;
  group.add(trunks, canopies);

  // Rocks and trackside lamps.
  const rocks = new THREE.InstancedMesh(
    new THREE.DodecahedronGeometry(1.1, 0),
    new THREE.MeshStandardMaterial({ color: 0x8a8f9c, roughness: 1, flatShading: true }), 70);
  placed = 0; guard = 0;
  while (placed < 70 && guard++ < 2000) {
    const x = (rand() - 0.5) * 320, z = (rand() - 0.5) * 320;
    if (!farFromRoad(x, z, ROAD_HALF_WIDTH + 3.5)) continue;
    dummy.position.set(x, 0.4, z);
    dummy.scale.set(0.6 + rand() * 1.6, 0.5 + rand(), 0.6 + rand() * 1.6);
    dummy.rotation.set(rand(), rand() * 3, rand());
    dummy.updateMatrix();
    rocks.setMatrixAt(placed++, dummy.matrix);
  }
  rocks.count = placed;
  group.add(rocks);

  const lampCount = 36;
  const poles = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.12, 0.16, 6.4, 6),
    new THREE.MeshStandardMaterial({ color: 0x333845, roughness: 0.6 }), lampCount);
  const heads = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.42, 10, 8),
    new THREE.MeshStandardMaterial({ color: 0xfff2cc, emissive: def.accent, emissiveIntensity: 0.9 }),
    lampCount);
  for (let i = 0; i < lampCount; i++) {
    const s = samples[Math.floor((i / lampCount) * SAMPLE_COUNT)];
    const side = i % 2 ? 1 : -1;
    const x = s.x + s.nx * side * (ROAD_HALF_WIDTH + 2.6);
    const z = s.z + s.nz * side * (ROAD_HALF_WIDTH + 2.6);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(1);
    dummy.position.set(x, 3.2, z);
    dummy.updateMatrix();
    poles.setMatrixAt(i, dummy.matrix);
    dummy.position.y = 6.5;
    dummy.updateMatrix();
    heads.setMatrixAt(i, dummy.matrix);
  }
  group.add(poles, heads);

  // Grandstand by the start straight: stepped boxes + crowd dots texture.
  const s0 = samples[8];
  const stand = new THREE.Group();
  const crowdTex = canvasTexture(256, 128, (g, w, h) => {
    g.fillStyle = '#2c2f3d'; g.fillRect(0, 0, w, h);
    const r = seededRandom(5);
    const cols = ['#ff7a1a', '#ffd23c', '#19c2c2', '#ff4d7e', '#f4f4f8', '#3c78ff'];
    for (let i = 0; i < 900; i++) {
      g.fillStyle = cols[Math.floor(r() * cols.length)];
      g.fillRect(r() * w, r() * h, 4, 5);
    }
  });
  for (let row = 0; row < 4; row++) {
    const bench = new THREE.Mesh(
      new THREE.BoxGeometry(30, 1.6, 3),
      new THREE.MeshStandardMaterial({ map: crowdTex, roughness: 0.9 }));
    bench.position.set(0, 1 + row * 1.7, -row * 2.6);
    stand.add(bench);
  }
  const roof = new THREE.Mesh(
    new THREE.BoxGeometry(32, 0.4, 12),
    new THREE.MeshStandardMaterial({ color: def.accent, roughness: 0.6 }));
  roof.position.set(0, 9.4, -4);
  roof.rotation.x = 0.16;
  stand.add(roof);
  stand.position.set(
    s0.x + s0.nx * (ROAD_HALF_WIDTH + 13), 0,
    s0.z + s0.nz * (ROAD_HALF_WIDTH + 13));
  stand.rotation.y = Math.atan2(s0.tx, s0.tz) + Math.PI;
  group.add(stand);
}

function buildSkyline(group, def) {
  const rand = seededRandom(23);
  const mountains = new THREE.InstancedMesh(
    new THREE.ConeGeometry(46, 52, 6),
    new THREE.MeshStandardMaterial({ color: 0x4a4468, roughness: 1, flatShading: true }), 26);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < 26; i++) {
    const ang = (i / 26) * Math.PI * 2 + rand() * 0.15;
    const r = 265 + rand() * 55;
    dummy.position.set(Math.cos(ang) * r, 12 + rand() * 8, Math.sin(ang) * r);
    dummy.scale.set(1 + rand(), 0.8 + rand() * 0.9, 1 + rand());
    dummy.rotation.y = rand() * Math.PI;
    dummy.updateMatrix();
    mountains.setMatrixAt(i, dummy.matrix);
  }
  group.add(mountains);
  // Puffy low-poly clouds drifting slowly (main loop rotates the ring).
  const clouds = new THREE.Group();
  const cloudMat = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 1, transparent: true, opacity: 0.92, flatShading: true, emissive: 0x8a7a9a, emissiveIntensity: 0.35,
  });
  for (let i = 0; i < 16; i++) {
    const cloud = new THREE.Group();
    const puffs = 3 + Math.floor(rand() * 3);
    for (let p = 0; p < puffs; p++) {
      const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(3.4 + rand() * 3, 0), cloudMat);
      puff.position.set(p * 4.4 - puffs * 2, rand() * 1.6, rand() * 3);
      puff.scale.y = 0.55;
      cloud.add(puff);
    }
    const ang = rand() * Math.PI * 2, r = 90 + rand() * 170;
    cloud.position.set(Math.cos(ang) * r, 46 + rand() * 26, Math.sin(ang) * r);
    clouds.add(cloud);
  }
  group.add(clouds);
  group.userData.clouds = clouds;
}

// Nearest centreline sample near a hint index, plus lateral offset.
// The window search keeps this O(1) per kart per frame.
export function trackQuery(track, x, z, hint) {
  const samples = track.samples;
  const n = samples.length;
  let best = hint, bestD = Infinity;
  for (let o = -46; o <= 46; o++) {
    const i = ((hint + o) % n + n) % n;
    const dx = x - samples[i].x, dz = z - samples[i].z;
    const d = dx * dx + dz * dz;
    if (d < bestD) { bestD = d; best = i; }
  }
  const s = samples[best];
  const lateral = (x - s.x) * s.nx + (z - s.z) * s.nz;
  return { index: best, lateral, sample: s };
}

export function distanceToCut(track, x, z) {
  const { ax, az, bx, bz } = track.cut;
  const dx = bx - ax, dz = bz - az;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(x - (ax + dx * t), z - (az + dz * t));
}
