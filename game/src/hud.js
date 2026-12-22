// DOM HUD: position, lap, item slot, drift charge, speed, standings,
// minimap and the big centre announcements. Pure presentation.
import { ITEMS, formatRaceTime, ordinal } from './config.js';

const $ = id => document.getElementById(id);

export class Hud {
  constructor() {
    this.el = {
      position: $('hud-position'), lap: $('hud-lap'), time: $('hud-time'),
      best: $('hud-best'), speed: $('hud-speed'), item: $('hud-item'),
      itemLabel: $('hud-item-label'), drift: $('hud-drift-fill'),
      driftWrap: $('hud-drift'), announce: $('hud-announce'),
      standings: $('hud-standings'), wrong: $('hud-wrong'),
      minimap: $('hud-minimap'),
    };
    this.announceUntil = 0;
    this.lastItem = undefined;
    this.mapCtx = this.el.minimap.getContext('2d');
  }

  announce(text, seconds = 1.6, now = performance.now() / 1000) {
    this.el.announce.textContent = text;
    this.el.announce.classList.add('show');
    this.announceUntil = now + seconds;
  }

  update(state, now) {
    const p = state.player;
    this.el.position.innerHTML =
      '<span class="pos-num">' + p.position + '</span><span class="pos-of">/' +
      state.karts.length + '</span>';
    this.el.lap.textContent = 'LAP ' + Math.min(p.lap, state.laps) + '/' + state.laps;
    this.el.time.textContent = formatRaceTime(state.raceTime);
    this.el.best.textContent = 'BEST ' + formatRaceTime(p.bestLap);
    this.el.speed.textContent = Math.round(Math.abs(p.speed) * 3.6) + '';
    const charge = p.drifting ? Math.min(1, p.driftCharge / 2.19) : 0;
    this.el.drift.style.width = (charge * 100).toFixed(0) + '%';
    this.el.driftWrap.classList.toggle('ready', charge >= 0.53);
    this.el.driftWrap.classList.toggle('super', charge >= 1);
    this.el.wrong.classList.toggle('show', !!state.wrongWay);
    if (now > this.announceUntil) this.el.announce.classList.remove('show');

    const shown = p.rouletteTime > 0 ? 'roulette' : p.item;
    if (shown !== this.lastItem) {
      this.lastItem = shown;
      if (shown === 'roulette') {
        this.el.item.textContent = '?';
        this.el.itemLabel.textContent = 'ROLLING…';
        this.el.item.style.borderColor = '#ffd23c';
      } else if (shown) {
        this.el.item.textContent = ITEMS[shown].icon;
        this.el.itemLabel.textContent = ITEMS[shown].label.toUpperCase();
        this.el.item.style.borderColor = ITEMS[shown].color;
        this.el.item.style.color = ITEMS[shown].color;
      } else {
        this.el.item.textContent = '·';
        this.el.itemLabel.textContent = 'NO ITEM';
        this.el.item.style.borderColor = 'rgba(255,255,255,0.35)';
        this.el.item.style.color = '#fff';
      }
    }
    if (shown === 'roulette') {
      const icons = Object.values(ITEMS).map(i => i.icon);
      this.el.item.textContent = icons[Math.floor(now * 14) % icons.length];
    }
    this.drawStandings(state);
    this.drawMinimap(state);
  }

  drawStandings(state) {
    const rows = [...state.karts]
      .sort((a, b) => a.position - b.position)
      .map(k => {
        const gap = k === state.player ? '' :
          ' <span class="gap">' + gapText(state.player, k) + '</span>';
        const cls = k.isPlayer ? ' class="me"' : '';
        const dot = '#' + k.racer.color.toString(16).padStart(6, '0');
        return '<li' + cls + '><span class="dot" style="background:' + dot +
          '"></span>' + k.position + ' ' + k.racer.name + gap + '</li>';
      }).join('');
    if (rows !== this.lastStandings) {
      this.lastStandings = rows;
      this.el.standings.innerHTML = rows;
    }
  }

  drawMinimap(state) {
    const ctx = this.mapCtx;
    const w = this.el.minimap.width, h = this.el.minimap.height;
    ctx.clearRect(0, 0, w, h);
    const { samples, bounds } = state.mapData;
    const sx = x => ((x - bounds.minX) / bounds.w) * (w - 18) + 9;
    const sz = z => ((z - bounds.minZ) / bounds.h) * (h - 18) + 9;
    ctx.beginPath();
    samples.forEach((s, i) => {
      if (i === 0) ctx.moveTo(sx(s.x), sz(s.z));
      else ctx.lineTo(sx(s.x), sz(s.z));
    });
    ctx.closePath();
    ctx.strokeStyle = 'rgba(10,10,20,0.55)';
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.92)';
    ctx.lineWidth = 3.4;
    ctx.stroke();
    for (const k of state.karts) {
      ctx.beginPath();
      ctx.arc(sx(k.x), sz(k.z), k.isPlayer ? 5 : 3.6, 0, Math.PI * 2);
      ctx.fillStyle = '#' + k.racer.color.toString(16).padStart(6, '0');
      ctx.fill();
      ctx.strokeStyle = k.isPlayer ? '#fff' : 'rgba(0,0,0,0.6)';
      ctx.lineWidth = k.isPlayer ? 2 : 1;
      ctx.stroke();
    }
  }
}

function gapText(player, other) {
  const metres = other.progress - player.progress;
  if (Math.abs(metres) < 4) return '';
  return (metres > 0 ? '+' : '') + Math.round(metres) + 'm';
}

export function resultsRows(karts) {
  return [...karts].sort((a, b) => a.position - b.position).map(k => {
    const dot = '#' + k.racer.color.toString(16).padStart(6, '0');
    const time = k.finished ? formatRaceTime(k.finishTime) : 'DNF';
    return '<li' + (k.isPlayer ? ' class="me"' : '') + '><span class="place">' +
      ordinal(k.position) + '</span><span class="dot" style="background:' + dot +
      '"></span><span class="rname">' + k.racer.name + '</span>' +
      '<span class="rtime">' + time + '</span></li>';
  }).join('');
}
