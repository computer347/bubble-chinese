import * as THREE from 'three';
import type { CoreMaterial } from '../content/palettes';

/** A translucent shell that can fade out: a lantern's paper shade. */
export interface FilmMaterial extends THREE.MeshPhysicalMaterial {
  userData: { fade: { value: number } };
}

export function applyCore(mat: THREE.MeshPhysicalMaterial, m: CoreMaterial): void {
  mat.color.set(m.color);
  mat.emissive.set(m.emissiveColor);
  mat.emissiveIntensity = m.emissive;
  mat.roughness = m.roughness;
  mat.metalness = m.metalness;
  mat.clearcoat = m.clearcoat;
  mat.iridescence = m.iridescence;
  mat.sheen = m.sheen;
  mat.sheenColor.set(m.sheenColor);
  mat.envMapIntensity = m.envMapIntensity;
}
