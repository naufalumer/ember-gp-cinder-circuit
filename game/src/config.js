// Ember GP tuning: tracks, racers, items. Every number the race feels
// comes from here so the handling can be tuned in one place.

export const RACE_LAPS = 3;
export const KART_COUNT = 8;
export const ROAD_HALF_WIDTH = 7.2;
export const SAMPLE_COUNT = 720;

export const TUNING = {
  engineAccel: 26,
  topSpeed: 34,
  boostTopSpeed: 47,
  reverseTopSpeed: 11,
  brakeDecel: 34,
  drag: 0.55,
  offroadTopSpeed: 17,
  steerRate: 2.05,
  driftSteerRate: 2.9,
  grip: 9.5,
  driftGrip: 2.1,
  driftMinSpeed: 13,
  driftChargeTime: 1.15,
  miniTurboTime: 0.85,
  superTurboTime: 1.6,
  spinTime: 1.25,
  kartRadius: 1.15,
};

// Two original circuits. Points are [x, z] control points for a closed
// spline; the first point is the start/finish straight.
export const TRACKS = [
  {
    id: 'cinder',
    name: 'Cinder Circuit',
    tagline: 'Sunset hairpin, ember boost pads, one sneaky dirt cut.',
    sky: [0x2b1a4d, 0xff8c5a],
    fog: 0xe88a63,
    ground: 0x3f7a3a,
    groundAlt: 0x356b31,
    road: 0x59637a,
    kerbA: 0xf2f0e6,
    kerbB: 0xd63c2f,
    accent: 0xffb03a,
    sun: 0xffd9a0,
    sunPos: [-60, 42, -30],
    tree: 0x2e6b34,
    trunk: 0x6b4423,
    points: [
      [0, -78], [34, -74], [58, -56], [64, -28], [50, -6], [58, 16],
      [76, 34], [70, 60], [42, 74], [14, 62], [-4, 78], [-34, 76],
      [-52, 52], [-38, 30], [-56, 10], [-70, -14], [-58, -42],
      [-34, -58], [-16, -74],
    ],
    // Dirt shortcut chord across the infield kink (sample fractions).
    cut: { from: 0.545, to: 0.645, width: 5.2 },
    boostPads: [0.16, 0.47, 0.79],
    itemRows: [0.07, 0.30, 0.56, 0.86],
  },
  {
    id: 'frost',
    name: 'Frostbite Loop',
    tagline: 'Blue-hour ice run. Slippery edges, long comet straights.',
    sky: [0x0d1b3e, 0x7fc4e8],
    fog: 0x9fc8e0,
    ground: 0xdfe9f2,
    groundAlt: 0xc9dcee,
    road: 0x64769a,
    kerbA: 0xf4f8ff,
    kerbB: 0x2f7fd6,
    accent: 0x6fe3ff,
    sun: 0xcfe8ff,
    sunPos: [55, 48, -45],
    tree: 0x1f5c50,
    trunk: 0x4a3421,
    points: [
      [0, -84], [40, -80], [72, -58], [78, -24], [56, 2], [66, 30],
      [48, 58], [16, 50], [-2, 72], [-38, 78], [-66, 54], [-58, 20],
      [-78, -6], [-70, -44], [-40, -64], [-18, -80],
    ],
    cut: { from: 0.38, to: 0.475, width: 5.2 },
    boostPads: [0.12, 0.52, 0.88],
    itemRows: [0.05, 0.34, 0.62, 0.90],
  },
];

// The grid: you plus seven rivals, each a colour and a driving temperament.
export const RACERS = [
  { name: 'YOU', color: 0xff7a1a, skill: 1.0, aggression: 0.5 },
  { name: 'Vex', color: 0x8b3dff, skill: 0.985, aggression: 0.85 },
  { name: 'Mira', color: 0x19c2c2, skill: 0.975, aggression: 0.45 },
  { name: 'Boro', color: 0x37c93c, skill: 0.965, aggression: 0.6 },
  { name: 'Sable', color: 0x22242e, skill: 0.955, aggression: 0.75 },
  { name: 'Piko', color: 0xffd23c, skill: 0.945, aggression: 0.35 },
  { name: 'Runa', color: 0xff4d7e, skill: 0.935, aggression: 0.55 },
  { name: 'Gordo', color: 0x3c78ff, skill: 0.92, aggression: 0.4 },
];

// Items are weighted by race position: leaders get defence, the back of
// the pack gets comebacks. That is the whole rubber-band philosophy.
export const ITEMS = {
  turbo: { label: 'Ember Turbo', icon: '🔥', color: '#ff7a1a' },
  seeker: { label: 'Seeker Spark', icon: '✦', color: '#ffd23c' },
  peel: { label: 'Cinder Peel', icon: '◍', color: '#b8e62e' },
  shield: { label: 'Aegis Bubble', icon: '◎', color: '#6fe3ff' },
  comet: { label: 'Comet', icon: '☄', color: '#ff4dd2' },
};

export function rollItem(position, rand) {
  const table = position <= 2
    ? [['peel', 4], ['shield', 4], ['turbo', 2], ['seeker', 1]]
    : position <= 5
      ? [['turbo', 4], ['seeker', 3], ['shield', 2], ['peel', 2]]
      : [['turbo', 3], ['seeker', 3], ['comet', 3], ['shield', 1]];
  let total = 0;
  for (const [, w] of table) total += w;
  let r = rand() * total;
  for (const [id, w] of table) {
    r -= w;
    if (r <= 0) return id;
  }
  return 'turbo';
}

export function formatRaceTime(seconds) {
  if (!isFinite(seconds) || seconds < 0) return '--:--.-';
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1);
}

export function ordinal(n) {
  return n + (n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th');
}

// Deterministic RNG so staged screenshots and item rolls replay exactly.
export function seededRandom(seed) {
  let a = seed >>> 0 || 1;
  return function next() {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
