export type MaterialKind = 'film' | 'clay';

/** Look of a lantern's coloured core. */
export interface CoreMaterial {
  color: string; emissiveColor: string; emissive: number;
  roughness: number; metalness: number; clearcoat: number;
  iridescence: number; sheen: number; sheenColor: string; envMapIntensity: number;
}

/** Soft-body feel. kc is the surface-tension stiffness at the finest mesh. */
export interface Physics { k: number; c: number; kc: number; inertia: number; hover: number; }

export interface Palette {
  bg: string; ui: string; dim: string; line: string; shadow: string;
  kind: MaterialKind;
  /** The core's look, for a lantern; a soap bubble has none. */
  mat?: CoreMaterial;
}

export const PHYS: Record<MaterialKind, Physics> = {
  film: { k:200, c:2.9, kc:110000, inertia:.24, hover:1 },
  clay: { k:170, c:3.4, kc:80000,  inertia:.24, hover:.9 }
};
/** Light or dark: a pale ground with dark text, or a deep ground with light text. */
export type Mode = 'light' | 'dark';

/** A ground and its text: the text at full strength, dimmed, and as a hairline. */
const clear = (bg: string, ui: string, dim: string, line: string): Palette => ({ bg, ui, dim, line, shadow: 'rgba(0,0,0,0)', kind: 'film' });

/** The Clear look: one plain ground and black (or white) type. The only colour is in the soap film. */
export const CLEAR_PALETTES: Record<Mode, readonly Palette[]> = {
  light: [clear('#FFFFFF', '#16181D', '#5B5F69', 'rgba(22,24,29,.16)')],
  dark: [clear('#101216', '#F3F4F7', '#A9AEB9', 'rgba(243,244,247,.2)')]
};

/** The first bubble's palette, before a style and mode are applied. */
export const PALETTES: readonly Palette[] = CLEAR_PALETTES.light;
