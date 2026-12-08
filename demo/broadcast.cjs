const { createHash } = require('node:crypto');

function token(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('base64url');
}

function previewResult(results, tournament) {
  if (!results) return null;
  const { revision, ...data } = results;
  return { ...data, tournament, token: token([data, tournament]) };
}

function finalCandidates(session, results, games) {
  if (!results) return null;
  if (results.matchPointThreshold ? !results.championKey : results.matchNumber !== session.tournament.totalMatches
    || games.length !== results.matchNumber || !games.every((number, index) => number === index + 1)) return null;
  const leaders = results.series.filter(team => results.matchPointThreshold ? team.champion : team.rank === 1).map(team => {
    const played = results.source ? null : [...session.match.history].reverse()
      .flatMap(result => result.match).find(row => row.id === team.id && !row.absent);
    return { key: team.key ?? team.id, id: team.id, name: team.name, school: team.school ?? '',
      players: played?.players ?? team.players ?? [], total: team.total, color: team.color };
  });
  const key = token([results.token, leaders]);
  return { key, leaders, matchLabel: results.broadcast?.matchLabel ?? `MATCH ${String(results.matchNumber).padStart(2, '0')}`,
    champion: session.champion?.key === key ? session.champion : null };
}

function confirmChampion(final, action, tournament) {
  const team = final?.leaders.find(candidate => candidate.key === action.team);
  if (!team || action.key !== final.key) throw new Error('最終順位を確認し直してください。');
  const school = typeof action.school === 'string' ? action.school.trim() : '';
  const players = Array.isArray(action.players) ? action.players.map(player => typeof player === 'string' ? player.trim() : '') : [];
  if (school.length > 48 || players.length !== 3 || players.some(player => !player || player.length > 24)
    || new Set(players.map(player => player.normalize('NFKC').toLowerCase())).size !== 3) {
    throw new Error('学校名は48文字以内で、出場選手は重複なく3名（各24文字以内）入力してください。');
  }
  const champion = { ...team, teamKey: team.key, school, players, tournament, key: final.key, matchLabel: final.matchLabel };
  return { ...champion, token: token(champion) };
}

function selectedResult(state, action, staleMessage = 'リザルトが更新されました。プレビューで確認してから送出してください。') {
  if (action.mode === 'champion') {
    const champion = state.final?.champion;
    if (!champion || champion.token !== action.token) throw new Error('優勝画面を確認し直してください。');
    return { mode: 'champion', champion };
  }
  const results = state.previewResults;
  if (!results || results.token !== action.token) throw new Error(staleMessage);
  if (!['match', 'series'].includes(action.mode) || !Number.isInteger(action.page) || action.page < 1
    || action.page > Math.ceil(results[action.mode].length / 20)) throw new Error('送出する画面とページを選んでください。');
  return { mode: action.mode, page: action.page, results };
}

function resultChanges(before, after, mode) {
  const match = mode === 'match';
  const fields = match ? [['placement', '着順'], ['kills', 'キル'], ['positionPoints', '順位点'], ['killPoints', 'キル点'],
    ['adjustment', '調整点'], ['total', '獲得点']]
    : [['rank', '順位'], ['previousPoints', '前戦まで'], ['matchPoints', '今試合'], ['total', '合計点'], ['champion', '大会優勝']];
  if (match && (before.matchPointThreshold || after.matchPointThreshold)) fields.push(['rank', '獲得点順位']);
  fields.push(['matchPoint', 'マッチポイント'], ['matchPointAtStart', '試合開始時点のマッチポイント']);
  const entrants = new Map(after[mode].map(row => [row.key ?? row.id, row]));
  const changes = [];
  if (match && before.map !== after.map) changes.push(`マップ ${before.map || '未設定'} → ${after.map || '未設定'}`);
  for (const row of before[mode]) {
    const key = row.key ?? row.id;
    const updated = entrants.get(key);
    entrants.delete(key);
    if (!updated) changes.push(`${row.id} · 結果が取り下げられました`);
    else {
      const display = value => typeof value === 'boolean' ? (value ? 'あり' : 'なし') : value ?? '—';
      const summary = fields.filter(([field]) => row[field] !== updated[field])
        .map(([field, label]) => `${label} ${display(row[field])} → ${display(updated[field])}`);
      if (summary.length) changes.push(`${updated.id} · ${summary.join(' / ')}`);
    }
  }
  for (const row of entrants.values()) changes.push(`${row.id} · 結果が追加されました`);
  return changes;
}

module.exports = { previewResult, finalCandidates, confirmChampion, selectedResult, resultChanges };
