const { placementPoints } = require('./match-point.cjs');
const { replayReason, reasons } = require('./replay.cjs');
const maps = ['World’s Edge', 'Storm Point', 'Olympus', 'E-District'];
const sampleScores = [
  ['NOVA', 'ノヴァ工科大', '#98e8a6', 38, 4], ['VOLT', 'ボルト大学', '#f4cc78', 35, 5],
  ['KITE', 'カイト学院', '#8eb6f8', 36, 3], ['RIFT', 'リフト工業大', '#d8a6ef', 31, 6],
  ['ORCA', 'オルカ大学', '#65d5db', 33, 2], ['LUMA', 'ルマ芸術大', '#f6a994', 32, 2],
  ['FROST', 'フロスト理科大', '#a9c4ea', 29, 4], ['PULSE', 'パルス大学', '#e6b3f5', 27, 4],
  ['LYNX', 'リンクス学院', '#dbdd89', 26, 3], ['AXIS', 'アクシス工科大', '#8ce3c7', 28, 1],
  ['EMBER', 'エンバー大学', '#eeaa7d', 25, 2], ['MOSS', 'モス大学', '#bbd397', 23, 3],
  ['DRIFT', 'ドリフト学院', '#9aa6f1', 22, 2], ['HALO', 'ヘイロー工業大', '#eccb83', 19, 3],
  ['ORBIT', 'オービット大学', '#a8c8fd', 20, 1], ['HUSH', 'ハッシュ学院', '#c8afe5', 17, 2],
  ['REED', 'リード大学', '#7cd5a3', 15, 1], ['SABLE', 'セーブル大学', '#c7afce', 13, 0],
  ['TIDE', 'タイド工科大', '#79c7e7', 11, 1], ['DUSK', 'ダスク学院', '#e7a6ab', 9, 0],
];

function sampleRoster() {
  return sampleScores.map(([id, name, color]) => ({
    id, name, color, players: ['Aki', 'Rin', 'Sora', 'Yui'].map(player => `${id}_${player}`),
  }));
}

function createMatch(now = Date.now(), roster = sampleRoster()) {
  const state = {
    roster,
    isDemo: true,
    teams: sampleScores.flatMap(([id, , , previousPoints, kills], index) => {
      const entry = roster.find(team => team.id === id);
      if (!entry) return [];
      const { logo, ...team } = entry;
      return [{ ...team, players: team.players.slice(0, 3), previousPoints, kills, placement: index >= 16 ? index + 1 : null }];
    }),
    scores: new Map(sampleScores.map(([id, , , points]) => [id, points])),
    preparing: false,
    matchNumber: 3,
    map: maps[0],
    mode: 'series',
    interval: 10,
    paused: false,
    visible: true,
    boards: {
      team: { visible: !!roster[0], demoDefault: true, teamId: roster[0]?.id, name: roster[0]?.name, color: roster[0]?.color, players: roster[0]?.players?.slice(0, 3) ?? [] },
      ad: { visible: false, imageKeys: [], intervalSec: 5 },
    },
    stale: false,
    simulating: false,
    simulationDue: null,
    finished: false,
    results: null,
    history: [],
    manualRevision: 0,
    replays: {},
    events: [],
  };
  resetRotation(state, now);
  addEvent(state, '模擬試合に接続しました', now);
  return state;
}

function createTournament(now, roster) {
  const state = createMatch(now, roster);
  return { ...state, isDemo: false, teams: [], scores: new Map(), preparing: true, matchNumber: 0,
    visible: false, boards: { ...state.boards, team: { ...state.boards.team, visible: false } }, events: [] };
}

function aliveTeams(state) {
  return state.teams.filter(team => team.placement === null && !team.absent);
}

function standings(state) {
  const remaining = aliveTeams(state).length;
  const rows = state.teams.map(team => {
    if (team.absent) return { ...team, positionPoints: null, matchPoints: 0, total: state.mode === 'series' ? team.previousPoints : 0 };
    const positionPoints = placementPoints[(team.placement ?? remaining) - 1];
    const matchPoints = team.kills + positionPoints;
    return { ...team, positionPoints, matchPoints,
      total: matchPoints + (state.mode === 'series' ? team.previousPoints : 0) };
  });
  return rankRows(rows);
}

function rankRows(rows) {
  rows.sort((a, b) => b.total - a.total);
  let rank = 0;
  return rows.map((row, index) => {
    if (row.total !== rows[index - 1]?.total) rank = index + 1;
    return { ...row, rank };
  });
}

function advancePage(state, now) {
  if (state.seen.size === state.teams.length) {
    state.seen.clear();
    state.page = 0;
  }
  state.pageIds = standings(state).filter(team => !state.seen.has(team.id)).slice(0, 4).map(team => team.id);
  for (const id of state.pageIds) state.seen.add(id);
  state.page += 1;
  state.deadline = now + state.interval * 1000;
  state.timeRemaining = state.interval * 1000;
}

function resetRotation(state, now) {
  state.seen = new Set();
  state.page = 0;
  advancePage(state, now);
}

function addEvent(state, text, now) {
  state.events.unshift({ text, time: now });
  state.events.length = Math.min(state.events.length, 8);
}

function recordKill(state, team, now) {
  team.kills += 1;
  addEvent(state, `${team.id} が1キル獲得`, now);
}

const score = points => Math.round(points * 10000) / 10000;

function finishMatch(state, now) {
  const match = state.teams.map(({ id, name, school, players, color, placement, kills, previousPoints, adjustment = 0, absent = false }) => {
    if (absent) return { id, name, school, players, color, placement: null, kills: null, positionPoints: null, previousPoints, adjustment: 0, absent, total: 0 };
    const positionPoints = placementPoints[placement - 1];
    return { id, name, school, players, color, placement, kills, positionPoints, previousPoints, adjustment, total: score(kills + positionPoints + adjustment) };
  }).sort((a, b) => (a.placement ?? 21) - (b.placement ?? 21));
  const series = new Map();
  for (const team of state.roster) {
    if (!state.scores.has(team.id)) continue;
    const previousPoints = state.scores.get(team.id);
    series.set(team.id, { id: team.id, name: team.name, school: team.school, color: team.color, previousPoints, matchPoints: null, total: previousPoints });
  }
  for (const team of match) {
    if (team.absent) continue;
    series.set(team.id, { id: team.id, name: team.name, school: team.school, color: team.color, previousPoints: team.previousPoints,
      positionPoints: team.positionPoints, kills: team.kills, matchPoints: team.total, total: score(team.previousPoints + team.total) });
  }
  state.finished = true;
  state.stale = false;
  state.simulating = false;
  state.simulationDue = null;
  state.results = { matchNumber: state.matchNumber, map: state.map, winner: match[0],
    match, series: rankRows([...series.values()]) };
  if (state.history.at(-1)?.matchNumber === state.matchNumber) state.history[state.history.length - 1] = state.results;
  else state.history.push(state.results);
  state.manualRevision += 1;
  addEvent(state, `${state.results.winner.id} がマッチ1位 · 結果確認`, now);
}

function validateManualRows(teams, input) {
  const rows = new Map(Array.isArray(input) ? input.map(row => [row?.id, row]) : []);
  if (rows.size !== teams.length || input?.length !== rows.size || teams.some(team => !rows.has(team.id))) {
    throw new Error('出場チームが変わりました。対象の試合を開き直してください。');
  }
  const presentCount = input.filter(row => row.absent !== true).length;
  if (!presentCount) throw new Error('着順を入力した出場チームが1チーム以上必要です。');
  const places = new Map();
  const rowErrors = Object.create(null);
  function report(id, message) { (rowErrors[id] ??= []).push(message); }
  for (const [id, row] of rows) {
    if (row.absent === true) continue;
    if (!Number.isInteger(row.placement) || row.placement < 1 || row.placement > presentCount) {
      report(id, `着順は1〜${presentCount}位を入力してください。`);
    } else if (places.has(row.placement)) {
      report(id, `${row.placement}位が重複しています。`);
      report(places.get(row.placement), `${row.placement}位が重複しています。`);
    } else places.set(row.placement, id);
    if (!Number.isSafeInteger(row.kills) || row.kills < 0) report(id, 'キル数は0以上の整数を入力してください。');
    if (!Number.isFinite(row.adjustment) || Math.abs(row.adjustment) > 99999) report(id, '調整点は±99999以内で入力してください。');
  }
  if (Object.keys(rowErrors).length) {
    throw Object.assign(new Error('入力内容を確認してください。'), { rowErrors });
  }
  return rows;
}

function confirmManualResult(state, action, now) {
  if (action.source !== 'manual' || state.matchNumber !== action.number || state.manualRevision !== action.revision || state.preparing) {
    throw new Error('対象の試合を開き直してください。');
  }
  const rows = validateManualRows(state.teams, action.rows);
  state.teams = state.teams.map(team => {
    const { placement, kills, adjustment, absent = false } = rows.get(team.id);
    return { ...team, absent: absent === true, placement: absent === true ? null : placement,
      kills: absent === true ? 0 : kills, adjustment: absent === true ? 0 : score(adjustment) };
  });
  finishMatch(state, now);
}

function replayMatch(state, action, now) {
  const number = state.matchNumber;
  if (state.isDemo || state.preparing || number !== action.number || action.revision !== state.manualRevision) {
    throw new Error('再試合にする現在の試合を確認し直してください。');
  }
  if (state.replays[number]) throw new Error('このラウンドは再試合済みです。2回目の試合は続行します。');
  const replay = replayReason(action);
  state.replays[number] = replay;
  state.history = state.history.filter(game => game.matchNumber !== number);
  state.teams = state.teams.map(team => ({ ...team, kills: 0, placement: null, adjustment: 0, absent: false }));
  state.manualRevision += 1;
  state.results = null;
  state.finished = false;
  resetRotation(state, now);
  addEvent(state, `第${number}試合を再試合 · ${reasons[replay.reason]}`, now);
}

function eliminate(state, team, now) {
  const activeTeams = aliveTeams(state);
  team.placement = activeTeams.length;
  addEvent(state, `${team.id} が脱落 · ${team.placement}位`, now);
  if (activeTeams.length !== 2) return;
  const winner = activeTeams.find(candidate => candidate !== team);
  winner.placement = 1;
  finishMatch(state, now);
}

function tick(state, now, random = Math.random) {
  if (state.preparing) return false;
  let changed = false;
  if (state.simulating && !state.stale && now >= state.simulationDue) {
    const active = aliveTeams(state);
    const scorer = active[Math.floor(random() * active.length)];
    recordKill(state, scorer, now);
    if (random() < 0.38) {
      const targets = active.filter(team => team !== scorer);
      eliminate(state, targets[Math.floor(random() * targets.length)], now);
    }
    if (state.simulating) state.simulationDue = now + 3600;
    changed = true;
  }
  if (!state.paused && now >= state.deadline) {
    advancePage(state, now);
    changed = true;
  }
  return changed;
}

function selectPlayers(team, players) {
  if (!Array.isArray(players) || players.length !== 3 || new Set(players).size !== 3
    || !players.every(player => team.players.includes(player))) {
    throw new Error(`${team.id}の登録済み選手を3名、重複なく選んでください。`);
  }
  return [...players];
}

function startMatch(state, lineup, now) {
  if (!state.preparing) throw new Error('試合準備から出場チームを選んでください。');
  if (!Array.isArray(lineup) || lineup.length < 2 || lineup.length > 20) {
    throw new Error('出場チームを2〜20チーム選んでください。');
  }
  const ids = new Set();
  const teams = lineup.map(entry => {
    const team = state.roster.find(candidate => candidate.id === entry?.id);
    if (!team || ids.has(team.id)) throw new Error('出場チームの選択が不正です。');
    ids.add(team.id);
    const { logo, ...details } = team;
    return { ...details, players: selectPlayers(team, entry.players), kills: 0, placement: null };
  });
  if (state.finished) {
    for (const team of state.results.series) state.scores.set(team.id, team.total);
  }
  state.teams = teams.map(team => ({ ...team, previousPoints: state.scores.get(team.id) ?? 0 }));
  const bannerTeam = state.teams.find(team => team.id === state.boards.team.teamId);
  if (bannerTeam) state.boards.team = { teamId: bannerTeam.id, name: bannerTeam.name, color: bannerTeam.color,
    players: bannerTeam.players, visible: state.boards.team.visible, demoDefault: state.boards.team.demoDefault };
  else state.boards.team.visible = false;
  state.matchNumber += 1;
  if (state.matchNumber > 1) state.map = maps[(maps.indexOf(state.map) + 1) % maps.length];
  state.preparing = false;
  state.finished = false;
  state.results = null;
  state.stale = false;
  state.paused = false;
  resetRotation(state, now);
  addEvent(state, `マッチ ${state.matchNumber} を開始 · ${teams.length}チーム`, now);
}

function applyAction(state, action, now) {
  if (!action || typeof action !== 'object') throw new Error('操作が不正です。');
  switch (action.type) {
    case 'settings':
      if (!['series', 'match'].includes(action.mode) || !Number.isInteger(action.interval)
        || action.interval < 2 || action.interval > 30) throw new Error('表示設定を確認してください。');
      if (action.mode !== state.mode) {
        state.mode = action.mode;
        state.interval = action.interval;
        resetRotation(state, now);
      } else if (action.interval !== state.interval) {
        state.interval = action.interval;
        state.timeRemaining = action.interval * 1000;
        state.deadline = now + state.timeRemaining;
      }
      break;
    case 'pause':
      if (state.paused) state.deadline = now + state.timeRemaining;
      else state.timeRemaining = Math.max(0, state.deadline - now);
      state.paused = !state.paused;
      break;
    case 'next':
      advancePage(state, now);
      break;
    case 'visibility':
      state.visible = !state.visible;
      break;
    case 'teamBoard': {
      const useRoster = state.preparing || action.useRoster;
      const candidateTeams = useRoster ? state.roster : state.teams;
      const entry = candidateTeams.find(team => team.id === action.team);
      if (!entry) throw new Error('紹介するチームを選んでください。');
      const players = useRoster ? selectPlayers(entry, action.players ?? entry.players.slice(0, 3)) : entry.players;
      state.boards.team = { visible: true, teamId: entry.id, name: entry.name, color: entry.color, players };
      break;
    }
    case 'adBoard': {
      state.boards.ad = { visible: true, imageKeys: action.imageKeys, intervalSec: action.intervalSec };
      break;
    }
    case 'hideBoard':
      if (!['team', 'ad'].includes(action.board)) throw new Error('ボードが見つかりません。');
      state.boards[action.board].visible = false;
      break;
    case 'simulation':
      if (state.preparing || state.finished || state.stale) throw new Error('現在は模擬イベントを開始できません。');
      state.simulating = !state.simulating;
      state.simulationDue = state.simulating ? now + 1500 : null;
      addEvent(state, state.simulating ? '自動シミュレーションを開始' : '自動シミュレーションを停止', now);
      break;
    case 'kill':
    case 'eliminate': {
      const team = aliveTeams(state).find(candidate => candidate.id === action.team);
      if (!team || state.preparing || state.stale) throw new Error('操作できる生存チームを選んでください。');
      if (action.type === 'kill') recordKill(state, team, now);
      else eliminate(state, team, now);
      break;
    }
    case 'signal':
      state.stale = !state.stale;
      if (state.simulating && !state.stale) state.simulationDue = now + 3600;
      addEvent(state, state.stale ? '模擬データの更新が停止' : '模擬データの更新が復旧', now);
      break;
    case 'prepareMatch':
      if (state.preparing) break;
      if (!state.isDemo && !state.finished) throw new Error('次戦を準備する前に、この試合の結果を確定してください。');
      state.preparing = true;
      state.simulating = false;
      state.simulationDue = null;
      addEvent(state, `マッチ ${state.matchNumber + 1} の出場チームを準備`, now);
      break;
    case 'startMatch':
      startMatch(state, action.lineup, now);
      break;
    case 'finishDemo': {
      if (state.preparing || state.finished) throw new Error('進行中の模擬試合を選んでください。');
      aliveTeams(state).sort((a, b) => b.kills - a.kills).forEach((team, index) => { team.placement = index + 1; });
      finishMatch(state, now);
      break;
    }
    case 'confirmManualResult':
      confirmManualResult(state, action, now);
      break;
    case 'replayMatch':
      replayMatch(state, action, now);
      break;
    case 'reset':
      return createMatch(now, state.roster);
    default:
      throw new Error('未対応の操作です。');
  }
  return state;
}

function view(state, now = Date.now()) {
  return {
    ...Object.fromEntries(['matchNumber', 'map', 'mode', 'interval', 'paused', 'visible', 'stale',
      'simulating', 'finished', 'events', 'pageIds', 'page', 'boards', 'preparing', 'roster', 'results', 'isDemo'].map(key => [key, state[key]])),
    nextMap: state.matchNumber ? maps[(maps.indexOf(state.map) + 1) % maps.length] : state.map,
    completedMatches: state.history.map(result => result.matchNumber), manualRevision: state.manualRevision,
    replayed: !!state.replays[state.matchNumber],
    remaining: state.finished ? 1 : aliveTeams(state).length,
    totalPages: Math.ceil(state.teams.length / 4),
    teams: standings(state),
    msLeft: state.paused ? state.timeRemaining : Math.max(0, state.deadline - now),
  };
}

module.exports = { createMatch, createTournament, applyAction, tick, view, sampleRoster, validateManualRows };
