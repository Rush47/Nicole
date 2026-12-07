import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Camera, ChevronDown, ChevronUp, Layers, Monitor, Orbit } from 'lucide-react';
import { MEDIA_ASSETS } from '../constants/mediaAssets';
import type { Ue5CameraPreset, Ue5RenderMode, VmTransmissionState } from '../types/transmission';

interface UnrealEngineViewportProps {
  state: VmTransmissionState;
  renderMode: Ue5RenderMode;
  cameraPreset: Ue5CameraPreset;
  onRenderModeChange: (mode: Ue5RenderMode) => void;
  onCameraPresetChange: (preset: Ue5CameraPreset) => void;
  onCaptureDataUrl?: (dataUrl: string) => void;
}

const _targetPos = new THREE.Vector3();
const _targetLook = new THREE.Vector3();

const CAMERA_PRESETS: Record<
  Ue5CameraPreset,
  { pos: [number, number, number]; look: [number, number, number]; label: string }
> = {
  orbital: { pos: [7.6, 4.1, 8.8], look: [0, 0.2, 0], label: 'Orbitalna' },
  'vm-rack': { pos: [0.3, 1.35, 4.4], look: [0, 0.55, 0], label: 'Moduł VM' },
  'lucy-relay': { pos: [5.4, 2.2, -5.2], look: [2.8, 0.7, -2.5], label: 'Lucy_01' },
};

function detectSoftwareGl(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function drawHoloscreenTexture(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  state: VmTransmissionState
): void {
  ctx.fillStyle = '#060c17';
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = '#0ea5e9';
  ctx.lineWidth = 3;
  ctx.strokeRect(8, 8, width - 16, height - 16);

  ctx.fillStyle = '#0f1c30';
  ctx.fillRect(10, 10, width - 20, 44);

  ctx.fillStyle = '#38bdf8';
  ctx.font = '700 18px "JetBrains Mono", monospace';
  ctx.fillText(`UNREAL ENGINE 5.6 ENTERPRISE APEX :: ${state.endpoint.vmName}`, 24, 38);

  const isAirGap = Boolean(state.localLockdown?.active);
  ctx.fillStyle = isAirGap
    ? '#fbbf24'
    : state.doubleVpn.tunnelActive
      ? '#34d399'
      : '#fb7185';
  ctx.textAlign = 'right';
  ctx.fillText(
    isAirGap
      ? 'AIR-GAP LOKALNY'
      : state.doubleVpn.tunnelActive
        ? 'DOUBLE VPN OK'
        : 'KILL SWITCH',
    width - 24,
    38
  );
  ctx.textAlign = 'left';

  const r = state.resources;
  const m = state.metrics;

  const lines = [
    `HOST:  ${state.endpoint.stationName} (${state.endpoint.ipAddress})`,
    `vLLM:  ${state.vllmHybrid.telemetry.model}`,
    `NODE:  ${state.vllmHybrid.telemetry.activeNodeId ?? 'offline'} (${state.vllmHybrid.telemetry.usedFallback ? 'FALLBACK' : 'PRIMARY'})`,
    `CPU:   ${m.cpuPercent.toFixed(1)}% · ${r.allocatedVcpu}/${r.hostTotalVcpu} vCPU (${r.mode.toUpperCase()})`,
    `RAM:   ${m.memUsedGb.toFixed(1)} / ${r.allocatedRamGb} GiB · VRAM ${r.allocatedVramGb}/${r.hostTotalVramGb} GiB`,
    `FPS:   ${m.fps} FPS · BITRATE ${m.bitrateMbps.toFixed(2)} Mbps · FRAME #${m.frameSeq}`,
  ];

  ctx.font = '500 15px "JetBrains Mono", monospace';
  let y = 84;
  for (const line of lines) {
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(line, 24, y);
    y += 28;
  }

  // Recent console tail
  ctx.fillStyle = '#0b1322';
  ctx.fillRect(22, 256, width - 44, height - 278);
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(22, 256, width - 44, height - 278);

  ctx.font = '400 13px "JetBrains Mono", monospace';
  let cy = 280;
  for (const entry of state.consoleLines.slice(-4)) {
    ctx.fillStyle =
      entry.stream === 'input'
        ? '#22d3ee'
        : entry.stream === 'vllm'
          ? '#a5b4fc'
          : entry.stream === 'stderr'
            ? '#fb7185'
            : '#cbd5e1';
    ctx.fillText(entry.text.slice(0, 62), 34, cy);
    cy += 22;
  }
}

export const UnrealEngineViewport: React.FC<UnrealEngineViewportProps> = ({
  state,
  renderMode,
  cameraPreset,
  onRenderModeChange,
  onCameraPresetChange,
  onCaptureDataUrl,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef(state);
  const renderModeRef = useRef(renderMode);
  const cameraPresetRef = useRef(cameraPreset);
  const transitionActiveRef = useRef(false);
  const captureFnRef = useRef<(() => string | null) | null>(null);
  const requestRenderRef = useRef<(() => void) | null>(null);

  const [dockOpen, setDockOpen] = useState(true);
  const [webglLost, setWebglLost] = useState(false);

  stateRef.current = state;
  renderModeRef.current = renderMode;

  useEffect(() => {
    cameraPresetRef.current = cameraPreset;
    transitionActiveRef.current = true;
    requestRenderRef.current?.();
  }, [cameraPreset]);

  useEffect(() => {
    requestRenderRef.current?.();
  }, [renderMode, state.metrics.frameSeq, state.vllmHybrid.telemetry.usedFallback]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareGl();
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: false,
      });
    } catch {
      setWebglLost(true);
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const initW = Math.max(320, container.clientWidth);
    const initH = Math.max(200, container.clientHeight);
    renderer.setSize(initW, initH);

    container.innerHTML = '';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.appendChild(renderer.domElement);

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      setWebglLost(true);
    };
    const onContextRestored = () => {
      setWebglLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x050810);
    scene.fog = new THREE.FogExp2(0x050810, 0.024);

    // Mandatory studio environment map via RoomEnvironment
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(42, initW / initH, 0.1, 140);
    const initialPreset = CAMERA_PRESETS[cameraPresetRef.current];
    camera.position.set(...initialPreset.pos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...initialPreset.look);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.autoRotate = false;
    controls.minDistance = 2.8;
    controls.maxDistance = 19;
    controls.maxPolarAngle = Math.PI * 0.72;
    controls.update();

    // Three-point warm/cool aerospace lighting rig
    const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.2);
    keyLight.position.set(8, 11, 7);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.left = -8;
      keyLight.shadow.camera.right = 8;
      keyLight.shadow.camera.top = 8;
      keyLight.shadow.camera.bottom = -8;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const hemiLight = new THREE.HemisphereLight(0x7dd3fc, 0x0b1220, 0.85);
    scene.add(hemiLight);

    const rimLight = new THREE.DirectionalLight(0x22d3ee, 1.35);
    rimLight.position.set(-9, 4, -8);
    scene.add(rimLight);

    // Materials library (distinct metalness & roughness contrast)
    const hullTitaniumMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      metalness: 0.85,
      roughness: 0.26,
    });
    const darkCarbonMat = new THREE.MeshStandardMaterial({
      color: 0x111827,
      metalness: 0.35,
      roughness: 0.62,
    });
    const solarPanelMat = new THREE.MeshStandardMaterial({
      color: 0x0c2440,
      metalness: 0.65,
      roughness: 0.22,
    });
    const cyanBusMat = new THREE.MeshStandardMaterial({
      color: 0x06b6d4,
      emissive: 0x06b6d4,
      emissiveIntensity: 1.5,
      metalness: 0.2,
      roughness: 0.3,
    });
    const lucyBeaconMat = new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xf59e0b,
      emissiveIntensity: 1.4,
      metalness: 0.2,
      roughness: 0.25,
    });

    const wireframeMaterials: THREE.MeshStandardMaterial[] = [
      hullTitaniumMat,
      darkCarbonMat,
      solarPanelMat,
    ];

    // === Composite Model 1: orbital_station Linux_Shadow_SI_VM Core ===
    const stationGroup = new THREE.Group();
    scene.add(stationGroup);

    // 1. Primary octagonal compute chassis
    const coreHull = new THREE.Mesh(new THREE.CylinderGeometry(1.45, 1.65, 2.3, 8), hullTitaniumMat);
    coreHull.position.y = 0.45;
    coreHull.castShadow = !isSoftwareGl;
    coreHull.receiveShadow = !isSoftwareGl;
    stationGroup.add(coreHull);

    // 2. Upper command dome & comms mast
    const upperCap = new THREE.Mesh(new THREE.CylinderGeometry(0.82, 1.32, 0.55, 8), darkCarbonMat);
    upperCap.position.y = 1.85;
    stationGroup.add(upperCap);

    const commsMast = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.1, 1.15, 8), hullTitaniumMat);
    commsMast.position.y = 2.65;
    stationGroup.add(commsMast);

    const beaconTip = new THREE.Mesh(new THREE.OctahedronGeometry(0.14, 0), cyanBusMat);
    beaconTip.position.y = 3.28;
    stationGroup.add(beaconTip);

    // 3. Lower docking bay ring
    const lowerDock = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 0.72, 0.75, 8), darkCarbonMat);
    lowerDock.position.y = -1.05;
    stationGroup.add(lowerDock);

    // 4. Articulated twin solar / thermal radiator wings (left & right)
    for (const side of [-1, 1]) {
      const truss = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.14, 0.16), hullTitaniumMat);
      truss.position.set(side * 2.3, 0.45, 0);
      stationGroup.add(truss);

      const panelA = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.06, 1.05), solarPanelMat);
      panelA.position.set(side * 3.45, 0.45, 0.62);
      stationGroup.add(panelA);

      const panelB = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.06, 1.05), solarPanelMat);
      panelB.position.set(side * 3.45, 0.45, -0.62);
      stationGroup.add(panelB);

      const strip = new THREE.Mesh(new THREE.BoxGeometry(2.45, 0.08, 0.06), cyanBusMat);
      strip.position.set(side * 3.45, 0.45, 0);
      stationGroup.add(strip);
    }

    // 5. Rotating centrifuge telemetry ring + InstancedMesh nodes
    const ringGroup = new THREE.Group();
    ringGroup.position.y = 0.45;
    stationGroup.add(ringGroup);

    const torus = new THREE.Mesh(new THREE.TorusGeometry(2.45, 0.075, 12, 48), hullTitaniumMat);
    torus.rotation.x = Math.PI / 2;
    ringGroup.add(torus);

    const nodeCount = 24;
    const nodeGeo = new THREE.BoxGeometry(0.12, 0.12, 0.18);
    const ringNodes = new THREE.InstancedMesh(nodeGeo, cyanBusMat, nodeCount);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < nodeCount; i += 1) {
      const a = (i / nodeCount) * Math.PI * 2;
      dummy.position.set(Math.cos(a) * 2.45, 0, Math.sin(a) * 2.45);
      dummy.rotation.set(0, -a, 0);
      dummy.updateMatrix();
      ringNodes.setMatrixAt(i, dummy.matrix);
    }
    ringNodes.instanceMatrix.needsUpdate = true;
    ringNodes.computeBoundingSphere();
    ringGroup.add(ringNodes);

    // 6. Live VM Telemetry Holographic Screen mounted on front chassis
    const holoCanvas = document.createElement('canvas');
    holoCanvas.width = 768;
    holoCanvas.height = 420;
    const holoCtx = holoCanvas.getContext('2d');
    if (holoCtx) {
      drawHoloscreenTexture(holoCtx, holoCanvas.width, holoCanvas.height, stateRef.current);
    }
    const holoTexture = new THREE.CanvasTexture(holoCanvas);
    holoTexture.colorSpace = THREE.SRGBColorSpace;
    holoTexture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

    const holoScreenMat = new THREE.MeshBasicMaterial({
      map: holoTexture,
    });
    const holoFrame = new THREE.Mesh(new THREE.BoxGeometry(2.36, 1.32, 0.08), darkCarbonMat);
    holoFrame.position.set(0, 0.55, 1.72);
    stationGroup.add(holoFrame);

    const holoPlane = new THREE.Mesh(new THREE.PlaneGeometry(2.26, 1.22), holoScreenMat);
    holoPlane.position.set(0, 0.55, 1.77);
    stationGroup.add(holoPlane);

    // === Composite Model 2: Lucy_01 Fallback Relay Vessel ===
    const lucyGroup = new THREE.Group();
    lucyGroup.position.set(3.2, 0.9, -2.9);
    lucyGroup.rotation.y = -Math.PI * 0.35;
    scene.add(lucyGroup);

    const lucyBody = new THREE.Mesh(new THREE.ConeGeometry(0.36, 1.45, 6), hullTitaniumMat);
    lucyBody.rotation.x = Math.PI / 2;
    lucyGroup.add(lucyBody);

    const lucyWings = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.06, 0.45), darkCarbonMat);
    lucyWings.position.set(0, -0.02, -0.18);
    lucyGroup.add(lucyWings);

    const lucyThruster = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.28, 8), lucyBeaconMat);
    lucyThruster.rotation.x = Math.PI / 2;
    lucyThruster.position.set(0, 0, -0.78);
    lucyGroup.add(lucyThruster);

    // === Grounded Orbital Reference Grid + Planetary Horizon Arc ===
    const grid = new THREE.GridHelper(26, 26, 0x0e7490, 0x111c2e);
    grid.position.y = -1.65;
    scene.add(grid);

    const planetRim = new THREE.Mesh(
      new THREE.SphereGeometry(24, 36, 24),
      new THREE.MeshStandardMaterial({
        color: 0x0b1f3a,
        roughness: 0.85,
        metalness: 0.1,
      })
    );
    planetRim.position.set(0, -26.2, -7);
    scene.add(planetRim);

    // Instanced orbital starfield
    const starCount = 120;
    const starMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.08, 0.08, 0.08),
      new THREE.MeshBasicMaterial({ color: 0xcbd5e1 }),
      starCount
    );
    for (let i = 0; i < starCount; i += 1) {
      const theta = ((i * 137.5) % 360) * (Math.PI / 180);
      const radius = 18 + (i % 9) * 2.2;
      const sy = -1 + ((i * 17) % 16);
      dummy.position.set(Math.cos(theta) * radius, sy, Math.sin(theta) * radius);
      dummy.rotation.set(0, 0, 0);
      const s = 0.6 + (i % 3) * 0.4;
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      starMesh.setMatrixAt(i, dummy.matrix);
    }
    starMesh.instanceMatrix.needsUpdate = true;
    starMesh.computeBoundingSphere();
    scene.add(starMesh);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    let lastHoloSeq = -1;
    let frameId = 0;
    let disposed = false;
    let renderBusy = false;
    let renderDirty = false;
    const clock = new THREE.Clock();

    function syncSceneFromState(dt: number): void {
      const curState = stateRef.current;
      const curMode = renderModeRef.current;

      // Wireframe toggle for Nanite inspection mode
      const isWire = curMode === 'nanite-wireframe';
      for (const mat of wireframeMaterials) {
        if (mat.wireframe !== isWire) {
          mat.wireframe = isWire;
        }
      }

      // Update live telemetry texture whenever frameSeq changes
      if (holoCtx && curState.metrics.frameSeq !== lastHoloSeq) {
        lastHoloSeq = curState.metrics.frameSeq;
        drawHoloscreenTexture(holoCtx, holoCanvas.width, holoCanvas.height, curState);
        holoTexture.needsUpdate = true;
      }

      // Highlight Lucy_01 beacon when fallback is active
      lucyBeaconMat.emissiveIntensity = curState.vllmHybrid.telemetry.usedFallback ? 3.0 : 1.1;

      // Smooth orbital motion when not stopped/paused
      const linkAllowed = curState.doubleVpn.tunnelActive || Boolean(curState.localLockdown?.active);
      if (curState.powerState === 'RUNNING' && linkAllowed) {
        ringGroup.rotation.y += dt * 0.35;
        lucyGroup.position.y = 0.9 + Math.sin(clock.elapsedTime * 1.4) * 0.14;
      }

      // Smooth damped camera preset transitions
      if (transitionActiveRef.current) {
        const preset = CAMERA_PRESETS[cameraPresetRef.current];
        _targetPos.set(...preset.pos);
        _targetLook.set(...preset.look);
        if (isSoftwareGl) {
          camera.position.copy(_targetPos);
          controls.target.copy(_targetLook);
          transitionActiveRef.current = false;
        } else {
          camera.position.x = THREE.MathUtils.damp(camera.position.x, _targetPos.x, 6, dt);
          camera.position.y = THREE.MathUtils.damp(camera.position.y, _targetPos.y, 6, dt);
          camera.position.z = THREE.MathUtils.damp(camera.position.z, _targetPos.z, 6, dt);
          controls.target.x = THREE.MathUtils.damp(controls.target.x, _targetLook.x, 6, dt);
          controls.target.y = THREE.MathUtils.damp(controls.target.y, _targetLook.y, 6, dt);
          controls.target.z = THREE.MathUtils.damp(controls.target.z, _targetLook.z, 6, dt);
          if (camera.position.distanceTo(_targetPos) < 0.04) {
            transitionActiveRef.current = false;
          }
        }
      }

      controls.update();
    }

    function afterDraw(cb: () => void): void {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const st = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
        if (st === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function requestRender(): void {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = window.requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;
        const dt = Math.min(0.1, clock.getDelta());
        syncSceneFromState(dt);
        renderer.render(scene, camera);
        const done = () => {
          renderBusy = false;
          if (renderDirty && !disposed) {
            requestRender();
          }
        };
        if (isSoftwareGl) {
          afterDraw(done);
        } else {
          done();
        }
      });
    }

    requestRenderRef.current = requestRender;

    controls.addEventListener('start', () => {
      transitionActiveRef.current = false;
    });
    controls.addEventListener('change', () => {
      requestRender();
    });

    // Continuous smooth loop on GPU; paced on-demand / slow tick on software WebGL
    function tickGpu(): void {
      if (disposed) return;
      const dt = Math.min(0.05, clock.getDelta());
      syncSceneFromState(dt);
      renderer.render(scene, camera);
      frameId = window.requestAnimationFrame(tickGpu);
    }

    if (isSoftwareGl) {
      requestRender();
    } else {
      frameId = window.requestAnimationFrame(tickGpu);
    }

    captureFnRef.current = () => {
      if (disposed) return null;
      syncSceneFromState(0.016);
      renderer.render(scene, camera);
      return renderer.domElement.toDataURL('image/png');
    };

    const resizeObserver = new ResizeObserver(() => {
      if (disposed || !mountRef.current) return;
      const w = Math.max(320, mountRef.current.clientWidth);
      const h = Math.max(200, mountRef.current.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    });
    resizeObserver.observe(container);

    return () => {
      disposed = true;
      requestRenderRef.current = null;
      captureFnRef.current = null;
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      resizeObserver.disconnect();
      controls.dispose();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      holoTexture.dispose();
      envTex.dispose();
      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          mesh.geometry?.dispose();
          if (Array.isArray(mesh.material)) {
            mesh.material.forEach((m) => m.dispose());
          } else {
            mesh.material?.dispose();
          }
        }
      });
      renderer.dispose();
    };
  }, []);

  const handleCapture = useCallback(() => {
    const dataUrl = captureFnRef.current?.();
    if (dataUrl && onCaptureDataUrl) {
      onCaptureDataUrl(dataUrl);
    }
  }, [onCaptureDataUrl]);

  if (webglLost) {
    return (
      <div className="relative aspect-video w-full overflow-hidden bg-[#050810]">
        <img
          src={MEDIA_ASSETS.ue5_orbital_bay}
          alt="Podgląd zatoki obliczeniowej Unreal Engine 5.6 Enterprise Apex orbital_station"
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover opacity-85"
        />
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent p-4 text-xs font-mono text-slate-200">
          Unreal Engine 5.6 Enterprise Apex · tryb obrazu awaryjnego (WebGL niedostępny w tej przeglądarce)
        </div>
      </div>
    );
  }

  return (
    <div
      className="relative aspect-video w-full bg-[#050810] overflow-hidden"
      data-testid="ue5-viewport"
    >
      {/* Isolated WebGL canvas mount */}
      <div ref={mountRef} className="w-full h-full" />

      {/* Minimal Top-Left Unreal Engine Spec Label (no backdrop-blur over WebGL) */}
      <div className="pointer-events-none absolute top-3 left-3 z-10 bg-[#070a12]/90 border border-slate-800 px-3 py-1.5 text-[11px] font-mono text-slate-200 flex items-center gap-2">
        <span className="text-cyan-400 font-semibold">UNREAL ENGINE 5.6 ENTERPRISE APEX</span>
        <span className="text-slate-600">·</span>
        <span>{renderMode === 'nanite-wireframe' ? 'Nanite Tessellation Wireframe' : 'MegaLights + Lumen GI 3D'}</span>
        <span className="text-slate-600">·</span>
        <span className="tabular-nums">{state.metrics.fps} FPS</span>
      </div>

      {/* Collapsible Unified Bottom Control Dock (zero side-panel occlusion) */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 flex flex-col items-center max-w-[94%]">
        <button
          type="button"
          onClick={() => setDockOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 px-3 py-1 text-[11px] font-mono bg-[#0b101b]/95 border border-b-0 border-slate-700 text-slate-300 hover:text-cyan-300 cursor-pointer"
        >
          {dockOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          {dockOpen ? 'Ukryj panel UE5' : 'Pokaż panel UE5'}
        </button>

        {dockOpen && (
          <div className="bg-[#0b101b]/95 border border-slate-700 px-3 py-2 flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 text-xs font-mono">
            {/* Camera Presets */}
            <div className="flex items-center gap-1">
              <Orbit className="w-3.5 h-3.5 text-slate-400 mr-1" />
              {(Object.keys(CAMERA_PRESETS) as Ue5CameraPreset[]).map((presetId) => (
                <button
                  key={presetId}
                  type="button"
                  onClick={() => onCameraPresetChange(presetId)}
                  className={`px-2 py-1 transition-colors whitespace-nowrap cursor-pointer ${
                    cameraPreset === presetId
                      ? 'bg-cyan-500 text-slate-950 font-semibold'
                      : 'bg-[#131a27] text-slate-300 hover:text-white'
                  }`}
                >
                  {CAMERA_PRESETS[presetId].label}
                </button>
              ))}
            </div>

            {/* UE5 Render Modes */}
            <div className="flex items-center gap-1">
              <Layers className="w-3.5 h-3.5 text-slate-400 mr-1" />
              <button
                type="button"
                onClick={() => onRenderModeChange('lumen-3d')}
                className={`px-2 py-1 transition-colors whitespace-nowrap cursor-pointer ${
                  renderMode === 'lumen-3d'
                    ? 'bg-cyan-500 text-slate-950 font-semibold'
                    : 'bg-[#131a27] text-slate-300 hover:text-white'
                }`}
              >
                Lumen 3D
              </button>
              <button
                type="button"
                onClick={() => onRenderModeChange('nanite-wireframe')}
                className={`px-2 py-1 transition-colors whitespace-nowrap cursor-pointer ${
                  renderMode === 'nanite-wireframe'
                    ? 'bg-cyan-500 text-slate-950 font-semibold'
                    : 'bg-[#131a27] text-slate-300 hover:text-white'
                }`}
              >
                Nanite Siatka
              </button>
              <button
                type="button"
                onClick={() => onRenderModeChange('vm-2d-overlay')}
                className="inline-flex items-center gap-1 px-2 py-1 bg-[#131a27] text-slate-300 hover:text-cyan-300 whitespace-nowrap cursor-pointer"
              >
                <Monitor className="w-3 h-3" />
                Ekran VM 2D
              </button>
            </div>

            {onCaptureDataUrl && (
              <button
                type="button"
                onClick={handleCapture}
                className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#131a27] border border-slate-700 text-slate-200 hover:border-cyan-500 hover:text-cyan-300 whitespace-nowrap cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" />
                Zrzut UE5
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
