const { sampleRoster } = require('./match.cjs');
const { placementPoints } = require('./match-point.cjs');

// Entries are ordered by placement. Each value is a team ID followed by its kills.
const rounds = [
  ['World’s Edge', 'VOLT:6 KITE:5 NOVA:5 RIFT:4 ORCA:4 PULSE:3 FROST:3 LUMA:3 AXIS:2 LYNX:2 EMBER:1 HALO:2 DRIFT:2 MOSS:1 ORBIT:1 HUSH:1 TIDE:1 REED:0 DUSK:0 SABLE:0'],
  ['Storm Point', 'KITE:7 RIFT:6 ORCA:5 LUMA:4 NOVA:5 FROST:3 VOLT:4 AXIS:2 PULSE:2 DRIFT:2 LYNX:1 EMBER:2 MOSS:2 ORBIT:1 SABLE:1 HALO:1 HUSH:1 REED:0 DUSK:0 TIDE:0'],
  ['Olympus', 'ORCA:8 NOVA:6 FROST:5 KITE:5 RIFT:4 VOLT:3 LYNX:3 LUMA:2 EMBER:3 PULSE:2 MOSS:3 HALO:1 AXIS:1 SABLE:1 DRIFT:1 HUSH:1 REED:1 ORBIT:0 TIDE:0 DUSK:0'],
  ['E-District', 'FROST:7 LUMA:6 RIFT:5 VOLT:4 PULSE:4 AXIS:3 NOVA:4 KITE:4 MOSS:3 ORCA:2 DRIFT:2 EMBER:2 ORBIT:1 LYNX:1 TIDE:1 DUSK:1 HALO:1 HUSH:0 SABLE:0 REED:0'],
  ['Broken Moon', 'RIFT:7 VOLT:5 PULSE:6 NOVA:5 ORCA:4 KITE:3 FROST:4 LYNX:3 LUMA:2 DRIFT:2 HALO:2 AXIS:2 EMBER:2 ORBIT:1 MOSS:1 HUSH:1 SABLE:1 DUSK:0 REED:0 TIDE:0'],
  ['Kings Canyon', 'NOVA:8 ORCA:6 VOLT:3 RIFT:5 LUMA:5 FROST:4 KITE:2 AXIS:3 PULSE:3 LYNX:2 ORBIT:2 DRIFT:2 MOSS:1 HALO:1 EMBER:2 REED:1 DUSK:1 SABLE:1 HUSH:0 TIDE:0'],
];

function sampleResults() {
  const entries = sampleRoster().map(({ id }) => ({ key: id.toLowerCase(), name: id }));
  const teams = new Map(entries.map(team => [team.name, team]));
  const matches = rounds.map(([map, placements], index) => ({
    number: index + 1,
    map,
    rows: placements.split(' ').map((result, place) => {
      const [id, kills] = result.split(':');
      return { ...teams.get(id), placement: place + 1, kills: Number(kills) };
    }),
  }));
  return { id: 'sample-six-matches', title: 'Apex 学生大会デモ', canonical: '', killPoint: 1,
    placementPoints: Object.fromEntries(placementPoints.map((points, index) => [index + 1, points])), entries, matches };
}

module.exports = { sampleResults };
