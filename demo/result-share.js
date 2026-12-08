function shareResultSelection(state, mode, page) {
  if (!['match', 'series', 'champion'].includes(mode)) return null;
  const data = mode === 'champion' ? state?.final?.champion : state?.previewResults;
  const pages = mode === 'champion' ? 1 : Math.ceil((data?.[mode]?.length ?? 0) / 20);
  if (!data || page < 1 || page > pages) return null;
  const demo = state.sample || (state.isDemo && !state.overstat.enabled);
  const label = mode === 'match' ? '試合結果' : mode === 'series' ? '総合順位' : '優勝';
  const matchLabel = mode === 'champion' ? '' : `第${data.matchNumber}試合${mode === 'series' ? '終了時点' : ''}`;
  const stage = [data.tournament.title || state.previewResults?.source?.title || 'Apex 大会', data.tournament.division].filter(Boolean).join(' · ');
  return { data, mode, page, pages, demo, label, matchLabel, stage, token: data.token };
}

function createResultShareControls(item, readImage) {
  const dialog = item('share-dialog');
  const settings = item('discord-dialog');
  const image = item('share-image');
  const download = item('share-download');
  const post = item('share-post');
  const postLink = item('share-post-link');
  const channel = item('share-channel');
  const webhook = item('discord-webhook');
  let current;
  let openSelection;
  let destination;
  let working = false;
  let posting = false;
  let posted = false;
  let saving = false;
  let imageFile;
  let imageUrl;

  function status(id, message, error = false) {
    item(id).textContent = message;
    item(id).classList.toggle('has-error', error);
  }

  function currentImage() {
    return current && openSelection && current.token === openSelection.token && current.mode === openSelection.mode
      && current.page === openSelection.page && current.demo === openSelection.demo;
  }

  function refresh() {
    item('result-share').disabled = !working || !current;
    item('discord-settings').disabled = !working;
    item('share-close').disabled = posting;
    item('share-settings').disabled = !working || posting;
    item('discord-close').disabled = saving;
    item('discord-save').disabled = !working || saving;
    item('discord-remove').disabled = !working || saving;
    item('discord-remove').hidden = !destination;
    item('discord-current').textContent = destination ? `登録済みのWebhook · ${destination.name}` : '投稿先は未登録です。';
    channel.hidden = !destination;
    if (destination) {
      channel.href = `https://discord.com/channels/${destination.guildId}/${destination.channelId}`;
      channel.textContent = `投稿先を確認 · ${destination.name}`;
    }
    post.disabled = !working || !destination || !imageFile || posting || posted || !currentImage();
    post.textContent = posting ? '投稿中…' : 'Discordに投稿';
    if (dialog.open && !currentImage() && !posting && !posted) status('share-status', 'リザルトが更新されました。閉じて最新の画像を確認してください。', true);
  }

  async function action(type, fields) {
    const response = await fetch('/api/action', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ type, ...fields }),
      signal: AbortSignal.timeout(22000),
    });
    if (response.ok && type === 'captureShareResult') return response.blob();
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    return data;
  }

  item('result-share').addEventListener('click', async () => {
    const selection = openSelection = current;
    const { mode, label, page, pages, data, demo, matchLabel, token } = selection;
    const summary = [demo && '模擬試合', matchLabel, label, pages > 1 && `${page}/${pages}`].filter(Boolean).join(' · ');
    item('share-label').textContent = summary;
    image.alt = `${selection.stage} ${summary}`;
    status('share-status', '画像を作成中…');
    posted = false;
    postLink.hidden = true;
    dialog.showModal();
    refresh();
    try {
      const file = await action('captureShareResult', { mode, page, token });
      if (!dialog.open || openSelection !== selection) return;
      if (file.type !== 'image/png' || !file.size) throw new Error('画像を作成できませんでした。');
      imageFile = file;
      imageUrl = URL.createObjectURL(file);
      image.src = download.href = imageUrl;
      download.download = `apex${demo ? '-demo' : ''}-${mode}${mode === 'champion' ? '' : `-${data.matchNumber}-${page}`}.png`;
      image.hidden = download.hidden = false;
      status('share-status', '');
    } catch (error) {
      const message = error instanceof TypeError || error.name === 'TimeoutError' ? '画像の作成結果を確認できませんでした。共有画面を開き直してください。' : error.message;
      if (dialog.open && openSelection === selection) status('share-status', message, true);
    }
    refresh();
  });
  dialog.addEventListener('close', () => {
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    image.removeAttribute('src');
    download.removeAttribute('href');
    image.hidden = download.hidden = true;
    imageFile = imageUrl = openSelection = null;
  });
  dialog.addEventListener('cancel', event => { if (posting) event.preventDefault(); });
  item('share-close').addEventListener('click', () => dialog.close());
  post.addEventListener('click', async () => {
    const { mode, page, token } = openSelection;
    const { channelId } = destination;
    posting = true;
    status('share-status', '');
    refresh();
    try {
      const encoded = await readImage(imageFile);
      const result = await action('postResultDiscord', { mode, page, token, channelId, png: encoded.split(',')[1] });
      posted = true;
      postLink.href = result.url;
      postLink.hidden = false;
      const message = result.duplicate ? 'このリザルトは投稿済みです。' : 'Discordに投稿しました。';
      status('share-status', result.recorded === false ? `${message} 投稿履歴を保存できませんでした。` : message);
    } catch (error) {
      const message = error instanceof TypeError || error.name === 'TimeoutError' ? '投稿結果を確認できませんでした。再試行の前にDiscordの投稿先を確認してください。' : error.message;
      status('share-status', message, true);
    } finally {
      posting = false;
      refresh();
    }
  });

  function openSettings() {
    status('discord-status', '');
    settings.showModal();
  }
  async function save(value) {
    saving = true;
    status('discord-status', value === null ? '連携を解除しています…' : '投稿先を確認しています…');
    refresh();
    try {
      const result = await action('configureDiscord', { webhook: value });
      destination = result.destination;
      settings.close();
    } catch (error) {
      const message = error instanceof TypeError || error.name === 'TimeoutError' ? '設定の応答を確認できませんでした。' : error.message;
      status('discord-status', message, true);
    } finally {
      saving = false;
      refresh();
    }
  }
  item('discord-settings').addEventListener('click', openSettings);
  item('share-settings').addEventListener('click', openSettings);
  item('discord-close').addEventListener('click', () => settings.close());
  item('discord-remove').addEventListener('click', () => save(null));
  settings.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
  settings.addEventListener('close', () => { webhook.value = ''; });
  item('discord-form').addEventListener('submit', event => {
    event.preventDefault();
    save(webhook.value.trim());
  });

  return {
    render(state, enabled, mode, page) {
      working = enabled;
      current = shareResultSelection(state, mode, page);
      destination = state?.discordDestination;
      refresh();
    },
  };
}
