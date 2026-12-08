const { placementPoints, threshold } = require('./match-point.cjs');

const nameKey = value => typeof value === 'string' ? value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase() : '';
const stableName = name => /^(?:team|squad|部隊|チーム)\s*\d+$/i.test(name) ? '' : nameKey(name);
const slotOf = player => {
  const slot = Number(player?.teamId);
  return Number.isInteger(slot) && slot >= 2 && slot <= 21 ? slot : null;
};
const category = event => nameKey(event.category || event.eventType).replace(/[^a-z]/g, '');

function createLiveApi() {
  let connected = false;
  let error = '';
  let round;
  let lastIdentity;

  function reset() { round = null; }

  function register(player) {
    const slot = slotOf(player);
    if (!slot) return null;
    const team = round.teams.get(slot) ?? { slot, name: '', players: new Map(), placement: null };
    const name = typeof player.teamName === 'string' ? player.teamName.trim().slice(0, 80) : '';
    if (name && (!team.name || stableName(name))) team.name = name;
    const playerKey = nameKey(player.name) || nameKey(player.nucleusHash);
    if (playerKey && !team.players.has(playerKey)) team.players.set(playerKey, 0);
    round.teams.set(slot, team);
    return team;
  }

  function message(data, type) {
    if (type !== 1) {
      if (error) return false;
      error = 'LiveAPIのJSON出力を有効にしてください。';
      return true;
    }
    let event;
    try { event = JSON.parse(data.toString('utf8')); } catch { return false; }
    if (!event || typeof event !== 'object') return false;
    const kind = category(event);
    if (kind === 'matchsetup') {
      const identity = JSON.stringify([event.serverId ?? event.serverID ?? '', event.timestamp ?? '', event.map ?? '']);
      if (lastIdentity === identity) return false;
      lastIdentity = identity;
      round = { identity, map: String(event.map ?? '').slice(0, 80), timestamp: Number(event.timestamp) || 0,
        teams: new Map(), bindings: new Map(), observed: null, ended: false, teamCount: null, eliminations: 0 };
      error = '';
      return true;
    }
    if (!round || round.ended || (Number(event.timestamp) && Number(event.timestamp) < round.timestamp)) return false;
    switch (kind) {
      case 'observerswitched':
        round.observed = register(event.target)?.slot ?? null;
        for (const player of Array.isArray(event.targetTeam) ? event.targetTeam : []) register(player);
        return true;
      case 'characterselected':
      case 'playerconnected':
        return !!register(event.player);
      case 'playerstatchanged': {
        if (nameKey(event.statName) !== 'kills') return false;
        const team = register(event.player);
        const player = nameKey(event.player?.name) || nameKey(event.player?.nucleusHash);
        const kills = Number(event.newValue);
        if (!team || !player || !Number.isSafeInteger(kills) || kills < 0) return false;
        team.players.set(player, kills);
        return true;
      }
      case 'squadeliminated': {
        const placement = Number(event.placement);
        const players = event.players ?? event.squad ?? event.sqaud;
        const teams = new Set((Array.isArray(players) ? players : []).map(register).filter(Boolean));
        if (teams.size !== 1) return false;
        const [team] = teams;
        if (team.eliminationIndex == null) team.eliminationIndex = round.eliminations++;
        if (Number.isInteger(placement) && placement >= 2 && placement <= 20) {
          team.placement = placement;
          if (!round.teamCount) round.teamCount = placement + team.eliminationIndex;
        }
        return true;
      }
      case 'matchstateend': {
        const winners = event.winners ?? event.winner;
        for (const player of Array.isArray(winners) ? winners : []) {
          const team = register(player);
          if (team) team.placement = 1;
        }
        round.ended = true;
        return true;
      }
      default:
        return false;
    }
  }

  function candidates(roster, bindings) {
    const teams = [...(round?.teams.values() ?? [])].map(team => {
      const key = stableName(team.name);
      const matches = key ? roster.filter(entry => [entry.id, entry.name].some(value => nameKey(value) === key)) : [];
      const explicit = round.bindings.has(team.slot) || (key && Object.hasOwn(bindings, key));
      const id = round.bindings.has(team.slot) ? round.bindings.get(team.slot)
        : key && Object.hasOwn(bindings, key) ? bindings[key] : matches.length === 1 ? matches[0].id : null;
      return { team, key, explicit, entry: roster.find(item => item.id === id) };
    });
    return teams.map(row => {
      if (row.entry && teams.some(other => other !== row && other.entry?.id === row.entry.id
        && (other.explicit || !row.explicit))) return { ...row, entry: null };
      return row;
    });
  }

  return {
    get connected() { return connected; },
    connect() { connected = true; error = ''; lastIdentity = null; reset(); },
    disconnect() { connected = false; reset(); },
    reset,
    message,
    bind(action, roster, bindings) {
      const slot = Number(action.slot);
      if (!round || round.identity !== action.round || !round.teams.has(slot)) throw new Error('試合が変わりました。LiveAPIのチームを選び直してください。');
      const id = action.team || null;
      if (id && !roster.some(team => team.id === id)) throw new Error('出場名簿のチームを選んでください。');
      if (id && candidates(roster, bindings).some(row => row.team.slot !== slot && row.explicit && row.entry?.id === id)) {
        throw new Error('このチームは別のLiveAPI部隊に割り当て済みです。');
      }
      const key = stableName(round.teams.get(slot).name);
      if (key && [...round.teams.values()].filter(team => stableName(team.name) === key).length === 1) {
        return { bindings: { ...bindings, [key]: id }, apply: () => round.bindings.delete(slot) };
      }
      return { bindings, apply: () => round.bindings.set(slot, id) };
    },
    view(roster, bindings, previous, expected, enabled, scoreMode = 'series') {
      const info = { connected, error, enabled, round: round?.identity ?? null, map: round?.map ?? '', ended: !!round?.ended };
      if (!round) return { ...info, teams: [], observed: null };
      const entryRows = candidates(roster, bindings);
      const count = expected || round.teamCount;
      const remaining = count == null ? null : Math.max(0, count - round.eliminations);
      const complete = count !== null && entryRows.length === count && (!expected || !round.teamCount || expected === round.teamCount)
        && (scoreMode === 'match' || !previous.length || entryRows.every(({ entry }) => entry));
      const scores = new Map(previous.map(row => [row.id, row.total]));
      const teams = entryRows.map(({ team, entry, explicit }) => {
        const kills = [...team.players.values()].reduce((total, value) => total + value, 0);
        const previousPoints = scores.get(entry?.id) ?? 0;
        const inferredPlacement = team.eliminationIndex != null && count != null ? count - team.eliminationIndex : null;
        const placement = team.placement ?? (inferredPlacement >= 2 ? inferredPlacement : null);
        const position = placement ?? (remaining > 0 ? remaining : null);
        const positionScore = position == null ? null : placementPoints[position - 1];
        const hasPrevious = scoreMode === 'match' || !previous.length || !!entry;
        return { slot: team.slot, externalName: team.name, id: entry?.id ?? null, name: entry?.name ?? (team.name || `部隊 ${team.slot - 1}`),
          color: entry?.color, kills, placement, positionPoints: positionScore, explicit: !!explicit,
          total: positionScore == null || !hasPrevious ? null : kills + positionScore + (scoreMode === 'series' ? previousPoints : 0),
          matchPoint: enabled && previousPoints >= threshold, rank: null };
      });
      if (complete) {
        teams.sort((a, b) => b.total - a.total || a.slot - b.slot);
        teams.forEach((team, index) => { team.rank = index && team.total === teams[index - 1].total ? teams[index - 1].rank : index + 1; });
      }
      return { ...info, teams, remaining, observed: round.ended ? null : teams.find(team => team.slot === round.observed) ?? null };
    },
  };
}

module.exports = { createLiveApi };
