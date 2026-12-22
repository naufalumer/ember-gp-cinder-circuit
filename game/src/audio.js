// All sound is synthesized with WebAudio: engine, drift squeal, item
// jingles and a little two-oscillator race tune. Zero audio files.

export class KartAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.musicTimer = 0;
    this.noteIndex = 0;
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(this.ctx.destination);
    // Engine: sawtooth + sub sine through a lowpass, pitch follows speed.
    this.engineOsc = this.ctx.createOscillator();
    this.engineOsc.type = 'sawtooth';
    this.engineSub = this.ctx.createOscillator();
    this.engineSub.type = 'sine';
    this.engineFilter = this.ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 900;
    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineOsc.connect(this.engineFilter);
    this.engineSub.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.master);
    this.engineOsc.start();
    this.engineSub.start();
  }

  setEngine(speedRatio, boosting, drifting) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const base = 55 + speedRatio * 165 + (boosting ? 35 : 0);
    this.engineOsc.frequency.setTargetAtTime(base, t, 0.05);
    this.engineSub.frequency.setTargetAtTime(base * 0.5, t, 0.05);
    this.engineFilter.frequency.setTargetAtTime(600 + speedRatio * 1600, t, 0.08);
    this.engineGain.gain.setTargetAtTime(this.muted ? 0 : 0.055, t, 0.1);
    if (drifting && Math.random() < 0.3) this.tone(1400 + Math.random() * 500, 0.05, 'sine', 0.012);
  }

  tone(freq, dur, type = 'square', vol = 0.06, slideTo = null, delay = 0) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  noise(dur, vol = 0.08, freq = 800) {
    if (!this.ctx || this.muted) return;
    const len = Math.floor(this.ctx.sampleRate * dur);
    const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = freq;
    const gain = this.ctx.createGain();
    gain.gain.value = vol;
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    src.start();
  }

  countBeep(final) {
    this.tone(final ? 880 : 440, final ? 0.45 : 0.16, 'square', 0.09);
  }

  pickup() {
    this.tone(660, 0.09, 'square', 0.05);
    this.tone(990, 0.12, 'square', 0.05, null, 0.08);
  }

  rouletteTick() { this.tone(1200, 0.03, 'square', 0.02); }

  boost() {
    this.noise(0.5, 0.1, 1400);
    this.tone(300, 0.45, 'sawtooth', 0.04, 900);
  }

  hit() {
    this.noise(0.3, 0.14, 300);
    this.tone(220, 0.35, 'square', 0.07, 70);
  }

  shieldPop() { this.tone(520, 0.25, 'sine', 0.08, 1180); }

  lap() {
    this.tone(784, 0.12, 'square', 0.06);
    this.tone(1047, 0.2, 'square', 0.06, null, 0.12);
  }

  finishFanfare() {
    [523, 659, 784, 1047, 784, 1047].forEach((f, i) =>
      this.tone(f, 0.28, 'square', 0.07, null, i * 0.16));
  }

  // A bouncy pentatonic loop, quiet under the engine.
  updateMusic(dt, racing) {
    if (!this.ctx || this.muted || !racing) return;
    this.musicTimer -= dt;
    if (this.musicTimer > 0) return;
    this.musicTimer = 0.21;
    const scale = [262, 294, 330, 392, 440, 523, 587, 659];
    const pattern = [0, 2, 4, 2, 5, 4, 2, 1, 0, 2, 4, 7, 5, 4, 2, 1];
    const note = scale[pattern[this.noteIndex % pattern.length]];
    this.noteIndex++;
    this.tone(note, 0.18, 'triangle', 0.028);
    if (this.noteIndex % 8 === 0) this.tone(note / 2, 0.4, 'sine', 0.04);
  }
}
