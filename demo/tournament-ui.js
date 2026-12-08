function createTournamentControls(item, send) {
  const settings = item('tournament-form');
  const manual = item('manual-editor');
  const manualRows = item('manual-rows');
  const championTeam = item('champion-team');
  const replay = item('replay');
  let data;
  let settingsKey;
  let manualDraft;
  let manualInput;
  let dirty = false;
  let finalKey;
  let replayDraft;
  let replayOptionsKey;

  function settingsValues() {
    const format = item('tournament-format').value;
    return { totalMatches: format === 'matchPoint' ? data.tournament.totalMatches : item('tournament-count').valueAsNumber, format };
  }

  function updateTournamentFields() {
    const hide = item('tournament-format').value === 'matchPoint';
    item('tournament-count-field').hidden = hide;
    item('tournament-count').disabled = hide || item('tournament-save').disabled;
  }

  function replayTarget(state, scope) {
    const option = state?.replayOptions.find(entry => entry.scope === scope);
    if (!option) return null;
    return { number: option.number, replayScope: scope, revision: state.overstat.enabled ? state.overstat.revision : state.manualRevision,
      source: state.overstat.enabled ? state.overstat.replaySource : 'local' };
  }

  function renderReplay(state, working) {
    replay.hidden = !state.canReplay;
    if (!state.canReplay) replay.open = false;
    const select = item('replay-scope');
    const choices = state.replayOptions;
    const key = JSON.stringify(choices);
    if (key !== replayOptionsKey) {
      const selected = select.value;
      const options = choices.map(({ number, scope }) => new Option(
        `第${number}試合 · ${scope === 'pending' ? 'Overstat未掲載' : scope === 'imported' ? '取り込み済み' : '現在の試合'}`, scope));
      if (options.length > 1) options.unshift(new Option('対象を選んでください', ''));
      select.replaceChildren(...options);
      if (choices.some(entry => entry.scope === selected)) select.value = selected;
      replayOptionsKey = key;
    }
    item('replay-scope-field').hidden = !state.overstat.enabled;
    const current = replayTarget(state, select.value);
    const changed = replay.open && !!replayDraft && JSON.stringify(current) !== JSON.stringify(replayDraft);
    const pending = current?.replayScope === 'pending';
    item('replay-unpublished-field').hidden = !pending;
    item('replay-unpublished').disabled = !pending;
    item('replay-target').textContent = changed ? '対象が更新されました。再試合欄を開き直してください。'
      : current ? `第${current.number}試合を無効とし、同じ番号で続行します。` : '';
    item('replay-submit').disabled = !working || !current || changed;
  }

  function rowErrors(errors = {}) {
    for (const row of manualRows.querySelectorAll('tr[data-team]')) {
      const messages = Object.hasOwn(errors, row.dataset.team) ? errors[row.dataset.team] : [];
      const message = row.querySelector('.row-error');
      message.textContent = messages.join(' ');
      message.hidden = !messages.length;
      row.classList.toggle('has-error', Boolean(messages.length));
    }
  }

  function drawManual() {
    if (!manualInput) return;
    const { source, number, revision, teams } = manualInput;
    manualDraft = { source, number, revision };
    dirty = false;
    item('manual-reload').hidden = true;
    item('manual-error').hidden = true;
    const confirmed = new Map((source === 'manual' ? data.results?.match ?? [] : []).map(row => [row.id, row]));
    manualRows.replaceChildren(...teams.map((team, index) => {
      const row = document.createElement('tr');
      row.dataset.team = team.id;
      const result = confirmed.get(team.id);
      const name = row.insertCell();
      const words = document.createElement('span');
      words.textContent = source === 'overstat' ? team.name : `${team.id} · ${team.name}`;
      const error = document.createElement('small');
      error.className = 'row-error';
      error.id = `manual-row-error-${index}`;
      error.hidden = true;
      name.append(words, error);
      const absent = document.createElement('input');
      absent.type = 'checkbox';
      absent.checked = !!result?.absent;
      absent.name = 'absent';
      absent.setAttribute('aria-label', `${words.textContent} 欠場`);
      row.insertCell().append(absent);
      const controls = [['placement', '着順', result?.placement, '1'], ['kills', 'キル', result?.kills, '1'],
        ['adjustment', '調整点', result?.adjustment ?? 0, 'any']].map(([field, label, value, step]) => {
        const input = document.createElement('input');
        input.type = 'number';
        input.name = field;
        input.step = step;
        input.value = value ?? '';
        input.disabled = absent.checked;
        input.setAttribute('aria-label', `${words.textContent} ${label}`);
        input.setAttribute('aria-describedby', error.id);
        row.insertCell().append(input);
        return input;
      });
      absent.addEventListener('change', () => { for (const input of controls) input.disabled = absent.checked; });
      return row;
    }));
  }

  function fillChampion() {
    const final = data?.final;
    const team = final?.leaders.find(candidate => candidate.key === championTeam.value);
    const confirmed = final?.champion?.teamKey === team?.key ? final?.champion : null;
    item('champion-school').value = confirmed?.school ?? team?.school ?? '';
    item('champion-players').value = (confirmed?.players ?? team?.players ?? []).join('\n');
    item('champion-error').hidden = true;
  }

  function render(state, working) {
    data = state;
    const linked = state?.overstat.enabled;
    manualInput = linked ? state.overstat.manualInput && { ...state.overstat.manualInput, source: 'overstat' }
      : state && !state.isDemo && !state.preparing && state.matchNumber
        ? { source: 'manual', number: state.matchNumber, revision: state.manualRevision, teams: state.teams } : null;
    for (const input of settings.elements) input.disabled = !working;
    item('tournament-start').hidden = !state?.isDemo || linked;
    item('manual').hidden = !manualInput;
    item('manual-save').disabled = !working || item('manual').hidden;
    item('champion-save').disabled = !working || !state?.final;
    item('champion-editor').hidden = !state?.final;
    if (!state) return;

    const { tournament, final } = state;
    const key = JSON.stringify([tournament.totalMatches, tournament.format]);
    if (key !== settingsKey) {
      settingsKey = key;
      item('tournament-count').value = tournament.totalMatches;
      item('tournament-format').value = tournament.format;
    }
    updateTournamentFields();
    item('tournament-format').disabled = !working || (!linked && !state.isDemo && state.matchNumber > 0);
    const completed = linked ? state.overstat.games.map(game => game.number) : state.completedMatches;
    const next = (completed.at(-1) ?? 0) + 1;
    const resume = !linked && !state.isDemo && !state.preparing && !state.finished ? ` · 第${state.matchNumber}試合を進行中`
      : !linked && !state.isDemo && state.preparing ? ` · 第${state.matchNumber + 1}試合を準備中`
        : !state.ended && (tournament.format === 'matchPoint' || next <= tournament.totalMatches) ? ` · 次は第${next}試合` : '';
    const progress = tournament.format === 'matchPoint' ? `${completed.length}試合 · マッチポイント50点`
      : `${completed.length} / ${tournament.totalMatches}試合`;
    item('progress-summary').textContent = state.isDemo && !linked ? '模擬試合'
      : `${progress}${state.ended ? ' · 優勝決定' : resume}${(linked ? state.overstat.replayed : state.replayed) ? ' · 再試合登録済み' : ''}`;
    renderReplay(state, working);
    const confirmed = state.finished && !linked;
    item('manual-status').textContent = manualInput ? `第${manualInput.number}試合 · ${linked ? 'Overstat公開前' : confirmed ? '確定済み' : '未確定'}` : '';
    item('manual-summary').textContent = confirmed ? '確定結果を確認・訂正' : '着順・キル・調整点を入力';
    item('manual-save').textContent = confirmed ? '訂正して確定' : '結果を確定';
    if (manual.open && manualInput) {
      if (manualDraft?.source !== manualInput.source || manualDraft.number !== manualInput.number
        || (!dirty && manualDraft.revision !== manualInput.revision)) drawManual();
      item('manual-reload').hidden = manualDraft?.revision === manualInput.revision;
      item('manual-save').disabled ||= !item('manual-reload').hidden;
    }

    if (finalKey !== final?.key) {
      finalKey = final?.key;
      const options = (final?.leaders ?? []).map(team => new Option(`${team.id}${team.name && team.name !== team.id ? ` · ${team.name}` : ''}`, team.key));
      if (options.length > 1) options.unshift(new Option('大会規程で決定したチームを選択', ''));
      championTeam.replaceChildren(...options);
      if (final?.champion) championTeam.value = final.champion.teamKey;
      fillChampion();
    }
    item('champion-tie').hidden = (final?.leaders.length ?? 0) < 2;
    item('champion-summary').textContent = final?.champion ? '優勝画面を確定済み' : '優勝チームを確認';
  }

  settings.addEventListener('submit', event => {
    event.preventDefault();
    send('setTournament', settingsValues());
  });
  item('tournament-format').addEventListener('change', updateTournamentFields);
  function selectReplay() {
    replayDraft = replay.open ? replayTarget(data, item('replay-scope').value) : null;
    if (data) renderReplay(data, true);
  }
  replay.addEventListener('toggle', selectReplay);
  item('replay-scope').addEventListener('change', selectReplay);
  item('replay-reason').addEventListener('change', event => {
    const reason = event.target.value;
    item('replay-early').hidden = reason !== 'early';
    item('replay-affected').disabled = item('replay-before-ring').disabled = reason !== 'early';
    item('replay-note').required = reason === 'other';
  });
  item('replay-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (!replayDraft || !window.confirm(`第${replayDraft.number}試合を無効にして再試合を登録しますか？`)) return;
    if (await send('replayMatch', { ...replayDraft, reason: item('replay-reason').value, note: item('replay-note').value,
      affected: item('replay-affected').valueAsNumber, beforeFirstRing: item('replay-before-ring').checked,
      excludeUnpublished: item('replay-unpublished').checked })) {
      event.target.reset();
      item('replay-reason').dispatchEvent(new Event('change'));
      replay.open = false;
    }
  });
  item('tournament-start').addEventListener('click', async () => {
    if (!settings.reportValidity() || !window.confirm('模擬集計を終了し、0点から本番を開始しますか？')) return;
    if (await send('setTournament', settingsValues()) && await send('startTournament')) item('roster').scrollIntoView({ block: 'start' });
  });
  manual.addEventListener('toggle', () => { if (manual.open && !manualDraft) drawManual(); });
  item('manual-reload').addEventListener('click', drawManual);
  item('manual-form').addEventListener('input', () => { dirty = true; });
  item('manual-form').addEventListener('submit', async event => {
    event.preventDefault();
    rowErrors();
    const rows = [...manualRows.rows].map(row => {
      const controls = Object.fromEntries([...row.querySelectorAll('input')].map(input =>
        [input.name, input.type === 'checkbox' ? input.checked : input.valueAsNumber]));
      return { id: row.dataset.team, ...controls };
    });
    if (await send('confirmManualResult', { ...manualDraft, rows })) {
      dirty = false;
      if (manualInput && manualDraft?.revision !== manualInput.revision) drawManual();
    }
  });
  championTeam.addEventListener('change', fillChampion);
  item('champion-form').addEventListener('submit', event => {
    event.preventDefault();
    send('confirmChampion', { key: data.final.key, team: championTeam.value, school: item('champion-school').value,
      players: item('champion-players').value.split(/\r?\n/).map(player => player.trim()).filter(Boolean) });
  });
  return { render, rowErrors };
}
