const item = id => document.getElementById(id);
const modeInputs = [...document.querySelectorAll('input[name="mode"]')];
const sceneButtons = [...document.querySelectorAll('[data-scene]')];
const sampleButtons = [...document.querySelectorAll('[data-sample-scene]')];
const sceneLabels = Object.fromEntries(sceneButtons.map(button => [button.dataset.scene, button.textContent]));
const waitingInputs = Object.fromEntries(['message', 'nextMatchName', 'map', 'slideProfile', 'hashtag'].map(key => [key, item(`waiting-${key}`)]));
const winnerTeam = item('winner-team');
const winnerHeading = item('winner-heading');
const slideProfile = item('slide-profile');
const bgmFile = item('bgm-file');
const bgmGroups = [...document.querySelectorAll('[data-bgm-group]')];
const bgmAudition = item('bgm-audition');
const auditionPlayer = createBgmPlayer();
let bgmListKey;
let bgmAuditionId = '';
let auditioning = false;
const infoInputs = { tournament: item('info-tournament'), division: item('info-division') };
let infoKey;
const waitingDuration = item('waiting-duration');
const interval = item('interval');
const target = item('target');
const connection = item('connection');
const feed = item('feed-label');
const boardTeam = item('board-team');
const adFile = item('ad-file');
const adInterval = item('ad-interval');
const maxAdImages = 10;
let adListKey;
const presentationTarget = item('presentation-target');
const presentationFields = Object.fromEntries(['day', 'match', 'map'].map(key => [key, item(`presentation-${key}`)]));
// The tournament tab's day and match fields are the same values as the 表示名 form above.
const tournamentTarget = item('tournament-target');
const tournamentNameFields = { day: item('tournament-day'), match: item('tournament-match') };
const nameFieldList = [...Object.values(presentationFields), ...Object.values(tournamentNameFields)];
// Draft display names. They go to the preview only and are saved when "本番へ反映" is pressed.
const nameDrafts = { day: null, matches: {} };
const previewBackgroundFile = item('preview-background-file');
const times = new Intl.DateTimeFormat('ja-JP', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
let state;
const rosterControls = createRosterControls(item, send);
const overstatControls = createOverstatControls(item, send);
const tournamentControls = createTournamentControls(item, send);
const liveApiControls = createLiveApiControls(item, send);
const resultShare = createResultShareControls(item, readFile);
const logoSlots = createLogoSlots();
let connected = false;
let pending = false;
let readingAdImage = false;
let readingPreviewBackground = false;
let readingLogo = false;
let uploadingBgm = false;
let previewScene = 'game';
let resultPage = 1;
let waitingInitialized = false;
let waitingEndsAt = 0;
let winnerTeamsKey;
let previewSelectionKey;
let previewPlayback;

function element(tag, content, className) {
  const result = document.createElement(tag);
  if (content !== undefined) result.textContent = content;
  if (className) result.className = className;
  return result;
}

function renderStandings() {
  const rows = state.teams.map(team => {
    const row = element('tr');
    row.dataset.team = team.id;
    row.classList.toggle('current', state.pageIds.includes(team.id));
    const name = element('td');
    const dot = element('span', undefined, 'team-dot');
    dot.style.setProperty('--team', team.color);
    name.append(dot, element('strong', team.id), element('small', team.name));
    const points = element('td', team.positionPoints);
    points.append(element('small', team.placement === null ? '保証' : `${team.placement}位`));
    row.append(element('td', team.rank), name, element('td', team.kills), points, element('td', team.total));
    return row;
  });
  item('standings').replaceChildren(...rows);
}

function renderBgmControls(working) {
  const tracks = state?.bgm.tracks ?? [];
  const listKey = JSON.stringify(tracks);
  if (listKey !== bgmListKey) {
    bgmListKey = listKey;
    for (const input of [...bgmGroups, bgmAudition]) {
      const label = input === bgmAudition ? '音源を選択' : '音楽なし';
      input.replaceChildren(new Option(label, ''), ...tracks.map(track => new Option(track.name, track.id)));
    }
  }
  for (const input of bgmGroups) {
    input.disabled = !working || !tracks.length;
    input.value = state?.bgm.assignments[input.dataset.bgmGroup] ?? '';
  }
  bgmFile.disabled = !working;
  bgmAudition.value = bgmAuditionId;
  bgmAudition.disabled = !tracks.length || uploadingBgm;
  item('play-bgm').disabled = !bgmAudition.value || auditioning;
  item('stop-bgm').disabled = !auditioning;
}

function showBgmError(message) {
  const error = item('bgm-error');
  error.textContent = message;
  error.hidden = !message;
}

function stopAudition() {
  auditionPlayer.stop();
  auditioning = false;
  renderControls();
}

function renderControls() {
  const working = connected && !pending && !readingAdImage && !readingLogo && !readingPreviewBackground && !uploadingBgm && !!state;
  const available = working && !state?.preparing && !state?.finished && !state?.stale;
  for (const id of ['visibility', 'reset']) item(id).disabled = !working;
  item('newMatch').disabled = !working || !state?.canPrepare;
  for (const id of ['pause', 'next', 'signal']) item(id).disabled = !working || state?.preparing;
  for (const id of ['simulation', 'kill', 'eliminate', 'target']) item(id).disabled = !available;
  for (const input of [...modeInputs, interval]) input.disabled = !working;
  for (const input of [boardTeam, adFile, adInterval, item('show-team')]) input.disabled = !working;
  // Text fields stay enabled while requests run, so typing is never interrupted.
  for (const input of [presentationTarget, tournamentTarget, ...nameFieldList]) input.disabled = !state;
  item('discard-names').hidden = !namesDirty();
  item('show-ad').disabled = !working || !state?.adImages?.length;
  item('hide-team').disabled = !working || !state?.boards.team.visible;
  item('hide-ad').disabled = !working || !state?.boards.ad.visible;
  renderAdList(working);
  for (const input of Object.values(infoInputs)) input.disabled = !state;
  item('save-tournament-info').disabled = !working || !infoChanged();
  previewBackgroundFile.disabled = !working;
  item('reset-preview-background').disabled = !working;
  for (const button of sceneButtons) {
    const scene = button.dataset.scene;
    if (scene === 'champion') button.hidden = !state?.final?.champion;
    button.disabled = !state || pending || (isResult(scene) && !state.results?.[scene]?.length)
      || (scene === 'champion' && !state?.final?.champion);
  }
  for (const button of sampleButtons) {
    const scene = button.dataset.sampleScene;
    button.disabled = sceneButtons.find(control => control.dataset.scene === scene).disabled;
    button.setAttribute('aria-pressed', String(previewScene === scene));
  }
  item('result-page').disabled = !state?.results || pending;
  item('waiting-editor').disabled = !state || pending;
  item('winner-editor').disabled = !state || pending;
  item('slide-editor').disabled = !state || pending;
  item('stop-wait-clock').disabled = !waitingEndsAt;
  renderBgmControls(working);
  const canPublish = state && (!isResult(previewScene) || state.results?.[previewScene]?.length)
    && (previewScene !== 'champion' || !!state.final?.champion)
    && (previewScene !== 'winner' || !!winnerTeam.value);
  item('publish-scene').disabled = !working || !canPublish || !hasSceneChanges();
  item('finish-demo').disabled = !working || state?.preparing || state?.finished;
  rosterControls.render(state, working);
  overstatControls.render(state, working);
  tournamentControls.render(state, working);
  liveApiControls.render(state, working);
  resultShare.render(state, working, previewScene, resultPage);
  item('result-next-series').hidden = state?.program.scene !== 'match';
  item('result-next-series').disabled = !working || state?.program.resultRef !== state?.resultRef;
  item('show-holding').disabled = !working || state?.program.waiting?.message === '集計中';
  item('restore-program').disabled = !working || !state?.canRestore;
  let registered = 0;
  for (const { slot, input, remove, image, placeholder, badge } of logoSlots) {
    const key = state?.tournamentLogos?.[slot];
    if (key) registered += 1;
    input.disabled = !working;
    remove.disabled = !working;
    remove.hidden = !key;
    setImage(image, placeholder, key ? `/tournament-logo?slot=${slot}&v=${key}` : null);
    badge.textContent = key ? '登録済み' : '未登録';
    badge.classList.toggle('is-visible', !!key);
  }
  item('logo-count').textContent = `${registered} / ${logoSlots.length} 登録済み`;
  if (state) item('roster').hidden = !!state.overstat?.enabled;
}

function setImage(image, placeholder, source) {
  image.hidden = !source;
  placeholder.hidden = !!source;
  if (source && image.getAttribute('src') !== source) image.src = source;
  if (!source) image.removeAttribute('src');
}

function tournamentInfo() {
  const info = { tournament: state?.presentation.tournament ?? '', division: state?.presentation.division ?? '' };
  if (!info.tournament && state?.overstat?.enabled) info.tournament = (state.results?.source?.title ?? '').slice(0, 64);
  return info;
}

function infoChanged() {
  if (!state) return false;
  return Object.entries(infoInputs).some(([key, input]) => input.value.trim() !== (state.presentation[key] ?? ''));
}

function renderTournamentInfo() {
  const key = JSON.stringify([state.presentation.tournament, state.presentation.division]);
  if (infoKey !== key) {
    infoKey = key;
    for (const [name, input] of Object.entries(infoInputs)) input.value = state.presentation[name] ?? '';
  }
  const info = tournamentInfo();
  item('waiting-tournament-label').textContent = info.tournament || '未設定';
  item('waiting-division-label').textContent = info.division || '未設定';
}

function isResult(scene) {
  return scene === 'match' || scene === 'series';
}

function waitingDraft() {
  const fields = Object.fromEntries(Object.entries(waitingInputs).map(([key, input]) => [key, input.value.trim()]));
  return { ...tournamentInfo(), ...fields, endsAt: waitingEndsAt };
}

function initializeWaiting() {
  if (waitingInitialized) return;
  const published = state.program.waiting;
  const linked = state.overstat?.enabled;
  const defaults = linked ? {} : { nextMatchName: `MATCH ${String(state.matchNumber + 1).padStart(2, '0')}`, map: state.nextMap };
  for (const [key, input] of Object.entries(waitingInputs)) input.value = ((published ?? defaults)[key] ?? '').slice(0, input.maxLength > 0 ? input.maxLength : 64);
  waitingEndsAt = published?.endsAt ?? 0;
  waitingInitialized = true;
}

function renderWinnerTeams(selected = winnerTeam.value) {
  const teams = state.roster.map(({ id, name }) => [id, name]);
  const key = JSON.stringify(teams);
  if (key !== winnerTeamsKey) {
    winnerTeam.replaceChildren(new Option('チームを選択', ''),
      ...teams.map(([id, name]) => new Option(`${name}（${id}）`, id)));
    winnerTeamsKey = key;
  }
  const value = teams.some(([id]) => id === selected) ? selected : '';
  if (winnerTeam.value !== value) winnerTeam.value = value;
}

function winnerDraft() {
  return { teamId: winnerTeam.value, heading: winnerHeading.value.trim(), presentationKey: currentNameEntry().key };
}

function sceneSelection() {
  if (isResult(previewScene)) return { scene: previewScene, page: resultPage, resultRef: state.resultRef };
  if (previewScene === 'champion') return { scene: previewScene, championToken: state.final?.champion?.token };
  if (previewScene === 'winner') return { scene: previewScene, winner: winnerDraft() };
  if (previewScene === 'waiting') return { scene: previewScene, waiting: waitingDraft() };
  if (previewScene === 'slide') return { scene: previewScene, slideProfile: slideProfile.value.trim() };
  return { scene: previewScene };
}

function presentationEntries() {
  return [state.presentation.live, state.presentation.result].filter(Boolean);
}

function pruneNameDrafts() {
  const entries = presentationEntries();
  if (nameDrafts.day === state.presentation.day) nameDrafts.day = null;
  for (const [key, draft] of Object.entries(nameDrafts.matches)) {
    const entry = entries.find(candidate => candidate.key === key);
    if (!entry || (draft.match === entry.match && draft.map === entry.map)) delete nameDrafts.matches[key];
  }
}

function namesDirty() {
  return !!state && (nameDrafts.day !== null || Object.keys(nameDrafts.matches).length > 0);
}

function namesPayload() {
  if (!namesDirty()) return undefined;
  return { day: nameDrafts.day ?? state.presentation.day, matches: { ...nameDrafts.matches } };
}

function previewNames() {
  if (!state || !namesDirty()) return null;
  const matches = Object.fromEntries(presentationEntries().map(entry => [entry.key, nameDrafts.matches[entry.key] ?? { match: entry.match, map: entry.map }]));
  return { day: nameDrafts.day ?? state.presentation.day, matches };
}

function hasSceneChanges() {
  const { program } = state;
  if (previewScene !== program.scene) return true;
  if (namesDirty()) return true;
  if (bgmGroups.some(input => state.bgm.assignments[input.dataset.bgmGroup] !== state.programBgm[input.dataset.bgmGroup])) return true;
  if (JSON.stringify(program.logos ?? {}) !== JSON.stringify(state.tournamentLogos ?? {})) return true;
  if (program.roster && JSON.stringify(program.roster) !== JSON.stringify(state.roster)) return true;
  if (previewScene === 'game' && program.presentation && JSON.stringify(program.presentation) !== JSON.stringify(state.presentation.live)) return true;
  if (previewScene === 'waiting') return JSON.stringify(waitingDraft()) !== JSON.stringify(program.waiting);
  if (previewScene === 'slide') return slideProfile.value.trim() !== program.slideProfile;
  if (previewScene === 'champion') return state.final?.champion?.token !== program.champion?.token;
  if (previewScene === 'winner') {
    const { teamId, heading, presentationKey } = winnerDraft();
    return teamId !== program.winner?.teamId || heading !== program.winner?.heading
      || presentationKey !== program.winner?.presentationKey
      || state.presentation.day !== program.winner?.day
      || currentNameEntry().matchLabel !== program.winner?.matchLabel;
  }
  return isResult(previewScene) && (resultPage !== program.page || state.resultRef !== program.resultRef);
}

function renderScene() {
  if (previewScene === 'champion' && !state.final?.champion) previewScene = state.sample && state.results ? 'match' : 'game';
  const pageCount = isResult(previewScene) ? Math.ceil((state.results?.[previewScene].length ?? 0) / 20) : 0;
  const pageSelect = item('result-page');
  resultPage = Math.min(resultPage, pageCount || 1);
  item('result-page-row').hidden = pageCount < 2;
  if (pageSelect.options.length !== pageCount) {
    pageSelect.replaceChildren(...Array.from({ length: pageCount }, (_, index) => new Option(`${index + 1} / ${pageCount}`, index + 1)));
  }
  pageSelect.value = String(resultPage);
  for (const button of sceneButtons) button.setAttribute('aria-pressed', String(button.dataset.scene === previewScene));
  item('waiting-editor').hidden = previewScene !== 'waiting';
  item('winner-editor').hidden = previewScene !== 'winner';
  if (previewScene === 'winner') renderWinnerTeams();
  item('slide-editor').hidden = previewScene !== 'slide';
  item('preview-background-controls').hidden = previewScene !== 'game';
  item('on-air-scene').textContent = sceneLabels[state.program.scene];
  item('scene-status').textContent = !connected ? '再接続中' : hasSceneChanges() ? '未反映' : '反映済み';
  const selection = sceneSelection();
  const playback = selection.scene === 'series' && selection.resultRef === previewPlayback?.resultRef ? previewPlayback : null;
  const draft = previewNames();
  const key = JSON.stringify([selection, playback?.transition.startsAt, draft]);
  if (key !== previewSelectionKey) {
    item('program-preview').contentWindow?.postMessage({ type: 'scene-preview', selection, playback, draft }, location.origin);
    previewSelectionKey = key;
  }
}

// The on-air sponsor list is a snapshot from the last "表示する", so compare against it.
function adOutdated() {
  const ad = state?.boards.ad;
  return !!ad?.visible && (JSON.stringify(ad.imageKeys) !== JSON.stringify(state.adImages) || ad.intervalSec !== state.adIntervalSec);
}

function renderAdAsset() {
  const keys = state?.adImages ?? [];
  const ad = state?.boards.ad;
  const outdated = adOutdated();
  setImage(item('ad-thumb-image'), item('ad-thumb-empty'), keys[0] ? `/ad-image?v=${encodeURIComponent(keys[0])}` : null);
  item('ad-summary').textContent = keys.length ? `${keys.length}枚 · ${state.adIntervalSec}秒ごとに切り替え（0.5秒フェード）` : '';
  if (outdated) item('ad-board-status').textContent = '表示中・前の設定';
  item('show-ad').textContent = outdated ? '新しい設定で表示し直す' : '表示する';
  if (!readingAdImage) item('ad-file-status').textContent = keys.length ? `登録済み · あと${maxAdImages - keys.length}枚追加できます` : 'PNG / JPEG / WebP · 2 MBまで · 推奨 302×114';
  item('ad-count').textContent = `${keys.length} / ${maxAdImages} 枚`;
  item('ad-empty').hidden = keys.length > 0;
  const status = item('sponsor-status');
  status.textContent = !keys.length ? '未登録' : outdated ? '配信は前の設定' : ad.visible ? '配信に表示中' : `${keys.length}枚 登録済み`;
  status.classList.toggle('is-visible', keys.length > 0);
  if (document.activeElement !== adInterval) adInterval.value = state.adIntervalSec;
}

// Rebuilds the rows only when the list changes, so a file picker that is open is not thrown away.
function renderAdList(working) {
  const keys = state?.adImages ?? [];
  const onAir = new Set(state?.boards.ad.visible ? state.boards.ad.imageKeys : []);
  const listKey = JSON.stringify(keys);
  if (listKey !== adListKey) {
    adListKey = listKey;
    item('ad-list').replaceChildren(...keys.map(createAdItem));
  }
  for (const [index, row] of [...item('ad-list').children].entries()) {
    row.querySelector('h3').textContent = `広告 ${index + 1}`;
    row.querySelector('.badge').hidden = !onAir.has(row.dataset.key);
    row.querySelector('input').disabled = !working;
    row.querySelector('.danger').disabled = !working;
  }
}

function createAdItem(key) {
  const row = element('li', undefined, 'ad-item card');
  row.dataset.key = key;
  const thumb = element('div', undefined, 'ad-thumb');
  const picture = element('img');
  picture.alt = '';
  picture.src = `/ad-image?v=${encodeURIComponent(key)}`;
  thumb.append(picture);
  const heading = element('div', undefined, 'sub-heading');
  heading.append(element('h3'), element('span', '配信中', 'badge is-live'));
  const picker = element('div', undefined, 'file-picker');
  const replace = element('label', '差し替え', 'button');
  const input = element('input');
  input.type = 'file';
  input.accept = 'image/png,image/jpeg,image/webp';
  replace.append(input);
  const remove = element('button', '削除', 'quiet-button danger');
  remove.type = 'button';
  picker.append(replace, remove);
  row.append(thumb, element('div', undefined, 'ad-item-body'));
  row.lastElementChild.append(heading, picker);
  input.addEventListener('change', async () => {
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    const image = await readAdFile(file);
    if (image && await send('replaceAdImage', { key, image })) item('sponsor-message').textContent = '広告画像を差し替えました。配信中の広告は「表示し直す」を押すまで前の設定のままです。';
    renderAdAsset();
  });
  remove.addEventListener('click', async () => {
    item('sponsor-message').textContent = '';
    if (await send('removeAdImage', { key })) item('sponsor-message').textContent = '広告画像を削除しました。';
  });
  return row;
}

function currentNameEntry() {
  const settings = state.presentation;
  presentationTarget.options[1].disabled = tournamentTarget.options[1].disabled = !settings.result;
  if (!settings.result) presentationTarget.value = 'live';
  tournamentTarget.value = presentationTarget.value;
  return settings[presentationTarget.value];
}

function renderPresentation() {
  pruneNameDrafts();
  const entry = currentNameEntry();
  const draft = nameDrafts.matches[entry.key];
  const values = { day: nameDrafts.day ?? state.presentation.day, match: draft?.match ?? entry.match, map: draft?.map ?? entry.map };
  for (const [key, field] of [...Object.entries(presentationFields), ...Object.entries(tournamentNameFields)]) {
    // Never rewrite the field being typed in; its value already is the draft.
    if (document.activeElement !== field && field.value !== values[key]) field.value = values[key];
  }
  presentationFields.match.placeholder = tournamentNameFields.match.placeholder = entry.defaultMatchLabel ?? entry.matchLabel;
  presentationFields.map.options[0].textContent = entry.autoMapLabel ? `自動（${entry.autoMapLabel}）` : '自動（取得したマップ）';
  const status = namesDirty() ? '未反映の変更があります' : '';
  item('presentation-status').textContent = status;
  item('tournament-name-status').textContent = status;
}

function renderBoards() {
  const { team, ad } = state.boards;
  const useRoster = state.preparing || state.overstat.enabled;
  const boardTeams = [...(useRoster ? state.roster : state.teams)].sort((a, b) => a.id.localeCompare(b.id));
  const nextOptions = boardTeams.map(entry => `${entry.id} · ${entry.name}`);
  if ([...boardTeam.options].map(option => option.text).join('\n') !== nextOptions.join('\n')) {
    const previous = boardTeam.value;
    boardTeam.replaceChildren(...boardTeams.map((entry, index) => new Option(nextOptions[index], entry.id)));
    const candidate = previous || team.teamId;
    if (boardTeams.some(entry => entry.id === candidate)) boardTeam.value = candidate;
  }
  for (const [id, board] of [['team', team], ['ad', ad]]) {
    const status = item(`${id}-board-status`);
    status.textContent = board.visible ? '表示中' : '非表示';
    status.classList.toggle('is-visible', board.visible);
  }
  renderAdAsset();
}

function render() {
  connection.classList.toggle('is-ready', connected);
  connection.lastElementChild.textContent = connected ? 'ローカル接続' : state ? '再接続中' : '接続中';
  if (state) renderScene();
  renderControls();
  if (!state) return;
  renderPresentation();
  renderTournamentInfo();
  item('reset-preview-background').hidden = !state.previewBackgroundKey;
  item('preview-background-status').textContent = state.previewBackgroundKey ? '背景画像を設定済み' : 'PNG / JPEG / WebP · 10 MBまで';
  const linked = !!state.overstat?.enabled;
  if (state.sample && item('overstat-match-row').parentElement !== item('sample-match-slot')) {
    item('sample-match-slot').append(item('overstat-match-row'));
  }
  item('sample-picker').hidden = !state.sample;
  item('ticker-controls').hidden = linked || !state.isDemo;
  for (const id of ['simulation-panel', 'activity-panel', 'leaderboard-panel', 'finish-demo']) item(id).hidden = linked || !state.isDemo;

  const matchInfo = (state.sample && state.presentation.result) || state.presentation.live;
  item('match-label').textContent = matchInfo.matchLabel;
  item('match-phase').textContent = state.sample ? '架空の6試合' : linked ? 'Overstat連携' : state.preparing ? '試合準備中' : state.isDemo ? '模擬試合' : '本番';
  item('map-label').textContent = matchInfo.mapLabel;
  feed.textContent = !connected ? '接続待ち' : sceneLabels[previewScene];
  feed.parentElement.classList.toggle('is-ready', connected);
  const showingGame = previewScene === 'game';
  item('remaining-label').textContent = !showingGame ? (isResult(previewScene) && !state.results ? 'リザルトの取得待ち' : '')
    : linked ? 'Overstat連携' : state.preparing ? '試合準備中'
    : state.stale || !connected ? '更新停止' : state.finished ? '試合終了' : `${state.remaining} 部隊残存`;
  item('rotation-page').hidden = linked || state.preparing;
  item('page-label').textContent = linked || state.preparing ? '' : `${String(state.page).padStart(2, '0')} / ${String(state.totalPages).padStart(2, '0')}`;
  item('pagination').replaceChildren(...Array.from({ length: state.totalPages }, (_, index) => {
    const mark = element('span');
    mark.classList.toggle('current', index + 1 === state.page);
    mark.setAttribute('aria-hidden', 'true');
    return mark;
  }));
  item('pause-label').textContent = state.paused ? '巡回を再開' : '巡回を停止';
  item('pause').firstElementChild.textContent = state.paused ? '▶' : 'Ⅱ';
  item('rotation-status').textContent = state.preparing ? '試合準備中' : state.paused ? '一時停止中' : '自動巡回中';
  item('visibility').setAttribute('aria-checked', String(state.visible));
  item('simulation-label').textContent = state.simulating ? 'シミュレーション停止' : '自動シミュレーション';
  item('simulation').setAttribute('aria-pressed', String(state.simulating));
  item('signal').textContent = state.stale ? '更新を復旧' : '更新停止を再現';
  item('points-heading').textContent = state.mode === 'series' ? '総合点' : '試合点';
  item('leaderboard-count').textContent = `${state.teams.length}チーム`;
  item('leaderboard-title').textContent = state.preparing ? '前の試合の表示' : '暫定順位';

  for (const input of modeInputs) input.checked = input.value === state.mode;
  if (document.activeElement !== interval) interval.value = state.interval;
  const selection = target.value;
  const available = state.teams.filter(team => team.placement === null).sort((a, b) => a.id.localeCompare(b.id));
  const currentOptions = [...target.options].map(option => option.value);
  if (currentOptions.join(',') !== available.map(team => team.id).join(',')) {
    const options = available.map(team => new Option(`${team.id} · ${team.name}`, team.id));
    target.replaceChildren(...(options.length ? options : [new Option('生存チームなし', '')]));
    if (available.some(team => team.id === selection)) target.value = selection;
    else if (!selection && available.some(team => team.id === 'NOVA')) target.value = 'NOVA';
  }
  item('events').replaceChildren(...state.events.map(event => {
    const row = element('li');
    row.append(element('span', event.text), element('time', times.format(event.time)));
    return row;
  }));
  renderStandings();
  renderBoards();
}

async function send(type, fields = {}) {
  if (!connected || pending) return false;
  const formErrors = { adBoard: 'ad-error', addAdImage: 'sponsor-error', replaceAdImage: 'sponsor-error', removeAdImage: 'sponsor-error', saveAdInterval: 'sponsor-error', saveTournamentInfo: 'tournament-info-error', saveTeam: 'roster-error', startMatch: 'lineup-error',
    connectOverstat: 'overstat-action-error', stopOverstat: 'overstat-action-error', selectOverstat: 'overstat-action-error',
    correctOverstat: 'overstat-correction-error', publishScene: 'scene-error', saveTournamentLogo: 'logo-error',
    savePreviewBackground: 'preview-background-error', assignBgm: 'bgm-error', confirmManualResult: 'manual-error',
    setTournament: 'tournament-error', startTournament: 'tournament-error', replayMatch: 'tournament-error',
    confirmChampion: 'champion-error', showSeriesAfterMatch: 'scene-error', showHolding: 'scene-error', restoreProgram: 'scene-error',
    bindLive: 'liveapi-error', bindOverstat: 'liveapi-error', setLiveVisible: 'liveapi-error', setLiveMode: 'liveapi-error' };
  const errorBox = item(formErrors[type] ?? 'error');
  errorBox.hidden = true;
  pending = true;
  renderControls();
  try {
    const response = await fetch('/api/action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type, ...fields }),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) {
      const failure = await response.json();
      if (type === 'confirmManualResult') tournamentControls.rowErrors(failure.rowErrors);
      throw new Error(failure.error);
    }
    return true;
  } catch (error) {
    errorBox.textContent = error.message || '操作を送信できませんでした。';
    errorBox.hidden = false;
    return false;
  } finally {
    pending = false;
    renderControls();
  }
}

for (const id of ['pause', 'next', 'visibility', 'simulation', 'signal']) {
  item(id).addEventListener('click', () => send(id));
}
for (const id of ['kill', 'eliminate']) item(id).addEventListener('click', () => send(id, { team: target.value }));
interval.addEventListener('change', () => {
  if (!interval.checkValidity() || !interval.value) {
    interval.reportValidity();
    interval.value = state.interval;
    return;
  }
  send('settings', { mode: state.mode, interval: interval.valueAsNumber });
});
for (const input of modeInputs) {
  input.addEventListener('change', () => send('settings', { mode: input.value, interval: state.interval }));
}
for (const button of sceneButtons) {
  button.addEventListener('click', () => {
    const nextScene = button.dataset.scene;
    if (previewScene === nextScene) return;
    previewPlayback = previewScene === 'match' && nextScene === 'series' && state.results?.match.length
      ? { resultRef: state.resultRef, results: state.results,
          transition: { startsAt: Date.now(), ...state.resultTransitionTiming, matchPage: resultPage } }
      : null;
    previewScene = nextScene;
    if (previewScene === 'waiting') initializeWaiting();
    resultPage = 1;
    render();
  });
}
item('result-page').addEventListener('change', event => {
  previewPlayback = null;
  resultPage = Number(event.target.value);
  render();
});
for (const button of sampleButtons) {
  button.addEventListener('click', () => sceneButtons.find(control => control.dataset.scene === button.dataset.sampleScene).click());
}
item('finish-demo').addEventListener('click', () => send('finishDemo'));
item('result-next-series').addEventListener('click', async () => {
  if (!await send('showSeriesAfterMatch', { resultRef: state.program.resultRef })) return;
  previewScene = 'series';
  resultPage = 1;
  render();
});
item('show-holding').addEventListener('click', () => send('showHolding'));
item('restore-program').addEventListener('click', () => send('restoreProgram'));
item('publish-scene').addEventListener('click', async () => {
  if (pending) return;
  if (previewScene === 'waiting' && !waitingInputs.slideProfile.reportValidity()) return;
  if (previewScene === 'slide' && !slideProfile.reportValidity()) return;
  const names = namesPayload();
  const sentDrafts = JSON.stringify(nameDrafts);
  if (await send('publishScene', { ...sceneSelection(), presentation: names }) && JSON.stringify(nameDrafts) === sentDrafts) {
    nameDrafts.day = null;
    nameDrafts.matches = {};
  }
  render();
});
item('waiting-editor').addEventListener('input', render);
item('winner-editor').addEventListener('input', render);
slideProfile.addEventListener('input', render);
for (const input of bgmGroups) {
  input.addEventListener('change', () => send('assignBgm', { group: input.dataset.bgmGroup, track: input.value || null }));
}
bgmFile.addEventListener('change', async () => {
  const file = bgmFile.files[0];
  if (!file) return;
  bgmFile.value = '';
  showBgmError('');
  if (file.size > 100 * 1024 * 1024) {
    showBgmError('100 MiB以下の音声ファイルを選択してください。');
    return;
  }
  uploadingBgm = true;
  stopAudition();
  const status = item('bgm-file-status');
  status.textContent = '音源を登録中';
  try {
    const response = await fetch('/api/bgm/upload?name=' + encodeURIComponent(file.name), {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: file,
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    bgmAuditionId = result.track.id;
    status.textContent = result.track.name + ' を登録しました';
  } catch (error) {
    status.textContent = 'MP3 / WAV / OGG / M4A · 100 MiBまで';
    showBgmError(error.message || '音源を登録できませんでした。');
  } finally {
    uploadingBgm = false;
    renderControls();
  }
});
bgmAudition.addEventListener('change', () => {
  bgmAuditionId = bgmAudition.value;
  stopAudition();
});
item('play-bgm').addEventListener('click', async () => {
  const track = bgmAudition.value;
  if (!track) return;
  showBgmError('');
  auditionPlayer.select(track);
  auditioning = true;
  renderControls();
  try {
    await auditionPlayer.play();
  } catch (error) {
    if (error.name === 'AbortError') return;
    stopAudition();
    showBgmError('この音源を再生できませんでした。');
  }
});
item('stop-bgm').addEventListener('click', stopAudition);
item('start-wait-clock').addEventListener('click', () => {
  if (!waitingDuration.reportValidity()) return;
  waitingEndsAt = Date.now() + waitingDuration.valueAsNumber * 1000;
  render();
});
item('stop-wait-clock').addEventListener('click', () => {
  waitingEndsAt = 0;
  render();
});
item('program-preview').addEventListener('load', () => {
  previewSelectionKey = undefined;
  if (state) renderScene();
});

item('team-form').addEventListener('submit', event => {
  event.preventDefault();
  send('teamBoard', { team: boardTeam.value, players: rosterControls.playersFor(boardTeam.value) });
});
for (const board of ['team', 'ad']) item(`hide-${board}`).addEventListener('click', () => send('hideBoard', { board }));

function readFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('画像ファイルを読み込めません。'));
    reader.readAsDataURL(file);
  });
}

function createLogoSlots() {
  const slots = {
    'wide-white': ['横長ロゴ・白', '試合画面の順位帯で使用（黒版が未登録のとき）'],
    'wide-black': ['横長ロゴ・黒', '試合画面の順位帯で優先して使用'],
    'square-white': ['正方形シンボル・白', '総合順位の画面で使用'],
    'square-black': ['正方形シンボル・黒', '現在の配信画面では未使用（予備）'],
  };
  return Object.entries(slots).map(([slot, [label, hint]]) => {
    const card = item('logo-slot-template').content.firstElementChild.cloneNode(true);
    const input = card.querySelector('input');
    const picker = card.querySelector('label.button');
    const remove = card.querySelector('.quiet-button');
    const image = card.querySelector('img');
    const placeholder = card.querySelector('.logo-preview span');
    const badge = card.querySelector('.badge');
    card.dataset.slot = slot;
    card.querySelector('h3').textContent = label;
    card.querySelector('.hint').textContent = hint;
    input.id = `logo-${slot}`;
    picker.htmlFor = input.id;
    image.alt = `${label}のプレビュー`;
    input.setAttribute('aria-label', `${label}の画像ファイル`);
    remove.setAttribute('aria-label', `${label}を削除`);
    input.addEventListener('change', async () => {
      const file = input.files[0];
      input.value = '';
      if (!file) return;
      const data = await readLogoFile(file);
      if (data && await send('saveTournamentLogo', { slot, image: data })) item('logo-status').textContent = `${label}を保存しました。プレビューで確認し、「本番へ反映」で配信に出ます。`;
    });
    remove.addEventListener('click', async () => {
      item('logo-status').textContent = '';
      if (await send('saveTournamentLogo', { slot, image: null })) item('logo-status').textContent = `${label}を削除しました。「本番へ反映」で配信からも外れます。`;
    });
    item('logo-slots').append(card);
    return { slot, input, remove, image, placeholder, badge };
  });
}

async function readLogoFile(file) {
  const errorBox = item('logo-error');
  errorBox.hidden = true;
  item('logo-status').textContent = '';
  if (file.size > 2 * 1024 * 1024) {
    errorBox.textContent = '大会ロゴは1ファイル2 MB以下にしてください。';
    errorBox.hidden = false;
    return null;
  }
  const types = { svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };
  const extension = file.name.split('.').at(-1).toLowerCase();
  const type = Object.values(types).includes(file.type) ? file.type : Object.hasOwn(types, extension) && types[extension];
  readingLogo = true;
  renderControls();
  try {
    if (!type) throw new Error();
    const data = await readFile(file.slice(0, file.size, type));
    const image = new Image();
    image.src = data;
    await image.decode();
    return data;
  } catch {
    errorBox.textContent = '画像を読み込めません。SVG・PNG・JPEG・WebP・GIFのファイルを確認してください。';
    errorBox.hidden = false;
    return null;
  } finally {
    readingLogo = false;
    renderControls();
  }
}

previewBackgroundFile.addEventListener('change', async () => {
  const file = previewBackgroundFile.files[0];
  if (!file) return;
  previewBackgroundFile.value = '';
  const errorBox = item('preview-background-error');
  errorBox.hidden = true;
  readingPreviewBackground = true;
  renderControls();
  try {
    if (file.size > 10 * 1024 * 1024) throw new Error('背景画像は10 MB以下にしてください。');
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('背景画像はPNG・JPEG・WebPを選択してください。');
    const bitmap = await createImageBitmap(file).catch(() => { throw new Error('背景画像を読み込めません。'); });
    bitmap.close();
    const image = await readFile(file);
    if (!connected) throw new Error('再接続してから画像を選び直してください。');
    await send('savePreviewBackground', { image });
  } catch (error) {
    errorBox.textContent = error.message;
    errorBox.hidden = false;
  } finally {
    readingPreviewBackground = false;
    renderControls();
  }
});
item('reset-preview-background').addEventListener('click', () => send('savePreviewBackground', { image: null }));

// Reads one sponsor image as a data URL. Returns null, after showing the reason, when it cannot be used.
async function readAdFile(file) {
  const errorBox = item('sponsor-error');
  errorBox.hidden = true;
  item('sponsor-message').textContent = '';
  if (file.size > 2 * 1024 * 1024) {
    errorBox.textContent = '広告画像は2 MB以下にしてください。';
    errorBox.hidden = false;
    return null;
  }
  readingAdImage = true;
  item('ad-file-status').textContent = `${file.name} を読み込み中…`;
  renderControls();
  try {
    const bitmap = await createImageBitmap(file);
    bitmap.close();
    return await readFile(file);
  } catch {
    errorBox.textContent = '画像を読み込めません。PNG・JPEG・WebPのファイルを確認してください。';
    errorBox.hidden = false;
    return null;
  } finally {
    readingAdImage = false;
    renderControls();
  }
}

adFile.addEventListener('change', async () => {
  const file = adFile.files[0];
  adFile.value = '';
  if (!file) return;
  const image = await readAdFile(file);
  if (image && await send('addAdImage', { image })) {
    item('sponsor-message').textContent = state?.boards.ad.visible ? '広告画像を追加しました。配信中の広告は「表示し直す」を押すまで前の設定のままです。' : '広告画像を追加しました。「配信操作」のボード送出から表示できます。';
  }
  renderAdAsset();
});
adInterval.addEventListener('change', () => {
  if (!adInterval.checkValidity() || !adInterval.value) {
    adInterval.reportValidity();
    adInterval.value = state.adIntervalSec;
    return;
  }
  item('sponsor-message').textContent = '';
  send('saveAdInterval', { seconds: adInterval.valueAsNumber });
});

item('ad-form').addEventListener('submit', event => {
  event.preventDefault();
  send('adBoard');
});

item('tournament-info-form').addEventListener('input', renderControls);
item('tournament-info-form').addEventListener('submit', async event => {
  event.preventDefault();
  item('tournament-info-status').textContent = '';
  const values = Object.fromEntries(Object.entries(infoInputs).map(([key, input]) => [key, input.value.trim()]));
  if (await send('saveTournamentInfo', values)) item('tournament-info-status').textContent = '保存しました';
});

const views = [...document.querySelectorAll('[data-view]')];
function showView(name, { focus, scroll = true } = {}) {
  if (!views.some(tab => tab.dataset.view === name)) name = 'live';
  for (const tab of views) {
    const selected = tab.dataset.view === name;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    item(`view-${tab.dataset.view}`).hidden = !selected;
  }
  if (location.hash.slice(1) !== name) history.replaceState(null, '', `#${name}`);
  if (focus) item(focus)?.scrollIntoView({ block: 'start' });
  else if (scroll) window.scrollTo({ top: 0 });
}
for (const tab of views) {
  tab.addEventListener('click', () => showView(tab.dataset.view));
  tab.addEventListener('keydown', event => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    const next = views[(views.indexOf(tab) + step + views.length) % views.length];
    next.focus();
    showView(next.dataset.view);
  });
}
for (const link of document.querySelectorAll('[data-goto]')) {
  link.addEventListener('click', () => showView(link.dataset.goto, { focus: link.dataset.focus }));
}
window.addEventListener('hashchange', () => showView(location.hash.slice(1), { scroll: false }));
showView(location.hash.slice(1), { scroll: false });

item('reset').addEventListener('click', async () => {
  if (await send('reset')) {
    boardTeam.selectedIndex = [...boardTeam.options].findIndex(option => option.value === state.boards.team.teamId);
    item('ad-error').hidden = true;
  }
});

function setNameTarget(value) {
  presentationTarget.value = value;
  tournamentTarget.value = value;
  item('presentation-error').hidden = true;
  renderPresentation();
  if (previewScene === 'winner') {
    renderScene();
    renderControls();
  }
}
presentationTarget.addEventListener('change', () => setNameTarget(presentationTarget.value));
tournamentTarget.addEventListener('change', () => setNameTarget(tournamentTarget.value));
// Both name forms edit the same drafts, so typing in either one updates the other and the preview at once.
function editName(name, value) {
  const entry = currentNameEntry();
  if (name === 'day') {
    nameDrafts.day = value.trim();
  } else {
    const draft = nameDrafts.matches[entry.key] ?? { match: entry.match, map: entry.map };
    nameDrafts.matches[entry.key] = name === 'match' ? { ...draft, match: value.trim() } : { ...draft, map: value };
  }
  pruneNameDrafts();
  renderPresentation();
  renderScene();
  renderControls();
}
for (const form of [item('presentation-form'), item('tournament-name-form')]) {
  form.addEventListener('submit', event => event.preventDefault());
  form.addEventListener('input', event => {
    const name = event.target.dataset.name;
    if (state && name) editName(name, event.target.value);
  });
}
item('discard-names').addEventListener('click', () => {
  nameDrafts.day = null;
  nameDrafts.matches = {};
  for (const field of Object.values(presentationFields)) field.blur();
  render();
});

renderControls();
let stream;
function connect() {
  stream = new EventSource('/api/stream');
  stream.onmessage = event => {
    connected = true;
    const first = !state;
    state = JSON.parse(event.data);
    if (first) {
      const { scene, page } = state.program;
      slideProfile.value = state.slideProfile ?? '';
      if (!isResult(scene) || state.results) {
        previewScene = scene;
        resultPage = page ?? 1;
      }
      if (previewScene === 'waiting') initializeWaiting();
      if (previewScene === 'winner') {
        renderWinnerTeams(state.program.winner?.teamId);
        winnerHeading.value = state.program.winner?.heading ?? '';
        if (state.presentation.result && state.presentation.result.key === state.program.winner?.presentationKey) {
          presentationTarget.value = 'result';
        }
      }
    }
    render();
  };
  stream.onerror = () => {
    connected = false;
    render();
  };
}
window.addEventListener('pagehide', () => {
  stream.close();
  stopAudition();
});
window.addEventListener('pageshow', event => { if (event.persisted) connect(); });
connect();
