// Pure hit test. Landmarks are MediaPipe Pose points, converted to video pixels.
const LIMBS = [[11,13],[13,15],[12,14],[14,16],[23,25],[25,27],[24,26],[26,28]];

function segDist(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x-a.x)*dx + (p.y-a.y)*dy) / (dx*dx + dy*dy || 1)));
  return Math.hypot(p.x - a.x - t*dx, p.y - a.y - t*dy);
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
    let zone = null;
    if (seen(0) && Math.hypot(point.x-L[0].x, point.y-L[0].y) < width*0.4) zone = 'head';
    else if (segDist(point, neck, hips) < width*0.55) zone = 'body';
    else if (LIMBS.some(([a,b]) => seen(a) && seen(b) && segDist(point, L[a], L[b]) < width*0.18)) zone = 'limb';
    if (zone && (!best || DAMAGE[zone] > DAMAGE[best])) best = zone;
  }
  return best;
}

export const DAMAGE = { head: 40, body: 20, limb: 10, grenade: 35, tnt: 60 };
