import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import gsap from 'gsap';
import { furnitureCameraView, roomCameraView } from './planner-layout';
import { FurnitureMesh, RoomMesh } from './scene-builder';
import type { PlannerState } from './scene';

/**
 * Owns GSAP camera flights, wall/edge opacity transitions, drawer/door openables,
 * item marker reveals, and particle bursts for the 3D planner.
 */
export class SceneAnimator {
  private activeTweens: gsap.core.Tween[] = [];
  private activeTimelines: gsap.core.Timeline[] = [];
  private burstRafIds = new Set<number>();
  private disposed = false;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly controls: OrbitControls,
  ) {}

  applyMode(state: PlannerState, rooms: RoomMesh[], furniture: FurnitureMesh[]) {
    this.clearAnimations();

    const closeAllFurniture = () => {
      for (const f of furniture)
        for (const o of f.openables) {
          this.trackTween(
            gsap.to(o.obj.position, {
              x: o.closed.position.x,
              y: o.closed.position.y,
              z: o.closed.position.z,
              duration: 0.6,
              ease: 'power2.inOut',
            }),
          );
          this.trackTween(
            gsap.to(o.obj.rotation, {
              x: o.closed.rotation.x,
              y: o.closed.rotation.y,
              z: o.closed.rotation.z,
              duration: 0.6,
              ease: 'power2.inOut',
            }),
          );
        }
    };

    const fadeMarker = (m: THREE.Mesh, target: number, duration: number, delay = 0) => {
      const mats: THREE.Material[] = [];
      m.traverse((o) => {
        const mat = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        if (!mat) return;
        const arr = Array.isArray(mat) ? mat : [mat];
        for (const a of arr) {
          a.transparent = true;
          mats.push(a);
        }
      });
      for (const mat of mats) this.trackTween(gsap.to(mat, { opacity: target, duration, delay }));
    };

    const hideAllFurnitureItems = () => {
      furniture.forEach((f) =>
        f.itemMarkers.forEach((m) => {
          fadeMarker(m, 0, 0.3);
          this.trackTween(
            gsap.delayedCall(0.3, () => {
              m.visible = false;
            }),
          );
        }),
      );
    };

    const hideAllLooseItems = () => {
      rooms.forEach((r) =>
        r.looseItemMarkers.forEach((m) => {
          fadeMarker(m, 0, 0.3);
          this.trackTween(
            gsap.delayedCall(0.3, () => {
              m.visible = false;
            }),
          );
        }),
      );
    };

    const revealMarkers = (markers: THREE.Mesh[]) => {
      markers.forEach((m, i) => {
        m.visible = true;
        const target = (m.userData['basePos'] as THREE.Vector3).clone();
        m.position.set(target.x, target.y - 0.5, target.z);
        fadeMarker(m, 1, 0.4, i * 0.04);
        this.trackTween(
          gsap.to(m.position, {
            y: target.y,
            duration: 0.6,
            delay: i * 0.04,
            ease: 'back.out(1.6)',
          }),
        );
      });
    };

    if (state.mode === 'overview') {
      this.flyTo(new THREE.Vector3(12, 14, 16), new THREE.Vector3(2, 0, 2));
      for (const r of rooms) {
        this.trackTween(gsap.to(r.wallMat, { opacity: 0.18, duration: 0.6 }));
        this.trackTween(
          gsap.to(r.glowEdges.material as THREE.Material, { opacity: 0.85, duration: 0.6 }),
        );
      }
      hideAllFurnitureItems();
      hideAllLooseItems();
      closeAllFurniture();
    }

    if (state.mode === 'room' && state.room) {
      const room = rooms.find((rm) => rm.data.id === state.room!.id);
      if (!room) return;
      const view = roomCameraView(room.data);
      this.flyTo(
        new THREE.Vector3(view.camPos.x, view.camPos.y, view.camPos.z),
        new THREE.Vector3(view.target.x, view.target.y, view.target.z),
      );
      for (const r of rooms) {
        const focused = r.data.id === state.room.id;
        this.trackTween(gsap.to(r.wallMat, { opacity: focused ? 0.05 : 0.02, duration: 0.5 }));
        this.trackTween(
          gsap.to(r.glowEdges.material as THREE.Material, {
            opacity: focused ? 1 : 0.15,
            duration: 0.5,
          }),
        );
      }
      hideAllFurnitureItems();
      closeAllFurniture();

      rooms.forEach((r) => {
        if (r.data.id === state.room!.id) {
          revealMarkers(r.looseItemMarkers);
        } else {
          r.looseItemMarkers.forEach((m) => {
            this.trackTween(
              gsap.to(m.material as THREE.Material, {
                opacity: 0,
                duration: 0.3,
                onComplete: () => {
                  m.visible = false;
                },
              }),
            );
          });
        }
      });
    }

    if (state.mode === 'furniture' && state.furniture) {
      const fmesh = furniture.find((fm) => fm.data.id === state.furniture!.id);
      if (!fmesh) return;
      const wp = fmesh.group.position;
      const view = furnitureCameraView(
        { x: wp.x, y: wp.y, z: wp.z },
        fmesh.group.rotation.y,
        fmesh.data.height,
      );
      this.flyTo(
        new THREE.Vector3(view.camPos.x, view.camPos.y, view.camPos.z),
        new THREE.Vector3(view.target.x, view.target.y, view.target.z),
      );

      for (const f of furniture) {
        const opening = f.data.id === fmesh.data.id;
        for (const o of f.openables) {
          const target = opening
            ? o.open
            : { position: o.closed.position, rotation: o.closed.rotation };
          if (target.position) {
            this.trackTween(
              gsap.to(o.obj.position, {
                x: target.position.x,
                y: target.position.y,
                z: target.position.z,
                duration: 0.9,
                ease: opening ? 'power3.out' : 'power2.inOut',
              }),
            );
          } else if (!opening) {
            this.trackTween(
              gsap.to(o.obj.position, {
                x: o.closed.position.x,
                y: o.closed.position.y,
                z: o.closed.position.z,
                duration: 0.6,
                ease: 'power2.inOut',
              }),
            );
          }
          if (target.rotation) {
            this.trackTween(
              gsap.to(o.obj.rotation, {
                x: target.rotation.x,
                y: target.rotation.y,
                z: target.rotation.z,
                duration: 0.9,
                ease: opening ? 'power3.out' : 'power2.inOut',
              }),
            );
          } else if (!opening) {
            this.trackTween(
              gsap.to(o.obj.rotation, {
                x: o.closed.rotation.x,
                y: o.closed.rotation.y,
                z: o.closed.rotation.z,
                duration: 0.6,
                ease: 'power2.inOut',
              }),
            );
          }
        }
      }

      revealMarkers(fmesh.itemMarkers);
      furniture
        .filter((f) => f.data.id !== fmesh.data.id)
        .forEach((f) =>
          f.itemMarkers.forEach((m) => {
            fadeMarker(m, 0, 0.3);
            this.trackTween(
              gsap.delayedCall(0.3, () => {
                m.visible = false;
              }),
            );
          }),
        );
      hideAllLooseItems();
    }
  }

  spawnItemBurst(pos: THREE.Vector3) {
    const count = 30;
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array(count * 3);
    const velocities: THREE.Vector3[] = [];
    for (let i = 0; i < count; i++) {
      positions[i * 3] = pos.x;
      positions[i * 3 + 1] = pos.y;
      positions[i * 3 + 2] = pos.z;
      velocities.push(
        new THREE.Vector3(Math.random() - 0.5, Math.random(), Math.random() - 0.5).multiplyScalar(
          2,
        ),
      );
    }
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xff6fb3,
      size: 0.08,
      transparent: true,
      opacity: 1,
      depthWrite: false,
    });
    const pts = new THREE.Points(geo, mat);
    this.scene.add(pts);

    const start = performance.now();
    let burstId = 0;
    const tick = () => {
      if (burstId) this.burstRafIds.delete(burstId);
      const t = (performance.now() - start) / 800;
      if (this.disposed || t >= 1) {
        this.scene.remove(pts);
        geo.dispose();
        mat.dispose();
        return;
      }
      const arr = (geo.attributes['position'] as THREE.BufferAttribute).array as Float32Array;
      for (let i = 0; i < count; i++) {
        arr[i * 3] = pos.x + velocities[i].x * t;
        arr[i * 3 + 1] = pos.y + velocities[i].y * t - 1.6 * t * t;
        arr[i * 3 + 2] = pos.z + velocities[i].z * t;
      }
      (geo.attributes['position'] as THREE.BufferAttribute).needsUpdate = true;
      mat.opacity = 1 - t;
      burstId = requestAnimationFrame(tick);
      this.burstRafIds.add(burstId);
    };
    tick();
  }

  clearAnimations() {
    for (const tween of this.activeTweens) tween.kill();
    this.activeTweens = [];
    for (const tl of this.activeTimelines) tl.kill();
    this.activeTimelines = [];
  }

  dispose() {
    this.disposed = true;
    this.clearAnimations();
    for (const id of this.burstRafIds) cancelAnimationFrame(id);
    this.burstRafIds.clear();
  }

  private trackTween(tween: gsap.core.Tween) {
    this.activeTweens.push(tween);
  }

  private flyTo(camPos: THREE.Vector3, target: THREE.Vector3) {
    const tl = gsap.timeline();
    this.activeTimelines.push(tl);
    tl.to(
      this.camera.position,
      {
        x: camPos.x,
        y: camPos.y,
        z: camPos.z,
        duration: 1.2,
        ease: 'power3.inOut',
        onUpdate: () => {
          if (!this.disposed) this.controls.update();
        },
      },
      0,
    );
    tl.to(
      this.controls.target,
      {
        x: target.x,
        y: target.y,
        z: target.z,
        duration: 1.2,
        ease: 'power3.inOut',
        onUpdate: () => {
          if (!this.disposed) this.controls.update();
        },
      },
      0,
    );
  }
}
