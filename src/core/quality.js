// Visual tiers. `scale` is render resolution relative to the output; `maxPixels` caps output
// size so a 5K display does not cost more than the tier was tuned for.
export const TIERS = {
  low: {
    label: 'Low', order: 0, maxPixels: 1.0e6, maxRatio: 1.25, scale: 1, msaa: 0,
    taa: false, ao: false, bloom: false, motionBlur: false, shafts: false,
    shadow: { cascades: 1, size: 1024, far: 75 }, trail: 512, particles: 6000, snowflakes: 1200,
    terrainLevels: [64, 32, 16, 8], terrainRanges: [60, 150, 360], viewAhead: 620,
    treeNear: 26, treeMid: 80, treeFar: 560, backdrop: 192, snowDetail: 1,
  },
  medium: {
    label: 'Medium', order: 1, maxPixels: 2.0e6, maxRatio: 1.6, scale: 1, msaa: 4,
    taa: false, ao: false, bloom: true, motionBlur: false, shafts: true,
    shadow: { cascades: 2, size: 1024, far: 120 }, trail: 1024, particles: 16000, snowflakes: 3000,
    terrainLevels: [64, 32, 16, 8], terrainRanges: [90, 200, 440], viewAhead: 860,
    treeNear: 40, treeMid: 120, treeFar: 760, backdrop: 256, snowDetail: 2,
  },
  high: {
    label: 'High', order: 2, maxPixels: 3.7e6, maxRatio: 2, scale: 0.75, msaa: 0,
    taa: true, ao: true, bloom: true, motionBlur: false, shafts: true,
    shadow: { cascades: 3, size: 2048, far: 170 }, trail: 1024, particles: 32000, snowflakes: 6000,
    terrainLevels: [128, 64, 32, 16, 8], terrainRanges: [58, 130, 290, 600], viewAhead: 1000,
    treeNear: 60, treeMid: 170, treeFar: 960, backdrop: 384, snowDetail: 2,
  },
  ultra: {
    label: 'Ultra', order: 3, maxPixels: 8.3e6, maxRatio: 2, scale: 0.85, msaa: 0,
    taa: true, ao: true, bloom: true, motionBlur: true, shafts: true,
    shadow: { cascades: 3, size: 2048, far: 210 }, trail: 2048, particles: 65536, snowflakes: 12000,
    terrainLevels: [128, 64, 32, 16, 8], terrainRanges: [80, 170, 360, 720], viewAhead: 1150,
    treeNear: 70, treeMid: 210, treeFar: 1100, backdrop: 512, snowDetail: 2,
  },
};
export const TIER_NAMES = ['low', 'medium', 'high', 'ultra'];

// iPad Pro panels that only shipped with an M4 or later, in physical pixels, long side first.
const M4_IPADS = ['2752x2064', '2420x1668'];

// First guess from what the browser tells us; the frame-time governor corrects it later.
// Safari never reports more than 8 cores on a Mac, so 8 has to be enough for the top tier, and
// core counts are not used at all on phones and tablets.
export function detectTier(isWebGPU) {
  const mobile = matchMedia('(pointer: coarse)').matches;
  const cores = navigator.hardwareConcurrency || 4;
  const sides = [screen.width, screen.height].map((v) => Math.round(v * devicePixelRatio)).sort((x, y) => y - x);
  if (!isWebGPU) return mobile ? 'low' : cores >= 8 ? 'high' : 'medium';
  if (mobile) return M4_IPADS.includes(sides.join('x')) ? 'ultra' : sides[0] * sides[1] > 3.7e6 && Math.min(screen.width, screen.height) >= 768 ? 'high' : 'medium';
  return cores >= 8 ? 'ultra' : 'medium';
}
