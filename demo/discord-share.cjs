const { readFileSync } = require('node:fs');
const { selectedResult } = require('./broadcast.cjs');
const { resultImageSize } = require('./result-image.cjs');
const { writeLocalJson } = require('./roster.cjs');

const maxShareImageBytes = 2 * 1024 * 1024;
const { width: shareWidth, height: shareHeight } = resultImageSize;
const unknownPost = 'Discordの投稿結果を確認できませんでした。再試行の前に投稿先を確認してください。';
const snowflake = value => typeof value === 'string' && /^\d{17,20}$/.test(value);

function webhookUrl(value) {
  const match = typeof value === 'string' && /^https:\/\/discord\.com\/api\/(?:v10\/)?webhooks\/(\d{17,20})\/([\w-]{30,128})\/?$/.exec(value.trim());
  if (!match) throw new Error('Discordの設定からコピーしたWebhook URLを入力してください。');
  return `https://discord.com/api/v10/webhooks/${match[1]}/${match[2]}`;
}

function readPng(encoded) {
  if (typeof encoded !== 'string' || encoded.length > Math.ceil(maxShareImageBytes / 3) * 4
    || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) throw new Error('共有画像を読み込めませんでした。');
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length < 45 || bytes.length > maxShareImageBytes || bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a'
    || bytes.toString('ascii', 12, 16) !== 'IHDR' || bytes.readUInt32BE(16) !== shareWidth || bytes.readUInt32BE(20) !== shareHeight
    || bytes.toString('ascii', bytes.length - 8, bytes.length - 4) !== 'IEND') throw new Error('共有用のPNG画像を開き直してください。');
  return bytes;
}

function postDetails(state, program) {
  const { mode, results, champion, page = 1 } = program;
  const isDemo = state.sample || (state.isDemo && !state.overstat.enabled);
  const tournament = results?.tournament ?? champion.tournament;
  const stage = [tournament.title || state.previewResults?.source?.title || 'Apex 大会', tournament.division].filter(Boolean).join(' · ');
  const label = mode === 'champion' ? `優勝 · ${champion.name || champion.id}`
    : mode === 'match' ? `第${results.matchNumber}試合 結果` : `第${results.matchNumber}試合終了時点 総合順位`;
  const pages = results ? Math.ceil(results[mode].length / 20) : 1;
  const content = `${isDemo ? '【模擬試合】' : ''}${stage}\n${label}${pages > 1 ? `（${page}/${pages}）` : ''}`;
  const name = `apex${isDemo ? '-demo' : ''}-${mode}${results ? `-${results.matchNumber}-${page}` : ''}.png`;
  return { name, content, key: `overlay/${isDemo}/${mode}/${page}/${results?.token ?? champion.token}` };
}

function createDiscordShare(filename, request = fetch) {
  let settings = { webhook: null, destination: null, posts: {} };
  try {
    const saved = JSON.parse(readFileSync(filename, 'utf8'));
    if (saved && typeof saved.posts === 'object' && saved.posts) settings = saved;
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Discord共有設定を読み込めませんでした。');
  }
  let busy = false;

  async function discordRequest(url, options) {
    const posting = options?.method === 'POST';
    let response;
    try {
      response = await request(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(8000) });
    } catch {
      throw new Error(posting ? unknownPost : 'Discordに接続できませんでした。');
    }
    if (response.status === 429) throw new Error('Discordの送信制限に達しました。時間をおいて再試行してください。');
    if ([401, 403, 404].includes(response.status)) throw new Error('Webhookを使用できません。Discord設定を確認してください。');
    if (!response.ok) throw new Error(posting && response.status >= 500 ? unknownPost : `Discordがリクエストを受け付けませんでした（${response.status}）。`);
    try {
      return await response.json();
    } catch {
      throw new Error(posting ? unknownPost : 'Discordの応答を読み込めませんでした。');
    }
  }

  async function destinationFor(url) {
    const data = await discordRequest(url);
    if (data?.type !== 1 || !snowflake(data.guild_id) || !snowflake(data.channel_id)) {
      throw new Error('Discordサーバーのテキストチャンネルに作成したWebhookを指定してください。');
    }
    return { guildId: data.guild_id, channelId: data.channel_id, name: data.name || 'Discord' };
  }

  async function configure(value) {
    if (busy) throw new Error('Discordの操作が完了するまでお待ちください。');
    busy = true;
    try {
      const webhook = value === null ? null : webhookUrl(value);
      const destination = webhook && await destinationFor(webhook);
      const next = { ...settings, webhook, destination };
      try {
        writeLocalJson(filename, next);
      } catch {
        throw new Error('Discord設定を保存できませんでした。');
      }
      settings = next;
    } finally {
      busy = false;
    }
  }

  async function post(action, getState) {
    const { destination, webhook } = settings;
    if (!webhook || !destination) throw new Error('Discord設定で投稿先を登録してください。');
    if (action.channelId !== destination.channelId) throw new Error('投稿先が変わりました。共有画面を開き直してください。');
    if (busy) throw new Error('Discordの操作が完了するまでお待ちください。');
    const stale = 'リザルトが更新されました。共有画面を開き直してください。';
    const state = getState();
    const { name, content, key } = postDetails(state, selectedResult(state, action, stale));
    const postKey = `${destination.channelId}/${key}`;
    const previous = settings.posts[postKey];
    if (previous) return { url: previous, duplicate: true };
    const bytes = readPng(action.png);
    const url = webhookUrl(webhook);
    const upload = new FormData();
    upload.set('payload_json', JSON.stringify({ content, allowed_mentions: { parse: [] }, attachments: [{ id: 0, description: content }] }));
    upload.set('files[0]', new Blob([bytes], { type: 'image/png' }), name);
    busy = true;
    try {
      const current = await destinationFor(url);
      if (current.guildId !== destination.guildId || current.channelId !== destination.channelId) {
        throw new Error('Discord側で投稿先が変更されました。Webhookを登録し直してください。');
      }
      selectedResult(getState(), action, stale);
      const message = await discordRequest(`${url}?wait=true`, { method: 'POST', body: upload });
      if (!snowflake(message?.id) || !snowflake(message.channel_id)) throw new Error(unknownPost);
      const messageUrl = `https://discord.com/channels/${destination.guildId}/${message.channel_id}/${message.id}`;
      settings.posts[postKey] = messageUrl;
      let recorded = true;
      try {
        writeLocalJson(filename, settings);
      } catch {
        recorded = false;
      }
      return { url: messageUrl, recorded };
    } finally {
      busy = false;
    }
  }

  return { configure, post, destination: () => settings.destination };
}

module.exports = { createDiscordShare };
