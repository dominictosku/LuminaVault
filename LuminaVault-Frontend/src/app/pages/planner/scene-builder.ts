import * as THREE from 'three';
import { resolveApiUrl } from '../../core/api-base';
import { Furniture, Item, Room } from '../../core/models';
import {
  applyFurnitureId,
  BuiltFurniture,
  buildFurnitureMesh,
  fitCentered,
  fitInto,
  loadModelForKind,
  loadModelFromUrl,
  OpenTransform,
} from './furniture-models';
import { furnitureMarkerPosition, looseMarkerPosition, roomWallSpecs } from './planner-layout';
import { disposeObject3D, makeLabelSprite } from './scene-disposal';

export interface RoomMesh {
  data: Room;
  group: THREE.Group;
  floor: THREE.Mesh;
  walls: THREE.Mesh[];
  wallMat: THREE.MeshPhysicalMaterial;
  glowEdges: THREE.LineSegments;
  label: THREE.Sprite;
  looseItemMarkers: THREE.Mesh[];
}

export interface FurnitureMesh {
  data: Furniture;
  group: THREE.Group;
  modelHolder: THREE.Group;
  openables: OpenTransform[];
  itemMarkers: THREE.Mesh[];
}

export interface SceneBuildContext {
  scene: THREE.Scene;
  isStale: () => boolean;
  authToken: () => string | null;
}

export function buildRoomMesh(r: Room, looseItems: Item[], ctx: SceneBuildContext): RoomMesh {
  const g = new THREE.Group();
  g.position.set(r.x, 0, r.z);
  g.userData['kind'] = 'room';
  g.userData['roomId'] = r.id;

  const colorObj = new THREE.Color(r.color || '#7c3aed');

  const floorMat = new THREE.MeshStandardMaterial({
    color: colorObj.clone().multiplyScalar(0.35),
    roughness: 0.7,
    metalness: 0.1,
    emissive: colorObj.clone().multiplyScalar(0.1),
  });
  const floor = new THREE.Mesh(new THREE.BoxGeometry(r.width, 0.05, r.depth), floorMat);
  floor.position.set(r.width / 2, 0.025, r.depth / 2);
  floor.receiveShadow = true;
  floor.userData['kind'] = 'room';
  floor.userData['roomId'] = r.id;
  g.add(floor);

  const wallMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    metalness: 0.0,
    roughness: 0.2,
    transmission: 0.92,
    transparent: true,
    opacity: 0.18,
    thickness: 0.4,
    side: THREE.DoubleSide,
  });
  const walls: THREE.Mesh[] = [];
  for (const s of roomWallSpecs(r.width, r.height, r.depth)) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(s.w, s.h, s.d), wallMat);
    m.position.set(s.x, s.h / 2, s.z);
    m.userData['kind'] = 'wall';
    m.userData['roomId'] = r.id;
    walls.push(m);
    g.add(m);
  }

  const edgeSourceBox = new THREE.BoxGeometry(r.width, r.height, r.depth);
  const edgeGeo = new THREE.EdgesGeometry(edgeSourceBox);
  edgeSourceBox.dispose();
  const edgeMat = new THREE.LineBasicMaterial({
    color: colorObj,
    transparent: true,
    opacity: 0.85,
  });
  const edges = new THREE.LineSegments(edgeGeo, edgeMat);
  edges.position.set(r.width / 2, r.height / 2, r.depth / 2);
  g.add(edges);

  const label = makeLabelSprite(r.name);
  label.position.set(r.width / 2, r.height + 0.6, r.depth / 2);
  g.add(label);

  const looseItemMarkers: THREE.Mesh[] = [];
  looseItems.forEach((it, idx) => {
    const p = looseMarkerPosition(idx, looseItems.length, r.width, r.depth);
    const orb = createItemMarker(
      it,
      new THREE.Vector3(p.x, p.y, p.z),
      { loose: true, modelMaxDim: 0.5 },
      ctx,
    );
    g.add(orb);
    looseItemMarkers.push(orb);
  });

  ctx.scene.add(g);
  return { data: r, group: g, floor, walls, wallMat, glowEdges: edges, label, looseItemMarkers };
}

export function buildFurnitureMeshNode(
  f: Furniture,
  room: RoomMesh | undefined,
  items: Item[],
  ctx: SceneBuildContext,
): FurnitureMesh {
  const wx = (room?.data.x ?? 0) + f.x;
  const wz = (room?.data.z ?? 0) + f.z;

  const g = new THREE.Group();
  g.position.set(wx + f.width / 2, f.y, wz + f.depth / 2);
  g.rotation.y = f.rotationY;
  g.userData['kind'] = 'furniture';
  g.userData['furnitureId'] = f.id;

  const modelHolder = new THREE.Group();
  const built: BuiltFurniture = buildFurnitureMesh(f.kind, f.width, f.height, f.depth);
  modelHolder.add(built.group);
  applyFurnitureId(modelHolder, f.id);
  g.add(modelHolder);

  const procGroup = built.group;
  const openables = built.openables;
  loadModelForKind(f.kind)
    .then((loaded) => {
      if (!loaded || ctx.isStale()) return;
      modelHolder.remove(procGroup);
      disposeObject3D(procGroup);
      const root = loaded.clone(true);
      fitInto(root, f.width, f.height, f.depth);
      modelHolder.add(root);
      applyFurnitureId(modelHolder, f.id);
    })
    .catch(() => {
      /* keep procedural */
    });

  const markers: THREE.Mesh[] = [];
  items.forEach((it, idx) => {
    const p = furnitureMarkerPosition(idx, items.length, f.width, f.depth, f.height);
    const marker = createItemMarker(
      it,
      new THREE.Vector3(p.x, p.y, p.z),
      { loose: false, modelMaxDim: 0.28 },
      ctx,
    );
    g.add(marker);
    markers.push(marker);
  });

  ctx.scene.add(g);
  return { data: f, group: g, modelHolder, openables, itemMarkers: markers };
}

function createItemMarker(
  item: Item,
  basePos: THREE.Vector3,
  opts: { loose: boolean; modelMaxDim: number },
  ctx: SceneBuildContext,
): THREE.Mesh {
  const emissiveColor = item.needsBatteryCharge ? 0xf59e0b : opts.loose ? 0xff6fb3 : 0xa78bfa;
  const emissiveIntensity = item.needsBatteryCharge ? 1.8 : opts.loose ? 1.4 : 1.2;
  const orb = new THREE.Mesh(
    new THREE.IcosahedronGeometry(opts.loose ? 0.09 : 0.07, 1),
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: emissiveColor,
      emissiveIntensity,
      roughness: 0.2,
      metalness: 0.8,
      transparent: true,
      opacity: 0,
    }),
  );
  orb.position.copy(basePos);
  orb.userData['kind'] = opts.loose ? 'loose-item' : 'item';
  orb.userData['itemId'] = item.id;
  orb.userData['item'] = item;
  orb.userData['basePos'] = basePos.clone();
  orb.userData['bobOffset'] = Math.random() * Math.PI * 2;
  orb.visible = false;

  if (item.modelUrl) {
    const cacheBust = encodeURIComponent(item.updatedAt ?? '');
    const url = resolveApiUrl(`${item.modelUrl}?t=${cacheBust}`);
    const token = ctx.authToken();
    const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
    loadModelFromUrl(url, headers)
      .then((loaded) => {
        if (!loaded) return;
        if (ctx.isStale()) {
          disposeObject3D(loaded);
          return;
        }
        fitCentered(loaded, opts.modelMaxDim);
        loaded.traverse((o) => {
          o.userData['itemId'] = item.id;
          o.userData['item'] = item;
        });
        orb.add(loaded);
        (orb.material as THREE.Material).visible = false;
        orb.raycast = () => {};
      })
      .catch(() => {
        /* keep orb */
      });
  }

  return orb;
}
