import { hitTest, DAMAGE } from './hit.js';
import { sfx, unlock } from './sound.js';

const $ = id => document.getElementById(id);
const VISION = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
const PREFIX = 'bodyshot-v1-';
const MAG = 6;

let detector, stream, peer, conn, call, mode, theirName = 'Rival';
let myHp = 100, theirHp = 100, ammo = MAG, live = false, reloading = false, lastShot = 0, shots = [];
let countdown, reloadTimer, fuses = [], wins = 0, losses = 0;
const BOMBS = { grenade: { count: 2, fuse: 2000, reach: .3 }, tnt: { count: 1, fuse: 5000, reach: 1 } };
let left = {};

$('popup').showModal();
const animate = (el, name) => { el.classList.remove(name); void el.getBoundingClientRect(); el.classList.add(name); };
const flash = color => { $('flash').style.background = color; animate($('flash'), 'go'); };

const status = t => $('status').textContent = t;
const banner = (t, ms) => {
  $('banner').textContent = t;
  if (ms) setTimeout(() => { if ($('banner').textContent === t) $('banner').textContent = ''; }, ms);
};
const send = m => conn?.open && conn.send(m);
const myName = () => $('name').value.trim() || 'Player';

async function prepare(chosen) {
  mode = chosen;
  $('game').classList.toggle('tag', mode === 'tag');
  if (!navigator.mediaDevices) throw new Error('Camera needs https:// or localhost');
  status('Starting camera…');
  stream?.getTracks().forEach(t => t.stop());
  stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: mode === 'tag' ? 'environment' : 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
  });
  if (!detector) {
    status('Loading body tracking (first time takes a few seconds)…');
    const { PoseLandmarker, FilesetResolver } = await import(VISION + '/vision_bundle.mjs');
    detector = await PoseLandmarker.createFromOptions(await FilesetResolver.forVisionTasks(VISION + '/wasm'),
      { baseOptions: { modelAssetPath: MODEL }, runningMode: 'VIDEO', numPoses: 3 });
  }
}

function showGame(remote) {
  $('lobby').hidden = true;
  $('game').hidden = false;
  // Duel and practice aim at a video by tapping; tag aims down the middle of your own camera.
  const main = mode === 'duel' ? remote : stream;
  $('main').srcObject = main;
  $('main').classList.toggle('mirror', mode === 'practice');
  $('pip').srcObject = mode === 'duel' ? stream : null;
  $('pip').hidden = mode !== 'duel';
  $('fire').style.visibility = mode === 'tag' ? 'visible' : 'hidden';
  $('gun').style.display = mode === 'tag' ? '' : 'none';
  $('myName').textContent = myName();
  $('theirName').textContent = theirName;
}

function stopTimers() {
  clearInterval(countdown);
  clearTimeout(reloadTimer);
  fuses.forEach(clearTimeout);
  fuses = [];
  $('gun').classList.remove('loading');
}

function newRound() {
  stopTimers();
  if (Math.max(wins, losses) === 2) wins = losses = 0; // best of 3 is over
  myHp = theirHp = 100; ammo = MAG; live = reloading = false; shots = [];
  left = { grenade: BOMBS.grenade.count, tnt: BOMBS.tnt.count };
  $('rematch').hidden = true;
  update();
  let n = mode === 'tag' ? 10 : 3;
  const show = () => { banner(mode === 'tag' ? `HIDE! ${n}` : String(n)); sfx.count(); };
  show();
  countdown = setInterval(() => {
    if (--n > 0) return show();
    clearInterval(countdown);
    live = true;
    sfx.go();
    banner(mode === 'tag' ? 'GO! Find them' : 'GO! Tap your rival', 1500);
  }, 1000);
}

function update() {
  $('myHp').style.width = myHp + '%';
  $('theirHp').style.width = theirHp + '%';
  $('ammo').textContent = reloading ? '…' : ammo;
  for (const kind in BOMBS) {
    $(kind).querySelector('span').textContent = left[kind] ?? 0;
    $(kind).disabled = !left[kind];
  }
  $('score').textContent = mode === 'practice' ? '' : `${wins} - ${losses}`;
}

function finish(won) {
  live = false;
  stopTimers();
  if (mode !== 'practice') won ? wins++ : losses++;
  update();
  const over = Math.max(wins, losses) === 2;
  banner(mode === 'practice' ? 'TARGET DOWN' : over ? (won ? 'YOU WIN THE MATCH' : 'YOU LOSE THE MATCH') : won ? 'ROUND WON' : 'YOU ARE OUT');
  $('rematch').textContent = over || mode === 'practice' ? 'Play again' : 'Next round';
  $('rematch').hidden = false;
}

function reload() {
  if (!live || reloading || ammo === MAG) return;
  reloading = true; update(); sfx.reload();
  $('gun').classList.add('loading');
  reloadTimer = setTimeout(() => {
    ammo = MAG; reloading = false; update();
    $('gun').classList.remove('loading');
  }, 1500);
}

const detect = () => detector.detectForVideo($('main'), performance.now()).landmarks;

function damage(zone) {
  sfx.hit();
  navigator.vibrate?.(80);
  if (mode === 'practice') {
    theirHp = Math.max(0, theirHp - DAMAGE[zone]); update();
    if (!theirHp) finish(true);
  } else send({ t: 'hit', zone });
}

function shoot(x, y) { // x, y in video pixels
  const v = $('main');
  if (!live || performance.now() - lastShot < 350 || !v.videoWidth) return;
  if (reloading) return sfx.empty();
  lastShot = performance.now();
  ammo--; update();
  sfx.gun();
  animate($('gun'), 'kick');
  const zone = hitTest({ x, y }, detect(), v.videoWidth, v.videoHeight);
  shots.push({ x, y, hit: !!zone, at: lastShot });
  if (zone) {
    banner(zone === 'head' ? 'HEADSHOT' : 'HIT', 700);
    damage(zone);
  }
  if (!ammo && live) reload();
}

// Is a rival's chest visible within `reach` of the screen centre? (1 = anywhere on screen)
function caught(reach) {
  const v = $('main'), c = $('fx');
  if (!v.videoWidth) return false;
  const { s, ox, oy } = fit();
  return detect().some(p => {
    if ((p[11].visibility ?? 1) < .5 || (p[12].visibility ?? 1) < .5) return false;
    const x = ox + (p[11].x + p[12].x)/2 * v.videoWidth * s;
    const y = oy + (p[11].y + p[12].y)/2 * v.videoHeight * s;
    if (x < 0 || y < 0 || x > c.clientWidth || y > c.clientHeight) return false;
    return reach === 1 || Math.hypot(x - c.clientWidth/2, y - c.clientHeight/2) < reach * Math.min(c.clientWidth, c.clientHeight);
  });
}

function throwBomb(kind) {
  if (!live || !left[kind]) return;
  const { fuse, reach } = BOMBS[kind];
  left[kind]--; update();
  sfx.throwIt();
  send({ t: 'incoming', kind });
  banner(kind === 'tnt' ? 'TNT SET! Keep him on screen' : 'GRENADE OUT! Aim at him', 1500);
  for (let at = 0; at < fuse; at += kind === 'tnt' ? 500 : 400) sfx.beep(at / 1000);
  fuses.push(setTimeout(() => {
    sfx.boom(kind === 'tnt');
    flash('#ff9a1f'); animate($('stage'), 'shake');
    if (caught(reach)) { banner(`${kind.toUpperCase()} HIT`, 900); damage(kind); }
  }, fuse));
}
$('grenade').onclick = () => throwBomb('grenade');
$('tnt').onclick = () => throwBomb('tnt');

// Tracker: beeps while a rival is on screen, panned to the side they are on.
setInterval(() => {
  const v = $('main');
  if (!live || !v.videoWidth) return;
  const p = detect().find(p => (p[11].visibility ?? 1) > .5 && (p[12].visibility ?? 1) > .5);
  if (!p) return;
  let x = (p[11].x + p[12].x) / 2;
  if (v.classList.contains('mirror')) x = 1 - x;
  sfx.track(Math.max(-1, Math.min(1, (x - .5) * 2)));
}, 700);

// Maps between video pixels and screen pixels for object-fit: contain.
function fit() {
  const v = $('main'), c = $('fx');
  const s = (mode === 'tag' ? Math.max : Math.min)(c.clientWidth / v.videoWidth, c.clientHeight / v.videoHeight);
  return { s, ox: (c.clientWidth - v.videoWidth*s)/2, oy: (c.clientHeight - v.videoHeight*s)/2 };
}

$('fx').addEventListener('pointerdown', e => {
  const v = $('main');
  if (mode === 'tag' || !v.videoWidth) return;
  const { s, ox, oy } = fit();
  let x = (e.offsetX - ox) / s;
  if (v.classList.contains('mirror')) x = v.videoWidth - x;
  shoot(x, (e.offsetY - oy) / s);
});
$('fire').onclick = () => shoot($('main').videoWidth/2, $('main').videoHeight/2);
$('reload').onclick = reload;

(function draw() {
  requestAnimationFrame(draw);
  const c = $('fx'), g = c.getContext('2d'), v = $('main');
  c.width = c.clientWidth; c.height = c.clientHeight;
  if (mode === 'tag') {
    const x = c.width/2, y = c.height/2;
    g.strokeStyle = '#fff'; g.lineWidth = 2;
    g.beginPath(); g.arc(x, y, 18, 0, 7);
    g.moveTo(x-30, y); g.lineTo(x-8, y); g.moveTo(x+8, y); g.lineTo(x+30, y); g.stroke();
  }
  if (!v.videoWidth) return;
  const { s, ox, oy } = fit();
  shots = shots.filter(p => performance.now() - p.at < 400);
  for (const p of shots) {
    const x = v.classList.contains('mirror') ? v.videoWidth - p.x : p.x;
    g.fillStyle = p.hit ? '#ff3d5a' : '#ffd24a';
    g.beginPath(); g.arc(ox + x*s, oy + p.y*s, p.hit ? 16 : 7, 0, 7); g.fill();
  }
})();

function onData(m) {
  if (m.t === 'start') newRound();
  else if (m.t === 'incoming' && live && Object.hasOwn(BOMBS, m.kind)) {
    banner(`${m.kind.toUpperCase()} INCOMING! HIDE!`, 1500);
    for (let i = 0; i < 4; i++) sfx.beep(i * .2);
  }
  else if (m.t === 'again') { if (conn && peer.isHost && !live) restart(); }
  else if (m.t === 'hit' && live && Object.hasOwn(DAMAGE, m.zone)) {
    // The player being hit owns their own health.
    myHp = Math.max(0, myHp - DAMAGE[m.zone]); update();
    navigator.vibrate?.(200);
    sfx.hurt(); flash('#e00'); animate($('stage'), 'shake');
    send({ t: 'hp', hp: myHp });
    if (!myHp) finish(false); else banner("YOU'RE HIT", 600);
  } else if (m.t === 'hp') {
    theirHp = m.hp; update();
    if (!theirHp) finish(true);
  }
}

const restart = () => { send({ t: 'start' }); newRound(); };
$('rematch').onclick = () => {
  if (mode === 'practice') newRound();
  else if (peer.isHost) restart();
  else { send({ t: 'again' }); banner('Asking for rematch…'); }
};
$('practice').onclick = () => guard(async () => {
  await prepare('practice');
  theirName = 'Target (you)';
  showGame();
  newRound();
});
$('quit').onclick = () => location.reload();

function lost() { live = false; stopTimers(); banner('Rival disconnected. Press Quit.'); }

function makePeer(id) {
  peer?.destroy();
  peer = new Peer(id);
  peer.on('error', e => {
    const text = e.type === 'peer-unavailable' ? 'No room with that code.' : 'Connection problem: ' + e.type;
    status(text); if (!$('game').hidden) banner(text);
    $('host').disabled = $('join').disabled = false;
  });
  return new Promise(ok => peer.on('open', ok));
}

// Android can lock sideways once fullscreen. iPhone can't, so it gets the "turn your phone" screen.
function goSideways() {
  if (!matchMedia('(pointer: coarse)').matches) return;
  document.documentElement.requestFullscreen?.().then(() => screen.orientation.lock?.('landscape')).catch(() => {});
}

async function guard(fn) {
  unlock();
  goSideways();
  $('host').disabled = $('join').disabled = true;
  try { await fn(); }
  catch (e) { status(e.message || String(e)); $('host').disabled = $('join').disabled = false; }
}

$('host').onclick = () => guard(async () => {
  await prepare(document.querySelector('[name=mode]:checked').value);
  const code = Array.from(crypto.getRandomValues(new Uint8Array(5)), n => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[n % 32]).join('');
  status('Opening room…');
  await makePeer(PREFIX + code);
  peer.isHost = true;
  status(`Room code: ${code}. Waiting for your rival…`);
  peer.on('connection', c => {
    if (conn) return c.on('open', () => c.close()); // two players only
    conn = c;
    c.on('data', m => {
      if (m.t !== 'hello') return onData(m);
      theirName = String(m.name).slice(0, 12);
      send({ t: 'welcome', name: myName(), mode });
      call = peer.call(c.peer, stream);
      call.on('stream', remote => {
        if (!$('game').hidden) return; // fires once per track
        showGame(remote); restart();
      });
    });
    c.on('close', lost);
  });
});

$('join').onclick = () => guard(async () => {
  const code = $('code').value.trim().toUpperCase();
  if (code.length !== 5) throw new Error('Enter the 5-character code.');
  status('Connecting…');
  await makePeer();
  conn = peer.connect(PREFIX + code, { reliable: true });
  let remoteStream, prepared = false, gotMode;
  const ready = new Promise(ok => gotMode = ok);
  const enter = () => { if (prepared && remoteStream && $('game').hidden) showGame(remoteStream); };
  peer.on('call', async incoming => {
    call = incoming;
    await ready;
    call.on('stream', r => { remoteStream = r; enter(); });
    call.answer(stream);
  });
  conn.on('open', () => send({ t: 'hello', name: myName() }));
  conn.on('close', lost);
  conn.on('data', m => {
    if (m.t !== 'welcome') return onData(m);
    theirName = String(m.name).slice(0, 12);
    // The host picks the mode, so the camera is opened after we hear it.
    prepare(m.mode === 'tag' ? 'tag' : 'duel')
      .then(() => { prepared = true; gotMode(); enter(); })
      .catch(e => status(e.message || String(e)));
  });
});
