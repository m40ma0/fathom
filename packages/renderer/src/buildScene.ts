import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { getMaterialKit } from "@fathom/kits";
import { MAX_RENDERED_INSTANCES, REFERENCE_OBJECTS, WorldSpec as WorldSpecSchema, type ReferenceObject, type WorldSpec } from "@fathom/spec";
import { AVATAR_LOOKS, type AvatarLook } from "./avatarLooks";

export type AvatarState = { x: number; z: number; facingYaw: number; moving: boolean; phase: number; thirdPerson: boolean; reducedMotion?: boolean };
export type BuiltScene = { scene: THREE.Scene; start: THREE.Vector3; endX: number; update: (elapsedSeconds: number, cameraX?: number, avatarState?: AvatarState) => void; setQuality?: (quality: number) => void; dispose: () => void };
export type RateScenePresentation = { volumePerSecond?: number; windowSeconds: number; shareCube?: boolean; fullYearContext?: boolean; pileBaseY?: number };
type SceneUpdates = ((elapsedSeconds: number, cameraX: number) => void)[] & { lodFarLimitM?: number };
const palette = { ground: 0xe9e8e3, dark: 0x292d31, muted: 0x8a9296, accent: 0x187f73, marked: 0xe97d46, sky: 0xdce7e4 };

export function buildScene(spec: WorldSpec, laneOffset = 0, avatarLook: AvatarLook = AVATAR_LOOKS[0]!, ratePresentation?: RateScenePresentation, shareCubeEdgeM?: number) : BuiltScene {
  // Older stored worlds and fixtures are upgraded through the same deterministic encoder rules.
  spec = WorldSpecSchema.parse(spec);
  if (!spec.encoding.referenceObjects.length) throw new Error("A world without a human-scale reference cannot be rendered.");
  if (spec.encoding.layout.itemsRendered > MAX_RENDERED_INSTANCES) throw new Error("This world exceeds the rendered-instance ceiling.");
  if (spec.sources.some((source) => !source.verified)) throw new Error("This world has an unverified source and cannot be rendered.");
  const scene = new THREE.Scene();
  const environmentColors: Record<WorldSpec["encoding"]["embodiment"]["environmentId"], { sky: number; ground: number; horizon: number }> = {
    singapore_coast: { sky: 0xe6d9c7, ground: 0xc7b999, horizon: 0x96a99a },
    canyon_rim: { sky: 0xe5d0b8, ground: 0x9f8872, horizon: 0xb58e71 },
    open_ocean: { sky: 0xb6d4d8, ground: 0x99b1a4, horizon: 0x7399a0 },
    global_neutral: { sky: palette.sky, ground: palette.ground, horizon: 0xb8c8bf }
  };
  const environment = environmentColors[spec.encoding.embodiment.environmentId];
  scene.userData.fathomEnvironmentId = spec.encoding.embodiment.environmentId;
  scene.userData.fathomMaterialKitId = spec.encoding.embodiment.kitId;
  scene.background = new THREE.Color(environment.sky);
  const path = ratePresentation ? 18 : spec.encoding.layout.pathLengthM;
  const fullYearContext = Boolean(ratePresentation?.fullYearContext);
  const footprintExtent = ratePresentation && !fullYearContext ? 0 : Math.max(spec.encoding.embodiment.footprint?.widthM ?? 0, spec.encoding.embodiment.footprint?.depthM ?? 0);
  const sceneExtent = ratePresentation && !fullYearContext ? Math.max(45, path) : Math.max(path, footprintExtent);
  const distantRateCoast = Boolean(ratePresentation && !fullYearContext && spec.encoding.embodiment.environmentId === "singapore_coast");
  scene.fog = distantRateCoast
    ? new THREE.Fog(environment.sky, 1_050, 3_300)
    : new THREE.Fog(environment.sky, Math.max(150, sceneExtent + 100), Math.max(600, sceneExtent * 2));
  const objects: THREE.Object3D[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const updates: SceneUpdates = [];
  updates.lodFarLimitM = 120;
  const add = (object: THREE.Object3D) => { scene.add(object); objects.push(object); return object; };
  const groundTexture = makeGroundTexture(sceneExtent, Math.max(spec.encoding.layout.laneWidthM, footprintExtent));
  scene.userData.fathomRatePresentation = Boolean(ratePresentation || shareCubeEdgeM);
  const kitGround = ratePresentation && spec.encoding.embodiment.environmentId === "singapore_coast" ? 0xc7b999
    : spec.encoding.embodiment.kitId === "ground_natural" ? 0x9cac84
    : spec.encoding.embodiment.kitId === "ground_urban" ? 0x979b98
      : spec.encoding.embodiment.kitId === "rock_strata" ? 0xb0a08d : environment.ground;
  const groundMaterial = new THREE.MeshStandardMaterial({ color: kitGround, ...(groundTexture ? { map: groundTexture } : {}), roughness: 0.92 });
  groundMaterial.name = "fathom-ground";
  if (groundTexture) groundMaterial.userData.fathomFallbackMap = groundTexture;
  materials.push(groundMaterial);
  const groundSize = shareCubeEdgeM ? shareCubeEdgeM + 70 : ratePresentation && !fullYearContext ? 180 : Math.max(180, sceneExtent + 100);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(groundSize, shareCubeEdgeM ? groundSize : Math.max(100, footprintExtent + 100, spec.encoding.layout.laneWidthM + 100)), groundMaterial);
  ground.name = "Fathom environmental ground";
  ground.receiveShadow = true;
  geometries.push(ground.geometry);
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(shareCubeEdgeM ? shareCubeEdgeM / 2 + 2 : ratePresentation && !fullYearContext ? 0 : spec.encoding.embodiment.mode === "wade" ? footprintExtent / 2 : spec.encoding.layout.pathLengthM / 2, -0.04, shareCubeEdgeM ? shareCubeEdgeM / 2 + 2 : laneOffset);
  add(ground);
  const ambient = new THREE.HemisphereLight(0xffffff, 0x77786a, 1.25);
  add(ambient);
  const shadowCascades = makeShadowCascades(add, geometries, materials);
  const sun = new THREE.DirectionalLight(0xffeed8, 1.15);
  sun.position.set(25, 45, 10);
  add(sun);
  const horizonDistance = ratePresentation && !fullYearContext ? Math.max(180, (shareCubeEdgeM ?? 0) * 0.9) : Math.max(180, footprintExtent / 2 + 300);
  const omitLiveRateCoastalBands = Boolean(ratePresentation && !fullYearContext && spec.encoding.embodiment.environmentId === "singapore_coast");
  if (!shareCubeEdgeM && !omitLiveRateCoastalBands) addHorizonBlocks(add, geometries, materials, Math.max(path, footprintExtent), laneOffset, environment.horizon, spec.encoding.embodiment.environmentId, horizonDistance);

  const avatar = makeAvatar(avatarLook, geometries, materials);
  if (ratePresentation?.volumePerSecond) {
    const markerX = 0.5;
    const heightGeometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(markerX, 0.04, 0), new THREE.Vector3(markerX, 1.8, 0),
      new THREE.Vector3(markerX - 0.18, 0.04, 0), new THREE.Vector3(markerX + 0.18, 0.04, 0),
      new THREE.Vector3(markerX - 0.18, 1.8, 0), new THREE.Vector3(markerX + 0.18, 1.8, 0)
    ]);
    const heightMaterial = new THREE.LineBasicMaterial({ color: 0x214d40, depthTest: false });
    const heightMarker = new THREE.LineSegments(heightGeometry, heightMaterial);
    heightMarker.name = "Rate observation person height mark";
    heightMarker.renderOrder = 8;
    avatar.group.add(heightMarker);
    geometries.push(heightGeometry); materials.push(heightMaterial);
  }
  avatar.group.traverse((object) => { if ((object as THREE.Mesh).isMesh) { (object as THREE.Mesh).castShadow = true; (object as THREE.Mesh).receiveShadow = true; } });
  const avatarStart = shareCubeEdgeM ? new THREE.Vector3(1.35, 0, 1.35) : new THREE.Vector3(0, 0, laneOffset);
  avatar.group.position.copy(avatarStart);
  add(avatar.group);
  const contactShadow = makeContactShadow(geometries, materials);
  add(contactShadow);
  if (shareCubeEdgeM && shareCubeEdgeM > 0) {
    const markerX = avatarStart.x + 0.5;
    const heightGeometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(markerX, 0.04, avatarStart.z), new THREE.Vector3(markerX, avatarLook.heightM, avatarStart.z),
      new THREE.Vector3(markerX - 0.18, 0.04, avatarStart.z), new THREE.Vector3(markerX + 0.18, 0.04, avatarStart.z),
      new THREE.Vector3(markerX - 0.18, avatarLook.heightM, avatarStart.z), new THREE.Vector3(markerX + 0.18, avatarLook.heightM, avatarStart.z)
    ]);
    const heightMaterial = new THREE.LineBasicMaterial({ color: 0x214d40, depthTest: false });
    const heightMarker = new THREE.LineSegments(heightGeometry, heightMaterial); heightMarker.name = "Share preview person height mark"; heightMarker.renderOrder = 8;
    add(heightMarker); geometries.push(heightGeometry); materials.push(heightMaterial);
    addShareCube(add, geometries, materials, shareCubeEdgeM);
  }

  const halfWidth = Math.max(2.5, spec.encoding.layout.laneWidthM / 2);
  if (!ratePresentation) {
    addLine(add, geometries, materials, -0.7, path + 1.2, laneOffset, halfWidth, 0x5a635e, 0.035);
    addLine(add, geometries, materials, 0, 0.18, laneOffset, halfWidth * 1.5, palette.dark, 0.08);
    addLine(add, geometries, materials, path, 0.18, laneOffset, halfWidth * 1.5, palette.accent, 0.08);

    const sign = makeSign(spec.claim.text, "START", path, halfWidth, laneOffset);
    sign.name = "Fathom source marker sign";
    if (sign.geometry) geometries.push(sign.geometry);
    if (sign.material) materials.push(sign.material as THREE.Material);
    add(sign);
  }

  addDataGeometry(spec, add, geometries, materials, laneOffset, halfWidth, updates, avatarLook, ratePresentation);
  const crowdFigure = scene.getObjectByName("crowd figure instances") as THREE.InstancedMesh | undefined;
  if (crowdFigure) {
    crowdFigure.geometry.computeBoundingBox();
    const crowdHeightM = crowdFigure.geometry.boundingBox!.max.y - crowdFigure.geometry.boundingBox!.min.y;
    const avatarHeightM = new THREE.Box3().setFromObject(avatar.group).getSize(new THREE.Vector3()).y;
    scene.userData.fathomScaleAudit = { avatarHeightM, crowdHeightM };
  }
  if (!ratePresentation) {
    addTimeSlices(spec, add, geometries, materials, laneOffset, updates);
    addMilestones(spec, add, geometries, materials, laneOffset, halfWidth);
    addReferences(spec, add, geometries, materials, path, halfWidth, laneOffset);
    addReferenceAnchors(spec, add, geometries, materials, path, halfWidth, laneOffset);
    validateReferenceCoverage(spec, halfWidth);
  }

  return {
    scene, start: avatarStart.clone(), endX: path,
    update: (elapsedSeconds, cameraX = 0, avatarState) => {
      updates.forEach((update) => update(elapsedSeconds, cameraX));
      if (avatarState) {
        avatar.group.position.x = avatarState.x;
        avatar.group.position.z = laneOffset + avatarState.z;
        avatar.group.rotation.y = avatarState.facingYaw;
        avatar.group.visible = avatarState.thirdPerson;
        const wadeDepth = spec.encoding.embodiment.mode === "wade"
          ? (spec.encoding.embodiment.depthM ?? 0) * THREE.MathUtils.clamp(cameraX / (spec.encoding.embodiment.rampLengthM ?? 10), 0, 1)
          : 0;
        avatar.animate(avatarState.moving, avatarState.phase, wadeDepth, avatarState.reducedMotion ?? false);
        for (const child of avatar.group.children) child.userData.animate?.(avatarState.moving, avatarState.phase, wadeDepth, avatarState.reducedMotion ?? false);
        contactShadow.position.set(avatarState.x, 0.012, laneOffset + avatarState.z);
        for (const cascade of shadowCascades) {
          cascade.target.position.set(avatarState.x, 0, laneOffset + avatarState.z);
          cascade.light.position.set(avatarState.x + 28, 56, laneOffset + avatarState.z + 14);
          cascade.target.updateMatrixWorld();
        }
      }
    },
    setQuality: (quality) => {
      const resolution = quality <= 0 ? 1536 : quality === 1 ? 1024 : quality === 2 ? 768 : quality === 3 ? 512 : 0;
      updates.lodFarLimitM = quality <= 0 ? 150 : quality === 1 ? 120 : quality === 2 ? 90 : quality === 3 ? 60 : 28;
      contactShadow.visible = quality < 4;
      for (const { light } of shadowCascades) {
        light.castShadow = resolution > 0 && !(ratePresentation && !shareCubeEdgeM);
        if (resolution) {
          light.shadow.mapSize.set(resolution, resolution);
          light.shadow.needsUpdate = true;
        }
      }
    },
    dispose: (() => {
      let disposed = false;
      return () => {
        if (disposed) return;
        disposed = true;
        objects.forEach((object) => scene.remove(object));
        const textures = new Set<THREE.Texture>();
        for (const material of new Set(materials)) {
          const textureMaterial = material as THREE.Material & { map?: THREE.Texture; normalMap?: THREE.Texture; roughnessMap?: THREE.Texture; bumpMap?: THREE.Texture };
          for (const texture of [textureMaterial.map, textureMaterial.normalMap, textureMaterial.roughnessMap, textureMaterial.bumpMap]) if (texture) textures.add(texture);
          const fallbackMap = material.userData.fathomFallbackMap as THREE.Texture | undefined;
          if (fallbackMap) textures.add(fallbackMap);
          material.dispose();
        }
        textures.forEach((texture) => texture.dispose());
        new Set(geometries).forEach((geometry) => geometry.dispose());
      };
    })()
  };
}

function addDataGeometry(spec: WorldSpec, add: (object: THREE.Object3D) => THREE.Object3D, geometries: THREE.BufferGeometry[], materials: THREE.Material[], laneOffset: number, halfWidth: number, updates: ((elapsedSeconds: number, cameraX: number) => void)[], avatarLook: AvatarLook, ratePresentation?: RateScenePresentation) {
  const { layout, metaphor } = spec.encoding;
  if (ratePresentation?.shareCube) return;
  if (ratePresentation) {
    if (ratePresentation.fullYearContext && metaphor === "volume_solid" && spec.encoding.embodiment.mode === "wade") {
      addWade(spec, add, geometries, materials, laneOffset, updates);
    }
    addRateFlow(spec, add, geometries, materials, laneOffset, updates, ratePresentation);
    return;
  }
  if (metaphor === "count_file") addCount(spec, add, geometries, materials, laneOffset, updates, avatarLook);
  if (metaphor === "proportion_crowd") addCrowd(spec, add, geometries, materials, laneOffset, updates, avatarLook);
  else if (metaphor === "volume_solid" && spec.encoding.embodiment.mode === "wade") addWade(spec, add, geometries, materials, laneOffset, updates);
  else if (metaphor === "volume_solid" || metaphor === "money_physical") addSolid(spec, add, geometries, materials, laneOffset, halfWidth, updates);
  else if (metaphor === "area_ground") addArea(spec, add, geometries, materials, laneOffset, halfWidth);
  else if (metaphor === "duration_corridor") addDuration(spec, add, geometries, materials, laneOffset, halfWidth);
  else if (metaphor === "length_direct") addLength(spec, add, geometries, materials, laneOffset, halfWidth);
  else if (metaphor === "rate_stream") addRate(spec, add, geometries, materials, laneOffset, halfWidth, updates);
  else if (metaphor === "money_equivalence") addCount(spec, add, geometries, materials, laneOffset, updates, avatarLook);
  void layout;
}

function addCount(spec: WorldSpec, add: (object: THREE.Object3D) => THREE.Object3D, geometries: THREE.BufferGeometry[], materials: THREE.Material[], laneOffset: number, updates: ((elapsedSeconds: number, cameraX: number) => void)[] | undefined, avatarLook: AvatarLook) {
  const { itemsRendered, rows, spacingM, itemsPerRendered, timeScale = 1 } = spec.encoding.layout;
  if (itemsRendered === 0) return;
  const people = /people|person|population|resident|worker|student|visitor/i.test(String(spec.quantity.subject) + " " + String(spec.quantity.unit));
  if (people) {
    addPeopleCount(spec, add, geometries, materials, laneOffset, updates, avatarLook);
    return;
  }
  const kit = getMaterialKit(spec.encoding.embodiment.kitId);
  const one = people ? makeHumanGeometry(avatarLook.heightM) : makeKitItemGeometry(kit.category);
  const group = people && itemsPerRendered > 1 ? makePeopleClusterGeometry(one) : undefined;
  const simple = new THREE.BoxGeometry(0.15, 0.15, 0.15);
  const billboard = new THREE.PlaneGeometry(0.2, 0.2).rotateY(Math.PI / 2);
  const marker = new THREE.MeshStandardMaterial({ color: people ? 0xffffff : palette.accent, roughness: 0.82, ...(people ? { side: THREE.DoubleSide, vertexColors: true } : {}) });
  geometries.push(one); if (group) geometries.push(group); if (!people) geometries.push(simple, billboard); materials.push(marker);
  const clusters = itemsPerRendered > 1;
  const dotGeo = clusters ? (people ? group! : new THREE.BoxGeometry(0.11, 0.11, 0.11)) : one;
  const clusterFar = clusters ? (people ? group! : new THREE.PlaneGeometry(0.18, 0.18).rotateY(Math.PI / 2)) : billboard;
  const dots = clusters ? marker : marker;
  if (clusters) { if (!people) geometries.push(dotGeo, clusterFar); materials.push(dots); }
  const chunked = new Map<number, { matrices: THREE.Matrix4[]; poses: { x: number; z: number; scale: number }[] }>();
  const matrix = new THREE.Matrix4();
  const object = new THREE.Object3D();
  const personColumns = Math.max(1, Math.ceil(itemsRendered / Math.max(2, rows)));
  const personStartX = Math.min(2, spec.encoding.layout.pathLengthM * 0.08);
  const personEndX = Math.max(personStartX, spec.encoding.layout.pathLengthM - Math.min(0.8, spacingM * 0.5));
  const personStepX = personColumns > 1 ? (personEndX - personStartX) / (personColumns - 1) : 0;
  for (let i = 0; i < itemsRendered; i++) {
    const row = i % rows;
    const x = people
      ? (personStartX + Math.floor(i / Math.max(2, rows)) * personStepX) / timeScale
      : (Math.floor(i / rows) * spacingM + spacingM * 0.5) / timeScale;
    const z = people
      ? (row % 2 === 0 ? -1 : 1) * (1.35 + Math.floor(row / 2) * 0.26) + laneOffset
      : (row - (rows - 1) / 2) * Math.min(0.55, spacingM) + laneOffset;
    const chunk = Math.floor(x / 25);
    const bucket = chunked.get(chunk) ?? { matrices: [], poses: [] };
    if (clusters) {
      if (people) {
        object.position.set(x, 0.05, z); object.scale.setScalar(1);
        object.updateMatrix(); bucket.matrices.push(matrix.copy(object.matrix).clone());
        bucket.poses.push({ x, z, scale: 1 });
      } else {
        for (const [dx, dz] of [[0, -0.13], [0.13, 0.08], [-0.13, 0.08]] as const) {
          object.position.set(x + dx, 0.12, z + dz); object.scale.setScalar(1);
          object.updateMatrix(); matrix.copy(object.matrix); bucket.matrices.push(matrix.clone());
        }
      }
    } else {
      object.position.set(x, people ? 0.05 : 0.12, z); object.scale.setScalar(people ? 1.05 : 1);
      object.updateMatrix(); matrix.copy(object.matrix); bucket.matrices.push(matrix.clone());
      if (people) bucket.poses.push({ x, z, scale: object.scale.x });
    }
    chunked.set(chunk, bucket);
  }
  for (const [chunk, bucket] of chunked) {
    const instanced = new THREE.InstancedMesh(clusters ? dotGeo : one, clusters ? dots : marker, bucket.matrices.length);
    if (people) instanced.name = "crowd figure instances";
    bucket.matrices.forEach((transform, index) => instanced.setMatrixAt(index, transform));
    if (people) {
      instanced.userData.fathomClothingVariant = "neutral-clothed-v1";
      instanced.userData.fathomBodyVariant = 0;
    }
    instanced.count = bucket.matrices.length; instanced.instanceMatrix.needsUpdate = true;
    add(instanced);
    registerLod(instanced, clusters ? [dotGeo, dotGeo, clusterFar] : [one, simple, billboard], chunk, updates);
    if (people && updates) registerCrowdReaction(instanced, bucket.poses, laneOffset, updates);
  }
}

function addPeopleCount(spec: WorldSpec, add: (object: THREE.Object3D) => THREE.Object3D, geometries: THREE.BufferGeometry[], materials: THREE.Material[], laneOffset: number, updates: ((elapsedSeconds: number, cameraX: number) => void)[] | undefined, avatarLook: AvatarLook) {
  const { itemsRendered, rows, spacingM, itemsPerRendered, timeScale = 1 } = spec.encoding.layout;
  const variants = [0, 1, 2, 3].map((variant) => {
    const height = avatarLook.heightM * [0.94, 0.98, 1.02, 1.06][variant]!;
    const person = makeHumanGeometry(height, variant);
    geometries.push(person);
    if (itemsPerRendered <= 1) return person;
    const group = makePeopleClusterGeometry(person);
    geometries.push(group);
    return group;
  });
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.92, side: THREE.DoubleSide });
  materials.push(material);
  const rowsPerLine = Math.max(2, rows);
  const columns = Math.max(1, Math.ceil(itemsRendered / rowsPerLine));
  const startX = Math.min(2, spec.encoding.layout.pathLengthM * 0.08);
  const endX = Math.max(startX, spec.encoding.layout.pathLengthM - Math.min(0.8, spacingM * 0.5));
  const stepX = columns > 1 ? (endX - startX) / (columns - 1) : 0;
  type PersonBin = { matrices: THREE.Matrix4[]; poses: { x: number; z: number; scale: number }[] };
  const chunks = new Map<number, PersonBin[]>();
  const actor = new THREE.Object3D();
  const matrix = new THREE.Matrix4();
  for (let index = 0; index < itemsRendered; index++) {
    const x = (startX + Math.floor(index / rowsPerLine) * stepX) / timeScale;
    const row = index % rowsPerLine;
    const z = (row % 2 === 0 ? -1 : 1) * (1.35 + Math.floor(row / 2) * 0.26) + laneOffset;
    const chunk = Math.floor(x / 25);
    const bins = chunks.get(chunk) ?? variants.map(() => ({ matrices: [], poses: [] }));
    const bin = bins[index % variants.length]!;
    actor.position.set(x, 0.02, z); actor.scale.setScalar(1); actor.rotation.y = 0; actor.updateMatrix();
    bin.matrices.push(matrix.copy(actor.matrix).clone());
    bin.poses.push({ x, z, scale: 1 });
    chunks.set(chunk, bins);
  }
  for (const [chunk, bins] of chunks) bins.forEach((bin, variant) => {
    if (!bin.matrices.length) return;
    const geometry = variants[variant]!;
    const crowd = new THREE.InstancedMesh(geometry, material, bin.matrices.length);
    crowd.name = "crowd figure instances";
    crowd.userData.fathomClothingVariant = "neutral-clothed-v1";
    crowd.userData.fathomBodyVariant = variant;
    bin.matrices.forEach((transform, index) => crowd.setMatrixAt(index, transform));
    crowd.count = bin.matrices.length; crowd.instanceMatrix.needsUpdate = true; add(crowd);
    registerLod(crowd, [geometry, geometry, geometry], chunk, updates);
    if (updates) registerCrowdReaction(crowd, bin.poses, laneOffset, updates);
  });
}

export function makePersonGeometry() {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0.42); shape.lineTo(0.07, 0.4); shape.lineTo(0.1, 0.34); shape.lineTo(0.09, 0.28);
  shape.lineTo(0.045, 0.23); shape.lineTo(-0.045, 0.23); shape.lineTo(-0.09, 0.28); shape.lineTo(-0.1, 0.34); shape.lineTo(-0.07, 0.4);
  shape.lineTo(-0.045, 0.2); shape.lineTo(-0.13, 0.16); shape.lineTo(-0.18, 0.01); shape.lineTo(-0.14, -0.02);
  shape.lineTo(-0.08, 0.09); shape.lineTo(-0.075, -0.11); shape.lineTo(-0.15, -0.31); shape.lineTo(-0.08, -0.35);
  shape.lineTo(0, -0.17); shape.lineTo(0.08, -0.35); shape.lineTo(0.15, -0.31); shape.lineTo(0.075, -0.11);
  shape.lineTo(0.08, 0.09); shape.lineTo(0.14, -0.02); shape.lineTo(0.18, 0.01); shape.lineTo(0.13, 0.16);
  shape.lineTo(0.045, 0.2); shape.closePath();
  return new THREE.ShapeGeometry(shape).rotateY(Math.PI / 2).scale(1.3, 1.9, 1).translate(0, -0.0665, 0);
}

/** Simple clothed human silhouettes for people worlds and count clusters. */
function makeHumanGeometry(heightM = 1.7, variant = 0) {
  const pieces: THREE.BufferGeometry[] = [];
  const shirtColors = [0x58776e, 0x7c6d59, 0x617287, 0x895f54];
  const trouserColors = [0x48534e, 0x52505a, 0x4a5a52, 0x4f514d];
  const skinColors = [0xb17b5d, 0x805441, 0xd0a07e, 0x69473a];
  const hairColors = [0x342720, 0x514136, 0x302723, 0x40362e];
  const shirt = new THREE.Color(shirtColors[variant % shirtColors.length]!);
  const trousers = new THREE.Color(trouserColors[variant % trouserColors.length]!);
  const skin = new THREE.Color(skinColors[variant % skinColors.length]!);
  const hair = new THREE.Color(hairColors[variant % hairColors.length]!);
  const shoe = new THREE.Color(0x343936);
  const addPiece = (geometry: THREE.BufferGeometry, color: THREE.Color, position: [number, number, number], scale: [number, number, number] = [1, 1, 1]) => {
    geometry.scale(...scale);
    geometry.translate(...position);
    const colors = new Float32Array(geometry.getAttribute("position").count * 3);
    for (let index = 0; index < colors.length; index += 3) {
      colors[index] = color.r; colors[index + 1] = color.g; colors[index + 2] = color.b;
    }
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    pieces.push(geometry);
  };
  const capsule = (radius: number, length: number, color: THREE.Color, position: [number, number, number], scale: [number, number, number] = [1, 1, 1]) =>
    addPiece(new THREE.CapsuleGeometry(radius, length, 2, 6), color, position, scale);
  const sphere = (color: THREE.Color, position: [number, number, number], scale: [number, number, number]) =>
    addPiece(new THREE.SphereGeometry(1, 10, 8), color, position, scale);
  // Rounded everyday shirt, relaxed sleeves, trousers, and simple shoes.
  capsule(0.18, 0.34, shirt, [0, 1.02, 0], [variant % 2 ? 1.08 : 0.94, 1, 0.82]);
  capsule(0.17, 0.12, trousers, [0, 0.69, 0], [1, 1, 0.82]);
  for (const side of [-1, 1]) {
    capsule(0.075, 0.36, trousers, [side * 0.105, 0.34, 0], [1, 1, 0.84]);
    capsule(0.064, 0.23, shirt, [side * 0.235, 1.02, 0], [1, 1, 0.88]);
    capsule(0.046, 0.2, skin, [side * 0.255, 0.79, 0], [1, 1, 0.88]);
    sphere(skin, [side * 0.26, 0.64, 0], [0.05, 0.06, 0.045]);
    addPiece(new THREE.BoxGeometry(0.145, 0.08, 0.24), shoe, [side * 0.105, 0.045, -0.045]);
  }
  capsule(0.052, 0.12, skin, [0, 1.29, 0]);
  sphere(skin, [0, 1.48, 0], [0.105, variant % 2 ? 0.13 : 0.12, 0.095]);
  sphere(hair, [0, 1.585, -0.005], [0.108, 0.045, 0.098]);
  const geometry = mergeGeometries(pieces, false) ?? new THREE.CapsuleGeometry(0.18, 1.15, 2, 6);
  pieces.forEach((piece) => piece.dispose());
  geometry.computeBoundingBox();
  const sourceHeight = Math.max(0.1, geometry.boundingBox!.max.y - geometry.boundingBox!.min.y);
  geometry.scale(variant % 2 ? 1.06 : 0.95, heightM / sourceHeight, variant % 2 ? 1.04 : 0.96);
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  return geometry;
}

function makePeopleClusterGeometry(single: THREE.BufferGeometry) {
  const copies = [-0.38, 0, 0.38].map((z, index) => {
    const geometry = single.clone();
    geometry.translate(index === 0 ? -0.18 : index === 2 ? 0.18 : 0, 0, z);
    return geometry;
  });
  const merged = mergeGeometries(copies, false) ?? single.clone();
  copies.forEach((copy) => copy.dispose());
  merged.computeVertexNormals();
  return merged;
}

function makeBottleGeometry() {
  const profile = [
    new THREE.Vector2(0, -0.2), new THREE.Vector2(0.045, -0.2), new THREE.Vector2(0.062, -0.17),
    new THREE.Vector2(0.064, -0.12), new THREE.Vector2(0.064, 0.075), new THREE.Vector2(0.055, 0.105),
    new THREE.Vector2(0.027, 0.13), new THREE.Vector2(0.024, 0.18), new THREE.Vector2(0.031, 0.19),
    new THREE.Vector2(0.031, 0.21), new THREE.Vector2(0.02, 0.22), new THREE.Vector2(0, 0.22)
  ];
  return new THREE.LatheGeometry(profile, 10);
}

function makeKitItemGeometry(category: ReturnType<typeof getMaterialKit>["category"]) {
  if (category === "plastic") return makeBottleGeometry();
  if (category === "food") return new THREE.DodecahedronGeometry(0.16, 0);
  if (category === "rock") return new THREE.DodecahedronGeometry(0.18, 1);
  if (category === "money") return new THREE.BoxGeometry(0.34, 0.025, 0.18);
  if (category === "ground") return new THREE.BoxGeometry(0.22, 0.05, 0.22);
  if (category === "water") return new THREE.SphereGeometry(0.13, 8, 6);
  return new THREE.BoxGeometry(0.24, 0.24, 0.24);
}

function addCrowd(spec: WorldSpec, add: (object: THREE.Object3D) => THREE.Object3D, geometries: THREE.BufferGeometry[], materials: THREE.Material[], laneOffset: number, updates: ((elapsedSeconds: number, cameraX: number) => void)[], avatarLook: AvatarLook) {
  const { itemsRendered, rows, spacingM, itemsPerRendered, timeScale = 1 } = spec.encoding.layout;
  const ratio = spec.quantity.numerator! / spec.quantity.denominator!;
  const crowdCount = itemsRendered;
  const markedCount = Math.min(crowdCount, Math.max(1, Math.round(ratio * crowdCount)));
  const marked = stratifiedMarkedIndices(spec.id, crowdCount, markedCount);
  const variants = [0, 1, 2, 3].map((variant) => {
    const height = avatarLook.heightM * [0.94, 0.98, 1.02, 1.06][variant]!;
    const personGeometry = makeHumanGeometry(height, variant);
    const geometry = itemsPerRendered > 1 ? makePeopleClusterGeometry(personGeometry) : personGeometry;
    geometries.push(personGeometry);
    if (geometry !== personGeometry) geometries.push(geometry);
    return geometry;
  });
  const normalMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.92, side: THREE.DoubleSide });
  const markedMaterial = new THREE.MeshStandardMaterial({ color: 0xd9bd91, vertexColors: true, roughness: 0.92, side: THREE.DoubleSide });
  materials.push(normalMaterial, markedMaterial);
  type PersonBin = { ordinary: THREE.Matrix4[]; marked: THREE.Matrix4[]; ordinaryPoses: { x: number; z: number; scale: number }[]; markedPoses: { x: number; z: number; scale: number }[] };
  const chunks = new Map<number, PersonBin[]>();
  const person = new THREE.Object3D();
  const personRows = Math.max(2, rows);
  const personColumns = Math.max(1, Math.ceil(crowdCount / personRows));
  const personStartX = Math.min(2, spec.encoding.layout.pathLengthM * 0.08);
  const personEndX = Math.max(personStartX, spec.encoding.layout.pathLengthM - Math.min(0.8, spacingM * 0.5));
  const personStepX = personColumns > 1 ? (personEndX - personStartX) / (personColumns - 1) : 0;
  for (let i = 0; i < crowdCount; i++) {
    const x = (personStartX + Math.floor(i / personRows) * personStepX) / timeScale;
    const row = i % personRows;
    const z = (row % 2 === 0 ? -1 : 1) * (1.35 + Math.floor(row / 2) * 0.26) + laneOffset;
    const chunk = Math.floor(x / 25);
    const bins = chunks.get(chunk) ?? variants.map(() => ({ ordinary: [], marked: [], ordinaryPoses: [], markedPoses: [] }));
    const bucket = bins[i % variants.length]!;
    const isMarked = marked.has(i);
    person.position.set(x, 0.02, z); person.rotation.y = 0; person.scale.setScalar(1); person.updateMatrix();
    (isMarked ? bucket.marked : bucket.ordinary).push(person.matrix.clone());
    (isMarked ? bucket.markedPoses : bucket.ordinaryPoses).push({ x, z, scale: person.scale.x });
    chunks.set(chunk, bins);
  }
  for (const [chunk, bins] of chunks) {
    bins.forEach((bucket, variant) => {
      const crowdGeometry = variants[variant]!;
      if (bucket.ordinary.length) {
        const ordinary = new THREE.InstancedMesh(crowdGeometry, normalMaterial, bucket.ordinary.length);
        ordinary.name = "crowd figure instances";
        ordinary.userData.fathomClothingVariant = "neutral-clothed-v1";
        ordinary.userData.fathomBodyVariant = variant;
        bucket.ordinary.forEach((matrix, index) => ordinary.setMatrixAt(index, matrix)); ordinary.count = bucket.ordinary.length; ordinary.instanceMatrix.needsUpdate = true; add(ordinary);
        registerLod(ordinary, [crowdGeometry, crowdGeometry, crowdGeometry], chunk, updates);
        registerCrowdReaction(ordinary, bucket.ordinaryPoses, laneOffset, updates);
      }
      if (bucket.marked.length) {
        const highlighted = new THREE.InstancedMesh(crowdGeometry, markedMaterial, bucket.marked.length);
        highlighted.name = "crowd figure instances";
        highlighted.userData.fathomClothingVariant = "neutral-clothed-v1";
        highlighted.userData.fathomBodyVariant = variant;
        bucket.marked.forEach((matrix, index) => highlighted.setMatrixAt(index, matrix)); highlighted.count = bucket.marked.length; highlighted.instanceMatrix.needsUpdate = true; add(highlighted);
        registerLod(highlighted, [crowdGeometry, crowdGeometry, crowdGeometry], chunk, updates);
        registerCrowdReaction(highlighted, bucket.markedPoses, laneOffset, updates);
      }
    });
  }
}

function registerCrowdReaction(mesh: THREE.InstancedMesh, poses: { x: number; z: number; scale: number }[], laneOffset: number, updates: ((elapsedSeconds: number, cameraX: number) => void)[]) {
  const actor = new THREE.Object3D();
  updates.push((_elapsed, cameraX) => {
    if (cameraX < 0) return;
    for (let index = 0; index < poses.length; index++) {
      const pose = poses[index]!;
      const dx = cameraX - pose.x;
      const distance = Math.abs(dx);
      const inReactionRange = distance < 3;
      const stepAside = distance < 1.2 ? Math.sign(pose.z - laneOffset) * 0.5 : 0;
      actor.position.set(pose.x, 0.02 + (inReactionRange ? 0.02 * Math.sin(distance * 5) : 0), pose.z + stepAside);
      actor.rotation.y = inReactionRange ? Math.atan2(-(laneOffset - pose.z), dx || 0.001) : 0;
      actor.scale.setScalar(pose.scale); actor.updateMatrix(); mesh.setMatrixAt(index, actor.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  });
}

export function getLodTier(distanceM: number): 0 | 1 | 2 | 3 {
  if (distanceM > 120) return 3;
  if (distanceM <= 25) return 0;
  if (distanceM <= 65) return 1;
  return 2;
}

function registerLod(mesh: THREE.InstancedMesh, tiers: THREE.BufferGeometry[], chunk: number, updates: ((elapsedSeconds: number, cameraX: number) => void)[] = []) {
  assertInstancedCapacity(mesh);
  let currentTier = 0;
  updates.push((_elapsed, cameraX) => {
    if (cameraX < 0) { mesh.visible = true; return; }
    const distance = Math.abs((chunk + 0.5) * 25 - cameraX);
    const far = (updates as SceneUpdates).lodFarLimitM ?? 120;
    const tier = distance > far ? 3 : distance <= far * 0.22 ? 0 : distance <= far * 0.55 ? 1 : 2;
    mesh.visible = tier !== 3;
    if (tier !== 3 && tier !== currentTier) {
      mesh.geometry = (mesh.userData.fathomCrowdGeometry as THREE.BufferGeometry | undefined) ?? tiers[tier]!;
      mesh.computeBoundingSphere();
      currentTier = tier;
    }
  });
}

function assertInstancedCapacity(mesh: THREE.InstancedMesh, expectedCount = mesh.count) {
  if (expectedCount > mesh.instanceMatrix.count) throw new Error("An instanced marker has fewer matrices than visible instances.");
  for (const [name, attribute] of Object.entries(mesh.geometry.attributes)) {
    if ((attribute as THREE.BufferAttribute & { isInstancedBufferAttribute?: boolean }).isInstancedBufferAttribute && attribute.count < expectedCount) {
      throw new Error(`Instanced attribute ${name} is shorter than its mesh instance count.`);
    }
  }
}

export function stratifiedMarkedIndices(seed: string, population: number, count: number): Set<number> {
  if (count <= 0 || population <= 0) return new Set();
  const random = seededRandom(seed);
  const result = new Set<number>();
  for (let i = 0; i < count; i++) result.add(Math.min(population - 1, Math.floor((i + random()) * population / count)));
  return result;
}

function seededRandom(seed: string) {
  let state = 2166136261;
  for (let i = 0; i < seed.length; i++) { state ^= seed.charCodeAt(i); state = Math.imul(state, 16777619); }
  return () => { state += 0x6D2B79F5; let t = state; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function addSolid(spec: WorldSpec, add: (object: THREE.Object3D) => THREE.Object3D, geometries: THREE.BufferGeometry[], materials: THREE.Material[], laneOffset: number, halfWidth: number, updates: ((elapsedSeconds: number, cameraX: number) => void)[]) {
  const solid = spec.encoding.layout.solid;
  if (!solid) throw new Error("This solid world has no encoded dimensions.");
  // Run the depth down the walking direction and place the near edge beside the rail.
  const geo = new THREE.BoxGeometry(solid.depthM, solid.heightM, solid.widthM);
  const mat = new THREE.MeshStandardMaterial({ color: 0xb9c5bf, roughness: 0.95, metalness: 0.02 });
  geometries.push(geo); materials.push(mat);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.position.set(spec.encoding.layout.pathLengthM / 2, solid.heightM / 2, laneOffset + halfWidth + solid.widthM / 2 + 1);
  add(mesh);
  if (spec.encoding.scale.factor > 1) {
    const actualDepth = solid.depthM * spec.encoding.scale.factor;
    const actualWidth = solid.widthM * spec.encoding.scale.factor;
    const points = [
      new THREE.Vector3(mesh.position.x - actualDepth / 2, 0.025, mesh.position.z - actualWidth / 2),
      new THREE.Vector3(mesh.position.x + actualDepth / 2, 0.025, mesh.position.z - actualWidth / 2),
      new THREE.Vector3(mesh.position.x + actualDepth / 2, 0.025, mesh.position.z + actualWidth / 2),
      new THREE.Vector3(mesh.position.x - actualDepth / 2, 0.025, mesh.position.z + actualWidth / 2)
    ];
    const outlineGeometry = new THREE.BufferGeometry().setFromPoints([...points, points[0]!]);
    const outlineMaterial = new THREE.LineBasicMaterial({ color: palette.marked, transparent: true, opacity: 0.58, depthWrite: false });
    const outline = new THREE.Line(outlineGeometry, outlineMaterial);
    outline.visible = false;
    geometries.push(outlineGeometry); materials.push(outlineMaterial); add(outline);
    updates.push((_elapsed, cameraX) => { outline.visible = cameraX < 0; });
  }
  addLine(add, geometries, materials, 0, spec.encoding.layout.pathLengthM, laneOffset, -halfWidth - 2, 0xc2c7c0, 0.03);
}

function addWade(spec: WorldSpec, add: (object: THREE.Object3D) => THREE.Object3D, geometries: THREE.BufferGeometry[], materials: THREE.Material[], laneOffset: number, updates: ((elapsedSeconds: number, cameraX: number) => void)[]) {
  const footprint = spec.encoding.embodiment.footprint ?? { widthM: spec.encoding.layout.solid?.widthM ?? 100, depthM: spec.encoding.layout.solid?.depthM ?? 100 };
  const sideX = footprint.widthM; const sideZ = footprint.depthM;
  const kit = getMaterialKit(spec.encoding.embodiment.kitId);
  const plastic = kit.category === "plastic";
  const water = kit.category === "water";
  const food = kit.category === "food";
  const fieldColor = plastic ? 0x82998d : water ? 0x5d979b : food ? 0x77754f : 0x72887c;
  const uncertainty = spec.encoding.embodiment.uncertaintyFootprint;
  if (uncertainty) {
    const fringeGeometry = new THREE.PlaneGeometry(uncertainty.widthM, uncertainty.depthM);
    const fringeMaterial = new THREE.MeshStandardMaterial({ color: 0xe0b983, transparent: true, opacity: 0.32, roughness: 1, side: THREE.DoubleSide, depthWrite: false });
    const fringe = new THREE.Mesh(fringeGeometry, fringeMaterial);
    fringe.rotation.x = -Math.PI / 2; fringe.position.set(uncertainty.widthM / 2, 0.018, laneOffset);
    geometries.push(fringeGeometry); materials.push(fringeMaterial); add(fringe);
  }
  const depthM = spec.encoding.embodiment.depthM ?? 0.8;
  const rampLengthM = spec.encoding.embodiment.rampLengthM ?? 10;
  const fieldGeometry = makeWadeHeightfield(sideX, sideZ, laneOffset, depthM, rampLengthM);
  const albedo = makeWadeAlbedoTexture(fieldColor, plastic, food);
  const normalMap = makeWadeNormalTexture();
  const fieldMaterial = new THREE.MeshPhysicalMaterial({
    color: 0xffffff, map: albedo, normalMap, normalScale: new THREE.Vector2(plastic ? 0.48 : 0.32, plastic ? 0.48 : 0.32),
    roughness: plastic ? (spec.encoding.embodiment.environmentId === "singapore_coast" ? 0.28 : 0.38) : 0.97,
    metalness: 0, clearcoat: plastic ? (spec.encoding.embodiment.environmentId === "singapore_coast" ? 0.82 : 0.58) : 0, vertexColors: true,
    clearcoatRoughness: 0.16, side: THREE.DoubleSide
  });
  fieldMaterial.name = "fathom-wade-surface";
  const field = new THREE.Mesh(fieldGeometry, fieldMaterial);
  field.name = "waist-high material surface";
  field.userData.fathomDepthM = depthM;
  field.userData.fathomRampLengthM = rampLengthM;
  field.userData.fathomSurfaceHeightAt = (x: number, z: number) => materialSurfaceHeight(x, z - laneOffset, depthM, rampLengthM);
  geometries.push(fieldGeometry); materials.push(fieldMaterial); add(field);
  if (uncertainty) {
    const edgeGeometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0.04, -uncertainty.depthM / 2 + laneOffset), new THREE.Vector3(0, 0.04, uncertainty.depthM / 2 + laneOffset),
      new THREE.Vector3(uncertainty.widthM, 0.04, -uncertainty.depthM / 2 + laneOffset), new THREE.Vector3(uncertainty.widthM, 0.04, uncertainty.depthM / 2 + laneOffset)
    ]);
    const edgeMaterial = new THREE.LineBasicMaterial({ color: 0xc88954, transparent: true, opacity: 0.75 });
    const edge = new THREE.LineSegments(edgeGeometry, edgeMaterial);
    edge.name = "Uncertainty footprint edge";
    geometries.push(edgeGeometry); materials.push(edgeMaterial); add(edge);
  }

  // Dense, recognisable forms break the surface while the textured heightfield
  // covers the full gathered volume and naturally hides the submerged body.
  const seed = seededRandom(spec.id + ":" + spec.encoding.embodiment.kitId);
  const surfaceAt = (x: number, z: number) => materialSurfaceHeight(x, z - laneOffset, depthM, rampLengthM);
  const items: { mesh: THREE.InstancedMesh; original: THREE.Vector3[]; rotation: THREE.Euler[]; sizes: number[]; visibleHeightM: number; touchedAt: Float64Array; impulseX: Float32Array; impulseZ: Float32Array; spatialCells: Map<number, number[]>; activeIndices: Set<number> }[] = [];
  const colors: Record<string, number[]> = plastic ? {
    bottle: [0x9bc8cf, 0x79aab8, 0xd9e0dc, 0xe8e7dd, 0xb8c4c1, 0x7896b2],
    cap: [0xe2ded2, 0xd9e4df, 0xd1c7b4, 0xb7c9c5, 0xc87458],
    carrier_bag: [0xd7d8d2, 0xbec8c4, 0xaaaead, 0xc8d1cd, 0xc6b9b1, 0xa96e58],
    cup: [0xd7dfdb, 0xb9ced0, 0xd9d5c8, 0xb8c4c1, 0x8aaac0]
  } : {
    bin_bag: [0x3c4039, 0x4a4b40, 0x5a5648, 0x514b43], crate: [0x988563, 0x817b62, 0x6b745e, 0x93684c], food_clump: [0x9b7952, 0xb28c5e, 0x747a53, 0x9b6047, 0xc2a064]
  };
  const geometryFor = (shape: NonNullable<typeof kit.items>[number]["shape"]) => {
    switch (shape) {
      case "bottle": return makeBottleGeometry();
      case "cap": return new THREE.CylinderGeometry(0.5, 0.5, 0.5, 12);
      case "carrier_bag": return makeCarrierBagGeometry();
      case "bin_bag": return makeWasteBagGeometry();
      case "cup": return new THREE.CylinderGeometry(0.42, 0.34, 0.46, 12, 1, true);
      case "crate": return makeCrateGeometry();
      case "food_clump": return new THREE.DodecahedronGeometry(0.5, 1);
    }
  };
  const addItemBatch = (item: NonNullable<typeof kit.items>[number], count: number, layer: 0 | 1) => {
    const geometry = fitGeometryToRealSize(geometryFor(item.shape), item.realSizeM);
    const shape = item.shape;
    const materialColors = colors[shape] ?? [fieldColor];
    const itemMaterial = new THREE.MeshPhysicalMaterial({
      color: 0xffffff, roughness: plastic ? (shape === "bottle" || shape === "cup" ? 0.17 : 0.32) : 0.87, metalness: 0,
      clearcoat: plastic ? (shape === "bottle" || shape === "cup" ? 0.92 : 0.62) : 0, clearcoatRoughness: plastic ? 0.13 : 0.6,
      ...(plastic && (shape === "bottle" || shape === "cup") ? { transmission: 0.1, thickness: 0.04, ior: 1.46 } : {})
    });
    const mesh = new THREE.InstancedMesh(geometry, itemMaterial, count);
    mesh.name = `${kit.label} ${item.id} layer`;
    mesh.userData.fathomKitItemId = item.id;
    mesh.userData.fathomKitItemShape = item.shape;
    mesh.userData.fathomRealSizeM = [...item.realSizeM];
    mesh.userData.fathomSurfaceLayer = layer;
    mesh.castShadow = count <= 5000;
    const original: THREE.Vector3[] = []; const rotations: THREE.Euler[] = []; const sizes: number[] = [];
    const spatialCells = new Map<number, number[]>();
    const transform = new THREE.Object3D();
    for (let index = 0; index < count; index++) {
      const activeLengthM = Math.min(sideX, Math.max(80, spec.encoding.layout.pathLengthM));
      const activeWidthM = Math.min(sideZ, Math.max(16, spec.encoding.layout.laneWidthM + 10));
      const x = seed() * activeLengthM;
      const z = laneOffset + (seed() - 0.5) * activeWidthM;
      const size = 0.85 + seed() * 0.3;
      const layOnSide = item.shape === "bottle";
      const carrierBag = item.shape === "carrier_bag";
      const rotation = new THREE.Euler(layOnSide ? Math.PI / 2 : carrierBag ? (seed() - 0.5) * 0.65 : 0, (seed() - 0.5) * Math.PI * 2, carrierBag ? (seed() - 0.5) * 0.9 : (seed() - 0.5) * 0.12);
      const visibleHeightM = item.shape === "bottle" ? item.realSizeM[0]
        : carrierBag ? 0.17 : item.realSizeM[1];
      const protrusionM = carrierBag ? 0.012 + seed() * 0.025 : layer === 0 ? 0.035 + seed() * 0.105 : 0.012 + seed() * 0.04;
      const y = surfaceAt(x, z) + protrusionM - visibleHeightM * size / 2;
      transform.position.set(x, y, z); transform.rotation.copy(rotation);
      transform.scale.setScalar(size);
      transform.updateMatrix(); mesh.setMatrixAt(index, transform.matrix);
      mesh.setColorAt(index, new THREE.Color(materialColors[Math.floor(seed() * materialColors.length)]!));
      original.push(new THREE.Vector3(x, y, z)); rotations.push(rotation.clone()); sizes.push(size);
      const cell = Math.floor(x / 6);
      const cellItems = spatialCells.get(cell) ?? [];
      cellItems.push(index); spatialCells.set(cell, cellItems);
    }
    mesh.count = count; mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    geometries.push(geometry); materials.push(itemMaterial); add(mesh);
    mesh.userData.fathomVisibleInstanceCount = count;
    items.push({ mesh, original, rotation: rotations, sizes, visibleHeightM: item.shape === "bottle" ? item.realSizeM[0] : item.shape === "carrier_bag" ? 0.17 : item.realSizeM[1], touchedAt: new Float64Array(count), impulseX: new Float32Array(count), impulseZ: new Float32Array(count), spatialCells, activeIndices: new Set() });
  };
  if (plastic || food) {
    const definitions = kit.items ?? [];
    const averageItemArea = definitions.reduce((sum, item) => {
      const dimensions = [...item.realSizeM].sort((a, b) => b - a);
      return sum + item.weight * dimensions[0]! * dimensions[1]!;
    }, 0);
    const activeLengthM = Math.min(sideX, Math.max(80, spec.encoding.layout.pathLengthM));
    const activeWidthM = Math.min(sideZ, Math.max(16, spec.encoding.layout.laneWidthM + 10));
    const targetCoverage = 0.98;
    const total = Math.min(90_000, Math.ceil(activeLengthM * activeWidthM * -Math.log(1 - targetCoverage) / Math.max(0.0001, averageItemArea)));
    const counts = definitions.map((item) => Math.floor(total * item.weight));
    counts[counts.length - 1] = total - counts.slice(0, -1).reduce((sum, count) => sum + count, 0);
    definitions.forEach((item, index) => {
      const nearLayerCount = Math.ceil(counts[index]! * 0.55);
      addItemBatch(item, nearLayerCount, 0);
      addItemBatch(item, counts[index]! - nearLayerCount, 1);
    });
  } else {
    addItemBatch({ id: "generic-material-clump", shape: "food_clump", weight: 1, realSizeM: [0.4, 0.4, 0.4], sourceUrl: "" }, 1800, 0);
  }
  field.userData.fathomVisibleItemsWithin = (x: number, z: number, radius: number) => {
    let count = 0;
    for (const batch of items) for (let index = 0; index < batch.original.length; index++) {
      const original = batch.original[index]!;
      if (Math.hypot(original.x - x, original.z - z) > radius) continue;
      const surface = surfaceAt(original.x, original.z);
      if (original.y + batch.visibleHeightM * batch.sizes[index]! / 2 > surface + 0.005) count++;
    }
    return count;
  };

  // Two broken arcs travel with the walker as a soft surface wake.
  const wakePositions = new Float32Array(52 * 3);
  const wakeGeometry = new THREE.BufferGeometry();
  wakeGeometry.setAttribute("position", new THREE.BufferAttribute(wakePositions, 3).setUsage(THREE.DynamicDrawUsage));
  const wakeMaterial = new THREE.LineBasicMaterial({ color: plastic ? 0xd6e3da : 0xd6d0a7, transparent: true, opacity: 0.75 });
  const wake = new THREE.LineSegments(wakeGeometry, wakeMaterial);
  wake.name = "material displacement wake";
  geometries.push(wakeGeometry); materials.push(wakeMaterial); add(wake);
  if (kit.behaviour === "displace") updates.push((elapsed, cameraX) => {
    if (cameraX < 0) return;
    const now = performance.now();
    const transform = new THREE.Object3D();
    for (const batch of items) {
      const candidateIndices = new Set(batch.activeIndices);
      const firstCell = Math.floor((cameraX - 2.5) / 6); const lastCell = Math.floor((cameraX + 2.5) / 6);
      for (let cell = firstCell; cell <= lastCell; cell++) for (const index of batch.spatialCells.get(cell) ?? []) candidateIndices.add(index);
      let changed = false;
      for (const index of candidateIndices) {
        const original = batch.original[index]!;
        const dx = original.x - cameraX; const dz = original.z - laneOffset;
        const distance = Math.hypot(dx, dz);
        if (distance < 1.2 && now - batch.touchedAt[index]! > 80) {
          const side = dz === 0 ? (index % 2 ? 1 : -1) : Math.sign(dz);
          batch.impulseX[index] = dx * 0.48; batch.impulseZ[index] = side * Math.max(0.05, 1.05 - distance) * 0.78;
          batch.touchedAt[index] = now;
        }
        const age = now - batch.touchedAt[index]!;
        const spring = age < 1450 ? Math.exp(-age / 460) : 0;
        if (spring > 0.008 || distance < 1.2) {
          transform.position.set(original.x + batch.impulseX[index]! * spring, original.y + 0.04 * spring, original.z + batch.impulseZ[index]! * spring);
          transform.rotation.copy(batch.rotation[index]!);
          transform.rotateZ(0.15 * spring); transform.scale.setScalar(batch.sizes[index]!); transform.updateMatrix(); batch.mesh.setMatrixAt(index, transform.matrix);
          changed = true;
        }
        if (spring > 0.008) batch.activeIndices.add(index); else batch.activeIndices.delete(index);
      }
      if (changed) batch.mesh.instanceMatrix.needsUpdate = true;
    }
    const position = wakeGeometry.getAttribute("position") as THREE.BufferAttribute;
    let vertex = 0;
    for (const side of [-1, 1]) {
      const radius = (side === -1 ? 1.35 : 1.95) + 0.11 * Math.sin(elapsed * 4 - side);
      for (let step = 0; step < 13; step++) {
        const angle0 = Math.PI * (0.12 + step * 0.076);
        const angle1 = Math.PI * (0.12 + (step + 1) * 0.076);
        for (const angle of [angle0, angle1]) {
          position.setXYZ(vertex++, cameraX + Math.cos(angle) * radius, surfaceAt(cameraX, laneOffset) + 0.025, laneOffset + side * 0.3 + Math.sin(angle) * radius);
        }
      }
    }
    position.needsUpdate = true; wakeGeometry.computeBoundingSphere();
  });
}

function materialSurfaceHeight(x: number, z: number, depthM: number, rampLengthM: number) {
  const rise = depthM * THREE.MathUtils.clamp(x / Math.max(0.1, rampLengthM), 0, 1);
  const rampNoise = THREE.MathUtils.clamp(x / Math.max(0.1, rampLengthM), 0, 1);
  return 0.025 + rise + rampNoise * (Math.sin(x * 0.77 + z * 0.38) * 0.018 + Math.sin(z * 1.26 - x * 0.21) * 0.014);
}

function makeWadeHeightfield(width: number, depth: number, laneOffset: number, depthM: number, rampLengthM: number) {
  const rampEnd = Math.min(width, rampLengthM);
  const farLength = Math.max(0, width - rampEnd);
  const rampSegments = Math.min(48, Math.max(1, Math.ceil(rampEnd * 3)));
  const farSegments = farLength > 0 ? Math.min(512, Math.max(1, Math.ceil(farLength / 20))) : 0;
  const xSegments = rampSegments + farSegments;
  const zSegments = 128;
  const positions: number[] = []; const uvs: number[] = []; const colors: number[] = []; const indices: number[] = [];
  for (let ix = 0; ix <= xSegments; ix++) {
    const x = ix <= rampSegments
      ? rampEnd * ix / rampSegments
      : rampEnd + farLength * (ix - rampSegments) / Math.max(1, farSegments);
    for (let iz = 0; iz <= zSegments; iz++) {
      const zLocal = -depth / 2 + depth * iz / zSegments;
      positions.push(x, materialSurfaceHeight(x, zLocal, depthM, rampLengthM), laneOffset + zLocal);
      // Map the albedo once across the field. Repeating a small patch across a
      // multi-kilometre surface makes its texel grid show up as visible stripes.
      uvs.push(x / width, (zLocal + depth / 2) / depth);
      const broad = Math.sin(x * 0.0017 + Math.sin(zLocal * 0.0021) * 1.7) * 0.55
        + Math.cos(zLocal * 0.0028 - x * 0.00043) * 0.32
        + Math.sin((x + zLocal) * 0.0041) * 0.13;
      const tint = 0.87 + (broad + 1) * 0.085;
      colors.push(tint * 0.96, tint, tint * 0.94);
    }
  }
  for (let ix = 0; ix < xSegments; ix++) for (let iz = 0; iz < zSegments; iz++) {
    const a = ix * (zSegments + 1) + iz; const b = a + zSegments + 1;
    indices.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices); geometry.computeVertexNormals();
  return geometry;
}

function makeWadeAlbedoTexture(baseColor: number, plastic = false, food = false, size = 512) {
  const pixels = new Uint8Array(size * size * 4);
  const plasticColors = [0xdde2dc, 0xc8d8d7, 0x9ebfc4, 0xb9c5c2, 0xe8e6dc, 0xaeb4b1, 0xc5c8c2, 0xb9aaa3, 0x8ea8b7, 0xb88269].map((hex) => new THREE.Color(hex));
  const foodColors = [0x49473d, 0x726a4d, 0x887455, 0x9c855f, 0x80664d, 0x8b604b, 0x777c56, 0xaaa078].map((hex) => new THREE.Color(hex));
  const paletteColors = plastic ? plasticColors : food ? foodColors : [new THREE.Color(baseColor)];
  const random = seededRandom(`wade-albedo:${baseColor}:${plastic}:${food}`);
  const plasticRandom = seededRandom(`plastic-surface:${baseColor}`);
  const noiseFields = [8, 32, 128].map((gridSize) => ({ gridSize, values: Float32Array.from({ length: gridSize * gridSize }, plasticRandom) }));
  const sampleNoise = (field: typeof noiseFields[number], x: number, y: number) => {
    const fx = x / size * field.gridSize; const fy = y / size * field.gridSize;
    const x0 = Math.floor(fx); const y0 = Math.floor(fy); const tx = fx - x0; const ty = fy - y0;
    const sample = (sx: number, sy: number) => field.values[Math.min(field.gridSize - 1, sy) * field.gridSize + Math.min(field.gridSize - 1, sx)]!;
    const top = THREE.MathUtils.lerp(sample(x0, y0), sample(Math.min(x0 + 1, field.gridSize - 1), y0), tx);
    const bottom = THREE.MathUtils.lerp(sample(x0, Math.min(y0 + 1, field.gridSize - 1)), sample(Math.min(x0 + 1, field.gridSize - 1), Math.min(y0 + 1, field.gridSize - 1)), tx);
    return THREE.MathUtils.lerp(top, bottom, ty);
  };
  for (let index = 0; index < size * size; index++) {
    const x = index % size; const y = Math.floor(index / size);
    const variation = sampleNoise(noiseFields[0]!, x, y) * 0.45 + sampleNoise(noiseFields[1]!, x, y) * 0.35 + sampleNoise(noiseFields[2]!, x, y) * 0.2;
    const selected = paletteColors[Math.min(paletteColors.length - 1, Math.floor(variation * paletteColors.length))]!;
    const grain = 0.84 + random() * 0.28;
    const pixel = index * 4;
    pixels[pixel] = Math.min(255, Math.round(selected.r * 255 * grain));
    pixels[pixel + 1] = Math.min(255, Math.round(selected.g * 255 * grain));
    pixels[pixel + 2] = Math.min(255, Math.round(selected.b * 255 * grain));
    pixels[pixel + 3] = 255;
  }
  if (plastic || food) {
    // Break up the repeated far field using muted, irregular forms sampled from
    // the same palette used by the physical item instances.
    const fragments = Math.round((plastic ? 1900 : 1100) * (size / 512) ** 2);
    for (let fragment = 0; fragment < fragments; fragment++) {
      const centerX = Math.floor(plasticRandom() * size); const centerY = Math.floor(plasticRandom() * size);
      const radiusX = 1 + Math.floor(Math.pow(plasticRandom(), 2) * (plastic ? 8 : 15));
      const radiusY = 1 + Math.floor(Math.pow(plasticRandom(), 2) * (plastic ? 15 : 10));
      const tint = paletteColors[Math.floor(plasticRandom() * paletteColors.length)]!;
      for (let oy = -radiusY; oy <= radiusY; oy++) for (let ox = -radiusX; ox <= radiusX; ox++) {
        const distance = ox * ox / (radiusX * radiusX) + oy * oy / (radiusY * radiusY);
        if (distance > 1) continue;
        const x = centerX + ox; const y = centerY + oy;
        if (x < 0 || x >= size || y < 0 || y >= size) continue;
        const pixel = (y * size + x) * 4;
        const mix = (1 - distance) * (0.22 + plasticRandom() * 0.26);
        pixels[pixel] = Math.round(pixels[pixel]! * (1 - mix) + tint.r * 255 * mix);
        pixels[pixel + 1] = Math.round(pixels[pixel + 1]! * (1 - mix) + tint.g * 255 * mix);
        pixels[pixel + 2] = Math.round(pixels[pixel + 2]! * (1 - mix) + tint.b * 255 * mix);
      }
    }
  }
  const texture = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping; texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.LinearFilter; texture.minFilter = THREE.LinearMipmapLinearFilter; texture.generateMipmaps = true; texture.needsUpdate = true;
  return texture;
}

function makeWadeNormalTexture() {
  const size = 64; const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const index = (y * size + x) * 4;
    const slopeX = Math.round(128 + Math.sin(x * 0.39 + y * 0.16) * 24);
    const slopeY = Math.round(128 + Math.cos(y * 0.34 - x * 0.2) * 24);
    pixels[index] = slopeX; pixels[index + 1] = slopeY; pixels[index + 2] = 250; pixels[index + 3] = 255;
  }
  const texture = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping; texture.magFilter = THREE.LinearFilter; texture.minFilter = THREE.LinearMipmapLinearFilter; texture.generateMipmaps = true; texture.needsUpdate = true;
  return texture;
}

function makeWasteBagGeometry() {
  const profile = [new THREE.Vector2(0, -0.37), new THREE.Vector2(0.24, -0.37), new THREE.Vector2(0.35, -0.22), new THREE.Vector2(0.38, 0.02), new THREE.Vector2(0.31, 0.24), new THREE.Vector2(0.19, 0.33), new THREE.Vector2(0.12, 0.39), new THREE.Vector2(0.08, 0.47), new THREE.Vector2(0, 0.48)];
  return new THREE.LatheGeometry(profile, 9);
}

function makeCarrierBagGeometry() {
  const geometry = new THREE.PlaneGeometry(1, 1, 4, 4).rotateX(-Math.PI / 2);
  const position = geometry.getAttribute("position");
  for (let index = 0; index < position.count; index++) {
    const x = position.getX(index); const z = position.getZ(index);
    position.setY(index, Math.sin(x * 8 + z * 5) * 0.018 + Math.cos(z * 11 - x * 3) * 0.012);
  }
  geometry.computeVertexNormals();
  return geometry;
}

function makeCrushedCarrierBagGeometry() {
  const geometry = new THREE.IcosahedronGeometry(0.5, 2);
  const position = geometry.getAttribute("position");
  for (let index = 0; index < position.count; index++) {
    const x = position.getX(index); const y = position.getY(index); const z = position.getZ(index);
    const fold = Math.sin(x * 19 + z * 13 + y * 7) * 0.045 + Math.cos(z * 23 - x * 11) * 0.028;
    const fullness = 0.88 + Math.sin(x * 8 + y * 12 - z * 9) * 0.08;
    position.setXYZ(index, x * fullness, y * 0.58 + fold, z * (fullness + Math.cos(y * 15 + x * 6) * 0.05));
  }
  geometry.computeVertexNormals();
  return geometry;
}

function fitGeometryToRealSize(geometry: THREE.BufferGeometry, sizeM: readonly [number, number, number]) {
  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox!;
  const measured = new THREE.Vector3(); bounds.getSize(measured);
  const center = new THREE.Vector3(); bounds.getCenter(center);
  geometry.translate(-center.x, -center.y, -center.z);
  geometry.scale(sizeM[0] / Math.max(1e-5, measured.x), sizeM[1] / Math.max(1e-5, measured.y), sizeM[2] / Math.max(1e-5, measured.z));
  geometry.computeBoundingBox(); geometry.computeVertexNormals();
  return geometry;
}

function makeCrateGeometry() {
  return new THREE.BoxGeometry(1, 1, 1);
}

function addTimeSlices(spec: WorldSpec, add: (object: THREE.Object3D) => THREE.Object3D, geometries: THREE.BufferGeometry[], materials: THREE.Material[], laneOffset: number, updates: ((elapsedSeconds: number, cameraX: number) => void)[]) {
  if ((spec.quantity.quantityKind ?? "stock") !== "flow") return;
  const slices = spec.encoding.embodiment.timeSlices;
  if (!slices) return;
  const field = spec.encoding.embodiment.mode === "wade" || spec.encoding.embodiment.mode === "cross_field";
  const footprint = spec.encoding.embodiment.footprint;
  const points: THREE.Vector3[] = [];
  if (field && footprint) {
    const sideX = footprint.widthM; const sideZ = footprint.depthM;
    const xStart = spec.encoding.embodiment.mode === "wade" ? 0 : (spec.encoding.layout.pathLengthM - sideX) / 2;
    const centerX = xStart + sideX / 2; const sideXStart = centerX - sideX / 2;
    for (let index = 1; index < Math.min(slices.count, Math.floor(sideX / slices.sliceSideM)); index++) {
      const x = sideXStart + index * slices.sliceSideM;
      points.push(new THREE.Vector3(x, 0.055, laneOffset - sideZ / 2), new THREE.Vector3(x, 0.055, laneOffset + sideZ / 2));
    }
    for (let index = 1; index < Math.min(slices.count, Math.floor(sideZ / slices.sliceSideM)); index++) {
      const z = laneOffset - sideZ / 2 + index * slices.sliceSideM;
      points.push(new THREE.Vector3(sideXStart, 0.055, z), new THREE.Vector3(sideXStart + sideX, 0.055, z));
    }
    const lineGeometry = new THREE.BufferGeometry().setFromPoints(points);
    const lineMaterial = new THREE.LineBasicMaterial({ color: 0xf1eee1, transparent: true, opacity: 0.62 });
    const grid = new THREE.LineSegments(lineGeometry, lineMaterial);
    geometries.push(lineGeometry); materials.push(lineMaterial); add(grid);
    for (const day of [1, 2]) {
      const x = sideXStart + day * slices.sliceSideM;
      if (x >= sideXStart + sideX) break;
      const label = makeFloatingLabel(`${slices.unit.toUpperCase()} ${day}`, x, 1.65, laneOffset - sideZ / 2 + 2.5);
      geometries.push(label.geometry); materials.push(label.material as THREE.Material); add(label);
    }
    const pulseGeometry = new THREE.TorusGeometry(0.6, 0.04, 6, 32);
    const pulseMaterial = new THREE.MeshBasicMaterial({ color: 0xe6ad65, transparent: true, opacity: 0.95 });
    const pulse = new THREE.Mesh(pulseGeometry, pulseMaterial); pulse.rotation.x = Math.PI / 2; pulse.visible = false;
    geometries.push(pulseGeometry); materials.push(pulseMaterial); add(pulse);
    let previousSlice = 0; let pulseAt = -Infinity;
    updates.push((_elapsed, cameraX) => {
      const reached = Math.floor(Math.max(0, cameraX) / slices.sliceSideM);
      if (reached > previousSlice) { pulseAt = performance.now(); previousSlice = reached; pulse.position.set(reached * slices.sliceSideM, 0.1, laneOffset); }
      const age = performance.now() - pulseAt;
      pulse.visible = age < 650;
      pulse.scale.setScalar(1 + Math.max(0, age) / 650 * 1.8);
      pulseMaterial.opacity = Math.max(0, 1 - Math.max(0, age) / 650);
    });
  } else {
    const step = slices.sliceSideM;
    const markerCount = Math.min(slices.count, Math.floor(spec.encoding.layout.pathLengthM / step));
    const railGeometry = new THREE.BoxGeometry(0.035, 0.025, Math.max(2, spec.encoding.layout.laneWidthM));
    const railMaterial = new THREE.MeshBasicMaterial({ color: 0xe4d4a5, transparent: true, opacity: 0.78 });
    const rails = new THREE.InstancedMesh(railGeometry, railMaterial, markerCount);
    const marker = new THREE.Object3D();
    for (let index = 1; index <= markerCount; index++) { marker.position.set(index * step, 0.08, laneOffset); marker.updateMatrix(); rails.setMatrixAt(index - 1, marker.matrix); }
    rails.count = markerCount; rails.instanceMatrix.needsUpdate = true;
    geometries.push(railGeometry); materials.push(railMaterial); add(rails);
    for (const day of [1, 2]) {
      const x = day * step;
      if (x >= spec.encoding.layout.pathLengthM) break;
      const label = makeFloatingLabel(`${slices.unit.toUpperCase()} ${day}`, x, 1.65, laneOffset - spec.encoding.layout.laneWidthM / 2 - 0.8);
      geometries.push(label.geometry); materials.push(label.material as THREE.Material); add(label);
    }
  }
}

function makeFloatingLabel(text: string, x: number, y: number, z: number): THREE.Mesh {
  const canvas = document.createElement("canvas"); canvas.width = 320; canvas.height = 96;
  const context = canvas.getContext("2d");
  if (context) { context.fillStyle = "rgba(246,244,234,.94)"; context.fillRect(0, 0, 320, 96); context.fillStyle = "#35483d"; context.font = "600 30px sans-serif"; context.fillText(text, 18, 61); }
  const texture = new THREE.CanvasTexture(canvas);
  const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, side: THREE.DoubleSide, depthWrite: false });
  const geometry = new THREE.PlaneGeometry(1.4, 0.42);
  const label = new THREE.Mesh(geometry, material); label.position.set(x, y, z); label.rotation.y = -Math.PI / 2;
  return label;
}

function makeAvatar(look: AvatarLook, geometries: THREE.BufferGeometry[], materials: THREE.Material[]) {
  const group = new THREE.Group(); group.name = "Fathom human scale reference";
  const skin = new THREE.MeshStandardMaterial({ color: look.skinTone, roughness: 0.86 });
  const shirt = new THREE.MeshStandardMaterial({ color: look.shirt, roughness: 0.92 });
  const trousers = new THREE.MeshStandardMaterial({ color: look.trousers, roughness: 0.9 });
  const hair = new THREE.MeshStandardMaterial({ color: look.hair, roughness: 0.95 });
  const shoe = new THREE.MeshStandardMaterial({ color: 0x343b39, roughness: 0.84 });
  const detail = new THREE.MeshStandardMaterial({ color: 0xe7dfcc, roughness: 0.74 });
  materials.push(skin, shirt, trousers, hair, shoe, detail);
  const sphere = new THREE.SphereGeometry(1, 16, 12); geometries.push(sphere);
  const capsule = (radius: number, length: number) => {
    const geometry = new THREE.CapsuleGeometry(radius, length, 4, 10); geometries.push(geometry); return geometry;
  };
  const addMesh = (geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D, position: [number, number, number], scale: [number, number, number] = [1, 1, 1]) => {
    const mesh = new THREE.Mesh(geometry, material); mesh.position.set(...position); mesh.scale.set(...scale); parent.add(mesh); return mesh;
  };
  const torso = new THREE.Group(); group.add(torso);
  addMesh(capsule(0.205, 0.36), shirt, torso, [0, 1.17, 0], [1.04, 1, 0.86]);
  addMesh(sphere, trousers, torso, [0, 0.88, 0], [0.205, 0.15, 0.13]);
  addMesh(capsule(0.055, 0.105), skin, torso, [0, 1.47, 0], [0.94, 1, 0.92]);
  addMesh(sphere, skin, torso, [0, 1.63, 0], [0.118, 0.15, 0.105]);
  addMesh(sphere, hair, torso, [0, 1.735, 0.01], [0.12, 0.065, 0.11]);
  addMesh(sphere, hair, torso, [0, 1.66, 0.085], [0.122, 0.115, 0.045]);
  addMesh(sphere, skin, torso, [0, 1.62, -0.105], [0.028, 0.036, 0.04]);
  for (const side of [-1, 1]) {
    addMesh(sphere, skin, torso, [side * 0.12, 1.63, 0], [0.027, 0.04, 0.03]);
    addMesh(sphere, detail, torso, [side * 0.043, 1.655, -0.101], [0.012, 0.015, 0.008]);
  }
  // A small blank chest patch provides a clothing seam without a logo.
  const chestDetailGeometry = new THREE.BoxGeometry(0.09, 0.12, 0.015); geometries.push(chestDetailGeometry);
  addMesh(chestDetailGeometry, detail, torso, [0.075, 1.27, -0.177]);
  const shoeGeometry = new THREE.BoxGeometry(0.13, 0.07, 0.24); geometries.push(shoeGeometry);
  const arms: THREE.Group[] = [];
  const legs: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const arm = new THREE.Group(); arm.position.set(side * 0.225, 1.39, 0); group.add(arm); arms.push(arm);
    addMesh(capsule(0.067, 0.25), shirt, arm, [side * 0.025, -0.15, 0], [1, 1, 0.94]);
    const forearm = new THREE.Group(); forearm.position.set(side * 0.03, -0.31, 0); arm.add(forearm);
    addMesh(capsule(0.051, 0.23), skin, forearm, [side * 0.015, -0.14, 0]);
    addMesh(sphere, skin, forearm, [side * 0.015, -0.31, 0], [0.05, 0.062, 0.045]);
    const leg = new THREE.Group(); leg.position.set(side * 0.105, 0.83, 0); group.add(leg); legs.push(leg);
    addMesh(capsule(0.078, 0.31), trousers, leg, [0, -0.19, 0], [1, 1, 0.92]);
    const shin = new THREE.Group(); shin.position.set(0, -0.37, 0); leg.add(shin);
    addMesh(capsule(0.056, 0.29), trousers, shin, [0, -0.17, 0], [1, 1, 0.92]);
    addMesh(shoeGeometry, shoe, shin, [0, -0.34, -0.055]);
  }
  const scale = look.heightM / 1.8;
  group.scale.set(1, scale, 1);
  return {
    group,
    animate: (moving: boolean, phase: number, depthM: number, reducedMotion: boolean) => {
      const swing = moving ? Math.sin(phase) * 0.32 : 0;
      legs[0]!.rotation.z = swing; legs[1]!.rotation.z = -swing;
      arms[0]!.rotation.z = -swing * 0.72 - Math.min(0.3, depthM * 0.18);
      arms[1]!.rotation.z = swing * 0.72 + Math.min(0.3, depthM * 0.18);
      torso.position.y = !reducedMotion && moving ? Math.abs(Math.cos(phase * 2)) * 0.018 : 0;
      torso.rotation.z = !reducedMotion && moving ? Math.sin(phase) * 0.018 : 0;
    }
  };
}

function addArea(spec: WorldSpec, add: (object: THREE.Object3D) => THREE.Object3D, geometries: THREE.BufferGeometry[], materials: THREE.Material[], laneOffset: number, halfWidth: number) {
  const side = Math.sqrt(spec.quantity.siValue) / spec.encoding.scale.factor;
  const planeGeometry = new THREE.PlaneGeometry(side, side);
  const planeMaterial = new THREE.MeshStandardMaterial({ color: 0xa8c8b4, roughness: 0.95, side: THREE.DoubleSide });
  planeMaterial.name = "fathom-field-surface";
  geometries.push(planeGeometry); materials.push(planeMaterial);
  const plane = new THREE.Mesh(planeGeometry, planeMaterial);
  plane.name = "Fathom data field";
  plane.receiveShadow = true;
  plane.rotation.x = -Math.PI / 2;
  plane.position.set(spec.encoding.layout.pathLengthM / 2, 0.015, laneOffset);
  add(plane);
  // Mark scaled football-pitch reference tiles on the plane. Long grids use
  // one instanced mesh per direction, with the visible tile count in the note.
  const pitch = REFERENCE_OBJECTS.football_pitch;
  const tileWidth = pitch.w / spec.encoding.scale.factor;
  const tileDepth = pitch.d / spec.encoding.scale.factor;
  const columns = Math.max(0, Math.floor(side / tileWidth));
  const rows = Math.max(0, Math.floor(side / tileDepth));
  const tileCount = columns * rows;
  const stride = Math.max(1, Math.ceil(tileCount / 500));
  const points: THREE.Vector3[] = [];
  for (let index = 0; index < tileCount; index += stride) {
    const column = index % columns; const row = Math.floor(index / columns);
    const x0 = -side / 2 + column * tileWidth; const x1 = x0 + tileWidth;
    const z0 = -side / 2 + row * tileDepth; const z1 = z0 + tileDepth;
    points.push(new THREE.Vector3(x0, z0, 0), new THREE.Vector3(x1, z0, 0), new THREE.Vector3(x1, z0, 0), new THREE.Vector3(x1, z1, 0), new THREE.Vector3(x1, z1, 0), new THREE.Vector3(x0, z1, 0), new THREE.Vector3(x0, z1, 0), new THREE.Vector3(x0, z0, 0));
  }
  if (points.length) {
    const gridGeometry = new THREE.BufferGeometry().setFromPoints(points);
    const gridMaterial = new THREE.LineBasicMaterial({ color: 0xf5f2df });
    const grid = new THREE.LineSegments(gridGeometry, gridMaterial);
    grid.position.copy(plane.position); grid.position.y += 0.025; grid.rotation.copy(plane.rotation);
    geometries.push(gridGeometry); materials.push(gridMaterial); add(grid);
  }
  void halfWidth;
}

function addDuration(spec: WorldSpec, add: (object: THREE.Object3D) => THREE.Object3D, geometries: THREE.BufferGeometry[], materials: THREE.Material[], laneOffset: number, halfWidth: number) {
  const path = spec.encoding.layout.pathLengthM;
  const wallZ = laneOffset - halfWidth - 2.2;
  const bandHeights = [0.32, 0.48, 0.36, 0.54, 0.42, 0.36, 0.32];
  const bandColors = [0xe0cca4, 0xb56d52, 0xb0b6b2, 0x9c5341, 0xd7b98e, 0x92887c, 0xc7825a];
  const strataNoise = seededRandom(`${spec.id}:strata`);
  const segments = Math.max(24, Math.ceil(path / 2.2));
  const boundaryNoise = Array.from({ length: bandHeights.length + 1 }, () =>
    Array.from({ length: segments + 1 }, () => (strataNoise() - 0.5) * 0.16)
  );
  let baseY = 0;
  bandHeights.forEach((height, index) => {
    const shape = new THREE.Shape();
    const lower: [number, number][] = [];
    const upper: [number, number][] = [];
    for (let step = 0; step <= segments; step++) {
      const x = path * step / segments;
      lower.push([x, baseY + boundaryNoise[index]![step]!]);
      upper.push([x, baseY + height + boundaryNoise[index + 1]![step]!]);
    }
    shape.moveTo(lower[0]![0], lower[0]![1]);
    for (const [x, y] of lower.slice(1)) shape.lineTo(x, y);
    for (const [x, y] of upper.reverse()) shape.lineTo(x, y);
    shape.closePath();
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: 0.46, bevelEnabled: true, bevelSegments: 1, bevelThickness: 0.018, bevelSize: 0.025, curveSegments: 1 });
    geometry.translate(0, 0, wallZ - 0.23);
    const material = new THREE.MeshStandardMaterial({ color: bandColors[index]!, roughness: 0.98, flatShading: true });
    material.name = "fathom-strata-surface";
    const band = new THREE.Mesh(geometry, material);
    band.name = `Irregular rock strata band ${index + 1}`;
    band.receiveShadow = true;
    geometries.push(geometry); materials.push(material); add(band);
    baseY += height;
  });
  const durationYears = durationInYears(spec);
  if (durationYears >= 1_000_000) {
    const epochs = [
      { label: "MIOCENE · 23.03 Ma", age: 23_030_000 },
      { label: "PLIOCENE · 5.333 Ma", age: 5_333_000 },
      { label: "PLEISTOCENE · 2.58 Ma", age: 2_580_000 },
      { label: "HOLOCENE · 11.7 ka", age: 11_700 }
    ].filter((epoch) => epoch.age <= durationYears);
    const markerMaterial = new THREE.MeshStandardMaterial({ color: 0x373d3b, roughness: 0.9 }); materials.push(markerMaterial);
    epochs.forEach((epoch, index) => {
      const x = THREE.MathUtils.clamp(path * (1 - epoch.age / durationYears), 0, path);
      const markerGeometry = new THREE.BoxGeometry(0.055, 2.8, 0.075);
      const marker = new THREE.Mesh(markerGeometry, markerMaterial);
      marker.name = `Epoch marker · ${epoch.label}`;
      marker.position.set(x, 1.4, wallZ + 0.245);
      geometries.push(markerGeometry); add(marker);
      const labelX = 3.5 + index * 4.1;
      const labelY = 1.62;
      const label = makeWallLabel(epoch.label, labelX, labelY, wallZ + 0.30, 3.2);
      label.name = `Epoch label · ${epoch.label}`;
      geometries.push(label.geometry); materials.push(label.material); add(label);
      if (Math.abs(labelX - x) > 0.2) {
        const leaderGeometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x, labelY, wallZ + 0.27), new THREE.Vector3(labelX, labelY, wallZ + 0.27)]);
        const leaderMaterial = new THREE.LineBasicMaterial({ color: 0x373d3b, transparent: true, opacity: 0.8 });
        const leader = new THREE.Line(leaderGeometry, leaderMaterial);
        geometries.push(leaderGeometry); materials.push(leaderMaterial); add(leader);
      }
    });
    const historyWidth = Math.min(0.25, path);
    const historyGeometry = new THREE.BoxGeometry(historyWidth, 2.8, 0.08);
    const historyMaterial = new THREE.MeshStandardMaterial({ color: 0xe5ad74, transparent: true, opacity: 0.86, roughness: 0.72 });
    const history = new THREE.Mesh(historyGeometry, historyMaterial);
    history.name = "Recorded history · magnified to shoe width";
    history.position.set(path - historyWidth / 2, 1.4, wallZ + 0.28);
    geometries.push(historyGeometry); materials.push(historyMaterial); add(history);
    const historyLabel = makeWallLabel("RECORDED HISTORY · 6,000 YEARS · MAGNIFIED TO SHOE WIDTH", path - 6.5, 1.62, wallZ + 0.32, 3.2);
    historyLabel.name = "Recorded history label · 6,000 years · shoe width";
    geometries.push(historyLabel.geometry); materials.push(historyLabel.material); add(historyLabel);
    const historyCalloutGeometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(path - 6.5, 1.39, wallZ + 0.31), new THREE.Vector3(path - historyWidth / 2, 1.39, wallZ + 0.31)
    ]);
    const historyCalloutMaterial = new THREE.LineBasicMaterial({ color: 0x42382f, transparent: true, opacity: 0.86 });
    const historyCallout = new THREE.Line(historyCalloutGeometry, historyCalloutMaterial);
    historyCallout.name = "Recorded history strip callout";
    geometries.push(historyCalloutGeometry); materials.push(historyCalloutMaterial); add(historyCallout);
  }
}

function durationInYears(spec: WorldSpec) {
  const unit = spec.quantity.unit.toLowerCase();
  const multiplier = /billion/.test(unit) ? 1e9 : /million/.test(unit) ? 1e6 : /thousand/.test(unit) ? 1e3 : 1;
  if (/year|annum/.test(unit)) return spec.quantity.value * multiplier;
  if (spec.quantity.siUnit === "s") return spec.quantity.siValue / 31_557_600;
  return spec.quantity.value;
}

function makeWallLabel(text: string, x: number, y: number, z: number, width = 2.65) {
  const canvas = document.createElement("canvas"); canvas.width = 768; canvas.height = 128;
  const context = canvas.getContext("2d");
  if (context) {
    context.fillStyle = "#eee8dc"; context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#292d31"; context.font = "600 35px sans-serif"; context.fillText(text, 22, 80);
  }
  const texture = new THREE.CanvasTexture(canvas);
  const material = new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide, toneMapped: false });
  const geometry = new THREE.PlaneGeometry(width, 0.44);
  const label = new THREE.Mesh(geometry, material);
  label.position.set(x, y, z);
  return label;
}

function addLength(spec: WorldSpec, add: (object: THREE.Object3D) => THREE.Object3D, geometries: THREE.BufferGeometry[], materials: THREE.Material[], laneOffset: number, halfWidth: number) {
  if (spec.encoding.embodiment.kitId === "ground_natural" && /river/i.test(`${spec.quantity.subject} ${spec.quantity.scope}`)) {
    const waterGeometry = new THREE.PlaneGeometry(spec.encoding.layout.pathLengthM + 12, 8);
    const waterMaterial = new THREE.MeshStandardMaterial({ color: 0x75a9aa, roughness: 0.44, metalness: 0.02, side: THREE.DoubleSide });
    const river = new THREE.Mesh(waterGeometry, waterMaterial); river.rotation.x = -Math.PI / 2;
    river.position.set(spec.encoding.layout.pathLengthM / 2, 0.012, laneOffset + halfWidth + 8);
    geometries.push(waterGeometry); materials.push(waterMaterial); add(river);
  }
  const markerMaterial = new THREE.MeshBasicMaterial({ color: 0x65726d }); materials.push(markerMaterial);
  const count = Math.min(180, Math.max(1, Math.floor(spec.encoding.layout.pathLengthM / 10)));
  const geometry = new THREE.BoxGeometry(0.025, 0.025, halfWidth * 2); geometries.push(geometry);
  const markers = new THREE.InstancedMesh(geometry, markerMaterial, count);
  const marker = new THREE.Object3D();
  for (let i = 1; i <= count; i++) {
    marker.position.set(i * spec.encoding.layout.pathLengthM / (count + 1), 0.02, laneOffset); marker.updateMatrix(); markers.setMatrixAt(i - 1, marker.matrix);
  }
  markers.count = count; assertInstancedCapacity(markers, count); markers.instanceMatrix.needsUpdate = true; add(markers);
}

function addRate(spec: WorldSpec, add: (object: THREE.Object3D) => THREE.Object3D, geometries: THREE.BufferGeometry[], materials: THREE.Material[], laneOffset: number, halfWidth: number, updates: ((elapsedSeconds: number, cameraX: number) => void)[]) {
  const count = spec.encoding.layout.itemsRendered;
  if (count <= 0) return;
  const kit = getMaterialKit(spec.encoding.embodiment.kitId);
  const geo = makeKitItemGeometry(kit.category);
  const mat = new THREE.MeshStandardMaterial({ color: palette.accent }); geometries.push(geo); materials.push(mat);
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  assertInstancedCapacity(mesh, count);
  const temp = new THREE.Object3D();
  const itemsPerMarker = spec.encoding.layout.itemsPerRendered;
  const finalGroupSize = spec.encoding.layout.itemsRepresented - (count - 1) * itemsPerMarker;
  for (let i = 0; i < count; i++) {
    const represented = i === count - 1 ? finalGroupSize : itemsPerMarker;
    if (spec.encoding.embodiment.mode === "stand_in_stream") {
      const column = i % 20; const row = Math.floor(i / 20) % 20; const layer = Math.floor(i / 400);
      temp.position.set((column - 9.5) * 0.22, 0.12 + layer * 0.15, laneOffset + (row - 9.5) * 0.22);
    } else temp.position.set((i / Math.max(1, count - 1)) * spec.encoding.layout.pathLengthM, 0.3 + (i % 6) * 0.22, laneOffset + halfWidth + 1 + (i % 3) * 0.4);
    temp.scale.setScalar(Math.max(0.65, Math.sqrt(represented / itemsPerMarker)));
    temp.updateMatrix(); mesh.setMatrixAt(i, temp.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true; mesh.count = 0; add(mesh);
  updates.push((elapsedSeconds) => {
    const emitted = Math.min(spec.encoding.layout.itemsRepresented, Math.floor(spec.quantity.siValue * elapsedSeconds));
    let visible = Math.min(count, Math.floor(emitted / itemsPerMarker));
    if (finalGroupSize < itemsPerMarker && emitted >= spec.encoding.layout.itemsRepresented) visible++;
    mesh.count = Math.min(count, visible);
  });
}

function addRateFlow(spec: WorldSpec, add: (object: THREE.Object3D) => THREE.Object3D, geometries: THREE.BufferGeometry[], materials: THREE.Material[], laneOffset: number, updates: ((elapsedSeconds: number, cameraX: number) => void)[], presentation: RateScenePresentation) {
  const elapsedWindow = Math.max(1, presentation.windowSeconds);
  const batchSeconds = 60;
  const maxBatches = Math.max(1, Math.ceil(elapsedWindow / batchSeconds));
  const volumePerBatch = presentation.volumePerSecond && presentation.volumePerSecond > 0 ? presentation.volumePerSecond * batchSeconds : undefined;
  const width = volumePerBatch ? 3 : 0.82;
  const depth = volumePerBatch ? 2.4 : 0.82;
  const height = volumePerBatch ? volumePerBatch / (width * depth) : 0.82;
  const pileBaseY = presentation.pileBaseY ?? 0;
  // Recede each tier from the field-side edge. The broad base supports a
  // narrower middle tier and top tier, so the standing view sees the pile
  // against the sky instead of looking beneath an overhanging top layer.
  const baseLayerBatchCount = 14;
  const middleLayerBatchCount = 10;
  const batchesPerUpperLayer = 6;
  const baseColumns = 7;
  const rowsPerLayer = 2;
  const baseWidth = baseColumns * width;
  const fieldWidth = spec.encoding.embodiment.footprint?.widthM;
  const pileBaseX = presentation.fullYearContext && fieldWidth ? Math.max(2.2, fieldWidth - (2.2 + baseWidth)) : 2.2;
  const kit = getMaterialKit(spec.encoding.embodiment.kitId);
  const paletteByShape: Record<string, number[]> = {
    bottle: [0x86b8c7, 0xa8c9cb, 0xe0e3dc, 0x7394ae],
    cap: [0xe3ded2, 0xc9d2c9, 0xc3755a],
    carrier_bag: [0xe2ded4, 0xbfc9c1, 0xcaa397],
    cup: [0xd9e1dc, 0xb6cdd0, 0xe1d8c7]
  };
  const pile = new THREE.Group(); pile.name = "rate material pile"; pile.userData.fathomRateVolumePerSecond = presentation.volumePerSecond ?? 0;
  const placementAudit = { itemsChecked: 0, itemsOutsideBatch: 0, itemsWithoutHorizontalSupport: 0, maxSupportGapM: 0, supportedByItem: 0, supportedByBase: 0, batchesSupportedByGround: 0, batchesSupportedByPreviousLayer: 0, unsupportedBatches: 0 };
  pile.userData.fathomRatePlacementAudit = placementAudit;
  pile.userData.fathomRateLayerBatchCounts = [baseLayerBatchCount, middleLayerBatchCount, batchesPerUpperLayer];
  const batches: THREE.Group[] = [];
  const seed = seededRandom(`${spec.id}:rate-material:${presentation.windowSeconds}`);
  const itemDefinitions = kit.items?.length ? kit.items : [{ id: "plastic-piece", shape: "bottle" as const, realSizeM: [0.12, 0.35, 0.12] as const }];
  const itemMeshes = new Map<string, { definition: typeof itemDefinitions[number]; dimensions: readonly [number, number, number]; geometry: THREE.BufferGeometry; material: THREE.MeshStandardMaterial }>();
  for (const definition of itemDefinitions) {
    if (itemMeshes.has(definition.shape)) continue;
    const shape = definition.shape;
    // Carrier bags are shown gathered and crumpled in the rate pile. Their
    // sourced flat dimensions remain in the walking field; this volumetric
    // representation prevents a stack of horizontal sheets in the close view.
    const dimensions = shape === "carrier_bag"
      ? [0.25, 0.1, 0.25] as const
      : definition.realSizeM;
    const geometry = shape === "bottle" ? makeBottleGeometry()
      : shape === "cap" ? new THREE.CylinderGeometry(0.5, 0.5, 0.5, 12)
        : shape === "carrier_bag" ? makeCrushedCarrierBagGeometry()
          : shape === "cup" ? new THREE.CylinderGeometry(0.42, 0.34, 0.46, 12, 1, true)
            : makeKitItemGeometry(kit.category);
    const fitted = fitGeometryToRealSize(geometry, dimensions);
    const material = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: shape === "bottle" || shape === "cup" ? 0.28 : 0.56, metalness: 0.01, side: THREE.DoubleSide });
    geometries.push(fitted); materials.push(material);
    itemMeshes.set(shape, { definition, dimensions, geometry: fitted, material });
  }
  if (volumePerBatch) {
    const volumePerSecond = presentation.volumePerSecond!;
    const totalVolumeM3 = volumePerSecond * elapsedWindow;
    const observationScale = Math.cbrt(elapsedWindow / 1_800);
    const moundHeightM = height * 3 * observationScale;
    const moundHalfWidthM = 12 * observationScale;
    const moundHalfDepthM = volumePerBatch * 30 * 2 / (Math.PI * 12 * height * 3) * observationScale;
    const fieldWidthM = spec.encoding.embodiment.footprint?.widthM;
    const moundCenterX = presentation.fullYearContext && fieldWidthM
      ? fieldWidthM - moundHalfWidthM - 2.2
      : 14.2;
    const moundCenterZ = laneOffset + 3.1 + depth;
    const personPosition = { x: moundCenterX - moundHalfWidthM * 0.2, y: pileBaseY, z: moundCenterZ - moundHalfDepthM - 1.4 };
    const ringCount = 5;
    const sectorsPerRing = 6;
    const surfacePatchCount = ringCount * sectorsPerRing;
    const ringRadius = (fraction: number) => Math.sqrt(1 - Math.sqrt(1 - fraction));
    const moundHeightAt = (x: number, z: number) => {
      const radius = Math.hypot(x / moundHalfWidthM, z / moundHalfDepthM);
      if (radius >= 1) return 0;
      const base = moundHeightM * (1 - radius * radius);
      const roughness = 0.11 * observationScale * Math.sin(x * 0.78 + Math.sin(z * 1.7)) * Math.cos(z * 1.35 - x * 0.2) * Math.sin(Math.PI * radius);
      return Math.max(0, base + roughness);
    };
    const makeSurfacePatch = (ring: number, sector: number) => {
      const innerRadius = ringRadius(ring / ringCount);
      const outerRadius = ringRadius((ring + 1) / ringCount);
      const startAngle = sector / sectorsPerRing * Math.PI * 2;
      const endAngle = (sector + 1) / sectorsPerRing * Math.PI * 2;
      const radialSteps = 6;
      const angularSteps = 8;
      const positions: number[] = [];
      const uvs: number[] = [];
      const indices: number[] = [];
      for (let radialStep = 0; radialStep <= radialSteps; radialStep++) {
        const radius = THREE.MathUtils.lerp(innerRadius, outerRadius, radialStep / radialSteps);
        for (let angularStep = 0; angularStep <= angularSteps; angularStep++) {
          const angle = THREE.MathUtils.lerp(startAngle, endAngle, angularStep / angularSteps);
          const localX = moundHalfWidthM * radius * Math.cos(angle);
          const localZ = moundHalfDepthM * radius * Math.sin(angle);
          positions.push(moundCenterX + localX, moundHeightAt(localX, localZ), moundCenterZ + localZ);
          uvs.push(localX / (moundHalfWidthM * 2) + 0.5, localZ / (moundHalfDepthM * 2) + 0.5);
        }
      }
      for (let radialStep = 0; radialStep < radialSteps; radialStep++) {
        for (let angularStep = 0; angularStep < angularSteps; angularStep++) {
          const lower = radialStep * (angularSteps + 1) + angularStep;
          const upper = lower + angularSteps + 1;
          indices.push(lower, lower + 1, upper, upper, lower + 1, upper + 1);
        }
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
      geometry.setIndex(indices);
      geometry.computeVertexNormals();
      geometry.computeBoundingBox();
      return geometry;
    };
    const supportTexture = makeWadeAlbedoTexture(0x82998d, true, false, 1024);
    supportTexture.repeat.set(8, 3);
    supportTexture.needsUpdate = true;
    const supportMaterial = new THREE.MeshStandardMaterial({ map: supportTexture, roughness: 0.94, side: THREE.DoubleSide });
    supportMaterial.name = "fathom-rate-pile-support-surface";
    materials.push(supportMaterial);

    const surfaceGeometries = Array.from({ length: surfacePatchCount }, (_, index) => makeSurfacePatch(Math.floor(index / sectorsPerRing), index % sectorsPerRing));
    const terrainGeometry = mergeGeometries(surfaceGeometries, false);
    surfaceGeometries.forEach((geometry) => geometry.dispose());
    if (!terrainGeometry) throw new Error("The observed plastic mound surface could not be combined.");
    terrainGeometry.computeBoundingBox();
    geometries.push(terrainGeometry);
    const terrain = new THREE.Mesh(terrainGeometry, supportMaterial);
    terrain.name = "rate pile support surface";
    terrain.position.y = pileBaseY;
    terrain.receiveShadow = true;
    terrain.castShadow = true;

    const shadowTextureSize = 96;
    const shadowPixels = new Uint8Array(shadowTextureSize * shadowTextureSize * 4);
    for (let y = 0; y < shadowTextureSize; y++) for (let x = 0; x < shadowTextureSize; x++) {
      const distance = Math.hypot((x + 0.5 - shadowTextureSize / 2) / (shadowTextureSize / 2), (y + 0.5 - shadowTextureSize / 2) / (shadowTextureSize / 2));
      const offset = (y * shadowTextureSize + x) * 4;
      shadowPixels[offset] = 28; shadowPixels[offset + 1] = 35; shadowPixels[offset + 2] = 30;
      shadowPixels[offset + 3] = Math.round(116 * Math.pow(Math.max(0, 1 - distance), 2.4));
    }
    const shadowTexture = new THREE.DataTexture(shadowPixels, shadowTextureSize, shadowTextureSize, THREE.RGBAFormat);
    shadowTexture.magFilter = THREE.LinearFilter; shadowTexture.minFilter = THREE.LinearFilter; shadowTexture.needsUpdate = true;
    const contactMaterial = new THREE.MeshBasicMaterial({ map: shadowTexture, transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide });
    contactMaterial.name = "fathom-rate-pile-contact-shadow";
    const contactGeometry = new THREE.PlaneGeometry(moundHalfWidthM * 2 + 4, moundHalfDepthM * 2 + 3);
    const contactShadow = new THREE.Mesh(contactGeometry, contactMaterial);
    contactShadow.name = "rate mound contact shadow";
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.set(moundCenterX, pileBaseY + 0.012, moundCenterZ);
    contactShadow.renderOrder = 1;
    geometries.push(contactGeometry); materials.push(contactMaterial);

    const batches: THREE.Group[] = [];
    const fullBounds = terrainGeometry.boundingBox!.clone();
    pile.userData.fathomRatePersonPosition = personPosition;
    pile.userData.fathomRateBaseMoundHeightM = moundHeightM;
    for (let index = 0; index < maxBatches; index++) {
      const firstCell = Math.floor(index * surfacePatchCount / maxBatches);
      const lastCell = Math.max(firstCell + 1, Math.floor((index + 1) * surfacePatchCount / maxBatches));
      const batchCells = Array.from({ length: Math.min(surfacePatchCount, lastCell - firstCell) }, (_, cell) => firstCell + cell);
      const batchLayer = Math.min(ringCount - 1, Math.floor(index * ringCount / maxBatches));
      const batch = new THREE.Group();
      batch.name = `source-minute batch ${index + 1}`;
      batch.position.y = pileBaseY;
      batch.userData.fathomRateLayer = batchLayer;
      batch.userData.fathomRateItemsVisible = false;
      const batchBounds = new THREE.Box3();

      const itemInstances = new Map<string, THREE.InstancedMesh>();
      const itemCounts = new Map<string, number>();
      for (const [shape, item] of itemMeshes) {
        const mesh = new THREE.InstancedMesh(item.geometry, item.material, 512);
        mesh.name = `plastic kit item ${shape} batch ${index + 1}`;
        mesh.userData.fathomKitItemShape = shape;
        mesh.userData.fathomItemHeightM = item.dimensions[1];
        mesh.userData.fathomRateFullItemCount = 0;
        mesh.count = 0;
        batch.add(mesh);
        itemInstances.set(shape, mesh);
      }
      for (let itemIndex = 0; itemIndex < 512; itemIndex++) {
        const definition = itemDefinitions[itemIndex % itemDefinitions.length]!;
        const item = itemMeshes.get(definition.shape)!;
        const mesh = itemInstances.get(definition.shape)!;
        const instance = itemCounts.get(definition.shape) ?? 0;
        const cellIndex = batchCells[itemIndex % batchCells.length]!;
        const ring = Math.floor(cellIndex / sectorsPerRing);
        const sector = cellIndex % sectorsPerRing;
        const innerRadius = ringRadius(ring / ringCount);
        const outerRadius = ringRadius((ring + 1) / ringCount);
        const startAngle = sector / sectorsPerRing * Math.PI * 2;
        const endAngle = (sector + 1) / sectorsPerRing * Math.PI * 2;
        const ringAreaStart = innerRadius * innerRadius;
        const maxItemRadius = Math.max(...item.dimensions) * 1.1;
        const safeOuterRadius = Math.max(innerRadius + 0.002, outerRadius - maxItemRadius / Math.min(moundHalfWidthM, moundHalfDepthM));
        const radius = Math.sqrt(ringAreaStart + seed() * Math.max(0, safeOuterRadius * safeOuterRadius - ringAreaStart));
        const angle = THREE.MathUtils.lerp(startAngle, endAngle, seed());
        const x = moundCenterX + moundHalfWidthM * radius * Math.cos(angle);
        const z = moundCenterZ + moundHalfDepthM * radius * Math.sin(angle);
        const rotation = new THREE.Euler((seed() - 0.5) * 0.6, seed() * Math.PI * 2, (seed() - 0.5) * 0.8, "YXZ");
        const orientedBounds = item.geometry.boundingBox!.clone().applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(rotation));
        const halfX = (orientedBounds.max.x - orientedBounds.min.x) / 2;
        const halfZ = (orientedBounds.max.z - orientedBounds.min.z) / 2;
        const supportY = Math.min(
          moundHeightAt(x - moundCenterX, z - moundCenterZ),
          moundHeightAt(x - moundCenterX - halfX, z - moundCenterZ - halfZ),
          moundHeightAt(x - moundCenterX - halfX, z - moundCenterZ + halfZ),
          moundHeightAt(x - moundCenterX + halfX, z - moundCenterZ - halfZ),
          moundHeightAt(x - moundCenterX + halfX, z - moundCenterZ + halfZ)
        );
        const transform = new THREE.Object3D();
        transform.position.set(x, supportY - orientedBounds.min.y + 0.002, z);
        transform.rotation.copy(rotation);
        transform.updateMatrix();
        mesh.setMatrixAt(instance, transform.matrix);
        const itemMinimumY = transform.position.y + orientedBounds.min.y;
        const supportGap = itemMinimumY - supportY;
        placementAudit.itemsChecked++;
        placementAudit.maxSupportGapM = Math.max(placementAudit.maxSupportGapM, supportGap);
        placementAudit.supportedByBase++;
        if (Math.hypot((Math.abs(x - moundCenterX) + halfX) / moundHalfWidthM, (Math.abs(z - moundCenterZ) + halfZ) / moundHalfDepthM) > 1.01) placementAudit.itemsOutsideBatch++;
        if (supportGap > 0.05) placementAudit.itemsWithoutHorizontalSupport++;
        batchBounds.expandByPoint(new THREE.Vector3(x - halfX, itemMinimumY, z - halfZ));
        batchBounds.expandByPoint(new THREE.Vector3(x + halfX, itemMinimumY + orientedBounds.max.y - orientedBounds.min.y, z + halfZ));
        const colors = paletteByShape[definition.shape] ?? [0x9db5a8, 0xe0ded2];
        mesh.setColorAt(instance, new THREE.Color(colors[instance % colors.length]!));
        itemCounts.set(definition.shape, instance + 1);
      }
      for (const [shape, mesh] of itemInstances) {
        mesh.count = itemCounts.get(shape) ?? 0;
        mesh.userData.fathomRateFullItemCount = mesh.count;
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
      batch.userData.fathomRateBatchBounds = batchBounds;
      fullBounds.union(batchBounds);
      batch.visible = false;
      batches.push(batch);
      pile.add(batch);
    }
    pile.userData.fathomRatePileShape = "elliptical-plastic-mound";
    pile.userData.fathomRateLayerBatchCounts = Array.from({ length: ringCount }, (_, ring) => batches.filter((batch) => batch.userData.fathomRateLayer === ring).length);
    placementAudit.batchesSupportedByGround = maxBatches;
    placementAudit.batchesSupportedByPreviousLayer = 0;
    placementAudit.unsupportedBatches = 0;
    pile.add(terrain, contactShadow);
    if (spec.encoding.embodiment.environmentId === "singapore_coast" && !presentation.fullYearContext) {
      addRateCoastalBackdrop(add, geometries, materials, moundCenterX, moundCenterZ, moundHalfWidthM, moundHalfDepthM);
    }
    add(pile);
    pile.userData.fathomRateBounds = new THREE.Box3();
    updates.push((elapsedSeconds) => {
      const total = Math.max(0, Math.min(elapsedWindow, elapsedSeconds));
      const progress = THREE.MathUtils.clamp(total / elapsedWindow, 0, 1);
      terrain.visible = progress > 0;
      terrain.scale.y = Math.max(0.001, progress);
      contactShadow.visible = progress > 0;
      contactMaterial.opacity = 0.18 + 0.42 * progress;
      for (let index = 0; index < batches.length; index++) {
        const fill = THREE.MathUtils.clamp((total - index * batchSeconds) / batchSeconds, 0, 1);
        const batch = batches[index]!;
        batch.visible = fill > 0;
        batch.userData.fathomRateItemsVisible = fill > 0;
        batch.scale.y = Math.max(0.001, progress);
        batch.children.forEach((child) => {
          if (!(child instanceof THREE.InstancedMesh)) return;
          const fullCount = child.userData.fathomRateFullItemCount as number ?? 0;
          child.count = fill > 0 ? Math.max(1, Math.ceil(fullCount * fill)) : 0;
          child.visible = fill > 0;
        });
      }
      const activeBounds = new THREE.Box3();
      if (progress > 0) {
        activeBounds.copy(fullBounds);
        activeBounds.min.y = pileBaseY + fullBounds.min.y * progress;
        activeBounds.max.y = pileBaseY + fullBounds.max.y * progress;
      }
      pile.userData.fathomRateBounds = activeBounds;
      pile.userData.fathomElapsedSeconds = total;
      pile.userData.fathomRateVolumeM3 = totalVolumeM3 * progress;
    });
    return;
  }
  const batchBackingGeometry = new THREE.PlaneGeometry(depth, height, 12, 10);
  const batchBackingTexture = makeWadeAlbedoTexture(0x82998d, true, false, 512);
  const batchBackingMaterial = new THREE.MeshStandardMaterial({ map: batchBackingTexture, roughness: 0.92, side: THREE.DoubleSide });
  batchBackingMaterial.name = "fathom-rate-pile-support-surface";
  geometries.push(batchBackingGeometry); materials.push(batchBackingMaterial);
  for (let index = 0; index < maxBatches; index++) {
    let layer: number;
    let localIndex: number;
    if (index < baseLayerBatchCount) {
      layer = 0;
      localIndex = index;
    } else if (index < baseLayerBatchCount + middleLayerBatchCount) {
      layer = 1;
      localIndex = index - baseLayerBatchCount;
    } else {
      layer = 2 + Math.floor((index - baseLayerBatchCount - middleLayerBatchCount) / batchesPerUpperLayer);
      localIndex = (index - baseLayerBatchCount - middleLayerBatchCount) % batchesPerUpperLayer;
    }
    const columns = layer === 0 ? baseColumns : layer === 1 ? 5 : 3;
    const column = localIndex % columns;
    const row = Math.floor(localIndex / columns) % rowsPerLayer;
    const insetX = (baseColumns - columns) * width / 2;
    const batch = new THREE.Group();
    batch.name = `source-minute batch ${index + 1}`;
    batch.position.set(pileBaseX + insetX + column * width, pileBaseY + layer * height, laneOffset + 3.1 + row * depth);
    batch.userData.fathomRateLayer = layer;
    batch.userData.fathomRateBatchWidthM = width;
    batch.userData.fathomRateBatchDepthM = depth;
    if (layer === 0) {
      placementAudit.batchesSupportedByGround++;
    } else {
      const lowerColumns = layer === 1 ? baseColumns : 5;
      const lowerInsetX = (baseColumns - lowerColumns) * width / 2;
      const lowerX = pileBaseX + lowerInsetX;
      const lowerWidth = lowerColumns * width;
      const lowerZ = laneOffset + 3.1;
      const lowerDepth = rowsPerLayer * depth;
      const supported = batch.position.x >= lowerX - 1e-4
        && batch.position.x + width <= lowerX + lowerWidth + 1e-4
        && batch.position.z >= lowerZ - 1e-4
        && batch.position.z + depth <= lowerZ + lowerDepth + 1e-4;
      if (supported) placementAudit.batchesSupportedByPreviousLayer++;
      else placementAudit.unsupportedBatches++;
    }

    const seamBox = new THREE.BoxGeometry(width, height, depth);
    const seamGeometry = new THREE.EdgesGeometry(seamBox); seamBox.dispose();
    const seamMaterial = new THREE.LineBasicMaterial({ color: 0xf0eee4, transparent: true, opacity: 0.68, depthWrite: false });
    const seam = new THREE.LineSegments(seamGeometry, seamMaterial); seam.position.set(width / 2, height / 2, depth / 2);
    seam.name = `seam ${index + 1}`; batch.add(seam); geometries.push(seamGeometry); materials.push(seamMaterial);
    const backing = new THREE.Mesh(batchBackingGeometry, batchBackingMaterial);
    backing.name = "rate pile support surface";
    backing.rotation.y = Math.PI / 2;
    backing.position.set(0.025, height / 2, depth / 2);
    backing.receiveShadow = true;
    batch.add(backing);

    const itemsPerBatch = 512;
    const cellsX = 8;
    const cellsZ = 6;
    const cellCount = cellsX * cellsZ;
    const supportTops = new Float32Array(cellCount);
    const supportHalfWidths = new Float32Array(cellCount);
    const supportHalfDepths = new Float32Array(cellCount);
    const supportX = new Float32Array(cellCount);
    const supportZ = new Float32Array(cellCount);
    const cellStacks: (typeof itemDefinitions[number])[][] = Array.from({ length: cellCount }, () => []);
    for (let itemIndex = 0; itemIndex < itemsPerBatch; itemIndex++) {
      const shapeIndex = itemIndex % itemDefinitions.length;
      const shapeRound = Math.floor(itemIndex / itemDefinitions.length);
      const cellIndex = (shapeRound * 7 + shapeIndex * Math.ceil(cellCount / itemDefinitions.length)) % cellCount;
      cellStacks[cellIndex]!.push(itemDefinitions[shapeIndex]!);
    }
    for (const cellStack of cellStacks) {
      cellStack.sort((left, right) => {
        const leftSize = itemMeshes.get(left.shape)!.dimensions;
        const rightSize = itemMeshes.get(right.shape)!.dimensions;
        return rightSize[0] * rightSize[2] - leftSize[0] * leftSize[2];
      });
    }
    const cellGapX = width / cellsX;
    const cellGapZ = depth / cellsZ;
    const batchMeshes = new Map<string, THREE.InstancedMesh>();
    const batchCounts = new Map<string, number>();
    for (const [shape, item] of itemMeshes) {
      const mesh = new THREE.InstancedMesh(item.geometry, item.material, itemsPerBatch);
      mesh.name = `plastic kit item ${shape} batch ${index + 1}`;
      mesh.userData.fathomKitItemShape = shape;
      mesh.userData.fathomItemHeightM = item.dimensions[1];
      mesh.count = 0;
      batch.add(mesh); batchMeshes.set(shape, mesh);
    }
    for (let cellIndex = 0; cellIndex < cellStacks.length; cellIndex++) {
      const cellX = cellIndex % cellsX;
      const cellZ = Math.floor(cellIndex / cellsX);
      for (const definition of cellStacks[cellIndex]!) {
      const mesh = batchMeshes.get(definition.shape)!;
      const instance = batchCounts.get(definition.shape) ?? 0;
      const itemBounds = mesh.geometry.boundingBox;
      if (!itemBounds) throw new Error(`Rate item geometry ${definition.shape} has no measured bounds.`);
      const yaw = 0;
      const rotation = new THREE.Euler(0, yaw, 0);
      const orientedBounds = itemBounds.clone().applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(rotation));
      const orientedSize = orientedBounds.getSize(new THREE.Vector3());
      const itemHeight = orientedSize.y;
      const halfX = orientedSize.x / 2;
      const halfZ = orientedSize.z / 2;
      const supportTop = supportTops[cellIndex]!;
      const centerX = supportTop <= 1e-4 ? (cellX + 0.5) * cellGapX : supportX[cellIndex]!;
      const centerZ = supportTop <= 1e-4 ? (cellZ + 0.5) * cellGapZ : supportZ[cellIndex]!;
      if (supportTop + itemHeight > height + 1e-4) throw new Error(`Rate batch ${index + 1} cannot support every ${definition.shape} inside its source-minute volume.`);
      const supportOffsetX = supportTop <= 1e-4 ? cellGapX / 2 - halfX : supportHalfWidths[cellIndex]! - halfX;
      const supportOffsetZ = supportTop <= 1e-4 ? cellGapZ / 2 - halfZ : supportHalfDepths[cellIndex]! - halfZ;
      const maxOffsetX = Math.max(0, Math.min(0.035, supportOffsetX - 0.002, centerX - halfX, width - halfX - centerX));
      const maxOffsetZ = Math.max(0, Math.min(0.035, supportOffsetZ - 0.002, centerZ - halfZ, depth - halfZ - centerZ));
      const x = THREE.MathUtils.clamp(centerX + (seed() * 2 - 1) * maxOffsetX, halfX + 1e-4, width - halfX - 1e-4);
      const z = THREE.MathUtils.clamp(centerZ + (seed() * 2 - 1) * maxOffsetZ, halfZ + 1e-4, depth - halfZ - 1e-4);
      if (supportTop > 1e-4 && (Math.abs(x - centerX) + halfX > supportHalfWidths[cellIndex]! + 1e-4 || Math.abs(z - centerZ) + halfZ > supportHalfDepths[cellIndex]! + 1e-4)) placementAudit.itemsWithoutHorizontalSupport++;
      const transform = new THREE.Object3D();
      transform.position.set(x, supportTop - orientedBounds.min.y, z);
      transform.rotation.copy(rotation);
      transform.scale.setScalar(1);
      transform.updateMatrix(); mesh.setMatrixAt(instance, transform.matrix);
      const itemMinimumY = transform.position.y + orientedBounds.min.y;
      const supportGap = itemMinimumY - supportTop;
      placementAudit.itemsChecked++;
      placementAudit.maxSupportGapM = Math.max(placementAudit.maxSupportGapM, supportGap);
      if (supportTop <= 1e-4) placementAudit.supportedByBase++;
      else placementAudit.supportedByItem++;
      if (x - halfX < -0.001 || x + halfX > width + 0.001 || z - halfZ < -0.001 || z + halfZ > depth + 0.001 || supportTop < -0.001 || supportTop + itemHeight > height + 0.05) placementAudit.itemsOutsideBatch++;
      supportTops[cellIndex] = itemMinimumY + itemHeight;
      supportHalfWidths[cellIndex] = halfX;
      supportHalfDepths[cellIndex] = halfZ;
      supportX[cellIndex] = x;
      supportZ[cellIndex] = z;
      const colors = paletteByShape[definition.shape] ?? [0x9db5a8, 0xe0ded2];
      mesh.setColorAt(instance, new THREE.Color(colors[instance % colors.length]!));
      batchCounts.set(definition.shape, instance + 1);
      }
    }
    for (const [shape, mesh] of batchMeshes) { mesh.count = batchCounts.get(shape) ?? 0; mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true; }
    batch.visible = false;
    batches.push(batch); pile.add(batch);
  }
  add(pile);
  pile.userData.fathomRateBounds = new THREE.Box3();
  updates.push((elapsedSeconds) => {
    const total = Math.max(0, Math.min(elapsedWindow, elapsedSeconds));
    const visible = Math.min(maxBatches, Math.ceil(total / batchSeconds));
    const activeBounds = new THREE.Box3();
    let activeVolumeM3 = 0;
    for (let index = 0; index < batches.length; index++) {
      const fill = THREE.MathUtils.clamp((total - index * batchSeconds) / batchSeconds, 0, 1);
      batches[index]!.visible = index < visible && fill > 0;
      batches[index]!.scale.y = Math.max(0.001, fill);
      if (batches[index]!.visible) {
        activeVolumeM3 += width * height * depth * fill;
        activeBounds.expandByPoint(batches[index]!.position);
        activeBounds.expandByPoint(new THREE.Vector3(batches[index]!.position.x + width, batches[index]!.position.y + height * fill, batches[index]!.position.z + depth));
      }
    }
    pile.userData.fathomRateBounds = activeBounds;
    pile.userData.fathomElapsedSeconds = total;
    pile.userData.fathomRateVolumeM3 = activeVolumeM3;
  });
}

function addRateCoastalBackdrop(add: (object: THREE.Object3D) => THREE.Object3D, geometries: THREE.BufferGeometry[], materials: THREE.Material[], centerX: number, centerZ: number, moundHalfWidth: number, moundHalfDepth: number) {
  const coastWidth = Math.max(150, moundHalfWidth * 2 + 90);
  const beachZ = centerZ + moundHalfDepth + 23;
  const waterZ = centerZ + moundHalfDepth + 48;
  const beachGeometry = new THREE.PlaneGeometry(coastWidth, 18);
  const beachMaterial = new THREE.MeshStandardMaterial({ color: 0xc7b999, roughness: 0.96, side: THREE.DoubleSide });
  const beach = new THREE.Mesh(beachGeometry, beachMaterial);
  beach.name = "Fathom rate coastal sand";
  beach.rotation.x = -Math.PI / 2;
  beach.position.set(centerX, -0.018, beachZ);
  beach.receiveShadow = true;
  geometries.push(beachGeometry); materials.push(beachMaterial); add(beach);

  const waterGeometry = new THREE.PlaneGeometry(coastWidth, 42);
  const waterMaterial = new THREE.MeshStandardMaterial({ color: 0x648f8a, roughness: 0.3, metalness: 0.03, side: THREE.DoubleSide });
  const water = new THREE.Mesh(waterGeometry, waterMaterial);
  water.name = "Fathom rate coast water";
  water.rotation.x = -Math.PI / 2;
  water.position.set(centerX, -0.022, waterZ);
  water.receiveShadow = true;
  geometries.push(waterGeometry); materials.push(waterMaterial); add(water);

  const buildingGeometry = new THREE.BoxGeometry(1, 1, 1);
  const skylineMaterial = new THREE.MeshStandardMaterial({ color: 0xa9b7ae, roughness: 1, transparent: true, opacity: 0.82, depthWrite: false });
  const skyline = new THREE.InstancedMesh(buildingGeometry, skylineMaterial, 22);
  skyline.name = "Fathom rate coast skyline";
  skyline.userData.fathomBuildingCount = 22;
  skyline.userData.fathomSkylineDistanceM = 1_800;
  const seed = seededRandom("fathom-singapore-rate-skyline-v1");
  const transform = new THREE.Object3D();
  const skylineWidth = Math.max(560, coastWidth * 2.4);
  for (let index = 0; index < 22; index++) {
    const height = index === 10 ? 188 : index === 11 ? 205 : index === 12 ? 176 : 24 + seed() * 66;
    const depth = 13 + seed() * 14;
    transform.position.set(centerX - skylineWidth * 0.48 + index * skylineWidth * 0.96 / 21, height / 2, waterZ + 1_750 + seed() * 100);
    transform.scale.set(12 + seed() * 11, height, depth);
    transform.updateMatrix(); skyline.setMatrixAt(index, transform.matrix);
  }
  skyline.instanceMatrix.needsUpdate = true;
  skyline.receiveShadow = true;
  geometries.push(buildingGeometry); materials.push(skylineMaterial); add(skyline);
}

function addShareCube(add: (object: THREE.Object3D) => THREE.Object3D, geometries: THREE.BufferGeometry[], materials: THREE.Material[], edgeM: number) {
  const group = new THREE.Group(); group.name = "share volume cube"; group.userData.fathomShareCubeEdgeM = edgeM;
  const geometry = new THREE.BoxGeometry(edgeM, edgeM, edgeM);
  const plasticTexture = makeWadeAlbedoTexture(0x82998d, true, false, 1024);
  plasticTexture.wrapS = THREE.RepeatWrapping; plasticTexture.wrapT = THREE.RepeatWrapping;
  plasticTexture.repeat.set(Math.max(1, edgeM / 18), Math.max(1, edgeM / 18));
  plasticTexture.needsUpdate = true;
  const material = new THREE.MeshStandardMaterial({ color: 0xffffff, map: plasticTexture, roughness: 0.58, metalness: 0, side: THREE.DoubleSide });
  const cube = new THREE.Mesh(geometry, material); cube.position.set(edgeM / 2, edgeM / 2, edgeM / 2); cube.name = "217 m volume-equivalent cube";
  const edgeGeometry = new THREE.EdgesGeometry(geometry);
  const edgeMaterial = new THREE.LineBasicMaterial({ color: 0xe4f0e7, transparent: true, opacity: 0.88, depthTest: true });
  const edges = new THREE.LineSegments(edgeGeometry, edgeMaterial); edges.position.copy(cube.position); edges.renderOrder = 2;
  group.add(cube, edges); group.position.set(2, 0, 2);
  geometries.push(geometry, edgeGeometry); materials.push(material, edgeMaterial); add(group);
}

function balancedGrid(count: number): [number, number, number] {
  const limit = Math.ceil(Math.cbrt(count)) + 3;
  let best: [number, number, number] = [limit, limit, Math.ceil(count / (limit * limit))];
  let bestScore = Number.POSITIVE_INFINITY;
  for (let x = 1; x <= limit; x++) for (let z = 1; z <= limit; z++) {
    const y = Math.ceil(count / (x * z));
    if (y > limit) continue;
    const dimensions = [x, y, z];
    const ratio = Math.max(...dimensions) / Math.min(...dimensions);
    const unused = (x * y * z - count) / count;
    const score = ratio + unused * 0.035;
    if (score < bestScore) { best = [x, y, z]; bestScore = score; }
  }
  return best;
}

function addMilestones(spec: WorldSpec, add: (object: THREE.Object3D) => THREE.Object3D, geometries: THREE.BufferGeometry[], materials: THREE.Material[], laneOffset: number, halfWidth: number) {
  for (const milestone of spec.walk.milestones) {
    const x = milestone.atMetres;
    if (x <= 0 || x >= spec.encoding.layout.pathLengthM) continue;
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.1, 0.12), new THREE.MeshStandardMaterial({ color: palette.accent }));
    geometries.push(post.geometry); materials.push(post.material as THREE.Material);
    post.position.set(x, 1.05, laneOffset - halfWidth - 0.7); add(post);
  }
}

function addReferences(spec: WorldSpec, add: (object: THREE.Object3D) => THREE.Object3D, geometries: THREE.BufferGeometry[], materials: THREE.Material[], path: number, halfWidth: number, laneOffset: number) {
  if (!spec.encoding.referenceObjects.includes("human")) return;
  const human = REFERENCE_OBJECTS.human;
  const figureGeo = makePersonGeometry().scale(1, human.h / 1.463, 1);
  const figureMat = new THREE.MeshStandardMaterial({ color: 0x353f3b });
  geometries.push(figureGeo); materials.push(figureMat);
  const figures = new THREE.InstancedMesh(figureGeo, figureMat, 4);
  const figure = new THREE.Object3D(); let index = 0;
  const inset = Math.min(4, path / 3);
  for (const x of [inset, Math.max(inset, path - inset)]) for (const side of [-1, 1]) {
    figure.position.set(x, human.h / 2, laneOffset + side * (halfWidth + Math.max(1.2, human.w))); figure.updateMatrix(); figures.setMatrixAt(index++, figure.matrix);
  }
  figures.count = index; figures.instanceMatrix.needsUpdate = true;
  assertInstancedCapacity(figures);
  add(figures);
}

function addReferenceAnchors(spec: WorldSpec, add: (object: THREE.Object3D) => THREE.Object3D, geometries: THREE.BufferGeometry[], materials: THREE.Material[], path: number, halfWidth: number, laneOffset: number) {
  for (const kind of spec.encoding.referenceObjects) {
    if (kind === "human") continue;
    const dimensions = REFERENCE_OBJECTS[kind];
    const x = Math.min(12, path / 2);
    const z = laneOffset + halfWidth + dimensions.w / 2 + 2.5;
    const color = kind === "olympic_pool" ? 0x82b9bd : kind === "football_pitch" || kind === "basketball_court" ? 0x91b398 : 0x87938d;
    if (kind === "football_pitch" || kind === "basketball_court" || kind === "olympic_pool") {
      const surfaceGeometry = new THREE.PlaneGeometry(dimensions.d, dimensions.w);
      const surfaceMaterial = new THREE.MeshStandardMaterial({ color, roughness: 0.92, side: THREE.DoubleSide });
      const surface = new THREE.Mesh(surfaceGeometry, surfaceMaterial);
      surface.rotation.x = -Math.PI / 2; surface.position.set(x, 0.015, z);
      geometries.push(surfaceGeometry); materials.push(surfaceMaterial); add(surface);
      const linePoints = [
        new THREE.Vector3(-dimensions.d / 2, -dimensions.w / 2, 0), new THREE.Vector3(dimensions.d / 2, -dimensions.w / 2, 0),
        new THREE.Vector3(dimensions.d / 2, -dimensions.w / 2, 0), new THREE.Vector3(dimensions.d / 2, dimensions.w / 2, 0),
        new THREE.Vector3(dimensions.d / 2, dimensions.w / 2, 0), new THREE.Vector3(-dimensions.d / 2, dimensions.w / 2, 0),
        new THREE.Vector3(-dimensions.d / 2, dimensions.w / 2, 0), new THREE.Vector3(-dimensions.d / 2, -dimensions.w / 2, 0)
      ];
      const outlineGeometry = new THREE.BufferGeometry().setFromPoints(linePoints);
      const outlineMaterial = new THREE.LineBasicMaterial({ color: 0xf3f0df });
      const outline = new THREE.LineSegments(outlineGeometry, outlineMaterial);
      outline.rotation.x = -Math.PI / 2; outline.position.set(x, 0.04, z);
      geometries.push(outlineGeometry); materials.push(outlineMaterial); add(outline);
      continue;
    }
    const geometry = new THREE.BoxGeometry(dimensions.d, dimensions.h, dimensions.w);
    const material = new THREE.MeshStandardMaterial({ color, roughness: 0.9 });
    const anchor = new THREE.Mesh(geometry, material);
    anchor.position.set(x, dimensions.h / 2, z);
    geometries.push(geometry); materials.push(material); add(anchor);
  }
}

function validateReferenceCoverage(spec: WorldSpec, halfWidth: number) {
  if (!spec.encoding.referenceObjects.includes("human")) throw new Error("A human reference object must be present in frame throughout the walk.");
  if (halfWidth > 15) throw new Error("Reference objects cannot stay within 15 m across this lane width.");
}

function makeGroundTexture(path: number, laneWidth: number) {
  const size = 128;
  const pixels = new Uint8Array(size * size * 4);
  let state = 0x6d2b79f5;
  const random = () => { state = Math.imul(state ^ (state >>> 15), state | 1); state ^= state + Math.imul(state ^ (state >>> 7), state | 61); return ((state ^ (state >>> 14)) >>> 0) / 4294967296; };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const index = (y * size + x) * 4;
    const grain = Math.round(208 + random() * 25);
    const value = grain + Math.round(Math.sin(x * 0.19 + y * 0.07) * 1.4);
    pixels[index] = value; pixels[index + 1] = value; pixels[index + 2] = value - 2; pixels[index + 3] = 255;
  }
  const texture = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat);
  texture.wrapS = THREE.RepeatWrapping; texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(Math.max(1, path / 12), Math.max(1, laneWidth / 12));
  texture.colorSpace = THREE.SRGBColorSpace; texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter; texture.generateMipmaps = true; texture.needsUpdate = true;
  return texture;
}

function makeShadowCascades(add: (object: THREE.Object3D) => THREE.Object3D, _geometries: THREE.BufferGeometry[], _materials: THREE.Material[]) {
  const cascades: { light: THREE.DirectionalLight; target: THREE.Object3D }[] = [];
  const bands = [
    { extent: 18, far: 90, resolution: 1024, intensity: 0.9 },
    { extent: 72, far: 320, resolution: 768, intensity: 0.24 },
    { extent: 280, far: 1200, resolution: 512, intensity: 0.08 }
  ];
  for (const [index, band] of bands.entries()) {
    const light = new THREE.DirectionalLight(0xffefd9, band.intensity);
    light.name = `Fathom shadow cascade ${index + 1}`;
    light.castShadow = true;
    light.shadow.mapSize.set(band.resolution, band.resolution);
    light.shadow.camera.left = -band.extent;
    light.shadow.camera.right = band.extent;
    light.shadow.camera.top = band.extent;
    light.shadow.camera.bottom = -band.extent;
    light.shadow.camera.near = 0.1;
    light.shadow.camera.far = band.far;
    light.shadow.camera.updateProjectionMatrix();
    light.shadow.bias = -0.00035;
    light.shadow.normalBias = 0.035;
    light.shadow.radius = index === 0 ? 3 : 5;
    const target = new THREE.Object3D();
    target.name = `Fathom shadow cascade target ${index + 1}`;
    light.target = target;
    add(target); add(light);
    cascades.push({ light, target });
  }
  return cascades;
}

function makeContactShadow(geometries: THREE.BufferGeometry[], materials: THREE.Material[]) {
  const size = 64; const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const distance = Math.hypot((x + 0.5 - size / 2) / (size / 2), (y + 0.5 - size / 2) / (size / 2));
    const index = (y * size + x) * 4;
    pixels[index] = 20; pixels[index + 1] = 24; pixels[index + 2] = 20;
    pixels[index + 3] = Math.round(74 * Math.pow(Math.max(0, 1 - distance), 2.2));
  }
  const texture = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat);
  texture.magFilter = THREE.LinearFilter; texture.minFilter = THREE.LinearFilter; texture.needsUpdate = true;
  const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 });
  material.name = "fathom-contact-occlusion";
  const geometry = new THREE.PlaneGeometry(1.9, 1.9);
  const shadow = new THREE.Mesh(geometry, material);
  shadow.name = "Fathom avatar contact occlusion";
  shadow.rotation.x = -Math.PI / 2;
  shadow.renderOrder = 1;
  shadow.userData.fathomAo = true;
  geometries.push(geometry); materials.push(material);
  return shadow;
}

function addHorizonBlocks(add: (object: THREE.Object3D) => THREE.Object3D, geometries: THREE.BufferGeometry[], materials: THREE.Material[], path: number, laneOffset: number, horizonColor: number, environmentId: WorldSpec["encoding"]["embodiment"]["environmentId"], horizonDistance: number) {
  if (environmentId === "canyon_rim") {
    addRidgeLayers(add, geometries, materials, path, laneOffset, horizonDistance, [0xb6815d, 0x9d684d, 0xc79a70], "Canyon rim ridge");
    return;
  }
  if (environmentId === "global_neutral") {
    addRidgeLayers(add, geometries, materials, path, laneOffset, horizonDistance, [0xaab7a7, 0x93a391, 0xb9c2ae], "Global soft hill");
    return;
  }
  if (environmentId === "singapore_coast" || environmentId === "open_ocean") {
    addCoastalBands(add, geometries, materials, path, laneOffset, horizonDistance, environmentId === "singapore_coast" ? 0x648f8a : 0x4c8b94);
  }
  if (environmentId === "singapore_coast") return;
  const geometry = new THREE.DodecahedronGeometry(1, 0);
  const material = new THREE.MeshStandardMaterial({ color: horizonColor, roughness: 1, flatShading: true });
  const count = Math.ceil(path / 24) * 2;
  const blocks = new THREE.InstancedMesh(geometry, material, count);
  const shape = new THREE.Object3D(); let index = 0;
  for (let side = -1; side <= 1; side += 2) for (let x = 10; x < path + 10; x += 24) {
    const seed = (Math.floor(x / 24) * 7919 + (side > 0 ? 17 : 31)) >>> 0;
    const height = 9 + seed % 14;
    shape.position.set(x, height * 0.34, laneOffset + side * (horizonDistance + 120));
    shape.scale.set(18 + seed % 9, height, 10 + seed % 7);
    shape.updateMatrix(); blocks.setMatrixAt(index++, shape.matrix);
  }
  blocks.count = index; blocks.instanceMatrix.needsUpdate = true;
  assertInstancedCapacity(blocks);
  geometries.push(geometry); materials.push(material); add(blocks);
}

function addCoastalBands(add: (object: THREE.Object3D) => THREE.Object3D, geometries: THREE.BufferGeometry[], materials: THREE.Material[], path: number, laneOffset: number, horizonDistance: number, waterColor: number) {
  for (const side of [-1, 1]) {
    const waterGeometry = new THREE.PlaneGeometry(Math.max(120, path + 240), 128);
    const waterMaterial = new THREE.MeshStandardMaterial({ color: waterColor, roughness: 0.27, metalness: 0.04, transparent: true, opacity: 0.88, side: THREE.DoubleSide });
    const water = new THREE.Mesh(waterGeometry, waterMaterial);
    water.name = "Fathom coast water band";
    water.rotation.x = -Math.PI / 2;
    water.position.set(path / 2, -0.03, laneOffset + side * (horizonDistance - 76));
    water.receiveShadow = true;
    geometries.push(waterGeometry); materials.push(waterMaterial); add(water);
  }
}

function addRidgeLayers(add: (object: THREE.Object3D) => THREE.Object3D, geometries: THREE.BufferGeometry[], materials: THREE.Material[], path: number, laneOffset: number, horizonDistance: number, colors: number[], name: string) {
  for (let layer = colors.length - 1; layer >= 0; layer--) {
    const geometry = makeRidgeGeometry(path + 300, 42 + layer * 15, layer * 37 + 11);
    const material = new THREE.MeshStandardMaterial({ color: colors[layer]!, roughness: 1, flatShading: true, side: THREE.DoubleSide });
    const ridge = new THREE.Mesh(geometry, material);
    ridge.name = `${name} layer ${layer + 1}`;
    ridge.position.set(-150, 0, laneOffset + (layer % 2 ? -1 : 1) * (horizonDistance + layer * 54));
    ridge.receiveShadow = true;
    geometries.push(geometry); materials.push(material); add(ridge);
    const bands: number[] = [];
    for (let y = 8; y < 42 + layer * 15; y += 8) {
      for (let x = 0; x < path + 300; x += 12) {
        bands.push(x - 150, y + Math.sin(x * 0.017 + layer) * 1.4, 0.04, x + 12 - 150, y + Math.sin((x + 12) * 0.017 + layer) * 1.4, 0.04);
      }
    }
    const strata = new THREE.BufferGeometry(); strata.setAttribute("position", new THREE.Float32BufferAttribute(bands, 3));
    const strataMaterial = new THREE.LineBasicMaterial({ color: layer === 1 ? 0x73553f : 0xe0b78a, transparent: true, opacity: 0.34 });
    const details = new THREE.LineSegments(strata, strataMaterial); details.name = `${name} strata lines`;
    details.position.set(0, 0, ridge.position.z);
    geometries.push(strata); materials.push(strataMaterial); add(details);
  }
}

function makeRidgeGeometry(width: number, maxHeight: number, seed: number) {
  const shape = new THREE.Shape();
  const points = 36;
  shape.moveTo(0, 0); shape.lineTo(0, 16 + seed % 11);
  for (let index = 1; index <= points; index++) {
    const x = width * index / points;
    const wave = Math.sin(index * 1.71 + seed) * 0.21 + Math.sin(index * 0.49 + seed * 0.7) * 0.18;
    const peak = maxHeight * (0.68 + wave) + ((index * 17 + seed) % 15);
    shape.lineTo(x, Math.max(20, peak));
  }
  shape.lineTo(width, 0); shape.closePath();
  return new THREE.ShapeGeometry(shape, 2);
}

function addLine(add: (object: THREE.Object3D) => THREE.Object3D, geometries: THREE.BufferGeometry[], materials: THREE.Material[], x: number, length: number, z: number, width: number, color: number, thickness: number) {
  const geometry = new THREE.BoxGeometry(length, thickness, 0.06);
  const material = new THREE.MeshBasicMaterial({ color });
  const mesh = new THREE.Mesh(geometry, material);
  geometries.push(geometry); materials.push(material);
  mesh.position.set(x + length / 2, thickness / 2, z + width);
  add(mesh);
}

function makeSign(text: string, label: string, path: number, halfWidth: number, laneOffset: number) {
  const canvas = document.createElement("canvas"); canvas.width = 1024; canvas.height = 384;
  const context = canvas.getContext("2d");
  if (context) {
    context.fillStyle = "#f2f0e9"; context.fillRect(0, 0, 1024, 384);
    context.fillStyle = "#252a29"; context.font = "600 34px sans-serif"; context.fillText(label, 42, 62);
    context.font = "500 40px sans-serif";
    const words = text.split(/\s+/); let row = ""; let y = 132;
    for (const word of words) { const test = `${row} ${word}`.trim(); if (context.measureText(test).width > 940 && row) { context.fillText(row, 42, y); row = word; y += 55; if (y > 330) break; } else row = test; }
    if (row && y <= 330) context.fillText(row, 42, y);
  }
  const texture = new THREE.CanvasTexture(canvas);
  const material = new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide });
  const geometry = new THREE.PlaneGeometry(3.3, 1.25);
  const sign = new THREE.Mesh(geometry, material);
  sign.position.set(Math.min(5, path * 0.25), 2, laneOffset - halfWidth - 1.8);
  sign.rotation.y = -0.08;
  return sign;
}
