const { setTimeout: wait } = require('node:timers/promises');
const { withChromium } = require('./chromium.cjs');

const resultImageSize = { width: 1920, height: 1080 };

async function captureResultImage(url, state) {
  const { width, height } = resultImageSize;
  return withChromium({ preferred: process.env.APEX_OVERSTAT_BROWSER, label: 'リザルト画像の作成', profilePrefix: 'apex-share-' }, async command => {
    await command('Page.enable');
    await command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await command('Page.addScriptToEvaluateOnNewDocument', { source: `globalThis.apexCaptureState = ${JSON.stringify(state)};` });
    const navigation = await command('Page.navigate', { url });
    if (navigation.errorText) throw new Error('配信用の画面を開けませんでした。');

    const screen = state.program.scene === 'champion' ? 'champion-screen' : 'result-screen';
    const ready = `document.readyState === 'complete' && document.body.dataset.captureReady === 'true'
      && document.getElementById('${screen}')?.hidden === false`;
    const deadline = Date.now() + 4500;
    while (Date.now() < deadline) {
      const { result } = await command('Runtime.evaluate', { expression: ready, returnByValue: true });
      if (result.value) {
        await command('Runtime.evaluate', { expression: 'document.fonts.ready.then(() => new Promise(requestAnimationFrame))', awaitPromise: true });
        const screenshot = await command('Page.captureScreenshot', { format: 'png' });
        return Buffer.from(screenshot.data, 'base64');
      }
      await wait(75);
    }
    throw new Error('配信用のリザルト画面を読み込めませんでした。');
  });
}

module.exports = { captureResultImage, resultImageSize };
