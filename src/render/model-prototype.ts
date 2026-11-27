// PROTOTYPE — 拋棄式：把 KayKit CC0 模型掛到現有方塊上，以 &models=1 啟用。
// 只替換弓箭塔（basic）與骷髏兵（grunt），原方塊不再寫入顏色與深度。
import {
  type AnimationClip,
  AnimationMixer,
  BoxGeometry,
  CanvasTexture,
  Clock,
  type Material,
  Mesh,
  MeshLambertMaterial,
  MeshStandardMaterial,
  NearestFilter,
  type Object3D,
  Vector3,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';

const TOWER_SCALE = 0.7;
const SKELETON_SCALE = 0.26;
const SKELETON_GLOW = 0.22;

interface Loaded {
  readonly tower: Object3D;
  readonly skeleton: Object3D;
  readonly walk: AnimationClip;
}

function boxSize(mesh: Mesh): { width: number; height: number } | undefined {
  if (!(mesh.geometry instanceof BoxGeometry)) return undefined;
  return mesh.geometry.parameters;
}

function hide(material: Material): void {
  material.colorWrite = false;
  material.depthWrite = false;
}

const TOWER_SATURATION = 0.45;
const TOWER_LIFT = 0.4;

/** 把共用色表整張降飽和，讓塔配合冷暗色調；再以弱自發光把塔身從地面拉開。 */
function gradeTower(root: Object3D): void {
  root.traverse((object) => {
    const material = (object as Mesh).material;
    if (!(material instanceof MeshStandardMaterial) || !material.map) return;
    const image = material.map.image as HTMLImageElement;
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d');
    if (!context) return;
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
    const data = pixels.data;
    for (let i = 0; i < data.length; i += 4) {
      const [r = 0, g = 0, b = 0] = data.subarray(i, i + 3);
      const gray = r * 0.3 + g * 0.59 + b * 0.11;
      data.set(
        [r, g, b].map((value) => gray + (value - gray) * TOWER_SATURATION),
        i,
      );
    }
    context.putImageData(pixels, 0, 0);
    const graded = new CanvasTexture(canvas);
    graded.flipY = material.map.flipY;
    graded.colorSpace = material.map.colorSpace;
    graded.magFilter = NearestFilter;
    graded.minFilter = NearestFilter;
    material.map = graded;
    material.emissive.set(0xffffff);
    material.emissiveMap = graded;
    material.emissiveIntensity = TOWER_LIFT;
    material.needsUpdate = true;
  });
}

function pixelTextures(root: Object3D, glow: number): void {
  root.traverse((object) => {
    const material = (object as Mesh).material;
    if (!(material instanceof MeshStandardMaterial)) return;
    if (material.map) {
      material.map.magFilter = NearestFilter;
      material.map.minFilter = NearestFilter;
      material.map.needsUpdate = true;
    }
    if (glow > 0) {
      material.emissive.set(0xffffff);
      material.emissiveMap = material.map;
      material.emissiveIntensity = glow;
    }
  });
}

export function createModelPrototype(scene: Object3D, enemyGroup: Object3D): () => void {
  if (new URLSearchParams(location.search).get('models') !== '1') return () => {};

  let loaded: Loaded | undefined;
  const loader = new GLTFLoader();
  const base = `${import.meta.env.BASE_URL}prototype-models/`;
  Promise.all([
    loader.loadAsync(`${base}building_tower_A_blue.gltf`),
    loader.loadAsync(`${base}Skeleton_Minion.glb`),
  ]).then(([tower, skeleton]) => {
    gradeTower(tower.scene);
    // 不同材質的 skeleton 需要各自的 clone，發光材質共用即可。
    pixelTextures(skeleton.scene, SKELETON_GLOW);
    const walk = skeleton.animations.find((clip) => clip.name === 'Walking_A');
    if (!walk) throw new Error('找不到 Walking_A');
    loaded = { tower: tower.scene, skeleton: skeleton.scene, walk };
  });

  const clock = new Clock();
  const mixers = new Map<Object3D, AnimationMixer>();
  const lastPosition = new Map<Object3D, Vector3>();
  const world = new Vector3();

  return () => {
    const delta = clock.getDelta();
    if (!loaded) return;
    const models = loaded;

    scene.traverse((object) => {
      if (!(object instanceof Mesh) || !(object.material instanceof MeshLambertMaterial)) return;
      if (object.userData.model) return;
      const size = boxSize(object);
      if (size?.width === 0.8 && size.height === 0.75) {
        hide(object.material);
        const tower = models.tower.clone();
        tower.scale.setScalar(TOWER_SCALE);
        object.add(tower);
        object.userData.model = tower;
      }
    });

    for (const view of enemyGroup.children) {
      const body = view.children[0];
      if (!(body instanceof Mesh)) continue;
      if (!body.userData.model) {
        if (boxSize(body)?.width !== 0.5) continue;
        hide(body.material);
        const skeleton = clone(models.skeleton);
        skeleton.scale.setScalar(SKELETON_SCALE);
        skeleton.position.y = -0.25;
        body.add(skeleton);
        body.userData.model = skeleton;
        const mixer = new AnimationMixer(skeleton);
        mixer.clipAction(models.walk).play();
        mixers.set(view, mixer);
      }
      view.getWorldPosition(world);
      const last = lastPosition.get(view);
      if (last && last.distanceToSquared(world) > 1e-6) {
        body.userData.model.rotation.y = Math.atan2(world.x - last.x, world.z - last.z);
      }
      lastPosition.set(view, (last ?? new Vector3()).copy(world));
    }

    for (const [view, mixer] of mixers) {
      if (!view.parent) {
        mixers.delete(view);
        lastPosition.delete(view);
        continue;
      }
      mixer.update(delta);
    }
  };
}
