const { setTimeout: wait } = require('node:timers/promises');
const { withChromium } = require('./chromium.cjs');

function tournamentUrl(input) {
  let url;
  try { url = new URL(typeof input === 'string' ? input.trim() : ''); } catch { /* Report the expected format below. */ }
  if (url?.origin !== 'https://overstat.gg' || url.username || url.password
    || !/^\/(?:tournament\/[a-z0-9_-]+\/\d+(?:\.[^/]+)?(?:\/[^/?#]+)*|_[a-z0-9_-]+)\/?$/i.test(url.pathname)) {
    throw new Error('Overstatの公開大会URLまたは共有リンクを入力してください。');
  }
  const parts = url.pathname.split('/');
  if (parts[1] === 'tournament') return `${url.origin}/${parts.slice(1, 4).join('/')}/standings/overall/scoreboard`;
  return `${url.origin}${url.pathname}`;
}

// Use the same Share / Export control available to viewers of a public tournament.
// The browser profile is separate from the operator's profile and never signs in.
function readExportControl() {
  if (location.origin !== 'https://overstat.gg' || !location.pathname.startsWith('/tournament/')) return null;
  const label = node => node?.innerText?.trim() ?? '';
  const visible = node => node.getClientRects().length > 0;
  const text = [...document.querySelectorAll('textarea')].find(node => visible(node)
    && /^==Results==/m.test(node.value) && /\|p_kill=/.test(node.value));
  if (text) return { text: text.value, url: location.href, title: document.title };
  const liquipedia = [...document.querySelectorAll('[role="tab"]')].find(node => visible(node) && /^liquipedia$/i.test(label(node)));
  if (liquipedia) {
    if (liquipedia.getAttribute('aria-selected') !== 'true') liquipedia.click();
  } else {
    const share = [...document.querySelectorAll('button')].find(node => visible(node) && /^share(?:\s+share)?$/i.test(label(node)));
    share?.click();
  }
  return null;
}

async function readOverstatExport(url) {
  return withChromium({ preferred: process.env.APEX_OVERSTAT_BROWSER, label: 'Overstat連携', profilePrefix: 'apex-overstat-' }, async command => {
    const navigation = await command('Page.navigate', { url });
    if (navigation.errorText) throw new Error('Overstatの公開大会ページに接続できません。');
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) {
      const { result } = await command('Runtime.evaluate', { expression: `(${readExportControl.toString()})()`, returnByValue: true });
      if (result?.value?.text) return result.value;
      await wait(300);
    }
    throw new Error('公開エクスポートがまだ取得できません。大会の公開状態と試合結果を確認してください。');
  });
}

function teamKey(name) {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

function parseOverstatExport(data) {
  const text = data.text.replace(/\r/g, '');
  const canonical = tournamentUrl(data.url);
  const sourceId = canonical.match(/\/tournament\/[^/]+\/(\d+)/)?.[1];
  const rulesLine = text.split('\n').find(line => /^\|p1=/.test(line));
  const killPoint = text.match(/^\|p_kill=(-?\d+(?:\.\d+)?)\s*$/m);
  if (!sourceId || !rulesLine || !killPoint) throw new Error('Overstatの採点設定を読み取れません。');
  const placementPoints = Object.fromEntries([...rulesLine.matchAll(/\|p(\d+)=(-?\d+(?:\.\d+)?)(?=\||$)/g)]
    .map(([, place, value]) => [place, Number(value)]));
  const matches = [];
  for (const [, number, details] of text.matchAll(/^\|details(\d+)=\{\{MatchSummary([\s\S]*?)\}\}/gm)) {
    if (!/^\s*\|finished=true\s*$/m.test(details)) continue;
    const map = details.match(/^\s*\|map=([^\n]*)/m)?.[1]?.trim() ?? '';
    matches.push({ number: Number(number), map, rows: [] });
  }
  const names = new Set();
  const entries = [];
  for (const [, , rawName, rawResults] of text.matchAll(/^\|p(\d+)team=(.*?)\s*\|p\1results=([^\n|]*)/gm)) {
    const name = rawName.trim();
    const key = teamKey(name);
    if (!name || names.has(key)) throw new Error('Overstatに同名のチームがあります。');
    names.add(key);
    entries.push({ key, name });
    const pairs = rawResults.split(',');
    for (const match of matches) {
      const pair = pairs[match.number - 1]?.trim();
      if (!pair || pair === '0-0' || pair === '-') continue;
      const [, placement, kills] = pair.match(/^(\d+)-(\d+)$/) ?? [];
      if (!placement || !Number(placement) || !Object.hasOwn(placementPoints, placement) || !Number.isSafeInteger(Number(kills))) {
        throw new Error(`OverstatのGame ${match.number}に未対応の着順またはキル数があります。`);
      }
      match.rows.push({ key, name, placement: Number(placement), kills: Number(kills) });
    }
  }
  matches.sort((a, b) => a.number - b.number);
  for (const match of matches) {
    const places = new Set(match.rows.map(row => row.placement));
    if (!places.has(1) || places.size !== match.rows.length) throw new Error(`Game ${match.number}の着順をまだ照合できません。`);
  }
  return { id: sourceId, canonical, title: data.title.split(' - ').slice(1, -1).join(' - ') || 'Overstat',
    killPoint: Number(killPoint[1]), placementPoints, entries, matches };
}

function correctionFor(source, overrides, number, input) {
  const match = source.matches.find(game => game.number === number);
  if (!match || !Array.isArray(input) || input.length !== match.rows.length) throw new Error('訂正対象の試合を選び直してください。');
  const placements = new Set();
  const corrections = {};
  const submitted = new Map(input.map(row => [row?.key, row]));
  for (const row of match.rows) {
    const corrected = submitted.get(row.key);
    if (!corrected
      || !Number.isInteger(corrected.placement) || corrected.placement < 1 || !Object.hasOwn(source.placementPoints, corrected.placement)
      || placements.has(corrected.placement) || !Number.isSafeInteger(corrected.kills) || corrected.kills < 0
      || !Number.isFinite(corrected.adjustment) || Math.abs(corrected.adjustment) > 99999) {
      throw new Error('着順の重複や、キル数・調整点の入力を確認してください。');
    }
    placements.add(corrected.placement);
    const changes = { ...overrides[number]?.[row.key] };
    for (const field of ['placement', 'kills']) {
      if (corrected[field] !== (changes[field] ?? row[field])) {
        if (corrected[field] === row[field]) delete changes[field];
        else changes[field] = corrected[field];
      }
    }
    if (corrected.adjustment !== (row.adjustment ?? 0)) changes.adjustment = corrected.adjustment;
    else delete changes.adjustment;
    if (Object.keys(changes).length) Object.defineProperty(corrections, row.key, { value: changes, enumerable: true });
  }
  if (!placements.has(1)) throw new Error('1位のチームを指定してください。');
  return { ...overrides, [number]: corrections };
}

function sourceTeams(source) {
  if (!source) return [];
  return source.entries ?? [...new Map(source.matches.flatMap(game => game.rows)
    .map(({ key, name }) => [key, { key, name }])).values()];
}

function linkedTeams(source, roster, bindings) {
  const entries = sourceTeams(source);
  const explicit = new Set(Object.values(bindings).filter(Boolean));
  const matches = new Map(entries.map(({ key }) => [key,
    roster.filter(team => !explicit.has(team.id) && [team.id, team.name].some(value => teamKey(value) === key))]));
  const counts = new Map();
  for (const [key, teams] of matches) {
    if (!Object.hasOwn(bindings, key) && teams.length === 1) counts.set(teams[0].id, (counts.get(teams[0].id) ?? 0) + 1);
  }
  return new Map(entries.map(({ key }) => {
    const teams = matches.get(key);
    const team = Object.hasOwn(bindings, key) ? roster.find(entry => entry.id === bindings[key])
      : teams.length === 1 && counts.get(teams[0].id) === 1 ? teams[0] : null;
    return [key, team];
  }));
}

function resultHistory(source, overrides, roster, bindings = {}) {
  if (!source) return [];
  const history = new Map();
  const results = [];
  const linked = linkedTeams(source, roster, bindings);
  const score = value => Math.round(value * 10000) / 10000;
  for (const game of source.matches) {
    const sourceNumber = game.sourceNumber ?? game.number;
    const match = game.rows.map(row => {
      const override = Object.hasOwn(overrides[sourceNumber] ?? {}, row.key) ? overrides[sourceNumber][row.key] : {};
      const { placement, kills, adjustment = 0 } = { ...row, ...override };
      const team = linked.get(row.key);
      const positionPoints = source.placementPoints[placement];
      const killPoints = score(kills * source.killPoint);
      return { key: row.key, externalName: row.name, id: team?.id ?? row.name, name: team?.name ?? row.name, school: team?.school ?? '', color: team?.color ?? '#f495a2',
        previousPoints: history.get(row.key)?.total ?? 0,
        placement, kills, killPoints, positionPoints, adjustment, corrected: !!Object.keys(override).length,
        total: score(positionPoints + killPoints + adjustment) };
    }).sort((a, b) => a.placement - b.placement);
    const series = new Map([...history].map(([key, row]) => [key, { ...row, previousPoints: row.total, positionPoints: null, kills: null, matchPoints: null }]));
    for (const row of match) {
      const previousPoints = history.get(row.key)?.total ?? 0;
      series.set(row.key, { key: row.key, id: row.id, name: row.name, school: row.school, color: row.color,
        previousPoints, positionPoints: row.positionPoints, kills: row.kills, matchPoints: row.total, total: score(previousPoints + row.total) });
    }
    const sorted = [...series.values()].sort((a, b) => b.total - a.total);
    let rank = 0;
    const ranked = sorted.map((row, index) => {
      if (row.total !== sorted[index - 1]?.total) rank = index + 1;
      return { ...row, rank };
    });
    results.push({ matchNumber: game.number, sourceNumber, map: game.map, winner: match[0], match, series: ranked, killPoint: source.killPoint,
      source: { id: source.id, title: source.title, url: source.canonical } });
    for (const [key, row] of series) history.set(key, row);
  }
  return results;
}

function resultsFor(source, overrides, number, roster) {
  const results = resultHistory(source, overrides, roster);
  return (number == null ? results.at(-1) : results.find(game => game.matchNumber === number)) ?? null;
}

module.exports = { tournamentUrl, readOverstatExport, parseOverstatExport, correctionFor, resultsFor, resultHistory, linkedTeams, sourceTeams };
