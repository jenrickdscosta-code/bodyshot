// The referee. It owns health, ammo, teams and match status; phones only report what they saw.
// It cannot see the cameras, so it trusts a phone about WHO was in the crosshair.
import { randomInt } from 'node:crypto';
import { DAMAGE } from '../hit.js';

export const MAX_PLAYERS = 8;
export const TEAMS = ['red', 'blue'];
const MAG = 6, FIRE_GAP = 300, RELOAD = 1500;
export const BOMBS = { grenade: { count: 2, fuse: 2000 }, tnt: { count: 1, fuse: 5000 } };
const GUN_ZONES = ['head', 'body', 'limb'];

export const newCode = taken => {
  let code;
  do code = String(randomInt(0, 1e6)).padStart(6, '0'); while (taken.has(code));
  return code;
};

export class Room {
  constructor(code, { countdown = 10000, now = Date.now } = {}) {
    Object.assign(this, { code, countdown, now, players: new Map(), phase: 'lobby', winner: null, nextId: 1, score: { red: 0, blue: 0 } });
  }

  join(name, send) {
    if (this.phase !== 'lobby') throw new Error('That match has already started.');
    if (this.players.size >= MAX_PLAYERS) throw new Error('That room is full.');
    const all = [...this.players.values()];
    const base = String(name ?? '').trim().slice(0, 12) || 'Player';
    let unique = base;
    for (let n = 2; all.some(p => p.name === unique); n++) unique = `${base} ${n}`;
    const count = t => all.filter(p => p.team === t).length;
    const p = { id: this.nextId++, name: unique, ready: false, team: count('blue') < count('red') ? 'blue' : 'red', send, connected: true };
    this.reset(p);
    this.players.set(p.id, p);
    this.hostId ??= p.id;
    send({ t: 'joined', you: p.id, code: this.code });
    this.broadcastState();
    return p.id;
  }

  reset(p) {
    clearTimeout(p.reloadTimer);
    Object.assign(p, { hp: 100, ammo: MAG, reloading: false, lastShot: -Infinity, pending: {}, left: { grenade: BOMBS.grenade.count, tnt: BOMBS.tnt.count } });
  }

  broadcast(msg, filter = () => true) {
    for (const p of this.players.values()) if (p.connected && filter(p)) p.send(msg);
  }

  broadcastState() {
    this.broadcast({
      t: 'state', phase: this.phase, winner: this.winner, hostId: this.hostId, score: this.score,
      countdown: this.countdown / 1000,
      players: [...this.players.values()].map(({ id, name, team, ready, hp, connected }) => ({ id, name, team, ready, hp, connected })),
    });
  }

  sendSelf(p) {
    if (p.connected) p.send({ t: 'you', ammo: p.ammo, reloading: p.reloading, left: p.left });
  }

  handle(id, msg) {
    const p = this.players.get(id);
    if (!p) return;
    const fighting = this.phase === 'live' && p.hp > 0;
    switch (msg.t) {
      case 'team':
        if (this.phase === 'lobby' && TEAMS.includes(msg.team)) { p.team = msg.team; this.broadcastState(); }
        break;
      case 'ready': // this phone has scanned every opponent
        if (this.phase === 'lobby') { p.ready = msg.ready === true; this.broadcastState(); }
        break;
      case 'start': return this.start(p);
      case 'again':
        if (id === this.hostId && this.phase === 'over') {
          this.phase = 'lobby'; this.winner = null;
          for (const [pid, q] of this.players) q.connected ? this.reset(q) : this.players.delete(pid);
          this.broadcastState();
        }
        break;
      case 'fire': if (fighting) this.fire(p, msg); break;
      case 'reload': if (fighting) this.reload(p); break;
      case 'throw': if (fighting) this.throwBomb(p, msg.kind); break;
      case 'blast': if (this.phase === 'live') this.blast(p, msg); break; // a dead thrower's bomb still goes off
    }
  }

  start(p) {
    if (p.id !== this.hostId || this.phase !== 'lobby') return;
    const ready = TEAMS.every(t => [...this.players.values()].some(q => q.team === t));
    if (!ready) return p.send({ t: 'error', message: 'Each team needs at least one player.' });
    const waiting = [...this.players.values()].filter(q => !q.ready).map(q => q.name);
    if (waiting.length) return p.send({ t: 'error', message: `Still scanning: ${waiting.join(', ')}` });
    for (const q of this.players.values()) { this.reset(q); this.sendSelf(q); }
    this.phase = 'countdown';
    this.broadcastState();
    this.timer = setTimeout(() => { this.phase = 'live'; this.broadcastState(); }, this.countdown);
  }

  fire(p, { target, zone }) {
    const now = this.now();
    if (p.reloading || !p.ammo || now - p.lastShot < FIRE_GAP) return;
    p.lastShot = now;
    p.ammo--;
    if (GUN_ZONES.includes(zone)) this.damage(p, target, zone);
    if (!p.ammo && this.phase === 'live') this.reload(p); else this.sendSelf(p);
  }

  reload(p) {
    if (p.reloading || p.ammo === MAG) return;
    p.reloading = true;
    this.sendSelf(p);
    p.reloadTimer = setTimeout(() => { p.ammo = MAG; p.reloading = false; this.sendSelf(p); }, RELOAD);
  }

  throwBomb(p, kind) {
    if (!Object.hasOwn(BOMBS, kind) || !p.left[kind] || p.pending[kind] !== undefined) return;
    p.left[kind]--;
    p.pending[kind] = this.now();
    this.sendSelf(p);
    this.broadcast({ t: 'incoming', kind }, q => q.team !== p.team);
  }

  blast(p, { kind, targets }) {
    if (!Object.hasOwn(BOMBS, kind) || p.pending[kind] === undefined) return;
    const age = this.now() - p.pending[kind], { fuse } = BOMBS[kind];
    if (age < fuse - 400) return; // too early, keep it armed
    delete p.pending[kind];
    if (age > fuse + 5000 || !Array.isArray(targets)) return;
    for (const target of new Set(targets.slice(0, MAX_PLAYERS))) if (this.phase === 'live') this.damage(p, target, kind);
  }

  damage(by, targetId, zone) {
    const target = this.players.get(targetId);
    if (this.phase !== 'live' || !target || !target.connected || !target.hp || target.team === by.team) return;
    target.hp = Math.max(0, target.hp - DAMAGE[zone]);
    this.broadcast({ t: 'hit', by: by.id, target: target.id, zone });
    this.checkWin();
    this.broadcastState();
  }

  checkWin() {
    if (this.phase !== 'live' && this.phase !== 'countdown') return;
    const standing = TEAMS.filter(t => [...this.players.values()].some(p => p.team === t && p.hp > 0));
    if (standing.length === 2) return;
    this.stop();
    this.phase = 'over';
    this.winner = standing[0] ?? null;
    if (this.winner) this.score[this.winner]++;
  }

  stop() {
    clearTimeout(this.timer);
    for (const p of this.players.values()) clearTimeout(p.reloadTimer);
  }

  leave(id) {
    const p = this.players.get(id);
    if (!p) return;
    clearTimeout(p.reloadTimer);
    p.connected = false;
    if (this.phase === 'lobby') this.players.delete(id); else p.hp = 0;
    if (id === this.hostId) this.hostId = [...this.players.values()].find(q => q.connected)?.id;
    this.checkWin();
    this.broadcastState();
  }

  get empty() { return ![...this.players.values()].some(p => p.connected); }
}
