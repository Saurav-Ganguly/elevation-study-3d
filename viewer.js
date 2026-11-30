import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const viewer = document.querySelector('.viewer');
const stage = viewer.querySelector('.stage');
const progress = viewer.querySelector('progress');
const views = [...viewer.querySelectorAll('[data-view]')];
const modes = [...viewer.querySelectorAll('[data-mode]')];
const center = new THREE.Vector3(7.265, 7, -4.175);
const top = { eye: [7.265, 40, -4.1], target: [7.265, 7, -4.175], lens: 26, shiftY: 0 };

function skyReflection(renderer) {
  const environment = new THREE.Scene();
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: `varying vec3 direction;
      void main() {
        direction = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `varying vec3 direction;
      void main() {
        float h = normalize(direction).y;
        vec3 horizon = vec3(0.83, 0.87, 0.94);
        vec3 zenith = vec3(0.39, 0.57, 0.87);
        vec3 ground = vec3(0.22, 0.20, 0.16);
        vec3 sky = mix(horizon, zenith, smoothstep(0.0, 0.95, h));
        gl_FragColor = vec4(mix(sky, ground, smoothstep(0.0, 0.42, -h)), 1.0);
      }`,
  });
  const sphere = new THREE.Mesh(new THREE.SphereGeometry(10, 24, 16), material);
  environment.add(sphere);
  const generator = new THREE.PMREMGenerator(renderer);
  const reflection = generator.fromScene(environment, 0.035);
  generator.dispose();
  material.dispose();
  sphere.geometry.dispose();
  return reflection.texture;
}

function panorama(texture) {
  const material = new THREE.ShaderMaterial({
    uniforms: { panoramaMap: { value: texture } },
    side: THREE.BackSide,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    vertexShader: `
      varying vec3 direction;
      void main() {
        direction = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      #include <common>
      uniform sampler2D panoramaMap;
      varying vec3 direction;
      void main() {
        vec3 ray = normalize(direction);
        gl_FragColor = texture2D(panoramaMap, equirectUv(ray));
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(100, 48, 32), material);
  sky.renderOrder = -1;
  sky.frustumCulled = false;
  return sky;
}

async function start() {
  const dataRequest = fetch('./views.json').then(response => {
    if (!response.ok) throw new Error(`Camera request returned ${response.status}`);
    return response.json();
  });
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const modelRequest = loader.loadAsync('./elevation.glb', event => {
    if (event.lengthComputable) progress.value = event.loaded / event.total;
  });
  const skyRequest = new THREE.TextureLoader().loadAsync('../sky.webp');
  const [data, { scene: model }, daySky] = await Promise.all([dataRequest, modelRequest, skyRequest]);
  daySky.wrapS = THREE.RepeatWrapping;
  daySky.generateMipmaps = false;
  daySky.minFilter = THREE.LinearFilter;
  daySky.colorSpace = THREE.SRGBColorSpace;
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.6));
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  stage.append(renderer.domElement);

  const scene = new THREE.Scene();
  const background = panorama(daySky);
  scene.add(background);
  scene.environment = skyReflection(renderer);
  scene.add(model);
  const isBraj = document.title.startsWith('Braj Heritage');
  const dayExposure = isBraj ? 1.31 : 1.18;
  renderer.toneMappingExposure = dayExposure;
  const daySun = isBraj ? '#fff1e8' : '#ffd5b1';
  const dayLevel = isBraj ? 3.6 : 3.35;
  const sun = new THREE.DirectionalLight(daySun, dayLevel);
  sun.target.position.copy(center);
  sun.position.copy(center).addScaledVector(new THREE.Vector3(...data.sun), 34);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -21, right: 21, top: 21, bottom: -21, near: 0.5, far: 72 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -0.00018;
  sun.shadow.normalBias = 0.025;
  const dayFill = 0.59;
  const fill = new THREE.HemisphereLight('#deebff', '#c2a990', dayFill);
  const dayEast = isBraj ? 2.55 : 0.43;
  const eastFill = new THREE.DirectionalLight('#c6deff', dayEast);
  eastFill.target.position.copy(center);
  eastFill.position.copy(center).add(new THREE.Vector3(22, 12, 1));
  if (isBraj) {
    eastFill.castShadow = true;
    eastFill.shadow.mapSize.set(2048, 2048);
    Object.assign(eastFill.shadow.camera, { left: -17, right: 17, top: 17, bottom: -17, near: 0.5, far: 55 });
    eastFill.shadow.camera.updateProjectionMatrix();
    eastFill.shadow.bias = -0.00015;
    eastFill.shadow.normalBias = 0.025;
  }
  scene.add(sun, sun.target, fill, eastFill, eastFill.target);

  const windows = new Set();
  const glazing = new Set();
  const trees = [];
  model.traverse(node => {
    if (node.name.startsWith('Site_tree')) trees.push(node);
    if (!node.isMesh) return;
    const glass = node.material.transparent;
    const cornerGlass = node.material.name === 'Corner glass';
    node.castShadow = !glass || cornerGlass;
    node.receiveShadow = true;
    node.material.envMapIntensity = glass ? 0.22 : 0.32;
    if (glass) {
      glazing.add(node.material);
    }
    if (cornerGlass || node.material.name === 'Window glass') windows.add(node.material);
  });

  const camera = new THREE.PerspectiveCamera(50, 1, 0.075, 160);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enablePan = false;
  controls.minDistance = 16;
  controls.maxDistance = 78;
  controls.maxPolarAngle = Math.PI / 2;
  const presets = { ...data.views, Top: top };
  let preset = 'Corner';
  let applyingPreset = false;
  let pendingFrame = 0;

  function draw() {
    background.position.copy(camera.position);
    renderer.render(scene, camera);
  }

  function render() {
    if (pendingFrame) return;
    pendingFrame = requestAnimationFrame(() => {
      pendingFrame = 0;
      draw();
    });
  }

  function setTrees(visible) {
    if (trees[0]?.visible === visible) return;
    for (const tree of trees) tree.visible = visible;
    renderer.shadowMap.needsUpdate = true;
  }

  function fitCamera(view) {
    const { clientWidth: width, clientHeight: height } = stage;
    const tanHorizontal = data.sensor / (2 * view.lens);
    const aspect = THREE.MathUtils.clamp(width / height, 0.92, 16 / 9);
    // Keep the frozen reframing on widescreen and shift portraits by the same fraction of image width.
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(tanHorizontal / aspect));
    camera.setViewOffset(width, height, 0, -view.shiftY * width, width, height);
  }

  function setView(name) {
    const view = presets[name];
    preset = name;
    applyingPreset = true;
    controls.target.fromArray(view.target);
    camera.position.fromArray(view.eye);
    fitCamera(view);
    controls.update();
    applyingPreset = false;
    setTrees(name === 'Top');
    for (const button of views) button.setAttribute('aria-pressed', button.dataset.view === name);
    render();
  }

  let lastFraming = presets.Corner;
  controls.addEventListener('change', () => {
    if (!applyingPreset && preset) {
      lastFraming = presets[preset];
      preset = '';
      for (const button of views) button.setAttribute('aria-pressed', 'false');
      setTrees(true);
    }
    render();
  });

  function setLighting(mode) {
    const dusk = mode === 'dusk';
    viewer.dataset.light = mode;
    background.visible = !dusk;
    sun.color.set(dusk ? '#ffc18d' : daySun);
    sun.intensity = dusk ? 0.29 : dayLevel;
    fill.color.set(dusk ? '#9bbaff' : '#deebff');
    fill.intensity = dusk ? 0.42 : dayFill;
    eastFill.intensity = dusk ? 0 : dayEast;
    renderer.toneMappingExposure = dusk ? 0.85 : dayExposure;
    for (const material of glazing) material.envMapIntensity = dusk ? 0.10 : 0.22;
    for (const material of windows) {
      material.emissive.set(dusk ? '#ffae52' : '#000000');
      material.emissiveIntensity = dusk ? 1.45 : 0;
      material.opacity = dusk ? 0.63 : material.name === 'Corner glass' ? 0.42 : 0.31;
    }
    for (const button of modes) button.setAttribute('aria-pressed', button.dataset.mode === mode);
    render();
  }

  function resize() {
    renderer.setSize(stage.clientWidth, stage.clientHeight, false);
    fitCamera(preset ? presets[preset] : lastFraming);
    render();
  }

  new ResizeObserver(resize).observe(stage);
  for (const button of views) button.addEventListener('click', () => setView(button.dataset.view));
  for (const button of modes) button.addEventListener('click', () => setLighting(button.dataset.mode));
  resize();
  setView('Corner');
  renderer.shadowMap.needsUpdate = true;
  draw();
  viewer.dataset.state = 'ready';
}

start().catch(error => {
  viewer.dataset.state = 'error';
  viewer.querySelector('.load span').textContent = 'The 3D view could not load. Refresh to try again.';
  console.error(error);
});
