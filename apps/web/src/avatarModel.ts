import * as THREE from "three";
import type { AvatarLook } from "@fathom/renderer/avatar";

export async function attachImportedAvatars(scene: THREE.Scene, look: AvatarLook, active: () => boolean) {
  const [{ GLTFLoader }, { clone: cloneSkeleton }] = await Promise.all([
    import("three/addons/loaders/GLTFLoader.js"),
    import("three/addons/utils/SkeletonUtils.js")
  ]);
  const loader = new GLTFLoader();
  const [gltf, animationLibrary] = await Promise.all([
    loader.loadAsync("/assets/quaternius-human.glb"),
    loader.loadAsync("/assets/quaternius-walk-idle.glb").catch(() => undefined)
  ]);
  const template = gltf.scene;
  template.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(template);
  const sourceHeight = Math.max(0.1, bounds.max.y - bounds.min.y);
  const modelScale = look.heightM / sourceHeight;
  template.scale.setScalar(modelScale);
  template.position.y = -bounds.min.y * modelScale;
  template.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.frustumCulled = false;
    // Contact occlusion follows the feet; skinned meshes stay out of the
    // shadow-map pass because their mixed-width joint attributes are not
    // portable across WebGPU's WebGL compatibility backend.
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    const name = mesh.name.toLowerCase();
    if (name.includes("superhero") || name.includes("body")) {
      mesh.geometry = mesh.geometry.clone();
      const position = mesh.geometry.getAttribute("position");
      const colors = new Float32Array(position.count * 3);
      const skin = new THREE.Color(look.skinTone);
      const shirt = new THREE.Color(look.shirt);
      const trousers = new THREE.Color(look.trousers);
      const shoes = new THREE.Color(0x343638);
      for (let index = 0; index < position.count; index++) {
        const x = position.getX(index); const y = position.getY(index);
        const color = y < 0.15 ? shoes
          : Math.abs(x) > 0.39 && y < 1.1 ? skin
            : y < 0.84 ? trousers
              : y < 1.4 ? shirt
                : skin;
        colors[index * 3] = color.r; colors[index * 3 + 1] = color.g; colors[index * 3 + 2] = color.b;
      }
      mesh.geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    }
    const color = name.includes("eyebrow") || name.includes("hair") ? new THREE.Color(look.hair)
      : name.includes("eye") ? new THREE.Color(0xf1eee5)
        : new THREE.Color(0xffffff);
    const recolor = (material: THREE.Material) => {
      const next = material.clone();
      const withColor = next as THREE.Material & { color?: THREE.Color; roughness?: number; metalness?: number; map?: THREE.Texture | null; vertexColors?: boolean };
      withColor.color?.set(color);
      if (name.includes("superhero") || name.includes("body")) { withColor.color?.set(0xffffff); withColor.vertexColors = true; }
      if (withColor.roughness !== undefined) withColor.roughness = 0.88;
      if (withColor.metalness !== undefined) withColor.metalness = 0;
      if (withColor.map) withColor.map = null;
      return next;
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(recolor) : recolor(mesh.material);
  });

  const roots: THREE.Group[] = [];
  scene.traverse((object) => { if (object.name === "Fathom human scale reference") roots.push(object as THREE.Group); });
  if (!active() || roots.length === 0) {
    disposeTemplate(template);
    return { geometries: [], materials: [] };
  }

  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  template.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    geometries.add(mesh.geometry);
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) materials.add(material);
  });

  for (const root of roots) {
    if (!active()) break;
    const instance = cloneSkeleton(template) as THREE.Group;
    root.children.forEach((child) => { child.visible = false; });
    root.add(instance);
    animateImportedHumanoid(instance, animationLibrary?.animations);
    if (import.meta.env.DEV) {
      const debugWindow = window as Window & { __fathomAvatarDebug?: { hands: () => { left: number[]; right: number[]; shoulders: number[] } }[] };
      debugWindow.__fathomAvatarDebug ??= [];
      debugWindow.__fathomAvatarDebug.push({ hands: () => {
        instance.updateMatrixWorld(true);
        const hand = (name: string) => {
          const point = new THREE.Vector3(); instance.getObjectByName(name)?.getWorldPosition(point);
          return point.toArray();
        };
        const leftShoulder = hand("upperarm_l"); const rightShoulder = hand("upperarm_r");
        return { left: hand("hand_l"), right: hand("hand_r"), shoulders: [leftShoulder[1]!, rightShoulder[1]!] };
      } });
    }
  }
  // Crowd silhouettes are intentionally kept as the locally generated,
  // clothed everyday variants; the superhero base mesh is only for the avatar.
  return { geometries: [...geometries], materials: [...materials] };
}

function animateImportedHumanoid(root: THREE.Group, clips?: THREE.AnimationClip[]) {
  const bones = new Map<string, THREE.Bone>();
  root.traverse((object) => { if ((object as THREE.Bone).isBone) bones.set(object.name.toLowerCase(), object as THREE.Bone); });
  const idleClip = clips?.find((clip) => clip.name === "Idle_Loop");
  const walkClip = clips?.find((clip) => clip.name === "Walk_Loop");
  if (idleClip && walkClip) {
    const mixer = new THREE.AnimationMixer(root);
    const idle = mixer.clipAction(idleClip);
    const walk = mixer.clipAction(walkClip);
    idle.play();
    walk.enabled = false;
    walk.timeScale = walkClip.duration;
    let active: "idle" | "walk" = "idle";
    let lastUpdate = performance.now();
    root.userData.animate = (moving: boolean, _phase: number, depthM: number) => {
      const now = performance.now();
      const delta = Math.max(0, Math.min(0.1, (now - lastUpdate) / 1000));
      lastUpdate = now;
      const next = moving ? "walk" : "idle";
      if (next !== active) {
        const from = active === "walk" ? walk : idle;
        const to = next === "walk" ? walk : idle;
        to.reset(); to.enabled = true; to.play(); from.crossFadeTo(to, 0.18, true);
        active = next;
      }
      mixer.update(delta);
      if (depthM > 0) {
        bones.get("upperarm_l")?.rotateZ(-Math.min(0.24, depthM * 0.1));
        bones.get("upperarm_r")?.rotateZ(Math.min(0.24, depthM * 0.1));
      }
      root.updateMatrixWorld(true);
    };
    return;
  }

  animateProceduralFallback(root, bones);
}

function animateProceduralFallback(root: THREE.Group, bones: Map<string, THREE.Bone>) {
  const rest = new Map<string, THREE.Quaternion>();
  for (const [name, bone] of bones) rest.set(name, bone.quaternion.clone());
  const axisX = new THREE.Vector3(1, 0, 0);
  const axisZ = new THREE.Vector3(0, 0, 1);
  const pose = (name: string, radians: number, axis = axisX, secondary?: { radians: number; axis: THREE.Vector3 }) => {
    const bone = bones.get(name); const base = rest.get(name);
    if (!bone || !base) return;
    const rotation = new THREE.Quaternion().setFromAxisAngle(axis, radians);
    if (secondary) rotation.multiply(new THREE.Quaternion().setFromAxisAngle(secondary.axis, secondary.radians));
    bone.quaternion.copy(base).multiply(rotation);
  };
  root.userData.animate = (moving: boolean, phase: number, depthM: number, reducedMotion: boolean) => {
    if (!moving) phase = performance.now() * 0.00065;
    const swing = moving ? Math.sin(phase) * 0.34 : 0;
    pose("thigh_l", swing); pose("thigh_r", -swing);
    pose("calf_l", Math.max(0, -swing) * 0.48); pose("calf_r", Math.max(0, swing) * 0.48);
    const drop = 1.2 + Math.min(0.25, depthM * 0.14);
    pose("upperarm_l", -drop, axisZ, { radians: -swing * 0.64, axis: axisX });
    pose("upperarm_r", drop, axisZ, { radians: swing * 0.64, axis: axisX });
    pose("lowerarm_l", -0.2, axisZ); pose("lowerarm_r", 0.2, axisZ);
    const spine = bones.get("spine_03"); const base = rest.get("spine_03");
    if (spine && base) spine.quaternion.copy(base).multiply(new THREE.Quaternion().setFromAxisAngle(axisX, !reducedMotion && moving ? Math.sin(phase) * 0.018 : 0));
    root.updateMatrixWorld(true);
    root.traverse((object) => {
      const mesh = object as THREE.SkinnedMesh;
      if (mesh.isSkinnedMesh) mesh.skeleton.update();
    });
  };
}

function disposeTemplate(root: THREE.Object3D) {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) material.dispose();
  });
}
