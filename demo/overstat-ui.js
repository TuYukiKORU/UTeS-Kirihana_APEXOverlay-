function createOverstatControls(item, send) {
  const url = item('overstat-url');
  const select = item('overstat-match');
  const details = item('overstat-corrections');
  const edits = item('overstat-rows');
  const formatter = new Intl.DateTimeFormat('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  let data;
  let previousUrl;
  let draft;
  let gameOptions;
  let savingRevision;
  let saveApproved = false;
  let noticeKey;

  function showCorrections() {
    if (!data?.results?.source) return;
    const results = data.results;
    draft = { number: results.matchNumber, revision: results.revision };
    item('overstat-correction-error').hidden = true;
    item('overstat-saved').textContent = '';
    edits.replaceChildren(...results.match.map(team => {
      const row = document.createElement('tr');
      row.dataset.key = team.key;
      const name = row.insertCell();
      name.textContent = team.externalName;
      name.title = team.externalName;
      const fields = [['placement', '着順', 1, '1'], ['kills', 'キル', 0, '1'], ['adjustment', '調整点', null, 'any']];
      for (const [field, label, min, step] of fields) {
        const control = document.createElement('input');
        control.type = 'number';
        control.name = field;
        control.required = true;
        control.value = team[field];
        control.step = step;
        if (min !== null) control.min = min;
        control.setAttribute('aria-label', `${team.externalName} ${label}`);
        row.insertCell().append(control);
      }
      return row;
    }));
  }

  function finishCorrection() {
    if (!saveApproved || savingRevision === undefined || !(data?.results?.revision >= savingRevision)) return;
    savingRevision = undefined;
    saveApproved = false;
    showCorrections();
    item('overstat-saved').textContent = '訂正を保存しました';
  }

  function render(state, working) {
    data = state;
    const remote = state?.overstat;
    url.disabled = !working;
    item('overstat-connect').disabled = !working;
    item('overstat-refresh').disabled = !working || !remote?.enabled || remote.running;
    item('overstat-stop').disabled = !working || !remote?.enabled;
    select.disabled = !working || !remote?.enabled;
    item('overstat-save').disabled = !working || !state?.results?.source;
    if (!remote) return;
    item('overstat-form').hidden = remote.sample;
    if (remote.sample) item('overstat-intro').textContent = 'このデモは同梱の架空データを使います。画面上部から試合を選べます。';
    if (previousUrl !== remote.url) {
      previousUrl = remote.url;
      url.value = remote.url;
    }
    item('overstat-connect').textContent = remote.enabled ? '接続先を設定' : '自動取得を開始';
    const status = item('overstat-status');
    status.textContent = remote.sample ? `サンプル · ${remote.games.length}試合`
      : !remote.enabled ? '未接続' : remote.running ? '取得中' : remote.error ? '取得エラー' : remote.checkedAt ? '同期済み' : '接続待ち';
    status.classList.toggle('is-visible', remote.enabled && !remote.error);
    item('overstat-fetch').hidden = !remote.enabled || remote.sample;
    item('overstat-updated').textContent = remote.checkedAt
      ? `${remote.games.length}試合 · 最終取得 ${formatter.format(remote.checkedAt)} · 60秒間隔`
      : '試合終了後のデータを自動取得します';
    item('overstat-error').hidden = !remote.error;
    item('overstat-error').textContent = remote.error;
    const { unsent, unsentManual, correction } = remote.notices;
    const nextNotice = JSON.stringify(remote.notices);
    if (noticeKey !== nextNotice) {
      noticeKey = nextNotice;
      item('overstat-notices').hidden = !unsent && !correction;
      item('overstat-unsent').hidden = !unsent;
      item('overstat-unsent').textContent = unsent ? `第${unsent}試合${unsentManual ? 'を手入力' : 'を取得'}・未送出` : '';
      item('overstat-changes').hidden = !correction;
      item('overstat-change-summary').textContent = correction ? `送出中の第${correction.number}試合に変更があります` : '';
      item('overstat-change-list').replaceChildren(...(correction?.changes ?? []).map(change => {
        const entry = document.createElement('li');
        entry.textContent = change;
        return entry;
      }));
    }
    const hasGames = remote.enabled && remote.games.length > 0;
    item('overstat-match-row').hidden = !hasGames;
    details.hidden = !hasGames;
    if (!hasGames) details.open = false;
    const key = JSON.stringify(remote.games);
    if (gameOptions !== key) {
      gameOptions = key;
      select.replaceChildren(new Option(remote.sample ? '最終試合' : '最新試合に追従', ''), ...[...remote.games].reverse().map(game =>
        new Option(`GAME ${game.number}${game.sourceNumber !== game.number ? ` · Overstat GAME ${game.sourceNumber}` : ''}${game.map ? ` · ${game.map}` : ''}${game.manual ? ' · 手入力' : ''}`, game.number)));
    }
    select.value = remote.number === null ? '' : String(remote.number);
    if (details.open && draft?.number !== state.results?.matchNumber) showCorrections();
    finishCorrection();
  }

  item('overstat-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (await send('connectOverstat', { url: url.value })) details.open = false;
  });
  item('overstat-refresh').addEventListener('click', () => send('refreshOverstat'));
  item('overstat-stop').addEventListener('click', () => send('stopOverstat'));
  select.addEventListener('change', () => send('selectOverstat', { number: select.value ? Number(select.value) : null }));
  details.addEventListener('toggle', () => { if (details.open) showCorrections(); });
  item('overstat-correction-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (!draft) return;
    const rows = [...edits.rows].map(row => ({ key: row.dataset.key, ...Object.fromEntries(
      [...row.querySelectorAll('input')].map(control => [control.name, control.valueAsNumber]),
    ) }));
    savingRevision = draft.revision + 1;
    saveApproved = await send('correctOverstat', { ...draft, rows });
    if (!saveApproved) savingRevision = undefined;
    finishCorrection();
  });
  return { render };
}
