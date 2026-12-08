const { mkdirSync, readFileSync, renameSync, writeFileSync } = require('node:fs');
const path = require('node:path');

const defaultColor = '#f98991';

function upsertTeam(roster, input) {
  if (typeof input.id !== 'string' || typeof input.name !== 'string' || !Array.isArray(input.players)
    || input.players.some(player => typeof player !== 'string')) throw new Error('チーム名簿を確認してください。');
  const id = input.id.trim().toUpperCase();
  const name = input.name.trim();
  const players = input.players.map(player => player.trim()).filter(Boolean);
  if (!/^[A-Z0-9]{2,8}$/.test(id)) throw new Error('チーム略称は半角英数字2〜8文字で入力してください。');
  if (!name || name.length > 32) throw new Error('チーム名は32文字以内で入力してください。');
  if (players.length < 3 || players.length > 12 || players.some(player => player.length > 24)) {
    throw new Error('選手は3〜12名を、1名24文字以内で登録してください。');
  }
  if (new Set(players.map(player => player.normalize('NFKC').toLowerCase())).size !== players.length) {
    throw new Error('同じチームに選手名を重複登録できません。');
  }
  const position = roster.findIndex(entry => entry.id === id);
  if (input.editing ? input.editing !== id || position < 0 : position >= 0) {
    throw new Error('この略称は登録済みです。編集するチームを選んでください。');
  }
  const school = input.school === undefined ? roster[position]?.school ?? '' : typeof input.school === 'string' ? input.school.trim() : null;
  if (school === null || school.length > 48) throw new Error('学校名は48文字以内で入力してください。');
  const team = { id, name, school, players, color: roster[position]?.color ?? defaultColor };
  const tag = input.tag ?? roster[position]?.tag ?? '';
  if (typeof tag !== 'string' || (tag && !/^[A-Z0-9]{3}$/.test(tag))) {
    throw new Error('配信用の略称は半角英数字3文字で入力してください。');
  }
  if (tag) team.tag = tag;
  const logo = input.logo === undefined ? roster[position]?.logo : input.logo;
  const logoScale = input.logoScale ?? roster[position]?.logoScale ?? 100;
  if (!Number.isInteger(logoScale) || logoScale < 25 || logoScale > 200) {
    throw new Error('チームロゴの表示倍率は25〜200%で指定してください。');
  }
  if (logo) {
    team.logo = logo;
    team.logoScale = logoScale;
  }
  if (position < 0) return [...roster, team];
  return roster.map((entry, index) => index === position ? team : entry);
}

function readRoster(filename, fallback) {
  try {
    const saved = JSON.parse(readFileSync(filename, 'utf8'));
    if (!Array.isArray(saved)) throw new Error('保存された名簿の形式が不正です。');
    return saved.reduce((entries, team) => {
      const added = upsertTeam(entries, { ...team, editing: null });
      if (/^#[0-9a-f]{6}$/i.test(team.color)) added.at(-1).color = team.color;
      return added;
    }, []);
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

function writeLocalJson(filename, data) {
  mkdirSync(path.dirname(filename), { recursive: true });
  const temporary = `${filename}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  renameSync(temporary, filename);
}

module.exports = { upsertTeam, readRoster, writeLocalJson };
