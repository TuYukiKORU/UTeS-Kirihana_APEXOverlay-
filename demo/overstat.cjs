const { spawn } = require('node:child_process');
const { existsSync } = require('node:fs');
const { mkdtemp, rm } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');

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

function findChromium() {
  const folders = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean);
  const candidates = [process.env.APEX_OVERSTAT_BROWSER, ...folders.flatMap(folder => [
    path.join(folder, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(folder, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  ]), '/usr/bin/google-chrome', '/usr/bin/chromium'].filter(Boolean);
  const executable = candidates.find(candidate => existsSync(candidate));
  if (!executable) throw new Error('Overstat連携にはChromeまたはEdgeが必要です。');
  return executable;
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
  const executable = findChromium();
  const temporary = path.resolve(os.tmpdir());
  const profile = await mkdtemp(path.join(temporary, 'apex-overstat-'));
  const browser = spawn(executable, [
    '--headless', '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-extensions', `--user-data-dir=${profile}`, 'about:blank',
  ], { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const exited = new Promise(resolve => {
    browser.once('close', resolve);
    browser.once('error', resolve);
  });
  const pending = new Map();
  let id = 0;
  let buffer = '';
  const [input, output] = browser.stdio.slice(3);
  input.on('error', () => {});
  output.setEncoding('utf8');
  output.on('data', chunk => {
    const messages = (buffer + chunk).split('\0');
    buffer = messages.pop();
    for (const message of messages) {
      const response = JSON.parse(message);
      pending.get(response.id)?.(response);
    }
  });
  async function command(method, params = {}, sessionId) {
    const requestId = ++id;
    let timeout;
    try {
      const result = await Promise.race([
        new Promise(resolve => {
          pending.set(requestId, resolve);
          input.write(`${JSON.stringify({ id: requestId, method, params, sessionId })}\0`);
        }), exited.then(() => { throw new Error('Overstat用ブラウザーが終了しました。'); }),
        new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('Overstat用ブラウザーの応答がありません。')), 3000); }),
      ]);
      if (result.error) throw new Error('Overstat用ブラウザーを操作できません。');
      return result.result;
    } finally {
      clearTimeout(timeout);
      pending.delete(requestId);
    }
  }

  try {
    const { targetInfos } = await command('Target.getTargets');
    const targetId = targetInfos.find(target => target.type === 'page')?.targetId
      ?? (await command('Target.createTarget', { url: 'about:blank' })).targetId;
    const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true });
    const navigation = await command('Page.navigate', { url }, sessionId);
    if (navigation.errorText) throw new Error('Overstatの公開大会ページに接続できません。');
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) {
      const { result } = await command('Runtime.evaluate', { expression: `(${readExportControl.toString()})()`, returnByValue: true }, sessionId);
      if (result?.value?.text) return result.value;
      await wait(300);
    }
    throw new Error('公開エクスポートがまだ取得できません。大会の公開状態と試合結果を確認してください。');
  } finally {
    input.end();
    await Promise.race([exited, wait(600)]);
    if (browser.exitCode === null) browser.kill();
    await Promise.race([exited, wait(1200)]);
    if (path.dirname(profile) === temporary && path.basename(profile).startsWith('apex-overstat-')) {
      await rm(profile, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 }).catch(() => {});
    }
  }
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
  for (const [, , rawName, rawResults] of text.matchAll(/^\|p(\d+)team=(.*?)\s*\|p\1results=([^\n|]*)/gm)) {
    const name = rawName.trim();
    const key = teamKey(name);
    if (!name || names.has(key)) throw new Error('Overstatに同名のチームがあります。');
    names.add(key);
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
    killPoint: Number(killPoint[1]), placementPoints, matches };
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
    if (corrected.adjustment) changes.adjustment = corrected.adjustment;
    else delete changes.adjustment;
    if (Object.keys(changes).length) Object.defineProperty(corrections, row.key, { value: changes, enumerable: true });
  }
  if (!placements.has(1)) throw new Error('1位のチームを指定してください。');
  return { ...overrides, [number]: corrections };
}

function resultsFor(source, overrides, number, roster) {
  if (!source) return null;
  const history = new Map();
  const latest = source.matches.at(-1)?.number;
  const target = number ?? latest;
  const score = value => Math.round(value * 10000) / 10000;
  for (const game of source.matches) {
    if (game.number > target) break;
    const match = game.rows.map(row => {
      const override = Object.hasOwn(overrides[game.number] ?? {}, row.key) ? overrides[game.number][row.key] : {};
      const { placement, kills, adjustment = 0 } = { ...row, ...override };
      const matches = roster.filter(team => [team.id, team.name].some(value => teamKey(value) === row.key));
      const team = matches.length === 1 ? matches[0] : null;
      const positionPoints = source.placementPoints[placement];
      const killPoints = score(kills * source.killPoint);
      return { key: row.key, externalName: row.name, id: team?.id ?? row.name, name: team?.name ?? row.name, color: team?.color ?? '#f495a2',
        previousPoints: history.get(row.key)?.total ?? 0,
        placement, kills, killPoints, positionPoints, adjustment, corrected: !!Object.keys(override).length,
        total: score(positionPoints + killPoints + adjustment) };
    }).sort((a, b) => a.placement - b.placement);
    const series = new Map([...history].map(([key, row]) => [key, { ...row, previousPoints: row.total,
      positionPoints: null, kills: null, matchPoints: null }]));
    for (const row of match) {
      series.set(row.key, { id: row.id, name: row.name, color: row.color, previousPoints: row.previousPoints,
        key: row.key, positionPoints: row.positionPoints, kills: row.kills, matchPoints: row.total, total: score(row.previousPoints + row.total) });
    }
    if (game.number === target) {
      const sorted = [...series.values()].sort((a, b) => b.total - a.total);
      let rank = 0;
      const ranked = sorted.map((row, index) => {
        if (row.total !== sorted[index - 1]?.total) rank = index + 1;
        return { ...row, rank };
      });
      return { matchNumber: game.number, map: game.map, winner: match[0], match, series: ranked, killPoint: source.killPoint,
        source: { id: source.id, title: source.title, url: source.canonical } };
    }
    for (const [key, row] of series) history.set(key, row);
  }
  return null;
}

module.exports = { tournamentUrl, readOverstatExport, parseOverstatExport, correctionFor, resultsFor };
