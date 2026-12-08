const { readFileSync } = require('node:fs');
const { tournamentUrl, readOverstatExport, parseOverstatExport, correctionFor, resultHistory, linkedTeams, sourceTeams } = require('./overstat.cjs');
const { writeLocalJson } = require('./roster.cjs');
const { validateManualRows } = require('./match.cjs');
const { matchPointResults, placementPoints } = require('./match-point.cjs');
const { replayReason } = require('./replay.cjs');

function createOverstatSync(filename, publish, sample = null) {
  let saved = { enabled: false, url: '', source: null, corrections: {}, supplements: [], bindings: {}, replays: {}, pendingReplays: {},
    checkedAt: null, archive: {}, number: null, revision: 0 };
  try {
    saved = { ...saved, ...JSON.parse(readFileSync(filename, 'utf8')) };
    if (saved.url) saved.url = tournamentUrl(saved.url);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (sample) saved = { ...saved, enabled: true, url: '', source: sample };
  let running = false;
  let nextCheck = 0;
  let error = '';
  let sequence = 0;

  function save(update) {
    writeLocalJson(filename, update);
    saved = update;
  }

  function effectiveSource(source = saved.source, supplements = saved.supplements) {
    if (!source || !supplements.length) return source;
    const games = new Map(supplements.map(game => [game.number, game]));
    for (const game of source.matches) games.set(game.number, game);
    return { ...source, matches: [...games.values()].sort((a, b) => a.number - b.number) };
  }

  function roundNumber(number, replays = saved.replays) {
    return number - Object.keys(replays).filter(discarded => Number(discarded) < number).length;
  }

  function visibleGames(source, matchPoint, roster) {
    if (!source) return [];
    const matches = source.matches.filter(game => !Object.hasOwn(saved.replays, game.number))
      .map(game => ({ ...game, sourceNumber: game.number, number: roundNumber(game.number) }));
    const history = resultHistory({ ...source, matches }, saved.corrections, roster, saved.bindings);
    return matchPoint ? matchPointResults(history) : history;
  }

  function manualInput(source) {
    if (!source) return null;
    const entries = sourceTeams(source);
    if (entries.length < 2 || entries.length > 20) return null;
    const numbers = new Set([...source.matches.map(game => game.number), ...Object.keys(saved.replays).map(Number)]);
    let number = 1;
    while (numbers.has(number)) number += 1;
    return { number: roundNumber(number), sourceNumber: number, revision: saved.revision, teams: entries.map(team => ({ id: team.key, name: team.name })) };
  }

  function nextReplayRound(source) {
    const numbers = new Set([...(source?.matches ?? []).map(game => game.number), ...Object.keys(saved.replays).map(Number)]);
    let number = 1;
    while (numbers.has(number)) number += 1;
    return roundNumber(number);
  }

  async function poll(now) {
    if (sample || !saved.enabled || running || now < nextCheck) return;
    const current = sequence;
    running = true;
    error = '';
    publish();
    try {
      const source = parseOverstatExport(await readOverstatExport(saved.url));
      if (current !== sequence) return;
      const cached = saved.source?.id === source.id ? saved : saved.archive[source.id] ?? (!saved.source ? saved : null);
      const corrections = cached?.corrections ?? {};
      const replays = cached?.replays ?? {};
      const published = new Set(source.matches.map(game => game.number));
      const supplements = (cached?.supplements ?? []).filter(game => !published.has(game.number));
      const effective = effectiveSource(source, supplements);
      for (const game of effective.matches) {
        if (Object.hasOwn(replays, game.number)) continue;
        const edits = corrections[game.number] ?? {};
        const places = new Set(game.rows.map(row => Object.hasOwn(edits, row.key) ? edits[row.key].placement ?? row.placement : row.placement));
        if (places.size !== game.rows.length || !places.has(1)) throw new Error(`Game ${game.number}の更新が手動訂正と競合しました。`);
      }
      const changed = JSON.stringify(source) !== JSON.stringify(saved.source);
      const number = effective.matches.some(game => game.number === saved.number) ? saved.number : null;
      save({ ...saved, source, corrections, supplements, number, replays, bindings: cached?.bindings ?? {},
        pendingReplays: cached?.pendingReplays ?? {}, checkedAt: Date.now(), revision: saved.revision + Number(changed) });
    } catch (cause) {
      if (current === sequence) error = cause.message;
    } finally {
      running = false;
      if (current === sequence) nextCheck = Date.now() + 60000;
      publish();
    }
  }

  return {
    get enabled() { return saved.enabled; },
    poll,
    action(action, maxMatches, roster = [], matchPoint = false) {
      if (sample && ['connectOverstat', 'stopOverstat', 'refreshOverstat'].includes(action.type)) {
        throw new Error('このデモでは同梱のサンプルを使用します。');
      }
      switch (action.type) {
        case 'connectOverstat': {
          const url = tournamentUrl(action.url);
          const same = saved.url === url || saved.source?.canonical === url;
          if (same && saved.enabled) return true;
          const archive = { ...saved.archive };
          if (!same && saved.source) archive[saved.source.id] = {
            url: saved.url, source: saved.source, corrections: saved.corrections, supplements: saved.supplements,
            checkedAt: saved.checkedAt, bindings: saved.bindings, replays: saved.replays, pendingReplays: saved.pendingReplays,
          };
          const cached = same ? saved : Object.values(archive).find(entry => entry.url === url || entry.source.canonical === url);
          save({ ...saved, enabled: true, url, archive, source: cached?.source ?? null, number: null, revision: saved.revision + 1,
            corrections: cached?.corrections ?? {}, supplements: cached?.supplements ?? [], checkedAt: cached?.checkedAt ?? null,
            bindings: cached?.bindings ?? {}, replays: cached?.replays ?? {}, pendingReplays: cached?.pendingReplays ?? {} });
          sequence += 1;
          nextCheck = 0;
          error = '';
          return true;
        }
        case 'stopOverstat':
          save({ ...saved, enabled: false, number: null });
          sequence += 1;
          error = '';
          return true;
        case 'refreshOverstat':
          if (saved.enabled && !running) nextCheck = 0;
          return true;
      }
      if (!saved.enabled) return false;
      const source = effectiveSource();
      const active = () => saved.number ?? visibleGames(source, matchPoint, roster).at(-1)?.sourceNumber;
      switch (action.type) {
        case 'selectOverstat': {
          const result = visibleGames(source, matchPoint, roster).find(game => game.matchNumber === action.number);
          if (action.number !== null && !result) {
            throw new Error('取り込んだ試合を選んでください。');
          }
          save({ ...saved, number: result?.sourceNumber ?? null });
          return true;
        }
        case 'bindOverstat': {
          const entries = sourceTeams(source);
          if (action.source !== source?.id || !entries.some(team => team.key === action.key)
            || (action.team && !roster.some(team => team.id === action.team))) {
            throw new Error('大会と登録チームを選び直してください。');
          }
          if (action.team && Object.entries(saved.bindings).some(([key, value]) => key !== action.key && value === action.team)) {
            throw new Error('このチームは別のOverstatチームに割り当て済みです。');
          }
          save({ ...saved, bindings: { ...saved.bindings, [action.key]: action.team || null }, revision: saved.revision + 1 });
          return true;
        }
        case 'replayMatch': {
          const last = visibleGames(source, matchPoint, roster).at(-1);
          if (action.source !== (source?.id ?? saved.url) || action.revision !== saved.revision) {
            throw new Error('大会の結果が更新されました。再試合の対象を確認し直してください。');
          }
          const pending = action.replayScope === 'pending';
          const number = pending ? nextReplayRound(source) : last?.matchNumber;
          if (!number || action.number !== number || (pending && (action.excludeUnpublished !== true
            || (!matchPoint && number > maxMatches) || last?.championKey)) || (!pending && (!last || active() !== last.sourceNumber))) {
            throw new Error('再試合にするラウンドと、Overstatの公開状況を確認してください。');
          }
          if (Object.hasOwn(saved.pendingReplays, number) || Object.values(saved.replays).some(entry => entry.round === number)) {
            throw new Error('このラウンドは再試合済みです。2回目の試合は続行します。');
          }
          const replay = replayReason(action);
          if (pending) save({ ...saved, pendingReplays: { ...saved.pendingReplays, [number]: replay }, revision: saved.revision + 1 });
          else save({ ...saved, number: null, replays: { ...saved.replays, [last.sourceNumber]: { ...replay, round: number } },
            revision: saved.revision + 1 });
          return true;
        }
        case 'correctOverstat': {
          const activeNumber = active();
          if (!source || !activeNumber || action.number !== roundNumber(activeNumber) || action.revision !== saved.revision) {
            throw new Error('同期で結果が変わりました。訂正欄を開き直してください。');
          }
          const corrections = correctionFor(source, saved.corrections, activeNumber, action.rows);
          save({ ...saved, corrections, revision: saved.revision + 1 });
          return true;
        }
        case 'confirmManualResult': {
          const next = manualInput(source);
          if (action.source !== 'overstat' || !next || action.number !== next.number || (!matchPoint && next.number > maxMatches)
            || (matchPoint && visibleGames(source, true, roster).at(-1)?.championKey) || action.revision !== next.revision) {
            throw new Error('Overstatの試合一覧が更新されました。入力対象を確認し直してください。');
          }
          const input = validateManualRows(next.teams, action.rows);
          const rows = next.teams.flatMap(team => {
            const row = input.get(team.id);
            if (row.absent === true) return [];
            if (!matchPoint && !Object.hasOwn(source.placementPoints, row.placement)) throw new Error(`Overstatに${row.placement}位の採点設定がありません。`);
            return [{ key: team.id, name: team.name, placement: row.placement, kills: row.kills, adjustment: row.adjustment }];
          });
          const match = { number: next.sourceNumber, map: '', rows, manual: true };
          save({ ...saved, supplements: [...saved.supplements, match], revision: saved.revision + 1, number: match.number });
          return true;
        }
        case 'kill': case 'eliminate': case 'simulation': case 'finishDemo': case 'reset': case 'prepareMatch': case 'startMatch': case 'startTournament':
          throw new Error('Overstat連携中は取り込んだ結果を訂正してください。');
        default:
          return false;
      }
    },
    view(roster, matchPoint) {
      const source = saved.enabled ? effectiveSource() : null;
      const history = visibleGames(source, matchPoint, roster);
      const latest = history.at(-1);
      const results = history.find(game => game.sourceNumber === saved.number) ?? latest;
      const linked = linkedTeams(source, roster, saved.bindings);
      const replayedRounds = [...Object.values(saved.replays).map(entry => entry.round), ...Object.keys(saved.pendingReplays).map(Number)];
      const nextReplay = nextReplayRound(source);
      return {
        status: { enabled: saved.enabled, sample: !!sample, url: saved.url, running: saved.enabled && running, error: saved.enabled ? error : '',
          checkedAt: saved.checkedAt, number: saved.number === null ? null : results?.matchNumber ?? null, revision: saved.revision,
          sourceId: source?.id, replaySource: source?.id ?? saved.url, manualInput: latest?.championKey ? null : manualInput(source),
          entries: sourceTeams(source).map(team => ({ ...team, binding: linked.get(team.key)?.id ?? '' })),
          replayed: !!latest && replayedRounds.includes(latest.matchNumber), discarded: Object.keys(saved.replays).map(Number),
          pendingReplay: !latest?.championKey && !replayedRounds.includes(nextReplay) ? nextReplay : null,
          games: history.map(game => ({ number: game.matchNumber, sourceNumber: game.sourceNumber, map: game.map,
            manual: !!source.matches.find(raw => raw.number === game.sourceNumber)?.manual })) },
        latest, history,
        results: results ? { ...results, revision: saved.revision } : null,
      };
    },
  };
}

module.exports = { createOverstatSync };
