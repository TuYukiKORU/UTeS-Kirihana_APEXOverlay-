const placementPoints = [12, 9, 7, 5, 4, 3, 3, 2, 2, 2, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0];
const threshold = 50;
const score = points => Math.round(points * 10000) / 10000;
const teamId = team => team.key ?? team.id;

function compareRecords(a, b) {
  if (a.total !== b.total) return b.total - a.total;
  for (let index = 0; index < Math.max(a.scores.length, b.scores.length); index++) {
    const difference = (b.scores[index] ?? 0) - (a.scores[index] ?? 0);
    if (difference) return difference;
  }
  return b.kills - a.kills;
}

function matchPointResults(history) {
  const records = new Map();
  return history.reduce((results, game) => {
    if (results.at(-1)?.championKey) return results;
    const number = game.matchNumber;
    const contiguous = number === results.length + 1 && (!results.length || results.at(-1).contiguous);
    const winner = game.match.find(team => team.placement === 1);
    const winnerId = winner && teamId(winner);
    const championKey = contiguous && winner && (records.get(winnerId)?.total ?? 0) >= threshold ? winnerId : null;
    for (const record of records.values()) {
      record.previousPoints = record.total;
      record.matchPoints = null;
    }
    const match = game.match.map(team => {
      if (team.absent) return team;
      const id = teamId(team);
      const record = records.get(id) ?? { scores: [], previousPoints: 0, kills: 0 };
      const positionPoints = placementPoints[team.placement - 1];
      const killPoints = team.kills;
      const basePoints = positionPoints + killPoints;
      const total = score(basePoints + (team.adjustment ?? 0));
      Object.assign(record, {
        team, total: score(record.previousPoints + total), matchPoints: total, kills: record.kills + team.kills,
      });
      record.scores.push(basePoints);
      record.scores.sort((a, b) => b - a);
      records.set(id, record);
      return { ...team, positionPoints, killPoints, total, previousPoints: record.previousPoints,
        matchPoint: contiguous && record.total >= threshold, matchPointAtStart: contiguous && record.previousPoints >= threshold };
    });
    const ranked = [...records.values()].sort((a, b) =>
      Number(championKey === teamId(b.team)) - Number(championKey === teamId(a.team)) || compareRecords(a, b));
    let rank = 0;
    const series = ranked.map((record, index) => {
      const { team, total, previousPoints, matchPoints } = record;
      const champion = championKey === teamId(team);
      const previous = ranked[index - 1];
      if (!previous || championKey === teamId(previous.team) || compareRecords(previous, record)) rank = index + 1;
      return { key: team.key, id: team.id, name: team.name, school: team.school, color: team.color, players: team.players,
        positionPoints: matchPoints == null ? null : placementPoints[team.placement - 1],
        kills: matchPoints == null ? null : team.kills,
        rank, previousPoints, matchPoints, total, champion, matchPoint: contiguous && total >= threshold,
        matchPointAtStart: contiguous && previousPoints >= threshold };
    });
    const sorted = [...match].sort((a, b) => Number(!!a.absent) - Number(!!b.absent)
      || b.total - a.total || (a.placement ?? 21) - (b.placement ?? 21));
    let matchRank;
    sorted.forEach((team, index) => {
      if (team.absent) return;
      if (!index || team.total !== sorted[index - 1].total) matchRank = index + 1;
      team.rank = matchRank;
    });
    results.push({ ...game, match: sorted, winner: match.find(team => team.placement === 1), series, killPoint: 1,
      championKey, contiguous, matchPointThreshold: threshold });
    return results;
  }, []);
}

module.exports = { matchPointResults, placementPoints, threshold };
