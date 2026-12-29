import { hitTest, DAMAGE } from './hit.js';
import { sfx, unlock } from './sound.js';
import { loadFaceModels, captureFace, classifyPoses, isValidDescriptor } from './face.js';

const $ = id => document.getElementById(id);
const VISION = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
const PREFIX = 'bodyshot-v1-';
const MAG = 6;

let detector, stream, peer, conn, call, mode, theirName = 'Rival';
let myHp = 100, theirHp = 100, ammo = MAG, live = false, reloading = false, lastShot = 0, shots = [];
let countdown, reloadTimer, fuses = [], wins = 0, losses = 0;
let pendingSelfie = null, mySelfie = null, theirSelfie = null;
let backCamReady = false, meReady = false, themReady = false, matchStarted = false;
let rivalLock = null, scanResult = { entries: [], at: 0 }, scanPromise = null, scanTimer;
let lastDetectTs = 0, remoteDuelStream = null;
const BOMBS = { grenade: { count: 2, fuse: 2000, reach: .3 }, tnt: { count: 1, fuse: 5000, reach: 1 } };
let left = {};

$('popup').showModal();
const animate = (el, name) => { el.classList.remove(name); void el.getBoundingClientRect(); el.classList.add(name); };
const flash = color => { $('flash').style.background = color; animate($('flash'), 'go'); };

const status = t => $('status').textContent = t;
const selfieStatus = t => $('selfieStatus').textContent = t;
const banner = (t, ms) => {
  $('banner').textContent = t;
  if (ms) setTimeout(() => { if ($('banner').textContent === t) $('banner').textContent = ''; }, ms);
};
const send = m => conn?.open && conn.send(m);
const myName = () => $('name').value.trim() || 'Player';

function stopStream() {
  stream?.getTracks().forEach(t => t.stop());
  stream = null;
  $('selfieVideo').srcObject = null;
}

async function openCamera(facing) {
  if (!navigator.mediaDevices) throw new Error('Camera needs https:// or localhost');
  stopStream();
  stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } },
  });
  return stream;
}

async function loadPose() {
  if (detector) return;
  status('Loading body tracking (first time takes a few seconds)…');
  const { PoseLandmarker, FilesetResolver } = await import(VISION + '/vision_bundle.mjs');
  detector = await PoseLandmarker.createFromOptions(await FilesetResolver.forVisionTasks(VISION + '/wasm'),
    { baseOptions: { modelAssetPath: MODEL }, runningMode: 'VIDEO', numPoses: 5 });
}

async function prepare(chosen) {
  mode = chosen;
  $('game').classList.toggle('tag', mode === 'tag');
  if (mode === 'tag') {
    await loadPose();
    await loadFaceModels(t => { status(t); selfieStatus(t); });
  } else {
    status('Starting camera…');
    await openCamera('user');
    await loadPose();
  }
}

function showSelfieScreen(roomCode) {
  $('lobby').hidden = true;
  $('selfie').hidden = false;
  if (roomCode) {
    $('roomCode').textContent = roomCode;
    $('selfieCode').hidden = false;
  } else {
    $('selfieCode').hidden = true;
  }
  updateSelfieWaitText();
}

function updateSelfieWaitText() {
  if (!conn) $('selfieWaitText').textContent = 'Waiting for your rival to join…';
  else if (!theirSelfie) $('selfieWaitText').textContent = `Waiting for ${theirName}'s selfie…`;
  else if (!backCamReady) $('selfieWaitText').textContent = 'Switching to back camera…';
  else $('selfieWaitText').textContent = 'Starting Laser Tag…';
}

async function startSelfieCamera() {
  pendingSelfie = null;
  mySelfie = null;
  backCamReady = false;
  meReady = false;
  send({ t: 'unready' });
  $('selfieShot').hidden = true;
  $('selfieVideo').hidden = false;
  $('selfieGuide').hidden = false;
  $('selfieLiveBtns').hidden = false;
  $('selfieConfirmBtns').hidden = true;
  $('selfieWait').hidden = true;
  $('takeSelfie').disabled = true;
  selfieStatus('Starting front camera…');
  await openCamera('user');
  $('selfieVideo').srcObject = stream;
  await $('selfieVideo').play().catch(() => {});
  selfieStatus('Look straight at the camera in good light.');
  $('takeSelfie').disabled = false;
}

$('takeSelfie').onclick = async () => {
  unlock();
  const v = $('selfieVideo');
  if (!v.videoWidth) return selfieStatus('Camera still starting…');
  $('takeSelfie').disabled = true;
  selfieStatus('Checking face…');
  try {
    const face = await captureFace(v, true);
    if (!face) {
      selfieStatus('No face found — move closer & face the camera.');
      $('takeSelfie').disabled = false;
      return;
    }
    pendingSelfie = face;
    $('selfieShot').src = face.preview || face.thumb;
    $('selfieShot').hidden = false;
    v.hidden = true;
    $('selfieGuide').hidden = true;
    $('selfieLiveBtns').hidden = true;
    $('selfieConfirmBtns').hidden = false;
    selfieStatus('Looks clear! Use this selfie or retake.');
  } catch (e) {
    selfieStatus('Could not read selfie: ' + (e.message || e));
  }
  $('takeSelfie').disabled = false;
};

$('retakeSelfie').onclick = () => {
  pendingSelfie = null;
  $('selfieShot').hidden = true;
  $('selfieVideo').hidden = false;
  $('selfieGuide').hidden = false;
  $('selfieLiveBtns').hidden = false;
  $('selfieConfirmBtns').hidden = true;
  selfieStatus('Look straight at the camera in good light.');
};

$('changeSelfie').onclick = () => startSelfieCamera().catch(e => selfieStatus(e.message || String(e)));
$('selfieCancel').onclick = () => location.reload();

function syncSelfieState() {
  if (mode !== 'tag') return;
  if (mySelfie) send({ t: 'selfie', descriptor: mySelfie.descriptor, thumb: mySelfie.thumb });
  if (meReady) send({ t: 'ready' });
  updateSelfieWaitText();
  tryEnterTagGame();
}

function tryEnterTagGame() {
  if (mode !== 'tag' || matchStarted || !meReady || !themReady || !theirSelfie) return;
  matchStarted = true;
  showGame();
  if (peer?.isHost) restart();
}

$('useSelfie').onclick = async () => {
  if (!pendingSelfie) return;
  goSideways();
  $('useSelfie').disabled = true;
  mySelfie = pendingSelfie;
  pendingSelfie = null;
  $('myThumb').src = mySelfie.thumb;
  $('selfieConfirmBtns').hidden = true;
  $('selfieWait').hidden = false;
  send({ t: 'selfie', descriptor: mySelfie.descriptor, thumb: mySelfie.thumb });
  selfieStatus('Selfie locked in!');
  updateSelfieWaitText();
  try {
    await openCamera('environment');
    backCamReady = true;
    meReady = true;
    send({ t: 'ready' });
    updateSelfieWaitText();
    tryEnterTagGame();
  } catch (e) {
    selfieStatus('Back camera failed: ' + (e.message || e));
  } finally {
    $('useSelfie').disabled = false;
  }
};

function showGame(remote) {
  $('lobby').hidden = true;
  $('selfie').hidden = true;
  $('game').hidden = false;
  $('selfieVideo').srcObject = null;
  // Duel and practice aim at a video by tapping; tag aims down the middle of your own camera.
  const main = mode === 'duel' ? (remote || remoteDuelStream) : stream;
  $('main').srcObject = main;
  $('main').classList.toggle('mirror', mode === 'practice');
  $('pip').srcObject = mode === 'duel' ? stream : null;
  $('pip').hidden = mode !== 'duel';
  $('fire').style.visibility = mode === 'tag' ? 'visible' : 'hidden';
  $('gun').style.display = mode === 'tag' ? '' : 'none';
  $('myName').textContent = myName();
  $('theirName').textContent = theirName;
  if (mode === 'tag' && theirSelfie?.thumb) {
    $('theirFace').src = theirSelfie.thumb;
    $('theirFace').hidden = false;
  } else {
    $('theirFace').hidden = true;
  }
  startScanLoop();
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
  rivalLock = null; scanResult = { entries: [], at: 0 };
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

function detect() {
  const v = $('main');
  if (!detector || !v.videoWidth || v.readyState < 2) return [];
  const now = performance.now();
  lastDetectTs = now > lastDetectTs ? now : lastDetectTs + 1;
  return detector.detectForVideo(v, lastDetectTs).landmarks;
}

function runFaceScan(poses) {
  if (mode !== 'tag' || !theirSelfie) return Promise.resolve(scanResult);
  if (scanPromise) return scanPromise;
  const v = $('main');
  const currentPoses = poses ?? detect();
  if (!currentPoses.length) {
    scanResult = { entries: [], at: performance.now() };
    return Promise.resolve(scanResult);
  }
  scanPromise = classifyPoses(v, currentPoses, theirSelfie.descriptor, rivalLock, performance.now())
    .then(res => {
      rivalLock = res.lock;
      scanResult = { entries: res.entries, at: performance.now() };
      return scanResult;
    })
    .catch(() => scanResult)
    .finally(() => { scanPromise = null; });
  return scanPromise;
}

function startScanLoop() {
  clearTimeout(scanTimer);
  if (mode !== 'tag') return;
  const tick = async () => {
    if (live && $('main').videoWidth && !scanPromise) await runFaceScan();
    if (mode === 'tag') scanTimer = setTimeout(tick, 300);
  };
  scanTimer = setTimeout(tick, 300);
}

function damage(zone) {
  sfx.hit();
  navigator.vibrate?.(80);
  if (mode === 'practice') {
    theirHp = Math.max(0, theirHp - DAMAGE[zone]); update();
    if (!theirHp) finish(true);
  } else send({ t: 'hit', zone });
}

async function shoot(x, y) { // x, y in video pixels
  const v = $('main');
  if (!live || performance.now() - lastShot < 350 || !v.videoWidth) return;
  if (reloading) return sfx.empty();
  lastShot = performance.now();
  ammo--; update();
  sfx.gun();
  animate($('gun'), 'kick');

  let zone = null, missedWhy = null;
  if (mode === 'tag') {
    const poses = detect();
    const res = performance.now() - scanResult.at < 180 && !scanPromise
      ? scanResult
      : await runFaceScan(poses);
    const rivalPoses = res.entries.filter(e => e.status === 'rival').map(e => e.pose);
    zone = hitTest({ x, y }, rivalPoses, v.videoWidth, v.videoHeight);
    if (!zone) {
      const otherPoses = res.entries.filter(e => e.status === 'other').map(e => e.pose);
      const unknownPoses = res.entries.filter(e => e.status === 'unknown').map(e => e.pose);
      if (hitTest({ x, y }, otherPoses, v.videoWidth, v.videoHeight)) missedWhy = 'other';
      else if (hitTest({ x, y }, unknownPoses, v.videoWidth, v.videoHeight)) missedWhy = 'unknown';
    }
  } else {
    zone = hitTest({ x, y }, detect(), v.videoWidth, v.videoHeight);
  }

  shots.push({ x, y, hit: !!zone, at: lastShot });
  if (zone) {
    banner(zone === 'head' ? 'HEADSHOT' : 'HIT', 700);
    damage(zone);
  } else if (missedWhy === 'other') {
    banner(`NOT ${theirName.toUpperCase()}!`, 700);
  } else if (missedWhy === 'unknown') {
    banner("CAN'T SEE FACE", 700);
  }
  if (!ammo && live) reload();
}

// Is the rival's chest visible within `reach` of the screen centre? (1 = anywhere on screen)
async function caught(reach) {
  const v = $('main'), c = $('fx');
  if (!v.videoWidth) return false;
  let targets;
  if (mode === 'tag') {
    const res = performance.now() - scanResult.at < 400 && !scanPromise ? scanResult : await runFaceScan();
    targets = res.entries.filter(e => e.status === 'rival').map(e => e.pose);
  } else {
    targets = detect();
  }
  const { s, ox, oy } = fit();
  return targets.some(p => {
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
  banner(kind === 'tnt' ? 'TNT SET! Keep them on screen' : 'GRENADE OUT! Aim at them', 1500);
  for (let at = 0; at < fuse; at += kind === 'tnt' ? 500 : 400) sfx.beep(at / 1000);
  fuses.push(setTimeout(async () => {
    sfx.boom(kind === 'tnt');
    flash('#ff9a1f'); animate($('stage'), 'shake');
    if (await caught(reach)) { banner(`${kind.toUpperCase()} HIT`, 900); damage(kind); }
  }, fuse));
}
$('grenade').onclick = () => throwBomb('grenade');
$('tnt').onclick = () => throwBomb('tnt');

// Tracker: beeps while the rival is on screen, panned to the side they are on.
setInterval(() => {
  const v = $('main');
  if (!live || !v.videoWidth) return;
  let p;
  if (mode === 'tag') {
    if (performance.now() - scanResult.at > 1500) return;
    p = scanResult.entries.find(e => e.status === 'rival')?.pose;
  } else {
    p = detect().find(p => (p[11].visibility ?? 1) > .5 && (p[12].visibility ?? 1) > .5);
  }
  if (!p) return;
  let x = (p[11].x + p[12].x) / 2;
  if (v.classList.contains('mirror')) x = 1 - x;
  sfx.track(Math.max(-1, Math.min(1, (x - .5) * 2)));
}, 700);

// Maps between video pixels and screen pixels for object-fit: cover (tag) or contain (duel/practice).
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

function drawTagBox(g, entry, s, ox, oy) {
  const bx = ox + entry.rect.x * s;
  const by = oy + entry.rect.y * s;
  const bs = entry.rect.size * s;
  g.save();
  g.font = 'bold 12px system-ui, sans-serif';
  g.textAlign = 'center';
  if (entry.status === 'rival') {
    const k = Math.min(20, bs * 0.25);
    g.strokeStyle = '#ff3d5a';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(bx, by + k); g.lineTo(bx, by); g.lineTo(bx + k, by);
    g.moveTo(bx + bs - k, by); g.lineTo(bx + bs, by); g.lineTo(bx + bs, by + k);
    g.moveTo(bx, by + bs - k); g.lineTo(bx, by + bs); g.lineTo(bx + k, by + bs);
    g.moveTo(bx + bs - k, by + bs); g.lineTo(bx + bs, by + bs); g.lineTo(bx + bs, by + bs - k);
    g.stroke();
    g.fillStyle = '#ff3d5a';
    const label = theirName.toUpperCase();
    const tw = g.measureText(label).width + 12;
    const ly = by < 68 ? by + 6 : by - 20;
    g.fillRect(bx + bs/2 - tw/2, ly, tw, 17);
    g.fillStyle = '#fff';
    g.fillText(label, bx + bs/2, ly + 13);
  } else {
    g.strokeStyle = entry.status === 'other' ? '#9aa0a6cc' : '#ffffff66';
    g.lineWidth = 2;
    g.setLineDash([5, 5]);
    g.strokeRect(bx, by, bs, bs);
    g.setLineDash([]);
    const label = entry.status === 'other' ? 'IGNORED' : 'FACE?';
    g.fillStyle = entry.status === 'other' ? '#161a24cc' : '#0008';
    const tw = g.measureText(label).width + 10;
    const ly = by < 68 ? by + 6 : by - 19;
    g.fillRect(bx + bs/2 - tw/2, ly, tw, 16);
    g.fillStyle = entry.status === 'other' ? '#cbd2da' : '#fffb';
    g.fillText(label, bx + bs/2, ly + 12);
  }
  g.restore();
}

(function draw() {
  requestAnimationFrame(draw);
  const c = $('fx'), g = c.getContext('2d'), v = $('main');
  c.width = c.clientWidth; c.height = c.clientHeight;
  if (mode === 'tag') {
    if (v.videoWidth && performance.now() - scanResult.at < 1500) {
      const { s, ox, oy } = fit();
      for (const e of scanResult.entries) drawTagBox(g, e, s, ox, oy);
    }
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
  if (m.t === 'selfie' && isValidDescriptor(m.descriptor)) {
    theirSelfie = {
      descriptor: m.descriptor,
      thumb: typeof m.thumb === 'string' && m.thumb.startsWith('data:image/') ? m.thumb : '',
    };
    updateSelfieWaitText();
    tryEnterTagGame();
  } else if (m.t === 'ready') {
    themReady = true;
    updateSelfieWaitText();
    tryEnterTagGame();
  } else if (m.t === 'unready') {
    themReady = false;
    updateSelfieWaitText();
  } else if (m.t === 'start') {
    if (!matchStarted && mode === 'tag') { matchStarted = true; showGame(); }
    newRound();
  } else if (m.t === 'incoming' && live && Object.hasOwn(BOMBS, m.kind)) {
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

function lost() { live = false; stopTimers(); clearTimeout(scanTimer); banner('Rival disconnected. Press Quit.'); }

function makePeer(id) {
  peer?.destroy();
  peer = new Peer(id);
  peer.on('error', e => {
    const text = e.type === 'peer-unavailable' ? 'No room with that code.' : 'Connection problem: ' + e.type;
    status(text);
    if (!$('selfie').hidden) selfieStatus(text);
    if (!$('game').hidden) banner(text);
    $('host').disabled = $('join').disabled = false;
  });
  return new Promise(ok => peer.on('open', ok));
}

// Android can lock sideways once fullscreen. iPhone can't, so it gets the "turn your phone" screen.
function goSideways() {
  if (!matchMedia('(pointer: coarse)').matches) return;
  document.documentElement.requestFullscreen?.().then(() => screen.orientation.lock?.('landscape')).catch(() => {});
}

async function guard(fn, lockLandscape = true) {
  unlock();
  if (lockLandscape) goSideways();
  $('host').disabled = $('join').disabled = true;
  try { await fn(); }
  catch (e) { status(e.message || String(e)); $('host').disabled = $('join').disabled = false; }
}

$('host').onclick = () => {
  const chosen = document.querySelector('[name=mode]:checked').value;
  return guard(async () => {
    await prepare(chosen);
  const code = Array.from(crypto.getRandomValues(new Uint8Array(5)), n => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[n % 32]).join('');
  status('Opening room…');
  await makePeer(PREFIX + code);
  peer.isHost = true;
  status(`Room code: ${code}. Waiting for your rival…`);
  if (mode === 'tag') {
    showSelfieScreen(code);
    startSelfieCamera().catch(e => selfieStatus(e.message || String(e)));
  }
  peer.on('connection', c => {
    if (conn) return c.on('open', () => c.close()); // two players only
    conn = c;
    c.on('data', m => {
      if (m.t !== 'hello') return onData(m);
      theirName = String(m.name).slice(0, 12);
      send({ t: 'welcome', name: myName(), mode });
      if (mode === 'tag') {
        syncSelfieState();
      } else {
        call = peer.call(c.peer, stream);
        call.on('stream', remote => {
          if (!$('game').hidden) return; // fires once per track
          remoteDuelStream = remote;
          showGame(remote); restart();
        });
      }
    });
    c.on('close', lost);
  });
}, chosen !== 'tag');
};

$('join').onclick = () => guard(async () => {
  const code = $('code').value.trim().toUpperCase();
  if (code.length !== 5) throw new Error('Enter the 5-character code.');
  status('Connecting…');
  await makePeer();
  conn = peer.connect(PREFIX + code, { reliable: true });
  let remoteStream, prepared = false, gotMode;
  const ready = new Promise(ok => gotMode = ok);
  const enter = () => { if (mode === 'duel' && prepared && remoteStream && $('game').hidden) showGame(remoteStream); };
  peer.on('call', async incoming => {
    call = incoming;
    await ready;
    if (mode !== 'duel') return;
    call.on('stream', r => { remoteStream = r; remoteDuelStream = r; enter(); });
    call.answer(stream);
  });
  conn.on('open', () => send({ t: 'hello', name: myName() }));
  conn.on('close', lost);
  conn.on('data', m => {
    if (m.t !== 'welcome') return onData(m);
    theirName = String(m.name).slice(0, 12);
    // The host picks the mode, so the camera is opened after we hear it.
    prepare(m.mode === 'tag' ? 'tag' : 'duel')
      .then(() => {
        prepared = true; gotMode();
        if (mode === 'tag') {
          showSelfieScreen(code);
          startSelfieCamera().catch(e => selfieStatus(e.message || String(e)));
        } else {
          enter();
        }
      })
      .catch(e => status(e.message || String(e)));
  });
}, false);
