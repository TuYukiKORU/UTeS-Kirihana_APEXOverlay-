const { readFileSync } = require('node:fs');
const { createMatch } = require('./match.cjs');
const { writeLocalJson } = require('./roster.cjs');

const defaultTournament = { title: '', division: '大学対抗部門', totalMatches: 5, format: 'matchPoint' };

function loadSession(filename, roster, now) {
  const defaults = { match: createMatch(now, roster), tournament: defaultTournament, program: null,
    previousProgram: null, canRestore: false, champion: null, sentImports: {}, adImage: null, liveBindings: {}, liveVisible: true };
  let saved;
  try {
    saved = JSON.parse(readFileSync(filename, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return defaults;
    throw error;
  }
  if (saved.version !== 1) throw new Error('大会進行ファイルの形式に対応していません。');
  const match = { ...defaults.match, ...saved.match, roster, scores: new Map(saved.match.scores), seen: new Set(saved.match.seen),
    deadline: now + saved.match.timeRemaining, simulating: false, simulationDue: null };
  const adImage = saved.adImage ? { ...saved.adImage, bytes: Buffer.from(saved.adImage.bytes, 'base64') } : null;
  return { ...defaults, ...saved, tournament: { format: 'fixed', ...saved.tournament }, match, adImage };
}

function saveSession(filename, session) {
  const { roster, scores, seen, ...match } = session.match;
  const adImage = session.adImage ? { ...session.adImage, bytes: session.adImage.bytes.toString('base64') } : null;
  writeLocalJson(filename, { ...session, version: 1, match: { ...match, scores: [...scores], seen: [...seen] }, adImage });
}

function tournamentSettings(input, completed) {
  const format = input.format ?? 'fixed';
  if (typeof input.title !== 'string' || typeof input.division !== 'string' || input.title.trim().length > 64
    || !input.division.trim() || input.division.trim().length > 48 || !Number.isInteger(input.totalMatches)
    || !['fixed', 'matchPoint'].includes(format) || input.totalMatches < (format === 'fixed' ? Math.max(1, completed) : 1) || input.totalMatches > 99) {
    throw new Error('大会名は64文字、部門名は48文字以内で、試合数は進行済みの試合番号以上（最大99）に設定してください。');
  }
  return { title: input.title.trim(), division: input.division.trim(), totalMatches: input.totalMatches, format };
}

module.exports = { loadSession, saveSession, tournamentSettings };
