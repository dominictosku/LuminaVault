import * as THREE from 'three';

function disposeMaterial(mat: THREE.Material, disposedTextures: Set<THREE.Texture>) {
  const m = mat as unknown as Record<string, unknown>;
  for (const key of [
    'map',
    'lightMap',
    'bumpMap',
    'normalMap',
    'specularMap',
    'envMap',
    'alphaMap',
    'aoMap',
    'emissiveMap',
    'roughnessMap',
    'metalnessMap',
  ]) {
    const tex = m[key];
    if (tex instanceof THREE.Texture && !disposedTextures.has(tex)) {
      disposedTextures.add(tex);
      tex.dispose();
    }
  }
  mat.dispose();
}

/**
 * Recursively disposes GPU geometries, materials, and textures under `root`.
 * Skips subtrees marked with `userData['sharedAssets']` (clones of session-cached glTF
 * prototypes) and deduplicates shared materials/geometries/textures.
 */
export function disposeObject3D(root: THREE.Object3D) {
  const disposedGeometries = new Set<THREE.BufferGeometry>();
  const disposedMaterials = new Set<THREE.Material>();
  const disposedTextures = new Set<THREE.Texture>();

  const walk = (obj: THREE.Object3D) => {
    if (obj.userData['sharedAssets']) return;

    const mesh = obj as THREE.Mesh | THREE.LineSegments | THREE.Points | THREE.Sprite;
    if (
      'geometry' in mesh &&
      mesh.geometry instanceof THREE.BufferGeometry &&
      !disposedGeometries.has(mesh.geometry)
    ) {
      disposedGeometries.add(mesh.geometry);
      mesh.geometry.dispose();
    }
    if ('material' in mesh && mesh.material) {
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of mats) {
        if (!disposedMaterials.has(mat)) {
          disposedMaterials.add(mat);
          disposeMaterial(mat, disposedTextures);
        }
      }
    }

    for (const child of obj.children) walk(child);
  };

  walk(root);
}

export function makeLabelSprite(text: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.font = 'bold 64px ui-sans-serif, system-ui, sans-serif';
  ctx.fillStyle = 'rgba(255,255,255,0.95)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = '#a78bfa';
  ctx.shadowBlur = 18;
  ctx.fillText(text, 256, 64);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false });
  const s = new THREE.Sprite(mat);
  s.scale.set(2.4, 0.6, 1);
  return s;
}
