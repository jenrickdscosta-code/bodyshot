// Tells players apart by the colours of the clothes they already wear.
// A description is { top, bottom }: colour histograms of the torso and (if visible) the legs.
const HUES = 12, BINS = HUES + 4; // 12 hues, then black, dark grey, light grey, white
const MATCH = 0.75; // how alike (0 to 1) clothes must be
const MARGIN = 0.05; // and how much better than the next person's

export function colourBin(r, g, b) {
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b), v = max / 255;
  if (v < 0.22 || d / max < 0.25) return HUES + Math.min(3, Math.floor(v * 4));
  const h = max === r ? (g - b) / d : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return Math.floor(((h + 6) % 6) * 2 + 0.5) % HUES;
}

// Histogram of the area between two shoulder-like points (a, b) and two lower points (c under a, d under b).
function patch(image, [a, b, c, d]) {
  const hist = new Array(BINS).fill(0);
  let n = 0;
  const mix = (p, q, t) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
  for (let i = 0; i < 16; i++) {
    for (let j = 0; j < 16; j++) {
      const u = 0.2 + 0.6 * i / 15, v = 0.15 + 0.7 * j / 15; // stay inside the edges, away from the background
      const p = mix(mix(a, b, u), mix(c, d, u), v);
      const x = Math.round(p.x), y = Math.round(p.y);
      if (x < 0 || y < 0 || x >= image.width || y >= image.height) continue;
      const k = (y * image.width + x) * 4;
      hist[colourBin(image.data[k], image.data[k + 1], image.data[k + 2])]++;
      n++;
    }
  }
  return n < 60 ? null : hist.map(c => c / n);
}

// image is ImageData; pose is MediaPipe's normalised landmarks for it.
export function describe(image, pose) {
  const at = i => ({ x: pose[i].x * image.width, y: pose[i].y * image.height });
  const seen = (...ids) => ids.every(i => (pose[i].visibility ?? 1) > 0.5);
  if (!seen(11, 12)) return null;
  const l = at(11), r = at(12), width = Math.hypot(l.x - r.x, l.y - r.y);
  const lh = seen(23) ? at(23) : { x: l.x, y: l.y + width * 1.4 };
  const rh = seen(24) ? at(24) : { x: r.x, y: r.y + width * 1.4 };
  const top = patch(image, [l, r, lh, rh]);
  return top && { top, bottom: seen(23, 24, 25, 26) ? patch(image, [lh, rh, at(25), at(26)]) : null };
}

const alike = (a, b) => a.reduce((sum, x, i) => sum + Math.sqrt(x * b[i]), 0);

export function similarity(a, b) {
  const top = alike(a.top, b.top);
  return a.bottom && b.bottom ? top * 0.7 + alike(a.bottom, b.bottom) * 0.3 : top;
}

// samples: Map of key -> [descriptions]. Returns one key (or undefined) per body; each key is used once.
// The key 'nobody' holds people who are not playing, and may repeat.
export function identify(bodies, samples) {
  const options = [];
  bodies.forEach((body, i) => {
    if (!body) return;
    const scores = [...samples]
      .map(([key, list]) => ({ key, score: Math.max(...list.map(s => similarity(body, s))) }))
      .sort((a, b) => b.score - a.score);
    const [best, next] = scores;
    if (best && best.key !== 'nobody' && best.score >= MATCH && best.score - (next?.score ?? 0) >= MARGIN) options.push({ i, ...best });
  });
  const found = bodies.map(() => undefined), used = new Set();
  for (const o of options.sort((a, b) => b.score - a.score)) {
    if (!used.has(o.key)) { found[o.i] = o.key; used.add(o.key); }
  }
  return found;
}
