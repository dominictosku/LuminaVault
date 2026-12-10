import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Furniture, Item, Room } from '../../core/models';
import { findFurnitureIdInAncestors, findItemInAncestors } from './scene-graph';
import { createEnvironment } from './scene-environment';
import { SceneAnimator } from './scene-animator';
import { buildFurnitureMeshNode, buildRoomMesh, FurnitureMesh, RoomMesh } from './scene-builder';
import { disposeObject3D } from './scene-disposal';

export { disposeObject3D } from './scene-disposal';

export type PlannerMode = 'overview' | 'room' | 'furniture';

export interface PlannerState {
  mode: PlannerMode;
  room?: Room;
  furniture?: Furniture;
}

export interface SceneCallbacks {
  onSelectRoom: (room: Room) => void;
  onSelectFurniture: (f: Furniture) => void;
  onSelectItem: (i: Item) => void;
  onHoverItem: (i: Item | null) => void;
  onMoveFurniture: (f: Furniture, x: number, z: number) => void;
  authToken: () => string | null;
}

/**
 * Orchestrates the Three.js WebGL host, pointer/drag interactions, and render loop.
 * Mesh construction lives in `scene-builder.ts`, GSAP mode/camera choreography in
 * `scene-animator.ts`, and GPU resource cleanup in `scene-disposal.ts`.
 */
export class PlannerScene {
  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private controls!: OrbitControls;
  private animator!: SceneAnimator;
  private raycaster = new THREE.Raycaster();
  private pointer = new THREE.Vector2();
  private host: HTMLElement;
  private resizeObs!: ResizeObserver;
  private rafId = 0;
  private clock = new THREE.Clock();
  private disposed = false;
  private dataVersion = 0;

  private rooms: RoomMesh[] = [];
  private furniture: FurnitureMesh[] = [];
  private itemsByFurniture = new Map<number, Item[]>();
  private looseItemsByRoom = new Map<number, Item[]>();

  private cb: SceneCallbacks;
  private state: PlannerState = { mode: 'overview' };
  private hoveredItem: Item | null = null;

  private dragging: { mesh: FurnitureMesh; offset: THREE.Vector3; plane: THREE.Plane } | null =
    null;
  private starField!: THREE.Points;

  constructor(host: HTMLElement, cb: SceneCallbacks) {
    this.host = host;
    this.cb = cb;
    this.init();
  }

  private init() {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x0b0a13, 0.035);

    this.camera = new THREE.PerspectiveCamera(55, w / h, 0.1, 200);
    this.camera.position.set(12, 14, 16);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(w, h);
    this.renderer.setClearColor(0x0b0a13, 1);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.host.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 1.5;
    this.controls.maxDistance = 60;
    this.controls.maxPolarAngle = Math.PI * 0.49;

    this.animator = new SceneAnimator(this.scene, this.camera, this.controls);
    this.starField = createEnvironment(this.scene).starField;

    this.renderer.domElement.addEventListener('pointermove', this.onPointerMove);
    this.renderer.domElement.addEventListener('pointerdown', this.onPointerDown);
    this.renderer.domElement.addEventListener('pointerup', this.onPointerUp);
    this.renderer.domElement.addEventListener('click', this.onClick);

    this.resizeObs = new ResizeObserver(() => this.onResize());
    this.resizeObs.observe(this.host);
    document.addEventListener('visibilitychange', this.onVisibilityChange);

    this.animate();
  }

  private onVisibilityChange = () => {
    if (this.disposed) return;
    if (document.hidden) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    } else if (!this.rafId) {
      this.clock.getDelta();
      this.animate();
    }
  };

  setData(rooms: Room[], furniture: Furniture[], items: Item[]) {
    this.dataVersion++;
    this.animator.clearAnimations();

    for (const r of this.rooms) {
      this.scene.remove(r.group);
      disposeObject3D(r.group);
    }
    for (const f of this.furniture) {
      this.scene.remove(f.group);
      disposeObject3D(f.group);
    }
    this.rooms = [];
    this.furniture = [];
    this.itemsByFurniture.clear();
    this.looseItemsByRoom.clear();

    for (const it of items) {
      if (it.furnitureId) {
        if (!this.itemsByFurniture.has(it.furnitureId))
          this.itemsByFurniture.set(it.furnitureId, []);
        this.itemsByFurniture.get(it.furnitureId)!.push(it);
      } else if (it.roomId) {
        if (!this.looseItemsByRoom.has(it.roomId)) this.looseItemsByRoom.set(it.roomId, []);
        this.looseItemsByRoom.get(it.roomId)!.push(it);
      }
    }

    const version = this.dataVersion;
    const ctx = {
      scene: this.scene,
      isStale: () => this.disposed || this.dataVersion !== version,
      authToken: () => this.cb.authToken(),
    };

    for (const r of rooms) {
      this.rooms.push(buildRoomMesh(r, this.looseItemsByRoom.get(r.id) ?? [], ctx));
    }
    for (const f of furniture) {
      const room = this.rooms.find((rm) => rm.data.id === f.roomId);
      this.furniture.push(
        buildFurnitureMeshNode(f, room, this.itemsByFurniture.get(f.id) ?? [], ctx),
      );
    }

    this.animator.applyMode(this.state, this.rooms, this.furniture);
  }

  setMode(state: PlannerState) {
    this.state = state;
    this.animator.applyMode(this.state, this.rooms, this.furniture);
  }

  private onPointerMove = (e: PointerEvent) => {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

    if (this.dragging) {
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const hit = new THREE.Vector3();
      if (this.raycaster.ray.intersectPlane(this.dragging.plane, hit)) {
        const room = this.rooms.find((r) => r.data.id === this.dragging!.mesh.data.roomId);
        if (room) {
          const localX = hit.x - room.data.x - this.dragging.offset.x;
          const localZ = hit.z - room.data.z - this.dragging.offset.z;
          const f = this.dragging.mesh.data;
          const clampedX = Math.max(0, Math.min(room.data.width - f.width, localX));
          const clampedZ = Math.max(0, Math.min(room.data.depth - f.depth, localZ));
          this.dragging.mesh.group.position.x = room.data.x + clampedX + f.width / 2;
          this.dragging.mesh.group.position.z = room.data.z + clampedZ + f.depth / 2;
          f.x = clampedX;
          f.z = clampedZ;
        }
      }
      return;
    }

    let hoverTargets: THREE.Mesh[] | null = null;
    if (this.state.mode === 'furniture' && this.state.furniture) {
      const fmesh = this.furniture.find((fm) => fm.data.id === this.state.furniture!.id);
      if (fmesh) hoverTargets = fmesh.itemMarkers;
    } else if (this.state.mode === 'room' && this.state.room) {
      const room = this.rooms.find((rm) => rm.data.id === this.state.room!.id);
      if (room) hoverTargets = room.looseItemMarkers;
    }
    if (hoverTargets) {
      this.raycaster.setFromCamera(this.pointer, this.camera);
      const hits = this.raycaster.intersectObjects(hoverTargets, true);
      const hovered = hits.length ? findItemInAncestors(hits[0].object) : null;
      if (hovered !== this.hoveredItem) {
        this.hoveredItem = hovered;
        this.cb.onHoverItem(hovered);
      }
    }
  };

  private onPointerDown = (e: PointerEvent) => {
    if (this.state.mode !== 'overview' || e.button !== 0 || !e.shiftKey) return;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hits = this.raycaster.intersectObjects(
      this.furniture.map((f) => f.group),
      true,
    );
    if (!hits.length) return;
    const fid = findFurnitureIdInAncestors(hits[0].object);
    if (fid == null) return;
    const fmesh = this.furniture.find((fm) => fm.data.id === fid);
    if (!fmesh) return;
    e.preventDefault();
    this.controls.enabled = false;
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hit = new THREE.Vector3();
    this.raycaster.ray.intersectPlane(plane, hit);
    const room = this.rooms.find((r) => r.data.id === fmesh.data.roomId);
    const localOffsetX = hit.x - (room ? room.data.x + fmesh.data.x : fmesh.group.position.x);
    const localOffsetZ = hit.z - (room ? room.data.z + fmesh.data.z : fmesh.group.position.z);
    this.dragging = {
      mesh: fmesh,
      offset: new THREE.Vector3(localOffsetX, 0, localOffsetZ),
      plane,
    };
  };

  private onPointerUp = () => {
    if (this.dragging) {
      this.cb.onMoveFurniture(
        this.dragging.mesh.data,
        this.dragging.mesh.data.x,
        this.dragging.mesh.data.z,
      );
    }
    this.dragging = null;
    this.controls.enabled = true;
  };

  private onClick = () => {
    if (this.dragging) return;
    this.raycaster.setFromCamera(this.pointer, this.camera);

    if (this.state.mode === 'furniture' && this.state.furniture) {
      const fmesh = this.furniture.find((fm) => fm.data.id === this.state.furniture!.id);
      if (fmesh) {
        const itemHits = this.raycaster.intersectObjects(fmesh.itemMarkers, true);
        if (itemHits.length) {
          const it = findItemInAncestors(itemHits[0].object);
          if (it) {
            this.animator.spawnItemBurst(itemHits[0].object.getWorldPosition(new THREE.Vector3()));
            this.cb.onSelectItem(it);
            return;
          }
        }
      }
    }

    if (this.state.mode === 'room' && this.state.room) {
      const room = this.rooms.find((rm) => rm.data.id === this.state.room!.id);
      if (room) {
        const itemHits = this.raycaster.intersectObjects(room.looseItemMarkers, true);
        if (itemHits.length) {
          const it = findItemInAncestors(itemHits[0].object);
          if (it) {
            this.animator.spawnItemBurst(itemHits[0].object.getWorldPosition(new THREE.Vector3()));
            this.cb.onSelectItem(it);
            return;
          }
        }
      }
    }

    const fhits = this.raycaster.intersectObjects(
      this.furniture.map((f) => f.group),
      true,
    );
    if (fhits.length) {
      const fid = findFurnitureIdInAncestors(fhits[0].object);
      if (fid != null) {
        const fmesh = this.furniture.find((f) => f.data.id === fid);
        if (fmesh) {
          this.cb.onSelectFurniture(fmesh.data);
          return;
        }
      }
    }

    const candidates: THREE.Object3D[] = [];
    for (const r of this.rooms) {
      candidates.push(r.floor, ...r.walls);
    }
    const rhits = this.raycaster.intersectObjects(candidates, false);
    if (rhits.length) {
      const rid = rhits[0].object.userData['roomId'] as number;
      const room = this.rooms.find((r) => r.data.id === rid);
      if (room) this.cb.onSelectRoom(room.data);
    }
  };

  private animate = () => {
    if (this.disposed || document.hidden) {
      this.rafId = 0;
      return;
    }
    this.rafId = requestAnimationFrame(this.animate);
    const dt = this.clock.getDelta();
    const t = this.clock.elapsedTime;

    this.controls.update();

    const bob = (m: THREE.Mesh) => {
      if (!m.visible) return;
      const base = m.userData['basePos'] as THREE.Vector3;
      const off = m.userData['bobOffset'] as number;
      m.position.y = base.y + Math.sin(t * 2 + off) * 0.04;
      m.rotation.y += dt * 0.6;
    };
    for (const f of this.furniture) for (const m of f.itemMarkers) bob(m);
    for (const r of this.rooms) for (const m of r.looseItemMarkers) bob(m);

    if (this.starField) this.starField.rotation.y += dt * 0.01;
    this.renderer.render(this.scene, this.camera);
  };

  private onResize() {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (!w || !h) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  dispose() {
    this.disposed = true;
    this.animator.dispose();
    cancelAnimationFrame(this.rafId);
    this.rafId = 0;
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.resizeObs?.disconnect();
    this.renderer.domElement.removeEventListener('pointermove', this.onPointerMove);
    this.renderer.domElement.removeEventListener('pointerdown', this.onPointerDown);
    this.renderer.domElement.removeEventListener('pointerup', this.onPointerUp);
    this.renderer.domElement.removeEventListener('click', this.onClick);
    disposeObject3D(this.scene);
    this.renderer.dispose();
    this.controls.dispose();
    if (this.renderer.domElement.parentNode)
      this.renderer.domElement.parentNode.removeChild(this.renderer.domElement);
  }
}
