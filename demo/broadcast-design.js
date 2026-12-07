// Static geometry and text baselines come from the Figma frame and component exports.
const designNames = [
  'game-header', 'ticker', 'observed', 'map-art', 'map-label', 'match-stage', 'series-stage', 'match-title', 'series-title',
  'match-lead', 'match-featured', 'match-compact', 'match-legend',
  'series-lead', 'series-featured', 'series-compact', 'series-legend',
];
const designTemplates = new Map();
const svgNamespace = 'http://www.w3.org/2000/svg';
const measureText = document.createElement('canvas').getContext('2d');
const fontWidths = new Map();
let designInstance = 0;

async function loadBroadcastDesign() {
  const context = document.createElement('div');
  context.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none';
  document.body.append(context);
  try {
    const parser = new DOMParser();
    const templates = await Promise.all(designNames.map(async name => {
      const asset = name.endsWith('-title') ? 'title-' + name.replace('-title', '') : 'design-' + name;
      const response = await fetch('/assets/' + asset + '.svg');
      if (!response.ok) throw new Error('Design asset: ' + name);
      const source = parser.parseFromString(await response.text(), 'image/svg+xml').documentElement;
      if (source.localName !== 'svg') throw new Error('Invalid design asset: ' + name);
      const svg = document.importNode(source, true);
      context.append(svg);
      return [name, svg];
    }));
    await Promise.all([
      document.fonts.load('400 16px Oswald'),
      document.fonts.load('500 16px Oswald'),
      document.fonts.load('600 16px Oswald'),
      document.fonts.load('700 16px Oswald'),
      document.fonts.load('700 12px "LINE Seed JP"', '早稲田大学eSports'),
    ]);
    for (const [name, svg] of templates) {
      for (const text of svg.querySelectorAll('text[data-field]')) {
        const span = text.querySelector('tspan');
        const font = (text.getAttribute('font-weight') || 400) + ' ' + text.getAttribute('font-size') + 'px "' + text.getAttribute('font-family') + '"';
        const align = text.dataset.align;
        const length = text.getComputedTextLength();
        if (align !== 'start') {
          const x = Number(span.getAttribute('x')) + length * (align === 'middle' ? .5 : 1);
          span.setAttribute('x', x);
          span.setAttribute('text-anchor', align);
        }
        text.dataset.font = font;
      }
      if (name === 'map-label') {
        const filter = svg.querySelector('filter');
        filter.setAttribute('x', -365);
        filter.setAttribute('width', 600);
      }
      designTemplates.set(name, svg);
    }
  } finally {
    context.remove();
  }
}

function placeDesign(element, x, y) {
  const left = Math.floor(x);
  const top = Math.floor(y);
  element.style.left = left + 'px';
  element.style.top = top + 'px';
  if (left === x && top === y) return;
  // Keep fractional positions in the SVG coordinate space, where paths and glyphs are rasterized.
  const offset = document.createElementNS(svgNamespace, 'g');
  offset.setAttribute('transform', 'translate(' + (x - left) + ' ' + (y - top) + ')');
  for (const child of [...element.children]) {
    if (child.localName !== 'defs') offset.append(child);
  }
  element.append(offset);
}

function createDesign(name, x = 0, y = 0) {
  const root = designTemplates.get(name).cloneNode(true);
  const prefix = 'figma-' + ++designInstance + '-';
  const ids = new Map();
  for (const element of root.querySelectorAll('[id]')) {
    const original = element.id;
    const id = prefix + ids.size;
    ids.set(original, id);
    element.id = id;
  }
  for (const element of root.querySelectorAll('*')) {
    for (const attr of element.attributes) {
      if (attr.value.includes('url(#')) {
        attr.value = attr.value.replace(/url\(#([^)]+)\)/g, (ref, id) => ids.has(id) ? 'url(#' + ids.get(id) + ')' : ref);
      }
    }
  }
  root.classList.add('figma-layout');
  placeDesign(root, x, y);
  const fields = Object.fromEntries([...root.querySelectorAll('[data-field]')].map(element => [element.dataset.field, element]));
  const logo = fields.logo;
  if (logo) {
    const clip = document.createElementNS(svgNamespace, 'svg');
    for (const key of ['x', 'y', 'width', 'height']) clip.setAttribute(key, logo.getAttribute(key));
    clip.setAttribute('overflow', 'hidden');
    logo.replaceWith(clip);
    logo.setAttribute('x', 0);
    logo.setAttribute('y', 0);
    clip.append(logo);
  }
  for (const [field, css] of [['game', 'score-game'], ['total', 'score-total'], ['rank', 'rank'], ['tag', 'team-tag'], ['name', 'team-name']]) {
    fields[field]?.classList.add(css);
  }
  return { root, fields };
}

function setDesignText(field, value) {
  if (!field) return;
  const span = field.querySelector('tspan');
  const next = String(value ?? '');
  if (span.textContent === next) return;
  span.textContent = next;
  const fit = Number(field.dataset.fit);
  const key = field.dataset.font + '|' + next;
  let length = fontWidths.get(key);
  if (length === undefined) {
    measureText.font = field.dataset.font;
    length = measureText.measureText(next).width;
    if (fontWidths.size >= 512) fontWidths.clear();
    fontWidths.set(key, length);
  }
  if (fit > 0 && length > fit) {
    span.setAttribute('textLength', fit);
    span.setAttribute('lengthAdjust', 'spacingAndGlyphs');
  } else {
    span.removeAttribute('textLength');
    span.removeAttribute('lengthAdjust');
  }
}

function setDesignImage(element, source) {
  if (source && element.getAttribute('href') !== source) element.setAttribute('href', source);
  if (!source) element.removeAttribute('href');
  element.toggleAttribute('hidden', !source);
}

function setTeamLogo(element, team) {
  if (!element) return;
  const key = team?.logoKey;
  setDesignImage(element, key ? '/team-logo?team=' + encodeURIComponent(team.id) + '&v=' + encodeURIComponent(key) : null);
  const scale = (team?.logoScale ?? 100) / 100;
  const x = Number(element.getAttribute('width')) * (1 - scale) / 2;
  const y = Number(element.getAttribute('height')) * (1 - scale) / 2;
  element.setAttribute('transform', 'translate(' + x + ' ' + y + ') scale(' + scale + ')');
}

function setDesignTeam(fields, team, info, rank) {
  setTeamLogo(fields.logo, info);
  const tag = info?.tag || String(team.id).replace(/[^A-Z0-9]/gi, '').slice(0, 3).toUpperCase() || '—';
  setDesignText(fields.rank, rank == null ? '—' : String(rank).padStart(2, '0'));
  setDesignText(fields.tag, tag);
  setDesignText(fields.name, team.name);
}
