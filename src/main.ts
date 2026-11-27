import { DirectionalLight, HemisphereLight, Scene, Vector3, WebGLRenderer } from 'three';
import { content } from './content/content';
import { level } from './content/level';
import { createGame } from './core';
import { createBuildHud } from './render/build-hud';
import { createBuildLayer } from './render/build-layer';
import { createCamera } from './render/camera';
import { connectCameraControls } from './render/camera-controls';
import { createCombatFeedback } from './render/combat-feedback';
import { createCombatHud } from './render/combat-hud';
import { createEnemyLayer } from './render/enemies';
import { startLoop } from './render/loop';
import { createModelPrototype } from './render/model-prototype';
import { createShotLayer } from './render/shots';
import { createStylePrototype } from './render/style-prototype';
import { createTerrain } from './render/terrain';
import { createWaveHud } from './render/wave-hud';
import './render/hud.css';

const canvas = document.getElementById('game');
if (!(canvas instanceof HTMLCanvasElement)) throw new Error('找不到 #game 畫布');

const renderer = new WebGLRenderer({ canvas, antialias: true });
renderer.setClearColor(0x14161c);

const terrain = createTerrain(level);
const cameraView = createCamera(level);
const { camera, resize } = cameraView;
connectCameraControls(canvas, cameraView);
const enemies = createEnemyLayer(camera);
const builds = createBuildLayer();
const shots = createShotLayer(enemies);
const combat = createCombatFeedback(enemies);
const combatHud = createCombatHud(canvas, camera);
const allowShake = window.matchMedia('(prefers-reduced-motion: no-preference)');
const cameraPosition = new Vector3();

const scene = new Scene();
const sun = new DirectionalLight(0xffffff, 1.6);
sun.position.set(-6, 14, 4);
const hemi = new HemisphereLight(0xcfe3ff, 0x40382a, 1.2);
scene.add(hemi, sun, terrain.group, enemies.group, builds.group, shots.group, combat.group);

const renderFrame = createStylePrototype(
  renderer,
  scene,
  camera,
  level,
  terrain.group,
  enemies.group,
  [hemi, sun],
);

const modelFrame = createModelPrototype(scene, enemies.group);

const onResize = (): void => {
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  resize(Math.max(1, window.innerWidth) / Math.max(1, window.innerHeight));
};
window.addEventListener('resize', onResize);
onResize();

const initial = createGame(content, level);
const hud = createBuildHud(canvas, camera, initial, {
  placeTower: (cell, kind) => loop.enqueue((tick) => ({ type: 'placeTower', cell, kind, tick })),
  manageTower: (cell, type) => loop.enqueue((tick) => ({ type, cell, tick })),
});
const waveHud = createWaveHud(canvas, camera, {
  startWave: () => loop.enqueue((tick) => ({ type: 'startWave', tick })),
  continueEndless: () => loop.enqueue((tick) => ({ type: 'continueEndless', tick })),
  setSpeed: (speed) => loop.setSpeed(speed),
  restart: () => {
    hud.reset();
    shots.reset();
    enemies.reset();
    combat.reset();
    combatHud.reset();
    loop.reset(createGame(content, level));
  },
});
const loop = startLoop({
  initial,
  onEvents: (events, previous, current, time) => {
    hud.onEvents(events);
    waveHud.onEvents(events, time.wallMs);
    shots.onEvents(events, current, time.gameMs);
    combat.onEvents(events, previous, time.gameMs);
    enemies.observe(current);
  },
  draw: (previous, current, alpha, time) => {
    const feedback = combat.update(time.gameMs, !allowShake.matches);
    terrain.setCastleFlash(feedback.castleFlash);
    const shaking = feedback.shake.lengthSq() > 0;
    if (shaking) {
      cameraPosition.copy(camera.position);
      camera.translateX(feedback.shake.x);
      camera.translateY(feedback.shake.y);
      camera.updateMatrixWorld();
    }
    enemies.update(previous, current, alpha, feedback.hitFlash);
    builds.update(previous, current, alpha, hud.update(current), enemies.routeMotions());
    waveHud.update(current, time.wallMs);
    shots.update(time.gameMs);
    combatHud.update(feedback);
    modelFrame();
    renderFrame();
    if (shaking) {
      camera.position.copy(cameraPosition);
      camera.updateMatrixWorld();
    }
  },
});
