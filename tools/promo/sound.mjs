// Звук трейлера — синтез с нуля, без сэмплов: по cues.json (что и когда звучит) и по мотору героя в кабине.
// Зал — свёртка с импульсом, как в студии; в конце — шина: компрессор и мягкий ограничитель.
//   node tools/promo/sound.mjs <папка с cues.json> → promo.wav рядом
// Всё из seed: один и тот же звук при каждом запуске. Тон мотора — тот же счёт, что в игре (engine/sound/motor.ts).
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { toneOf } from '../../engine/sound/motor.ts';

const RATE = 48000;
const dir = resolve(process.argv[2] ?? 'promo-out');
const { fps, duration, cues, engine } = JSON.parse(readFileSync(join(dir, 'cues.json'), 'utf8'));
const LEN = Math.ceil((duration + 1) * RATE);

// две дорожки: сухая и в зал (реверберация), у каждой — левый и правый канал
const dry = [new Float32Array(LEN), new Float32Array(LEN)];
const wet = [new Float32Array(LEN), new Float32Array(LEN)];

// ── мелочи ──
let seed = 0x5eed;
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const noise = () => rnd() * 2 - 1;
const TAU = Math.PI * 2;
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
const saw = (ph) => 2 * (ph - Math.floor(ph + 0.5));

/** Положить звук: fn(i, t) → сэмпл, длиной dur секунд с момента at; pan −1…1, send — доля в зал */
function put(at, dur, fn, { gain = 1, pan = 0, send = 0.2 } = {}) {
  const start = Math.floor(at * RATE), n = Math.floor(dur * RATE);
  const panAt = typeof pan === 'function' ? pan : () => pan;
  for (let i = 0; i < n; i++) {
    const k = start + i;
    if (k < 0 || k >= LEN) continue;
    const v = fn(i, i / RATE) * gain;
    const p = panAt(i / RATE), l = Math.cos((p + 1) * Math.PI / 4), r = Math.sin((p + 1) * Math.PI / 4);
    dry[0][k] += v * l * (1 - send * 0.5); dry[1][k] += v * r * (1 - send * 0.5);
    wet[0][k] += v * l * send; wet[1][k] += v * r * send;
  }
}

/** Фильтр-бикуад (RBJ), частоту можно менять на ходу */
function biquad(type, q = 0.7) {
  let b0 = 1, b1 = 0, b2 = 0, a1 = 0, a2 = 0, x1 = 0, x2 = 0, y1 = 0, y2 = 0, last = -1;
  return (x, f) => {
    if (Math.abs(f - last) > 1) {
      last = f;
      const w = TAU * Math.min(f, RATE * 0.45) / RATE, cs = Math.cos(w), al = Math.sin(w) / (2 * q), a0 = 1 + al;
      if (type === 'lp') { b0 = (1 - cs) / 2 / a0; b1 = (1 - cs) / a0; b2 = b0; }
      else if (type === 'hp') { b0 = (1 + cs) / 2 / a0; b1 = -(1 + cs) / a0; b2 = b0; }
      else { b0 = al / a0; b1 = 0; b2 = -al / a0; } // bp
      a1 = -2 * cs / a0; a2 = (1 - al) / a0;
    }
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    return y;
  };
}
const env = (t, attack, decay) => (t < attack ? t / attack : Math.exp(-(t - attack) / decay));

// ── инструменты ──
const kit = {
  /** гул под холодным началом: низкая квинта, медленно открывается */
  drone(at, { dur = 10, gain = 1 }) {
    const lp = biquad('lp'), air = biquad('bp', 2);
    put(at, dur + 2, (i, t) => {
      const open = Math.min(1, t / dur);
      const v = (saw(hz(26) * t) + saw(hz(26) * 1.004 * t) + 0.7 * saw(hz(33) * t)) * 0.3;
      const fade = Math.min(1, t / 2) * Math.min(1, Math.max(0, (dur + 1.5 - t) / 1.5));
      return (lp(v, 90 + 500 * open * open) + air(noise(), 600 + 400 * Math.sin(t * 0.7)) * 0.15) * fade;
    }, { gain: 0.5 * gain, send: 0.4 });
  },
  /** щелчок-«сенсор» */
  tick(at, { gain = 1 }) {
    const hp = biquad('hp');
    put(at, 0.12, (i, t) => (hp(noise(), 3000) * Math.exp(-t / 0.004) + Math.sin(TAU * 2200 * t) * Math.exp(-t / 0.025) * 0.5), { gain: 0.35 * gain, pan: (rnd() - 0.5) * 0.6, send: 0.3 });
  },
  /** свист мимо камеры */
  whoosh(at, { gain = 1, dur = 0.7 }) {
    const bp = biquad('bp', 1.2);
    put(at - dur * 0.7, dur, (i, t) => {
      const k = t / dur;
      return bp(noise(), 300 + 4000 * k * k) * Math.sin(Math.PI * k) ** 2;
    }, { gain: 0.6 * gain, pan: (t) => -0.8 + 1.6 * (t / dur), send: 0.25 });
  },
  /** удар на склейке: низ с падающим тоном, треск, глухое тело и низкий гонг — с длинным хвостом в зале */
  hit(at, { gain = 1 }) {
    const body = biquad('lp'), crack = biquad('hp');
    put(at, 3, (i, t) => {
      const sub = Math.tanh(1.5 * Math.sin(TAU * (34 * t + 40 * (1 - Math.exp(-t * 9)) / 9))) * env(t, 0.002, 0.45);
      const thud = body(noise(), 2800 * Math.exp(-t * 25) + 220) * env(t, 0.001, 0.09);
      const snap = crack(noise(), 2200) * env(t, 0.001, 0.018);
      let gong = 0;
      for (const [f, a] of [[176, 1], [431, 0.6], [863, 0.35], [1291, 0.25], [2207, 0.15]]) gong += Math.sin(TAU * f * t) * a;
      return sub + thud * 0.9 + snap * 0.6 + gong * env(t, 0.002, 1.1) * 0.1;
    }, { gain: 0.85 * gain, send: 0.42 });
  },
  /** глубокий «бум» */
  boom(at, { gain = 1 }) {
    put(at, 3.5, (i, t) => {
      const f = 28 + 40 * Math.exp(-t * 3);
      return Math.tanh(1.6 * Math.sin(TAU * f * t)) * env(t, 0.004, 0.9);
    }, { gain: 0.9 * gain, send: 0.15 });
  },
  /** «браам» — медный рёв трейлеров: расстроенные пилы через перегруз */
  braam(at, { gain = 1 }) {
    const lp = [biquad('lp', 1.2), biquad('lp', 1.2)];
    for (const [side, det] of [[-0.5, 0.996], [0.5, 1.004]]) {
      const f = lp[side < 0 ? 0 : 1];
      put(at, 4, (i, t) => {
        let v = 0;
        for (const m of [38, 50, 57, 62]) v += saw(hz(m) * det * t) + saw(hz(m) * det * 1.003 * t);
        const cut = 160 + 2400 * Math.exp(-t * 1.2) * Math.min(1, t / 0.14);
        const sub = Math.sin(TAU * hz(26) * t) * 0.9;
        return Math.tanh(f(v * 0.35, cut) * 2.4 + sub) * env(t, 0.04, 1.6) * (1 + 0.04 * Math.sin(TAU * 5.5 * t));
      }, { gain: 0.45 * gain, pan: side, send: 0.45 });
    }
  },
  /** нарастание к склейке: шум и тон ползут вверх */
  riser(at, { dur = 2, gain = 1 }) {
    const bp = biquad('bp', 2.5);
    put(at, dur, (i, t) => {
      const k = t / dur;
      const tone = Math.sin(TAU * (200 * t + 300 * t * t / dur)) * 0.25;
      return (bp(noise(), 200 + 7000 * k * k) + tone) * k ** 2.2;
    }, { gain: 0.55 * gain, send: 0.35 });
  },
  /** обратный удар: тарелка задом наперёд */
  reverse(at, { dur = 0.8, gain = 1 }) {
    const hp = biquad('hp');
    put(at, dur, (i, t) => hp(noise(), 2500) * Math.exp((t - dur) / (dur * 0.25)), { gain: 0.5 * gain, send: 0.5 });
  },
  /** струнное остинато шестнадцатыми под роем и финалом: ре минор → си-бемоль → фа → до, отрывисто, как смычком */
  pulse(at, { dur, gain = 1 }) {
    const step = 0.125, chords = [[50, 57, 62], [46, 53, 58], [53, 60, 65], [48, 55, 60]];
    const figure = [0, 0, 2, 0, 1, 0, 2, 1];
    for (let s = 0; s * step < dur - 0.01; s++) {
      const bar = Math.floor(s / 16) % chords.length, m = chords[bar][figure[s % 8]], accent = s % 4 === 0 ? 1 : 0.7;
      const fade = Math.min(1, (s * step) / 1.5);
      for (const [o, side, g] of [[0, -0.45, 1], [-12, 0.45, 0.8]]) {
        const lp = biquad('lp', 1.1), f = hz(m + o);
        put(at + s * step, 0.2, (i, t) => lp(saw(f * t) + saw(f * 1.006 * t) + saw(f * 0.994 * t), 2600 * Math.exp(-t * 14) + 500) * env(t, 0.004, 0.07), { gain: 0.13 * gain * g * accent * fade, pan: side, send: 0.3 });
      }
    }
    // низ: длинная нота на каждый такт
    for (let b = 0; b * 2 < dur - 0.01; b++) {
      const lp = biquad('lp'), f = hz(chords[b % chords.length][0] - 24);
      put(at + b * 2, 2.1, (i, t) => lp(saw(f * t) + saw(f * 1.004 * t), 220) * Math.min(1, t / 0.05) * Math.min(1, (2.1 - t) / 0.2), { gain: 0.32 * gain * Math.min(1, (b * 2) / 1.5 + 0.3), send: 0.15 });
    }
  },
  /** машина роя врезалась */
  crunch(at, { gain = 1 }) {
    const bp = biquad('bp', 1.5);
    put(at, 0.35, (i, t) => bp(noise(), 1400 + 800 * Math.sin(t * 90)) * env(t, 0.001, 0.07) * 1.5, { gain: 0.4 * gain, pan: (rnd() - 0.5) * 1.2, send: 0.25 });
  },
  /** большая авария: удар, скрежет металла, звон и осыпающееся стекло */
  crash(at, { gain = 1 }) {
    kit.boom(at, { gain: 0.8 * gain });
    const lp = biquad('lp'), bp = biquad('bp', 3);
    put(at, 2.2, (i, t) => {
      const body = lp(noise(), 3500 * Math.exp(-t * 2) + 200) * env(t, 0.001, 0.25);
      const scrape = bp(noise(), 900 + 500 * Math.sin(t * 37)) * env(t, 0.02, 0.4) * 0.8;
      const metal = (Math.sin(TAU * 523 * t) + 0.8 * Math.sin(TAU * 1187 * t) + 0.6 * Math.sin(TAU * 2351 * t) + 0.4 * Math.sin(TAU * 3527 * t)) * env(t, 0.001, 0.7) * 0.22;
      return Math.tanh((body + scrape + metal) * 1.6);
    }, { gain: 0.9 * gain, send: 0.35 });
    // стекло: россыпь тонких звонов
    for (let k = 0; k < 40; k++) {
      const t0 = at + 0.02 + rnd() ** 2 * 0.9, f = 3500 + rnd() * 6000, p = rnd() * 2 - 1;
      put(t0, 0.25, (i, t) => Math.sin(TAU * f * t) * Math.exp(-t / 0.03), { gain: 0.12 * gain * (0.4 + rnd()), pan: p, send: 0.5 });
    }
  },
  /** рапид: всё уходит вниз */
  slowmo(at, { dur = 0.8, gain = 1 }) {
    const lp = biquad('lp');
    put(at, dur + 0.6, (i, t) => {
      const f = 420 * Math.exp(-t * 3) + 45;
      return (Math.sin(TAU * f * t) * 0.6 + lp(noise(), 300) * 0.5) * env(t, 0.02, dur * 0.7);
    }, { gain: 0.6 * gain, send: 0.6 });
  },
  /** свист обгоняющей машины: мотор с эффектом Доплера */
  passby(at, { gain = 1 }) {
    const lp = biquad('lp');
    let ph = 0;
    put(at - 0.35, 1.1, (i, t) => {
      const k = t / 1.1, f = 190 - 90 / (1 + Math.exp(-(k - 0.35) * 14));
      ph += f / RATE;
      return lp(saw(ph) + 0.5 * saw(ph * 2.01) + 0.3 * noise(), 900 + 1600 * Math.sin(Math.PI * k)) * Math.sin(Math.PI * k) ** 1.5;
    }, { gain: 0.32 * gain, pan: (t) => -0.9 + 1.4 * (t / 1.1), send: 0.2 });
  },
  /** барабаны и бас под нарезкой, 120 ударов в минуту */
  drums(at, { dur }) {
    const beat = 0.5, steps = Math.floor(dur / (beat / 4));
    const kick = [1, 0, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0];
    const snare = [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1];
    const bass = [38, 38, 0, 38, 41, 0, 38, 0, 36, 36, 0, 36, 43, 0, 41, 0];
    for (let s = 0; s < steps; s++) {
      const t0 = at + s * beat / 4, p = s % 16, bar = Math.floor(s / 16);
      if (kick[p]) put(t0, 0.5, (i, t) => Math.tanh(2 * Math.sin(TAU * (48 * t + 90 * (1 - Math.exp(-t * 30)) / 30))) * env(t, 0.001, 0.18), { gain: 0.85, send: 0.05 });
      if (snare[p]) { const bp = biquad('bp', 0.8); put(t0, 0.4, (i, t) => (bp(noise(), 1800) * 1.4 + Math.sin(TAU * (190 - 40 * t) * t) * 0.7) * env(t, 0.001, 0.11), { gain: 0.65, send: 0.45 }); }
      const hp = biquad('hp');
      put(t0, 0.08, (i, t) => hp(noise(), 8000) * env(t, 0.001, p % 2 ? 0.012 : 0.03), { gain: p % 4 === 2 ? 0.26 : 0.14, pan: 0.35, send: 0.1 });
      // в конце каждого второго такта — дробь томов
      if (bar % 2 === 1 && p >= 12) put(t0, 0.3, (i, t) => Math.sin(TAU * (140 - (p - 12) * 18) * t) * env(t, 0.001, 0.12), { gain: 0.5, pan: (p - 13.5) / 2, send: 0.2 });
      if (bass[p]) { const lp = biquad('lp', 1.5); put(t0, 0.24, (i, t) => lp(saw(hz(bass[p]) * t) + saw(hz(bass[p] - 12) * t), 900 * Math.exp(-t * 8) + 150) * env(t, 0.003, 0.2), { gain: 0.5, send: 0.05 }); }
    }
  },
  /** тишина посреди рёва: музыкальная шкатулка вальсом, птицы, мотор минивэна мурлычет */
  calm(at, { dur }) {
    // вальс до мажор: бас на раз, аккорд на два-три, сверху мелодия шкатулки
    const bar = 60 / 96 * 3, beat = bar / 3;
    const melody = [76, 79, 84, 83, 79, 76, 77, 81, 79, 77, 76, 74];
    const chords = [[48, 64, 67], [53, 65, 69], [55, 65, 71], [48, 64, 67]];
    const box = (t0, m, g, p) => put(t0, 1.6, (i, t) => (Math.sin(TAU * hz(m) * t) + 0.35 * Math.sin(TAU * hz(m) * 4.02 * t) * Math.exp(-t * 9)) * env(t, 0.002, 0.45), { gain: g, pan: p, send: 0.45 });
    for (let k = 0; k * beat < dur - 0.2; k++) {
      const t0 = at + k * beat, c = chords[Math.floor(k / 3) % chords.length];
      if (k % 3 === 0) box(t0, c[0], 0.16, -0.2);
      else { box(t0, c[1], 0.07, 0.2); box(t0, c[2], 0.07, 0.25); }
      box(t0 + 0.01, melody[k % melody.length], 0.13, 0);
    }
    // птицы: короткие трели со свистом вверх-вниз
    for (let k = 0; k < 9; k++) {
      const t0 = at + 0.3 + rnd() * (dur - 0.8), f0 = 2800 + rnd() * 2200, p = rnd() * 1.6 - 0.8, n = 2 + Math.floor(rnd() * 4);
      for (let j = 0; j < n; j++) {
        let ph = 0;
        put(t0 + j * 0.09, 0.08, (i, t) => { ph += (f0 + 1400 * Math.sin(t * 90)) / RATE; return Math.sin(TAU * ph) * Math.sin(Math.PI * t / 0.08); }, { gain: 0.06, pan: p, send: 0.4 });
      }
    }
    // мотор минивэна — тихо, ровно; лёгкий ветерок
    const lp = biquad('lp'), wind = biquad('bp', 0.7);
    put(at, dur, (i, t) => (lp(saw(48 * t) + 0.5 * saw(96.3 * t), 260) * 0.5 + wind(noise(), 500) * 0.25) * Math.min(1, t / 0.3) * Math.min(1, (dur - t) / 0.1), { gain: 0.18, send: 0.1 });
  },
  /** скрежет пластинки: тишину обрывают */
  scratch(at, { gain = 1 }) {
    const bp = biquad('bp', 3);
    put(at, 0.42, (i, t) => {
      const sweep = 900 + 2400 * Math.abs(Math.sin(t * 22)) * (1 - t / 0.42);
      return Math.tanh(bp(noise(), sweep) * 3) * Math.min(1, t / 0.01) * (t < 0.36 ? 1 : (0.42 - t) / 0.06);
    }, { gain: 0.7 * gain, send: 0.1 });
  },
  /** зрение машины: глухой низкий фон под терминалом — без писка, чтобы не спорить с сердцем */
  vision(at, { dur }) {
    const lp = biquad('lp'), bp = biquad('bp', 3);
    put(at, dur, (i, t) => {
      const room = lp(noise(), 140) * 0.9;
      const scan = bp(noise(), 500 + 250 * Math.sin(TAU * 0.6 * t)) * 0.12;
      return (room + scan) * Math.min(1, t / 0.3) * Math.min(1, (dur - t) / 0.3);
    }, { gain: 0.35, send: 0.15 });
  },
  /** волна по нейронам: искристый взлёт вверх и россыпь щелчков-синапсов */
  synapse(at, { gain = 1 }) {
    const bp = biquad('bp', 4);
    put(at, 0.6, (i, t) => bp(noise(), 400 + 5200 * (t / 0.6) ** 1.5) * Math.sin(Math.PI * Math.min(1, t / 0.6)) ** 2, { gain: 0.32 * gain, pan: (t) => -0.7 + 1.4 * (t / 0.6), send: 0.4 });
    for (let k = 0; k < 9; k++) {
      const d = 0.05 + k * 0.055 + rnd() * 0.02, f = 2400 + rnd() * 3200;
      put(at + d, 0.04, (i, t) => Math.sin(TAU * f * t) * Math.exp(-t / 0.008), { gain: 0.08 * gain, pan: -0.8 + 1.6 * (k / 8), send: 0.45 });
    }
  },
  /**
   * удар сердца: «тук-ТУК». Низ с падающим тоном (его чувствуешь), глухой стук 160 Гц и щелчок (их слышно даже
   * в динамике ноутбука), всё через перегруз — появляются обертоны. Второй удар тише и ниже
   */
  heart(at, { gain = 1 }) {
    for (const [d, g, f0] of [[0, 1, 50], [0.27, 0.74, 44]]) {
      const knock = biquad('bp', 1.4), click = biquad('lp', 0.7);
      put(at + d, 0.9, (i, t) => {
        const sub = Math.sin(TAU * (f0 * t + 90 * (1 - Math.exp(-t * 32)) / 32)) * env(t, 0.003, 0.2);
        const body = knock(noise(), 160) * env(t, 0.001, 0.05) * 1.8;
        const tap = click(noise(), 1800) * Math.exp(-t / 0.004) * 0.7;
        return Math.tanh((sub * 1.5 + body + tap) * 1.8);
      }, { gain: 1.25 * gain * g, send: 0.22 });
    }
  },
  /** низ проваливается: синус с 90 до 26 Гц — пол уходит из-под ног */
  subdrop(at, { gain = 1, dur = 1.4 }) {
    put(at, dur, (i, t) => {
      const k = t / dur;
      return Math.tanh(1.8 * Math.sin(TAU * (90 * t - 64 * dur * (k * k) / 2))) * Math.min(1, t / 0.01) * (1 - k) ** 1.5;
    }, { gain: 0.9 * gain, send: 0.1 });
  },
  /** вдох перед ударом: тарелка и аккорд задом наперёд, обрываются ровно на at */
  swell(at, { dur = 1.2, gain = 1 }) {
    const hp = biquad('hp'), lp = biquad('lp');
    put(at - dur, dur, (i, t) => {
      const k = t / dur, rise = Math.exp((k - 1) * 4.5);
      let tone = 0;
      for (const m of [50, 57, 62, 65]) tone += Math.sin(TAU * hz(m) * t);
      return (hp(noise(), 1800 + 5000 * k) * 0.8 + lp(tone * 0.25, 300 + 3000 * k)) * rise;
    }, { gain: 0.55 * gain, send: 0.55 });
  },
  /** тёмная нота рояля в низу: молоточек, гудящие струны с неровными обертонами, долгий хвост */
  piano(at, { gain = 1, pitch = 26 }) {
    for (const [m, g] of [[pitch, 1], [pitch + 12, 0.55], [pitch + 19, 0.18]]) {
      const f0 = hz(m), parts = Array.from({ length: 10 }, (_, n) => ({ f: (n + 1) * f0 * Math.sqrt(1 + 0.0004 * (n + 1) ** 2), a: 1 / (n + 1) ** 1.1, d: 2.8 / (1 + n * 0.45) }));
      put(at, 4.5, (i, t) => {
        let v = 0;
        for (const p of parts) v += Math.sin(TAU * p.f * t) * p.a * Math.exp(-t / p.d);
        return v * Math.min(1, t / 0.004) * 0.35;
      }, { gain: 0.75 * gain * g, send: 0.5 });
    }
    const lp = biquad('lp');
    put(at, 0.05, (i, t) => lp(noise(), 900) * Math.exp(-t / 0.01), { gain: 0.3 * gain, send: 0.3 });
  },
  /** струны дрожат тремоло: тесное созвучие (полутон — тревога), растёт к концу */
  tension(at, { dur = 6, gain = 1 }) {
    for (const [side, det] of [[-0.6, 0.997], [0.6, 1.003]]) {
      const lp = biquad('lp', 0.9), phs = [38, 45, 50, 51, 57].map(() => rnd());
      put(at, dur + 0.3, (i, t) => {
        const k = Math.min(1, t / dur);
        let v = 0;
        [38, 45, 50, 51, 57].forEach((m, n) => { v += saw(hz(m) * det * (1 + 0.002 * Math.sin(t * 5 + n)) * t + phs[n]); });
        const trem = 0.55 + 0.45 * Math.abs(Math.sin(TAU * (9 + 3 * k) * t + side));
        const out = t > dur ? Math.max(0, 1 - (t - dur) / 0.3) : 1;
        return lp(v * 0.2, 250 + 2600 * k * k) * trem * (0.08 + 0.92 * k ** 2.2) * Math.min(1, t / 0.8) * out;
      }, { gain: 0.42 * gain, pan: side, send: 0.45 });
    }
  },
  /** кинескоп включается: глухой удар, писк строчной развёртки, треск разряда */
  boot(at, { gain = 1 }) {
    const lp = biquad('lp'), hp = biquad('hp');
    put(at, 0.5, (i, t) => lp(noise(), 180) * env(t, 0.003, 0.08) * 2.2 + Math.sin(TAU * 48 * t) * env(t, 0.005, 0.12), { gain: 0.6 * gain, send: 0.2 });
    put(at, 1.0, (i, t) => Math.sin(TAU * (220 + 900 * Math.min(1, t / 0.6)) * t) * 0.12 * Math.min(1, t / 0.05) * Math.min(1, (1 - t) / 0.2), { gain: 0.25 * gain, send: 0.3 });
    put(at + 0.72, 0.35, (i, t) => hp(noise(), 2500) * env(t, 0.002, 0.05), { gain: 0.5 * gain, send: 0.2 });
  },
  /** кинескоп гаснет: звук падает вниз и щелчок */
  crtoff(at, { gain = 1 }) {
    put(at, 0.4, (i, t) => {
      const f = 1800 * Math.exp(-t * 9) + 60;
      return (Math.sin(TAU * f * t) * 0.6 + noise() * 0.2) * Math.min(1, (0.4 - t) / 0.1);
    }, { gain: 0.35 * gain, send: 0.25 });
  },
  /** терминал печатает строку: частые писки */
  type(at, { dur = 0.3 }) {
    for (let k = 0; k * (1 / 48) < dur; k++) {
      const f = 1400 + Math.floor(rnd() * 5) * 220;
      put(at + k / 48, 0.012, (i, t) => (Math.sin(TAU * f * t) > 0 ? 1 : -1) * (1 - t / 0.012), { gain: 0.05, pan: 0.3 - rnd() * 0.6, send: 0.1 });
    }
  },
  /** рамка захватила цель */
  lock(at, { gain = 1 }) {
    for (const [d, f] of [[0, 1760], [0.07, 2640]]) put(at + d, 0.06, (i, t) => Math.sin(TAU * f * t) * (1 - t / 0.06), { gain: 0.12 * gain, send: 0.2 });
  },
  /** помеха: картинка рвётся */
  glitch(at, { gain = 1 }) {
    let hold = 0;
    put(at, 0.32, (i, t) => { if (i % 40 === 0) hold = noise(); return Math.round(hold * 4) / 4 * (1 - t / 0.32); }, { gain: 0.35 * gain, send: 0.05 });
  },
  /** щелчок плитки табло */
  flap(at, { gain = 1 }) {
    const bp = biquad('bp', 2), lp = biquad('lp');
    put(at, 0.06, (i, t) => bp(noise(), 2600) * Math.exp(-t / 0.006) * 1.4 + lp(noise(), 400) * Math.exp(-t / 0.012), { gain: 0.22 * gain, pan: (rnd() - 0.5) * 0.8, send: 0.25 });
  },
  /** финальный аккорд под логотип */
  stinger(at, { gain = 1 }) {
    kit.braam(at, { gain: 1.1 * gain });
    kit.hit(at, { gain: 0.9 * gain });
    kit.piano(at, { pitch: 26, gain: 1.1 * gain });
    const lp = biquad('lp');
    put(at, 6.5, (i, t) => {
      let v = 0;
      for (const m of [38, 45, 50, 53, 57, 62]) v += Math.sin(TAU * hz(m) * t) + 0.3 * saw(hz(m) * 1.002 * t);
      return lp(v * 0.18, 2400 * Math.exp(-t * 0.6) + 300) * env(t, 0.01, 2.2) * Math.min(1, Math.max(0, (6.4 - t) / 1.5));
    }, { gain: 0.6 * gain, send: 0.55 });
  },
  /** неон вспыхивает: треск разряда и гул трансформатора 100 Гц */
  neon(at, { dur = 0.1, gain = 1 }) {
    const bp = biquad('bp', 3), hp = biquad('hp');
    put(at, dur + 0.15, (i, t) => {
      const on = Math.min(1, t / 0.004) * Math.min(1, Math.max(0, (dur - t) / 0.08 + 1));
      let hum = 0;
      for (const [h, a] of [[100, 1], [200, 0.5], [300, 0.35], [500, 0.2]]) hum += a * Math.sin(TAU * h * t);
      const zap = hp(noise(), 2500) * Math.exp(-t / 0.012) * 1.6;
      return (bp(Math.tanh(hum * 2), 900) * 0.8 + zap + 0.06 * noise()) * on;
    }, { gain: 0.3 * gain, pan: 0, send: 0.2 });
  },
  /** звон под адресом сайта */
  ping(at, { gain = 1 }) {
    for (const [d, p] of [[0, 0], [0.25, -0.6], [0.5, 0.6]]) {
      put(at + d, 2.5, (i, t) => (Math.sin(TAU * 1760 * t) + 0.4 * Math.sin(TAU * 2637 * t)) * env(t, 0.002, 0.6), { gain: 0.22 * gain * (1 - d), pan: p, send: 0.5 });
    }
  },
};

for (const c of cues) {
  const play = kit[c.kind];
  if (!play) { console.warn('нет звука для', c.kind); continue; }
  play(c.t, c);
}

// ── мотор героя: тон по кадрам, плавно между ними ──
{
  const lp = biquad('lp', 1.4);
  let ph = 0, level = 0;
  const at = (k) => engine[Math.max(0, Math.min(engine.length - 1, k))];
  for (let k = 0; k < LEN; k++) {
    const f = (k / RATE) * fps, i = Math.floor(f), a = at(i), b = at(i + 1) ?? a, u = f - i;
    const on = a ? 1 : 0;
    level += (on - level) * 0.002; // без щелчка на склейке
    if (level < 1e-4 && !a) continue;
    const s = a && b ? { speed: a.speed + (b.speed - a.speed) * u, gas: a.gas + (b.gas - a.gas) * u, hill: a.hill, air: a.air, slow: a.slow } : a ?? b;
    if (!s) continue;
    const tone = toneOf(s.speed, s.gas, s.hill, s.air);
    const slow = s.slow > 0.5 ? 0.6 : 1;
    ph += (tone.freq * slow) / RATE;
    const v = lp(saw(ph) + 0.6 * saw(ph * 2.003) + 0.5 * Math.sin(TAU * ph * 0.5) + 0.08 * noise(), tone.cutoff * slow * 1.5);
    const g = v * tone.gain * 0.22 * level;
    dry[0][k] += g; dry[1][k] += g;
    wet[0][k] += g * 0.05; wet[1][k] += g * 0.05;
  }
}

// ── зал: свёртка с импульсом. Импульс — как у настоящего зала: пауза, ранние отражения от стен,
//    потом густой хвост, который глохнет и темнеет (верха гаснут быстрее) ──
function impulse(seconds, salt) {
  const n = Math.floor(seconds * RATE), ir = new Float64Array(n), pre = Math.floor(0.02 * RATE);
  let s = salt;
  const r = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 * 2 - 1; };
  for (let k = 0; k < 14; k++) ir[pre + Math.floor((0.004 + r() * r() * 0.07 + 0.03) * RATE)] += r() * 0.5;
  let lp = 0;
  for (let i = pre; i < n; i++) {
    const t = (i - pre) / RATE, cut = 9000 * Math.exp(-t * 1.1) + 1200, a = 1 - Math.exp(-TAU * cut / RATE);
    lp += a * (r() - lp);
    ir[i] += lp * Math.exp(-6.9 * t / 2.9) * Math.min(1, t / 0.05);
  }
  let e = 0;
  for (const v of ir) e += v * v;
  const g = 1 / Math.sqrt(e);
  return ir.map((v) => v * g);
}
/** Быстрое преобразование Фурье на месте (основание 2) */
function fft(re, im, inverse) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (TAU / len) * (inverse ? 1 : -1), wr = Math.cos(ang), wi = Math.sin(ang), half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let j = 0; j < half; j++) {
        const a = i + j, b = a + half;
        const vr = re[b] * cr - im[b] * ci, vi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - vr; im[b] = im[a] - vi; re[a] += vr; im[a] += vi;
        const nc = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nc;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}
/** Свёртка кусками (перекрытие со сложением): весь звук через импульс зала */
function convolve(input, ir) {
  const B = 1 << 18, N = B * 2, out = new Float32Array(LEN);
  const hr = new Float64Array(N), hi = new Float64Array(N);
  hr.set(ir.subarray(0, Math.min(ir.length, B)));
  fft(hr, hi, false);
  const xr = new Float64Array(N), xi = new Float64Array(N);
  for (let at = 0; at < LEN; at += B) {
    xr.fill(0); xi.fill(0);
    for (let i = 0; i < B && at + i < LEN; i++) xr[i] = input[at + i];
    fft(xr, xi, false);
    for (let i = 0; i < N; i++) { const r = xr[i] * hr[i] - xi[i] * hi[i]; xi[i] = xr[i] * hi[i] + xi[i] * hr[i]; xr[i] = r; }
    fft(xr, xi, true);
    for (let i = 0; i < N && at + i < LEN; i++) out[at + i] += xr[i];
  }
  return out;
}
const hall = [convolve(wet[0], impulse(3.2, 11)), convolve(wet[1], impulse(3.2, 97))];

// ── сведение: сухое + зал → шина: компрессор «склеивает» звук, мягкий ограничитель срезает пики ──
const mix = [new Float32Array(LEN), new Float32Array(LEN)];
for (let ch = 0; ch < 2; ch++) for (let k = 0; k < LEN; k++) mix[ch][k] = dry[ch][k] + hall[ch][k] * 0.9;
{
  let level = 0, gainDb = 0;
  const att = Math.exp(-1 / (0.01 * RATE)), rel = Math.exp(-1 / (0.18 * RATE)), threshold = -14, ratio = 3;
  let ref = 0;
  for (let k = 0; k < LEN; k++) ref = Math.max(ref, Math.abs(mix[0][k]), Math.abs(mix[1][k]));
  for (let k = 0; k < LEN; k++) {
    const x = Math.max(Math.abs(mix[0][k]), Math.abs(mix[1][k])) / ref;
    level = x > level ? att * level + (1 - att) * x : rel * level + (1 - rel) * x;
    const db = 20 * Math.log10(level + 1e-9), over = Math.max(0, db - threshold);
    gainDb = -over * (1 - 1 / ratio);
    const g = 10 ** (gainDb / 20);
    mix[0][k] *= g; mix[1][k] *= g;
  }
}
let peak = 0;
for (let ch = 0; ch < 2; ch++) for (let k = 0; k < LEN; k++) peak = Math.max(peak, Math.abs(mix[ch][k]));
for (let ch = 0; ch < 2; ch++) for (let k = 0; k < LEN; k++) { mix[ch][k] = Math.tanh(mix[ch][k] / peak * 1.6) / Math.tanh(1.6); }
peak = 1;
const norm = 0.89 / peak; // −1 дБ
const fadeOut = Math.floor(0.5 * RATE);
const pcm = Buffer.alloc(LEN * 4);
for (let k = 0; k < LEN; k++) {
  const tail = Math.min(1, (LEN - k) / fadeOut);
  for (let ch = 0; ch < 2; ch++) pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, mix[ch][k] * norm * tail)) * 32767), k * 4 + ch * 2);
}
const head = Buffer.alloc(44);
head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.length, 4); head.write('WAVE', 8);
head.write('fmt ', 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(2, 22);
head.writeUInt32LE(RATE, 24); head.writeUInt32LE(RATE * 4, 28); head.writeUInt16LE(4, 32); head.writeUInt16LE(16, 34);
head.write('data', 36); head.writeUInt32LE(pcm.length, 40);
writeFileSync(join(dir, 'promo.wav'), Buffer.concat([head, pcm]));
const rms = (a) => Math.sqrt(a.reduce((m, v) => m + v * v, 0) / a.length);
console.log('звук готов:', join(dir, 'promo.wav'), `зал к сухому: ${(20 * Math.log10(rms(hall[0]) * 0.9 / rms(dry[0]))).toFixed(1)} дБ`);
