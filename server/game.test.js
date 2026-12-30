import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Room, newCode, BOMBS } from './game.js';

function setup(names = ['Ann', 'Bo']) {
  let time = 0;
  const room = new Room('123456', { countdown: 0, now: () => time });
  const inbox = names.map(() => []);
  const ids = names.map((n, i) => room.join(n, m => inbox[i].push(m)));
  return { room, ids, inbox, tick: ms => time += ms, player: i => room.players.get(ids[i]) };
}
async function live(names) {
  const s = setup(names);
  for (const id of s.ids) s.room.handle(id, { t: 'ready', ready: true });
  s.room.handle(s.ids[0], { t: 'start' });
  await new Promise(r => setTimeout(r, 5));
  return s;
}

test('codes are 6 digits', () => assert.match(newCode(new Map()), /^\d{6}$/));

test('players get different teams and names', () => {
  const s = setup(['Sam', 'Sam', 'Jo']);
  assert.deepEqual([0, 1, 2].map(i => [s.player(i).team, s.player(i).name]),
    [['red', 'Sam'], ['blue', 'Sam 2'], ['red', 'Jo']]);
});

test('only the host can start, and both teams need a player', () => {
  const s = setup();
  s.room.handle(s.ids[1], { t: 'start' });
  assert.equal(s.room.phase, 'lobby');
  s.room.handle(s.ids[1], { t: 'team', team: 'red' });
  s.room.handle(s.ids[0], { t: 'start' });
  assert.equal(s.room.phase, 'lobby');
});

test('nobody starts until every phone has scanned', () => {
  const s = setup();
  s.room.handle(s.ids[0], { t: 'ready', ready: true });
  s.room.handle(s.ids[0], { t: 'start' });
  assert.equal(s.room.phase, 'lobby');
  assert.match(s.inbox[0].at(-1).message, /Bo/);
});

test('server applies damage and ignores teammates, fast fire and fake zones', async () => {
  const s = await live(['Ann', 'Bo', 'Cy']);
  const [a, b, c] = s.ids;
  s.room.handle(a, { t: 'fire', target: c, zone: 'head' }); // teammate
  assert.equal(s.player(2).hp, 100);
  s.tick(400);
  s.room.handle(a, { t: 'fire', target: b, zone: 'body' });
  s.room.handle(a, { t: 'fire', target: b, zone: 'body' }); // too fast
  assert.equal(s.player(1).hp, 80);
  s.tick(400);
  s.room.handle(a, { t: 'fire', target: b, zone: 'tnt' });
  assert.equal(s.player(1).hp, 80);
  s.room.stop();
});

test('bombs need a throw, a full fuse, and the limit holds', async () => {
  const s = await live();
  const [a, b] = s.ids;
  s.room.handle(a, { t: 'blast', kind: 'tnt', targets: [b] });
  s.room.handle(a, { t: 'throw', kind: 'tnt' });
  s.room.handle(a, { t: 'blast', kind: 'tnt', targets: [b] }); // early
  assert.equal(s.player(1).hp, 100);
  s.tick(BOMBS.tnt.fuse);
  s.room.handle(a, { t: 'blast', kind: 'tnt', targets: [b, b] });
  assert.equal(s.player(1).hp, 40);
  s.room.handle(a, { t: 'throw', kind: 'tnt' });
  assert.equal(s.player(0).left.tnt, 0);
  s.room.stop();
});

test('last team standing wins, and nothing counts afterwards', async () => {
  const s = await live();
  const [a, b] = s.ids;
  for (let i = 0; i < 3; i++) { s.tick(400); s.room.handle(a, { t: 'fire', target: b, zone: 'head' }); }
  assert.equal(s.room.phase, 'over');
  assert.equal(s.room.winner, 'red');
  s.room.handle(b, { t: 'fire', target: a, zone: 'head' });
  assert.equal(s.player(0).hp, 100);
  s.room.handle(a, { t: 'again' });
  assert.equal(s.room.phase, 'lobby');
  assert.equal(s.player(1).hp, 100);
});

test('leaving mid-match hands the win to the other team', async () => {
  const s = await live();
  s.room.leave(s.ids[0]);
  assert.equal(s.room.winner, 'blue');
  assert.equal(s.room.hostId, s.ids[1]);
});
