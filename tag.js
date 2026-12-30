/* global AR */
import { hitTest } from './hit.js';
import { sfx, unlock } from './sound.js';
import { SERVER } from './config.js';
import { DICTIONARY, markerSvg } from './markers.js';

const $ = id => document.getElementById(id);
const VISION = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
const FUSE = { grenade: 2000, tnt: 5000 };
const KEEP = 1500; // ms a body stays identified after its marker drops out of sight

const video = $('main'), canvas = $('fx');
const frame = document.createElement('canvas');
const aruco = new AR.Detector({ dictionaryName: DICTIONARY });
let detector, ws, me, state = { phase: 'lobby', players: [] };
let mine = { ammo: 6, reloading: false, left: { grenade: 2, tnt: 1 } };
let tracked = [], fuses = [], shots = [], countdown, lastShot = 0;

const status = t => $('status').textContent = t;
const send = m => ws?.readyState === 1 && ws.send(JSON.stringify(m));
const player = id => state.players.find(p => p.id === id);
const self = () => player(me);
const fighting = () => state.phase === 'live' && self()?.hp > 0;
const banner = (t, ms) => {
  $('banner').textContent = t;
  if (ms) setTimeout(() => { if ($('banner').textContent === t) $('banner').textContent = ''; }, ms);
};
const animate = (el, name) => { el.classList.remove(name); void el.getBoundingClientRect(); el.classList.add(name); };
const flash = color => { $('flash').style.background = color; animate($('flash'), 'go'); };

$('popup').showModal();

// The Android app can't print, and opening the marker sheet there would leave the lobby.
if (/; wv\)/.test(navigator.userAgent)) {
  const note = document.createElement('p');
  note.textContent = 'To print the markers, open jenrickdscosta-code.github.io/bodyshot/markers.html on a computer.';
  document.querySelector('a[href="markers.html"]').replaceWith(note);
}

// ---------- camera and lobby ----------

async function prepare() {
  if (!navigator.mediaDevices) throw new Error('Camera needs https:// or localhost');
  status('Starting camera…');
  if (!video.srcObject) {
    video.srcObject = await navigator.mediaDevices.getUserMedia({
      audio: false, video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
    });
  }
  if (!detector) {
    status('Loading body tracking (first time takes a few seconds)…');
    const { PoseLandmarker, FilesetResolver } = await import(VISION + '/vision_bundle.mjs');
    detector = await PoseLandmarker.createFromOptions(await FilesetResolver.forVisionTasks(VISION + '/wasm'),
      { baseOptions: { modelAssetPath: MODEL }, runningMode: 'VIDEO', numPoses: 6 });
  }
}

async function enter(message) {
  unlock();
  if (matchMedia('(pointer: coarse)').matches) {
    document.documentElement.requestFullscreen?.().then(() => screen.orientation.lock?.('landscape')).catch(() => {});
  }
  $('create').disabled = $('join').disabled = true;
  const retry = text => { status(text); $('create').disabled = $('join').disabled = false; };
  try {
    if (!SERVER && location.hostname.endsWith('github.io')) throw new Error("The game server isn't set up yet.");
    await prepare();
    status('Connecting to the server…');
    ws?.close();
    const socket = ws = new WebSocket(SERVER || `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`);
    socket.onopen = () => send({ ...message, name: $('name').value });
    socket.onmessage = e => receive(JSON.parse(e.data), retry);
    socket.onclose = () => {
      if (socket !== ws) return;
      if ($('enter').hidden) { stopBattle(); banner('Disconnected. Press Quit.'); status('Disconnected. Press Leave.'); }
      else retry("Can't reach the game server.");
    };
  } catch (e) { retry(e.message || String(e)); }
}

$('create').onclick = () => enter({ t: 'create' });
$('join').onclick = () => {
  const code = $('code').value.trim();
  if (!/^\d{6}$/.test(code)) return status('Enter the 6-digit code.');
  enter({ t: 'join', code });
};
$('swap').onclick = () => send({ t: 'team', team: self().team === 'red' ? 'blue' : 'red' });
$('start').onclick = () => send({ t: 'start' });
$('again').onclick = () => send({ t: 'again' });
for (const b of document.querySelectorAll('.leave')) b.onclick = () => location.reload();

function receive(m, retry) {
  if (m.t === 'joined') {
    me = m.you;
    $('enter').hidden = true; $('room').hidden = false;
    $('roomCode').textContent = m.code;
    status('');
    navigator.wakeLock?.request('screen').catch(() => {});
  } else if (m.t === 'error') {
    if (me === undefined) retry(m.message); else status(m.message);
  } else if (m.t === 'state') onState(m);
  else if (m.t === 'you') onSelf(m);
  else if (m.t === 'hit') onHit(m);
  else if (m.t === 'incoming') {
    banner(`${m.kind.toUpperCase()} INCOMING! HIDE!`, 1500);
    for (let i = 0; i < 4; i++) sfx.beep(i * .2);
  }
}

function line(parent, p, text) {
  const row = parent.appendChild(document.createElement('div'));
  row.className = p.team + (p.hp ? '' : ' out');
  row.textContent = text; // names are untrusted, never HTML
}

function onState(m) {
  const before = state.phase;
  state = m;
  const p = self();
  $('roster').replaceChildren();
  for (const q of m.players) line($('roster'), q, `${q.team.toUpperCase()} · ${q.name}${q.id === me ? ' (you)' : ''} · marker ${q.marker + 1}`);
  $('markerName').textContent = `marker ${p.marker + 1}`;
  if ($('myMarker').dataset.id !== String(p.marker)) { $('myMarker').dataset.id = p.marker; $('myMarker').innerHTML = markerSvg(p.marker); }
  $('start').hidden = m.hostId !== me;

  $('myName').textContent = `${p.name} · ${p.team.toUpperCase()} ${p.hp}`;
  $('myHp').style.width = p.hp + '%';
  $('others').replaceChildren();
  for (const q of m.players) if (q.id !== me) line($('others'), q, `${q.name} ${q.hp}`);

  $('lobby').hidden = m.phase !== 'lobby';
  $('game').hidden = m.phase === 'lobby';
  $('again').hidden = !(m.phase === 'over' && m.hostId === me);
  if (m.phase !== before) onPhase(m);
  buttons();
}

function onPhase(m) {
  if (m.phase === 'countdown') {
    status(''); video.play();
    let n = m.countdown;
    const show = () => { banner(`HIDE! ${n}`); sfx.count(); };
    show();
    countdown = setInterval(() => (--n > 0 ? show() : clearInterval(countdown)), 1000);
  } else if (m.phase === 'live') {
    clearInterval(countdown); sfx.go(); banner('GO! Find them', 1500);
  } else {
    stopBattle();
    if (m.phase === 'over') {
      const result = m.winner === null ? 'DRAW' : m.winner === self().team ? 'YOUR TEAM WINS' : 'YOUR TEAM LOSES';
      banner(`${result}  (Red ${m.score.red} - ${m.score.blue} Blue)`);
    } else banner('');
  }
}

function stopBattle() {
  clearInterval(countdown);
  fuses.forEach(clearTimeout);
  fuses = []; tracked = [];
}

function onSelf(m) {
  if (m.reloading && !mine.reloading) sfx.reload();
  mine = m;
  buttons();
}

function buttons() {
  $('gun').classList.toggle('loading', mine.reloading);
  $('ammo').textContent = mine.reloading ? '…' : mine.ammo;
  for (const kind in FUSE) {
    $(kind).querySelector('span').textContent = mine.left[kind];
    $(kind).disabled = !fighting() || !mine.left[kind];
  }
  $('fire').disabled = $('reload').disabled = !fighting();
}

function onHit({ by, target, zone }) {
  if (target === me) {
    navigator.vibrate?.(200); sfx.hurt(); flash('#e00'); animate($('stage'), 'shake');
    banner(`HIT BY ${player(by)?.name ?? '?'}`, 800);
  } else if (by === me) {
    sfx.hit(); navigator.vibrate?.(80);
    banner(zone === 'head' ? 'HEADSHOT' : `HIT ${player(target)?.name ?? ''}`, 700);
  }
}

// ---------- tracking: bodies from the pose model, names from printed markers ----------

function scan() {
  const w = video.videoWidth, h = video.videoHeight;
  if (!detector || !w) return { markers: [] };
  const k = Math.min(1, 960 / w);
  frame.width = w * k; frame.height = h * k;
  const g = frame.getContext('2d', { willReadFrequently: true });
  g.drawImage(video, 0, 0, frame.width, frame.height);
  const markers = aruco.detect(g.getImageData(0, 0, frame.width, frame.height)).map(m => {
    const corners = m.corners.map(c => ({ x: c.x / k, y: c.y / k }));
    const x = corners.reduce((a, c) => a + c.x, 0) / 4, y = corners.reduce((a, c) => a + c.y, 0) / 4;
    return { player: state.players.find(p => p.marker === m.id), x, y, r: Math.hypot(corners[0].x - x, corners[0].y - y) };
  }).filter(m => m.player && m.player.id !== me);

  const now = performance.now();
  const old = tracked;
  const taken = new Set();
  tracked = detector.detectForVideo(video, now).landmarks.map(pose => {
    const x = (pose[11].x + pose[12].x) / 2 * w, y = (pose[11].y + pose[12].y) / 2 * h;
    const width = Math.hypot((pose[11].x - pose[12].x) * w, (pose[11].y - pose[12].y) * h);
    const marker = markers.find(m => !taken.has(m) && hitTest(m, [pose], w, h) === 'body');
    if (marker) taken.add(marker);
    return { pose, x, y, width, id: marker?.player.id, seen: marker ? now : 0 };
  });
  // A body that just lost its marker (arm in the way, turned) keeps its name for a moment.
  for (const t of tracked) {
    if (t.id !== undefined) continue;
    const prev = old.find(o => o.id !== undefined && now - o.seen < KEEP && Math.hypot(o.x - t.x, o.y - t.y) < o.width * .6
      && !tracked.some(u => u.id === o.id));
    if (prev) { t.id = prev.id; t.seen = prev.seen; }
  }
  return { markers, w, h };
}

(function loop() {
  if (state.phase === 'live' || state.phase === 'countdown') {
    scan();
    const target = tracked.find(t => enemy(t.id));
    if (target && fighting()) sfx.track(Math.max(-1, Math.min(1, target.x / video.videoWidth * 2 - 1)));
  }
  setTimeout(loop, 250);
})();

const enemy = id => { const p = player(id); return p && p.hp > 0 && p.team !== self().team; };

// Maps video pixels to the screen for object-fit: cover.
function fit() {
  const s = Math.max(canvas.clientWidth / video.videoWidth, canvas.clientHeight / video.videoHeight);
  return { s, ox: (canvas.clientWidth - video.videoWidth*s)/2, oy: (canvas.clientHeight - video.videoHeight*s)/2 };
}

// ---------- shooting ----------

function shoot() {
  if (!fighting() || !video.videoWidth || performance.now() - lastShot < 350) return;
  if (mine.reloading || !mine.ammo) return sfx.empty();
  lastShot = performance.now();
  sfx.gun(); animate($('gun'), 'kick');
  const { markers, w, h } = scan();
  const aim = { x: w / 2, y: h / 2 };
  let target = null, zone = null;
  for (const t of tracked) {
    if (!enemy(t.id)) continue;
    const z = hitTest(aim, [t.pose], w, h);
    if (z) { target = t.id; zone = z; break; }
  }
  // Aiming right at a marker counts even when the body is too close to be tracked.
  const direct = !target && markers.find(m => enemy(m.player.id) && Math.hypot(m.x - aim.x, m.y - aim.y) < m.r);
  if (direct) { target = direct.player.id; zone = 'body'; }
  shots.push({ hit: !!target, at: lastShot });
  if (!target) navigator.vibrate?.(20);
  send({ t: 'fire', target, zone });
}
$('fire').onclick = shoot;
$('reload').onclick = () => send({ t: 'reload' });

// Which identified enemies are caught in the blast? Grenades need them near the centre, TNT anywhere on screen.
function caught(kind) {
  const { markers } = scan();
  if (!video.videoWidth) return [];
  const { s, ox, oy } = fit();
  const W = canvas.clientWidth, H = canvas.clientHeight;
  return [...tracked.filter(t => t.id !== undefined), ...markers.map(m => ({ id: m.player.id, x: m.x, y: m.y }))]
    .filter(t => {
      const x = ox + t.x*s, y = oy + t.y*s;
      return enemy(t.id) && x >= 0 && y >= 0 && x <= W && y <= H
        && (kind === 'tnt' || Math.hypot(x - W/2, y - H/2) < .3 * Math.min(W, H));
    }).map(t => t.id);
}

function throwBomb(kind) {
  if (!fighting() || !mine.left[kind]) return;
  send({ t: 'throw', kind });
  sfx.throwIt();
  banner(kind === 'tnt' ? 'TNT SET! Keep them on screen' : 'GRENADE OUT! Aim at them', 1500);
  for (let at = 0; at < FUSE[kind]; at += 450) sfx.beep(at / 1000);
  fuses.push(setTimeout(() => {
    sfx.boom(kind === 'tnt'); flash('#ff9a1f'); animate($('stage'), 'shake');
    send({ t: 'blast', kind, targets: [...new Set(caught(kind))] });
  }, FUSE[kind]));
}
$('grenade').onclick = () => throwBomb('grenade');
$('tnt').onclick = () => throwBomb('tnt');

// ---------- drawing: crosshair and a name tag over each tracked body ----------

(function draw() {
  requestAnimationFrame(draw);
  if ($('game').hidden) return;
  const g = canvas.getContext('2d');
  canvas.width = canvas.clientWidth; canvas.height = canvas.clientHeight;
  const x = canvas.width/2, y = canvas.height/2;
  g.strokeStyle = '#fff'; g.lineWidth = 2;
  g.beginPath(); g.arc(x, y, 18, 0, 7);
  g.moveTo(x-30, y); g.lineTo(x-8, y); g.moveTo(x+8, y); g.lineTo(x+30, y); g.stroke();
  shots = shots.filter(p => performance.now() - p.at < 300);
  for (const p of shots) {
    g.fillStyle = p.hit ? '#ff3d5a' : '#ffd24a';
    g.beginPath(); g.arc(x, y, p.hit ? 16 : 6, 0, 7); g.fill();
  }
  if (!video.videoWidth) return;
  const { s, ox, oy } = fit();
  g.font = 'bold 15px system-ui'; g.textAlign = 'center';
  for (const t of tracked) {
    const p = player(t.id);
    const label = p ? p.name : 'no marker';
    const w = g.measureText(label).width + 14, lx = ox + t.x*s, ly = oy + (t.y - t.width)*s;
    g.fillStyle = !p ? '#555c' : p.team === 'red' ? '#d1203c' : '#1670c4';
    g.fillRect(lx - w/2, ly - 12, w, 22);
    g.fillStyle = '#fff'; g.fillText(label, lx, ly + 4);
  }
})();
