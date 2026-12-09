const options = new URLSearchParams(location.search);
const preview = options.get('preview') === '1';
const capture = globalThis.apexCaptureState;
const item = id => document.getElementById(id);
const overlay = item('overlay');
const cards = item('cards');
const status = item('status');
const resultScreen = item('result-screen');
const resultRows = item('result-rows');
const championScreen = item('champion-screen');
const winnerScreen = item('winner-screen');
const winnerLabels = winnerScreen.querySelectorAll('.winner-fit-label');
const waitingScreen = item('waiting-screen');
const slideScreen = item('slide-screen');
const programPlayer = preview || capture || options.get('monitor') === '1' ? null : createBgmPlayer();
const waitingCountdown = item('waiting-countdown');
const waitingClock = item('waiting-clock');
const reduceMotion = capture ? { matches: true } : matchMedia('(prefers-reduced-motion: reduce)');
let previewDraft;
let previewSelection = { scene: 'game' };
let previewPlayback;
let previewBackgroundKey;
let currentState;
let lastPage;
let resultKey;
let resultEntry;
let transferCells = [];
let animationFrame;
let waitingEndsAt = 0;
let linkedRotationPage;
let gameHeader;
let observedCard;
let slots;
let lastScene;
let championKey;
document.body.classList.toggle('preview', preview);

function sizeCanvas() {
  document.body.style.setProperty('--canvas-scale', Math.min(innerWidth / 1920, innerHeight / 1080));
}
window.addEventListener('resize', sizeCanvas);
sizeCanvas();

function setupGame() {
  gameHeader = createDesign('game-header');
  item('game-header').append(gameHeader.root);
  observedCard = createDesign('observed', 45.5, 663);
  item('team-board').append(observedCard.root);
  slots = [428, 796, 1164, 1532].map(x => {
    const card = createDesign('ticker', x, 0);
    // Split the tile into its layers so each can enter on its own: backing, statistics, team identity.
    const stats = card.fields.total.parentElement.parentElement;
    const identity = card.fields.rank.parentElement;
    const backing = stats.previousElementSibling;
    // A thin parallelogram light streak that sweeps across the tile as it enters.
    const streak = document.createElementNS(svgNamespace, 'path');
    streak.setAttribute('d', 'M20 0H34L14 45H0Z');
    streak.setAttribute('fill', '#fff');
    streak.setAttribute('opacity', '0');
    streak.setAttribute('aria-hidden', 'true');
    backing.after(streak);
    backing.classList.add('tile-backing');
    stats.querySelector('path[fill-rule="evenodd"]')?.classList.add('tile-plate');
    stats.querySelector('path[aria-label="PTS"]')?.classList.add('tile-pts');
    card.fields.total.classList.add('tile-pts');
    addTileGold(card.root);
    card.parts = { stats, identity, streak };
    return card;
  });
  cards.append(...slots.map(card => card.root));
}

// Tile outline (20px slant) as clip polygons: collapsed on the left, full, collapsed on the right.
const tileClip = {
  left: 'polygon(20px 0, 20px 0, 0 45px, 0 45px)',
  full: 'polygon(20px 0, 388px 0, 368px 45px, 0 45px)',
  right: 'polygon(388px 0, 388px 0, 368px 45px, 368px 45px)',
};
const tickerEase = 'cubic-bezier(.33,1,.68,1)';

function animateTickerPage(previous) {
  for (const ghost of cards.querySelectorAll('.ticker-ghost')) ghost.remove();
  for (const effect of cards.getAnimations({ subtree: true })) effect.cancel();
  const exitMs = 360;
  // Outgoing tiles: frozen copies collapse to the right, one after another.
  previous.forEach((ghost, index) => {
    if (!ghost) return;
    ghost.classList.add('ticker-ghost');
    ghost.setAttribute('aria-hidden', 'true');
    cards.append(ghost);
    ghost.animate([
      { clipPath: tileClip.full, transform: 'translateX(0)', opacity: 1 },
      { clipPath: tileClip.right, transform: 'translateX(6px)', opacity: 0 },
    ], { duration: exitMs, delay: index * 70, easing: 'cubic-bezier(.32,0,.67,0)', fill: 'both' })
      .onfinish = () => ghost.remove();
  });
  // Incoming tiles: each stretches in from the left along its slant, layers trailing behind.
  slots.forEach((card, index) => {
    if (card.root.hasAttribute('hidden')) return;
    const start = 150 + index * 120;
    const timing = (delay, duration, easing = tickerEase) => ({ delay: start + delay, duration, easing, fill: 'backwards' });
    card.root.animate([
      { clipPath: tileClip.left, transform: 'translateX(-10px)', opacity: 0 },
      { opacity: 1, offset: .6 },
      { clipPath: tileClip.full, transform: 'translateX(0)', opacity: 1 },
    ], timing(0, 720));
    card.parts.streak.animate([
      { transform: 'translateX(0)', opacity: 0 },
      { opacity: .18, offset: .3 },
      { transform: 'translateX(372px)', opacity: 0 },
    ], { delay: start + 60, duration: 700, easing: tickerEase });
    card.parts.identity.animate([
      { transform: 'translateX(-5px)', opacity: 0 },
      { transform: 'translateX(0)', opacity: 1 },
    ], timing(160, 560));
    card.parts.stats.animate([
      { transform: 'translateX(-6px)', opacity: 0 },
      { transform: 'translateX(0)', opacity: 1 },
    ], timing(240, 560));
  });
}

function setImage(image, src) {
  if (src && image.getAttribute('src') !== src) image.src = src;
  if (!src) image.removeAttribute('src');
  image.hidden = !src;
}

function teamLogoUrl(team) {
  return team?.logoKey ? `/team-logo?team=${encodeURIComponent(team.id)}&v=${encodeURIComponent(team.logoKey)}` : null;
}

function tournamentLogo(logos, slot) {
  const key = logos[slot];
  return key ? '/tournament-logo?slot=' + slot + '&v=' + encodeURIComponent(key) : null;
}

function mapImagePath(label) {
  const keys = { 'World’s Edge': 'worldsedge', 'Storm Point': 'stormpoint', 'Olympus': 'olympus',
    'E-District': 'edistrict', 'Broken Moon': 'brokenmoon', 'Kings Canyon': 'kingscanyon' };
  const key = Object.hasOwn(keys, label) ? keys[label] : null;
  return key ? `/map/${key}.${key === 'worldsedge' ? 'png' : 'webp'}` : null;
}

const scenicMapImages = {
  '/map/stormpoint.webp': 'https://media.contentapi.ea.com/content/dam/apex-legends/common/articles/storm-point/updated/barometer-poi.jpg.adapt.1456w.jpg',
  '/map/olympus.webp': 'https://media.contentapi.ea.com/content/dam/apex-legends/common/season-7-olympus/apex-blog-image-olympus-map-02-bonsai.jpg',
  '/map/edistrict.webp': 'https://media.contentapi.ea.com/content/dam/apex-legends/common/articles/welcome-to-edistrict/humbert-labs.png.adapt.1920w.png',
  '/map/brokenmoon.webp': 'https://p2.bahamut.com.tw/B/2KU/81/82b69472d41345bd42738fd7a71ix815.JPG',
  '/map/kingscanyon.webp': 'https://media.contentapi.ea.com/content/dam/apex-legends/images/2020/05/apex-legends-screenshot-season5-bna-03-capacitor-before.png',
};

function setMapArtwork(picture, mapImage, setSource) {
  if (picture.dataset.mapImage === (mapImage ?? '')) return;
  picture.dataset.mapImage = mapImage ?? '';
  const scenic = scenicMapImages[mapImage];
  picture.onerror = scenic ? () => {
    picture.onerror = null;
    setSource(picture, mapImage);
  } : null;
  setSource(picture, scenic || mapImage);
}

function formatScore(score) {
  return String(Math.round(score * 10000) / 10000);
}

function deltaText(score) {
  return (score >= 0 ? '+' : '−') + formatScore(Math.abs(score));
}

function markMatchPoint(root, width, height, team, type) {
  const compact = height <= 50;
  if (team.matchPoint) {
    const border = document.createElementNS(svgNamespace, 'path');
    const slant = Math.round(height * (type === 'observed' ? .18 : .444));
    border.setAttribute('d', `M${slant + 3} 2H${width - 3}L${width - slant - 3} ${height - 2}H3Z`);
    border.setAttribute('class', 'mp-outline');
    root.append(border);
  }
  if (type === 'observed' || (!team.matchPoint && !team.absent)) return;
  const label = document.createElementNS(svgNamespace, 'text');
  label.setAttribute('x', String(type === 'lead' ? 475 : compact ? 520 : 373));
  label.setAttribute('y', String(compact ? 34 : 27));
  label.setAttribute('class', team.matchPoint ? 'mp-tag' : 'result-placement');
  label.textContent = team.absent ? '欠場' : team.champion ? '優勝' : team.matchPointAtStart ? 'MP' : 'MP 次戦';
  root.append(label);
}

function updateChampion(champion, state) {
  const key = JSON.stringify([champion.token, state.tournamentLogos, state.roster.find(team => team.id === champion.id)?.logoKey]);
  if (key === championKey) return;
  championKey = key;
  item('champion-stage').textContent = [champion.tournament.title, champion.tournament.division, champion.matchLabel].filter(Boolean).join(' · ');
  item('champion-name').textContent = champion.name || champion.id;
  item('champion-school').textContent = champion.school && champion.school !== champion.name ? champion.school : '';
  item('champion-score').textContent = `総合 ${champion.total} 点`;
  const eventSlot = ['square-white', 'wide-white'].find(slot => state.tournamentLogos[slot]);
  setImage(item('champion-event-logo'), tournamentLogo(state.tournamentLogos, eventSlot));
  const team = state.roster.find(entry => entry.id === champion.id);
  setImage(item('champion-team-logo'), teamLogoUrl(team));
  item('champion-lineup').replaceChildren(...champion.players.map(name => {
    const player = document.createElement('li');
    player.textContent = name;
    return player;
  }));
}

function fitWinnerLabels() {
  if (winnerScreen.hidden) return;
  for (const label of winnerLabels) {
    if (label.offsetWidth) {
      label.style.setProperty('--winner-label-scale', Math.min(1, label.parentElement.clientWidth / label.offsetWidth));
    }
  }
}
document.fonts.addEventListener('loadingdone', fitWinnerLabels);

function updateWinner(team, heading, day, matchLabel, logos) {
  const title = heading?.trim() || 'WINNER';
  const labels = { 'winner-title': title, 'winner-title-repeat': title, 'winner-day': day, 'winner-match': matchLabel };
  let changed = false;
  for (const [id, text] of Object.entries(labels)) {
    const label = item(id);
    if (label.textContent !== text) {
      label.textContent = text;
      label.parentElement.hidden = !text;
      changed = true;
    }
  }
  if (changed) fitWinnerLabels();
  item('winner-tag').textContent = team.tag || team.id;
  item('winner-name').textContent = team.name;
  const logo = item('winner-logo');
  setImage(logo, teamLogoUrl(team));
  logo.style.setProperty('--winner-logo-scale', (team.logoScale ?? 100) / 100);
  const placeholder = item('winner-placeholder');
  placeholder.textContent = Array.from(team.name).slice(0, 2).join('');
  placeholder.hidden = !logo.hidden;
  const slot = ['wide-white', 'wide-black'].find(variant => logos[variant]);
  const brand = item('winner-brand');
  brand.hidden = !slot;
  brand.classList.toggle('is-dark-logo', slot === 'wide-black');
  setImage(item('winner-event-logo'), tournamentLogo(logos, slot));
}

const goldThreshold = 50;

// Recolor the card's backing gradient (and the white PP / kills plate) gold.
function markGold(root, height) {
  root.classList.add('is-gold');
  const backing = root.querySelector('path[fill^="url(#"]');
  const id = backing?.getAttribute('fill').match(/url\(#([^)]+)\)/)?.[1];
  const gradient = root.querySelector('[id="' + id + '"]');
  gradient?.classList.add('gold-backing');
  if (capture || !gradient) return;

  const light = document.createElementNS(svgNamespace, 'linearGradient');
  light.id = 'result-light-' + ++designInstance;
  for (const [offset, opacity] of [[0, 0], [.55, .48], [1, 0]]) {
    const stop = document.createElementNS(svgNamespace, 'stop');
    stop.setAttribute('offset', offset);
    stop.setAttribute('stop-color', '#fff8e2');
    stop.setAttribute('stop-opacity', opacity);
    light.append(stop);
  }

  const clip = document.createElementNS(svgNamespace, 'clipPath');
  clip.id = light.id + '-clip';
  const shape = document.createElementNS(svgNamespace, 'path');
  shape.setAttribute('d', backing.getAttribute('d'));
  shape.setAttribute('fill', 'black');
  clip.append(shape);
  gradient.parentElement.append(light, clip);

  const layer = document.createElementNS(svgNamespace, 'g');
  layer.setAttribute('clip-path', `url(#${clip.id})`);
  layer.setAttribute('aria-hidden', 'true');
  const band = document.createElementNS(svgNamespace, 'g');
  band.classList.add('result-light-sweep');
  const streak = document.createElementNS(svgNamespace, 'rect');
  streak.setAttribute('width', '160');
  streak.setAttribute('height', height);
  streak.setAttribute('transform', 'skewX(-24)');
  streak.setAttribute('fill', `url(#${light.id})`);
  band.append(streak);
  layer.append(band);
  backing.after(layer);
}

// A gold gradient for a standings tile; the CSS switches the backing to it while the tile is .is-gold.
function addTileGold(root) {
  let defs = root.querySelector(':scope > defs');
  if (!defs) {
    defs = document.createElementNS(svgNamespace, 'defs');
    root.prepend(defs);
  }
  const gradient = document.createElementNS(svgNamespace, 'linearGradient');
  gradient.id = 'tile-gold-' + ++designInstance;
  for (const [key, value] of Object.entries({ x1: 0, y1: 0, x2: 0, y2: 1 })) gradient.setAttribute(key, value);
  for (const [offset, color] of [[0, '#f6e4ad'], [1, '#cfa452']]) {
    const stop = document.createElementNS(svgNamespace, 'stop');
    stop.setAttribute('offset', offset);
    stop.setAttribute('stop-color', color);
    gradient.append(stop);
  }
  defs.append(gradient);
  root.style.setProperty('--tile-gold', 'url(#' + gradient.id + ')');
}

function resultDesign(results, mode, page, ref, state) {
  const isMatch = mode === 'match';
  const allRows = isMatch
    ? [...results.match].sort((a, b) => (a.placement ?? Number.MAX_SAFE_INTEGER) - (b.placement ?? Number.MAX_SAFE_INTEGER))
    : results.series;
  const totalPages = Math.ceil(allRows.length / 20);
  const pageNumber = Math.max(1, Math.min(page, totalPages));
  const { day, matchLabel, mapLabel, mapImage } = results.broadcast;
  const roster = new Map(state.roster.map(team => [team.id, team]));
  const pageRows = allRows.slice((pageNumber - 1) * 20, pageNumber * 20);
  const branding = pageRows.map(team => {
    const info = roster.get(team.id);
    return [info?.logoKey, info?.tag, info?.logoScale];
  });
  const key = JSON.stringify([ref, mode, pageNumber, branding, state.tournamentLogos['square-white'], day, matchLabel, mapLabel, mapImage]);
  if (key === resultKey) return false;
  resultKey = key;
  transferCells = [];
  resultScreen.dataset.mode = mode;

  const stage = createDesign(mode + '-stage', 122.43994, isMatch ? 44.295998 : 44.559998);
  setDesignText(stage.fields.stage, [day, matchLabel].filter(Boolean).join(' / ').toLocaleUpperCase());
  item('result-stage').replaceChildren(stage.root);

  const title = item('result-title');
  title.setAttribute('aria-label', isMatch ? 'Match Result' : 'Overall Standings');
  const label = createDesign(mode + '-title', 121, 99.528).root;
  label.setAttribute('aria-hidden', 'true');
  title.replaceChildren(label);

  const mapPanel = item('result-map-panel');
  mapPanel.hidden = !isMatch || !mapLabel;
  mapPanel.replaceChildren();
  if (isMatch && mapLabel) {
    const art = createDesign('map-art', 1398, 0);
    const name = createDesign('map-label', 1671.77832, 124.843994);
    const picture = art.fields['map-art'];
    if (mapImage === '/map/worldsedge.png') {
      // The Figma export of this artwork already contains the original fade.
      picture.parentElement.removeAttribute('mask');
      for (const [attribute, value] of Object.entries({ x: 0, y: 0, width: 522, height: 189 })) {
        picture.setAttribute(attribute, value);
      }
    } else if (mapImage) {
      // Use wide scenic artwork with the original fade mask.
      for (const [attribute, value] of Object.entries({ x: 0, y: 0, width: 522, height: 189, preserveAspectRatio: 'xMidYMid slice' })) {
        picture.setAttribute(attribute, value);
      }
    }
    setMapArtwork(picture, mapImage, setDesignImage);
    setDesignText(name.fields.map, mapLabel.toLocaleUpperCase());
    mapPanel.append(art.root, name.root);
  }

  setImage(item('result-logo'), isMatch ? null : tournamentLogo(state.tournamentLogos, 'square-white'));
  const pagination = item('result-pagination');
  pagination.textContent = totalPages > 1 ? pageNumber + ' / ' + totalPages : '';
  pagination.hidden = totalPages <= 1;

  // 4th place onward fills the left column top to bottom, then continues in the right column.
  const leftColumn = Math.ceil(Math.max(0, pageRows.length - 3) / 2);
  const rows = pageRows.map((team, index) => {
    const type = index === 0 ? 'lead' : index < 3 ? 'featured' : 'compact';
    const compact = index - 3;
    const x = index === 2 ? 957 : compact >= leftColumn ? 957 : 105;
    const y = index === 0 ? 241 : index < 3 ? 357 : 473 + (compact >= leftColumn ? compact - leftColumn : compact) * 64;
    const { root, fields } = createDesign(mode + '-' + type, x, y);
    root.classList.add('result-row', type);
    root.dataset.team = team.id;
    setDesignTeam(fields, team, roster.get(team.id), isMatch ? team.placement : team.rank);
    setDesignText(fields.pp, team.positionPoints ?? '—');
    setDesignText(fields.kills, team.kills ?? '—');
    setDesignText(fields.total, team.absent ? '—' : formatScore(isMatch ? team.previousPoints ?? 0 : team.total));
    if (isMatch) {
      setDesignText(fields.game, team.absent ? '—' : deltaText(team.total));
      if (!team.absent) transferCells.push({ delta: fields.game, total: fields.total, points: team.total, previous: team.previousPoints ?? 0 });
    }
    const [width, height] = cardShapes[type];
    markMatchPoint(root, width, height, team, type);
    // 50 PTS reached: match result judges the points before this match is added, standings the total.
    if ((isMatch ? team.previousPoints : team.total) >= goldThreshold) markGold(root, height);
    prepareCard(root, fields, type);
    return root;
  });
  resultRows.replaceChildren(...rows);
  const legend = createDesign(mode + '-legend', 1335.67285, 991).root;
  prepareCard(legend, {}, 'legend');
  item('result-legend').replaceChildren(legend);
  const mpLegend = item('match-point-legend');
  mpLegend.hidden = !results.matchPointThreshold;
  mpLegend.textContent = 'MP＝マッチポイント　 ·　MP 次戦＝次戦から優勝可能';
  return true;
}

// ---- Result screen motion -------------------------------------------------------------
// Every card is a parallelogram with the same slope (slant ÷ height), so masks follow that slope.
const cardSlope = 45.3333 / 102;
// A plain ease-out (easeOutCubic): no overshoot, no snap.
const cardEase = 'cubic-bezier(.33,1,.68,1)';
const cardShapes = { lead: [1711, 102], featured: [859, 102], compact: [836, 50], legend: [458, 50] };
// Intro: header → map → 1st → 2nd → 3rd → the rest in quick succession (with the legend).
const introTiming = { header: 0, map: 380, ranks: [850, 1250, 1550], rest: 2350, restStep: 45 };
// Match → overall: card by card at the same interval, old one out to the right, new one in from the left.
const cascadeStep = 55;
const swap = { distance: 28, outMs: 340, inDelay: 160, inMs: 460 };

function slantedPolygon(left, right, top, bottom) {
  const slant = (bottom - top) * cardSlope;
  // Keep the full text slot inside the mask at every height.
  return `M${left} ${top}H${right + slant}L${right} ${bottom}H${left - slant}Z`;
}

function cardClip(width, height, progress) {
  const slant = height * cardSlope;
  const edge = slant + (width - slant) * progress;
  return `polygon(${slant}px 0, ${edge}px 0, ${edge - slant}px ${height}px, 0 ${height}px)`;
}

// Wrap a text field in a slanted mask sized to its slot so its content can slide inside it.
function maskText(root, field) {
  if (!field) return null;
  const span = field.querySelector('tspan');
  const size = Number(field.getAttribute('font-size'));
  const width = Number(field.dataset.fit) + 6;
  const x = Number(span.getAttribute('x'));
  const y = Number(span.getAttribute('y'));
  const align = field.dataset.align;
  const left = align === 'middle' ? x - width / 2 : align === 'end' ? x - width : x - 3;
  const top = y - size * .95;
  const bottom = y + size * .3;
  let defs = root.querySelector(':scope > defs');
  if (!defs) {
    defs = document.createElementNS(svgNamespace, 'defs');
    root.prepend(defs);
  }
  const clip = document.createElementNS(svgNamespace, 'clipPath');
  clip.id = 'mask-' + ++designInstance;
  const shape = document.createElementNS(svgNamespace, 'path');
  shape.setAttribute('d', slantedPolygon(left, left + width, top, bottom));
  clip.append(shape);
  defs.append(clip);
  const holder = document.createElementNS(svgNamespace, 'g');
  holder.setAttribute('clip-path', 'url(#' + clip.id + ')');
  field.replaceWith(holder);
  holder.append(field);
  return { field, width: width + (bottom - top) * cardSlope };
}

// Pick out the layers of a result card (or legend) that move on their own.
function prepareCard(root, fields, type) {
  const [width, height] = cardShapes[type];
  const white = root.querySelector('path[fill="white"]');
  const score = type === 'legend' ? null : white?.parentElement?.parentElement;
  const names = ['rank', 'tag', 'name'].map(name => maskText(root, fields[name])).filter(Boolean);
  const numbers = ['pp', 'kills', 'game', 'total'].map(name => maskText(root, fields[name])).filter(Boolean);
  const logo = fields.logo?.parentElement;
  root.motion = { width, height, score, names, numbers, logo, type };
}

function animateCard(root, start, offset = 0) {
  const { width, height, score, names, numbers, logo, type } = root.motion;
  const big = type === 'lead' || type === 'featured';
  const length = big ? 760 : 580;
  const play = (element, frames, delay, duration, easing = cardEase) => {
    const effect = element.animate(frames, { delay: start + delay, duration, easing, fill: 'backwards' });
    effect.currentTime = offset;
    return effect;
  };
  // The card itself stretches out of its left slanted edge while sliding in.
  play(root, [
    { clipPath: cardClip(width, height, 0), transform: `translateX(${big ? -16 : -10}px)`, opacity: 0 },
    { opacity: 1, offset: .5 },
    { clipPath: cardClip(width, height, 1), transform: 'translateX(0)', opacity: 1 },
  ], 0, length);
  // The dark score block, logo and text follow with a short fade and a small drift.
  const settle = (element, delay, distance = 8) => play(element,
    [{ transform: `translateX(${-distance}px)`, opacity: 0 }, { transform: 'translateX(0)', opacity: 1 }], delay, length * .7);
  if (score) settle(score, length * .2, big ? 12 : 8);
  if (logo) settle(logo, length * .25, 6);
  names.forEach(({ field }, index) => settle(field, length * .25 + index * 30));
  numbers.forEach(({ field }, index) => settle(field, length * .35 + index * (big ? 40 : 25)));
}

function animateHeader(start, offset) {
  const play = (element, frames, delay, duration, easing = cardEase) => {
    if (!element) return;
    const effect = element.animate(frames, { delay: start + delay, duration, easing, fill: 'backwards' });
    effect.currentTime = offset;
  };
  const title = item('result-title').firstElementChild;
  if (title) {
    const width = Number(title.getAttribute('width'));
    const height = Number(title.getAttribute('height'));
    const reveal = progress => {
      const lean = height * cardSlope;
      const edge = -lean + (width + lean * 2) * progress;
      return `polygon(${-lean}px 0, ${edge}px 0, ${edge - lean}px ${height}px, ${-lean * 2}px ${height}px)`;
    };
    play(title, [{ clipPath: reveal(0), transform: 'translateX(-10px)', opacity: 0 }, { opacity: 1, offset: .5 },
      { clipPath: reveal(1), transform: 'translateX(0)', opacity: 1 }], 0, 760);
  }
  const stage = item('result-stage').firstElementChild;
  if (stage) {
    play(stage, [{ clipPath: 'inset(0 100% 0 0)', transform: 'translateX(-8px)', opacity: 0 }, { clipPath: 'inset(0 0 0 0)', transform: 'translateX(0)', opacity: 1 }], 120, 640);
  }
}

function animateResultIntro(offset = 0) {
  if (reduceMotion.matches) return;
  const fade = (element, delay, duration = 650) => {
    if (!element || element.hidden) return;
    const effect = element.animate([{ opacity: 0 }, { opacity: 1 }], { delay, duration, easing: 'ease-out', fill: 'backwards' });
    effect.currentTime = offset;
  };
  animateHeader(introTiming.header, offset);
  fade(item('result-map-panel'), introTiming.map);
  fade(item('result-logo'), introTiming.map);
  const rows = [...resultRows.children];
  rows.forEach((row, index) => {
    const start = index < 3 ? introTiming.ranks[index] : introTiming.rest + (index - 3) * introTiming.restStep;
    animateCard(row, start, offset);
  });
  const restEnd = introTiming.rest + Math.max(0, rows.length - 3) * introTiming.restStep;
  const legend = item('result-legend').firstElementChild;
  if (legend) animateCard(legend, rows.length > 3 ? restEnd : introTiming.rest, offset);
  fade(item('result-pagination'), restEnd);
}

// The result elements currently on screen, kept so they can leave after the next screen replaces them.
function resultSnapshot() {
  return {
    rows: [...resultRows.children],
    title: item('result-title').firstElementChild,
    stage: item('result-stage').firstElementChild,
    legend: item('result-legend').firstElementChild,
    map: item('result-map-panel').hidden ? [] : [...item('result-map-panel').children],
  };
}

// Match result → overall standings: slot by slot (title, 1st, 2nd, … legend) at an even interval,
// the old card fades out to the right while the new one fades in from the left.
function animateResultCascade(previous, offset = 0) {
  if (reduceMotion.matches) return;
  const play = (element, frames, delay, duration, easing, fill) => {
    const effect = element.animate(frames, { delay, duration, easing, fill });
    effect.currentTime = offset;
    return effect;
  };
  const leave = (element, holder, delay) => {
    if (!element) return;
    element.classList.add('result-ghost');
    element.setAttribute('aria-hidden', 'true');
    holder.append(element);
    play(element, [{ transform: 'translateX(0)', opacity: 1 }, { transform: `translateX(${swap.distance}px)`, opacity: 0 }],
      delay, swap.outMs, 'cubic-bezier(.32,0,.67,0)', 'both').onfinish = () => element.remove();
  };
  const enter = (element, delay) => {
    if (!element) return;
    play(element, [{ transform: `translateX(${-swap.distance}px)`, opacity: 0 }, { transform: 'translateX(0)', opacity: 1 }],
      delay + swap.inDelay, swap.inMs, cardEase, 'backwards');
  };
  const header = item('result-stage');
  const title = item('result-title').firstElementChild;
  const stage = header.firstElementChild;
  const legend = item('result-legend').firstElementChild;
  const rows = [...resultRows.children];
  leave(previous.title, item('result-title'), 0);
  leave(previous.stage, header, 0);
  for (const part of previous.map) leave(part, header, 0);
  enter(title, 0);
  enter(stage, 0);
  const slots = Math.max(rows.length, previous.rows.length);
  for (let index = 0; index < slots; index++) {
    const delay = (index + 1) * cascadeStep;
    leave(previous.rows[index], resultRows, delay);
    enter(rows[index], delay);
  }
  const legendDelay = (slots + 1) * cascadeStep;
  leave(previous.legend, item('result-legend'), legendDelay);
  enter(legend, legendDelay);
  if (!item('result-logo').hidden) play(item('result-logo'), [{ opacity: 0 }, { opacity: 1 }], 0, 600, 'ease-out', 'backwards');
}

function updateTransferredScores(progress) {
  for (const cell of transferCells) {
    const decimals = String(cell.points).split('.')[1]?.length ?? 0;
    const scale = 10 ** decimals;
    const moved = Math.sign(cell.points) * Math.floor(Math.abs(cell.points) * scale * progress + 1e-7) / scale;
    setDesignText(cell.delta, deltaText(progress >= 1 ? 0 : cell.points - moved));
    setDesignText(cell.total, formatScore(cell.previous + (progress >= 1 ? cell.points : moved)));
  }
}

function renderResult(state, results, selection) {
  const transition = preview ? previewPlayback?.transition : selection.transition;
  const elapsed = transition ? Math.max(0, Date.now() - transition.startsAt) : 0;
  const switchAt = transition ? transition.transferMs + transition.holdMs : 0;
  const transferring = transition && elapsed < switchAt;
  const ref = preview ? previewPlayback?.resultRef ?? state.resultRef : selection.resultRef;
  const mode = transferring ? 'match' : selection.scene;
  const page = transferring ? transition.matchPage : selection.page;
  const previous = resultSnapshot();
  const changed = resultDesign(results, mode, page, ref, state);
  const entry = mode + ':' + page;
  if (transferring) {
    updateTransferredScores(Math.min(1, elapsed / transition.transferMs));
    animationFrame = requestAnimationFrame(() => renderOutput(currentState));
  } else if (changed && transition && mode === 'series' && elapsed < switchAt + transition.revealMs) {
    animateResultCascade(previous, elapsed - switchAt);
  } else if (!capture && changed && entry !== resultEntry) {
    // A new screen (not just refreshed numbers) plays the full staged intro.
    animateResultIntro();
  }
  resultEntry = entry;
}

function updateBoards(state, roster, standings) {
  const { team, ad } = state.boards;
  const tracked = state.liveVisible && state.live?.observed;
  item('team-board').hidden = !tracked && !team.visible;
  const label = item('observed-label');
  label.hidden = !tracked;
  label.classList.toggle('is-mp', !!tracked?.matchPoint);
  label.textContent = tracked ? `観戦中 · ${state.mode === 'series' ? '総合暫定' : '試合暫定'}${tracked.matchPoint ? ' · MP' : ''}` : '';
  observedCard.root.querySelector('.mp-outline')?.remove();
  if (tracked || team.visible) {
    const fields = observedCard.fields;
    const score = tracked || standings.find(row => row.id === team.teamId);
    const id = tracked ? tracked.id ?? '—' : team.teamId;
    setDesignTeam(fields, { id, name: tracked ? tracked.name : team.name }, roster.get(id), score?.rank);
    setDesignText(fields.total, score?.total ?? '—');
    setDesignText(fields.pp, score?.positionPoints ?? '—');
    setDesignText(fields.kills, score?.kills ?? '—');
    if (tracked?.matchPoint) markMatchPoint(observedCard.root, 317, 106, tracked, 'observed');
  }
  item('ad-board').hidden = !ad.visible || !ad.imageKeys.length;
  updateAdSlides(ad);
}

// Sponsor images in order. Each change crossfades over 0.5 s (CSS) every intervalSec seconds.
let adSlides = { signature: '', timer: null, index: 0 };
function updateAdSlides(ad) {
  const keys = ad.visible ? ad.imageKeys : [];
  const signature = JSON.stringify([keys, ad.intervalSec]);
  if (signature === adSlides.signature) return;
  clearInterval(adSlides.timer);
  adSlides = { signature, timer: null, index: 0 };
  item('ad-slides').replaceChildren(...keys.map((key, index) => {
    const image = document.createElement('img');
    image.alt = '広告画像';
    image.src = '/ad-image?v=' + encodeURIComponent(key);
    image.classList.toggle('is-active', index === 0);
    return image;
  }));
  if (keys.length > 1) adSlides.timer = setInterval(() => showAdSlide(adSlides.index + 1), ad.intervalSec * 1000);
}

function showAdSlide(index) {
  const slides = [...item('ad-slides').children];
  adSlides.index = index % slides.length;
  slides.forEach((slide, position) => slide.classList.toggle('is-active', position === adSlides.index));
}

function updateClock() {
  if (waitingScreen.hidden || !waitingEndsAt) return;
  const seconds = Math.max(0, Math.ceil((waitingEndsAt - Date.now()) / 1000));
  const text = String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
  if (waitingClock.textContent !== text) waitingClock.textContent = text;
}

function updateSlides(slides, profile, title, interval) {
  const valid = /^[A-Za-z0-9_-]{1,100}$/.test(profile ?? '');
  slides.hidden = !valid;
  if (!valid) {
    if (slides.firstElementChild) slides.replaceChildren();
    return;
  }

  const url = new URL('https://accup-slides.kirihana.com/view');
  url.searchParams.set('profile', profile);
  if (interval) url.searchParams.set('interval', interval);
  if (slides.firstElementChild?.src === url.href) return;

  const frame = document.createElement('iframe');
  frame.title = title;
  if (!preview || interval) frame.allow = 'autoplay';
  frame.src = url.href;
  slides.replaceChildren(frame);
}

function updateWaiting(settings, logos) {
  const { tournament, division, message, nextMatchName, map, slideProfile, hashtag = '', endsAt } = settings;
  const labels = { 'waiting-event-name': tournament, 'waiting-division-name': division, 'waiting-progress': message,
    'waiting-match-name': nextMatchName, 'waiting-next-map': map, 'waiting-hashtag': hashtag };
  for (const [id, value] of Object.entries(labels)) {
    item(id).textContent = value;
    item(id).hidden = !value;
  }
  item('waiting-next').hidden = !nextMatchName && !map;
  setMapArtwork(item('waiting-map-image'), mapImagePath(map), setImage);
  const slot = ['wide-white', 'square-white', 'wide-black', 'square-black'].find(variant => logos[variant]);
  const logo = item('waiting-logo');
  setImage(logo, tournamentLogo(logos, slot));
  logo.classList.toggle('on-light', slot?.endsWith('-black') ?? false);
  updateSlides(item('waiting-slides'), slideProfile, '待機スライド', '10');
  waitingEndsAt = endsAt;
  waitingCountdown.hidden = !endsAt;
  updateClock();
}

function showStatus(stale) {
  status.hidden = !stale;
  status.textContent = stale ? '更新停止' : '';
}

const eliminatedFields = ['logo', 'rank', 'tag', 'name', 'pp', 'kills', 'total'];

function setEliminated(fields, out) {
  for (const key of eliminatedFields) fields[key]?.classList.toggle('is-out', out);
}

function updateGame(state) {
  const linked = state.overstat.enabled;
  const standings = linked ? state.liveStandings : state.teams;
  const lineup = new Map(state.roster.map(team => [team.id, team]));
  const slot = state.tournamentLogos['wide-black'] ? 'wide-black' : 'wide-white';
  const logo = gameHeader.fields['tournament-logo'];
  setDesignImage(logo, tournamentLogo(state.tournamentLogos, slot));
  logo.classList.toggle('light-logo', slot === 'wide-white');
  item('ticker').hidden = !state.visible;
  setDesignText(gameHeader.fields.match, state.presentation.live.matchLabel);
  const preparing = !linked && state.preparing;
  cards.hidden = preparing;
  item('waiting').hidden = !preparing;
  item('waiting-map').textContent = state.presentation.live.mapLabel;
  showStatus(!linked && state.stale && !preparing);
  updateBoards(state, lineup, standings);
  linkedRotationPage = Math.floor(Date.now() / (state.interval * 1000));
  const offset = (linkedRotationPage % (Math.ceil(standings.length / 4) || 1)) * 4;
  const tickerTeams = linked ? standings.slice(offset, offset + 4) : state.pageIds.map(id => standings.find(team => team.id === id));
  const pageKey = tickerTeams.map(team => team?.id).join(',');
  const turning = lastPage && lastPage !== pageKey && !reduceMotion.matches;
  const previousTiles = turning ? slots.map(card => card.root.hasAttribute('hidden') ? null : card.root.cloneNode(true)) : [];
  for (const [index, card] of slots.entries()) {
    const team = tickerTeams[index];
    card.root.toggleAttribute('hidden', !team);
    if (!team) continue;
    const fields = card.fields;
    setDesignTeam(fields, team, lineup.get(team.id), team.rank);
    setDesignText(fields.pp, team.positionPoints ?? '—');
    setDesignText(fields.kills, team.kills ?? '—');
    setDesignText(fields.total, team.total);
    // Teams already out of the match stay on the board, but their text and logo recede.
    setEliminated(fields, !linked && !state.finished && team.placement != null);
    // Same 50 PTS rule as the result screen: 試合暫定 judges points before this match, 総合暫定 the total.
    const judged = !linked && state.mode !== 'series' ? team.previousPoints : team.total;
    card.root.classList.toggle('is-gold', judged >= goldThreshold);
  }
  if (turning) animateTickerPage(previousTiles);
  else if (lastPage && lastPage !== pageKey) cards.animate([{ opacity: .48 }, { opacity: 1 }], { duration: 200, easing: 'ease-out' });
  lastPage = pageKey;
}

const crossfadeMs = 500;
const scenes = { game: overlay, match: resultScreen, series: resultScreen, waiting: waitingScreen,
  slide: slideScreen, champion: championScreen, winner: winnerScreen };
const sceneElement = scene => scenes[scene];

function startCrossfade(nextScene) {
  for (const ghost of document.querySelectorAll('.scene-ghost')) ghost.remove();
  for (const element of new Set(Object.values(scenes))) {
    for (const effect of element.getAnimations()) if (effect.id === 'scene-fade') effect.cancel();
  }
  const outgoing = sceneElement(lastScene);
  if (outgoing && !outgoing.hidden) {
    // Freeze the outgoing scene as a copy so it can fade out even when the next scene reuses the same element.
    const ghost = outgoing.cloneNode(true);
    // A cloned iframe would start a second slideshow during the fade.
    ghost.querySelector('iframe')?.remove();
    // Give the copy its own ids so SVG url(#…) references do not point into the now hidden original.
    // HTML ids stay (CSS uses them; the original comes first, so getElementById still finds it).
    const ids = new Set([...ghost.querySelectorAll('svg [id]')].map(element => element.id));
    for (const element of ghost.querySelectorAll('svg, svg *')) {
      if (ids.has(element.id)) element.id = 'ghost-' + element.id;
      for (const attr of element.attributes) {
        if (attr.value.includes('#')) {
          attr.value = attr.value.replace(/url\(#([^)]+)\)|^#(.+)$/g, (ref, url, href) => {
            const id = url ?? href;
            return !ids.has(id) ? ref : url ? 'url(#ghost-' + id + ')' : '#ghost-' + id;
          });
        }
      }
    }
    ghost.classList.add('scene-ghost');
    ghost.setAttribute('aria-hidden', 'true');
    ghost.inert = true;
    document.body.append(ghost);
    const fadeOut = ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: crossfadeMs, easing: 'linear', fill: 'forwards' });
    fadeOut.onfinish = () => ghost.remove();
  }
  const incoming = sceneElement(nextScene);
  if (incoming) incoming.animate([{ opacity: 0 }, { opacity: 1 }], { id: 'scene-fade', duration: crossfadeMs, easing: 'linear' });
}

function renderOutput(state) {
  cancelAnimationFrame(animationFrame);
  if (preview && previewBackgroundKey !== state.previewBackgroundKey) {
    previewBackgroundKey = state.previewBackgroundKey;
    if (previewBackgroundKey) document.body.style.setProperty('--preview-background', "url('/preview-background?v=" + encodeURIComponent(previewBackgroundKey) + "')");
    else document.body.style.removeProperty('--preview-background');
  }
  if (!preview) {
    // On air shows only what was published: names and tournament logos are frozen at "本番へ反映".
    if (state.program.scene === 'game' && state.program.presentation) state = { ...state, presentation: { ...state.presentation, live: state.program.presentation } };
    if (state.program.logos) state = { ...state, tournamentLogos: state.program.logos };
    if (state.program.roster) state = { ...state, roster: state.program.roster };
  }
  if (preview && previewDraft) {
    const applyDraft = entry => {
      const draft = entry && previewDraft.matches?.[entry.key];
      if (!draft) return entry;
      const map = draft.map;
      return { ...entry, matchLabel: draft.match || entry.defaultMatchLabel, mapLabel: map || entry.autoMapLabel,
        mapImage: map ? mapImagePath(map) : entry.autoMapImage };
    };
    state = { ...state, presentation: { ...state.presentation, day: previewDraft.day,
      live: applyDraft(state.presentation.live), result: applyDraft(state.presentation.result) } };
    if (state.results) state.results = { ...state.results, broadcast: { ...applyDraft(state.results.broadcast), day: previewDraft.day } };
  }
  const selection = preview ? previewSelection : state.program;
  const { scene } = selection;
  const results = preview ? previewPlayback?.results ?? state.results : state.programResults;
  const champion = preview ? state.final?.champion?.token === selection.championToken ? state.final?.champion : null : selection.champion;
  const winner = scene === 'winner' ? state.roster.find(team => team.id === selection.winner?.teamId) : null;
  const showingResult = (scene === 'match' || scene === 'series') && !!results;
  const visibleScene = sceneElement(scene) && (scene !== 'winner' || winner)
    && (!['match', 'series'].includes(scene) || showingResult) ? scene : 'none';
  const transferPlayback = preview ? previewPlayback?.transition : selection.transition;
  // Match → series keeps its own score-transfer animation; every other scene change crossfades.
  if (lastScene && lastScene !== visibleScene && !(lastScene === 'match' && visibleScene === 'series' && transferPlayback)) {
    startCrossfade(visibleScene);
  }
  lastScene = visibleScene;
  overlay.hidden = scene !== 'game';
  resultScreen.hidden = !showingResult;
  waitingScreen.hidden = scene !== 'waiting';
  championScreen.hidden = scene !== 'champion' || !champion;
  winnerScreen.hidden = !winner;
  updateSlides(slideScreen, scene === 'slide' ? selection.slideProfile : '', 'ACCUP Slides');
  if (programPlayer?.select(visibleScene === 'none' ? null : selection.bgmTrack ?? null)) playProgramBgm();
  if (showingResult) renderResult(state, results, selection);
  else if (scene === 'champion' && champion) updateChampion(champion, state);
  else {
    resultKey = undefined;
    resultEntry = undefined;
    if (scene === 'waiting') updateWaiting(selection.waiting, state.tournamentLogos);
    if (winner) {
      const entry = [state.presentation.live, state.presentation.result].find(entry => entry?.key === selection.winner.presentationKey)
        ?? state.presentation.live;
      const day = preview ? state.presentation.day : selection.winner.day;
      const matchLabel = preview ? entry.matchLabel : selection.winner.matchLabel;
      updateWinner(winner, selection.winner.heading, day ?? '', matchLabel ?? '', state.tournamentLogos);
    }
    if (scene === 'game') updateGame(state);
  }
}

if (preview) {
  window.addEventListener('message', event => {
    if (event.origin !== location.origin || event.source !== parent || event.data?.type !== 'scene-preview') return;
    const selection = event.data.selection;
    if (!selection || !Object.hasOwn(scenes, selection.scene)) return;
    previewSelection = selection;
    previewDraft = event.data.draft;
    const playback = event.data.playback;
    previewPlayback = selection.scene === 'series' && playback?.resultRef === selection.resultRef ? playback : null;
    if (currentState) renderOutput(currentState);
  });
}

function playProgramBgm() {
  programPlayer.play().catch(error => {
    if (error.name !== 'NotAllowedError' && error.name !== 'AbortError') console.warn('BGMを再生できませんでした。', error);
  });
}

if (programPlayer) {
  window.addEventListener('pointerdown', playProgramBgm);
  window.addEventListener('keydown', playProgramBgm);
}

setInterval(() => {
  updateClock();
  if (!overlay.hidden && currentState?.overstat.enabled &&
    linkedRotationPage !== Math.floor(Date.now() / (currentState.interval * 1000))) renderOutput(currentState);
}, 150);

let stream;
function connect() {
  stream = new EventSource('/api/stream');
  stream.onmessage = event => {
    currentState = JSON.parse(event.data);
    renderOutput(currentState);
  };
  stream.onerror = () => {
    showStatus(true);
    if (!item('observed-label').hidden) item('team-board').hidden = true;
  };
}
window.addEventListener('pagehide', () => {
  stream?.close();
  programPlayer?.stop();
});
window.addEventListener('pageshow', event => { if (event.persisted && stream) connect(); });
loadBroadcastDesign().then(() => {
  setupGame();
  if (capture) {
    currentState = capture;
    renderOutput(capture);
    document.body.dataset.captureReady = 'true';
  } else connect();
}).catch(error => {
  console.error(error);
  overlay.hidden = false;
  status.hidden = false;
  status.textContent = 'デザイン素材を読み込めません';
});
