const { createReadStream, readFileSync } = require('node:fs');
const { mkdir, rename, rm, stat, writeFile } = require('node:fs/promises');
const { createHash, randomUUID } = require('node:crypto');
const path = require('node:path');
const { writeLocalJson } = require('./roster.cjs');

const audioTypes = { mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4' };
const groups = ['slide', 'waiting', 'results'];
const maxBytes = 100 * 1024 * 1024;
const uploadError = 'MP3・WAV・OGG・M4Aの100 MiB以下の音声ファイルを選択してください。';

function sceneBgmGroup(scene) {
  if (scene === 'match' || scene === 'series' || scene === 'champion') return 'results';
  return groups.includes(scene) ? scene : null;
}

function matchesAudioFormat(bytes, extension) {
  const tag = (start, end) => bytes.toString('ascii', start, end);
  switch (extension) {
    case 'mp3': return bytes.length >= 4 && (tag(0, 3) === 'ID3' || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0));
    case 'wav': return ['RIFF', 'RF64', 'RIFX'].includes(tag(0, 4)) && tag(8, 12) === 'WAVE';
    case 'ogg': return tag(0, 4) === 'OggS';
    case 'm4a': return tag(4, 8) === 'ftyp';
    default: return false;
  }
}

function createBgmLibrary(directory) {
  const catalogPath = path.join(directory, 'catalog.json');
  const uploads = new Map();
  let catalog = { tracks: [], assignments: { slide: null, waiting: null, results: null } };
  try {
    catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  function save(next) {
    writeLocalJson(catalogPath, next);
    catalog = next;
  }

  function assign(group, id) {
    if (!groups.includes(group) || (id !== null && !catalog.tracks.some(track => track.id === id))) {
      throw new Error('BGMの設定先と音源を確認してください。');
    }
    if (catalog.assignments[group] !== id) save({ ...catalog, assignments: { ...catalog.assignments, [group]: id } });
  }

  async function upload(request, filename) {
    const extension = path.extname(filename ?? '').slice(1).toLowerCase();
    if (!Object.hasOwn(audioTypes, extension)) throw new Error(uploadError);
    let size = 0;
    const chunks = [];
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      size += chunk.length;
      if (size > maxBytes) {
        request.resume();
        return null;
      }
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks, size);
    if (!matchesAudioFormat(bytes, extension)) throw new Error(uploadError);
    const hash = createHash('sha256').update(bytes).digest('hex');
    const id = `${hash}.${extension}`;
    const existing = catalog.tracks.find(track => track.id === id);
    if (existing) return existing;
    const activeUpload = uploads.get(id);
    if (activeUpload) return activeUpload;

    const track = { id, name: path.win32.basename(filename).slice(0, 160) };
    const uploadTask = storeTrack(track, bytes);
    uploads.set(id, uploadTask);
    try {
      return await uploadTask;
    } finally {
      uploads.delete(id);
    }
  }

  async function storeTrack(track, bytes) {
    await mkdir(directory, { recursive: true });
    const destination = path.join(directory, track.id);
    const temporary = path.join(directory, randomUUID() + '.tmp');
    try {
      await writeFile(temporary, bytes, { flag: 'wx' });
      await rename(temporary, destination).catch(async error => {
        // A previous write may have saved the audio before the catalog was committed.
        const saved = await stat(destination).catch(() => null);
        if (!saved?.isFile() || saved.size !== bytes.length) throw error;
      });
    } finally {
      await rm(temporary, { force: true });
    }
    save({ ...catalog, tracks: [...catalog.tracks, track] });
    return track;
  }

  async function serve(request, response, id) {
    if (!/^[a-f0-9]{64}\.(mp3|wav|ogg|m4a)$/.test(id) || !catalog.tracks.some(track => track.id === id)) return false;
    const filename = path.join(directory, id);
    const file = await stat(filename).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (!file?.isFile() || file.size === 0) return false;
    const { size } = file;
    const headers = {
      'Content-Type': audioTypes[path.extname(id).slice(1)],
      'Cache-Control': 'private, max-age=31536000, immutable',
      'Accept-Ranges': 'bytes',
    };
    let start = 0;
    let end = size - 1;
    let status = 200;
    if (request.headers.range && request.method === 'GET') {
      const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range);
      if (range && (range[1] || range[2])) {
        start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
        end = range[1] && range[2] ? Math.min(end, Number(range[2])) : end;
      } else {
        start = size;
      }
      if (start > end) {
        response.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
        return true;
      }
      status = 206;
      headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    }
    headers['Content-Length'] = end - start + 1;
    response.writeHead(status, headers);
    if (request.method === 'HEAD') response.end();
    else {
      const stream = createReadStream(filename, { start, end });
      response.once('close', () => stream.destroy());
      stream.once('error', () => response.destroy());
      stream.pipe(response);
    }
    return true;
  }

  return { settings: () => catalog, assign, upload, serve };
}

module.exports = { createBgmLibrary, sceneBgmGroup, maxBytes, uploadError };
