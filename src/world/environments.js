// Time-of-day and weather presets. Colours are linear RGB; light values are in arbitrary
// units that the exposure in each preset maps to screen.
//
// azimuth is measured from straight downhill (-z), positive to the right.

export const ENVIRONMENTS = {
  dawn: {
    label: 'Dawn', azimuth: -38, elevation: 13,
    sun: [1.0, 0.62, 0.36], sunPower: 4.3,
    zenith: [0.10, 0.22, 0.47], mid: [0.42, 0.50, 0.70], horizon: [0.95, 0.66, 0.52], sunHorizon: [1.55, 0.78, 0.36],
    ambient: [0.36, 0.48, 0.80], ambientPower: 1.35, bounce: [0.55, 0.42, 0.44],
    glow: 0.85, disc: 26, fog: 0.00024, fogFloor: 0.00, cloud: 0.42, cloudSea: 1, stars: 0, aurora: 0,
    snowfall: 0.05, exposure: 0.92, saturation: 1.08, contrast: 1.05, tint: [1.02, 0.99, 1.0], shadowTint: [0.95, 0.98, 1.08],
    lamp: 0, theme: 'day', music: 'dawn', wind: 0.35,
  },
  bluebird: {
    label: 'Midday', azimuth: 52, elevation: 38,
    sun: [1.0, 0.93, 0.82], sunPower: 3.9,
    zenith: [0.035, 0.13, 0.42], mid: [0.12, 0.32, 0.78], horizon: [0.42, 0.62, 0.90], sunHorizon: [0.62, 0.72, 0.88],
    ambient: [0.34, 0.54, 0.95], ambientPower: 0.95, bounce: [0.50, 0.56, 0.66],
    glow: 0.4, disc: 40, fog: 0.00026, fogFloor: 0, cloud: 0.30, cloudSea: 0.75, stars: 0, aurora: 0,
    snowfall: 0.02, exposure: 0.80, saturation: 1.10, contrast: 1.07, tint: [1.0, 1.0, 1.0], shadowTint: [0.96, 0.99, 1.06],
    lamp: 0, theme: 'day', music: 'bluebird', wind: 0.25,
  },
  storm: {
    label: 'Snowstorm', azimuth: -20, elevation: 44,
    sun: [0.86, 0.92, 1.0], sunPower: 0.75,
    zenith: [0.33, 0.39, 0.47], mid: [0.44, 0.50, 0.58], horizon: [0.60, 0.66, 0.73], sunHorizon: [0.70, 0.74, 0.79],
    ambient: [0.66, 0.76, 0.92], ambientPower: 2.0, bounce: [0.52, 0.57, 0.65],
    glow: 0.18, disc: 0, fog: 0.0050, fogFloor: 0.0, cloud: 0.95, cloudSea: 0, stars: 0, aurora: 0,
    snowfall: 1, exposure: 0.86, saturation: 0.92, contrast: 1.04, tint: [0.98, 1.0, 1.03], shadowTint: [0.96, 1.0, 1.06],
    lamp: 0, theme: 'day', music: 'storm', wind: 1,
  },
  sunset: {
    label: 'Sunset', azimuth: 74, elevation: 10,
    sun: [1.0, 0.43, 0.20], sunPower: 4.6,
    zenith: [0.085, 0.10, 0.34], mid: [0.46, 0.27, 0.52], horizon: [1.05, 0.45, 0.36], sunHorizon: [1.9, 0.66, 0.20],
    ambient: [0.36, 0.38, 0.78], ambientPower: 1.35, bounce: [0.62, 0.34, 0.42],
    glow: 1.0, disc: 24, fog: 0.00026, fogFloor: 0, cloud: 0.55, cloudSea: 1, stars: 0.15, aurora: 0,
    snowfall: 0.06, exposure: 0.95, saturation: 1.08, contrast: 1.06, tint: [1.02, 0.98, 1.0], shadowTint: [0.97, 0.95, 1.09],
    lamp: 0, theme: 'day', music: 'sunset', wind: 0.45,
  },
  night: {
    label: 'Night', azimuth: -46, elevation: 34,
    sun: [0.52, 0.70, 1.0], sunPower: 0.95,
    zenith: [0.006, 0.013, 0.040], mid: [0.014, 0.034, 0.082], horizon: [0.040, 0.082, 0.140], sunHorizon: [0.05, 0.095, 0.155],
    ambient: [0.20, 0.40, 0.62], ambientPower: 0.36, bounce: [0.05, 0.08, 0.13],
    glow: 0.05, disc: 5, fog: 0.00050, fogFloor: 0, cloud: 0.10, cloudSea: 0.6, stars: 1, aurora: 1,
    snowfall: 0.05, exposure: 1.30, saturation: 1.05, contrast: 1.06, tint: [0.98, 1.0, 1.03], shadowTint: [0.95, 1.0, 1.06],
    lamp: 1, theme: 'night', music: 'night', wind: 0.3,
  },
};

export function sunVector(env) {
  const a = (env.azimuth * Math.PI) / 180, e = (env.elevation * Math.PI) / 180;
  return { x: Math.sin(a) * Math.cos(e), y: Math.sin(e), z: -Math.cos(a) * Math.cos(e) };
}
