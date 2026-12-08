function createRosterControls(item, send) {
  const list = item('team-list');
  const search = item('team-search');
  let editing = '';
  const code = item('roster-code');
  const name = item('roster-name');
  const school = item('roster-school');
  const names = item('roster-players');
  const tag = item('roster-tag');
  const logoInput = item('roster-logo');
  const logoPreview = item('roster-logo-preview');
  const scale = item('roster-logo-scale');
  const resetScale = item('roster-logo-reset');
  const clearLogo = item('roster-logo-clear');
  const rows = item('lineup-teams');
  const selected = new Set();
  const picks = new Map();
  let teams = [];
  let rosterKey = '';
  let preparing = false;
  let data;
  let logoDraft;
  let logoURL;
  let currentLogo;
  let editingLogo = false;
  let canEdit = false;
  let listEnabled;

  function renderLogo() {
    const src = logoDraft === undefined ? currentLogo : logoDraft === null ? null : logoURL;
    logoPreview.hidden = !src;
    if (src && logoPreview.getAttribute('src') !== src) logoPreview.src = src;
    if (!src) logoPreview.removeAttribute('src');
    item('roster-logo-empty').hidden = !!src;
    logoPreview.style.setProperty('--logo-scale', Number(scale.value) / 100);
    item('roster-logo-percent').value = `${scale.value}%`;
    for (const input of [scale, resetScale, clearLogo]) input.disabled = !canEdit || editingLogo || !src;
  }

  function releaseLogoURL() {
    if (logoURL) URL.revokeObjectURL(logoURL);
    logoURL = undefined;
  }

  function teamLogoSource(team) {
    return team?.logoKey ? `/team-logo?team=${encodeURIComponent(team.id)}&v=${team.logoKey}` : null;
  }

  function renderHeading() {
    const team = teams.find(entry => entry.id === editing);
    item('team-editor-title').textContent = team ? `${team.id} · ${team.name}` : '新しいチームを登録';
    item('team-editor-mode').textContent = team ? '編集中' : '新規';
    item('team-editor-mode').classList.toggle('is-visible', !!team);
    item('save-team').textContent = team ? '変更を保存' : 'チームを登録';
    item('cancel-team').hidden = !team;
    const count = names.value.split(/\r?\n/).map(entry => entry.trim()).filter(Boolean).length;
    item('roster-player-count').textContent = `${count}名入力 · 3〜12名`;
  }

  function drawList() {
    const query = search.value.trim().toLowerCase();
    const visible = teams.filter(team => !query || `${team.id} ${team.name} ${team.tag ?? ''}`.toLowerCase().includes(query));
    list.replaceChildren(...visible.map(team => {
      const entry = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.team = team.id;
      button.setAttribute('aria-current', String(team.id === editing));
      const thumb = document.createElement('span');
      thumb.className = 'thumb';
      const source = teamLogoSource(team);
      if (source) {
        const image = document.createElement('img');
        image.src = source;
        image.alt = '';
        thumb.append(image);
      } else thumb.textContent = team.tag || team.id.slice(0, 3);
      const label = document.createElement('span');
      label.className = 'name';
      const code = document.createElement('strong');
      code.textContent = team.id;
      const full = document.createElement('span');
      full.textContent = team.name;
      label.append(code, full);
      const meta = document.createElement('span');
      meta.className = 'meta';
      meta.textContent = `${team.players.length}名`;
      button.append(thumb, label, meta);
      button.disabled = !canEdit;
      button.addEventListener('click', () => select(team.id));
      entry.append(button);
      return entry;
    }));
    item('team-list-empty').hidden = visible.length > 0;
  }

  function select(id) {
    editing = id;
    item('roster-save-status').textContent = '';
    fillEditor();
    drawList();
    if (!id) code.focus();
  }

  function fillEditor() {
    const team = teams.find(team => team.id === editing);
    code.readOnly = !!team;
    code.value = team?.id ?? '';
    name.value = team?.name ?? '';
    school.value = team?.school ?? '';
    names.value = team?.players.join('\n') ?? '';
    tag.value = team?.tag ?? '';
    logoInput.value = '';
    releaseLogoURL();
    logoDraft = undefined;
    currentLogo = teamLogoSource(team);
    scale.value = team?.logoScale ?? 100;
    renderLogo();
    renderHeading();
    item('roster-error').hidden = true;
  }

  function updateCount() {
    item('lineup-count').textContent = `${selected.size}チーム選択中 · 各3名`;
  }

  function drawLineup() {
    rows.replaceChildren(...teams.map(team => {
      const row = document.createElement('div');
      row.className = 'lineup-row';
      row.dataset.team = team.id;
      const active = selected.has(team.id);
      const label = document.createElement('label');
      const check = document.createElement('input');
      check.type = 'checkbox';
      check.checked = active;
      const description = document.createElement('span');
      description.textContent = `${team.id} · ${team.name}`;
      label.append(check, description);
      const controls = document.createElement('div');
      controls.className = 'lineup-picks';
      const currentPicks = picks.get(team.id) ?? team.players.slice(0, 3);
      const slots = Array.from({ length: 3 }, (_, index) => {
        const select = document.createElement('select');
        select.setAttribute('aria-label', `${team.id} 選手${index + 1}`);
        select.add(new Option(`選手${index + 1}を選択`, ''));
        for (const player of team.players) select.add(new Option(player, player));
        select.value = team.players.includes(currentPicks[index]) ? currentPicks[index] : '';
        select.disabled = !active;
        select.addEventListener('change', () => {
          picks.set(team.id, slots.map(slot => slot.value));
          item('lineup-error').hidden = true;
        });
        return select;
      });
      picks.set(team.id, slots.map(slot => slot.value));
      check.addEventListener('change', () => {
        if (check.checked && selected.size === 20) {
          check.checked = false;
          item('lineup-error').textContent = '出場チームは20チームまで選択できます。';
          item('lineup-error').hidden = false;
          return;
        }
        if (check.checked) selected.add(team.id);
        else selected.delete(team.id);
        for (const slot of slots) slot.disabled = !check.checked;
        item('lineup-error').hidden = true;
        updateCount();
      });
      controls.append(...slots);
      row.append(label, controls);
      return row;
    }));
    updateCount();
  }

  function render(state, working) {
    canEdit = working;
    for (const id of ['save-team', 'new-team', 'cancel-team', 'roster-code', 'roster-name', 'roster-school', 'roster-players', 'roster-tag', 'roster-logo']) item(id).disabled = !working || editingLogo;
    renderLogo();
    item('prepare-match').disabled = !working || !!state?.preparing || !state?.canPrepare;
    item('start-match').disabled = !working || !state?.preparing;
    item('clear-lineup').disabled = !working || !state?.preparing;
    if (!state) return;
    data = state;
    const nextKey = JSON.stringify(state.roster);
    const rosterChanged = rosterKey !== nextKey;
    if (rosterChanged) {
      rosterKey = nextKey;
      teams = [...state.roster].sort((a, b) => a.id.localeCompare(b.id));
      const team = teams.find(entry => entry.id === editing);
      if (editing && !team) select('');
      else if (team && logoDraft === undefined) {
        currentLogo = teamLogoSource(team);
        renderLogo();
      }
      renderHeading();
    }
    if (rosterChanged || listEnabled !== working) drawList();
    listEnabled = working;
    item('roster-count').textContent = `${teams.length}チーム`;
    item('tab-teams-count').textContent = String(teams.length);
    item('roster-intro').hidden = state.preparing;
    item('lineup-form').hidden = !state.preparing;
    item('lineup-match').textContent = `MATCH ${String(state.matchNumber + 1).padStart(2, '0')}`;
    if (state.preparing && !preparing) {
      selected.clear();
      picks.clear();
      for (const team of state.teams) {
        selected.add(team.id);
        picks.set(team.id, team.players);
      }
      item('lineup-error').hidden = true;
    }
    if (state.preparing && (rosterChanged || !preparing)) drawLineup();
    preparing = state.preparing;
  }

  async function prepare() {
    if (data?.preparing || await send('prepareMatch')) item('roster').scrollIntoView({ block: 'start' });
  }

  item('prepare-match').addEventListener('click', prepare);
  item('newMatch').addEventListener('click', prepare);
  item('clear-lineup').addEventListener('click', () => {
    selected.clear();
    item('lineup-error').hidden = true;
    drawLineup();
  });
  search.addEventListener('input', drawList);
  item('new-team').addEventListener('click', () => select(''));
  item('cancel-team').addEventListener('click', () => select(''));
  names.addEventListener('input', renderHeading);
  scale.addEventListener('input', renderLogo);
  resetScale.addEventListener('click', () => { scale.value = 100; renderLogo(); });
  clearLogo.addEventListener('click', () => {
    logoDraft = null;
    logoInput.value = '';
    releaseLogoURL();
    scale.value = 100;
    renderLogo();
  });
  logoInput.addEventListener('change', async () => {
    const file = logoInput.files[0];
    if (!file) return;
    const errorBox = item('roster-error');
    errorBox.hidden = true;
    editingLogo = true;
    render(data, canEdit);
    const url = URL.createObjectURL(file);
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error('チームロゴは2 MB以下にしてください。');
      const image = new Image();
      image.src = url;
      await image.decode().catch(() => { throw new Error('チームロゴを読み込めません。'); });
      const draft = await readFile(file);
      releaseLogoURL();
      logoURL = url;
      logoDraft = draft;
      scale.value = 100;
    } catch (error) {
      URL.revokeObjectURL(url);
      logoInput.value = '';
      errorBox.textContent = error.message;
      errorBox.hidden = false;
    } finally {
      editingLogo = false;
      render(data, canEdit);
    }
  });
  item('roster-form').addEventListener('submit', async event => {
    event.preventDefault();
    item('roster-save-status').textContent = '';
    const id = code.value.trim().toUpperCase();
    const wasNew = !editing;
    if (await send('saveTeam', { id, name: name.value, school: school.value, players: names.value.split(/\r?\n/), editing,
      tag: tag.value.trim().toUpperCase(), logo: logoDraft, logoScale: Number(scale.value) })) {
      editing = id;
      fillEditor();
      drawList();
      item('roster-save-status').textContent = wasNew ? `${id}を登録しました` : `${id}の変更を保存しました`;
    }
  });

  item('lineup-form').addEventListener('submit', async event => {
    event.preventDefault();
    const lineup = [...selected].map(id => ({ id, players: picks.get(id) }));
    if (await send('startMatch', { lineup })) item('preview-title').scrollIntoView({ block: 'center' });
  });
  return { render, playersFor: id => picks.get(id) };
}
