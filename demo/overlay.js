const preview = new URLSearchParams(location.search).get('preview') === '1';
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
const slots = Array.from({ length: 4 }, () => {
  const card = template.content.firstElementChild.cloneNode(true);
  cards.append(card);
  return card;
});
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
let lastPage;
let lastTeamRoster;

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

const stream = new EventSource('/api/stream');
stream.onmessage = event => {
  const state = JSON.parse(event.data);
  overlay.hidden = false;
  ticker.hidden = !preview && !state.visible;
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
};
stream.onerror = () => {
  status.classList.add('stale');
  status.textContent = '更新停止';
};
