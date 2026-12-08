const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const { mkdtempSync, rmdirSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { matchPointResults } = require('../match-point.cjs');
const { previewResult, finalCandidates } = require('../broadcast.cjs');
const { createTournament, applyAction, sampleRoster } = require('../match.cjs');
const { createLiveApi } = require('../liveapi.cjs');
const { receiveLiveApi } = require('../liveapi-websocket.cjs');
const { createOverstatSync } = require('../overstat-sync.cjs');

const tournament = { title: 'Test', division: 'Final', format: 'matchPoint', totalMatches: 5 };

function game(number, fields) {
  const match = fields.map(([id, placement, kills, adjustment]) => ({ id, placement, kills, adjustment }));
  return { matchNumber: number, match };
}

test('crossing 50 earns eligibility for the next round, whose winner ranks first regardless of points', () => {
  const history = [
    game(1, [['A', 1, 38], ['B', 2, 40], ['C', 3, 1]]),
    game(2, [['A', 2, 20], ['B', 1, 0], ['C', 3, 1]]),
    game(3, [['A', 2, 20], ['B', 1, 0], ['C', 3, 1]]),
    game(4, [['A', 1, 0], ['B', 2, 0]]),
  ];
  const results = matchPointResults(history);
  assert.equal(results[0].championKey, null);
  assert.equal(results[0].series[0].matchPoint, true);
  assert.equal(results[1].championKey, null);
  assert.equal(results.length, 3);
  const final = results.at(-1);
  assert.equal(final.championKey, 'B');
  assert.deepEqual(final.series.slice(0, 2).map(row => [row.id, row.rank, row.total]), [['B', 1, 73], ['A', 2, 108]]);
  assert.deepEqual(final.match.slice(0, 2).map(row => [row.id, row.rank, row.placement]), [['A', 1, 2], ['B', 2, 1]]);
  const preview = previewResult(final, tournament);
  assert.equal(finalCandidates({ tournament, match: { history } }, preview, [1, 2, 3]).leaders[0].id, 'B');
  const incomplete = matchPointResults([history[0], history[2]]).at(-1);
  assert.equal(incomplete.contiguous, false);
  assert.equal(incomplete.championKey, null);
});

test('ties use sorted match scores, followed by total kills, and keep an exact tie', () => {
  const bySecond = matchPointResults([
    game(1, [['A', 1, 8], ['B', 2, 11], ['C', 3, 13]]),
    game(2, [['A', 1, 3], ['B', 2, 3], ['C', 3, 0]]),
    game(3, [['A', 4, 0], ['B', 3, 1], ['C', 2, 4]]),
  ]).at(-1);
  assert.deepEqual(bySecond.series.map(row => [row.id, row.rank, row.total]), [['A', 1, 40], ['C', 2, 40], ['B', 3, 40]]);
  const byKills = matchPointResults([
    game(1, [['A', 1, 0], ['B', 2, 3], ['C', 3, 0]]),
    game(2, [['A', 3, 2], ['B', 2, 0], ['C', 1, 0]]),
  ]).at(-1);
  assert.deepEqual(byKills.series.slice(0, 2).map(row => [row.id, row.total]), [['B', 21], ['A', 21]]);
  const exactTie = matchPointResults([
    game(1, [['A', 1, 0], ['B', 2, 3]]), game(2, [['B', 1, 0], ['A', 2, 3]]),
  ]).at(-1);
  assert.deepEqual(exactTie.series.map(row => row.rank), [1, 1]);
});

test('a local replay removes the void score and keeps the round, lineup, and prior totals', () => {
  const roster = sampleRoster().slice(0, 2);
  const now = 1000;
  const state = createTournament(now, roster);
  const lineup = roster.map(({ id, players }) => ({ id, players: players.slice(0, 3) }));
  const apply = action => applyAction(state, action, now);
  const confirm = kills => apply({ type: 'confirmManualResult', source: 'manual', number: state.matchNumber,
    revision: state.manualRevision, rows: lineup.map(({ id }, index) => ({ id, placement: index + 1, kills, adjustment: 0 })) });
  apply({ type: 'startMatch', lineup });
  confirm(10);
  apply({ type: 'prepareMatch' });
  apply({ type: 'startMatch', lineup });
  confirm(30);
  const invalid = () => apply({ type: 'replayMatch', number: 2, revision: state.manualRevision, reason: 'early', beforeFirstRing: true, affected: 2 });
  assert.throws(invalid, /理由/);
  apply({ type: 'replayMatch', number: 2, revision: state.manualRevision, reason: 'early', beforeFirstRing: true, affected: 3 });
  assert.equal(state.matchNumber, 2);
  assert.deepEqual(state.history.map(result => result.matchNumber), [1]);
  assert.equal(state.teams[0].previousPoints, 22);
  confirm(2);
  assert.equal(state.results.series[0].total, 36);
  assert.throws(invalid, /再試合済み/);
});

test('Overstat binds registered teams and excludes a replay while keeping original source IDs for correction', t => {
  const dir = mkdtempSync(join(tmpdir(), 'apex-test-'));
  const file = join(dir, 'overstat.json');
  t.after(() => {
    rmSync(file, { force: true });
    rmdirSync(dir);
  });
  const roster = sampleRoster().slice(0, 2);
  const entries = [{ key: 'blue owls', name: 'Blue Owls' }, { key: 'silver cats', name: 'Silver Cats' }];
  const matches = [1, 2].map(number => ({ number, map: 'Test', rows: entries.map((entry, index) => ({
    ...entry, placement: index + 1, kills: number * 3 + index,
  })) }));
  writeFileSync(file, JSON.stringify({ enabled: true, source: { id: 't1', canonical: 'https://overstat.gg/tournament/test/1',
    title: 'Test', placementPoints: { 1: 12, 2: 9 }, killPoint: 1, entries, matches } }));
  const sync = createOverstatSync(file, () => {});
  const act = action => sync.action(action, 5, roster, true);
  const view = () => sync.view(roster, true);
  act({ type: 'bindOverstat', source: 't1', key: entries[0].key, team: roster[0].id });
  assert.equal(view().results.match[0].id, roster[0].id);
  assert.throws(() => act({ type: 'bindOverstat', source: 't1', key: entries[1].key, team: roster[0].id }), /割り当て済み/);
  act({ type: 'replayMatch', source: 't1', number: 2, revision: view().status.revision, reason: 'lobby' });
  assert.deepEqual(view().history.map(result => result.matchNumber), [1]);
  assert.deepEqual(view().status.discarded, [2]);
  const pending = view().status.manualInput;
  assert.equal(pending.number, 2);
  assert.equal(pending.sourceNumber, 3);
  act({ type: 'confirmManualResult', source: 'overstat', number: 2, revision: pending.revision,
    rows: entries.map((entry, index) => ({ id: entry.key, placement: index + 1, kills: 0, adjustment: 0 })) });
  act({ type: 'correctOverstat', number: 2, revision: view().status.revision,
    rows: entries.map((entry, index) => ({ key: entry.key, placement: index + 1, kills: 2, adjustment: 0 })) });
  assert.equal(view().results.sourceNumber, 3);
  assert.equal(view().results.match[0].total, 14);
  assert.equal(view().results.series[0].total, 29);
  assert.throws(() => act({ type: 'replayMatch', source: 't1', number: 2, revision: view().status.revision, reason: 'lobby' }), /再試合済み/);
  const markUnpublished = excludeUnpublished => act({ type: 'replayMatch', source: 't1', number: 3,
    revision: view().status.revision, reason: 'lobby', replayScope: 'pending', excludeUnpublished });
  assert.throws(() => markUnpublished(false), /公開状況/);
  markUnpublished(true);
  assert.equal(view().status.pendingReplay, null);
  assert.equal(view().status.manualInput.number, 3);
  assert.equal(view().status.manualInput.sourceNumber, 4);
  assert.throws(() => markUnpublished(true), /再試合済み/);
});

test('LiveAPI uses observer target, absolute kills, roster bindings, and one match at a time', () => {
  const live = createLiveApi();
  const roster = sampleRoster().slice(0, 2);
  const previous = roster.map(({ id }, index) => ({ id, total: index ? 50 : 10 }));
  const player = (teamId, name, teamName) => ({ teamId, name, teamName });
  const a = player(2, 'A', 'Team 1');
  const b = player(3, 'B', 'The Owls');
  const emit = event => live.message(Buffer.from(JSON.stringify(event)), 1);
  let bindings = {};
  const view = () => live.view(roster, bindings, previous, 2, true);
  live.connect();
  emit({ category: 'matchSetup', timestamp: 1000, serverID: '123' });
  emit({ category: 'characterSelected', player: a });
  emit({ category: 'observerSwitched', target: b, targetTeam: [b] });
  assert.equal(view().observed.name, b.teamName);
  assert.equal(view().observed.rank, null);
  for (const [index, slot] of [2, 3].entries()) {
    const change = live.bind({ round: view().round, slot, team: roster[index].id }, roster, bindings);
    bindings = change.bindings;
    change.apply();
  }
  for (const newValue of [1, 3, 3]) emit({ category: 'playerStatChanged', player: b, statName: 'kills', newValue });
  assert.equal(view().observed.rank, 1);
  assert.equal(view().observed.kills, 3);
  assert.equal(view().observed.matchPoint, true);
  assert.equal(view().observed.total, 62);
  emit({ category: 'squadEliminated', squad: [a] });
  assert.equal(view().observed.total, 65);
  emit({ category: 'matchStateEnd', winner: [b] });
  assert.equal(view().observed, null);
  live.reset();
  assert.equal(emit({ category: 'matchSetup', timestamp: 1000, serverID: '123' }), false);
  emit({ category: 'matchSetup', timestamp: 2000, serverID: '123' });
  emit({ category: 'observerSwitched', target: b });
  assert.equal(view().observed.id, roster[1].id);
  assert.equal(view().observed.kills, 0);
  live.disconnect();
  assert.equal(view().observed, null);
});

test('the LiveAPI WebSocket reader accepts split masked frames and sends pong', () => {
  const socket = new EventEmitter();
  const writes = [];
  socket.write = data => writes.push(data);
  socket.destroy = () => assert.fail('valid input closed the connection');
  const received = [];
  const request = { headers: { upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' } };
  assert.equal(receiveLiveApi(request, socket, Buffer.alloc(0), (buffer, type) => received.push([buffer.toString(), type]), () => {}), true);
  assert.match(writes[0], /101 Switching Protocols/);
  function masked(opcode, value) {
    return Buffer.concat([Buffer.from([opcode, 0x80 | value.length, 1, 2, 3, 4]),
      Buffer.from([...Buffer.from(value)].map((byte, index) => byte ^ (index % 4 + 1)))]);
  }
  const first = masked(1, '{"category":');
  socket.emit('data', first.subarray(0, 3));
  socket.emit('data', Buffer.concat([first.subarray(3), masked(0x89, '!'), masked(0x80, '"init"}')]));
  assert.deepEqual(received, [['{"category":"init"}', 1]]);
  assert.deepEqual(writes[1], Buffer.from([0x8a, 1, 33]));
});
