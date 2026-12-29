import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDb, PIN } from './db.mjs';

async function fresh() {
  const g = await makeDb();
  g.host = await g.call('hostLogin', PIN);
  g.h = (fn, ...a) => g.call(fn, g.host, ...a);
  g.q = async () => (await g.h('hostSaveQuestion', { text: 'Q', options: ['a', 'b', 'c'] })).num;
  g.lb = async () => (await g.h('hostGetAll')).leaderboard;
  return g;
}
const EXPECTED = [
  [1, 'Test Cara', 300, 0, true], [1, 'Test Hal', 300, 0, true],
  [3, 'Test Ana', 200, 1, true], [3, 'Test Ben', 200, 1, true],
  [5, 'Test Ivy', 100, 0, true], [6, 'Test Eve', 0, 0, true], [6, 'Test Jo', 0, 0, true],
  [8, 'Test Dan', 0, 2, false], [9, 'Test Fay', 0, 3, false],
];
const rows = (lb) => lb.map((r) => [r.rank, r.name, r.points, r.matches, r.prize]);

test('3-round test: points, tie-breaker, shared ranks and prizes', async () => {
  const g = await fresh();
  const { questions } = await g.h('hostLoadTest');
  for (const [i, n] of questions.entries()) {
    await g.h('hostSetStatus', n, 'open');
    await g.h('hostPick', n, 'ABC'[i]);
    for (const s of ['locked', 'revealed']) await g.h('hostSetStatus', n, s);
  }
  assert.deepEqual(rows(await g.lb()), EXPECTED);
  await g.h('hostSetStatus', questions[0], 'pending'); // un-revealing takes its points back
  assert.equal((await g.lb()).find((r) => r.name === 'Test Cara').points, 200);
});

test('reset clears players and test questions, keeps real ones as pending', async () => {
  const g = await fresh();
  const n = await g.q();
  await g.h('hostLoadTest');
  await g.h('hostSetStatus', n, 'open');
  await g.h('hostReset');
  const all = await g.h('hostGetAll');
  assert.deepEqual(all.questions.map((q) => [q.num, q.status]), [[n, 'pending']]);
  assert.deepEqual([all.leaderboard, all.current], [[], null]);
});

test('join: duplicates rejected, same token rejoins, max 20', async () => {
  const g = await fresh();
  const a = await g.call('joinGame', ' Ann   Lee ', '');
  assert.equal(a.name, 'Ann Lee');
  await assert.rejects(g.call('joinGame', 'ann lee', ''), /already taken/);
  assert.deepEqual(await g.call('joinGame', 'ann lee', a.token), a);
  await assert.rejects(g.call('joinGame', '  ', ''), /1–24/);
  await assert.rejects(g.call('joinGame', 'x'.repeat(25), ''), /1–24/);
  for (let i = 0; i < 19; i++) await g.call('joinGame', 'P' + i, '');
  await assert.rejects(g.call('joinGame', 'One more', ''), /full/);
});

test('the pick and counts stay secret until the reveal, for phones and the TV', async () => {
  const g = await fresh();
  const n = await g.q();
  const p = await g.call('joinGame', 'Bo', '');
  for (const s of ['open', 'locked']) {
    await g.h('hostSetStatus', n, s);
    await g.h('hostPick', n, 'B');
    for (const q of [(await g.call('getPlayerState', p.name, p.token)).question, (await g.call('getBoard')).question]) {
      assert.equal(q.status, s);
      assert.ok(!('pick' in q) && !('counts' in q));
    }
  }
  await g.h('hostSetStatus', n, 'revealed');
  const q = (await g.call('getBoard')).question;
  assert.deepEqual([q.pick, q.counts, q.revealMs], ['B', [0, 0, 0], 3500]);
});

test('answers: only while open, last one counts, bad ones refused, no rank on phones', async () => {
  const g = await fresh();
  const n = await g.q();
  const p = await g.call('joinGame', 'Bo', '');
  const send = (a, tok = p.token) => g.call('submitAnswer', p.name, tok, n, a);
  await assert.rejects(send('B'), /not active/);
  await g.h('hostSetStatus', n, 'open');
  await assert.rejects(send('D'), /Invalid/);
  await assert.rejects(send('AB'), /Invalid/);
  await assert.rejects(send('B', 'wrong'), /join again/);
  await g.h('hostPick', n, 'A');
  await send('A'); await send('B');
  await g.h('hostSetStatus', n, 'locked');
  await assert.rejects(send('C'), /locked/);
  await g.h('hostSetStatus', n, 'revealed');
  const st = await g.call('getPlayerState', p.name, p.token);
  assert.deepEqual([st.myAnswer, st.result, st.me], ['B', 'diff', { points: 100, matches: 0 }]);
});

test('the host picks live: only during the round, can change it, and no reveal without it', async () => {
  const g = await fresh();
  const n = await g.q();
  const pick = async () => (await g.h('hostGetAll')).questions[0].pick;
  await assert.rejects(g.h('hostPick', n, 'A'), /only while/);
  await g.h('hostSetStatus', n, 'open');
  await assert.rejects(g.h('hostPick', n, 'D'), /Invalid/);
  await assert.rejects(g.h('hostSetStatus', n, 'revealed'), /your own answer first/);
  await g.h('hostPick', n, 'A'); await g.h('hostPick', n, 'B');
  await g.h('hostSetStatus', n, 'locked');
  await g.h('hostPick', n, 'C');
  await g.h('hostSetStatus', n, 'open'); // reopening keeps the pick
  assert.equal(await pick(), 'C');
  await g.h('hostSetStatus', n, 'revealed');
  await assert.rejects(g.h('hostPick', n, 'A'), /only while/);
  await g.h('hostSetStatus', n, 'open'); // playing it again starts without one
  assert.equal(await pick(), null);
});

test('an answer the host picked cannot be edited away mid-round', async () => {
  const g = await fresh();
  const q = { text: 'Q', options: ['a', 'b', 'c', 'd'] };
  const { num } = await g.h('hostSaveQuestion', q);
  await g.h('hostSetStatus', num, 'open'); await g.h('hostPick', num, 'D');
  await assert.rejects(g.h('hostSaveQuestion', { ...q, num, options: ['a', 'b', 'c'] }), /picked/);
  await g.h('hostSaveQuestion', { ...q, num, text: 'Q2' });
  assert.equal((await g.h('hostGetAll')).questions[0].pick, 'D');
});

test('timer: late answers refused, 0 turns it off, reopening restarts it', async () => {
  const g = await fresh();
  const n = await g.q();
  const p = await g.call('joinGame', 'Bo', '');
  await assert.rejects(g.h('hostSetTimer', 500), /0 and 300/);
  await g.h('hostSetTimer', 10);
  await g.h('hostSetStatus', n, 'open');
  const age = () => g.db.exec("update game.state set opened_at = now() - interval '20 seconds'");
  await age();
  await assert.rejects(g.call('submitAnswer', p.name, p.token, n, 'B'), /Time's up/);
  await g.h('hostSetStatus', n, 'open');
  await g.call('submitAnswer', p.name, p.token, n, 'B');
  await age(); await g.h('hostSetTimer', 0);
  await g.call('submitAnswer', p.name, p.token, n, 'C');
});

test('leaderboard is not sent to the TV link until shown; opening a question hides it', async () => {
  const g = await fresh();
  const n = await g.q();
  await g.call('joinGame', 'Bo', '');
  assert.deepEqual((await g.call('getBoard')).leaderboard, []);
  assert.deepEqual((await g.call('getBoard')).players, ['Bo']);
  await g.h('hostSetLeaderboard', true);
  assert.equal((await g.call('getBoard')).leaderboard.length, 1);
  await g.h('hostSetStatus', n, 'open');
  const b = await g.call('getBoard');
  assert.deepEqual([b.showLeaderboard, b.leaderboard], [false, []]);
});

test('questions: add, edit, icons, checks, delete; opening one locks the other', async () => {
  const g = await fresh();
  const save = (q) => g.h('hostSaveQuestion', { text: 'Q', options: ['a', 'b', 'c', ''], icons: ['🍖', '', '🍉', '🎉'], ...q });
  const { num: n } = await save({});
  assert.deepEqual((await g.h('hostGetAll')).questions[0].icons, ['🍖', '', '🍉']);
  await save({ num: n, options: ['a', 'b', 'c', 'd'] });
  assert.equal((await g.h('hostGetAll')).questions[0].options.length, 4);
  await assert.rejects(save({ options: ['a', '', 'c', 'd'] }), /in order/);
  await assert.rejects(save({ options: ['a', 'b'] }), /3 or 4/);
  await assert.rejects(save({ text: ' ' }), /text is required/);
  const { num: m } = await save({});
  await g.h('hostSetStatus', n, 'open'); await g.h('hostSetStatus', m, 'open');
  assert.deepEqual((await g.h('hostGetAll')).questions.map((q) => q.status), ['locked', 'open']);
  const p = await g.call('joinGame', 'Bo', '');
  await g.call('submitAnswer', p.name, p.token, m, 'B');
  await assert.rejects(g.h('hostDeleteQuestion', m), /has answers/);
  await g.h('hostDeleteQuestion', n);
  assert.equal((await g.h('hostGetAll')).questions.length, 1);
});

test('removing a player deletes their answers; their phone must join again', async () => {
  const g = await fresh();
  const n = await g.q();
  const p = await g.call('joinGame', 'Ben', '');
  await g.h('hostSetStatus', n, 'open');
  await g.call('submitAnswer', p.name, p.token, n, 'B');
  await assert.rejects(g.h('hostRemovePlayer', 'Nobody'), /not found/);
  await g.h('hostRemovePlayer', ' ben ');
  assert.equal((await g.call('getBoard')).question.answeredCount, 0);
  await assert.rejects(g.call('getPlayerState', p.name, p.token), /join again/);
});

test('every host request needs a login', async () => {
  const g = await fresh();
  for (const fn of ['hostGetAll', 'hostSaveQuestion', 'hostDeleteQuestion', 'hostSetStatus', 'hostPick', 'hostReset', 'hostLoadTest',
    'hostSetTimer', 'hostSetLeaderboard', 'hostRemovePlayer', 'hostChangePin'])
    for (const t of ['nope', null, PIN]) await assert.rejects(g.call(fn, t, 1, 'open'), /log in/, fn);
});

test('wrong PINs are limited, but a logged-in host keeps control', async () => {
  const g = await fresh();
  for (let i = 0; i < 10; i++) await assert.rejects(g.call('hostLogin', 'bad' + i), /Wrong host PIN/);
  await assert.rejects(g.call('hostLogin', PIN), /Too many/);
  assert.ok(await g.h('hostGetAll'));
});

test('changing the PIN logs out other devices', async () => {
  const g = await fresh();
  const other = await g.call('hostLogin', PIN);
  await assert.rejects(g.h('hostChangePin', '2027'), /at least 6/);
  await g.h('hostChangePin', 'new-secret');
  await assert.rejects(g.call('hostGetAll', other), /log in/);
  await assert.rejects(g.call('hostLogin', PIN), /Wrong/);
  assert.ok(await g.call('hostLogin', 'new-secret'));
});

test('website visitors cannot read the tables or helpers directly', async () => {
  const g = await fresh();
  await g.db.exec('set role anon');
  assert.ok((await g.raw('getBoard')).result);
  for (const sql of ['select * from game.questions', 'select game.host_all()', "select game.set_pin('hacked1')"])
    await assert.rejects(g.db.query(sql), /permission denied/);
});
