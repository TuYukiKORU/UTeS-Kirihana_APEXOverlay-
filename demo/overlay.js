const preview = new URLSearchParams(location.search).get('preview') === '1';
let previewResult = null;
document.body.classList.toggle('preview', preview);

const overlay = document.querySelector('#overlay');
const ticker = document.querySelector('#ticker');
const cards = document.querySelector('#cards');
const status = document.querySelector('#status');
const match = document.querySelector('#match');
const scope = document.querySelector('#scope');
const tickerHeading = document.querySelector('#ticker-heading');
const waiting = document.querySelector('#waiting');
const waitingMap = document.querySelector('#waiting-map');
const template = document.querySelector('#card-template');
const teamBoard = document.querySelector('#team-board');
const boardCode = document.querySelector('#team-code');
const boardName = document.querySelector('#team-name');
const boardPlayers = document.querySelector('#team-players');
const adBoard = document.querySelector('#ad-board');
const adTitle = document.querySelector('#ad-title');
const adDetail = document.querySelector('#ad-detail');
const adCopy = document.querySelector('#ad-copy');
const adImage = document.querySelector('#ad-image');
const resultScreen = document.querySelector('#result-screen');
const slots = Array.from({ length: 4 }, () => {
  const card = template.content.firstElementChild.cloneNode(true);
  cards.append(card);
  return card;
});
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
let lastPage;
let lastTeamRoster;
let lastResult;
let currentState;

function resultNode(tag, value, className) {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  if (className) node.className = className;
  return node;
}

function resultTable(rows, match, adjustments) {
  const table = resultNode('table', undefined, match ? `match-results${adjustments ? ' has-adjustments' : ''}` : 'series-results');
  const header = resultNode('tr');
  const headings = match ? ['チーム', '着順', 'キル', '順位点', ...(adjustments ? ['調整点'] : []), '獲得点']
    : ['順位', 'チーム', '前戦まで', '今試合', '合計点'];
  for (const heading of headings) {
    const cell = resultNode('th', heading);
    cell.scope = 'col';
    header.append(cell);
  }
  table.createTHead().append(header);
  const body = table.createTBody();
  for (const team of rows) {
    const row = body.insertRow();
    if (match ? team.placement === 1 : team.rank === 1) row.className = 'is-lead';
    const teamCell = resultNode('td', undefined, 'result-team');
    const marker = resultNode('i');
    marker.style.setProperty('--team-color', team.color);
    teamCell.append(marker, resultNode('strong', team.id), resultNode('span', team.name));
    if (match) {
      row.append(teamCell, resultNode('td', team.placement), resultNode('td', team.kills), resultNode('td', team.positionPoints));
      if (adjustments) row.append(resultNode('td', team.adjustment || '—'));
    }
    else row.append(resultNode('td', team.rank), teamCell, resultNode('td', team.previousPoints), resultNode('td', team.matchPoints ?? '—'));
    row.append(resultNode('td', team.total, 'result-points'));
  }
  return table;
}

function updateResult(results, selection) {
  const { mode } = selection;
  const isMatch = mode === 'match';
  const allRows = results[mode];
  const totalPages = Math.ceil(allRows.length / 20);
  const page = Math.min(Math.floor(selection.page), totalPages);
  const key = `${results.source?.id ?? 'demo'}/${results.matchNumber}/${mode}/${page}/${results.revision ?? ''}`;
  if (key === lastResult) return;
  lastResult = key;
  const pageRows = allRows.slice((page - 1) * 20, page * 20);
  const leftSize = pageRows.length > 10 ? Math.ceil(pageRows.length / 2) : pageRows.length;
  const tables = document.querySelector('#result-tables');
  tables.classList.toggle('single', leftSize === pageRows.length);
  const adjustments = isMatch && allRows.some(team => team.adjustment);
  tables.replaceChildren(resultTable(pageRows.slice(0, leftSize), isMatch, adjustments));
  if (leftSize < pageRows.length) tables.append(resultTable(pageRows.slice(leftSize), isMatch, adjustments));

  const leaders = isMatch ? [results.winner] : allRows.filter(team => team.rank === 1);
  const lead = leaders[0];
  const matchLabel = `MATCH ${String(results.matchNumber).padStart(2, '0')}`;
  document.querySelector('.result-stage').textContent = results.source?.title || '大学対抗部門';
  document.querySelector('#result-title').textContent = isMatch ? '試合結果' : '総合順位';
  document.querySelector('#result-match').textContent = isMatch ? matchLabel : `${matchLabel} 終了時点`;
  document.querySelector('#result-map').textContent = isMatch ? results.map : `${allRows.length} チーム`;
  document.querySelector('#result-lead-label').textContent = isMatch ? 'マッチ勝者' : leaders.length > 1 ? '同率首位' : '総合首位';
  document.querySelector('#result-lead-code').textContent = leaders.slice(0, 3).map(team => team.id).join(' / ');
  document.querySelector('#result-lead-name').textContent = leaders.length === 1 ? lead.name : `${leaders.length}チーム`;
  document.querySelector('#result-lead-score-label').textContent = isMatch ? '獲得点' : '合計点';
  document.querySelector('#result-lead-score').textContent = lead.total;
  document.querySelector('#result-caption').textContent = isMatch
    ? `獲得点 = キル点（1キル${results.killPoint ?? 1}点） + 順位点${adjustments ? ' + 調整点' : ''}`
    : '合計点 = 前戦までの点数 + 今試合の獲得点';
  document.querySelector('#result-pagination').textContent = totalPages > 1 ? `${page} / ${totalPages}` : '';
}

function showStatus(state) {
  status.classList.toggle('stale', state.stale && !state.preparing);
  status.textContent = state.preparing ? '大学対抗部門' : state.stale ? '更新停止' : state.finished ? '試合終了' : `残り ${state.remaining} 部隊`;
}

function updateBoards(state) {
  const { team, ad } = state.boards;
  teamBoard.hidden = !team.visible;
  if (team.visible) {
    boardCode.textContent = team.teamId;
    boardName.textContent = team.name;
    teamBoard.style.setProperty('--board-color', team.color);
    const lineup = JSON.stringify(team.players);
    if (lineup !== lastTeamRoster) {
      boardPlayers.replaceChildren(...team.players.map(player => {
        const row = document.createElement('li');
        row.textContent = player;
        return row;
      }));
      lastTeamRoster = lineup;
    }
  }
  adBoard.hidden = !ad.visible;
  adTitle.textContent = ad.title;
  adDetail.textContent = ad.detail;
  adTitle.hidden = !ad.title;
  adDetail.hidden = !ad.detail;
  adCopy.hidden = !ad.title && !ad.detail;
  adImage.hidden = !ad.imageKey;
  if (ad.imageKey) {
    const source = `/ad-image?v=${encodeURIComponent(ad.imageKey)}`;
    if (adImage.getAttribute('src') !== source) adImage.setAttribute('src', source);
  } else {
    adImage.removeAttribute('src');
  }
}

function renderOutput(state) {
  const resultData = previewResult ? state.results : state.programResults;
  const result = resultData && (previewResult || state.resultOnAir);
  overlay.hidden = !!result;
  resultScreen.hidden = !result;
  if (result) {
    updateResult(resultData, result);
    return;
  }
  lastResult = undefined;
  ticker.hidden = !!state.overstat?.enabled || (!preview && !state.visible);
  match.textContent = `MATCH ${String(state.matchNumber + Number(state.preparing)).padStart(2, '0')}`;
  tickerHeading.textContent = state.preparing ? '試合準備' : '順位速報';
  scope.textContent = state.preparing ? '' : state.mode === 'series' ? '総合暫定' : '試合暫定';
  cards.hidden = state.preparing;
  waiting.hidden = !state.preparing;
  waitingMap.textContent = state.nextMap;
  showStatus(state);
  updateBoards(state);
  for (const [index, card] of slots.entries()) {
    const team = state.teams.find(row => row.id === state.pageIds[index]);
    card.hidden = !team;
    if (!team) continue;
    card.dataset.team = team.id;
    card.style.setProperty('--team', team.color);
    card.classList.toggle('eliminated', team.placement !== null);
    card.querySelector('.rank b').textContent = team.rank;
    card.querySelector('.team-name strong').textContent = team.id;
    card.querySelector('.team-name span').textContent = team.placement === null ? '生存・保証' : `${team.placement}位確定`;
    card.querySelector('.kills b').textContent = team.kills;
    card.querySelector('.placement b').textContent = team.positionPoints;
    card.querySelector('.points-label').textContent = state.mode === 'series' ? '総合点' : '試合点';
    card.querySelector('.points b').textContent = team.total;
  }
  const pageKey = state.pageIds.join(',');
  if (lastPage && lastPage !== pageKey && !reduceMotion.matches) {
    cards.animate([{ opacity: .48 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
  }
  lastPage = pageKey;
}

if (preview) {
  window.addEventListener('message', event => {
    if (event.origin !== location.origin || event.source !== parent || event.data?.type !== 'result-preview') return;
    const selection = event.data.selection;
    previewResult = selection && ['match', 'series'].includes(selection.mode) && Number.isInteger(selection.page) && selection.page > 0
      ? selection : null;
    if (currentState) renderOutput(currentState);
  });
}

let stream;
function connect() {
  stream = new EventSource('/api/stream');
  stream.onmessage = event => {
    currentState = JSON.parse(event.data);
    renderOutput(currentState);
  };
  stream.onerror = () => {
    status.classList.add('stale');
    status.textContent = '更新停止';
  };
}
window.addEventListener('pagehide', () => stream.close());
window.addEventListener('pageshow', event => { if (event.persisted) connect(); });
connect();
