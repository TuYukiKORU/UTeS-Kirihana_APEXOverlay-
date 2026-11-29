const http = require('node:http');
const { readFile } = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { createMatch, applyAction, tick, view, sampleRoster } = require('./match.cjs');
const { upsertTeam, readRoster, writeLocalJson } = require('./roster.cjs');
const { createOverstatSync } = require('./overstat-sync.cjs');

const host = '127.0.0.1';
const port = Number(process.env.APEX_DEMO_PORT ?? 4173);
const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/overlay', ['overlay.html', 'text/html; charset=utf-8']],
  ['/app.css', ['app.css', 'text/css; charset=utf-8']],
  ['/overlay.css', ['overlay.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/roster.js', ['roster.js', 'text/javascript; charset=utf-8']],
  ['/overstat-ui.js', ['overstat-ui.js', 'text/javascript; charset=utf-8']],
  ['/overlay.js', ['overlay.js', 'text/javascript; charset=utf-8']],
  ['/arena.png', ['arena.png', 'image/png']],
]);
const streams = new Set();
const maxImageBytes = 2 * 1024 * 1024;
const rosterPath = process.env.APEX_ROSTER_PATH || path.join(__dirname, '.data', 'roster.json');
let state = createMatch(Date.now(), readRoster(rosterPath, sampleRoster()));
let adImage = null;
const overstatPath = process.env.APEX_OVERSTAT_PATH || path.join(__dirname, '.data', 'overstat.json');
const overstat = createOverstatSync(overstatPath, publish);

function broadcastState() {
  const manual = view(state);
  const { status, results, onAir } = overstat.view(state.roster);
  return status.enabled ? { ...manual, overstat: status, results, resultOnAir: onAir && { mode: onAir.mode, page: onAir.page },
    programResults: onAir?.results ?? null } : { ...manual, overstat: status, programResults: manual.results };
}

function readAdImage(data) {
  const match = typeof data === 'string' && /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(data);
  if (!match) throw new Error('広告画像はPNG・JPEG・WebPを選択してください。');
  const [, type, encoded] = match;
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length > maxImageBytes) throw new Error('広告画像は2 MB以下にしてください。');
  const signature = bytes.subarray(0, 12);
  const valid = {
    'image/png': signature.subarray(0, 8).toString('hex') === '89504e470d0a1a0a',
    'image/jpeg': signature.subarray(0, 3).toString('hex') === 'ffd8ff',
    'image/webp': signature.toString('ascii', 0, 4) === 'RIFF' && signature.toString('ascii', 8, 12) === 'WEBP',
  };
  if (!valid[type]) throw new Error('画像ファイルの形式を読み取れません。');
  return { type, bytes, key: randomUUID() };
}

function json(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(data));
}

function publish() {
  const message = `data: ${JSON.stringify(broadcastState())}\n\n`;
  for (const stream of streams) stream.write(message);
}

async function handle(request, response) {
  const hosts = new Set([`${host}:${port}`, `localhost:${port}`]);
  if (!hosts.has(request.headers.host)) return json(response, 403, { error: 'ローカルURLを使用してください。' });

  const url = new URL(request.url, `http://${host}:${port}`);
  response.setHeader('X-Content-Type-Options', 'nosniff');
  if (request.method === 'GET' && url.pathname === '/ad-image' && adImage?.key === url.searchParams.get('v')) {
    response.writeHead(200, { 'Content-Type': adImage.type, 'Cache-Control': 'private, max-age=3600' });
    response.end(adImage.bytes);
    return;
  }
  if (request.method === 'GET' && url.pathname === '/api/stream') {
    response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    response.write(`retry: 1000\ndata: ${JSON.stringify(broadcastState())}\n\n`);
    streams.add(response);
    response.on('close', () => streams.delete(response));
    return;
  }
  if (request.method === 'GET' && url.pathname === '/api/state') return json(response, 200, broadcastState());
  if (request.method === 'POST' && url.pathname === '/api/action') {
    const origin = `http://${request.headers.host}`;
    if ((request.headers.origin && request.headers.origin !== origin)
      || request.headers['content-type'] !== 'application/json') {
      return json(response, 403, { error: 'デモ操作画面から操作してください。' });
    }
    let body = '';
    request.setEncoding('utf8');
    for await (const chunk of request) {
      body += chunk;
      if (body.length > Math.ceil(maxImageBytes * 4 / 3) + 4096) return json(response, 413, { error: '操作データが大きすぎます。' });
    }
    try {
      const action = JSON.parse(body);
      if (action?.type === 'saveTeam') {
        const roster = upsertTeam(state.roster, action);
        try {
          writeLocalJson(rosterPath, roster);
        } catch (error) {
          console.error(error.message);
          return json(response, 500, { error: 'チーム名簿を保存できませんでした。' });
        }
        state.roster = roster;
        publish();
        return json(response, 200, { ok: true });
      }
      if (overstat.action(action ?? {}, state.roster)) {
        if (action.type === 'connectOverstat') state.resultOnAir = null;
        publish();
        return json(response, 200, { ok: true });
      }
      let nextImage = adImage;
      if (action?.type === 'adBoard') {
        if (action.image === null) nextImage = null;
        else if (action.image !== undefined) nextImage = readAdImage(action.image);
        action.imageKey = nextImage?.key ?? null;
      }
      state = applyAction(state, action, Date.now());
      adImage = state.boards.ad.imageKey ? nextImage : null;
      publish();
      return json(response, 200, { ok: true });
    } catch (error) {
      return json(response, 400, { error: error instanceof SyntaxError ? '操作データが不正です。' : error.message });
    }
  }
  const file = files.get(url.pathname);
  if (request.method !== 'GET' || !file) return json(response, 404, { error: 'ページが見つかりません。' });
  try {
    const contents = await readFile(path.join(__dirname, file[0]));
    response.writeHead(200, { 'Content-Type': file[1] });
    response.end(contents);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    json(response, 404, { error: 'ファイルが見つかりません。' });
  }
}

const server = http.createServer((request, response) => {
  handle(request, response).catch(error => {
    console.error(error.message);
    if (response.headersSent) response.end();
    else json(response, 500, { error: 'デモサーバーでエラーが発生しました。' });
  });
});
server.listen(port, host, () => console.log(`Apex overlay demo: http://${host}:${port}/`));
setInterval(() => {
  if (!overstat.enabled && tick(state, Date.now())) publish();
}, 150).unref();
setInterval(() => { void overstat.poll(Date.now()); }, 1000).unref();
setInterval(() => {
  for (const stream of streams) stream.write(': heartbeat\n\n');
}, 10000).unref();
