const placementPoints = [12, 9, 7, 5, 4, 3, 3, 2, 2, 2, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0];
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
    teams: sampleScores.map(([id, , , previousPoints, kills], index) => ({
      ...roster.find(entry => entry.id === id), previousPoints, kills, placement: index >= 16 ? index + 1 : null,
    })).filter(team => team.id).map(team => ({ ...team, players: team.players.slice(0, 3) })),
    scores: new Map(sampleScores.map(([id, , , points]) => [id, points])),
    preparing: false,
    matchNumber: 3,
    map: maps[0],
    mode: 'series',
    interval: 6,
    paused: false,
    visible: true,
    boards: {
      team: { visible: false, teamId: roster[0]?.id },
      ad: { visible: false, title: '', detail: '', imageKey: null },
    },
    stale: false,
    simulating: false,
    simulationDue: null,
    finished: false,
    results: null,
    resultOnAir: null,
    events: [],
  };
  resetRotation(state, now);
  addEvent(state, '模擬試合に接続しました', now);
  return state;
}

function aliveTeams(state) {
  return state.teams.filter(team => team.placement === null);
}

function standings(state) {
  const remaining = aliveTeams(state).length;
  const rows = state.teams.map(team => {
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

function finishMatch(state, now) {
  const match = state.teams.map(({ id, name, color, placement, kills, previousPoints }) => {
    const positionPoints = placementPoints[placement - 1];
    return { id, name, color, placement, kills, positionPoints, previousPoints, total: kills + positionPoints };
  }).sort((a, b) => a.placement - b.placement);
  const series = new Map();
  for (const team of state.roster) {
    if (!state.scores.has(team.id)) continue;
    const previousPoints = state.scores.get(team.id);
    series.set(team.id, { id: team.id, name: team.name, color: team.color, previousPoints, matchPoints: null, total: previousPoints });
  }
  for (const team of match) {
    series.set(team.id, { id: team.id, name: team.name, color: team.color, previousPoints: team.previousPoints,
      matchPoints: team.total, total: team.previousPoints + team.total });
  }
  state.finished = true;
  state.stale = false;
  state.simulating = false;
  state.simulationDue = null;
  state.results = { matchNumber: state.matchNumber, map: state.map, winner: match[0],
    match, series: rankRows([...series.values()]) };
  addEvent(state, `${state.results.winner.id} がマッチ1位 · 結果確認`, now);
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
    return { ...team, players: selectPlayers(team, entry.players), kills: 0, placement: null };
  });
  if (state.finished) {
    for (const team of state.teams) state.scores.set(team.id, team.previousPoints + team.kills + placementPoints[team.placement - 1]);
  }
  state.teams = teams.map(team => ({ ...team, previousPoints: state.scores.get(team.id) ?? 0 }));
  const bannerTeam = state.teams.find(team => team.id === state.boards.team.teamId);
  if (bannerTeam) state.boards.team = { teamId: bannerTeam.id, name: bannerTeam.name, color: bannerTeam.color,
    players: bannerTeam.players, visible: state.boards.team.visible };
  else state.boards.team.visible = false;
  state.matchNumber += 1;
  state.map = maps[(maps.indexOf(state.map) + 1) % maps.length];
  state.preparing = false;
  state.finished = false;
  state.results = null;
  state.resultOnAir = null;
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
      const candidateTeams = state.preparing ? state.roster : state.teams;
      const entry = candidateTeams.find(team => team.id === action.team);
      if (!entry) throw new Error('紹介するチームを選んでください。');
      const players = state.preparing ? selectPlayers(entry, action.players) : entry.players;
      state.boards.team = { visible: true, teamId: entry.id, name: entry.name, color: entry.color, players };
      break;
    }
    case 'adBoard': {
      if (typeof action.title !== 'string' || action.title.length > 48
        || typeof action.detail !== 'string' || action.detail.length > 80) throw new Error('広告の文字数を確認してください。');
      const title = action.title.trim();
      const detail = action.detail.trim();
      if (!title && !detail && !action.imageKey) throw new Error('広告のテキストまたは画像を指定してください。');
      state.boards.ad = { visible: true, title, detail, imageKey: action.imageKey };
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
    case 'sendResult':
      if (!state.results || !['match', 'series'].includes(action.mode)) throw new Error('試合終了後にリザルトを選んでください。');
      if (!Number.isInteger(action.page) || action.page < 1 || action.page > Math.ceil(state.results[action.mode].length / 20)) {
        throw new Error('表示するページを選んでください。');
      }
      state.resultOnAir = { mode: action.mode, page: action.page };
      addEvent(state, `${action.mode === 'match' ? '試合結果' : '総合順位'}を送出`, now);
      break;
    case 'hideResult':
      state.resultOnAir = null;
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
      'simulating', 'finished', 'events', 'pageIds', 'page', 'boards', 'preparing', 'roster', 'results', 'resultOnAir'].map(key => [key, state[key]])),
    nextMap: maps[(maps.indexOf(state.map) + 1) % maps.length],
    remaining: state.finished ? 1 : aliveTeams(state).length,
    totalPages: Math.ceil(state.teams.length / 4),
    teams: standings(state),
    msLeft: state.paused ? state.timeRemaining : Math.max(0, state.deadline - now),
  };
}

module.exports = { createMatch, applyAction, tick, view, sampleRoster };
