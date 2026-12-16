import * as THREE from 'three';
import { OrbitControls } from '../vendor/jsm/controls/OrbitControls.js';
import { EffectComposer } from '../vendor/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from '../vendor/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../vendor/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from '../vendor/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from '../vendor/jsm/postprocessing/OutputPass.js';
import { finishFragment, fullscreenVertex } from './shaders.js';
import { blackHoleFragment } from './v2_1-shaders.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const VIEWS = {
  orbital: { phi: 80.0, theta: 0.92, factor: 1.00 },
  edge:    { phi: 84.0, theta: 0.92, factor: 0.92 },
  polar:   { phi: 28.0, theta: 0.92, factor: 1.55 }
};

const state = {
  activeView: 'orbital',
  paused: reducedMotion,
  autoOrbit: !reducedMotion,
  interacted: false,
  time: 0,
  wall: 0,
  ready: false,
  zoom: 1.0
};

function showError(error) {
  const panel = $('error');
  const message = $('error-message');
  const loading = $('loading');
  if (message) message.textContent = error && error.message ? error.message : String(error || 'Unknown WebGL error.');
  if (panel) panel.hidden = false;
  if (loading) loading.style.display = 'none';
  document.body.classList.remove('is-ready');
  console.error('[EVENTIDE]', error);
}

function mulberry32(seed) {
  return function random() {
    seed |= 0;
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A 2:1 equirectangular sky. Uniform-area sampling keeps stars even near the poles.
 * The texture is generated locally, so the final page performs zero network requests.
 */
function createStarMap(renderer) {
  const W = 4096;
  const H = 2048;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  const rnd = mulberry32(0xE7E17E);

  ctx.fillStyle = '#020306';
  ctx.fillRect(0, 0, W, H);

  /* Deep-space clouds: faint, desaturated, and deliberately uneven. */
  const clouds = [
    [0.18, 0.35, 0.24, [76, 93, 116, 0.028]],
    [0.43, 0.63, 0.21, [109, 88, 66, 0.018]],
    [0.72, 0.44, 0.26, [55, 72, 102, 0.026]],
    [0.90, 0.70, 0.18, [94, 105, 121, 0.016]]
  ];

  ctx.globalCompositeOperation = 'lighter';
  for (const [cx, cy, radius, color] of clouds) {
    for (const dx of [-W, 0, W]) {
      const x = cx * W + dx;
      const g = ctx.createRadialGradient(x, cy * H, 0, x, cy * H, radius * W);
      g.addColorStop(0, `rgba(${color[0]},${color[1]},${color[2]},${color[3]})`);
      g.addColorStop(0.55, `rgba(${color[0]},${color[1]},${color[2]},${color[3] * 0.45})`);
      g.addColorStop(1, `rgba(${color[0]},${color[1]},${color[2]},0)`);
      ctx.fillStyle = g;
      ctx.fillRect(x - radius * W, cy * H - radius * W, radius * W * 2, radius * W * 2);
    }
  }

  const colors = [
    [209, 222, 255],
    [235, 241, 255],
    [255, 239, 216],
    [255, 214, 176],
    [179, 202, 255],
    [226, 218, 205]
  ];

  function colorFor() {
    const primary = rnd();
    const c = primary < 0.46 ? colors[0] : primary < 0.72 ? colors[1] : primary < 0.87 ? colors[2] : primary < 0.95 ? colors[3] : colors[4];
    return c;
  }

  function drawStar(x, y, radius, alpha, color, glow = 0) {
    for (const dx of [-W, 0, W]) {
      const sx = x + dx;
      if (sx < -12 || sx > W + 12) continue;

      if (glow > 0) {
        const g = ctx.createRadialGradient(sx, y, 0, sx, y, radius * glow);
        g.addColorStop(0, `rgba(${color[0]},${color[1]},${color[2]},${alpha * 0.34})`);
        g.addColorStop(0.35, `rgba(${color[0]},${color[1]},${color[2]},${alpha * 0.10})`);
        g.addColorStop(1, `rgba(${color[0]},${color[1]},${color[2]},0)`);
        ctx.fillStyle = g;
        ctx.fillRect(sx - radius * glow, y - radius * glow, radius * glow * 2, radius * glow * 2);
      }

      ctx.beginPath();
      ctx.arc(sx, y, radius, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${color[0]},${color[1]},${color[2]},${alpha})`;
      ctx.fill();
    }
  }

  const bandY = (u) => H * (0.50 + 0.075 * Math.sin(u * Math.PI * 2 * 1.2 + 0.8) + 0.025 * Math.sin(u * Math.PI * 2 * 3.7));
  const gaussian = () => {
    let g = 0;
    for (let i = 0; i < 6; i++) g += rnd() * 2 - 1;
    return g / 6;
  };

  /* Milky Way: a shallow, dusty band of unresolved stars. */
  for (let i = 0; i < 2200; i++) {
    const u = rnd();
    const y = bandY(u) + gaussian() * H * 0.095;
    const radius = 0.28 + rnd() * 0.72;
    const alpha = 0.035 + rnd() * 0.16;
    drawStar(u * W, y, radius, alpha, colorFor());
  }

  /* Field stars: uniform on the sphere via asin(v). */
  for (let i = 0; i < 6500; i++) {
    const u = rnd();
    const v = Math.asin(2 * rnd() - 1) / Math.PI + 0.5;
    const y = (1 - v) * H;
    const radius = 0.25 + Math.pow(rnd(), 2.2) * 0.95;
    const alpha = 0.045 + rnd() * 0.28;
    drawStar(u * W, y, radius, alpha, colorFor());
  }

  /* A small cast of bright anchors, with soft optical glow. */
  for (let i = 0; i < 34; i++) {
    const u = rnd();
    const v = Math.asin(2 * rnd() - 1) / Math.PI + 0.5;
    const radius = 0.55 + rnd() * 0.85;
    drawStar(u * W, (1 - v) * H, radius, 0.38 + rnd() * 0.22, colorFor(), 3.0 + rnd() * 3.5);
  }

  /* A few four-point diffraction spikes. */
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 18; i++) {
    const u = rnd();
    const v = Math.asin(2 * rnd() - 1) / Math.PI + 0.5;
    const x = u * W;
    const y = (1 - v) * H;
    const c = colorFor();
    const len = 7 + rnd() * 11;
    const alpha = 0.18 + rnd() * 0.16;
    for (const dx of [-W, 0, W]) {
      const sx = x + dx;
      if (sx < -20 || sx > W + 20) continue;
      ctx.strokeStyle = `rgba(${c[0]},${c[1]},${c[2]},${alpha})`;
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(sx - len, y);
      ctx.lineTo(sx + len, y);
      ctx.moveTo(sx, y - len);
      ctx.lineTo(sx, y + len);
      ctx.stroke();
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  texture.needsUpdate = true;
  return texture;
}

function boot() {
  const stage = $('stage');

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      alpha: false,
      antialias: false,
      stencil: false,
      powerPreference: 'high-performance'
    });
  } catch (error) {
    showError(error);
    return;
  }

  if (!renderer.capabilities.isWebGL2) {
    showError(new Error('WebGL 2 is unavailable.'));
    return;
  }

  const compact = () => window.innerWidth / window.innerHeight < 0.82;
  const baseDistance = () => (compact() ? 46.0 : 34.0);

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, compact() ? 1.4 : 1.6));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.setClearColor(0x000000, 1);
  renderer.domElement.setAttribute('aria-hidden', 'true');
  renderer.domElement.addEventListener('contextmenu', (event) => event.preventDefault());
  stage.appendChild(renderer.domElement);

  const camera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 0.1, 160);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 0, 0);
  controls.enablePan = false;
  controls.enableDamping = true;
  controls.dampingFactor = 0.055;
  controls.autoRotate = state.autoOrbit;
  controls.autoRotateSpeed = 0.16;
  controls.rotateSpeed = 0.36;
  controls.enableZoom = false;
  controls.minDistance = compact() ? 30.0 : 24.0;
  controls.maxDistance = compact() ? 96.0 : 80.0;
  controls.minPolarAngle = 0.055;
  controls.maxPolarAngle = Math.PI - 0.055;

  camera.position.setFromSpherical(new THREE.Spherical(baseDistance(), THREE.MathUtils.degToRad(VIEWS.orbital.phi), VIEWS.orbital.theta));
  camera.lookAt(controls.target);

  const quadScene = new THREE.Scene();
  const quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const starMap = createStarMap(renderer);

  const uniforms = {
    uResolution: { value: new THREE.Vector2(1, 1) },
    uTime: { value: 0 },
    uCamPos: { value: new THREE.Vector3() },
    uCamBasis: { value: new THREE.Matrix3() },
    uTanHalfFov: { value: Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)) },
    uStarMap: { value: starMap },
    uDiskGain: { value: 1.0 },
    uDiskOuter: { value: 10.0 },
    uLens: { value: 1.0 }
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: fullscreenVertex,
    fragmentShader: blackHoleFragment,
    depthTest: false,
    depthWrite: false
  });

  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  quadScene.add(quad);

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(quadScene, quadCamera));

  const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.44, 0.20, 1.05);
  composer.addPass(bloom);

  const finish = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uTime: { value: 0 }
    },
    vertexShader: fullscreenVertex,
    fragmentShader: finishFragment
  });
  composer.addPass(finish);
  composer.addPass(new OutputPass());

  const basis = new THREE.Matrix3();
  const spherical = new THREE.Spherical();
  const bufferSize = new THREE.Vector2();
  const zoomInput = $('zoom');
  const zoomOut = $('zoom-out');
  const diskSizeInput = $('disk-size');
  const diskSizeOut = $('disk-size-out');
  const playButton = $('play');
  const liveStatus = $('live-status');
  const liveCopy = liveStatus.querySelector('.live-copy');
  const telemetryLive = document.querySelector('.telemetry-live');
  const statInclination = $('stat-inclination');
  const statDistance = $('stat-distance');
  const statFlow = $('stat-flow');

  const signal = $('signal');
  const signalCtx = signal.getContext('2d');
  let signalW = 0;
  let signalH = 0;

  let tween = null;
  let lastCompact = compact();
  let cursorOnZoom = false;

  function resizeSignal() {
    const rect = signal.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    signalW = Math.max(1, Math.round(rect.width));
    signalH = Math.max(1, Math.round(rect.height));
    signal.width = Math.max(1, Math.round(signalW * dpr));
    signal.height = Math.max(1, Math.round(signalH * dpr));
    signalCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function drawSignal(t) {
    if (!signalW || !signalH) return;
    const ctx = signalCtx;
    const w = signalW;
    const h = signalH;
    ctx.clearRect(0, 0, w, h);

    const N = 96;
    const points = [];
    for (let i = 0; i < N; i++) {
      const u = i / (N - 1);
      const x = u * w;
      const pulseA = Math.exp(-Math.pow((u - 0.705) / 0.055, 2));
      const pulseB = Math.exp(-Math.pow((u - 0.782) / 0.042, 2)) * 0.44;
      let y = h * 0.5;
      y += Math.sin(u * 19.0 + t * 1.55) * h * 0.095;
      y += Math.sin(u * 47.0 - t * 2.25) * h * 0.046;
      y += Math.sin(u * 103.0 + t * 3.1) * h * 0.018;
      y -= (pulseA + pulseB) * h * 0.40;
      points.push([x, y]);
    }

    ctx.strokeStyle = 'rgba(237,229,214,0.64)';
    ctx.lineWidth = 0.85;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
    ctx.stroke();

    const last = points[points.length - 1];
    ctx.fillStyle = '#e3a164';
    ctx.beginPath();
    ctx.arc(last[0] - 1, last[1], 1.7, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(227,161,100,0.3)';
    ctx.fillRect(w - 0.6, h * 0.22, 0.6, h * 0.58);
  }

  function setLiveState() {
    playButton.classList.toggle('is-paused', state.paused);
    playButton.setAttribute('aria-pressed', String(state.paused));
    playButton.setAttribute('aria-label', state.paused ? 'Resume simulation' : 'Pause simulation');
    liveStatus.classList.toggle('is-paused', state.paused);
    if (liveCopy) liveCopy.textContent = state.paused ? 'Observatory paused' : 'Observatory live';
    if (telemetryLive) telemetryLive.textContent = state.paused ? 'Hold' : 'Live';
  }

  function targetSpherical(view) {
    const preset = VIEWS[view] || VIEWS.orbital;
    return new THREE.Spherical(
      baseDistance() * preset.factor,
      THREE.MathUtils.degToRad(preset.phi),
      preset.theta
    );
  }

  function setActivePreset(view) {
    document.querySelectorAll('[data-view]').forEach((button) => {
      const active = button.dataset.view === view;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
  }

  function applyView(view, instant = false) {
    state.activeView = view;
    setActivePreset(view);
    const to = targetSpherical(view);
    const from = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));

    let dTheta = to.theta - from.theta;
    while (dTheta > Math.PI) dTheta -= Math.PI * 2;
    while (dTheta < -Math.PI) dTheta += Math.PI * 2;

    if (instant || reducedMotion) {
      tween = null;
      spherical.set(to.radius, to.phi, to.theta);
      camera.position.setFromSpherical(spherical).add(controls.target);
      camera.lookAt(controls.target);
      controls.update();
      return;
    }

    tween = {
      from,
      to,
      dTheta,
      t: 0,
      duration: 1.7
    };
  }

  function updateTween(dt) {
    if (!tween) return;
    tween.t = Math.min(1, tween.t + dt / tween.duration);
    const e = easeOutCubic(tween.t);
    spherical.set(
      lerp(tween.from.radius, tween.to.radius, e),
      lerp(tween.from.phi, tween.to.phi, e),
      tween.from.theta + tween.dTheta * e
    );
    camera.position.setFromSpherical(spherical).add(controls.target);
    camera.lookAt(controls.target);
    if (tween.t >= 1) tween = null;
  }

  function minDistance() {
    return compact() ? 30.0 : 24.0;
  }

  function maxDistance() {
    return compact() ? 96.0 : 80.0;
  }

  function baseFov() {
    return compact() ? 66 : 38;
  }

  function applyZoom() {
    const halfBase = THREE.MathUtils.degToRad(baseFov() * 0.5);
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(halfBase) / state.zoom));
    camera.updateProjectionMatrix();
  }

  function setZoom(value) {
    state.zoom = clamp(value, 0.5, 2.0);
    applyZoom();
    zoomOut.textContent = `${state.zoom.toFixed(1)}×`;
    zoomInput.value = String(Math.round(500 + 500 * Math.log2(state.zoom)));
  }

  function sliderToZoom(value) {
    return Math.pow(2, (value - 500) / 500);
  }

  function syncTelemetry() {
    spherical.setFromVector3(camera.position.clone().sub(controls.target));
    const inclination = 90 - THREE.MathUtils.radToDeg(spherical.phi);
    const distance = spherical.radius;
    statInclination.textContent = `${Math.abs(inclination).toFixed(1)}°`;
    statDistance.textContent = distance.toFixed(1);
    statFlow.textContent = state.paused ? '0.00' : '1.00';

    zoomOut.textContent = `${state.zoom.toFixed(1)}×`;
    drawSignal(state.time);
    cursorOnZoom = false;
  }

  function updateSize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const nowCompact = w / h < 0.82;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);

    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h);
    composer.setPixelRatio(dpr);
    composer.setSize(w, h);

    camera.aspect = w / h;
    applyZoom();
    controls.minDistance = nowCompact ? 30.0 : 24.0;
    controls.maxDistance = nowCompact ? 96.0 : 80.0;

    renderer.getDrawingBufferSize(bufferSize);
    uniforms.uResolution.value.copy(bufferSize);
    finish.uniforms.uResolution.value.copy(bufferSize);

    if (lastCompact !== nowCompact) {
      lastCompact = nowCompact;
      if (!state.interacted) applyView(state.activeView, true);
    }

    resizeSignal();
  }

  function setPaused(paused) {
    state.paused = paused;
    setLiveState();
    syncTelemetry();
  }

  function openInfo() {
    const panel = $('info-panel');
    const toggle = $('info-toggle');
    panel.classList.add('is-open');
    panel.setAttribute('aria-hidden', 'false');
    toggle.setAttribute('aria-expanded', 'true');
    $('info-close').focus({ preventScroll: true });
  }

  function closeInfo() {
    const panel = $('info-panel');
    const toggle = $('info-toggle');
    panel.classList.remove('is-open');
    panel.setAttribute('aria-hidden', 'true');
    toggle.setAttribute('aria-expanded', 'false');
    toggle.focus({ preventScroll: true });
  }

  const tunePanel = $('tune-panel');
  const tuneToggle = $('tune-toggle');
  const tuneDefaults = { strength: 0.44, radius: 0.20, threshold: 1.05, disk: 1.0, size: 10.0, lens: 1.0, orbit: 0.16 };
  const tuneOutputs = {
    strength: 'tune-bloom-strength-out',
    radius: 'tune-bloom-radius-out',
    threshold: 'tune-bloom-threshold-out',
    disk: 'tune-disk-out',
    size: 'tune-disk-size-out',
    lens: 'tune-lens-out',
    orbit: 'tune-orbit-out'
  };

  function setAutoOrbit(on) {
    state.autoOrbit = Boolean(on);
    controls.autoRotate = state.autoOrbit;
    $('auto-orbit').setAttribute('aria-pressed', String(state.autoOrbit));
    $('auto-orbit').classList.toggle('is-active', state.autoOrbit);
  }

  function applyTune(key, value) {
    if (key === 'strength') bloom.strength = value;
    if (key === 'radius') bloom.radius = value;
    if (key === 'threshold') bloom.threshold = value;
    if (key === 'disk') uniforms.uDiskGain.value = value;
    if (key === 'size') {
      uniforms.uDiskOuter.value = value;
      diskSizeInput.value = String(value);
      diskSizeOut.textContent = value.toFixed(1);
    }
    if (key === 'lens') uniforms.uLens.value = value;
    if (key === 'orbit') controls.autoRotateSpeed = value;
    const output = $(tuneOutputs[key]);
    if (output) output.textContent = value.toFixed(2);
  }

  function setTuneOpen(open) {
    tunePanel.classList.toggle('is-open', open);
    tunePanel.setAttribute('aria-hidden', String(!open));
    tuneToggle.setAttribute('aria-expanded', String(open));
  }

  document.querySelectorAll('[data-tune]').forEach((input) => {
    input.addEventListener('input', () => applyTune(input.dataset.tune, Number(input.value)));
  });
  diskSizeInput.addEventListener('input', () => applyTune('size', Number(diskSizeInput.value)));

  tuneToggle.addEventListener('click', () => setTuneOpen(!tunePanel.classList.contains('is-open')));
  $('tune-close').addEventListener('click', () => setTuneOpen(false));
  $('tune-reset').addEventListener('click', () => {
    for (const [key, value] of Object.entries(tuneDefaults)) {
      const input = document.querySelector(`[data-tune="${key}"]`);
      if (input) input.value = String(value);
      applyTune(key, value);
    }
    setAutoOrbit(true);
  });
  $('auto-orbit').addEventListener('click', () => setAutoOrbit(!state.autoOrbit));

  document.querySelectorAll('[data-view]').forEach((button) => {
    button.addEventListener('click', () => {
      state.interacted = true;
      applyView(button.dataset.view);
    });
  });

  playButton.addEventListener('click', () => setPaused(!state.paused));
  $('reset').addEventListener('click', () => {
    state.interacted = true;
    applyView('orbital');
  });

  $('fullscreen').addEventListener('click', async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch (error) {
      console.warn('[EVENTIDE] Fullscreen unavailable:', error);
    }
  });

  document.addEventListener('fullscreenchange', () => {
    $('fullscreen').setAttribute('aria-label', document.fullscreenElement ? 'Exit full screen' : 'Enter full screen');
  });

  zoomInput.addEventListener('pointerdown', () => { cursorOnZoom = true; });
  zoomInput.addEventListener('input', () => {
    setZoom(sliderToZoom(Number(zoomInput.value)));
    state.interacted = true;
    syncTelemetry();
  });
  zoomInput.addEventListener('change', () => { cursorOnZoom = false; });
  zoomInput.addEventListener('pointerup', () => { cursorOnZoom = false; });
  zoomInput.addEventListener('pointercancel', () => { cursorOnZoom = false; });

  renderer.domElement.addEventListener('wheel', (event) => {
    event.preventDefault();
    setZoom(state.zoom * Math.exp(-event.deltaY * 0.0012));
    state.interacted = true;
  }, { passive: false });

  let pinchSpan = 0;
  renderer.domElement.addEventListener('touchstart', (event) => {
    if (event.touches.length === 2) {
      pinchSpan = Math.hypot(
        event.touches[0].clientX - event.touches[1].clientX,
        event.touches[0].clientY - event.touches[1].clientY
      );
    }
  }, { passive: true });
  renderer.domElement.addEventListener('touchmove', (event) => {
    if (event.touches.length !== 2 || pinchSpan === 0) return;
    const span = Math.hypot(
      event.touches[0].clientX - event.touches[1].clientX,
      event.touches[0].clientY - event.touches[1].clientY
    );
    setZoom(state.zoom * span / pinchSpan);
    pinchSpan = span;
    state.interacted = true;
    event.preventDefault();
  }, { passive: false });
  renderer.domElement.addEventListener('touchend', () => { pinchSpan = 0; }, { passive: true });

  $('info-toggle').addEventListener('click', openInfo);
  $('info-close').addEventListener('click', closeInfo);
  document.querySelectorAll('[data-close-info]').forEach((element) => element.addEventListener('click', closeInfo));

  controls.addEventListener('start', () => {
    tween = null;
    state.interacted = true;
    setActivePreset(null);
  });

  document.addEventListener('keydown', (event) => {
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) {
      if (event.key === 'Escape') closeInfo();
      return;
    }

    // Keep Space/Enter native on focused buttons, but do not steal the
    // numeric view shortcuts after a button click.
    if (event.target instanceof HTMLButtonElement && (event.key === ' ' || event.key === 'Enter')) {
      return;
    }

    if (event.key === 'Escape') {
      closeInfo();
      return;
    }

    if (event.key === ' ' || event.code === 'Space') {
      event.preventDefault();
      setPaused(!state.paused);
      return;
    }

    const key = event.key.toLowerCase();
    if (key === '1' || key === '2' || key === '3') {
      const view = key === '1' ? 'orbital' : key === '2' ? 'edge' : 'polar';
      state.interacted = true;
      applyView(view);
    } else if (key === 'r') {
      state.interacted = true;
      applyView('orbital');
    } else if (key === 'f') {
      $('fullscreen').click();
    } else if (key === 'i') {
      openInfo();
    }
  });

  window.addEventListener('resize', updateSize, { passive: true });

  /* First paint: compile the shader, then reveal the exhibition. */
  updateSize();
  setLiveState();
  setAutoOrbit(state.autoOrbit);
  applyView('orbital', true);
  syncTelemetry();

  const wallClock = { last: performance.now(), ui: 0 };

  function frame() {
    const now = performance.now();
    const dt = clamp((now - wallClock.last) / 1000, 0, 0.05);
    wallClock.last = now;
    state.wall += dt;
    if (!state.paused) state.time += dt;

    updateTween(dt);
    controls.update(dt);
    camera.updateMatrixWorld();

    uniforms.uTime.value = state.time;
    uniforms.uCamPos.value.copy(camera.position);
    basis.setFromMatrix4(camera.matrixWorld);
    uniforms.uCamBasis.value.copy(basis);
    uniforms.uTanHalfFov.value = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
    finish.uniforms.uTime.value = state.wall;

    composer.render();

    wallClock.ui += dt;
    if (wallClock.ui > 0.09) {
      wallClock.ui = 0;
      syncTelemetry();
    }
  }

  renderer.setAnimationLoop(frame);

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      document.body.classList.add('is-ready');
      state.ready = true;
      window.__gargantuaReady = true;
      window.__eventideReady = true;
      document.body.dataset.ready = 'true';
      const gl = renderer.getContext();
      console.info('[GARGANTUA V2.1] longer-horizon ray tracer ready.', {
        renderer: gl.getParameter(gl.RENDERER),
        pixelRatio: renderer.getPixelRatio(),
        disk: '2.2–10 rs (adjustable)',
        controls: 'OrbitControls'
      });
    });
  });

  const instrument = {
    state,
    camera,
    controls,
    renderer,
    composer,
    material,
    setView: (view) => applyView(view, true),
    setPaused,
    openInfo,
    closeInfo,
    get info() {
      return {
        ready: state.ready,
        paused: state.paused,
        activeView: state.activeView,
        distance: camera.position.length(),
        fov: camera.fov,
        calls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        pixelRatio: renderer.getPixelRatio()
      };
    }
  };
  window.__gargantua = instrument;
  window.__eventide = instrument;
}

try {
  boot();
} catch (error) {
  showError(error);
}
