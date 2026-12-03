import * as T from 'three';
import { disposeResources } from '../../ar-engines/place/disposeResources';
import { loadModel } from '../loaders/loadModel';
import { normalizeIntoOrigin } from '../model/normalizeModel';
import { withBase } from '../paths';
import type { Adjust, Profile } from './profile';
export function transform(a: Adjust) {
  const q = new T.Quaternion().setFromEuler(
    new T.Euler(...([a.pitch, a.yaw, a.roll].map(T.MathUtils.degToRad) as [number, number, number]), 'YXZ'),
  );
  return new T.Matrix4().compose(new T.Vector3(a.x, a.y, a.z), q, new T.Vector3().setScalar(a.scale));
}
export function setMatrix(obj: T.Object3D, m: T.Matrix4) {
  m.decompose(obj.position, obj.quaternion, obj.scale);
  obj.updateMatrixWorld(true);
}
export async function modelFor(p: Profile) {
  const root = new T.Group();
  let clips: T.AnimationClip[] = [];
  if (p.model === 'box') {
    const mesh = new T.Mesh(
      new T.BoxGeometry(...p.dimensions),
      new T.MeshStandardMaterial({ color: 0x46abb1 }),
    );
    mesh.position.y = p.dimensions[1] / 2;
    root.add(mesh);
  } else {
    const path = p.model === 'gate' ? 'suimon-kousin.glb' : 'lab-chiiki2.glb';
    const gltf = await loadModel(withBase('/models/' + path));
    normalizeIntoOrigin(gltf.root, { originMode: 'bottom-center', targetHeightMeters: null, scale: 1 });
    root.add(gltf.root);
    clips = gltf.animations;
  }
  const mixer = new T.AnimationMixer(root);
  clips.forEach((c) => mixer.clipAction(c).play());
  mixer.timeScale = 0;
  const materials = new Set<T.MeshStandardMaterial>();
  root.traverse((o) => {
    if (o instanceof T.Mesh)
      for (const m of ([] as T.Material[]).concat(o.material)) materials.add(m as T.MeshStandardMaterial);
  });
  // The campus GLB is a low, dark massing model. Keep its real edges legible against night footage.
  const outlines: T.LineSegments[] = [];
  if (p.model !== 'gate') {
    const meshes: T.Mesh[] = [];
    root.traverse((o) => {
      if (o instanceof T.Mesh) meshes.push(o);
    });
    const line = new T.LineBasicMaterial({ color: 0x6efaff, depthTest: false, transparent: true });
    for (const mesh of meshes) {
      const outline = new T.LineSegments(new T.EdgesGeometry(mesh.geometry), line);
      outline.renderOrder = 4;
      mesh.add(outline);
      outlines.push(outline);
    }
  }
  return {
    root,
    mixer,
    clips,
    appearance(alpha: number, wire: boolean) {
      for (const line of outlines) line.visible = alpha > 0;
      for (const m of materials) {
        m.transparent = alpha < 1;
        m.opacity = alpha;
        m.wireframe = wire;
        m.depthWrite = alpha === 1;
        m.needsUpdate = true;
      }
    },
    dispose() {
      mixer.stopAllAction();
      mixer.uncacheRoot(root);
      disposeResources(root);
      root.removeFromParent();
    },
  };
}
