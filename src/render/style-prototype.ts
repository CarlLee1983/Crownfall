// PROTOTYPE — 拋棄式風格原型，不進 main。
// 問題：參考影片那種「低解析度像素化 3D＋暗色奇幻＋火把光」在塔防裡讀不讀得清？
// 三個變體以 ?variant= 切換，畫面頂端的浮動列可直接換：
//   base  現況
//   a     全畫面像素化：路線線、射程圈、血條也一起被像素化
//   b     同 a，但覆蓋物（線、圈、血條）另以全解析度疊在最上層
//   c     同 b，配色改黃昏、敵人自發光，換取辨識度
//   d     A 的冷暗色調＋C 的敵人自發光與全解析覆蓋物（選定方向）
import {
  BoxGeometry,
  type Camera,
  type Color,
  DataTexture,
  FogExp2,
  type Light,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  NearestFilter,
  type Object3D,
  OrthographicCamera,
  PlaneGeometry,
  PointLight,
  RepeatWrapping,
  type Scene,
  ShaderMaterial,
  SRGBColorSpace,
  Vector2,
  type WebGLRenderer,
  WebGLRenderTarget,
} from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { cellAt, cellPoint, type Level } from '../core';
import { LAYER_HEIGHT } from './terrain';

type Variant = 'base' | 'a' | 'b' | 'c' | 'd';
const VARIANTS: readonly Variant[] = ['base', 'a', 'b', 'c', 'd'];
const LABELS: Record<Variant, string> = {
  base: '現況',
  a: 'A 全像素化',
  b: 'B 覆蓋物全解析',
  c: 'C 黃昏＋敵人發光',
  d: 'D 冷暗＋敵人發光',
};
const PIXEL_SIZE = 3;
const OVERLAY_LAYER = 1;

function readVariant(): Variant {
  const value = new URLSearchParams(location.search).get('variant');
  return VARIANTS.includes(value as Variant) ? (value as Variant) : 'base';
}

function mountBar(active: Variant): void {
  const bar = document.createElement('div');
  bar.style.cssText =
    'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:99;display:flex;gap:6px;' +
    'padding:6px;background:#000b;border-radius:8px;font:13px system-ui;';
  for (const variant of VARIANTS) {
    const link = document.createElement('a');
    link.textContent = LABELS[variant];
    link.href = `?variant=${variant}`;
    link.style.cssText = `color:#fff;padding:4px 10px;border-radius:5px;text-decoration:none;${
      variant === active ? 'background:#c7782e;' : 'background:#333;'
    }`;
    bar.append(link);
  }
  document.body.append(bar);
}

function stoneNoise(): DataTexture {
  const size = 16;
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const brick = i % size === 0 || Math.floor(i / size) % 8 === 0 ? 0.72 : 1;
    const v = Math.round((200 + Math.random() * 55) * brick);
    data.set([v, v, v, 255], i * 4);
  }
  const texture = new DataTexture(data, size, size);
  texture.magFilter = NearestFilter;
  texture.minFilter = NearestFilter;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.colorSpace = SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

function grade(color: Color, saturation: number, lightness: number): void {
  const hsl = { h: 0, s: 0, l: 0 };
  color.getHSL(hsl);
  color.setHSL(hsl.h, hsl.s * saturation, hsl.l * lightness);
}

function isOverlay(object: Object3D): boolean {
  const material = (object as Mesh).material;
  return material instanceof LineMaterial || material instanceof MeshBasicMaterial;
}

const BLIT = new ShaderMaterial({
  uniforms: { map: { value: null }, vignette: { value: 0.55 } },
  vertexShader:
    'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
  fragmentShader: `
    uniform sampler2D map; uniform float vignette; varying vec2 vUv;
    void main(){
      vec4 c = texture2D(map, vUv);
      float d = distance(vUv, vec2(.5));
      c.rgb *= 1. - smoothstep(.35, .85, d) * vignette;
      gl_FragColor = c;
    }`,
  depthTest: false,
  depthWrite: false,
});

interface Torch {
  readonly light: PointLight;
  readonly seed: number;
}

/** 回傳取代 renderer.render(scene, camera) 的函式。 */
export function createStylePrototype(
  renderer: WebGLRenderer,
  scene: Scene,
  camera: Camera,
  level: Level,
  terrainGroup: Object3D,
  enemyGroup: Object3D,
  lights: readonly Light[],
): () => void {
  const variant = readVariant();
  mountBar(variant);
  if (variant === 'base') return () => renderer.render(scene, camera);

  const dusk = variant === 'c';
  const glow = variant === 'c' || variant === 'd';
  const lifted = variant === 'd';
  scene.fog = new FogExp2(dusk ? 0x2a2230 : 0x10180f, dusk ? 0.02 : lifted ? 0.022 : 0.035);
  renderer.setClearColor(dusk ? 0x1d1822 : 0x0a0d0a);
  const [hemi, sun] = lights;
  if (hemi) hemi.intensity = dusk ? 0.7 : lifted ? 0.75 : 0.35;
  if (sun) {
    sun.color.set(dusk ? 0xffb27a : 0x9fb4ff);
    sun.intensity = dusk ? 1.1 : lifted ? 0.8 : 0.45;
  }

  const noise = stoneNoise();
  terrainGroup.traverse((object) => {
    const material = (object as Mesh).material;
    if (!(material instanceof MeshLambertMaterial) || material.userData.graded) return;
    grade(material.color, dusk ? 0.55 : 0.35, dusk ? 0.85 : lifted ? 0.85 : 0.65);
    material.map = noise;
    material.userData.graded = true;
    material.needsUpdate = true;
  });

  const torches: Torch[] = [];
  const flame = new MeshBasicMaterial({ color: 0xffb347 });
  const flameGeometry = new BoxGeometry(0.08, 0.14, 0.08);
  const addTorch = (x: number, y: number, z: number): void => {
    const light = new PointLight(0xff9a3c, 3, 4.5, 1.6);
    light.position.set(x, y + 0.35, z);
    const mesh = new Mesh(flameGeometry, flame);
    mesh.position.copy(light.position);
    scene.add(light, mesh);
    torches.push({ light, seed: Math.random() * 100 });
  };
  for (const index of [level.spawn, level.goal]) {
    const { x, y } = cellPoint(level, index);
    addTorch(x + 0.45, cellAt(level, index).layer * LAYER_HEIGHT, y + 0.45);
  }
  // 沿高台邊緣每隔幾格插一支火把。
  let count = 0;
  for (let i = 0; i < level.cells.length; i++) {
    const cell = level.cells[i];
    if (!cell || cell.lane || cell.layer === 0 || count++ % 7 !== 0) continue;
    const { x, y } = cellPoint(level, i as Parameters<typeof cellPoint>[1]);
    addTorch(x, cell.layer * LAYER_HEIGHT, y);
  }

  const target = new WebGLRenderTarget(1, 1, {
    magFilter: NearestFilter,
    minFilter: NearestFilter,
  });
  target.texture.colorSpace = SRGBColorSpace;
  const blitScene = new Mesh(new PlaneGeometry(2, 2), BLIT);
  blitScene.frustumCulled = false;
  const blitCamera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const size = new Vector2();
  const splitOverlays = variant !== 'a';

  return () => {
    const time = performance.now() / 1000;
    for (const { light, seed } of torches) {
      light.intensity = 2.6 + Math.sin(time * 9 + seed) * 0.35 + Math.sin(time * 23 + seed) * 0.2;
    }
    if (glow) {
      enemyGroup.traverse((object) => {
        const material = (object as Mesh).material;
        if (!(material instanceof MeshLambertMaterial)) return;
        material.emissive.copy(material.color);
        material.emissiveIntensity = Math.max(material.emissiveIntensity, 0.45);
      });
    }
    if (splitOverlays) {
      scene.traverse((object) => {
        if (isOverlay(object)) object.layers.set(OVERLAY_LAYER);
      });
    }

    renderer.getDrawingBufferSize(size);
    const width = Math.max(1, Math.floor(size.x / PIXEL_SIZE));
    const height = Math.max(1, Math.floor(size.y / PIXEL_SIZE));
    if (target.width !== width || target.height !== height) target.setSize(width, height);

    camera.layers.set(0);
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    BLIT.uniforms.map = { value: target.texture };
    renderer.render(blitScene, blitCamera);

    if (splitOverlays) {
      const autoClear = renderer.autoClear;
      renderer.autoClear = false;
      renderer.clearDepth();
      const fog = scene.fog;
      scene.fog = null;
      camera.layers.set(OVERLAY_LAYER);
      renderer.render(scene, camera);
      scene.fog = fog;
      renderer.autoClear = autoClear;
    }
    camera.layers.set(0);
  };
}
