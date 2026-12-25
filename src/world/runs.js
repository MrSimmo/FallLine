// Run definitions. Pure data, shared with the terrain worker (no three import).
//
// A run is a list of [section type, length in metres]. Section types are blended into each
// other by Course. `env` names a preset in src/world/environments.js.

export const RUNS = [
  {
    id: 'first-light', name: 'First Light', grade: 'green', number: 1, env: 'dawn', seed: 1107, lift: 1,
    blurb: 'Wide corduroy above a sea of cloud. Learn to carve here.',
    sections: [['cruise', 220], ['cruise', 200], ['shelf', 240], ['rollers', 220], ['cruise', 180], ['glade', 200], ['ridge', 260], ['cruise', 240]],
    gateSpacing: 82, kickers: [430, 760, 1010, 1420], medals: [98, 85, 78],
  },
  {
    id: 'bluebird', name: 'Bluebird', grade: 'blue', number: 2, env: 'bluebird', seed: 2291, lift: -1,
    blurb: 'Hard sun, soft snow and more jumps than sense.',
    sections: [['cruise', 180], ['rollers', 260], ['steep', 200], ['bowl', 280], ['rollers', 240], ['shelf', 240], ['steep', 180], ['rollers', 240], ['cruise', 240]],
    gateSpacing: 84, kickers: [260, 520, 800, 1040, 1290, 1560, 1830], medals: [114, 99, 91],
  },
  {
    id: 'whiteout', name: 'Whiteout', grade: 'blue', number: 3, env: 'storm', seed: 4418,
    blurb: 'Storm day in the trees. Trust the markers.',
    sections: [['cruise', 180], ['glade', 280], ['chute', 200], ['glade', 260], ['moguls', 160], ['rollers', 220], ['glade', 280], ['steep', 180], ['cruise', 260]],
    gateSpacing: 78, kickers: [420, 1000, 1330, 1820], medals: [116, 101, 92],
  },
  {
    id: 'alpenglow', name: 'Alpenglow', grade: 'red', number: 4, env: 'sunset', seed: 7703,
    blurb: 'The last lift up, then the ridge home as the peaks turn pink.',
    sections: [['ridge', 260], ['steep', 220], ['chute', 220], ['bowl', 280], ['ridge', 280], ['rollers', 200], ['steep', 260], ['shelf', 260], ['chute', 180], ['cruise', 260]],
    gateSpacing: 86, kickers: [330, 760, 1080, 1320, 1620, 2010], medals: [125, 108, 99],
  },
  {
    id: 'polaris', name: 'Polaris', grade: 'black', number: 5, env: 'night', seed: 9151, lift: 1,
    blurb: 'Headlamp on. Steep, dark, and lit from above.',
    sections: [['cruise', 160], ['steep', 260], ['glade', 240], ['chute', 240], ['moguls', 180], ['steep', 280], ['ridge', 280], ['rollers', 240], ['chute', 220], ['steep', 240], ['cruise', 260]],
    gateSpacing: 82, kickers: [300, 610, 1240, 1500, 1790, 2050, 2280], medals: [136, 118, 108],
  },
];

export const ENDLESS = {
  avalanche: { id: 'avalanche', name: 'Avalanche', env: 'bluebird', seed: 5150, endless: true, kickerEvery: 210 },
  free: { id: 'free', name: 'Free ride', env: 'dawn', seed: 8080, endless: true, kickerEvery: 240 },
};

export const RUN_BY_ID = Object.fromEntries(RUNS.map((r) => [r.id, r]));
export const runLength = (r) => r.sections.reduce((a, s) => a + s[1], 0);

// sideL / sideR: slope the ground tends to beyond the piste edge. Positive rises (a valley wall),
// negative falls away (a drop with a view).
export const SECTIONS = {
  cruise:  { slope: 0.31, width: 25, sideL: 0.34, sideR: 0.26, forest: 0.85, glade: 0, mogul: 0, rock: 0.05, groom: 1, roll: 0.25 },
  rollers: { slope: 0.35, width: 24, sideL: 0.30, sideR: 0.38, forest: 0.6, glade: 0, mogul: 0, rock: 0.1, groom: 1, roll: 0.95 },
  steep:   { slope: 0.50, width: 23, sideL: 0.45, sideR: 0.40, forest: 0.55, glade: 0, mogul: 0, rock: 0.35, groom: 0.9, roll: 0.35 },
  shelf:   { slope: 0.34, width: 20, sideL: 0.85, sideR: -0.62, forest: 0.4, glade: 0, mogul: 0, rock: 0.55, groom: 1, roll: 0.28 },
  ridge:   { slope: 0.32, width: 18, sideL: -0.55, sideR: -0.60, forest: 0.06, glade: 0, mogul: 0, rock: 0.3, groom: 0.75, roll: 0.38 },
  glade:   { slope: 0.34, width: 32, sideL: 0.30, sideR: 0.32, forest: 1, glade: 1, mogul: 0.15, rock: 0.1, groom: 0.05, roll: 0.32 },
  chute:   { slope: 0.47, width: 13, sideL: 1.25, sideR: 1.2, forest: 0.12, glade: 0, mogul: 0, rock: 1, groom: 0.35, roll: 0.3 },
  bowl:    { slope: 0.43, width: 44, sideL: 0.55, sideR: 0.5, forest: 0.12, glade: 0, mogul: 0, rock: 0.4, groom: 0, roll: 0.5 },
  moguls:  { slope: 0.40, width: 24, sideL: 0.36, sideR: 0.36, forest: 0.7, glade: 0, mogul: 1, rock: 0.15, groom: 0, roll: 0.1 },
};
