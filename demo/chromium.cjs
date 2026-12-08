const { spawn } = require('node:child_process');
const { existsSync } = require('node:fs');
const { mkdtemp, realpath, rm } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');

async function withChromium({ preferred, label, profilePrefix }, usePage) {
  const folders = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA].filter(Boolean);
  const candidates = [preferred, ...folders.flatMap(folder => [
    path.join(folder, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(folder, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  ]), '/usr/bin/google-chrome', '/usr/bin/chromium'].filter(Boolean);
  const executable = candidates.find(candidate => existsSync(candidate));
  if (!executable) throw new Error(`${label}にはChromeまたはEdgeが必要です。`);

  const temporary = await realpath(os.tmpdir());
  const profile = await mkdtemp(path.join(temporary, profilePrefix));
  const browser = spawn(executable, [
    '--headless', '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-extensions', `--user-data-dir=${profile}`, 'about:blank',
  ], { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const exited = new Promise(resolve => {
    browser.once('close', resolve);
    browser.once('error', resolve);
  });
  const pending = new Map();
  let id = 0;
  let buffer = '';
  const [input, output] = browser.stdio.slice(3);
  input.on('error', () => {});
  output.setEncoding('utf8');
  output.on('data', chunk => {
    const messages = (buffer + chunk).split('\0');
    buffer = messages.pop();
    for (const message of messages) {
      const response = JSON.parse(message);
      pending.get(response.id)?.(response);
    }
  });

  async function command(method, params = {}, sessionId) {
    const requestId = ++id;
    let timeout;
    try {
      const result = await Promise.race([
        new Promise(resolve => {
          pending.set(requestId, resolve);
          input.write(`${JSON.stringify({ id: requestId, method, params, sessionId })}\0`);
        }), exited.then(() => { throw new Error(`${label}のブラウザーが終了しました。`); }),
        new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error(`${label}のブラウザーの応答がありません。`)), 3000); }),
      ]);
      if (result.error) throw new Error(`${label}のブラウザーを操作できません。`);
      return result.result;
    } finally {
      clearTimeout(timeout);
      pending.delete(requestId);
    }
  }

  try {
    const { targetInfos } = await command('Target.getTargets');
    const targetId = targetInfos.find(target => target.type === 'page')?.targetId
      ?? (await command('Target.createTarget', { url: 'about:blank' })).targetId;
    const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true });
    return await usePage((method, params) => command(method, params, sessionId));
  } finally {
    input.end();
    await Promise.race([exited, wait(600)]);
    if (browser.exitCode === null) browser.kill();
    await Promise.race([exited, wait(1200)]);
    const resolvedProfile = await realpath(profile).catch(() => null);
    if (resolvedProfile && path.dirname(resolvedProfile) === temporary && path.basename(resolvedProfile).startsWith(profilePrefix)) {
      await rm(resolvedProfile, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 }).catch(() => {});
    }
  }
}

module.exports = { withChromium };
