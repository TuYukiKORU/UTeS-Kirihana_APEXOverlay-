const reasons = { lobby: 'サーバーエラーでロビーに参加できない', early: '第1安置収縮終了までに3チーム以上が続行不能',
  other: '故意によらないその他の続行不能' };

function replayReason(action) {
  const note = typeof action.note === 'string' ? action.note.trim() : '';
  if (!Object.hasOwn(reasons, action.reason) || note.length > 200
    || (action.reason === 'early' && (action.beforeFirstRing !== true || !Number.isInteger(action.affected)
      || action.affected < 3 || action.affected > 20))
    || (action.reason === 'other' && !note)) {
    throw new Error('再試合の理由と該当条件を確認してください。');
  }
  return { reason: action.reason, note, affected: action.reason === 'early' ? action.affected : null, at: Date.now() };
}

module.exports = { replayReason, reasons };
