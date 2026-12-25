// Bind pose shared by the bake tool and the runtime rig. Metres, y up, facing -z, soles at y = 0.
export const BONES = [
  'hips', 'spine', 'chest', 'head',
  'armL', 'foreL', 'handL', 'armR', 'foreR', 'handR',
  'thighL', 'shinL', 'bootL', 'thighR', 'shinR', 'bootR',
];
export const BIND = {
  hips: [0, 0.95, 0], spine: [0, 1.10, 0.005], chest: [0, 1.28, 0.01], head: [0, 1.555, 0],
  armL: [-0.185, 1.425, 0.01], foreL: [-0.352, 1.188, 0.01], handL: [-0.502, 0.976, 0.01],
  armR: [0.185, 1.425, 0.01], foreR: [0.352, 1.188, 0.01], handR: [0.502, 0.976, 0.01],
  thighL: [-0.105, 0.92, 0], shinL: [-0.115, 0.515, -0.01], bootL: [-0.12, 0.125, 0.02],
  thighR: [0.105, 0.92, 0], shinR: [0.115, 0.515, -0.01], bootR: [0.12, 0.125, 0.02],
};
export const PART = { jacket: 0, pants: 1, glove: 2, helmet: 3, frame: 4, lens: 5, buff: 6, boot: 7, pack: 8 };
