import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import * as THREE from "three";
import type { WorldSpec } from "@fathom/spec";
import { EYE_HEIGHT_M } from "@fathom/spec";
import { buildComparisonScene, buildScene, FixedSpeedLocomotion, lockComparisonScales, type BuiltScene, type RateScenePresentation } from "@fathom/renderer";
import { AVATAR_LOOKS, type AvatarLook } from "@fathom/renderer/avatar";
import { walkAudio } from "./walkAudio";
import { attachSceneAssets } from "./sceneAssets";
import type { RateExperience } from "./experiences";
import { altitudeBenchmarksFor } from "./altitude";

export type WalkProgress = { distanceM: number; totalM: number; elapsedSeconds: number; counts: number[]; laneDistancesM: number[]; laneTotalsM: number[]; ended: boolean };
type Props = { specs: WorldSpec[]; onProgress: (progress: WalkProgress) => void; onEnd: (elapsedSeconds: number) => void; onDroneFrame?: (frame: string) => void; onRevealStarted?: () => void; observationElapsedSeconds?: number; guessDistanceM?: number; rateExperience?: RateExperience; streamTimeScale?: 1 | 60; shareCubeEdgeM?: number; exploreAltitudeM?: number; altitudeMaxM?: number; onAltitudeChange?: (value: number) => void; guided: boolean; setGuided: (enabled: boolean) => void; vignette: boolean; setVignette: (enabled: boolean) => void; onBack?: () => void; active?: boolean; runId?: number; avatarLook?: AvatarLook };
type CanvasWithLookPointer = HTMLCanvasElement & { lookPointer?: number; lookX?: number; lookY?: number };

function screenAnchoredWorldPosition(anchor: THREE.Vector3, screenX: number, screenY: number, camera: THREE.PerspectiveCamera) {
  const cameraSpace = anchor.clone().applyMatrix4(camera.matrixWorldInverse);
  const depth = Math.max(0.1, -cameraSpace.z);
  const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  cameraSpace.x = (screenX * 2 - 1) * depth * tanHalfFov * camera.aspect;
  cameraSpace.y = (1 - screenY * 2) * depth * tanHalfFov;
  return cameraSpace.applyMatrix4(camera.matrixWorld);
}

function makeAltitudeLabel(text: string, extraTextures: THREE.Texture[]) {
  const canvas = document.createElement("canvas");
  canvas.width = 512; canvas.height = 96;
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  context.fillStyle = "rgba(245,247,239,.94)"; context.fillRect(0, 0, canvas.width, canvas.height);
  context.strokeStyle = "#9aaa9d"; context.lineWidth = 4; context.strokeRect(2, 2, canvas.width - 4, canvas.height - 4);
  context.fillStyle = "#31483c"; context.font = "600 30px Arial, sans-serif"; context.textAlign = "center"; context.textBaseline = "middle";
  context.fillText(text.slice(0, 34), canvas.width / 2, canvas.height / 2, canvas.width - 26);
  const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace; texture.needsUpdate = true;
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, sizeAttenuation: true });
  const sprite = new THREE.Sprite(material);
  sprite.name = `Altitude label: ${text}`; sprite.renderOrder = 12;
  sprite.onBeforeRender = (renderer, _scene, camera) => {
    const heightPx = Math.max(1, renderer.domElement.clientHeight);
    const distanceM = camera.position.distanceTo(sprite.getWorldPosition(new THREE.Vector3()));
    const worldHeight = distanceM * 2 * Math.tan(THREE.MathUtils.degToRad((camera as THREE.PerspectiveCamera).fov ?? 68) / 2) * 30 / heightPx;
    sprite.scale.set(worldHeight * (canvas.width / canvas.height), worldHeight, 1);
  };
  extraTextures.push(texture);
  return { sprite, material };
}

function makeBenchmarkProxy(label: string, heightM: number, position: THREE.Vector3, extras: { geometries: THREE.BufferGeometry[]; materials: THREE.Material[]; textures: THREE.Texture[] }) {
  const group = new THREE.Group();
  group.name = `Altitude landmark proxy: ${label}`;
  group.userData.fathomBenchmarkHeightM = heightM;
  const isPyramid = /great pyramid/i.test(label);
  group.userData.fathomLandmarkShape = isPyramid ? "square-pyramid" : "building-proxy";
  group.userData.fathomLandmarkOutline = isPyramid;
  const structure = new THREE.Group();
  structure.name = `Altitude landmark geometry: ${label}`;
  const baseColor = heightM < 20 ? 0x8e9d8f : heightM < 100 ? 0x748c80 : 0x637e74;
  const addBlock = (width: number, depth: number, height: number, y: number, material: THREE.Material) => {
    const geometry = new THREE.BoxGeometry(width, height, depth); extras.geometries.push(geometry);
    const block = new THREE.Mesh(geometry, material); block.position.y = y + height / 2; structure.add(block);
  };
  if (isPyramid) {
    const geometry = new THREE.ConeGeometry(heightM * 1.18, heightM, 4, 1, false);
    geometry.rotateY(Math.PI / 4);
    const outlineGeometry = new THREE.EdgesGeometry(geometry, 1);
    geometry.dispose();
    extras.geometries.push(outlineGeometry);
    const outlineMaterial = new THREE.LineBasicMaterial({ color: baseColor, transparent: true, opacity: 0.82, depthTest: false });
    extras.materials.push(outlineMaterial);
    const pyramid = new THREE.LineSegments(outlineGeometry, outlineMaterial);
    pyramid.position.y = heightM / 2;
    pyramid.name = `Square pyramid outline: ${label}`;
    pyramid.renderOrder = 2;
    structure.add(pyramid);
  }
  else {
    const material = new THREE.MeshStandardMaterial({ color: baseColor, roughness: 0.9 }); extras.materials.push(material);
    if (heightM > 100) { addBlock(26, 24, 12, 0, material); addBlock(14, 14, heightM - 12, 12, material); }
    else if (heightM > 25) { addBlock(34, 18, heightM, 0, material); addBlock(42, 20, 3, 0, material); }
    else addBlock(20, 16, heightM, 0, material);
  }
  group.add(structure); group.userData.fathomStructure = structure;
  const labelSprite = makeAltitudeLabel(`${label} · ${heightM} m`, extras.textures);
  if (labelSprite) {
    extras.materials.push(labelSprite.material);
    labelSprite.sprite.position.y = heightM + Math.max(5, heightM * 0.04);
    labelSprite.sprite.userData.fathomAnchorPosition = labelSprite.sprite.position.clone();
    group.add(labelSprite.sprite);
    group.userData.fathomLabelSprite = labelSprite.sprite;
    const leaderGeometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    const leaderMaterial = new THREE.LineBasicMaterial({ color: 0x49685b, transparent: true, opacity: 0.56, depthTest: false });
    const leader = new THREE.Line(leaderGeometry, leaderMaterial); leader.name = `Altitude label leader: ${label}`; leader.visible = false; leader.renderOrder = 11;
    group.add(leader); group.userData.fathomLabelLeader = leader;
    extras.geometries.push(leaderGeometry); extras.materials.push(leaderMaterial);
  }
  group.position.copy(position);
  return group;
}

function makeOutline(widthM: number, depthM: number, centerX: number, centerZ: number, y: number, color: number, extras: { geometries: THREE.BufferGeometry[]; materials: THREE.Material[] }) {
  const points = [
    new THREE.Vector3(centerX - widthM / 2, y, centerZ - depthM / 2), new THREE.Vector3(centerX + widthM / 2, y, centerZ - depthM / 2),
    new THREE.Vector3(centerX + widthM / 2, y, centerZ + depthM / 2), new THREE.Vector3(centerX - widthM / 2, y, centerZ + depthM / 2)
  ];
  const geometry = new THREE.BufferGeometry().setFromPoints(points); extras.geometries.push(geometry);
  const material = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.94, depthTest: false }); extras.materials.push(material);
  return new THREE.LineLoop(geometry, material);
}

function buildAltitudeLandmarks(scene: THREE.Scene, spec: WorldSpec, endX: number, geometries: THREE.BufferGeometry[], materials: THREE.Material[], textures: THREE.Texture[]) {
  const group = new THREE.Group(); group.name = "Fathom altitude height proxies"; group.visible = false;
  const width = spec.encoding.embodiment.footprint?.widthM ?? spec.encoding.layout.pathLengthM;
  const isPopulation = /people|person|population|resident|worker|student|visitor|hunger/i.test(`${spec.quantity.subject} ${spec.quantity.unit}`);
  const depth = isPopulation ? Math.max(80, width * 0.9) : spec.encoding.embodiment.footprint?.depthM ?? spec.encoding.layout.laneWidthM;
  const extras = { geometries, materials, textures };
  const benchmarks = altitudeBenchmarksFor(spec);
  benchmarks.forEach((benchmark) => {
    const position = new THREE.Vector3(Math.min(width - 5, Math.max(0, endX + 5)), 0, -depth * 0.4);
    group.add(makeBenchmarkProxy(benchmark.label, benchmark.value, position, extras));
  });
  scene.add(group);
  return group;
}

function buildAltitudeFullExtent(scene: THREE.Scene, spec: WorldSpec, geometries: THREE.BufferGeometry[], materials: THREE.Material[], textures: THREE.Texture[], fullYearContext = false) {
  const full = new THREE.Group(); full.name = "Fathom full-extent comparisons"; full.visible = false;
  const width = spec.encoding.embodiment.footprint?.widthM ?? spec.encoding.layout.pathLengthM;
  const isPopulation = /people|person|population|resident|worker|student|visitor|hunger/i.test(`${spec.quantity.subject} ${spec.quantity.unit}`);
  const depth = isPopulation ? Math.max(80, width * 0.9) : spec.encoding.embodiment.footprint?.depthM ?? spec.encoding.layout.laneWidthM;
  const boundary = makeOutline(width, depth, width / 2, 0, 1.38, 0x315e53, { geometries, materials });
  boundary.name = "Full field boundary"; full.add(boundary);
  if (fullYearContext) {
    const yearLabel = makeAltitudeLabel("One year, if gathered", textures);
    if (yearLabel) { materials.push(yearLabel.material); yearLabel.sprite.position.set(width * 0.52, 2.2, -depth * 0.32); yearLabel.sprite.userData.fathomAnchorPosition = yearLabel.sprite.position.clone(); full.add(yearLabel.sprite); }
    const observedPileX = width > 100 ? width - 9.7 : 17.2;
    const observedPileZ = 5.5;
    const fieldSurfaceY = spec.encoding.embodiment.depthM ?? 0.8;
    const observedPile = new THREE.Mesh(new THREE.TorusGeometry(4.1, 0.45, 8, 48), new THREE.MeshBasicMaterial({ color: 0xe97d46, depthTest: false }));
    observedPile.name = "Observed 30-minute pile marker"; observedPile.rotation.x = Math.PI / 2; observedPile.position.set(observedPileX, fieldSurfaceY + 0.08, observedPileZ); observedPile.renderOrder = 11;
    geometries.push(observedPile.geometry); materials.push(observedPile.material as THREE.Material); full.add(observedPile);
    const observedLabel = makeAltitudeLabel("30-minute observed pile", textures);
    if (observedLabel) {
      materials.push(observedLabel.material); observedLabel.sprite.position.set(width * 0.25, fieldSurfaceY + 2.2, Math.max(24, depth * 0.08)); observedLabel.sprite.userData.fathomAnchorPosition = observedLabel.sprite.position.clone(); full.add(observedLabel.sprite);
      const leaderGeometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(observedPileX, fieldSurfaceY + 0.3, observedPileZ), new THREE.Vector3(observedLabel.sprite.position.x, fieldSurfaceY + 0.3, observedLabel.sprite.position.z)]);
      const leaderMaterial = new THREE.LineBasicMaterial({ color: 0xe97d46, depthTest: false, transparent: true, opacity: 0.9 });
      const leader = new THREE.Line(leaderGeometry, leaderMaterial); leader.name = "Observed pile label leader"; leader.renderOrder = 12; full.add(leader);
      geometries.push(leaderGeometry); materials.push(leaderMaterial);
    }
  }
  const area = spec.assumptions.find((assumption) => assumption.key === "semakau_area_m2")?.value;
  if (area && spec.sources[spec.assumptions.find((assumption) => assumption.key === "semakau_area_m2")!.sourceIndex]?.verified) {
    const side = Math.sqrt(area);
    const centerX = width * 0.9;
    const centerZ = depth / 2 + side / 2 + 90;
    const planeGeometry = new THREE.PlaneGeometry(side, side); geometries.push(planeGeometry);
    const planeMaterial = new THREE.MeshBasicMaterial({ color: 0x76a28d, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false }); materials.push(planeMaterial);
    const plane = new THREE.Mesh(planeGeometry, planeMaterial); plane.rotation.x = -Math.PI / 2; plane.position.set(centerX, 0.025, centerZ); full.add(plane);
    const outline = makeOutline(side, side, centerX, centerZ, 0.06, 0x267568, { geometries, materials });
    outline.name = "Semakau Landfill area outline"; full.add(outline);
    const label = makeAltitudeLabel(`Semakau Landfill · ${(area / 1_000_000).toFixed(1)} km²`, textures);
    if (label) {
      materials.push(label.material); label.sprite.position.set(centerX, 2.2, centerZ); label.sprite.userData.fathomAnchorPosition = label.sprite.position.clone(); full.add(label.sprite);
      const leaderGeometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(centerX, 0.06, centerZ), new THREE.Vector3(centerX, 2.2, centerZ)]);
      const leaderMaterial = new THREE.LineBasicMaterial({ color: 0x267568, depthTest: false, transparent: true, opacity: 0.72 });
      const leader = new THREE.Line(leaderGeometry, leaderMaterial); leader.name = "Semakau area label leader"; leader.renderOrder = 12; full.add(leader);
      geometries.push(leaderGeometry); materials.push(leaderMaterial);
    }
  }
  scene.add(full);
  return full;
}

function makeCrowdDotField(scene: THREE.Scene, crowds: THREE.InstancedMesh[], groupSize: number, geometries: THREE.BufferGeometry[], materials: THREE.Material[], textures: THREE.Texture[], width: number, depth: number) {
  const count = crowds.reduce((sum, crowd) => sum + crowd.count, 0);
  if (!count) return undefined;
  const fieldWidth = Math.max(1, width);
  const fieldDepth = Math.max(1, depth);
  const geometry = new THREE.BufferGeometry();
  const gridColumns = Math.ceil(Math.sqrt(count * fieldWidth / fieldDepth));
  const gridRows = Math.ceil(count / gridColumns);
  const positions = new Float32Array(count * 3);
  for (let index = 0; index < count; index++) {
    const column = index % gridColumns;
    const row = Math.floor(index / gridColumns);
    const x = fieldWidth * (gridColumns === 1 ? 0.5 : 0.04 + 0.92 * column / (gridColumns - 1));
    const z = fieldDepth * (gridRows === 1 ? 0.5 : -0.46 + 0.92 * row / (gridRows - 1));
    positions.set([x, 0.22, z], index * 3);
  }
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.computeBoundingSphere();
  const markerCanvas = document.createElement("canvas"); markerCanvas.width = 32; markerCanvas.height = 32;
  const context = markerCanvas.getContext("2d");
  if (context) {
    context.beginPath(); context.arc(16, 16, 14, 0, Math.PI * 2); context.fillStyle = "#173d34"; context.fill();
    context.lineWidth = 3; context.strokeStyle = "#f7f3e8"; context.stroke();
  }
  const markerTexture = new THREE.CanvasTexture(markerCanvas); markerTexture.colorSpace = THREE.SRGBColorSpace; markerTexture.minFilter = THREE.LinearFilter; markerTexture.magFilter = THREE.LinearFilter; textures.push(markerTexture);
  const material = new THREE.PointsMaterial({ color: 0xffffff, map: markerTexture, alphaTest: 0.08, size: 8, sizeAttenuation: false, transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
  geometries.push(geometry); materials.push(material);
  const fieldGeometry = new THREE.PlaneGeometry(fieldWidth, fieldDepth);
  const fieldMaterial = new THREE.MeshStandardMaterial({ color: 0x9cae91, roughness: 0.98, metalness: 0, transparent: true, opacity: 0.74, depthWrite: false });
  geometries.push(fieldGeometry); materials.push(fieldMaterial);
  const field = new THREE.Mesh(fieldGeometry, fieldMaterial); field.name = "Fathom altitude crowd field"; field.rotation.x = -Math.PI / 2; field.position.set(fieldWidth / 2, 0.025, 0); field.visible = false; field.renderOrder = 3;
  scene.add(field);
  const dots = new THREE.Points(geometry, material);
  dots.name = "Fathom altitude crowd dot impostors"; dots.userData.peoplePerDot = groupSize; dots.userData.fieldWidthM = fieldWidth; dots.userData.fieldDepthM = fieldDepth; dots.visible = false; dots.frustumCulled = false; dots.renderOrder = 13;
  scene.add(dots);
  return { dots, field };
}

function initialWebGLPreference() {
  try {
    if (new URLSearchParams(window.location.search).get("renderer") === "webgl") {
      window.localStorage.setItem("fathom-renderer", "webgl");
      return true;
    }
    return window.localStorage.getItem("fathom-renderer") === "webgl";
  } catch { return false; }
}
const QUALITY_NAMES = ["Ultra", "High", "Medium", "Low", "Fallback"] as const;
const QUALITY_PIXEL_CAP = [2, 1.6, 1.25, 0.95, 0.68] as const;
function initialQualityIndex(storageKey: string, mobile: boolean) {
  try {
    const stored = Number(window.localStorage.getItem(storageKey));
    if (Number.isInteger(stored) && stored >= 0 && stored < QUALITY_NAMES.length) return stored;
  } catch { /* Use an adaptive default when local storage is unavailable. */ }
  return mobile ? 2 : 1;
}

export function WalkCanvas({ specs, onProgress, onEnd, onDroneFrame, onRevealStarted, observationElapsedSeconds, guessDistanceM, rateExperience, streamTimeScale = 1, shareCubeEdgeM, exploreAltitudeM, altitudeMaxM = 200, onAltitudeChange, guided, setGuided, vignette, setVignette, onBack, active = true, runId = 0, avatarLook = AVATAR_LOOKS[0]! }: Props) {
  const touchInputAvailable = typeof window !== "undefined" && (navigator.maxTouchPoints > 0 || window.matchMedia("(pointer: coarse)").matches);
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasMountRef = useRef<HTMLDivElement>(null);
  const sharePersonCalloutRef = useRef<HTMLDivElement>(null);
  const shareCubeReturnToPersonRef = useRef<() => void>(() => {});
  const specsRef = useRef(specs);
  specsRef.current = specs;
  const [renderMode, setRenderMode] = useState("starting");
  const [rendererError, setRendererError] = useState("");
  const [rendererReason, setRendererReason] = useState("");
  const [forceWebGL, setForceWebGL] = useState(initialWebGLPreference);
  const [touch, setTouch] = useState({ forward: false, backward: false, left: false, right: false });
  const [stick, setStick] = useState({ x: 0, y: 0 });
  const stickPointer = useRef<number | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [revealing, setRevealing] = useState(false);
  const [thirdPerson, setThirdPerson] = useState(true);
  const [qualityTier, setQualityTier] = useState("High");
  const [isFullscreen, setIsFullscreen] = useState(() => document.fullscreenElement !== null);
  const controlsRef = useRef({ guided, touch });
  const callbacksRef = useRef({ onProgress, onEnd, onDroneFrame, onRevealStarted, onAltitudeChange });
  const activeRef = useRef(active);
  const altitudeRef = useRef(exploreAltitudeM);
  const altitudeMaxRef = useRef(altitudeMaxM);
  const resumeAnimationRef = useRef<() => void>(() => {});
  const cameraModeRef = useRef(true);
  const [muted, setMuted] = useState(() => walkAudio.muted());
  controlsRef.current = { guided, touch };
  callbacksRef.current = { onProgress, onEnd, onDroneFrame, onRevealStarted, onAltitudeChange };
  activeRef.current = active;
  altitudeRef.current = exploreAltitudeM;
  altitudeMaxRef.current = altitudeMaxM;
  cameraModeRef.current = thirdPerson;
  useEffect(() => {
    const update = () => setIsFullscreen(document.fullscreenElement !== null);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);
  const specKey = specs.map((spec) => spec.id).join("|");
  const shareCubeMode = shareCubeEdgeM !== undefined;
  const personHeightCalloutMode = shareCubeMode || Boolean(rateExperience?.volumePerSecond);
  const fullYearAltitudeContext = Boolean(rateExperience && exploreAltitudeM !== undefined);
  const streamWorld = Boolean(rateExperience) || specs.length > 0 && specs.every((spec) => spec.encoding.embodiment.mode === "stand_in_stream");
  const kitId = specs[0]?.encoding.embodiment.kitId;
  const environmentId = specs[0]?.encoding.embodiment.environmentId;
  const coastal = environmentId === "singapore_coast" || environmentId === "open_ocean";
  const soundCaption = streamWorld
    ? "Stand still · items arrive at the sourced rate · the observation window is shown on screen"
    : specs[0]?.quantity.dimension === "duration"
    ? "Soft air · footsteps follow your pace · a quiet tick marks each 100,000 years"
    : kitId === "plastic_mixed"
      ? `${coastal ? "Soft shore waves · " : ""}Footsteps through gathered mixed plastic · soft crumple and bottle taps · captions stay on screen`
      : coastal
        ? "Soft shore waves · footsteps follow your pace · captions stay on screen"
        : specs[0]?.encoding.layout.solid
          ? "Soft air · footsteps follow your pace · a low tone rises beside the solid"
          : /people|person|population|resident|worker|student|visitor|hunger/i.test(`${specs[0]?.quantity.subject} ${specs[0]?.quantity.unit}`)
            ? "Soft air · footsteps follow your pace · crowd tone follows grouped figures (decorative)"
            : "Soft air · footsteps follow your pace · sound cues are decorative";

  useEffect(() => {
    const host = hostRef.current;
    const mount = canvasMountRef.current;
    if (!host || !mount) return;
    const activeSpecs = specsRef.current;
    let renderer: any;
    let pendingRenderer: any;
    let built: BuiltScene | undefined;
    let canvas: CanvasWithLookPointer | undefined;
    let animationFrame = 0;
    let destroyed = false;
    let switchingToWebGL = false;
    let activeBackend: "WebGPU" | "WebGL" | undefined;
    const mobileQuality = window.matchMedia("(max-width: 720px)").matches;
    const qualityStorageKey = mobileQuality ? "fathom-quality-mobile" : "fathom-quality-desktop";
    let qualityIndex = initialQualityIndex(qualityStorageKey, mobileQuality);
    let qualityWindowStart = performance.now(); let qualityFrames = 0;
    let gpuDevice: (EventTarget & { lost?: Promise<{ reason?: string; message?: string }> }) | undefined;
    let gpuErrorHandler: ((event: Event) => void) | undefined;
    let lastFrame = performance.now();
    let movingSeconds = rateExperience && observationElapsedSeconds !== undefined ? observationElapsedSeconds / streamTimeScale : 0;
    const observationAlreadyComplete = rateExperience !== undefined && observationElapsedSeconds !== undefined;
    let distanceSinceStep = 0;
    let lastDurationTick = 0;
    let nextSoundRefresh = 0;
    let lastLookInputAt = performance.now();
    let droneStartedAt: number | undefined;
    let droneStartPosition: THREE.Vector3 | undefined;
    let revealDuration = 4800;
    let droneCaptured = false;
    let animationRunning = false;
    let resizeObserver: ResizeObserver | undefined;
    let finalAvatarMarker: THREE.Group | undefined;
    let altitudeLandmarks: THREE.Group | undefined;
    let altitudeFullExtent: THREE.Group | undefined;
    const altitudeCrowdDots: { people: THREE.InstancedMesh[]; dots: THREE.Points[]; field: THREE.Mesh }[] = [];
    let avatarFacingYaw = -Math.PI / 2;
    let cameraReady = false;
    const extraGeometries: THREE.BufferGeometry[] = [];
    const extraMaterials: THREE.Material[] = [];
    const extraTextures: THREE.Texture[] = [];
    let hiddenAt: number | undefined;
    let yaw = Math.PI / 2;
    let pitch = 0;
    let shareCubeYaw = -Math.PI * 0.75;
    let shareCubePitch = 0.12;
    let shareCubeUserMoved = false;
    let shareCubeZoom = 1;
    let shareCubeAnimationStartedAt: number | undefined;
    let shareCubePersonPosition: THREE.Vector3 | undefined;
    let shareCubePersonTarget: THREE.Vector3 | undefined;
    let shareCubePullbackStartPosition: THREE.Vector3 | undefined;
    let shareCubePullbackStartTarget: THREE.Vector3 | undefined;
    let shareCubeHoldPerson = false;
    let shareCubeCameraPhase: "person" | "pullback" | "whole" = "person";
    let rateRevealEndNotified = false;
    let lastHudUpdate = 0;
    const position = new THREE.Vector3(0, 0, 0);
    const camera = new THREE.PerspectiveCamera(68, 1, 0.08, 20_000);
    if (mobileQuality && rateExperience?.volumePerSecond) camera.fov = 80;
    const debugWindow = window as Window & {
      __fathomWalkerDebug?: { read: () => {
        x: number; z: number; screenX: number; avatarHeightM: number; crowdHeightM: number; cameraX: number; cameraY: number; cameraZ: number; altitudeMaxM: number; surfaceY: number; eyeAboveSurfaceM: number; crowdUsesQuaternius: boolean; crowdClothingVariant?: string; crowdVariantCount?: number; wadeItemsWithin5?: number;
        altitudeProxies?: { heightM: number; shape: string; outline: boolean; visible: boolean; labelVisible: boolean; inFrustum: boolean; screenX: number; screenY: number }[];
        altitudeContext?: { yearFieldVisible: boolean; yearLabelVisible: boolean; observedPileMarkerVisible: boolean; uncertaintyEdgeVisible: boolean; labelPositions: { name: string; screenX: number; screenY: number }[] };
        crowdDots?: { count: number; pixelSize: number; visible: boolean; minX: number; maxX: number; minZ: number; maxZ: number; fieldWidthM: number; fieldDepthM: number };
        shareCubePreview?: { avatarVisible: boolean; avatarInFrustum: boolean; avatarScreenX: number; avatarScreenY: number; avatarProjectedHeightPx: number; personLabelVisible: boolean; cameraPhase: string; zoom: number; cubeOpacity: number; orbitYaw: number; textureRepeat: number; textureResolution: number };
        rateMaterial?: { cameraY: number; visibleBatches: number; pileHeightM: number; boundingBoxVolumeM3: number; hudVolumeM3: number; inFrustum: boolean; avatarInFrustum: boolean; avatarScreenX: number; avatarScreenY: number; personHeightLabelVisible: boolean; visiblePlasticItems: number; supportSurfaceCount: number; bottleHeightM: number; cameraOutsidePileM: number; cameraOutsideRateBounds: boolean; cameraPitchDownDeg: number; altitudeMosaicActive: boolean; fieldMaterialPresent: boolean; fieldMipmapActive: boolean; groundColor: string; groundMapPresent: boolean; itemsChecked: number; itemsOutsideBatch: number; maxSupportGapM: number; supportedByItem: number; supportedByBase: number; coastalBandCount: number; rateCoastalWaterCount: number; rateSkylineBuildingCount: number; rateSkylineDistanceM: number };
      } };
    };
    const debugBridge = import.meta.env.DEV ? {
      read: () => {
        camera.updateMatrixWorld(true);
        const projected = new THREE.Vector3(position.x, avatarLook.heightM * 0.9, position.z).project(camera);
        const scaleAudit = built?.scene.userData.fathomScaleAudit as { crowdHeightM?: number } | undefined;
        const field = built?.scene.getObjectByName("waist-high material surface");
        const surfaceAt = field?.userData.fathomSurfaceHeightAt as ((x: number, z: number) => number) | undefined;
        const itemsWithin = field?.userData.fathomVisibleItemsWithin as ((x: number, z: number, radius: number) => number) | undefined;
        const crowd = built?.scene.getObjectByName("crowd figure instances");
        const yearField = built?.scene.getObjectByName("waist-high material surface");
        const fullExtent = built?.scene.getObjectByName("Fathom full-extent comparisons");
        const yearLabel = built?.scene.getObjectByName("Altitude label: One year, if gathered");
        const observedPileMarker = built?.scene.getObjectByName("Observed 30-minute pile marker");
        const uncertaintyEdge = built?.scene.getObjectByName("Uncertainty footprint edge");
        const shareAvatar = built?.scene.getObjectByName("Fathom human scale reference");
        const shareCube = built?.scene.getObjectByName("share volume cube");
        const altitudeProxyGroup = built?.scene.getObjectByName("Fathom altitude height proxies");
        const altitudeProxyFrustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        const altitudeProxies = altitudeProxyGroup?.children.map((proxy) => {
          const structure = proxy.userData.fathomStructure as THREE.Object3D | undefined;
          const label = proxy.userData.fathomLabelSprite as THREE.Sprite | undefined;
          const bounds = structure ? new THREE.Box3().setFromObject(structure) : new THREE.Box3();
          const center = (label?.getWorldPosition(new THREE.Vector3()) ?? proxy.getWorldPosition(new THREE.Vector3())).project(camera);
          return { heightM: proxy.userData.fathomBenchmarkHeightM as number, shape: proxy.userData.fathomLandmarkShape as string ?? "building-proxy", outline: Boolean(proxy.userData.fathomLandmarkOutline), visible: altitudeProxyGroup.visible && Boolean(structure?.visible), labelVisible: altitudeProxyGroup.visible && Boolean(label?.visible), inFrustum: altitudeProxyFrustum.intersectsBox(bounds), screenX: (center.x + 1) / 2, screenY: (1 - center.y) / 2 };
        });
        const labelPositions: { name: string; screenX: number; screenY: number }[] = [];
        built?.scene.traverse((object) => {
          if (!(object instanceof THREE.Sprite) || !object.name.startsWith("Altitude label:")) return;
          let visible = true;
          for (let parent: THREE.Object3D | null = object; parent; parent = parent.parent) visible &&= parent.visible;
          if (!visible) return;
          object.updateWorldMatrix(true, false);
          const point = object.getWorldPosition(new THREE.Vector3()).project(camera);
          labelPositions.push({ name: object.name, screenX: (point.x + 1) / 2, screenY: (1 - point.y) / 2 });
        });
        const crowdVariants = new Set<number>();
        let crowdDotCount = 0; let crowdDotSize = 0; let crowdDotsVisible = false;
        let crowdDotMinX = Infinity; let crowdDotMaxX = -Infinity; let crowdDotMinZ = Infinity; let crowdDotMaxZ = -Infinity;
        let crowdDotFieldWidthM = 0; let crowdDotFieldDepthM = 0;
        built?.scene.traverse((object) => {
          if (object instanceof THREE.InstancedMesh && object.name === "crowd figure instances" && typeof object.userData.fathomBodyVariant === "number") crowdVariants.add(object.userData.fathomBodyVariant);
          if (object instanceof THREE.Points && object.name === "Fathom altitude crowd dot impostors") {
            const positions = object.geometry.getAttribute("position");
            crowdDotCount += positions.count;
            crowdDotFieldWidthM = object.userData.fieldWidthM as number ?? 0;
            crowdDotFieldDepthM = object.userData.fieldDepthM as number ?? 0;
            for (let index = 0; index < positions.count; index++) {
              crowdDotMinX = Math.min(crowdDotMinX, positions.getX(index)); crowdDotMaxX = Math.max(crowdDotMaxX, positions.getX(index));
              crowdDotMinZ = Math.min(crowdDotMinZ, positions.getZ(index)); crowdDotMaxZ = Math.max(crowdDotMaxZ, positions.getZ(index));
            }
            const material = object.material as THREE.PointsMaterial;
            crowdDotSize = Math.max(crowdDotSize, material.size);
            crowdDotsVisible ||= object.visible;
          }
        });
        let cubeOpacity = 0;
        let cubeTextureRepeat = 0;
        let cubeTextureResolution = 0;
        shareCube?.traverse((object) => {
          if (!(object instanceof THREE.Mesh)) return;
          const material = object.material as THREE.Material & { opacity?: number; map?: (THREE.Texture & { image?: { width?: number } }) | null };
          cubeOpacity = Math.max(cubeOpacity, material.opacity ?? 1);
          if (material.map) {
            cubeTextureRepeat = Math.max(cubeTextureRepeat, material.map.repeat.x, material.map.repeat.y);
            cubeTextureResolution = Math.max(cubeTextureResolution, material.map.image?.width ?? 0);
          }
        });
        const shareAvatarBounds = shareAvatar ? new THREE.Box3().setFromObject(shareAvatar) : new THREE.Box3();
        const shareAvatarPoint = shareAvatarBounds.getCenter(new THREE.Vector3()).project(camera);
        const shareAvatarFrustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        const shareAvatarSize = shareAvatarBounds.getSize(new THREE.Vector3());
        const shareAvatarDistance = Math.max(0.01, camera.position.distanceTo(shareAvatarBounds.getCenter(new THREE.Vector3())));
        const shareAvatarProjectedHeightPx = shareAvatarSize.y * Math.max(1, host.clientHeight) / (2 * shareAvatarDistance * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
        const sharePersonLabelVisible = Boolean(sharePersonCalloutRef.current && sharePersonCalloutRef.current.style.visibility !== "hidden");
        const surfaceY = surfaceAt?.(position.x, position.z) ?? 0;
        const pile = built?.scene.getObjectByName("rate material pile");
        const rateBounds = pile?.userData.fathomRateBounds as THREE.Box3 | undefined;
        const placementAudit = pile?.userData.fathomRatePlacementAudit as { itemsChecked: number; itemsOutsideBatch: number; itemsWithoutHorizontalSupport: number; maxSupportGapM: number; supportedByItem: number; supportedByBase: number; batchesSupportedByGround: number; batchesSupportedByPreviousLayer: number; unsupportedBatches: number } | undefined;
        pile?.updateWorldMatrix(true, true);
        const rateWorldBounds = pile && rateBounds ? rateBounds.clone().applyMatrix4(pile.matrixWorld) : undefined;
        const rateWorldCenter = rateWorldBounds && !rateWorldBounds.isEmpty() ? rateWorldBounds.getCenter(new THREE.Vector3()) : new THREE.Vector3();
        const fieldMesh = built?.scene.getObjectByName("waist-high material surface") as THREE.Mesh | undefined;
        const surfaceMaterial = Array.isArray(fieldMesh?.material) ? fieldMesh.material[0] : fieldMesh?.material;
        const fieldMap = surfaceMaterial instanceof THREE.MeshPhysicalMaterial ? surfaceMaterial.map : null;
        const fieldMipmapActive = Boolean(fieldMap?.generateMipmaps && fieldMap.minFilter === THREE.LinearMipmapLinearFilter);
        const environmentalGround = built?.scene.getObjectByName("Fathom environmental ground") as THREE.Mesh | undefined;
        const environmentalGroundMaterial = Array.isArray(environmentalGround?.material) ? environmentalGround.material[0] : environmentalGround?.material;
        let rateMaterial: { cameraY: number; visibleBatches: number; pileHeightM: number; boundingBoxVolumeM3: number; hudVolumeM3: number; inFrustum: boolean; avatarInFrustum: boolean; avatarScreenX: number; avatarScreenY: number; personHeightLabelVisible: boolean; visiblePlasticItems: number; supportSurfaceCount: number; bottleHeightM: number; cameraOutsidePileM: number; cameraOutsideRateBounds: boolean; cameraCenterAimDot: number; cameraPitchDownDeg: number; pileShape: string; pileRingBatchCounts: number[]; altitudeMosaicActive: boolean; fieldMaterialPresent: boolean; fieldMipmapActive: boolean; groundColor: string; groundMapPresent: boolean; itemsChecked: number; itemsOutsideBatch: number; itemsWithoutHorizontalSupport: number; maxSupportGapM: number; supportedByItem: number; supportedByBase: number; batchesSupportedByGround: number; batchesSupportedByPreviousLayer: number; unsupportedBatches: number; coastalBandCount: number; rateCoastalWaterCount: number; rateSkylineBuildingCount: number; rateSkylineDistanceM: number } | undefined;
        if (pile && rateBounds && rateExperience) {
          camera.updateMatrixWorld(true);
          const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
          const size = rateBounds.getSize(new THREE.Vector3());
          let visibleBatches = 0; let visiblePlasticItems = 0; let supportSurfaceCount = 0; let bottleHeightM = 0;
          pile.traverse((object) => { if (object.name === "rate pile support surface" && object.visible) supportSurfaceCount++; });
          pile.children.forEach((batch) => {
            if (!batch.name.startsWith("source-minute batch ") || !batch.visible || !batch.userData.fathomRateItemsVisible) return;
            visibleBatches++;
            batch.traverse((object) => { if (object.name.startsWith("plastic kit item ") && object instanceof THREE.InstancedMesh && object.visible) { visiblePlasticItems += object.count; bottleHeightM = Math.max(bottleHeightM, object.userData.fathomItemHeightM as number ?? 0); } });
          });
          const outsidePile = rateWorldBounds?.distanceToPoint(camera.position) ?? 0;
          let coastalBandCount = 0;
          let rateCoastalWaterCount = 0; let rateSkylineBuildingCount = 0; let rateSkylineDistanceM = 0;
          built?.scene.traverse((object) => { if (object.name === "Fathom coast water band") coastalBandCount++; if (object.name === "Fathom rate coast water") rateCoastalWaterCount++; if (object.name === "Fathom rate coast skyline") { rateSkylineBuildingCount += object.userData.fathomBuildingCount as number ?? 0; rateSkylineDistanceM = object.userData.fathomSkylineDistanceM as number ?? 0; } });
          const cameraCenterAimDot = camera.getWorldDirection(new THREE.Vector3()).dot(rateWorldCenter.clone().sub(camera.position).normalize());
          const rateAvatarBounds = shareAvatar ? new THREE.Box3().setFromObject(shareAvatar) : new THREE.Box3();
          const rateAvatarInFrustum = Boolean(shareAvatar && frustum.intersectsBox(rateAvatarBounds));
          const cameraPitchDownDeg = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(-camera.getWorldDirection(new THREE.Vector3()).y, -1, 1)));
          const rateAvatarPoint = rateAvatarBounds.getCenter(new THREE.Vector3()).project(camera);
          rateMaterial = { cameraY: camera.position.y, visibleBatches, pileHeightM: size.y, boundingBoxVolumeM3: pile.userData.fathomRateVolumeM3 as number ?? size.x * size.y * size.z, hudVolumeM3: (rateExperience.volumePerSecond ?? 0) * (pile.userData.fathomElapsedSeconds as number ?? 0), inFrustum: rateWorldBounds ? frustum.intersectsBox(rateWorldBounds) : false, avatarInFrustum: rateAvatarInFrustum, avatarScreenX: (rateAvatarPoint.x + 1) / 2, avatarScreenY: (1 - rateAvatarPoint.y) / 2, personHeightLabelVisible: sharePersonLabelVisible, visiblePlasticItems, supportSurfaceCount, bottleHeightM, cameraOutsidePileM: outsidePile, cameraOutsideRateBounds: Boolean(rateWorldBounds && !rateWorldBounds.containsPoint(camera.position)), cameraCenterAimDot, cameraPitchDownDeg, pileShape: pile.userData.fathomRatePileShape as string ?? "unshaped", pileRingBatchCounts: pile.userData.fathomRateLayerBatchCounts as number[] ?? [], altitudeMosaicActive: altitudeRef.current !== undefined && altitudeRef.current >= 30 && fieldMipmapActive, fieldMaterialPresent: surfaceMaterial instanceof THREE.MeshPhysicalMaterial && Boolean(fieldMap), fieldMipmapActive, groundColor: environmentalGroundMaterial instanceof THREE.MeshStandardMaterial ? `#${environmentalGroundMaterial.color.getHexString()}` : "", groundMapPresent: environmentalGroundMaterial instanceof THREE.MeshStandardMaterial && Boolean(environmentalGroundMaterial.map), itemsChecked: placementAudit?.itemsChecked ?? 0, itemsOutsideBatch: placementAudit?.itemsOutsideBatch ?? 0, itemsWithoutHorizontalSupport: placementAudit?.itemsWithoutHorizontalSupport ?? 0, maxSupportGapM: placementAudit?.maxSupportGapM ?? 0, supportedByItem: placementAudit?.supportedByItem ?? 0, supportedByBase: placementAudit?.supportedByBase ?? 0, batchesSupportedByGround: placementAudit?.batchesSupportedByGround ?? 0, batchesSupportedByPreviousLayer: placementAudit?.batchesSupportedByPreviousLayer ?? 0, unsupportedBatches: placementAudit?.unsupportedBatches ?? 0, coastalBandCount, rateCoastalWaterCount, rateSkylineBuildingCount, rateSkylineDistanceM };
        }
        return { x: position.x, z: position.z, screenX: (projected.x + 1) / 2, avatarHeightM: avatarLook.heightM, crowdHeightM: scaleAudit?.crowdHeightM ?? 0, cameraX: camera.position.x, cameraY: camera.position.y, cameraZ: camera.position.z, altitudeMaxM: altitudeMaxRef.current, surfaceY, eyeAboveSurfaceM: camera.position.y - surfaceY, crowdUsesQuaternius: crowd?.userData.fathomCrowdBaseMesh === "quaternius-human", crowdClothingVariant: crowd?.userData.fathomClothingVariant as string | undefined, crowdVariantCount: crowdVariants.size, wadeItemsWithin5: itemsWithin?.(position.x, position.z, 5), ...(altitudeProxies ? { altitudeProxies } : {}), altitudeContext: { yearFieldVisible: Boolean(yearField?.visible), yearLabelVisible: Boolean(fullExtent?.visible && yearLabel?.visible), observedPileMarkerVisible: Boolean(fullExtent?.visible && observedPileMarker?.visible), uncertaintyEdgeVisible: Boolean(uncertaintyEdge?.visible), labelPositions }, crowdDots: { count: crowdDotCount, pixelSize: crowdDotSize, visible: crowdDotsVisible, minX: Number.isFinite(crowdDotMinX) ? crowdDotMinX : 0, maxX: Number.isFinite(crowdDotMaxX) ? crowdDotMaxX : 0, minZ: Number.isFinite(crowdDotMinZ) ? crowdDotMinZ : 0, maxZ: Number.isFinite(crowdDotMaxZ) ? crowdDotMaxZ : 0, fieldWidthM: crowdDotFieldWidthM, fieldDepthM: crowdDotFieldDepthM }, ...(shareCubeMode ? { shareCubePreview: { avatarVisible: Boolean(shareAvatar?.visible), avatarInFrustum: Boolean(shareAvatar && shareAvatarFrustum.intersectsBox(shareAvatarBounds)), avatarScreenX: (shareAvatarPoint.x + 1) / 2, avatarScreenY: (1 - shareAvatarPoint.y) / 2, avatarProjectedHeightPx: shareAvatarProjectedHeightPx, personLabelVisible: sharePersonLabelVisible, cameraPhase: shareCubeCameraPhase, zoom: shareCubeZoom, cubeOpacity, orbitYaw: shareCubeYaw, textureRepeat: cubeTextureRepeat, textureResolution: cubeTextureResolution } } : {}), ...(rateMaterial ? { rateMaterial } : {}) };
      }
    } : undefined;
    if (debugBridge) debugWindow.__fathomWalkerDebug = debugBridge;
    const locomotion = new FixedSpeedLocomotion();
    const pressed = new Set<string>();
    const comparison = activeSpecs.length > 1 ? lockComparisonScales(activeSpecs[0]!, activeSpecs[1]!) : undefined;
    const renderedSpecs = comparison ? [comparison.left, comparison.right] : activeSpecs;
    const endX = rateExperience || shareCubeMode ? 18 : Math.max(...renderedSpecs.map((spec) => spec.encoding.layout.pathLengthM));
    const standInStream = Boolean(rateExperience) || renderedSpecs.every((spec) => spec.encoding.embodiment.mode === "stand_in_stream");
    const streamDuration = rateExperience?.windowSeconds ?? Math.max(...renderedSpecs.map((spec) => spec.walk.estimatedSeconds));

    const keydown = (event: KeyboardEvent) => {
      if (["INPUT", "TEXTAREA", "SELECT"].includes((event.target as HTMLElement)?.tagName)) return;
      if (["w", "a", "s", "d", "q", "e", "v", "PageUp", "PageDown", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "].includes(event.key)) event.preventDefault();
      if (event.key.toLowerCase() === "v") { cameraModeRef.current = !cameraModeRef.current; setThirdPerson(cameraModeRef.current); }
      if (["q", "e", "pageup", "pagedown"].includes(event.key.toLowerCase())) lastLookInputAt = performance.now();
      pressed.add(event.key.toLowerCase());
    };
    const keyup = (event: KeyboardEvent) => pressed.delete(event.key.toLowerCase());
    const clearPressed = () => { pressed.clear(); setTouch({ forward: false, backward: false, left: false, right: false }); setStick({ x: 0, y: 0 }); };
    const mousemove = (event: MouseEvent) => {
      if (document.pointerLockElement === canvas || (canvas && document.pointerLockElement instanceof Element && document.pointerLockElement.contains(canvas))) { yaw -= event.movementX * 0.0023; pitch = THREE.MathUtils.clamp(pitch - event.movementY * 0.002, -1.25, 1.25); lastLookInputAt = performance.now(); }
    };
    let pinchStartDistance = 0;
    let pinchStartAltitude = 1.7;
    let pinchStartZoom = 1;
    const touchDistance = (touches: TouchList) => Math.hypot(touches[0]!.clientX - touches[1]!.clientX, touches[0]!.clientY - touches[1]!.clientY);
    const touchstart = (event: TouchEvent) => {
      if (event.touches.length !== 2 || (!shareCubeMode && altitudeRef.current === undefined)) return;
      event.preventDefault();
      pinchStartDistance = touchDistance(event.touches);
      if (shareCubeMode) pinchStartZoom = shareCubeZoom;
      else pinchStartAltitude = altitudeRef.current!;
      if (canvas) { delete canvas.lookPointer; delete canvas.lookX; delete canvas.lookY; }
    };
    const touchmove = (event: TouchEvent) => {
      if (event.touches.length !== 2 || pinchStartDistance <= 0 || (!shareCubeMode && altitudeRef.current === undefined)) return;
      event.preventDefault();
      const ratio = touchDistance(event.touches) / pinchStartDistance;
      if (shareCubeMode) {
        shareCubeZoom = THREE.MathUtils.clamp(pinchStartZoom * ratio, 0.5, 4);
        shareCubeUserMoved = true; shareCubeCameraPhase = "whole"; lastLookInputAt = performance.now();
      } else {
        const max = altitudeMaxRef.current;
        callbacksRef.current.onAltitudeChange?.(THREE.MathUtils.clamp(pinchStartAltitude * ratio * ratio, 1.7, max));
      }
    };
    const touchend = (event: TouchEvent) => { if (event.touches.length < 2) pinchStartDistance = 0; };
    const pointerdown = (event: PointerEvent) => {
      if (event.pointerType === "touch" && altitudeRef.current !== undefined) return;
      if (shareCubeMode && canvas && (event.pointerType === "mouse" || event.pointerType === "touch")) {
        canvas.setPointerCapture(event.pointerId); canvas.lookPointer = event.pointerId; canvas.lookX = event.clientX; canvas.lookY = event.clientY;
        return;
      }
      if (event.pointerType === "mouse" && canvas && document.pointerLockElement !== canvas) {
        try { void canvas.requestPointerLock?.().catch(() => {}); } catch { /* Pointer lock can be disabled by browser policy. */ }
      }
      if (event.pointerType === "touch" && event.clientX > window.innerWidth * 0.45 && canvas) {
        canvas.setPointerCapture(event.pointerId); canvas.lookPointer = event.pointerId; canvas.lookX = event.clientX; canvas.lookY = event.clientY;
      }
    };
    const pointermove = (event: PointerEvent) => {
      if (shareCubeMode && canvas?.lookPointer === event.pointerId) {
        if (event.pointerType === "touch" && pinchStartDistance > 0) return;
        const dx = event.clientX - (canvas.lookX ?? event.clientX); const dy = event.clientY - (canvas.lookY ?? event.clientY);
        canvas.lookX = event.clientX; canvas.lookY = event.clientY;
        shareCubeYaw -= dx * 0.006; shareCubePitch = THREE.MathUtils.clamp(shareCubePitch - dy * 0.005, -0.1, 1.2);
        shareCubeUserMoved = true; shareCubeCameraPhase = "whole"; lastLookInputAt = performance.now();
        return;
      }
      if (event.pointerType === "touch" && canvas?.lookPointer === event.pointerId) {
        const dx = event.clientX - (canvas.lookX ?? event.clientX); const dy = event.clientY - (canvas.lookY ?? event.clientY);
        canvas.lookX = event.clientX; canvas.lookY = event.clientY;
        yaw -= dx * 0.006; pitch = THREE.MathUtils.clamp(pitch - dy * 0.005, -0.9, 0.9); lastLookInputAt = performance.now();
      }
    };
    const pointerup = (event: PointerEvent) => { if (canvas?.lookPointer === event.pointerId) { delete canvas.lookPointer; delete canvas.lookX; delete canvas.lookY; } };
    const wheel = (event: WheelEvent) => {
      if (!shareCubeMode) return;
      event.preventDefault();
      shareCubeZoom = THREE.MathUtils.clamp(shareCubeZoom * Math.exp(-event.deltaY * 0.001), 0.5, 4);
      shareCubeUserMoved = true; shareCubeCameraPhase = "whole"; lastLookInputAt = performance.now();
    };
    const addCanvasListeners = (target: CanvasWithLookPointer) => {
      target.addEventListener("pointerdown", pointerdown);
      target.addEventListener("pointermove", pointermove);
      target.addEventListener("pointerup", pointerup);
      target.addEventListener("pointercancel", pointerup);
      target.addEventListener("touchstart", touchstart, { passive: false });
      target.addEventListener("touchmove", touchmove, { passive: false });
      target.addEventListener("touchend", touchend);
      target.addEventListener("touchcancel", touchend);
      target.addEventListener("wheel", wheel, { passive: false });
    };
    const removeCanvasListeners = (target?: CanvasWithLookPointer) => {
      target?.removeEventListener("pointerdown", pointerdown);
      target?.removeEventListener("pointermove", pointermove);
      target?.removeEventListener("pointerup", pointerup);
      target?.removeEventListener("pointercancel", pointerup);
      target?.removeEventListener("touchstart", touchstart);
      target?.removeEventListener("touchmove", touchmove);
      target?.removeEventListener("touchend", touchend);
      target?.removeEventListener("touchcancel", touchend);
      target?.removeEventListener("wheel", wheel);
    };
    const replaceCanvas = () => {
      const next = document.createElement("canvas") as CanvasWithLookPointer;
      next.setAttribute("aria-label", "First-person walkable world. Use W, A, S, D or arrow keys to walk at a fixed speed of 1.4 metres per second.");
      next.className = "walk-scene-canvas";
      removeCanvasListeners(canvas);
      document.exitPointerLock?.();
      canvas = next;
      mount.replaceChildren(next);
      addCanvasListeners(next);
      return next;
    };
    const resize = () => {
      if (!host || !renderer) return;
      const width = Math.max(1, host.clientWidth); const height = Math.max(1, host.clientHeight);
      renderer.setSize(width, height, false); camera.aspect = width / height; camera.updateProjectionMatrix();
    };
    const applyRendererQuality = () => {
      if (!renderer) return;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, QUALITY_PIXEL_CAP[qualityIndex]!));
      renderer.shadowMap.enabled = qualityIndex < QUALITY_NAMES.length - 1 && activeBackend !== "WebGPU";
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1;
      built?.setQuality?.(qualityIndex);
      if (activeBackend === "WebGPU" && built) {
        // Chromium's WebGPU compatibility path reports invalid vertex formats
        // while rendering these scenes' shadow maps. Keep the contact AO plane
        // enabled and use cascaded shadows on the WebGL backend instead.
        built.scene.traverse((object) => {
          if (object.name.startsWith("Fathom shadow cascade ") && object instanceof THREE.DirectionalLight) {
            object.castShadow = false;
          }
        });
      }
      const width = Math.max(1, host.clientWidth); const height = Math.max(1, host.clientHeight);
      renderer.setSize(width, height, false);
      setQualityTier(QUALITY_NAMES[qualityIndex]!);
    };
    const detachGpuHealth = () => {
      if (gpuDevice && gpuErrorHandler) gpuDevice.removeEventListener("uncapturederror", gpuErrorHandler);
      gpuDevice = undefined; gpuErrorHandler = undefined;
    };
    const switchToWebGL = (reason: string) => {
      if (destroyed || switchingToWebGL || activeBackend === "WebGL") return;
      switchingToWebGL = true;
      detachGpuHealth();
      renderer?.dispose?.(); renderer = undefined; activeBackend = undefined;
      try {
        const webglCanvas = replaceCanvas();
        renderer = new THREE.WebGLRenderer({ canvas: webglCanvas, antialias: true, alpha: false, powerPreference: "high-performance" });
        applyRendererQuality();
        renderer.setClearColor(0xdce7e4, 1);
        activeBackend = "WebGL";
        setRenderMode("WebGL"); setRendererError(""); setRendererReason(reason); resize();
      } catch (error) {
        setRendererError(`WebGPU failed and WebGL could not start. ${error instanceof Error ? error.message : reason}. Use the text transcript below to explore this quantity.`);
        setRenderMode("Text transcript");
      } finally { switchingToWebGL = false; }
    };
    const watchGpu = (target: any) => {
      const device = target?.backend?.device as typeof gpuDevice;
      if (!device) return;
      gpuDevice = device;
      gpuErrorHandler = (event: Event) => {
        event.preventDefault();
        switchToWebGL("A WebGPU validation error interrupted rendering.");
      };
      device.addEventListener("uncapturederror", gpuErrorHandler);
      void device.lost?.then((info) => {
        if (!destroyed && !switchingToWebGL) switchToWebGL(`The WebGPU device was lost${info.message ? `: ${info.message}` : "."}`);
      });
    };
    const start = async () => {
      try {
        const rateScenePresentation: RateScenePresentation | undefined = rateExperience ? {
          ...(rateExperience.volumePerSecond !== undefined ? { volumePerSecond: rateExperience.volumePerSecond } : {}),
          windowSeconds: rateExperience.windowSeconds * streamTimeScale,
          ...(fullYearAltitudeContext ? { fullYearContext: true, pileBaseY: renderedSpecs[0]!.encoding.embodiment.depthM ?? 0.8 } : {})
        } : shareCubeMode ? { windowSeconds: 1, shareCube: true } : undefined;
        built = comparison ? buildComparisonScene(activeSpecs[0]!, activeSpecs[1]!, avatarLook).world : buildScene(activeSpecs[0]!, 0, avatarLook, rateScenePresentation, shareCubeEdgeM);
        const avatarScene = built.scene;
        const initialFog = avatarScene.fog instanceof THREE.Fog ? { near: avatarScene.fog.near, far: avatarScene.fog.far } : undefined;
        if (initialFog) avatarScene.userData.fathomBaseFog = initialFog;
        built.setQuality?.(qualityIndex);
        if (!comparison) {
          const markerGeometry = new THREE.TorusGeometry(0.25, 0.024, 8, 36);
          const markerMaterial = new THREE.MeshBasicMaterial({ color: 0xffa35e, transparent: true, opacity: 0.95, depthTest: false });
          finalAvatarMarker = new THREE.Group();
          const ring = new THREE.Mesh(markerGeometry, markerMaterial);
          ring.rotation.x = Math.PI / 2;
          finalAvatarMarker.add(ring);
          finalAvatarMarker.name = "Fathom final walker marker";
          finalAvatarMarker.position.set(built.endX, 0.04, 0);
          finalAvatarMarker.renderOrder = 10;
          finalAvatarMarker.visible = false;
          avatarScene.add(finalAvatarMarker);
          extraGeometries.push(markerGeometry); extraMaterials.push(markerMaterial);
          altitudeLandmarks = buildAltitudeLandmarks(avatarScene, renderedSpecs[0]!, built.endX, extraGeometries, extraMaterials, extraTextures);
          altitudeFullExtent = buildAltitudeFullExtent(avatarScene, renderedSpecs[0]!, extraGeometries, extraMaterials, extraTextures, fullYearAltitudeContext);
          const crowdMeshes: THREE.InstancedMesh[] = [];
          avatarScene.traverse((object) => {
            if (object instanceof THREE.InstancedMesh && object.name === "crowd figure instances") crowdMeshes.push(object);
          });
          const first = renderedSpecs[0]!;
          const isPopulation = /people|person|population|resident|worker|student|visitor|hunger/i.test(`${first.quantity.subject} ${first.quantity.unit}`);
          if (crowdMeshes.length && isPopulation) {
            const width = first.encoding.embodiment.footprint?.widthM ?? first.encoding.layout.pathLengthM;
            const depth = Math.max(80, width * 0.9);
            const impostors = makeCrowdDotField(avatarScene, crowdMeshes, first.encoding.layout.itemsPerRendered, extraGeometries, extraMaterials, extraTextures, width, depth);
            if (impostors) altitudeCrowdDots.push({ people: crowdMeshes, dots: [impostors.dots], field: impostors.field });
          }
        }
        void attachSceneAssets(avatarScene, renderedSpecs[0]!.encoding.embodiment.environmentId, mobileQuality)
          .then((textures) => {
            if (destroyed) textures.forEach((texture) => texture.dispose());
            else extraTextures.push(...textures);
          })
          .catch(() => { /* Procedural sky, ground and direct lighting remain as the local fallback. */ });
        void import("./avatarModel")
          .then(({ attachImportedAvatars }) => attachImportedAvatars(avatarScene, avatarLook, () => !destroyed))
          .then((assets) => {
            if (!destroyed) { extraGeometries.push(...assets.geometries); extraMaterials.push(...assets.materials); }
            else { for (const geometry of new Set(assets.geometries)) geometry.dispose(); for (const material of new Set(assets.materials)) material.dispose(); }
          })
          .catch(() => { /* The bundled procedural avatar stays visible if the CC0 model cannot load. */ });
        if (!comparison && guessDistanceM !== undefined && guessDistanceM >= 0) {
          const ringGeometry = new THREE.TorusGeometry(0.9, 0.06, 7, 36);
          const ringMaterial = new THREE.MeshBasicMaterial({ color: 0xf5a05c, transparent: true, opacity: 0.95 });
          const ring = new THREE.Mesh(ringGeometry, ringMaterial); ring.rotation.x = Math.PI / 2; ring.position.set(guessDistanceM, 0.06, activeSpecs[0]!.encoding.layout.laneWidthM / 2 + 1.4);
          built.scene.add(ring); extraGeometries.push(ringGeometry); extraMaterials.push(ringMaterial);
        }
        position.copy(built.start);
        camera.position.copy(built.start);
        if (!forceWebGL && (navigator as Navigator & { gpu?: unknown }).gpu) {
          try {
            const webgpu = await import("three/webgpu");
            if (destroyed) return;
            const webgpuCanvas = replaceCanvas();
            pendingRenderer = new webgpu.WebGPURenderer({ canvas: webgpuCanvas, antialias: true, alpha: false });
            await pendingRenderer.init();
            if (destroyed) { pendingRenderer.dispose(); pendingRenderer = undefined; return; }
            renderer = pendingRenderer;
            pendingRenderer = undefined;
            activeBackend = "WebGPU";
            applyRendererQuality();
            renderer.setClearColor(0xdce7e4, 1);
            watchGpu(renderer);
            setRenderMode("WebGPU"); setRendererError(""); setRendererReason(""); resize();
            return;
          } catch (error) {
            setRendererReason(`WebGPU unavailable; WebGL active${error instanceof Error && error.message ? `: ${error.message.slice(0, 100)}` : "."}`);
            detachGpuHealth(); pendingRenderer?.dispose?.(); pendingRenderer = undefined; renderer?.dispose?.(); renderer = undefined; activeBackend = undefined;
          }
        }
        if (destroyed) return;
        if (forceWebGL) setRendererReason("WebGL is selected in this browser's saved renderer preference.");
        else if (!(navigator as Navigator & { gpu?: unknown }).gpu) setRendererReason("WebGPU is not available in this browser; WebGL is active.");
        const webglCanvas = replaceCanvas();
        renderer = new THREE.WebGLRenderer({ canvas: webglCanvas, antialias: true, alpha: false, powerPreference: "high-performance" });
        activeBackend = "WebGL";
        applyRendererQuality();
        renderer.setClearColor(0xdce7e4, 1);
        setRenderMode("WebGL"); setRendererError(""); resize();
      } catch (error) {
        setRendererError(error instanceof Error ? error.message : "This world could not be rendered. Use the text transcript below.");
        setRenderMode("Text transcript");
      }
    };
    const animate = () => {
      if (destroyed) return;
      if (!activeRef.current) { animationRunning = false; return; }
      animationRunning = true;
      animationFrame = requestAnimationFrame(animate);
      const now = performance.now();
      const deltaSeconds = Math.max(0, (now - lastFrame) / 1000);
      lastFrame = now;
      if (!renderer || !built || switchingToWebGL) return;
      const current = controlsRef.current;
      const inDroneShot = droneStartedAt !== undefined;
      const forward = !inDroneShot && !standInStream && (current.guided || current.touch.forward || pressed.has("w") || pressed.has("arrowup")) ? 1 : 0;
      const backward = !inDroneShot && !standInStream && !current.guided && (current.touch.backward || pressed.has("s") || pressed.has("arrowdown")) ? -1 : 0;
      const strafe = !inDroneShot && !standInStream && !current.guided ? (current.touch.right || pressed.has("d") || pressed.has("arrowright") ? 1 : 0) - (current.touch.left || pressed.has("a") || pressed.has("arrowleft") ? 1 : 0) : 0;
      const manualTurn = !inDroneShot ? (pressed.has("e") ? 1 : 0) - (pressed.has("q") ? 1 : 0) : 0;
      if (manualTurn) { yaw += manualTurn * 1.4 * deltaSeconds; lastLookInputAt = now; }
      const pitchInput = !inDroneShot ? (pressed.has("pageup") ? 1 : 0) - (pressed.has("pagedown") ? 1 : 0) : 0;
      if (pitchInput) { pitch = THREE.MathUtils.clamp(pitch + pitchInput * 0.8 * deltaSeconds, -0.9, 0.9); lastLookInputAt = now; }
      else if (!inDroneShot && !manualTurn && now - lastLookInputAt > 5000) {
        const targetYaw = Math.PI / 2;
        const angle = THREE.MathUtils.euclideanModulo(targetYaw - yaw + Math.PI, Math.PI * 2) - Math.PI;
        yaw += angle * Math.min(1, deltaSeconds * 0.24);
      }
      let direction = new THREE.Vector3(0, 0, 0);
      if (forward || backward || strafe) {
        const along = current.guided ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(Math.sin(yaw), 0, -Math.cos(yaw));
        const side = new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw));
        direction = along.multiplyScalar(forward + backward).add(side.multiplyScalar(strafe));
      }
      const previousPosition = position.clone();
      if (!inDroneShot) locomotion.update(position, { forward: direction.x, strafe: direction.z }, deltaSeconds, endX);
      position.z = THREE.MathUtils.clamp(position.z, -12, 12);
      const travelled = previousPosition.distanceTo(position);
      if (!inDroneShot && travelled > 0) {
        movingSeconds += deltaSeconds;
        distanceSinceStep += travelled;
        while (distanceSinceStep >= 0.7) { walkAudio.footstep(renderedSpecs[0]!.encoding.embodiment.kitId); distanceSinceStep -= 0.7; }
      }
      if (!inDroneShot && standInStream) movingSeconds = Math.min(streamDuration, movingSeconds + deltaSeconds);
      if (direction.lengthSq() > 0) {
        const targetFacing = Math.atan2(-direction.x, -direction.z);
        const angle = THREE.MathUtils.euclideanModulo(targetFacing - avatarFacingYaw + Math.PI, Math.PI * 2) - Math.PI;
        avatarFacingYaw += angle * Math.min(1, deltaSeconds * 8);
      }
      if (!observationAlreadyComplete && droneStartedAt === undefined && (standInStream ? movingSeconds >= streamDuration : position.x >= endX)) {
        droneStartedAt = now; droneStartPosition = camera.position.clone();
        revealDuration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 4800;
        setRevealing(true); document.exitPointerLock?.();
        callbacksRef.current.onRevealStarted?.();
        if (rateExperience) {
          rateRevealEndNotified = true;
          callbacksRef.current.onEnd(movingSeconds * streamTimeScale);
        }
      }
      const elapsedSeconds = rateExperience ? movingSeconds * streamTimeScale : movingSeconds;
      const altitude = altitudeRef.current;
      const altitudeMode = altitude !== undefined;
      const fullYearMaterialField = fullYearAltitudeContext ? built.scene.getObjectByName("waist-high material surface") as THREE.Mesh | undefined : undefined;
      if (fullYearMaterialField) fullYearMaterialField.visible = !altitudeMode || altitude! >= 30;
      const ratePersonPosition = rateExperience
        ? built.scene.getObjectByName("rate material pile")?.userData.fathomRatePersonPosition as { x: number; y: number; z: number } | undefined
        : undefined;
      built.update(elapsedSeconds, inDroneShot || altitudeMode ? -1 : position.x, { x: ratePersonPosition?.x ?? position.x, z: ratePersonPosition?.z ?? position.z, facingYaw: avatarFacingYaw, moving: ratePersonPosition ? false : travelled > 0, phase: movingSeconds * Math.PI * 2, thirdPerson: altitudeMode || inDroneShot || cameraModeRef.current, reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches });
      if (ratePersonPosition) {
        const rateAvatar = built.scene.getObjectByName("Fathom human scale reference");
        if (rateAvatar) rateAvatar.position.y = ratePersonPosition.y;
        const avatarShadow = built.scene.getObjectByName("Fathom avatar contact occlusion");
        if (avatarShadow) avatarShadow.position.y = ratePersonPosition.y + 0.012;
      }
      const sourceSign = built.scene.getObjectByName("Fathom source marker sign");
      if (sourceSign) sourceSign.visible = !altitudeMode && !rateExperience;
      const uncertaintyEdge = built.scene.getObjectByName("Uncertainty footprint edge");
      if (uncertaintyEdge) uncertaintyEdge.visible = !altitudeMode;
      const ratePile = rateExperience ? built.scene.getObjectByName("rate material pile") : undefined;
      const rateBounds = ratePile?.userData.fathomRateBounds as THREE.Box3 | undefined;
      ratePile?.updateWorldMatrix(true, true);
      const rateWorldBounds = ratePile && rateBounds ? rateBounds.clone().applyMatrix4(ratePile.matrixWorld) : undefined;
      const ratePileCenter = rateWorldBounds && !rateWorldBounds.isEmpty() ? rateWorldBounds.getCenter(new THREE.Vector3()) : new THREE.Vector3();
      const rateFrameBounds = rateExperience ? (rateBounds?.clone() ?? new THREE.Box3()) : undefined;
      const avatarBoundsObject = rateExperience || shareCubeMode ? built.scene.getObjectByName("Fathom human scale reference") : undefined;
      if (rateFrameBounds && avatarBoundsObject) rateFrameBounds.union(new THREE.Box3().setFromObject(avatarBoundsObject));
      const rateFrameCenter = rateFrameBounds && !rateFrameBounds.isEmpty() ? rateFrameBounds.getCenter(new THREE.Vector3()) : new THREE.Vector3(0, 0.8, 0);
      const rateFrameSize = rateFrameBounds && !rateFrameBounds.isEmpty() ? rateFrameBounds.getSize(new THREE.Vector3()) : new THREE.Vector3(3, 2, 3);
      const shareCube = shareCubeMode ? built.scene.getObjectByName("share volume cube") : undefined;
      const shareCubeBounds = shareCube ? new THREE.Box3().setFromObject(shareCube) : undefined;
      if (shareCubeBounds && avatarBoundsObject) shareCubeBounds.union(new THREE.Box3().setFromObject(avatarBoundsObject));
      const shareCubeCenter = shareCubeBounds?.getCenter(new THREE.Vector3()) ?? new THREE.Vector3();
    shareCubeReturnToPersonRef.current = () => {
      shareCubeHoldPerson = true; shareCubeUserMoved = false; shareCubeZoom = 1;
      shareCubeCameraPhase = "person"; shareCubeAnimationStartedAt = undefined;
      shareCubePersonPosition = undefined; shareCubePersonTarget = undefined;
    };
      const revealSolid = renderedSpecs[0]!.encoding.layout.solid;
      const revealOffsetZ = renderedSpecs.length === 1 && revealSolid && renderedSpecs[0]!.encoding.embodiment.mode !== "wade"
        ? Math.max(2.5, renderedSpecs[0]!.encoding.layout.laneWidthM / 2) + revealSolid.widthM / 2 + 1
        : 0;
      const revealWidth = rateExperience ? rateFrameSize.x : Math.max(...renderedSpecs.map((spec) => spec.encoding.embodiment.footprint?.widthM ?? spec.encoding.layout.solid?.widthM ?? spec.encoding.layout.pathLengthM));
      const revealDepth = rateExperience ? rateFrameSize.z : Math.max(...renderedSpecs.map((spec) => spec.encoding.embodiment.footprint?.depthM ?? spec.encoding.layout.solid?.depthM ?? spec.encoding.layout.laneWidthM));
      const isFieldReveal = !rateExperience && renderedSpecs.some((spec) => spec.encoding.embodiment.mode === "wade");
      const center = rateExperience ? rateFrameCenter : new THREE.Vector3(isFieldReveal ? revealWidth / 2 : endX / 2, 1, revealOffsetZ);
      if (finalAvatarMarker && altitudeRef.current === undefined) finalAvatarMarker.visible = false;
      if (altitudeRef.current === undefined && droneStartedAt !== undefined && droneStartPosition) {
        const linearProgress = revealDuration === 0 ? 1 : THREE.MathUtils.clamp((now - droneStartedAt) / revealDuration, 0, 1);
        const eased = linearProgress * linearProgress * (3 - 2 * linearProgress);
        const extent = Math.max(endX, revealWidth, revealDepth, ...renderedSpecs.map((spec) => spec.encoding.layout.laneWidthM));
        const pullback = rateExperience ? Math.max(14, Math.max(rateFrameSize.x, rateFrameSize.y, rateFrameSize.z) * 1.2 + 4) : Math.max(100, extent * 0.78);
        const destination = rateExperience ? new THREE.Vector3(center.x - pullback * 0.7, center.y + pullback * 0.55, center.z + pullback * 0.76) : new THREE.Vector3(center.x, Math.max(70, pullback * 0.72), revealOffsetZ + pullback);
        camera.position.lerpVectors(droneStartPosition, destination, eased); camera.lookAt(center);
      } else if (altitudeRef.current !== undefined) {
        const altitude = THREE.MathUtils.clamp(altitudeRef.current, 1.7, altitudeMaxRef.current);
        const first = renderedSpecs[0]!;
        if (rateExperience && rateWorldBounds && !rateWorldBounds.isEmpty() && altitude <= 3) {
          const nearPosition = new THREE.Vector3(rateWorldBounds.min.x - 1.5, altitude, rateWorldBounds.min.z - 2);
          const personCenter = ratePersonPosition
            ? new THREE.Vector3(ratePersonPosition.x, ratePersonPosition.y + avatarLook.heightM * 0.5, ratePersonPosition.z)
            : ratePileCenter.clone();
          const nearTarget = ratePileCenter.clone().lerp(personCenter, 0.6);
          camera.position.copy(nearPosition);
          camera.lookAt(nearTarget);
        } else {
        const footprint = first.encoding.embodiment.footprint;
        const revealSolid = first.encoding.layout.solid;
        const focusZ = renderedSpecs.length === 1 && revealSolid && first.encoding.embodiment.mode !== "wade"
          ? Math.max(2.5, first.encoding.layout.laneWidthM / 2) + revealSolid.widthM / 2 + 1 : 0;
        const fieldWidth = footprint?.widthM ?? endX;
        const fieldDepth = footprint?.depthM ?? first.encoding.layout.laneWidthM;
        const semakauArea = first.assumptions.find((assumption) => assumption.key === "semakau_area_m2")?.value;
        const semakauCenterZ = semakauArea ? fieldDepth / 2 + Math.sqrt(semakauArea) / 2 + 90 : 0;
        const fieldCenterX = first.encoding.embodiment.mode === "wade" ? fieldWidth / 2 : endX / 2;
        const wholeCenter = new THREE.Vector3(semakauArea && first.encoding.embodiment.mode === "wade" ? (fieldCenterX + fieldWidth * 0.9) / 2 : fieldCenterX, 0, focusZ ? focusZ : semakauCenterZ / 2);
        const walkEnd = rateExperience ? new THREE.Vector3(ratePileCenter.x, 0, ratePileCenter.z) : new THREE.Vector3(endX, 0, 0);
        const rawZoomBlend = THREE.MathUtils.clamp(Math.log(altitude / 1.7) / Math.log(altitudeMaxRef.current / 1.7), 0, 1);
        const zoomBlend = rateExperience ? THREE.MathUtils.clamp((rawZoomBlend - 0.58) / 0.42, 0, 1) : rawZoomBlend;
        const focus = walkEnd.lerp(wholeCenter, zoomBlend);
        const distance = Math.max(3.2, altitude * 1.13, altitude >= 10 ? 100 : 0);
        const cameraTargetY = rateExperience ? THREE.MathUtils.lerp(ratePileCenter.y, 0, zoomBlend) : THREE.MathUtils.lerp(avatarLook.heightM * 0.85, 0, zoomBlend);
        const cameraTarget = new THREE.Vector3(focus.x, altitude <= 25 ? Math.max(cameraTargetY, altitude * 0.5) : cameraTargetY, focus.z);
        const desired = new THREE.Vector3(focus.x + distance * 0.1, altitude, focus.z + distance * 0.45);
        camera.position.lerp(desired, 1 - Math.exp(-deltaSeconds * 5));
        camera.lookAt(cameraTarget);
        if (finalAvatarMarker) {
          const pixelHeight = Math.max(1, host.clientHeight);
          const markerDistance = camera.position.distanceTo(finalAvatarMarker.position);
          const worldUnitsPerPixel = 2 * markerDistance * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / pixelHeight;
          const markerScale = altitude < 20 ? 1 : THREE.MathUtils.clamp(20 * worldUnitsPerPixel / 0.5, 1, 18);
          const pulse = markerScale * (0.94 + Math.sin(now / 260) * 0.06);
          camera.updateMatrixWorld(true);
          const markerScreen = finalAvatarMarker.position.clone().project(camera);
          finalAvatarMarker.visible = markerScreen.z > -1 && markerScreen.z < 1 && Math.abs(markerScreen.x) < 0.96 && Math.abs(markerScreen.y) < 0.96;
          finalAvatarMarker.scale.setScalar(pulse);
        }
        }
      } else {
        if (finalAvatarMarker) finalAvatarMarker.visible = false;
        if (rateExperience) {
          if (rateExperience.volumePerSecond && rateWorldBounds && !rateWorldBounds.isEmpty()) {
            const pileSize = rateWorldBounds.getSize(new THREE.Vector3());
            const aspect = Math.max(0.1, host.clientWidth / Math.max(1, host.clientHeight));
            const horizontalFov = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * aspect);
            const mobileFramingDistance = Math.max(rateFrameSize.x, rateFrameSize.z) * 0.8 / (2 * Math.tan(horizontalFov / 2));
            const horizontalDistance = Math.max(pileSize.z * 1.6, pileSize.y * 1.8 + 5, mobileFramingDistance, 12);
            const pitch = THREE.MathUtils.degToRad(25);
            const desired = new THREE.Vector3(ratePileCenter.x, ratePileCenter.y + horizontalDistance * Math.tan(pitch), ratePileCenter.z - horizontalDistance);
            camera.position.lerp(desired, 1 - Math.exp(-deltaSeconds * 4.5));
            camera.lookAt(ratePileCenter);
          } else {
            const span = Math.max(rateFrameSize.x, rateFrameSize.y * 1.8, rateFrameSize.z, 3);
            const distance = span * 1.08 + 3.5;
            const desired = new THREE.Vector3(rateFrameCenter.x - distance * 0.68, Math.max(2.8, rateFrameCenter.y + distance * 0.36), rateFrameCenter.z + distance * 0.7);
            camera.position.lerp(desired, 1 - Math.exp(-deltaSeconds * 4.5));
            camera.lookAt(rateFrameCenter);
          }
          cameraReady = true;
        } else if (shareCubeMode) {
          const edge = shareCubeEdgeM ?? 1;
          const avatarCenter = avatarBoundsObject ? new THREE.Box3().setFromObject(avatarBoundsObject).getCenter(new THREE.Vector3()) : new THREE.Vector3(1.35, avatarLook.heightM / 2, 1.35);
          shareCubePersonPosition = new THREE.Vector3(avatarCenter.x - 2.2, Math.min(avatarLook.heightM, 1.62), avatarCenter.z + 2.2);
          shareCubePersonTarget = new THREE.Vector3(avatarCenter.x, avatarLook.heightM * 0.52, avatarCenter.z);
          if (shareCubeAnimationStartedAt === undefined) shareCubeAnimationStartedAt = now;
          if (shareCubeCameraPhase === "person") {
            camera.position.copy(shareCubePersonPosition);
            camera.lookAt(shareCubePersonTarget);
            if (!shareCubeHoldPerson && now - shareCubeAnimationStartedAt >= 1_500) {
              shareCubeCameraPhase = "pullback"; shareCubeAnimationStartedAt = now;
              shareCubePullbackStartPosition = camera.position.clone(); shareCubePullbackStartTarget = shareCubePersonTarget.clone();
            }
          } else {
            const pullbackDistance = Math.max(edge * 2.05, 32) / shareCubeZoom;
            const horizontal = Math.cos(shareCubePitch) * pullbackDistance;
            const orbitPosition = shareCubeCenter.clone().add(new THREE.Vector3(Math.sin(shareCubeYaw) * horizontal, Math.sin(shareCubePitch) * pullbackDistance, Math.cos(shareCubeYaw) * horizontal));
            const progress = shareCubeCameraPhase === "whole" ? 1 : THREE.MathUtils.clamp((now - (shareCubeAnimationStartedAt ?? now)) / 2_300, 0, 1);
            const eased = progress * progress * (3 - 2 * progress);
            const target = (shareCubePullbackStartTarget ?? shareCubePersonTarget ?? shareCubeCenter).clone().lerp(shareCubeCenter, eased);
            camera.position.lerpVectors(shareCubePullbackStartPosition ?? shareCubePersonPosition ?? orbitPosition, orbitPosition, eased);
            camera.lookAt(target);
            if (progress >= 1) shareCubeCameraPhase = "whole";
          }
          cameraReady = true;
        } else if (cameraModeRef.current) {
          const viewForward = new THREE.Vector3(Math.sin(yaw), 0, -Math.cos(yaw));
          const cameraTarget = new THREE.Vector3(position.x, Math.max(0.9, avatarLook.heightM * 0.65), position.z).addScaledVector(viewForward, 0.75);
          const horizontalDistance = 4.2 * Math.cos(pitch);
          const cameraPosition = cameraTarget.clone().addScaledVector(viewForward, -horizontalDistance);
          cameraPosition.y = Math.max(1.2, cameraTarget.y + 1.55 - Math.sin(pitch) * 4.2);
          if (!cameraReady) { camera.position.copy(cameraPosition); cameraReady = true; }
          else camera.position.lerp(cameraPosition, 1 - Math.exp(-deltaSeconds * (window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 28 : 9)));
          camera.lookAt(cameraTarget);
        } else {
          camera.position.set(position.x, position.y + EYE_HEIGHT_M * avatarLook.heightM / 1.75, position.z);
          camera.rotation.order = "YXZ"; camera.rotation.set(pitch, -yaw, 0);
          cameraReady = true;
        }
      }
      if (personHeightCalloutMode && sharePersonCalloutRef.current && avatarBoundsObject) {
        camera.updateMatrixWorld(true);
        const bounds = new THREE.Box3().setFromObject(avatarBoundsObject);
        const top = new THREE.Vector3(bounds.getCenter(new THREE.Vector3()).x, bounds.max.y + 0.04, bounds.getCenter(new THREE.Vector3()).z).project(camera);
        const visible = top.z > -1 && top.z < 1 && Math.abs(top.x) < 0.96 && Math.abs(top.y) < 0.96;
        sharePersonCalloutRef.current.style.left = `${(top.x + 1) * 50}%`;
        sharePersonCalloutRef.current.style.top = `${(1 - top.y) * 50}%`;
        sharePersonCalloutRef.current.style.visibility = visible ? "visible" : "hidden";
      }
      if (altitudeLandmarks) {
        const showProxies = altitudeMode && altitude! >= 10;
        altitudeLandmarks.visible = showProxies;
        if (showProxies) {
          const first = renderedSpecs[0]!;
          const footprint = first.encoding.embodiment.footprint;
          const width = footprint?.widthM ?? endX;
          const isPopulation = /people|person|population|resident|worker|student|visitor|hunger/i.test(`${first.quantity.subject} ${first.quantity.unit}`);
          const depth = isPopulation ? Math.max(80, width * 0.9) : footprint?.depthM ?? first.encoding.layout.laneWidthM;
          const semakauArea = first.assumptions.find((assumption) => assumption.key === "semakau_area_m2")?.value;
          const semakauCenterZ = semakauArea ? depth / 2 + Math.sqrt(semakauArea) / 2 + 90 : 0;
          const centerX = first.encoding.embodiment.mode === "wade" ? width / 2 : endX / 2;
          const wholeCenter = new THREE.Vector3(semakauArea && first.encoding.embodiment.mode === "wade" ? (centerX + width * 0.9) / 2 : centerX, 0, semakauCenterZ / 2);
          const walkEnd = rateExperience ? new THREE.Vector3(ratePileCenter.x, 0, ratePileCenter.z) : new THREE.Vector3(endX, 0, 0);
          const rawBlend = THREE.MathUtils.clamp(Math.log(altitude! / 1.7) / Math.log(altitudeMaxRef.current / 1.7), 0, 1);
          const blend = rateExperience ? THREE.MathUtils.clamp((rawBlend - 0.58) / 0.42, 0, 1) : rawBlend;
          const focus = walkEnd.lerp(wholeCenter, blend);
          const benchmarks = altitudeLandmarks.children;
          const z = focus.z - Math.min(depth * 0.4, altitude! * 0.4);
          const spread = altitude! >= width * 0.3 ? width * 0.4 : Math.min(width * 0.4, Math.max(30, altitude! * 0.35));
          const center = THREE.MathUtils.clamp(focus.x, spread, Math.max(spread, width - spread));
          benchmarks.forEach((proxy, index) => {
            const height = proxy.userData.fathomBenchmarkHeightM as number;
            const structure = proxy.userData.fathomStructure as THREE.Group | undefined;
            const label = proxy.userData.fathomLabelSprite as THREE.Sprite | undefined;
            const structureVisible = height <= altitude! * 0.7;
            const x = benchmarks.length === 1 ? center : center + spread * (2 * index / (benchmarks.length - 1) - 1);
            proxy.visible = true;
            proxy.position.set(x, 0, z);
            if (structure) structure.visible = structureVisible;
            if (label) {
              label.visible = true;
              const anchor = label.userData.fathomAnchorPosition as THREE.Vector3 | undefined;
              if (anchor) label.position.copy(anchor);
              label.position.y = structureVisible ? height + Math.max(5, height * 0.04) : 3.2;
            }
          });
          const labelsNeedSpread = altitude! >= altitudeMaxRef.current * 0.42;
          const desiredLabelX = benchmarks.length === 3 ? [0.48, 0.68, 0.86] : benchmarks.length === 2 ? [0.55, 0.82] : [0.68];
          const desiredLabelY = benchmarks.map(() => 0.27);
          camera.updateMatrixWorld(true);
          benchmarks.forEach((proxy, index) => {
            const label = proxy.userData.fathomLabelSprite as THREE.Sprite | undefined;
            const leader = proxy.userData.fathomLabelLeader as THREE.Line | undefined;
            if (!label || !leader) return;
            leader.visible = labelsNeedSpread;
            if (!labelsNeedSpread) return;
            proxy.updateWorldMatrix(true, true);
            const originalWorld = label.getWorldPosition(new THREE.Vector3());
            const labelWorld = screenAnchoredWorldPosition(originalWorld, desiredLabelX[index]!, desiredLabelY[index]!, camera);
            label.position.copy(proxy.worldToLocal(labelWorld.clone()));
            proxy.updateWorldMatrix(true, true);
            const anchorY = proxy.userData.fathomBenchmarkHeightM as number <= altitude! * 0.7 ? (proxy.userData.fathomBenchmarkHeightM as number) : 0.35;
            const anchor = proxy.localToWorld(new THREE.Vector3(0, anchorY, 0));
            const leaderGeometry = leader.geometry as THREE.BufferGeometry;
            leaderGeometry.setFromPoints([proxy.worldToLocal(anchor.clone()), proxy.worldToLocal(labelWorld.clone())]); leaderGeometry.computeBoundingSphere();
          });
        }
      }
      if (altitudeFullExtent) altitudeFullExtent.visible = altitudeMode && altitude! >= altitudeMaxRef.current * 0.42;
      if (altitudeFullExtent?.visible) {
        const yearLabel = built.scene.getObjectByName("Altitude label: One year, if gathered") as THREE.Sprite | undefined;
        const observedLabel = built.scene.getObjectByName("Altitude label: 30-minute observed pile") as THREE.Sprite | undefined;
        let semakauLabel: THREE.Sprite | undefined;
        built.scene.traverse((object) => { if (object instanceof THREE.Sprite && object.name.startsWith("Altitude label: Semakau Landfill")) semakauLabel = object; });
        const observedMarker = built.scene.getObjectByName("Observed 30-minute pile marker");
        const observedLeader = built.scene.getObjectByName("Observed pile label leader") as THREE.Line | undefined;
        const semakauLeader = built.scene.getObjectByName("Semakau area label leader") as THREE.Line | undefined;
        if (yearLabel?.parent) {
          camera.updateMatrixWorld(true);
          const anchorPosition = yearLabel.userData.fathomAnchorPosition as THREE.Vector3 | undefined;
          if (anchorPosition) yearLabel.position.copy(anchorPosition);
          yearLabel.parent.updateWorldMatrix(true, false);
          yearLabel.updateWorldMatrix(true, false);
          const world = yearLabel.getWorldPosition(new THREE.Vector3());
          const targetWorld = screenAnchoredWorldPosition(world, 0.72, 0.36, camera);
          yearLabel.position.copy(yearLabel.parent.worldToLocal(targetWorld));
        }
        if (observedLabel?.parent) {
          const anchorPosition = observedLabel.userData.fathomAnchorPosition as THREE.Vector3 | undefined;
          if (anchorPosition) observedLabel.position.copy(anchorPosition);
          observedLabel.parent.updateWorldMatrix(true, false);
          observedLabel.updateWorldMatrix(true, false);
          const world = observedLabel.getWorldPosition(new THREE.Vector3());
          const labelWorld = screenAnchoredWorldPosition(world, 0.5, 0.39, camera);
          observedLabel.position.copy(observedLabel.parent.worldToLocal(labelWorld.clone()));
          if (observedLeader?.geometry && observedMarker) {
            const markerWorld = observedMarker.getWorldPosition(new THREE.Vector3());
            const extent = altitudeFullExtent;
            const leaderGeometry = observedLeader.geometry as THREE.BufferGeometry;
            leaderGeometry.setFromPoints([extent.worldToLocal(markerWorld), extent.worldToLocal(labelWorld)]);
            leaderGeometry.computeBoundingSphere();
          }
        }
        if (semakauLabel?.parent) {
          const anchorPosition = semakauLabel.userData.fathomAnchorPosition as THREE.Vector3 | undefined;
          if (anchorPosition) semakauLabel.position.copy(anchorPosition);
          semakauLabel.parent.updateWorldMatrix(true, false);
          semakauLabel.updateWorldMatrix(true, false);
          const world = semakauLabel.getWorldPosition(new THREE.Vector3());
          const labelWorld = screenAnchoredWorldPosition(world, 0.62, 0.5, camera);
          semakauLabel.position.copy(semakauLabel.parent.worldToLocal(labelWorld.clone()));
          if (semakauLeader?.geometry && anchorPosition) {
            const anchorWorld = semakauLabel.parent.localToWorld(new THREE.Vector3(anchorPosition.x, 0.06, anchorPosition.z));
            const leaderGeometry = semakauLeader.geometry as THREE.BufferGeometry;
            leaderGeometry.setFromPoints([semakauLabel.parent.worldToLocal(anchorWorld), semakauLabel.parent.worldToLocal(labelWorld)]);
            leaderGeometry.computeBoundingSphere();
          }
        }
      }
      for (const group of altitudeCrowdDots) {
        const useDots = altitudeMode && altitude! >= 30;
        group.people.forEach((mesh) => { mesh.visible = !useDots; });
        group.field.visible = useDots;
        group.dots.forEach((mesh) => {
          mesh.visible = useDots;
          const material = mesh.material as THREE.PointsMaterial;
          material.size = Math.max(3, host.clientWidth * 0.006);
        });
      }
      const baseFog = built.scene.userData.fathomBaseFog as { near: number; far: number } | undefined;
      if (baseFog) {
        if (!altitudeMode) built.scene.fog = new THREE.Fog(built.scene.background instanceof THREE.Color ? built.scene.background : 0xdce7e4, baseFog.near, baseFog.far);
        else {
          const fogBlend = THREE.MathUtils.clamp(altitude! / (altitudeMaxRef.current * 0.72), 0, 1);
          if (fogBlend >= 1) built.scene.fog = null;
          else {
            if (!(built.scene.fog instanceof THREE.Fog)) built.scene.fog = new THREE.Fog(built.scene.background instanceof THREE.Color ? built.scene.background : 0xdce7e4, baseFog.near, baseFog.far);
            built.scene.fog.near = baseFog.near;
            built.scene.fog.far = THREE.MathUtils.lerp(baseFog.far, altitudeMaxRef.current * 4, fogBlend);
          }
        }
      }
      if (now >= nextSoundRefresh) {
        const world = renderedSpecs[0]!;
        const isPeople = /people|person|population|resident|worker|student|visitor|hunger/i.test(`${world.quantity.subject} ${world.quantity.unit}`);
        const withinData = position.x > 0 && position.x < endX;
        const groupedCrowd = Math.min(0.05, 0.006 + Math.log10(Math.max(1, world.encoding.layout.itemsPerRendered)) * 0.006);
        const proximity = 1 - THREE.MathUtils.clamp(Math.abs(position.x - endX / 2) / Math.max(1, endX / 2), 0, 1);
        const towerTone = world.encoding.layout.solid ? Math.min(0.042, world.encoding.layout.solid.heightM / 40 * 0.035) * proximity : 0;
        walkAudio.setCrowd(withinData && !inDroneShot ? (isPeople ? groupedCrowd : towerTone) : 0);
        if (world.quantity.dimension === "duration") {
          const reachedTick = Math.floor(position.x * world.readout.counterPerMetre / 100_000);
          for (let index = 0; index < Math.min(3, reachedTick - lastDurationTick); index++) walkAudio.tick();
          lastDurationTick = Math.max(lastDurationTick, reachedTick);
        }
        nextSoundRefresh = now + 350;
      }
      try { renderer.render(built.scene, camera); }
      catch (error) {
        if (activeBackend === "WebGPU") { switchToWebGL(error instanceof Error ? error.message : "WebGPU rendering failed."); return; }
        setRendererError(`The 3D renderer stopped. Use the text transcript below. ${error instanceof Error ? error.message : ""}`);
        setRenderMode("Text transcript"); renderer?.dispose?.(); renderer = undefined; return;
      }
      qualityFrames++;
      const qualityWindowMs = now - qualityWindowStart;
      if (qualityWindowMs >= 2000) {
        const fps = qualityFrames * 1000 / qualityWindowMs;
        const targetFps = mobileQuality ? 28 : 55;
        const nextQuality = fps < targetFps - 2 && qualityIndex < QUALITY_NAMES.length - 1
          ? qualityIndex + 1
          : fps > targetFps + 8 && qualityIndex > 0 ? qualityIndex - 1 : qualityIndex;
        if (nextQuality !== qualityIndex) {
          qualityIndex = nextQuality; applyRendererQuality();
          try { window.localStorage.setItem(qualityStorageKey, String(qualityIndex)); } catch { /* Quality remains adaptive for this session. */ }
        }
        qualityWindowStart = now; qualityFrames = 0;
      }
      if (now - lastHudUpdate > 90 || position.x >= endX) {
        lastHudUpdate = now;
        const sourceWindow = streamDuration * (rateExperience ? streamTimeScale : 1);
        const counts = renderedSpecs.map((spec) => standInStream
          ? rateExperience ? Math.min(rateExperience.amountPerSecond * sourceWindow, elapsedSeconds * rateExperience.amountPerSecond)
            : Math.min(spec.encoding.layout.itemsRepresented, elapsedSeconds * spec.quantity.siValue)
          : Math.min(spec.encoding.layout.pathLengthM, position.x) * spec.readout.counterPerMetre);
        callbacksRef.current.onProgress({
          distanceM: standInStream ? elapsedSeconds : position.x,
          totalM: standInStream ? sourceWindow : endX,
          elapsedSeconds, counts,
          laneDistancesM: renderedSpecs.map((spec) => standInStream ? movingSeconds : Math.min(position.x, spec.encoding.layout.pathLengthM)),
          laneTotalsM: renderedSpecs.map((spec) => standInStream ? spec.walk.estimatedSeconds : spec.encoding.layout.pathLengthM),
          ended: standInStream ? movingSeconds >= streamDuration : position.x >= endX
        });
      }
      if (droneStartedAt !== undefined && now - droneStartedAt >= revealDuration && !droneCaptured) {
        droneCaptured = true;
        try { if (canvas) callbacksRef.current.onDroneFrame?.(canvas.toDataURL("image/png")); } catch { /* Keep the text reveal available if the renderer cannot capture its canvas. */ }
        if (!rateRevealEndNotified) callbacksRef.current.onEnd(movingSeconds);
      }
    };
    const visibilitychange = () => {
      const now = performance.now();
      if (document.hidden) hiddenAt = now;
      else if (hiddenAt !== undefined) {
        lastFrame = now; hiddenAt = undefined;
      }
    };

    mount.replaceChildren();
    if (host && typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(resize);
      resizeObserver.observe(host);
    }
    resumeAnimationRef.current = () => {
      if (!destroyed && activeRef.current && !animationRunning) {
        lastFrame = performance.now();
        animate();
      }
    };
    void start();
    animate();
    window.addEventListener("resize", resize);
    window.addEventListener("keydown", keydown, { passive: false });
    window.addEventListener("keyup", keyup);
    window.addEventListener("blur", clearPressed);
    window.addEventListener("mousemove", mousemove);
    document.addEventListener("visibilitychange", visibilitychange);
    return () => {
      destroyed = true; animationRunning = false; cancelAnimationFrame(animationFrame); resizeObserver?.disconnect(); resumeAnimationRef.current = () => {}; detachGpuHealth(); removeCanvasListeners(canvas);
      if (debugBridge && debugWindow.__fathomWalkerDebug === debugBridge) delete debugWindow.__fathomWalkerDebug;
      window.removeEventListener("resize", resize); window.removeEventListener("keydown", keydown); window.removeEventListener("keyup", keyup);
      window.removeEventListener("blur", clearPressed); window.removeEventListener("mousemove", mousemove);
      document.removeEventListener("visibilitychange", visibilitychange); document.exitPointerLock?.();
      try { built?.dispose(); } catch { /* Keep route changes safe after a renderer cache failure. */ }
      for (const geometry of new Set(extraGeometries)) { try { geometry.dispose(); } catch { /* Continue disposing remaining resources. */ } }
      for (const material of new Set(extraMaterials)) { try { material.dispose(); } catch { /* Continue disposing remaining resources. */ } }
      for (const texture of new Set(extraTextures)) { try { texture.dispose(); } catch { /* Continue disposing remaining resources. */ } }
      try { pendingRenderer?.dispose?.(); } catch { /* A failed WebGPU device may already be torn down. */ }
      try { renderer?.dispose?.(); } catch { /* A failed WebGPU device may already be torn down. */ }
      mount.replaceChildren();
    };
  }, [specKey, forceWebGL, guessDistanceM, runId, avatarLook, rateExperience, streamTimeScale, shareCubeEdgeM, fullYearAltitudeContext]);

  useEffect(() => {
    if (active) resumeAnimationRef.current();
  }, [active]);

  const toggleRenderer = () => {
    const next = !forceWebGL;
    try { if (next) window.localStorage.setItem("fathom-renderer", "webgl"); else window.localStorage.removeItem("fathom-renderer"); } catch { /* storage can be unavailable in private contexts */ }
    setForceWebGL(next);
  };
  const updateStick = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (stickPointer.current !== event.pointerId) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const radius = bounds.width * 0.31;
    const x = THREE.MathUtils.clamp(event.clientX - (bounds.left + bounds.width / 2), -radius, radius);
    const y = THREE.MathUtils.clamp(event.clientY - (bounds.top + bounds.height / 2), -radius, radius);
    setStick({ x, y });
    setTouch({ forward: y < -radius * 0.25, backward: y > radius * 0.25, left: x < -radius * 0.25, right: x > radius * 0.25 });
  };
  const releaseStick = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (stickPointer.current !== event.pointerId) return;
    stickPointer.current = null; setStick({ x: 0, y: 0 }); setTouch({ forward: false, backward: false, left: false, right: false });
  };

  return <div className={`canvas-wrap ${vignette ? "with-vignette" : ""}`} ref={hostRef}>
    <div className="canvas-mount" ref={canvasMountRef} />
    {!shareCubeMode && <div className="render-chip" title={rendererReason || (qualityTier === "Fallback" ? "Low-detail rendering profile to keep frame rate stable." : "")}><span className="live-dot" />{renderMode === "starting" ? "Preparing world" : renderMode}{renderMode !== "starting" && ` · ${qualityTier}`}{rendererReason && <small>{rendererReason}</small>}{qualityTier === "Fallback" && <small>Low-detail profile for performance</small>}</div>}
    {rendererError && <div className="canvas-error" role="status"><strong>3D view unavailable</strong><span>{rendererError}</span><p>The complete sourced claim and walk transcript remain available below.</p></div>}
    {personHeightCalloutMode && <div className="share-cube-person-callout" ref={sharePersonCalloutRef} aria-label={`Person height: ${avatarLook.heightM.toFixed(2)} metres`}><strong>{avatarLook.heightM.toFixed(2)} m</strong></div>}
    {shareCubeMode && <>
      <div className="share-cube-preview-controls"><button type="button" onClick={() => shareCubeReturnToPersonRef.current()}>Back to person</button><span>{touchInputAvailable ? "Drag to orbit · pinch to zoom" : "Drag to orbit · scroll or pinch to zoom"}</span></div>
    </>}
    {!shareCubeMode && <div className="canvas-controls">
      <div className="desktop-controls">{streamWorld ? <span>Stand still while the source rate unfolds</span> : <span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> walk · <kbd>Q</kbd><kbd>E</kbd> turn</span>}<span>Drag to orbit · <kbd>V</kbd> switch view · <kbd>PgUp</kbd>/<kbd>PgDn</kbd> tilt</span></div>
      {!streamWorld && <div className="virtual-stick" role="group" aria-label="Walk direction. Drag on the right side of the world to look around." onPointerDown={(event) => { stickPointer.current = event.pointerId; event.currentTarget.setPointerCapture(event.pointerId); updateStick(event); }} onPointerMove={updateStick} onPointerUp={releaseStick} onPointerCancel={releaseStick}><span>MOVE</span><i style={{ transform: "translate(" + stick.x + "px, " + stick.y + "px)" }} /></div>}
      {!streamWorld && <button className={`control-pill ${guided ? "active" : ""}`} onClick={() => setGuided(!guided)} aria-pressed={guided}>{guided ? "Guided rail on" : "Guided rail"}</button>}
      <button className="control-pill" onClick={() => { cameraModeRef.current = !cameraModeRef.current; setThirdPerson(cameraModeRef.current); }} aria-pressed={thirdPerson}>{thirdPerson ? "Third person · V" : "First person · V"}</button>
      <button className={`control-pill ${vignette ? "active" : ""}`} onClick={() => setVignette(!vignette)} aria-pressed={vignette}>Vignette</button>
      <button className={`control-pill ${muted ? "" : "active"}`} onClick={() => { const next = !muted; setMuted(next); walkAudio.setMuted(next); }} aria-pressed={!muted} aria-label={muted ? "Unmute walk sounds" : "Mute walk sounds"}>{muted ? "Sound off" : "Sound on"}</button>
      <button className="control-pill" onClick={toggleRenderer} aria-pressed={forceWebGL}>{forceWebGL ? "Use WebGPU when available" : "Use WebGL"}</button>
      {isFullscreen && <button className="control-pill exit-fullscreen" onClick={() => { if (document.fullscreenElement) void document.exitFullscreen?.(); }}>Exit fullscreen</button>}
      {onBack && <button className="control-pill mobile-back" onClick={onBack}>← Back</button>}
      <button className="help-button" aria-label="Show walk controls" onClick={() => setHelpOpen(!helpOpen)}>?</button>
      {helpOpen && <div className="help-popover">Move at <strong>1.4 m/s</strong> with no speed controls. Orbit with mouse or touch; use Q/E to turn and Page Up/Down to tilt. Press V to switch between third- and first-person. Guided rail walks the route for you. Time counts only while moving.</div>}
    </div>}
    {revealing && exploreAltitudeM === undefined && !shareCubeMode && <div className="drone-caption" role="status">{rateExperience ? "OBSERVATION COMPLETE · THE FULL ARRIVAL IS BEING FRAMED" : "PULLING BACK · THE FULL WALK · SCALE STAYS 1:1 WHERE SHOWN"}</div>}
    {!shareCubeMode && <span className="sound-caption">{soundCaption}</span>}
  </div>;
}
