// On-device selfie face matching for Laser Tag using @vladmandic/face-api.
// Runs entirely in the browser; only the 128-number descriptor and a small thumbnail are sent peer-to-peer.
const FACE_API_URL = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/dist/face-api.esm.js';
const MODEL_URL = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/model';

// Standard face-api threshold is ~0.60. Slightly tighter helps separate siblings/lookalikes.
export const MATCH_THRESHOLD = 0.52;
const LOCK_HOLD_MS = 1800;
const LOCK_RADIUS = 0.22;
const CROP_SIZE = 224;

let faceapi, loadPromise;
const cropCanvas = document.createElement('canvas');
cropCanvas.width = cropCanvas.height = CROP_SIZE;
const cropCtx = cropCanvas.getContext('2d', { willReadFrequently: true });

export function loadFaceModels(onStatus) {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    onStatus?.('Loading face matching…');
    faceapi = await import(FACE_API_URL);
    // Avoid TFJS trying to load a missing local wasm file; prefer WebGL, fall back to CPU.
    for (const backend of ['webgl', 'cpu']) {
      try {
        await faceapi.tf.setBackend(backend);
        await faceapi.tf.ready();
        break;
      } catch {}
    }
    await Promise.all([
      faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL),
      faceapi.nets.faceLandmark68TinyNet.loadFromUri(MODEL_URL),
      faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URL),
    ]);
    return faceapi;
  })().catch(err => {
    loadPromise = null;
    throw err;
  });
  return loadPromise;
}

export function isValidDescriptor(d) {
  return Array.isArray(d) && d.length === 128 && d.every(Number.isFinite);
}

export function descriptorDistance(a, b) {
  let sum = 0;
  for (let i = 0; i < 128; i++) {
    const diff = a[i] - b[i];
    sum += diff * diff;
  }
  return Math.sqrt(sum);
}

function makeThumb(video, box, mirrored, outSize = 96, quality = 0.72) {
  const vw = video.videoWidth, vh = video.videoHeight;
  const side = Math.min(vw, vh, Math.max(box.width, box.height) * 1.45);
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const sx = Math.max(0, Math.min(vw - side, cx - side / 2));
  const sy = Math.max(0, Math.min(vh - side, cy - side / 2));
  const c = document.createElement('canvas');
  c.width = c.height = outSize;
  const g = c.getContext('2d');
  if (mirrored) { g.translate(outSize, 0); g.scale(-1, 1); }
  g.drawImage(video, sx, sy, side, side, 0, 0, outSize, outSize);
  return c.toDataURL('image/jpeg', quality);
}

export async function captureFace(video, mirrored = true) {
  if (!faceapi) await loadFaceModels();
  if (!video.videoWidth || !video.videoHeight) return null;

  // Try a higher input size first for crisp detail, then fall back for very close selfies.
  const tries = [
    new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.4 }),
    new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.3 }),
  ];
  let det = null;
  for (const opts of tries) {
    det = await faceapi.detectSingleFace(video, opts).withFaceLandmarks(true).withFaceDescriptor();
    if (det) break;
  }
  if (!det) return null;

  const box = det.detection.box;
  return {
    descriptor: Array.from(det.descriptor, n => Math.round(n * 1e5) / 1e5),
    thumb: makeThumb(video, box, mirrored, 96, 0.72),
    preview: makeThumb(video, box, mirrored, 320, 0.85),
    score: det.detection.score,
    box: { x: box.x, y: box.y, width: box.width, height: box.height },
  };
}

function poseCenter(pose) {
  const s1 = pose[11], s2 = pose[12];
  if ((s1.visibility ?? 1) > 0.4 && (s2.visibility ?? 1) > 0.4) {
    return { x: (s1.x + s2.x) / 2, y: (s1.y + s2.y) / 2 };
  }
  return { x: pose[0].x, y: pose[0].y };
}

// Compute a square crop in video pixels around a pose's head so distant faces stay readable.
export function headBox(pose, vw, vh) {
  const headPts = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    .map(i => pose[i])
    .filter(p => p && (p.visibility ?? 1) > 0.35);
  const s1 = pose[11], s2 = pose[12];
  const shouldersOk = s1 && s2 && (s1.visibility ?? 1) > 0.4 && (s2.visibility ?? 1) > 0.4;
  const shoulderW = shouldersOk ? Math.hypot((s1.x - s2.x) * vw, (s1.y - s2.y) * vh) : 0;

  let cx, cy, size;
  if (headPts.length >= 2) {
    const xs = headPts.map(p => p.x * vw);
    const ys = headPts.map(p => p.y * vh);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);
    cx = (minX + maxX) / 2;
    cy = (minY + maxY) / 2 - Math.max(maxY - minY, shoulderW * 0.25) * 0.12;
    size = Math.max(maxX - minX, maxY - minY) * 2.5;
  } else {
    cx = pose[0].x * vw;
    cy = pose[0].y * vh;
    size = 0;
  }
  size = Math.max(size, shoulderW * 1.15, Math.min(vw, vh) * 0.2);
  size = Math.min(size, Math.min(vw, vh));

  const x = Math.max(0, Math.min(vw - size, cx - size / 2));
  const y = Math.max(0, Math.min(vh - size, cy - size / 2));
  return { x, y, size };
}

async function detectHeadDescriptor(video, rect) {
  cropCtx.clearRect(0, 0, CROP_SIZE, CROP_SIZE);
  cropCtx.drawImage(video, rect.x, rect.y, rect.size, rect.size, 0, 0, CROP_SIZE, CROP_SIZE);
  const opts = new faceapi.TinyFaceDetectorOptions({ inputSize: 224, scoreThreshold: 0.28 });
  const det = await faceapi.detectSingleFace(cropCanvas, opts).withFaceLandmarks(true).withFaceDescriptor();
  return det ? det.descriptor : null;
}

// Classify each detected pose as 'rival', 'other', or 'unknown'.
// Only one pose can be the rival at a time (the closest match under MATCH_THRESHOLD).
export async function classifyPoses(video, poses, targetDesc, prevLock, now = performance.now()) {
  if (!faceapi || !video.videoWidth || !isValidDescriptor(targetDesc)) {
    return { entries: [], lock: null };
  }
  const vw = video.videoWidth, vh = video.videoHeight;
  const entries = [];

  for (const pose of poses) {
    const s1 = pose[11], s2 = pose[12];
    if ((s1.visibility ?? 1) < 0.4 || (s2.visibility ?? 1) < 0.4) continue;
    const rect = headBox(pose, vw, vh);
    const center = poseCenter(pose);
    const desc = await detectHeadDescriptor(video, rect);
    const dist = desc ? descriptorDistance(desc, targetDesc) : null;
    entries.push({ pose, rect, center, dist, status: dist === null ? 'unknown' : 'other' });
  }

  // Prefer the single closest confirmed face match.
  let best = null;
  for (const e of entries) {
    if (e.dist !== null && e.dist < MATCH_THRESHOLD && (!best || e.dist < best.dist)) best = e;
  }

  if (best) {
    best.status = 'rival';
    return {
      entries,
      lock: { cx: best.center.x, cy: best.center.y, at: now, dist: best.dist },
    };
  }

  // If the rival briefly turned away (no face visible), hold lock briefly on the same tracked body.
  // Never hold lock onto a pose whose visible face clearly belongs to someone else ('other').
  if (prevLock && now - prevLock.at < LOCK_HOLD_MS) {
    let closest = null, closestD = LOCK_RADIUS;
    for (const e of entries) {
      if (e.status !== 'unknown') continue;
      const d = Math.hypot(e.center.x - prevLock.cx, e.center.y - prevLock.cy);
      if (d < closestD) { closest = e; closestD = d; }
    }
    if (closest) {
      closest.status = 'rival';
      closest.via = 'memory';
      return {
        entries,
        lock: { cx: closest.center.x, cy: closest.center.y, at: prevLock.at, dist: prevLock.dist },
      };
    }
  }

  return { entries, lock: prevLock && now - prevLock.at < LOCK_HOLD_MS ? prevLock : null };
}
