function createLiveApiControls(item, send) {
  let liveKey;
  let overstatKey;

  function teamRows(teams, roster, source, link) {
    return teams.map(team => {
      const row = document.createElement('div');
      const label = document.createElement('label');
      label.textContent = team.label;
      const select = document.createElement('select');
      select.add(new Option('未紐付け', ''));
      for (const entry of roster) select.add(new Option(`${entry.id} · ${entry.name}`, entry.id));
      select.value = team.binding ?? '';
      label.append(select);
      const save = document.createElement('button');
      save.type = 'button';
      save.className = 'quiet-button';
      save.textContent = '適用';
      save.addEventListener('click', async () => {
        if (!await send(source, { ...link, ...team.target, team: select.value })) return;
        save.textContent = '保存済み';
      });
      row.append(label, save);
      return row;
    });
  }

  item('liveapi-visible').addEventListener('change', event => send('setLiveVisible', { visible: event.target.checked }));
  item('liveapi-scope').addEventListener('change', event => send('setLiveMode', { mode: event.target.value }));

  function render(state, working) {
    if (!state) return;
    const { live, overstat, roster } = state;
    item('liveapi-visible').checked = state.liveVisible;
    item('liveapi-scope').value = state.mode;
    for (const id of ['liveapi-visible', 'liveapi-scope']) item(id).disabled = !working;
    item('liveapi-status').textContent = live.error || (!live.connected ? 'LiveAPI未接続'
      : !live.round ? '接続済み · 試合開始待ち' : live.ended ? '試合終了' : 'LiveAPI受信中');
    const observed = live.observed;
    item('liveapi-observed').textContent = !observed ? '観戦チームの切り替えを待っています。'
      : `観戦中 · ${observed.name} · ${observed.rank === null ? '暫定順位集計中' : `暫定${observed.rank}位`} · ${observed.kills}キル`;
    const liveTeams = [...live.teams].sort((a, b) => a.slot - b.slot).map(team => ({
      label: `部隊 ${team.slot - 1}${team.externalName ? ` · ${team.externalName}` : ''}`,
      binding: team.id, target: { slot: team.slot },
    }));
    const importedTeams = overstat.entries.map(team => ({ label: team.name, binding: team.binding, target: { key: team.key } }));
    item('liveapi-links').hidden = !liveTeams.length;
    item('overstat-links').hidden = !importedTeams.length;
    const rosterKey = roster.map(team => [team.id, team.name]);
    const nextLiveKey = JSON.stringify([live.round, liveTeams, rosterKey]);
    const nextOverstatKey = JSON.stringify([overstat.sourceId, importedTeams, rosterKey]);
    if (nextLiveKey !== liveKey) {
      liveKey = nextLiveKey;
      item('liveapi-teams').replaceChildren(...teamRows(liveTeams, roster, 'bindLive', { round: live.round }));
    }
    if (nextOverstatKey !== overstatKey) {
      overstatKey = nextOverstatKey;
      item('overstat-teams').replaceChildren(...teamRows(importedTeams, roster, 'bindOverstat', { source: overstat.sourceId }));
    }
    for (const control of document.querySelectorAll('.api-bindings :is(select, button)')) control.disabled = !working;
  }
  return { render };
}
