const { readFileSync } = require('node:fs');
const { tournamentUrl, readOverstatExport, parseOverstatExport, correctionFor, resultsFor } = require('./overstat.cjs');
const { writeLocalJson } = require('./roster.cjs');

function createOverstatSync(filename, publish) {
  let saved = { enabled: false, url: '', source: null, corrections: {}, checkedAt: null, archive: {} };
  try {
    saved = { ...saved, ...JSON.parse(readFileSync(filename, 'utf8')) };
    if (saved.url) saved.url = tournamentUrl(saved.url);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  let running = false;
  let nextCheck = 0;
  let error = '';
  let number = null;
  let onAir = null;
  let revision = 0;
  let sequence = 0;

  function save(update) {
    writeLocalJson(filename, update);
    saved = update;
  }

  async function poll(now) {
    if (!saved.enabled || running || now < nextCheck) return;
    const current = sequence;
    running = true;
    error = '';
    publish();
    try {
      const source = parseOverstatExport(await readOverstatExport(saved.url));
      if (current !== sequence) return;
      const corrections = saved.source?.id === source.id ? saved.corrections : saved.archive[source.id]?.corrections ?? {};
      for (const game of source.matches) {
        const edits = corrections[game.number] ?? {};
        const places = new Set(game.rows.map(row => Object.hasOwn(edits, row.key) ? edits[row.key].placement ?? row.placement : row.placement));
        if (places.size !== game.rows.length || !places.has(1)) throw new Error(`Game ${game.number}の更新が手動訂正と競合しました。`);
      }
      if (JSON.stringify(source) !== JSON.stringify(saved.source)) revision += 1;
      save({ ...saved, source, corrections, checkedAt: Date.now() });
      if (!source.matches.some(game => game.number === number)) number = null;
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
    action(action, roster) {
      switch (action.type) {
        case 'connectOverstat': {
          const url = tournamentUrl(action.url);
          const same = saved.url === url || saved.source?.canonical === url;
          if (same && saved.enabled) return true;
          const archive = { ...saved.archive };
          if (!same && saved.source) archive[saved.source.id] = {
            url: saved.url, source: saved.source, corrections: saved.corrections, checkedAt: saved.checkedAt,
          };
          const cached = same ? saved : Object.values(archive).find(entry => entry.url === url || entry.source.canonical === url);
          save({ ...saved, enabled: true, url, archive, source: cached?.source ?? null,
            corrections: cached?.corrections ?? {}, checkedAt: cached?.checkedAt ?? null });
          number = null;
          onAir = null;
          sequence += 1;
          nextCheck = 0;
          error = '';
          return true;
        }
        case 'stopOverstat':
          save({ ...saved, enabled: false });
          number = null;
          onAir = null;
          sequence += 1;
          error = '';
          return true;
        case 'refreshOverstat':
          if (saved.enabled && !running) nextCheck = 0;
          return true;
      }
      if (!saved.enabled) return false;
      switch (action.type) {
        case 'selectOverstat':
          if (action.number !== null && !saved.source?.matches.some(game => game.number === action.number)) {
            throw new Error('取り込んだ試合を選んでください。');
          }
          number = action.number;
          return true;
        case 'correctOverstat': {
          const active = number ?? saved.source?.matches.at(-1)?.number;
          if (!saved.source || action.number !== active || action.revision !== revision) {
            throw new Error('同期で結果が変わりました。訂正欄を開き直してください。');
          }
          const corrections = correctionFor(saved.source, saved.corrections, active, action.rows);
          save({ ...saved, corrections });
          revision += 1;
          return true;
        }
        case 'sendResult': {
          const results = resultsFor(saved.source, saved.corrections, number, roster);
          if (!results || !['match', 'series'].includes(action.mode)
            || !Number.isInteger(action.page) || action.page < 1 || action.page > Math.ceil(results[action.mode].length / 20)) {
            throw new Error('取得済みのリザルトとページを選んでください。');
          }
          onAir = { mode: action.mode, page: action.page, results: { ...results, revision } };
          return true;
        }
        case 'hideResult':
          onAir = null;
          return true;
        case 'kill': case 'eliminate': case 'simulation': case 'finishDemo': case 'reset': case 'prepareMatch': case 'startMatch':
          throw new Error('Overstat連携中は取り込んだ結果を訂正してください。');
        default:
          return false;
      }
    },
    view(roster) {
      const results = saved.enabled ? resultsFor(saved.source, saved.corrections, number, roster) : null;
      const latestNumber = saved.source?.matches.at(-1)?.number;
      const latest = number === null || number === latestNumber ? results
        : saved.enabled ? resultsFor(saved.source, saved.corrections, latestNumber, roster) : null;
      return {
        status: { enabled: saved.enabled, url: saved.url, running: saved.enabled && running, error: saved.enabled ? error : '',
          checkedAt: saved.checkedAt, number, revision, sourceId: saved.source?.id,
          games: saved.source?.matches.map(game => ({ number: game.number, map: game.map })) ?? [] },
        results: results ? { ...results, revision } : null, latest, onAir,
      };
    },
  };
}

module.exports = { createOverstatSync };
