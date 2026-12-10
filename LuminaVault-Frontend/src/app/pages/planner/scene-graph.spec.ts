import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { SceneNode, findFurnitureIdInAncestors, findItemInAncestors } from './scene-graph';
import { disposeObject3D } from './scene';

function node(userData: Record<string, unknown>, parent: SceneNode | null = null): SceneNode {
  return { userData, parent };
}

describe('findFurnitureIdInAncestors', () => {
  it('returns the id when it sits on the node itself', () => {
    expect(findFurnitureIdInAncestors(node({ furnitureId: 7 }))).toBe(7);
  });

  it('walks up to the nearest ancestor that carries the id (glTF subtree → group)', () => {
    const root = node({ furnitureId: 12 });
    const mid = node({}, root);
    const leaf = node({}, mid);
    expect(findFurnitureIdInAncestors(leaf)).toBe(12);
  });

  it('skips non-numeric ids and keeps walking up', () => {
    const root = node({ furnitureId: 3 });
    const leaf = node({ furnitureId: 'not-a-number' }, root);
    expect(findFurnitureIdInAncestors(leaf)).toBe(3);
  });

  it('returns null when nothing in the chain is tagged', () => {
    expect(findFurnitureIdInAncestors(node({}, node({})))).toBeNull();
    expect(findFurnitureIdInAncestors(null)).toBeNull();
  });
});

describe('findItemInAncestors', () => {
  it('returns the item object from the nearest tagged ancestor', () => {
    const item = { id: 42 } as any;
    const root = node({ item });
    const leaf = node({}, root);
    expect(findItemInAncestors(leaf)).toBe(item);
  });

  it('returns null when no ancestor carries an item', () => {
    expect(findItemInAncestors(node({ furnitureId: 1 }))).toBeNull();
    expect(findItemInAncestors(undefined)).toBeNull();
  });
});

describe('disposeObject3D', () => {
  it('disposes owned meshes once while preserving shared cached glTF prototypes', () => {
    const root = new THREE.Group();

    const ownedGeo = new THREE.BoxGeometry(1, 1, 1);
    const ownedMat = new THREE.MeshStandardMaterial();
    const ownedGeoDispose = vi.spyOn(ownedGeo, 'dispose');
    const ownedMatDispose = vi.spyOn(ownedMat, 'dispose');
    // Two walls sharing one material should only dispose that material once.
    root.add(new THREE.Mesh(ownedGeo, ownedMat));
    root.add(new THREE.Mesh(ownedGeo, ownedMat));

    const cachedProto = new THREE.Group();
    cachedProto.userData['sharedAssets'] = true;
    const cachedGeo = new THREE.BoxGeometry(1, 1, 1);
    const cachedMat = new THREE.MeshStandardMaterial();
    const cachedGeoDispose = vi.spyOn(cachedGeo, 'dispose');
    const cachedMatDispose = vi.spyOn(cachedMat, 'dispose');
    cachedProto.add(new THREE.Mesh(cachedGeo, cachedMat));

    root.add(cachedProto.clone(true));

    disposeObject3D(root);

    expect(ownedGeoDispose).toHaveBeenCalledTimes(1);
    expect(ownedMatDispose).toHaveBeenCalledTimes(1);
    expect(cachedGeoDispose).not.toHaveBeenCalled();
    expect(cachedMatDispose).not.toHaveBeenCalled();
  });
});
