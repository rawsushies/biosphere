import { Color } from 'three';

/** Naturalistic biome colours (linear-ish sRGB hex). Index = Biome enum. */
export const BIOME_COLORS = [
  0x1d3a4a, // deep water
  0x2f5d68, // shallow water
  0xb3a57c, // shore
  0xc2a169, // desert
  0x7d9550, // grassland
  0x46663a, // forest
  0x4f6a52, // wetland
  0x9aa59a, // tundra
  0x7a7268, // rock
  0xe8ecef, // snow
];

export type OverlayMode = 'natural' | 'temperature' | 'moisture' | 'nutrients' | 'detritus' | 'density' | 'biome';

export const OVERLAYS: { id: OverlayMode; label: string; legend: [string, string]; unit: string }[] = [
  { id: 'natural', label: 'Natural', legend: ['', ''], unit: '' },
  { id: 'biome', label: 'Biomes', legend: ['', ''], unit: '' },
  { id: 'temperature', label: 'Temperature', legend: ['−10 °C', '40 °C'], unit: '°C' },
  { id: 'moisture', label: 'Soil moisture', legend: ['dry', 'saturated'], unit: '' },
  { id: 'nutrients', label: 'Soil nutrients', legend: ['depleted', 'rich'], unit: '' },
  { id: 'density', label: 'Animal density', legend: ['none', 'dense'], unit: '' },
];

const tmp = new Color();

/** Sample a multi-stop ramp at t ∈ [0,1] into `out`. */
export function ramp(stops: number[], t: number, out: Color): Color {
  const x = Math.min(0.9999, Math.max(0, t)) * (stops.length - 1);
  const i = Math.floor(x);
  out.setHex(stops[i]);
  tmp.setHex(stops[i + 1]);
  return out.lerp(tmp, x - i);
}

export const RAMP_TEMPERATURE = [0x2b4c8c, 0x4f86b0, 0x9cc3b4, 0xe6d690, 0xdf8f4a, 0xb03a2e];
export const RAMP_MOISTURE = [0x8a6a3c, 0xbfa36a, 0x9fb784, 0x4f8f7c, 0x2c5f86];
export const RAMP_NUTRIENTS = [0x5a4632, 0x8c6e43, 0xa6a24f, 0x5f9a45, 0x2f7a3a];
export const RAMP_DENSITY = [0x2a2f2a, 0x4a5e3a, 0xb3a24a, 0xe07a3a, 0xf2ead0];

/** Organism body colour from genes. Camouflage desaturates toward earth tones. */
export function organismColor(kind: number, hue: number, camouflage: number, aggression: number, energy: number, out: Color): Color {
  if (kind === 0) {
    const h = 0.17 + 0.2 * hue;
    out.setHSL(h, 0.42 + 0.15 * (1 - camouflage), 0.2 + 0.16 * Math.min(1, energy));
    return out;
  }
  if (kind === 1) {
    out.setHSL(hue, 0.55 * (1 - 0.75 * camouflage), 0.5 - 0.12 * camouflage);
  } else {
    out.setHSL((0.97 + 0.1 * hue) % 1, 0.65 * (1 - 0.6 * camouflage) + 0.15 * aggression, 0.42 - 0.08 * camouflage);
  }
  return out;
}

export function speciesColorCss(kind: number, hue: number): string {
  if (kind === 0) return `hsl(${((0.17 + 0.2 * hue) * 360).toFixed(0)} 45% 42%)`;
  if (kind === 1) return `hsl(${(hue * 360).toFixed(0)} 52% 58%)`;
  return `hsl(${(((0.97 + 0.1 * hue) % 1) * 360).toFixed(0)} 62% 56%)`;
}
