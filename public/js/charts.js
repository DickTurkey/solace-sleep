/**
 * charts.js — Tranquil HiDPI Canvas Charts (Live Biometric Rhythm Wave + Sleep Hypnogram).
 */

export class BiometricWaveChart {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d') : null;
    this.points = [];
    this.maxPoints = 150;
    this.burstFlash = 0;
  }

  push(waveVal, color = '#9d8df1') {
    this.points.push({ v: waveVal, color });
    if (this.points.length > this.maxPoints) this.points.shift();
    if (this.burstFlash > 0) this.burstFlash = Math.max(0, this.burstFlash - 0.08);
    this.draw(color);
  }

  flashBurst() {
    this.burstFlash = 1.0;
  }

  clear() {
    this.points = [];
    this.draw('#9d8df1');
  }

  draw(accent = '#9d8df1') {
    if (!this.canvas || !this.ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;

    const w = Math.round(rect.width * dpr);
    const h = Math.round(rect.height * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    const ctx = this.ctx;
    ctx.save();
    ctx.scale(dpr, dpr);
    const W = rect.width;
    const H = rect.height;

    ctx.clearRect(0, 0, W, H);

    // Subtle horizon center guideline
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, H / 2);
    ctx.lineTo(W, H / 2);
    ctx.stroke();

    if (this.points.length < 2) {
      // Gentle resting sine idle line
      ctx.strokeStyle = 'rgba(157, 141, 241, 0.25)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      for (let x = 0; x <= W; x += 6) {
        const y = H / 2 + Math.sin((x / W) * Math.PI * 4) * 5;
        x === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
      return;
    }

    // Soft glowing area fill under wave
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, `${accent}44`);
    grad.addColorStop(1, `${accent}00`);

    ctx.beginPath();
    const step = W / (this.maxPoints - 1);
    const startX = W - (this.points.length - 1) * step;
    this.points.forEach((p, idx) => {
      const x = startX + idx * step;
      const y = H / 2 - p.v * (H * 0.36);
      idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    });
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2.2 + this.burstFlash * 1.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.shadowColor = accent;
    ctx.shadowBlur = 10 + this.burstFlash * 14;
    ctx.stroke();

    ctx.shadowBlur = 0;
    ctx.lineTo(W, H);
    ctx.lineTo(startX, H);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    // Subtle pulse halo when a pink-noise burst fires
    if (this.burstFlash > 0.05) {
      const last = this.points[this.points.length - 1];
      const lx = W;
      const ly = H / 2 - last.v * (H * 0.36);
      ctx.beginPath();
      ctx.arc(lx - 3, ly, 4 + (1 - this.burstFlash) * 14, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(100, 196, 184, ${this.burstFlash * 0.8})`;
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    ctx.restore();
  }
}

export function drawHypnogram(canvas, timeline = []) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 10) return;

  canvas.width = Math.round(rect.width * dpr);
  canvas.height = Math.round(rect.height * dpr);
  ctx.save();
  ctx.scale(dpr, dpr);

  const W = rect.width;
  const H = rect.height;
  ctx.clearRect(0, 0, W, H);

  const padL = 54;
  const padR = 14;
  const padT = 14;
  const padB = 22;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const levels = [
    { label: 'Awake', y: 0.08, color: '#f29263' },
    { label: 'REM', y: 0.34, color: '#b39ddb' },
    { label: 'Light', y: 0.60, color: '#7ea8e8' },
    { label: 'Deep', y: 0.88, color: '#64c4b8' },
  ];

  ctx.font = '500 11px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  levels.forEach((lv) => {
    const py = padT + lv.y * plotH;
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.beginPath();
    ctx.moveTo(padL, py);
    ctx.lineTo(W - padR, py);
    ctx.stroke();
    ctx.fillStyle = 'rgba(216, 224, 248, 0.55)';
    ctx.fillText(lv.label, padL - 8, py);
  });

  if (!timeline || timeline.length < 2) {
    ctx.fillStyle = 'rgba(216, 224, 248, 0.45)';
    ctx.textAlign = 'center';
    ctx.fillText('Run a sleep night or demo preview to see your sleep curve here.', W / 2, H / 2);
    ctx.restore();
    return;
  }

  const maxMin = Math.max(10, timeline[timeline.length - 1].min || 10);
  const phaseToY = (p) => {
    if (p === 'DEEP_SLEEP') return padT + 0.88 * plotH;
    if (p === 'REM_SLEEP') return padT + 0.34 * plotH;
    if (p === 'ASLEEP_LIGHT' || p === 'WAKE_PREHEAT') return padT + 0.60 * plotH;
    return padT + 0.08 * plotH;
  };
  const phaseColor = (p) => {
    if (p === 'DEEP_SLEEP') return '#64c4b8';
    if (p === 'REM_SLEEP') return '#b39ddb';
    if (p === 'ASLEEP_LIGHT') return '#7ea8e8';
    if (p === 'WAKE_PREHEAT' || p === 'SUNRISE_WAKE') return '#ffd166';
    return '#f29263';
  };

  for (let i = 1; i < timeline.length; i++) {
    const prev = timeline[i - 1];
    const cur = timeline[i];
    const x1 = padL + (prev.min / maxMin) * plotW;
    const x2 = padL + (cur.min / maxMin) * plotW;
    const y1 = phaseToY(prev.phase);
    const y2 = phaseToY(cur.phase);
    ctx.strokeStyle = phaseColor(cur.phase);
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  // Time labels
  ctx.fillStyle = 'rgba(216, 224, 248, 0.45)';
  ctx.textAlign = 'left';
  ctx.fillText('Start', padL, H - 8);
  ctx.textAlign = 'center';
  ctx.fillText(`${Math.round(maxMin / 2)}m`, padL + plotW / 2, H - 8);
  ctx.textAlign = 'right';
  ctx.fillText(`${Math.round(maxMin)}m`, W - padR, H - 8);
  ctx.restore();
}
