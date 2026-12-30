// Pure hit test. Landmarks are MediaPipe Pose points, converted to video pixels.
const LIMBS = [[11,13],[13,15],[12,14],[14,16],[23,25],[25,27],[24,26],[26,28]];
const HEAD_FALLBACK = [1,2,3,4,5,6,7,8,9,10];

function segDist(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x-a.x)*dx + (p.y-a.y)*dy) / (dx*dx + dy*dy || 1)));
  return Math.hypot(p.x - a.x - t*dx, p.y - a.y - t*dy);
}

// Estimate head centre when the face is blocked (e.g. by a phone or tablet held up to aim).
function headArea(L, seen, neck, hips, width) {
  if (seen(0)) return { center: L[0], radius: width * 0.4 };
  const visible = HEAD_FALLBACK.filter(seen);
  if (visible.length) {
    return {
      center: {
        x: visible.reduce((sum, i) => sum + L[i].x, 0) / visible.length,
        y: visible.reduce((sum, i) => sum + L[i].y, 0) / visible.length,
      },
      radius: width * 0.48,
    };
  }
  const tx = neck.x - hips.x, ty = neck.y - hips.y;
  const len = Math.hypot(tx, ty) || 1;
  return {
    center: { x: neck.x + (tx / len) * width * 0.55, y: neck.y + (ty / len) * width * 0.55 },
    radius: width * 0.48,
  };
}

export function hitTest(point, poses, w, h) {
  let best = null;
  for (const pose of poses) {
    const L = pose.map(l => ({ x: l.x*w, y: l.y*h, v: l.visibility ?? 1 }));
    const seen = i => L[i].v > 0.5;
    if (!seen(11) || !seen(12)) continue;
    const width = Math.hypot(L[11].x - L[12].x, L[11].y - L[12].y);
    const neck = { x: (L[11].x+L[12].x)/2, y: (L[11].y+L[12].y)/2 };
    const hips = seen(23) && seen(24)
      ? { x: (L[23].x+L[24].x)/2, y: (L[23].y+L[24].y)/2 }
      : { x: neck.x, y: neck.y + width*1.4 };
    const head = headArea(L, seen, neck, hips, width);
    let zone = null;
    if (Math.hypot(point.x - head.center.x, point.y - head.center.y) < head.radius) zone = 'head';
    else if (segDist(point, neck, hips) < width*0.55) zone = 'body';
    else if (LIMBS.some(([a,b]) => seen(a) && seen(b) && segDist(point, L[a], L[b]) < width*0.18)) zone = 'limb';
    if (zone && (!best || DAMAGE[zone] > DAMAGE[best])) best = zone;
  }
  return best;
}

export const DAMAGE = { head: 40, body: 20, limb: 10, grenade: 35, tnt: 60 };
