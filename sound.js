// All sounds are synthesised, so there are no audio files to load.
let ctx, noise;

export function unlock() { // must be called from a tap
  if (navigator.audioSession) navigator.audioSession.type = 'playback'; // iPhone: ignore the silent switch
  ctx ??= new AudioContext();
  ctx.resume();
  if (noise) return;
  noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random()*2 - 1;
}

function out(volume, length, delay, pan) {
  const t = ctx.currentTime + delay, g = ctx.createGain(), p = ctx.createStereoPanner();
  g.gain.setValueAtTime(volume, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + length);
  p.pan.value = pan;
  g.connect(p).connect(ctx.destination);
  return [g, t];
}

function tone(from, to, length, volume = .3, delay = 0, pan = 0, type = 'square') {
  if (!ctx) return;
  const [g, t] = out(volume, length, delay, pan), o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(from, t);
  o.frequency.exponentialRampToValueAtTime(to, t + length);
  o.connect(g); o.start(t); o.stop(t + length);
}

function crunch(cutoff, length, volume = .6, delay = 0) {
  if (!ctx) return;
  const [g, t] = out(volume, length, delay, 0), s = ctx.createBufferSource(), f = ctx.createBiquadFilter();
  s.buffer = noise;
  f.type = 'lowpass'; f.frequency.value = cutoff;
  s.connect(f).connect(g); s.start(t); s.stop(t + length);
}

export const sfx = {
  gun() { crunch(5000, .18, .8); tone(220, 50, .15, .5); },
  empty() { tone(1500, 900, .04, .2); },
  reload() { tone(500, 300, .06); tone(800, 600, .06, .3, .35); crunch(3000, .08, .4, 1.3); },
  hit() { tone(1200, 1800, .09, .25); },
  hurt() { tone(160, 60, .35, .5, 0, 0, 'sawtooth'); },
  throwIt() { tone(300, 900, .25, .2, 0, 0, 'sine'); },
  beep(delay = 0) { tone(1000, 1000, .09, .2, delay); },
  track(pan) { tone(1900, 1900, .05, .12, 0, pan, 'sine'); },
  boom(big) { crunch(big ? 700 : 1200, big ? 1.8 : 1, 1); tone(big ? 90 : 130, 30, big ? 1.4 : .7, .8, 0, 0, 'sine'); },
  count() { tone(600, 600, .12, .2); },
  go() { tone(600, 1200, .3); },
};
