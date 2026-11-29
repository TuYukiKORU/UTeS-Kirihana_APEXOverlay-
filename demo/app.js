const item = id => document.getElementById(id);
const modeInputs = [...document.querySelectorAll('input[name="mode"]')];
const resultInputs = [...document.querySelectorAll('input[name="result-mode"]')];
const interval = item('interval');
const target = item('target');
const connection = item('connection');
const feed = item('feed-label');
const fill = item('rotation-fill');
const boardTeam = item('board-team');
const adTitle = item('ad-title');
const adDetail = item('ad-detail');
const adFile = item('ad-file');
const times = new Intl.DateTimeFormat('ja-JP', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
let state;
const rosterControls = createRosterControls(item, send);
const overstatControls = createOverstatControls(item, send);
let connected = false;
let pending = false;
let readingAdImage = false;
let dropAdImage = false;
let publishedAd;
let resultMode = 'match';
let resultPage = 1;
let previewingResult = false;
let previewSelectionKey;
let receivedAt = performance.now();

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

function renderControls() {
  const working = connected && !pending && !readingAdImage && !!state;
  const available = working && !state?.preparing && !state?.finished && !state?.stale;
  for (const id of ['visibility', 'newMatch', 'reset']) item(id).disabled = !working;
  for (const id of ['pause', 'next', 'signal']) item(id).disabled = !working || state?.preparing;
  for (const id of ['simulation', 'kill', 'eliminate', 'target']) item(id).disabled = !available;
  for (const input of [...modeInputs, interval]) input.disabled = !working;
  for (const input of [boardTeam, adTitle, adDetail, adFile, item('show-team')]) input.disabled = !working;
  item('show-ad').disabled = !working;
  item('hide-team').disabled = !working || !state?.boards.team.visible;
  item('hide-ad').disabled = !working || !state?.boards.ad.visible;
  const hasResults = working && !!state?.results;
  for (const control of [...resultInputs, item('result-page'), item('result-preview'), item('result-send')]) control.disabled = !hasResults;
  item('result-return').disabled = !working || !state?.resultOnAir;
  item('finish-demo').disabled = !working || state?.preparing || state?.finished;
  rosterControls.render(state, working);
  overstatControls.render(state, working);
  if (state?.overstat?.enabled) {
    item('roster-intro').hidden = true;
    item('lineup-form').hidden = true;
  }
}

function renderResults() {
  const pageCount = state.results ? Math.ceil(state.results[resultMode].length / 20) : 0;
  const pageSelect = item('result-page');
  if (pageCount === 0) previewingResult = false;
  resultPage = Math.min(resultPage, pageCount || 1);
  item('result-page-row').hidden = pageCount < 2;
  if (pageSelect.options.length !== pageCount) {
    pageSelect.replaceChildren(...Array.from({ length: pageCount }, (_, index) => new Option(`${index + 1} / ${pageCount}`, index + 1)));
  }
  pageSelect.value = String(resultPage);
  item('result-preview').textContent = previewingResult ? 'プレビューを閉じる' : 'プレビュー';
  item('result-preview').setAttribute('aria-pressed', String(previewingResult));
  const onAirLabel = state.resultOnAir?.mode === 'series' ? '総合順位' : '試合結果';
  const status = item('result-status');
  status.textContent = state.resultOnAir ? `${onAirLabel}を送出中` : state.results ? '表示できます'
    : state.overstat?.enabled ? '結果待ち' : state.preparing ? '試合準備中' : '試合中';
  status.classList.toggle('is-visible', !!state.resultOnAir);
  const selection = previewingResult ? { mode: resultMode, page: resultPage } : null;
  const key = selection ? `${selection.mode}/${selection.page}` : '';
  if (key !== previewSelectionKey) {
    item('program-preview').contentWindow?.postMessage({ type: 'result-preview', selection }, location.origin);
    previewSelectionKey = key;
  }
}

function renderAdAsset() {
  const file = adFile.files[0];
  const saved = !!state?.boards.ad.imageKey;
  item('ad-file-status').textContent = file ? file.name : dropAdImage ? '次の送出で画像を外す' : saved ? '画像設定済み' : 'PNG / JPEG / WebP · 2 MBまで';
  item('clear-ad-file').hidden = !file && (!saved || dropAdImage);
}

function renderBoards() {
  const { team, ad } = state.boards;
  const boardTeams = [...(state.preparing ? state.roster : state.teams)].sort((a, b) => a.id.localeCompare(b.id));
  const nextOptions = boardTeams.map(entry => `${entry.id} · ${entry.name}`);
  if ([...boardTeam.options].map(option => option.text).join('\n') !== nextOptions.join('\n')) {
    const previous = boardTeam.value;
    boardTeam.replaceChildren(...boardTeams.map((entry, index) => new Option(nextOptions[index], entry.id)));
    const candidate = previous || team.teamId;
    if (boardTeams.some(entry => entry.id === candidate)) boardTeam.value = candidate;
  }
  if (!publishedAd || (adTitle.value === publishedAd.title && adDetail.value === publishedAd.detail)) {
    adTitle.value = ad.title;
    adDetail.value = ad.detail;
  }
  publishedAd = ad;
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
  renderControls();
  if (!state) return;
  renderResults();
  const linked = !!state.overstat?.enabled;
  for (const id of ['ticker-controls', 'simulation-panel', 'activity-panel', 'leaderboard-panel', 'finish-demo']) item(id).hidden = linked;

  item('match-label').textContent = linked ? (state.results ? `GAME ${state.results.matchNumber}` : '')
    : `MATCH ${String(state.matchNumber + Number(state.preparing)).padStart(2, '0')}`;
  item('match-phase').textContent = linked ? 'Overstat連携' : state.preparing ? '試合準備中' : '模擬試合';
  item('map-label').textContent = linked ? state.results?.map ?? '' : state.preparing ? state.nextMap : state.map;
  feed.textContent = !connected ? '接続待ち' : previewingResult ? 'リザルトのプレビュー' : state.resultOnAir ? 'リザルト送出中'
    : linked ? 'リザルト送出待ち' : state.visible ? '順位帯 ON' : '順位帯 OFF';
  feed.parentElement.classList.toggle('is-ready', connected && !previewingResult && ((!linked && state.visible) || !!state.resultOnAir));
  feed.parentElement.classList.toggle('is-hidden', connected && !previewingResult && !state.resultOnAir && !state.visible);
  const showingResults = previewingResult || !!state.resultOnAir;
  item('remaining-label').textContent = showingResults ? '試合終了後のリザルト' : linked ? 'Overstat連携' : state.preparing ? '試合準備中'
    : state.stale || !connected ? '更新停止' : state.finished ? '試合終了' : `${state.remaining} 部隊残存`;
  item('page-label').textContent = showingResults || linked || state.preparing ? '' : `${String(state.page).padStart(2, '0')} / ${String(state.totalPages).padStart(2, '0')}`;
  item('pagination').style.visibility = showingResults || linked || state.preparing ? 'hidden' : '';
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

function updateProgress(now) {
  if (state) {
    const elapsed = state.paused ? 0 : now - receivedAt;
    const ratio = state.overstat?.enabled || state.preparing || previewingResult || state.resultOnAir ? 0 : Math.max(0, (state.msLeft - elapsed) / (state.interval * 1000));
    fill.style.transform = `scaleX(${ratio})`;
  }
  requestAnimationFrame(updateProgress);
}
requestAnimationFrame(updateProgress);

async function send(type, fields = {}) {
  if (!connected || pending) return false;
  const formErrors = { adBoard: 'ad-error', saveTeam: 'roster-error', startMatch: 'lineup-error',
    connectOverstat: 'overstat-action-error', stopOverstat: 'overstat-action-error', selectOverstat: 'overstat-action-error',
    correctOverstat: 'overstat-correction-error' };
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
    if (!response.ok) throw new Error((await response.json()).error);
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
for (const input of resultInputs) {
  input.addEventListener('change', () => {
    resultMode = input.value;
    resultPage = 1;
    render();
  });
}
item('result-page').addEventListener('change', event => {
  resultPage = Number(event.target.value);
  render();
});
item('finish-demo').addEventListener('click', () => send('finishDemo'));
item('result-preview').addEventListener('click', () => {
  previewingResult = !previewingResult;
  render();
});
item('result-send').addEventListener('click', async () => {
  if (await send('sendResult', { mode: resultMode, page: resultPage })) {
    previewingResult = false;
    render();
  }
});
item('result-return').addEventListener('click', async () => {
  if (await send('hideResult')) {
    previewingResult = false;
    render();
  }
});
item('program-preview').addEventListener('load', () => {
  previewSelectionKey = undefined;
  if (state) renderResults();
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

adFile.addEventListener('change', () => {
  dropAdImage = false;
  renderAdAsset();
});
item('clear-ad-file').addEventListener('click', () => {
  adFile.value = '';
  dropAdImage = !!state.boards.ad.imageKey;
  renderAdAsset();
});

item('ad-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (readingAdImage) return;
  const errorBox = item('ad-error');
  errorBox.hidden = true;
  const fields = { title: adTitle.value, detail: adDetail.value };
  const file = adFile.files[0];
  if (dropAdImage) fields.image = null;
  if (file) {
    if (file.size > 2 * 1024 * 1024) {
      errorBox.textContent = '広告画像は2 MB以下にしてください。';
      errorBox.hidden = false;
      return;
    }
    readingAdImage = true;
    renderControls();
    try {
      const bitmap = await createImageBitmap(file);
      bitmap.close();
      fields.image = await readFile(file);
    } catch {
      errorBox.textContent = '画像を読み込めません。PNG・JPEG・WebPのファイルを確認してください。';
      errorBox.hidden = false;
      return;
    } finally {
      readingAdImage = false;
      renderControls();
    }
  }
  if (await send('adBoard', fields)) {
    adFile.value = '';
    dropAdImage = false;
    renderAdAsset();
  }
});

item('reset').addEventListener('click', async () => {
  if (await send('reset')) {
    boardTeam.selectedIndex = [...boardTeam.options].findIndex(option => option.value === state.boards.team.teamId);
    adTitle.value = '';
    adDetail.value = '';
    adFile.value = '';
    dropAdImage = false;
    item('ad-error').hidden = true;
    renderAdAsset();
  }
});

renderControls();
let stream;
function connect() {
  stream = new EventSource('/api/stream');
  stream.onmessage = event => {
    connected = true;
    receivedAt = performance.now();
    state = JSON.parse(event.data);
    render();
  };
  stream.onerror = () => {
    connected = false;
    render();
  };
}
window.addEventListener('pagehide', () => stream.close());
window.addEventListener('pageshow', event => { if (event.persisted) connect(); });
connect();
