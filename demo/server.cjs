const http = require('node:http');
const { readFile } = require('node:fs/promises');
const { readFileSync } = require('node:fs');
const { createHash, randomUUID } = require('node:crypto');
const path = require('node:path');
const { createTournament, applyAction, tick, view, sampleRoster } = require('./match.cjs');
const { upsertTeam, readRoster, writeLocalJson } = require('./roster.cjs');
const { createOverstatSync } = require('./overstat-sync.cjs');
const { createBgmLibrary, sceneBgmGroup, maxBytes: maxBgmBytes, uploadError: bgmUploadError } = require('./bgm.cjs');
const { loadSession, saveSession, tournamentSettings } = require('./session.cjs');
const { previewResult, finalCandidates, confirmChampion, resultChanges, selectedResult } = require('./broadcast.cjs');
const { matchPointResults } = require('./match-point.cjs');
const { createLiveApi } = require('./liveapi.cjs');
const { receiveLiveApi } = require('./liveapi-websocket.cjs');
const { createDiscordShare } = require('./discord-share.cjs');
const { captureResultImage } = require('./result-image.cjs');

const host = '127.0.0.1';
const sample = process.argv.includes('--sample') ? require('./sample-results.cjs').sampleResults() : null;
const port = Number(process.env.APEX_DEMO_PORT ?? (sample ? 4174 : 4173));
const dataDirectory = sample ? path.join(__dirname, '.data', 'sample') : path.join(__dirname, '.data');
const dataPath = (variable, filename) => (!sample && process.env[variable]) || path.join(dataDirectory, filename);
const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/overlay', ['overlay.html', 'text/html; charset=utf-8']],
  ['/app.css', ['app.css', 'text/css; charset=utf-8']],
  ['/overlay.css', ['overlay.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/roster.js', ['roster.js', 'text/javascript; charset=utf-8']],
  ['/overstat-ui.js', ['overstat-ui.js', 'text/javascript; charset=utf-8']],
  ['/tournament-ui.js', ['tournament-ui.js', 'text/javascript; charset=utf-8']],
  ['/liveapi-ui.js', ['liveapi-ui.js', 'text/javascript; charset=utf-8']],
  ['/result-share.js', ['result-share.js', 'text/javascript; charset=utf-8']],
  ['/overlay.js', ['overlay.js', 'text/javascript; charset=utf-8']],
  ['/bgm.js', ['bgm.js', 'text/javascript; charset=utf-8']],
  ['/broadcast-design.js', ['broadcast-design.js', 'text/javascript; charset=utf-8']],
  ['/arena.png', ['arena.png', 'image/png']],
  ['/assets/waiting-background.png', ['assets/waiting-background.png', 'image/png']],
]);
const streams = new Set();
const maxImageBytes = 2 * 1024 * 1024;
const maxPreviewBackgroundMb = 10;
const maxAdImages = 10;
const maxPreviewBackgroundBytes = maxPreviewBackgroundMb * 1024 * 1024;
const previewBackgroundPath = dataPath('APEX_PREVIEW_BACKGROUND_PATH', 'preview-background.json');
let previewBackground = loadPreviewBackground();
const logoSlots = ['wide-white', 'wide-black', 'square-white', 'square-black'];
const logosPath = dataPath('APEX_LOGOS_PATH', 'tournament-logos.json');
let tournamentLogos = readTournamentLogos();
const rosterPath = dataPath('APEX_ROSTER_PATH', 'roster.json');
const sessionPath = dataPath('APEX_SESSION_PATH', 'session.json');
let session = loadSession(sessionPath, readRoster(rosterPath, sampleRoster()), Date.now());
if (sample && !session.program) session = { ...session, tournament: { ...session.tournament, totalMatches: sample.matches.length } };
let state = session.match;
let teamLogos = readTeamLogos(state.roster);
const presentationPath = dataPath('APEX_PRESENTATION_PATH', 'presentation.json');
const adImagePath = dataPath('APEX_AD_IMAGE_PATH', 'ad-image.json');
const bgm = createBgmLibrary(dataPath('APEX_BGM_DIR', 'bgm'));
let programBgm = session.programBgm ?? bgm.settings().assignments;
const storedPresentation = readSetting(presentationPath, {});
const storedText = (key, limit) => typeof storedPresentation[key] === 'string' ? storedPresentation[key].slice(0, limit) : '';
let presentation = { day: storedText('day', 64) || (sample ? 'SAMPLE' : ''),
  tournament: storedText('tournament', 64) || sample?.title || session.tournament.title,
  division: storedText('division', 48) || (sample ? 'マッチポイント決勝' : session.tournament.division),
  slideProfile: storedText('slideProfile', 100), matches: storedPresentation.matches ?? {} };
let ads = loadAds();
let program = session.program?.scene ? session.program : { scene: 'game' };
let previousProgram = session.previousProgram?.scene ? session.previousProgram : null;
// Assets as they were when the scene was last published. On-air output uses these, so editing
// registrations in the control panel only changes the preview until "本番へ反映".
let programLogoData = { ...tournamentLogos };
let adOnAir = ads;
const resultTransitionTiming = { transferMs: 1000, holdMs: 1500, revealMs: 2000 };
const overstatPath = dataPath('APEX_OVERSTAT_PATH', 'overstat.json');
const overstat = createOverstatSync(overstatPath, publish, sample);
const discord = createDiscordShare(dataPath('APEX_DISCORD_PATH', 'discord-share.json'));
const liveApi = createLiveApi();
let liveSocket;
let livePublish;

const mapNames = {
  worldsedge: 'World’s Edge', stormpoint: 'Storm Point', olympus: 'Olympus',
  edistrict: 'E-District', brokenmoon: 'Broken Moon', kingscanyon: 'Kings Canyon',
};
let programTeamLogos = new Map(teamLogos);
if (session.program && !session.program.scene) program = migrateProgram(session.program) ?? program;
if (session.previousProgram && !session.previousProgram.scene) previousProgram = migrateProgram(session.previousProgram);
if (!program.presentation && program.scene === 'game') program.presentation = broadcastResults().live;
for (const saved of [program, previousProgram]) {
  if (saved?.scene === 'winner' && saved.winner && saved.winner.day === undefined) {
    saved.winner = winnerWithPresentation(saved.winner);
  }
}
if (session.assets && session.program?.scene) restoreAssets(session.assets);
else snapshotProgramAssets();
if (session.adOnAir) {
  adOnAir = { images: session.adOnAir.images.map(data => readRasterImage(data, '広告画像', 2)), intervalSec: session.adOnAir.intervalSec };
  state.boards.ad.imageKeys = adOnAir.images.map(image => image.key);
} else if (session.adImage?.bytes?.length) {
  const image = readRasterImage(`data:${session.adImage.type};base64,${session.adImage.bytes.toString('base64')}`, '広告画像', 2);
  adOnAir = { images: [image], intervalSec: ads.intervalSec };
  state.boards.ad.imageKeys = [image.key];
  session.adOnAir = { images: [image.data], intervalSec: ads.intervalSec };
  session.adImage = null;
} else if (!state.boards.ad.imageKeys) {
  state.boards.ad = { visible: false, imageKeys: [], intervalSec: ads.intervalSec };
}

function broadcastRoster() {
  return state.roster.map(({ logo, ...team }) => ({ ...team, logoKey: teamLogos.get(team.id)?.key ?? null }));
}

// Freeze registered assets (tournament logos, team tags and logos) into what is on air.
function snapshotProgramAssets() {
  program.logos = logoKeys(tournamentLogos);
  program.roster = broadcastRoster();
  programLogoData = { ...tournamentLogos };
  programTeamLogos = new Map(teamLogos);
}

function assetSources() {
  return {
    logos: Object.fromEntries(Object.entries(programLogoData).map(([slot, logo]) => [slot, logo.data])),
    teams: Object.fromEntries([...programTeamLogos].map(([id, logo]) => [id, logo.data])),
  };
}

function restoreAssets(sources) {
  programLogoData = Object.fromEntries(Object.entries(sources.logos ?? {}).map(([slot, data]) => [slot, readTournamentLogo(data)]));
  programTeamLogos = new Map(Object.entries(sources.teams ?? {}).map(([id, data]) => [id, readTournamentLogo(data)]));
  program.logos = logoKeys(programLogoData);
  program.roster = (program.roster ?? broadcastRoster()).map(team => ({ ...team, logoKey: programTeamLogos.get(team.id)?.key ?? null }));
}

function persist(nextState = state, fields = {}) {
  const next = { ...session, match: nextState, program, previousProgram, programBgm, ...fields };
  try {
    saveSession(sessionPath, next);
  } catch (error) {
    console.error(error.message);
    throw new Error('大会進行を保存できませんでした。');
  }
  state = nextState;
  session = next;
}

function tournament() {
  return { ...session.tournament, title: presentation.tournament, division: presentation.division };
}

function usesMatchPoint() { return session.tournament.format === 'matchPoint'; }

function localHistory() {
  return usesMatchPoint() && !state.isDemo ? matchPointResults(state.history) : state.history;
}

function logoKeys(logos) {
  return Object.fromEntries(Object.entries(logos).map(([slot, logo]) => [slot, logo.key]));
}

function applyPresentationDraft(draft, slideProfile = presentation.slideProfile) {
  if (draft === undefined && slideProfile === presentation.slideProfile) return;
  if (draft === undefined) draft = { day: presentation.day, matches: {} };
  const invalid = () => new Error('表示名の入力内容を確認してください。');
  if (!draft || typeof draft !== 'object' || typeof draft.day !== 'string' || draft.day.trim().length > 64
    || !draft.matches || typeof draft.matches !== 'object') throw invalid();
  const { live, result } = broadcastResults();
  const matches = { ...presentation.matches };
  for (const [key, entry] of Object.entries(draft.matches)) {
    if (key !== live.key && key !== result?.key) throw new Error('試合が切り替わりました。表示名を確認して再度反映してください。');
    if (!entry || typeof entry.match !== 'string' || typeof entry.map !== 'string'
      || entry.match.trim().length > 48 || entry.map.trim().length > 64) throw invalid();
    matches[key] = { match: entry.match.trim(), map: entry.map.trim() };
  }
  const next = { ...presentation, day: draft.day.trim(), slideProfile, matches };
  writeLocalJson(presentationPath, next);
  presentation = next;
}

function readSetting(filename, fallback) {
  try {
    return JSON.parse(readFileSync(filename, 'utf8')) ?? fallback;
  } catch (error) {
    if (error.code !== 'ENOENT') console.error(path.basename(filename), error.message);
    return fallback;
  }
}

// Sponsor images: up to maxAdImages, shown in order every intervalSec seconds (0.5 s crossfade in the overlay).
function loadAds() {
  const saved = readSetting(adImagePath, null);
  // The first version stored one image as a bare data URL.
  const entries = typeof saved === 'string' ? [saved] : Array.isArray(saved?.images) ? saved.images : [];
  const images = entries.slice(0, maxAdImages).flatMap(data => {
    try { return [readRasterImage(data, '広告画像', 2)]; }
    catch (error) { console.error(error.message); return []; }
  });
  const intervalSec = Number.isSafeInteger(saved?.intervalSec) && saved.intervalSec >= 1 && saved.intervalSec <= 120 ? saved.intervalSec : 5;
  return { images, intervalSec };
}

function saveAds(next) {
  writeLocalJson(adImagePath, { intervalSec: next.intervalSec, images: next.images.map(image => image.data) });
}

// Returns the sponsor list after one change. Each change replaces the list, so an on-air snapshot stays intact.
function changeAds(action) {
  const { images } = ads;
  if (action.type === 'saveAdInterval') {
    if (!Number.isSafeInteger(action.seconds) || action.seconds < 1 || action.seconds > 120) throw new Error('切り替え間隔は1〜120秒の整数で入力してください。');
    return { ...ads, intervalSec: action.seconds };
  }
  if (action.type === 'addAdImage') {
    if (images.length >= maxAdImages) throw new Error(`広告画像は${maxAdImages}枚まで登録できます。`);
    return { ...ads, images: [...images, readRasterImage(action.image, '広告画像', 2)] };
  }
  const index = images.findIndex(image => image.key === action.key);
  if (index < 0) throw new Error('広告画像が見つかりません。画面を更新してください。');
  if (action.type === 'removeAdImage') return { ...ads, images: images.filter((_, position) => position !== index) };
  const replaced = readRasterImage(action.image, '広告画像', 2);
  return { ...ads, images: images.map((image, position) => position === index ? replaced : image) };
}

function mapKey(value) {
  const key = value.toLowerCase().normalize('NFKD').replace(/[^a-z]/g, '');
  const aliases = { mpterrainedge: 'worldsedge', mprrdesertlands: 'worldsedge', mprrtropicisland: 'stormpoint',
    mprrolympus: 'olympus', mprrdistrict: 'edistrict', mprrhabitat: 'brokenmoon', mprrdividedmoon: 'brokenmoon', mprrcanyonlands: 'kingscanyon' };
  return Object.hasOwn(mapNames, key) ? key : aliases[key] ?? null;
}

function matchPresentation(key, number, rawMap = '') {
  const saved = Object.hasOwn(presentation.matches, key) ? presentation.matches[key] : {};
  const image = asset => asset ? `/map/${asset}.${asset === 'worldsedge' ? 'png' : 'webp'}` : null;
  const map = saved.map || rawMap || '';
  const asset = mapKey(map);
  const autoAsset = rawMap ? mapKey(rawMap) : null;
  const defaultMatchLabel = `MATCH ${String(number).padStart(2, '0')}`;
  return { key, match: saved.match ?? '', map: saved.map ?? '', matchLabel: saved.match || defaultMatchLabel, defaultMatchLabel,
    mapLabel: mapNames[asset] ?? map, mapImage: image(asset), autoMapLabel: mapNames[autoAsset] ?? rawMap, autoMapImage: image(autoAsset) };
}

function migrateProgram(previous) {
  if (previous.mode === 'holding') return breakScene('集計中');
  if (previous.mode === 'champion' && previous.champion) return { scene: 'champion', champion: previous.champion };
  if (!previous.results || !['match', 'series'].includes(previous.mode)) return null;
  const { results } = previous;
  const prefix = results.source ? `overstat:${results.source.id}` : state.isDemo ? 'demo' : 'local';
  const info = matchPresentation(`${prefix}:${results.sourceNumber ?? results.matchNumber}`, results.matchNumber, results.map);
  const decorated = { ...results, match: results.match.map(team => ({ ...team, rank: team.rank ?? team.placement })),
    broadcast: { ...info, day: presentation.day } };
  return { scene: previous.mode, page: previous.page, resultRef: resultReference(decorated), results: decorated };
}

function broadcastResults(manual = view(state)) {
  const { status, results, latest, history } = overstat.view(state.roster, usesMatchPoint());
  const local = localHistory();
  const raw = status.enabled ? results : state.results ? local.at(-1) : null;
  const source = status.enabled ? `overstat:${status.sourceId ?? raw?.source?.id ?? 'live'}` : state.isDemo ? 'demo' : 'local';
  const lastGame = status.games.at(-1);
  const liveNumber = status.enabled ? (lastGame?.number ?? 0) + 1 : state.matchNumber + Number(state.preparing);
  const liveMap = status.enabled ? '' : manual.preparing ? manual.nextMap : manual.map;
  const liveSourceNumber = status.enabled ? (lastGame?.sourceNumber ?? 0) + 1 : liveNumber;
  const live = matchPresentation(`${source}:${liveSourceNumber}`, liveNumber, liveMap);
  const liveStandings = status.enabled ? latest?.series ?? [] : null;
  if (!raw) return { status, live, liveStandings, local, history, latest, result: null, availableResults: null };
  const result = matchPresentation(`${source}:${raw.sourceNumber ?? raw.matchNumber}`, raw.matchNumber, raw.map);
  return { status, live, liveStandings, result,
    local, history, latest,
    availableResults: { ...raw, match: raw.matchPointThreshold ? raw.match : raw.match.map(team => ({ ...team, rank: team.placement })),
      broadcast: { ...result, day: presentation.day } } };
}

function readTeamLogos(roster) {
  return new Map(roster.filter(team => team.logo).map(team => [team.id, readTournamentLogo(team.logo)]));
}

function broadcastState() {
  const manual = view(state);
  const { status, live, liveStandings, result, availableResults, local, latest, history } = broadcastResults(manual);
  const { results: programResults, ...published } = program;
  const roster = broadcastRoster();
  const teams = manual.teams.map(({ logo, ...team }) => team);
  const boards = status.enabled && manual.boards.team.demoDefault
    ? { ...manual.boards, team: { ...manual.boards.team, visible: false } } : manual.boards;
  const previewResults = previewResult(availableResults, tournament());
  const games = status.enabled ? status.games.map(game => game.number) : manual.completedMatches;
  const completed = status.enabled ? latest : local.at(-1);
  const ended = !!completed?.championKey;
  const manualInput = usesMatchPoint() || status.manualInput?.number <= session.tournament.totalMatches ? status.manualInput : null;
  const replayOptions = status.enabled ? [
    ...(availableResults && availableResults.matchNumber === latest?.matchNumber && !status.replayed
      ? [{ scope: 'imported', number: latest.matchNumber }] : []),
    ...(status.pendingReplay && (usesMatchPoint() || status.pendingReplay <= session.tournament.totalMatches)
      ? [{ scope: 'pending', number: status.pendingReplay }] : []),
  ] : !state.isDemo && !state.preparing && !manual.replayed ? [{ scope: 'local', number: state.matchNumber }] : [];
  const notices = {};
  if (latest && !session.sentImports[latest.source.id]?.includes(latest.sourceNumber)) {
    notices.unsent = latest.matchNumber;
    notices.unsentManual = !!status.games.at(-1)?.manual;
  }
  if (status.sourceId && programResults?.source?.id === status.sourceId) {
    const fresh = history.find(game => game.sourceNumber === (programResults.sourceNumber ?? programResults.matchNumber));
    const changes = fresh ? resultChanges(programResults, fresh, program.scene) : ['この試合の結果が取り下げられました。'];
    if (changes.length) notices.correction = { number: programResults.matchNumber, changes };
  }
  const previous = status.enabled ? latest?.series : state.isDemo ? [] : local.at(-1)?.series;
  const expected = status.enabled ? status.entries.length : state.isDemo || state.preparing ? 0 : state.teams.length;
  const observation = liveApi.view(state.roster, session.liveBindings, previous ?? [], expected, usesMatchPoint(), state.mode);
  return { ...manual, roster, teams, boards, adImages: ads.images.map(image => image.key), adIntervalSec: ads.intervalSec, liveStandings, tournamentLogos: logoKeys(tournamentLogos), presentation: { day: presentation.day, tournament: presentation.tournament, division: presentation.division, live, result },
    previewBackgroundKey: previewBackground?.key ?? null, overstat: { ...status, manualInput, notices }, results: availableResults, resultRef: resultReference(availableResults),
    tournament: tournament(), sample: !!sample, live: observation, liveVisible: session.liveVisible, ended, replayOptions, canReplay: !!replayOptions.length,
    canPrepare: !status.enabled && (manual.isDemo || (manual.finished && !ended && (usesMatchPoint() || manual.matchNumber < session.tournament.totalMatches))),
    previewResults, final: finalCandidates({ ...session, match: state }, previewResults, games), canRestore: !!previousProgram,
    discordDestination: discord.destination(),
    resultTransitionTiming, slideProfile: presentation.slideProfile, bgm: bgm.settings(), programBgm,
    program: { ...published, bgmTrack: programBgm[sceneBgmGroup(program.scene)] ?? null },
    resultOnAir: programResults ? { mode: program.scene, page: program.page } : null, programResults: programResults ?? null };
}

function resultReference(results) {
  return results ? createHash('sha256').update(JSON.stringify(results)).digest('base64url') : null;
}

function readSlideProfile(profile) {
  if (typeof profile !== 'string' || !/^[A-Za-z0-9_-]{0,100}$/.test(profile)) {
    throw new Error('ACCUP Slidesのプロファイル名は半角英数字、ハイフン、アンダースコアで入力してください。');
  }
  return profile;
}

function readWaiting(waiting, now) {
  if (!waiting || typeof waiting !== 'object' || !Number.isSafeInteger(waiting.endsAt)
    || waiting.endsAt < 0 || waiting.endsAt > now + 6000 * 1000) {
    throw new Error('カウントダウンの設定を確認してください。');
  }
  const fields = {};
  for (const [key, limit] of [['tournament', 64], ['division', 48], ['message', 100], ['nextMatchName', 64], ['map', 48], ['slideProfile', 100], ['hashtag', 64]]) {
    let value = waiting[key];
    if (value === undefined && key === 'nextMatchName' && typeof waiting.nextMatch === 'string' && waiting.nextMatch.length <= 16) {
      const number = waiting.nextMatch.trim();
      value = number ? `MATCH ${number.padStart(2, '0')}` : '';
    }
    if (value === undefined && (key === 'slideProfile' || key === 'hashtag')) value = '';
    if (typeof value !== 'string' || value.length > limit) throw new Error('待機画面の入力内容を確認してください。');
    fields[key] = value.trim();
  }
  readSlideProfile(fields.slideProfile);
  return { ...fields, endsAt: waiting.endsAt };
}

function readWinner(winner) {
  if (!state.roster.some(team => team.id === winner?.teamId)) {
    throw new Error('勝者発表に表示するチームを選んでください。');
  }
  if (typeof winner.heading !== 'string' || winner.heading.trim().length > 64) {
    throw new Error('勝者発表の見出しは64文字以内で入力してください。');
  }
  const entry = winnerPresentationEntry(winner.presentationKey);
  return { teamId: winner.teamId, heading: winner.heading.trim(), presentationKey: entry.key };
}

function winnerPresentationEntry(key) {
  const { live, result } = broadcastResults();
  if (key === undefined || key === live.key) return live;
  if (key === result?.key) return result;
  throw new Error('試合が切り替わりました。勝者発表の表示名を確認して再度反映してください。');
}

function winnerWithPresentation(winner) {
  const entry = winnerPresentationEntry(winner.presentationKey);
  return { ...winner, presentationKey: entry.key, day: presentation.day, matchLabel: entry.matchLabel };
}

function selectedProgram(action, now) {
  const scene = action.scene;
  if (scene === 'game') {
    return { scene, presentation: broadcastResults().live };
  }
  if (scene === 'waiting') {
    return { scene, waiting: action.waiting };
  }
  if (scene === 'slide') {
    return { scene, slideProfile: action.slideProfile };
  }
  if (scene === 'winner') {
    return { scene, winner: winnerWithPresentation(action.winner) };
  }
  if (scene === 'champion') {
    const champion = broadcastState().final?.champion;
    if (!champion || champion.token !== action.championToken) throw new Error('優勝画面を確認し直してください。');
    return { scene, champion };
  }
  if (!['match', 'series'].includes(scene)) throw new Error('送出するシーンを選んでください。');

  const { availableResults } = broadcastResults();
  const availableRef = resultReference(availableResults);
  if (!availableResults || !Number.isInteger(action.page) || action.page < 1
    || action.page > Math.ceil(availableResults[scene].length / 20)) {
    throw new Error('取得済みのリザルトとページを選んでください。');
  }
  const sameMatch = program.results?.broadcast?.key === availableResults.broadcast.key;
  if (scene === 'series' && program.scene === 'match' && sameMatch && program.resultRef === availableRef) {
    const transition = { id: randomUUID(), startsAt: now, ...resultTransitionTiming, matchPage: program.page };
    return { ...program, scene, page: action.page, transition };
  }
  return { scene, page: action.page, resultRef: availableRef, results: availableResults };
}

function publishProgram(next, { nextState = state, assignments = programBgm, restore = null, forgetPrevious = false, fields = {} } = {}) {
  const old = { program, previousProgram, programBgm, programLogoData, programTeamLogos };
  const previousSnapshot = { assets: session.assets ?? assetSources(), bgm: programBgm };
  previousProgram = forgetPrevious ? null : program;
  program = next;
  programBgm = assignments;
  try {
    if (restore) restoreAssets(restore);
    else snapshotProgramAssets();
    const result = program.results;
    let sentImports = session.sentImports;
    if (result?.source) {
      const key = result.source.id;
      const sent = sentImports[key] ?? [];
      const number = result.sourceNumber ?? result.matchNumber;
      if (!sent.includes(number)) sentImports = { ...sentImports, [key]: [...sent, number] };
    }
    persist(nextState, { assets: assetSources(), previousSnapshot: forgetPrevious ? null : previousSnapshot, sentImports, ...fields });
  } catch (error) {
    ({ program, previousProgram, programBgm, programLogoData, programTeamLogos } = old);
    throw error;
  }
}

function breakScene(message, current = state) {
  const number = current.matchNumber + Number(current.preparing);
  return { scene: 'waiting', waiting: { tournament: presentation.tournament, division: presentation.division, message,
    nextMatchName: number > 0 ? `MATCH ${String(number).padStart(2, '0')}` : '',
    map: current.map, endsAt: 0, slideProfile: '', hashtag: '' } };
}

function changeCompetition(action) {
  switch (action.type) {
    case 'setTournament': {
      const settings = tournamentSettings({ ...action, title: presentation.tournament, division: presentation.division }, state.isDemo ? 0 : state.matchNumber);
      if (!state.isDemo && state.matchNumber > 0 && settings.format !== session.tournament.format) {
        throw new Error('大会方式は第1試合の開始前に設定してください。');
      }
      persist(state, { tournament: settings });
      return true;
    }
    case 'startTournament': {
      if (!state.isDemo || overstat.enabled) throw new Error('本番またはOverstat連携がすでに進行しています。');
      const next = createTournament(Date.now(), state.roster);
      publishProgram(breakScene('第1試合を準備中', next), { nextState: next, forgetPrevious: true, fields: { champion: null } });
      liveApi.reset();
      return true;
    }
    case 'bindLive': {
      const binding = liveApi.bind(action, state.roster, session.liveBindings);
      if (binding.bindings !== session.liveBindings) persist(state, { liveBindings: binding.bindings });
      binding.apply();
      return true;
    }
    case 'setLiveVisible':
      persist(state, { liveVisible: action.visible === true });
      return true;
    case 'setLiveMode':
      if (!['match', 'series'].includes(action.mode)) throw new Error('観戦チームの集計範囲を選んでください。');
      persist({ ...state, mode: action.mode });
      return true;
    case 'confirmChampion': {
      const champion = confirmChampion(broadcastState().final, action, tournament());
      persist(state, { champion });
      return true;
    }
    case 'showSeriesAfterMatch': {
      if (program.scene !== 'match' || program.resultRef !== action.resultRef || broadcastState().resultRef !== action.resultRef) {
        throw new Error('リザルトが更新されました。総合順位をプレビューで確認してから反映してください。');
      }
      publishProgram(selectedProgram({ scene: 'series', page: 1 }, Date.now()), { restore: session.assets });
      return true;
    }
    case 'showHolding':
      publishProgram(breakScene('集計中'));
      return true;
    case 'restoreProgram':
      if (previousProgram) publishProgram({ ...previousProgram }, { assignments: session.previousSnapshot?.bgm ?? programBgm,
        restore: session.previousSnapshot?.assets });
      return true;
    case 'replayMatch': {
      let next = state;
      if (overstat.enabled) overstat.action(action, session.tournament.totalMatches, state.roster, usesMatchPoint());
      else next = applyAction(structuredClone(state), action, Date.now());
      const waiting = breakScene('再試合を準備中', next);
      waiting.waiting.nextMatchName = `MATCH ${String(action.number).padStart(2, '0')}`;
      if (overstat.enabled) waiting.waiting.map = action.replayScope === 'pending' ? '' : program.results?.map ?? '';
      publishProgram(waiting, { nextState: next, forgetPrevious: true, fields: { champion: null } });
      liveApi.reset();
      return true;
    }
    default:
      return false;
  }
}

function readRasterImage(data, label, maxMb) {
  const match = typeof data === 'string' && /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(data);
  if (!match) throw new Error(`${label}はPNG・JPEG・WebPを選択してください。`);
  const [, type, encoded] = match;
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length > maxMb * 1024 * 1024) throw new Error(`${label}は${maxMb} MB以下にしてください。`);
  if (!isImage(type, bytes)) throw new Error('画像ファイルの形式を読み取れません。');
  return { type, bytes, data, key: createHash('sha256').update(data).digest('base64url') };
}

function loadPreviewBackground() {
  try {
    const saved = JSON.parse(readFileSync(previewBackgroundPath, 'utf8'));
    return saved === null ? null : readRasterImage(saved, '背景画像', maxPreviewBackgroundMb);
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('背景画像を読み込めませんでした。', error.message);
    return null;
  }
}

function isImage(type, bytes) {
  const signature = bytes.subarray(0, 12);
  const valid = {
    'image/png': signature.subarray(0, 8).toString('hex') === '89504e470d0a1a0a',
    'image/jpeg': signature.subarray(0, 3).toString('hex') === 'ffd8ff',
    'image/webp': signature.toString('ascii', 0, 4) === 'RIFF' && signature.toString('ascii', 8, 12) === 'WEBP',
    'image/gif': /^GIF8[79]a$/.test(signature.toString('ascii', 0, 6)),
  };
  if (type === 'image/svg+xml') return /<svg(?=[\s/>])/.test(bytes.toString('utf8'));
  return valid[type];
}

function readTournamentLogo(data) {
  const match = typeof data === 'string' && /^data:(image\/(?:svg\+xml|png|jpeg|webp|gif));base64,([A-Za-z0-9+/]+={0,2})$/.exec(data);
  if (!match) throw new Error('SVG・PNG・JPEG・WebP・GIFの画像を選択してください。');
  const [, type, encoded] = match;
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length > maxImageBytes) throw new Error('大会ロゴは1ファイル2 MB以下にしてください。');
  if (!isImage(type, bytes)) throw new Error('画像ファイルの形式を読み取れません。');
  return { type, bytes, data, key: createHash('sha256').update(data).digest('base64url') };
}

function readTournamentLogos() {
  try {
    const saved = JSON.parse(readFileSync(logosPath, 'utf8'));
    return Object.fromEntries(logoSlots.filter(slot => Object.hasOwn(saved, slot)).map(slot => [slot, readTournamentLogo(saved[slot])]));
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}

function json(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(data));
}

function publish() {
  const message = `data: ${JSON.stringify(broadcastState())}\n\n`;
  for (const stream of streams) stream.write(message);
}

function sendLogo(response, logo, key) {
  if (!logo || logo.key !== key) return json(response, 404, { error: 'ロゴが見つかりません。' });
  response.writeHead(200, {
    'Content-Type': logo.type,
    'Cache-Control': 'private, no-cache',
    'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:",
  });
  response.end(logo.bytes);
}

async function handle(request, response) {
  const hosts = new Set([`${host}:${port}`, `localhost:${port}`]);
  if (!hosts.has(request.headers.host)) return json(response, 403, { error: 'ローカルURLを使用してください。' });

  const url = new URL(request.url, `http://${host}:${port}`);
  response.setHeader('X-Content-Type-Options', 'nosniff');
  if (request.method === 'POST' && url.pathname === '/api/bgm/upload') {
    if ((request.headers.origin && request.headers.origin !== `http://${request.headers.host}`)
      || request.headers['content-type'] !== 'application/octet-stream') {
      return json(response, 403, { error: 'デモ操作画面から操作してください。' });
    }
    if (Number(request.headers['content-length']) > maxBgmBytes) {
      request.resume();
      return json(response, 413, { error: bgmUploadError });
    }
    try {
      const track = await bgm.upload(request, url.searchParams.get('name'));
      if (!track) return json(response, 413, { error: bgmUploadError });
      publish();
      return json(response, 200, { track });
    } catch (error) {
      if (error.message !== bgmUploadError) throw error;
      return json(response, 400, { error: bgmUploadError });
    }
  }
  if (['GET', 'HEAD'].includes(request.method) && url.pathname.startsWith('/bgm/')) {
    if (await bgm.serve(request, response, url.pathname.slice('/bgm/'.length))) return;
    return json(response, 404, { error: '音源が見つかりません。' });
  }
  if (request.method === 'GET' && url.pathname === '/preview-background' && previewBackground?.key === url.searchParams.get('v')) {
    response.writeHead(200, { 'Content-Type': previewBackground.type, 'Cache-Control': 'private, max-age=3600' });
    response.end(previewBackground.bytes);
    return;
  }
  const adFile = url.pathname === '/ad-image' && [...ads.images, ...adOnAir.images].find(image => image.key === url.searchParams.get('v'));
  if (request.method === 'GET' && adFile) {
    response.writeHead(200, { 'Content-Type': adFile.type, 'Cache-Control': 'private, max-age=3600' });
    response.end(adFile.bytes);
    return;
  }
  if (request.method === 'GET' && url.pathname === '/tournament-logo') {
    const slot = url.searchParams.get('slot');
    const key = url.searchParams.get('v');
    const logo = logoSlots.includes(slot) ? [tournamentLogos[slot], programLogoData[slot]].find(entry => entry?.key === key) : null;
    return sendLogo(response, logo, key);
  }
  if (request.method === 'GET' && url.pathname === '/team-logo') {
    const team = url.searchParams.get('team');
    const key = url.searchParams.get('v');
    return sendLogo(response, [teamLogos.get(team), programTeamLogos.get(team)].find(entry => entry?.key === key), key);
  }
  if (request.method === 'GET' && url.pathname === '/api/stream') {
    response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    response.write(`retry: 1000\ndata: ${JSON.stringify(broadcastState())}\n\n`);
    streams.add(response);
    response.on('close', () => streams.delete(response));
    return;
  }
  if (request.method === 'GET' && url.pathname === '/api/state') return json(response, 200, broadcastState());
  if (request.method === 'POST' && url.pathname === '/api/action') {
    const origin = `http://${request.headers.host}`;
    if ((request.headers.origin && request.headers.origin !== origin)
      || request.headers['content-type'] !== 'application/json') {
      return json(response, 403, { error: 'デモ操作画面から操作してください。' });
    }
    let body = '';
    request.setEncoding('utf8');
    for await (const chunk of request) {
      body += chunk;
      if (body.length > Math.ceil(maxPreviewBackgroundBytes * 4 / 3) + 4096) return json(response, 413, { error: '操作データが大きすぎます。' });
    }
    try {
      const action = JSON.parse(body);
      if (!action || typeof action !== 'object') throw new Error('操作が不正です。');
      if (action.type === 'configureDiscord') {
        await discord.configure(action.webhook);
        publish();
        return json(response, 200, { destination: discord.destination() });
      }
      if (action.type === 'postResultDiscord') return json(response, 200, await discord.post(action, broadcastState));
      if (action.type === 'captureShareResult') {
        const current = broadcastState();
        const stale = 'リザルトが更新されました。共有画面を開き直してください。';
        const selection = selectedResult(current, action, stale);
        const { mode, results, page, champion } = selection;
        const frame = { program: { scene: mode, page, champion, roster: current.roster, logos: current.tournamentLogos },
          programResults: results ?? null };
        const png = await captureResultImage(`http://${host}:${port}/overlay`, frame);
        selectedResult(broadcastState(), action, stale);
        response.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
        response.end(png);
        return;
      }
      if (changeCompetition(action)) {
        publish();
        return json(response, 200, { ok: true });
      }
      if (action?.type === 'assignBgm') {
        bgm.assign(action.group, action.track);
        publish();
        return json(response, 200, { ok: true });
      }
      if (action?.type === 'saveTournamentInfo') {
        const fields = {};
        for (const [key, limit] of [['tournament', 64], ['division', 48]]) {
          if (typeof action[key] !== 'string' || action[key].trim().length > limit) throw new Error('大会情報の入力内容を確認してください。');
          fields[key] = action[key].trim();
        }
        const next = { ...presentation, ...fields };
        try {
          writeLocalJson(presentationPath, next);
        } catch (error) {
          console.error(error.message);
          return json(response, 500, { error: '大会情報を保存できませんでした。' });
        }
        presentation = next;
        publish();
        return json(response, 200, { ok: true });
      }
      if (['addAdImage', 'replaceAdImage', 'removeAdImage', 'saveAdInterval'].includes(action?.type)) {
        const next = changeAds(action);
        try {
          saveAds(next);
        } catch (error) {
          console.error(error.message);
          return json(response, 500, { error: '広告画像を保存できませんでした。' });
        }
        ads = next;
        publish();
        return json(response, 200, { ok: true });
      }
      if (action?.type === 'savePreviewBackground') {
        const next = action.image === null ? null : readRasterImage(action.image, '背景画像', maxPreviewBackgroundMb);
        try {
          writeLocalJson(previewBackgroundPath, action.image);
        } catch (error) {
          console.error(error.message);
          return json(response, 500, { error: '背景画像を保存できませんでした。' });
        }
        previewBackground = next;
        publish();
        return json(response, 200, { ok: true });
      }
      if (action?.type === 'saveTournamentLogo') {
        if (!logoSlots.includes(action.slot)) throw new Error('登録するロゴの種類を選んでください。');
        const next = { ...tournamentLogos };
        if (action.image === null) delete next[action.slot];
        else next[action.slot] = readTournamentLogo(action.image);
        try {
          writeLocalJson(logosPath, Object.fromEntries(Object.entries(next).map(([slot, logo]) => [slot, logo.data])));
        } catch (error) {
          console.error(error.message);
          return json(response, 500, { error: '大会ロゴを保存できませんでした。' });
        }
        tournamentLogos = next;
        publish();
        return json(response, 200, { ok: true });
      }
      if (['publishScene', 'sendResult', 'hideResult'].includes(action?.type)) {
        let selection = action.type === 'sendResult' ? { scene: action.mode, page: action.page }
          : action.type === 'hideResult' ? { scene: 'game' } : action;
        const now = Date.now();
        if (selection.scene === 'waiting') selection = { ...selection, waiting: readWaiting(selection.waiting, now) };
        if (selection.scene === 'winner') selection = { ...selection, winner: readWinner(selection.winner) };
        if (selection.scene === 'slide') selection = { ...selection, slideProfile: readSlideProfile(selection.slideProfile) };
        if (action.type === 'publishScene' && ['match', 'series'].includes(action.scene)) {
          // Check the reference against the results the preview showed, before the new names change it.
          const ref = resultReference(broadcastResults().availableResults);
          if (action.resultRef !== undefined && action.resultRef !== ref) throw new Error('リザルトが更新されました。プレビューを確認して再度反映してください。');
        }
        if (action.type === 'publishScene') {
          try {
            applyPresentationDraft(action.presentation, selection.scene === 'slide' ? selection.slideProfile : undefined);
          } catch (error) {
            if (error.code) { console.error(error.message); return json(response, 500, { error: '表示名を保存できませんでした。' }); }
            throw error;
          }
        }
        publishProgram(selectedProgram(selection, now), { assignments: action.type === 'publishScene' ? bgm.settings().assignments : programBgm });
        publish();
        return json(response, 200, { ok: true });
      }
      if (action?.type === 'saveTeam') {
        const logo = action.logo === undefined || action.logo === null ? null : readTournamentLogo(action.logo);
        const roster = upsertTeam(state.roster, action);
        try {
          writeLocalJson(rosterPath, roster);
        } catch (error) {
          console.error(error.message);
          return json(response, 500, { error: 'チーム名簿を保存できませんでした。' });
        }
        state.roster = roster;
        const id = action.id.trim().toUpperCase();
        if (logo) teamLogos.set(id, logo);
        else if (action.logo === null) teamLogos.delete(id);
        publish();
        return json(response, 200, { ok: true });
      }
      if (overstat.action(action, session.tournament.totalMatches, state.roster, usesMatchPoint())) {
        publish();
        return json(response, 200, { ok: true });
      }
      if (!state.isDemo && ['simulation', 'kill', 'eliminate', 'signal', 'finishDemo', 'reset'].includes(action.type)) {
        throw new Error('この操作は模擬試合で使えます。');
      }
      if (!state.isDemo && ['prepareMatch', 'startMatch'].includes(action.type)
        && (usesMatchPoint() ? localHistory().at(-1)?.championKey : state.matchNumber >= session.tournament.totalMatches)) {
        throw new Error('大会は終了しています。');
      }
      if (action.type === 'adBoard') {
        if (!ads.images.length) throw new Error('広告画像を登録してから表示してください。');
        // Snapshot the list now: later edits show only after the board is shown again.
        action.imageKeys = ads.images.map(image => image.key);
        action.intervalSec = ads.intervalSec;
      }
      if (action.type === 'teamBoard') action.useRoster = overstat.enabled;
      const next = applyAction(structuredClone(state), action, Date.now());
      if (action.type === 'startMatch' || action.type === 'reset') {
        const prefix = next.isDemo ? 'demo' : 'local';
        const match = matchPresentation(`${prefix}:${next.matchNumber}`, next.matchNumber, next.map);
        publishProgram({ scene: 'game', presentation: match }, { nextState: next, assignments: bgm.settings().assignments });
        liveApi.reset();
      } else if (action.type === 'adBoard') {
        persist(next, { adOnAir: { images: ads.images.map(image => image.data), intervalSec: ads.intervalSec } });
        adOnAir = ads;
      } else {
        persist(next);
      }
      publish();
      return json(response, 200, { ok: true });
    } catch (error) {
      return json(response, 400, { error: error instanceof SyntaxError ? '操作データが不正です。' : error.message, rowErrors: error.rowErrors });
    }
  }
  const map = /^\/map\/([a-z]+)\.webp$/.exec(url.pathname)?.[1];
  const asset = /^\/assets\/([a-z-]+\.(?:svg|woff2|ttf))$/.exec(url.pathname)?.[1];
  const file = files.get(url.pathname) ?? (url.pathname === '/map/worldsedge.png' ? ['assets/worlds-edge.png', 'image/png'] : null)
    ?? (map && map !== 'worldsedge' && Object.hasOwn(mapNames, map) ? [`assets/${map}.webp`, 'image/webp'] : null)
    ?? (asset ? [`assets/${asset}`, { svg: 'image/svg+xml', woff2: 'font/woff2', ttf: 'font/ttf' }[asset.split('.').at(-1)]] : null);
  if (request.method !== 'GET' || !file) return json(response, 404, { error: 'ページが見つかりません。' });
  try {
    const contents = await readFile(path.join(__dirname, file[0]));
    response.writeHead(200, { 'Content-Type': file[1] });
    response.end(contents);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    json(response, 404, { error: 'ファイルが見つかりません。' });
  }
}

if (sample && !session.program) {
  const final = broadcastState().final;
  const winner = final?.leaders[0];
  const players = state.roster.find(team => team.id === winner?.id)?.players.slice(0, 3);
  const champion = winner && players?.length === 3
    ? confirmChampion(final, { key: final.key, team: winner.key, school: winner.school, players }, tournament()) : null;
  publishProgram(selectedProgram({ scene: 'match', page: 1 }, Date.now()), { forgetPrevious: true, fields: { champion } });
}

const server = http.createServer((request, response) => {
  handle(request, response).catch(error => {
    console.error(error.message);
    if (response.headersSent) response.end();
    else json(response, 500, { error: 'デモサーバーでエラーが発生しました。' });
  });
});
server.on('upgrade', (request, socket, head) => {
  const localHosts = new Set([`${host}:${port}`, `localhost:${port}`]);
  if (!['/', '/liveapi'].includes(request.url) || !localHosts.has(request.headers.host)
    || (request.headers.origin && !localHosts.has(request.headers.origin.replace(/^http:\/\//, ''))) || liveSocket) {
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    return;
  }
  liveApi.connect();
  const upgraded = receiveLiveApi(request, socket, head, (data, type) => {
    if (liveApi.message(data, type) && !livePublish) livePublish = setTimeout(() => {
      livePublish = null;
      publish();
    }, 80).unref();
  }, () => {
    liveSocket = null;
    liveApi.disconnect();
    publish();
  });
  if (upgraded) liveSocket = socket;
  else liveApi.disconnect();
  publish();
});
server.listen(port, host, () => console.log(`Apex overlay demo: http://${host}:${port}/`));
setInterval(() => {
  if (overstat.enabled || !state.isDemo) return;
  const now = Date.now();
  if (state.simulating && !state.stale && now >= state.simulationDue) {
    const next = structuredClone(state);
    tick(next, now);
    try { persist(next); }
    catch (error) {
      console.error(error.message);
      state.simulating = false;
      state.simulationDue = null;
      state.stale = true;
    }
    publish();
  } else if (tick(state, now)) publish();
}, 150).unref();
setInterval(() => { void overstat.poll(Date.now()); }, 1000).unref();
setInterval(() => {
  for (const stream of streams) stream.write(': heartbeat\n\n');
}, 10000).unref();
