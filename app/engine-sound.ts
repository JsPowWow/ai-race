// Звук мотора в виде из машины (#25): процедурно, Web Audio — без звуковых файлов (по мотивам Раду).
// Мотор — «пила» и квадрат октавой ниже через фильтр, с пульсацией «тук-тук» цилиндров. Чужие машины — такие же
// моторы, только тише и глуше; громкость — по расстоянию, слева/справа — по стороне. Тон и громкость считает
// engine/sound/motor.ts, здесь — только провода. Браузер даёт звук лишь после касания: включается кнопкой.
// Колёса — из одного шума: глухой шорох дороги (низы) и визг в заносе (узкая полоса); авария — короткий глухой удар.
import { debounced } from '@reely/dommy-kit';
import { toneOf, heard, roadOf } from '../engine/sound/motor.ts';
import type { Point } from '../engine/world/track.ts';

/** Один мотор: генераторы → пульсация → фильтр → громкость → сторона */
type Motor = { saw: OscillatorNode; sub: OscillatorNode; beat: OscillatorNode; filter: BiquadFilterNode; gain: GainNode; pan: StereoPannerNode };

/** Колёса: шорох дороги и визг шин — два фильтра над одним шумом */
type Wheels = { hiss: BiquadFilterNode; hissGain: GainNode; screech: BiquadFilterNode; screechGain: GainNode };

/** Что звучит в этом кадре: твоя машина и чужие (трафик, призрак). skid — предел шин (skidOf), crashed — врезалась */
export type Hearing = {
  me: Point & { angle: number; speed: number; gas: number; done: boolean; hill?: number; air?: number; skid?: number; crashed?: boolean };
  others: (Point & { speed: number; loud?: number })[];
};

const VOICES = 4; // чужих моторов одновременно — самые близкие; больше в каше всё равно не разобрать
const GLIDE = 0.06; // секунд на смену тона: без щелчков и без «лесенки» по кадрам
const MASTER = 0.5;

let audio: AudioContext | null = null;
let master: GainNode;
let mine: Motor;
let wheels: Wheels;
let noise: AudioBuffer;
let wasCrashed = false;
const others: Motor[] = [];

function motor(ctx: AudioContext, out: AudioNode): Motor {
  const saw = new OscillatorNode(ctx, { type: 'sawtooth' });
  const sub = new OscillatorNode(ctx, { type: 'square' });
  const subLevel = new GainNode(ctx, { gain: 0.45 });
  // «тук-тук»: громкость качается с частотой вспышек в цилиндрах — так гул становится мотором
  const pulse = new GainNode(ctx, { gain: 0.7 });
  const beat = new OscillatorNode(ctx, { type: 'sine' });
  const depth = new GainNode(ctx, { gain: 0.3 });
  const filter = new BiquadFilterNode(ctx, { type: 'lowpass', Q: 3 });
  const gain = new GainNode(ctx, { gain: 0 });
  const pan = new StereoPannerNode(ctx);
  saw.connect(pulse); sub.connect(subLevel).connect(pulse);
  beat.connect(depth).connect(pulse.gain);
  pulse.connect(filter).connect(gain).connect(pan).connect(out);
  for (const o of [saw, sub, beat]) o.start();
  return { saw, sub, beat, filter, gain, pan };
}

/** Секунда белого шума: из неё шуршат колёса и бьёт удар. Звук не на пути заезда — случайность тут можно */
function whiteNoise(ctx: AudioContext): AudioBuffer {
  const buf = new AudioBuffer({ length: ctx.sampleRate, sampleRate: ctx.sampleRate });
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  return buf;
}

function wheelsOf(ctx: AudioContext, out: AudioNode): Wheels {
  const src = new AudioBufferSourceNode(ctx, { buffer: noise, loop: true });
  const hiss = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 300 });
  const hissGain = new GainNode(ctx, { gain: 0 });
  const screech = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 1000, Q: 14 }); // узкая полоса шума — визг
  const screechGain = new GainNode(ctx, { gain: 0 });
  src.connect(hiss).connect(hissGain).connect(out);
  src.connect(screech).connect(screechGain).connect(out);
  src.start();
  return { hiss, hissGain, screech, screechGain };
}

/** Удар: низкий «бум» падает по тону, сверху — хруст шума; гаснет за полсекунды */
function thud(ctx: AudioContext, out: AudioNode): void {
  const t = ctx.currentTime;
  const boom = new OscillatorNode(ctx, { type: 'sine', frequency: 120 });
  boom.frequency.exponentialRampToValueAtTime(38, t + 0.35);
  const boomGain = new GainNode(ctx, { gain: 0.9 });
  boomGain.gain.setTargetAtTime(0, t + 0.02, 0.12);
  const crunch = new AudioBufferSourceNode(ctx, { buffer: noise });
  const crunchTone = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 1400 });
  const crunchGain = new GainNode(ctx, { gain: 0.5 });
  crunchGain.gain.setTargetAtTime(0, t + 0.01, 0.06);
  boom.connect(boomGain).connect(out);
  crunch.connect(crunchTone).connect(crunchGain).connect(out);
  boom.start(t); boom.stop(t + 0.7);
  crunch.start(t); crunch.stop(t + 0.5);
}

/** Плавно повернуть ручку к значению */
function glide(param: AudioParam, value: number, ctx: AudioContext): void {
  param.setTargetAtTime(value, ctx.currentTime, GLIDE);
}

function tune(m: Motor, ctx: AudioContext, freq: number, cutoff: number, gain: number, pan: number): void {
  glide(m.saw.frequency, freq, ctx);
  glide(m.sub.frequency, freq / 2, ctx);
  glide(m.beat.frequency, freq / 4, ctx);
  glide(m.filter.frequency, cutoff, ctx);
  glide(m.gain.gain, gain, ctx);
  glide(m.pan.pan, pan, ctx);
}

/** Включить звук. Зовётся из нажатия кнопки или клавиши — только тогда браузер его разрешит */
export function wakeSound(): void {
  if (!audio) {
    audio = new AudioContext();
    const squeeze = new DynamicsCompressorNode(audio, { threshold: -18, ratio: 4 }); // много моторов рядом — без хрипа
    master = new GainNode(audio, { gain: MASTER });
    master.connect(squeeze).connect(audio.destination);
    mine = motor(audio, master);
    noise = whiteNoise(audio);
    wheels = wheelsOf(audio, master);
    for (let i = 0; i < VOICES; i++) others.push(motor(audio, master));
  }
  void audio.resume();
}

/** Звук этого кадра. null — тишина (вид сверху, звук выключен) */
export function hearFrame(frame: Hearing | null): void {
  if (!audio) return;
  if (!frame) { sleep(); return; }
  if (audio.state === 'suspended') void audio.resume();
  sleepSoon(); // кадры перестали приходить (ушли с вкладки, свернули окно) — заснём
  const { me } = frame;
  const t = toneOf(me.speed, me.gas, me.hill, me.air);
  tune(mine, audio, t.freq, t.cutoff, me.done ? 0 : t.gain * 0.5, 0);
  const road = roadOf(me.done ? 0 : me.speed, me.done ? 0 : me.skid ?? 0);
  glide(wheels.hiss.frequency, road.hissCutoff, audio);
  glide(wheels.hissGain.gain, road.hiss * 0.35, audio);
  glide(wheels.screech.frequency, road.pitch, audio);
  glide(wheels.screechGain.gain, road.screech * 0.6, audio);
  const crashed = !!me.crashed;
  if (crashed && !wasCrashed) thud(audio, master);
  wasCrashed = crashed;
  const near = frame.others
    .map((o) => ({ o, ear: heard(me, o) }))
    .filter((x) => x.ear.gain > 0)
    .sort((a, b) => b.ear.gain - a.ear.gain);
  others.forEach((m, i) => {
    const x = near[i];
    if (!x) { glide(m.gain.gain, 0, audio!); return; }
    const tone = toneOf(x.o.speed, 0.4); // чужие всегда едут «с газом»: так их слышно издалека
    // чужой мотор глуше твоего: его слышно через воздух, а свой — ещё и через сиденье
    tune(m, audio!, tone.freq * 1.07, tone.cutoff * 0.6, x.ear.gain * tone.gain * 0.45 * (x.o.loud ?? 1), x.ear.pan);
  });
}

/** Притушить и усыпить: звук не тратит процессор, пока не нужен */
function sleep(): void {
  if (!audio || audio.state !== 'running') return;
  sleepSoon.cancel();
  glide(mine.gain.gain, 0, audio);
  glide(wheels.hissGain.gain, 0, audio);
  glide(wheels.screechGain.gain, 0, audio);
  for (const m of others) glide(m.gain.gain, 0, audio);
  const ctx = audio;
  window.setTimeout(() => { if (ctx.state === 'running' && mine.gain.gain.value < 0.01) void ctx.suspend(); }, 250);
}
/** Уснуть, если кадры со звуком не приходят 0,3 с */
const sleepSoon = debounced(sleep, 300);
