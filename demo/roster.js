function createRosterControls(item, send) {
  const editor = item('edit-team');
  const code = item('roster-code');
  const name = item('roster-name');
  const names = item('roster-players');
  const rows = item('lineup-teams');
  const selected = new Set();
  const picks = new Map();
  let teams = [];
  let rosterKey = '';
  let preparing = false;
  let data;

  function fillEditor() {
    const team = teams.find(team => team.id === editor.value);
    code.readOnly = !!team;
    code.value = team?.id ?? '';
    name.value = team?.name ?? '';
    names.value = team?.players.join('\n') ?? '';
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
    for (const id of ['save-team', 'edit-team', 'roster-code', 'roster-name', 'roster-players']) item(id).disabled = !working;
    item('prepare-match').disabled = !working || !!state?.preparing;
    item('start-match').disabled = !working || !state?.preparing;
    item('clear-lineup').disabled = !working || !state?.preparing;
    if (!state) return;
    data = state;
    const nextKey = JSON.stringify(state.roster);
    const rosterChanged = rosterKey !== nextKey;
    if (rosterChanged) {
      rosterKey = nextKey;
      teams = [...state.roster].sort((a, b) => a.id.localeCompare(b.id));
      const editing = editor.value;
      editor.replaceChildren(new Option('新しいチームを登録', ''), ...teams.map(team => new Option(`${team.id} · ${team.name}`, team.id)));
      editor.value = editing;
    }
    item('roster-count').textContent = `登録 ${teams.length}チーム`;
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
  editor.addEventListener('change', () => {
    item('roster-save-status').textContent = '';
    fillEditor();
  });
  item('roster-form').addEventListener('submit', async event => {
    event.preventDefault();
    item('roster-save-status').textContent = '';
    const id = code.value.trim().toUpperCase();
    if (await send('saveTeam', { id, name: name.value, players: names.value.split(/\r?\n/), editing: editor.value })) {
      code.value = id;
      code.readOnly = true;
      if (![...editor.options].some(option => option.value === id)) {
        editor.add(new Option(`${id} · ${name.value.trim()}`, id));
      }
      editor.value = id;
      item('roster-save-status').textContent = `${id}を保存しました`;
    }
  });

  item('lineup-form').addEventListener('submit', async event => {
    event.preventDefault();
    const lineup = [...selected].map(id => ({ id, players: picks.get(id) }));
    if (await send('startMatch', { lineup })) item('preview-title').scrollIntoView({ block: 'center' });
  });
  return { render, playersFor: id => picks.get(id) };
}
