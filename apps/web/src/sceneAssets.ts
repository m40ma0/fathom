import * as THREE from "three";
import type { WorldSpec } from "@fathom/spec";

type EnvironmentId = WorldSpec["encoding"]["embodiment"]["environmentId"];

const ASSET_ROOT = "/assets/polyhaven/";

/** Loads small, self-hosted CC0 lighting and surface maps. The scene stays usable if any file fails. */
export async function attachSceneAssets(scene: THREE.Scene, environmentId: EnvironmentId, mobileLow = false) {
  const { RGBELoader: HdrLoader } = await import("three/addons/loaders/RGBELoader.js");
  const hdr = await new HdrLoader().loadAsync(`${ASSET_ROOT}${environmentId === "canyon_rim" ? "qwantani_puresky_1k.hdr" : "cloud_layers_1k.hdr"}`);
  hdr.mapping = THREE.EquirectangularReflectionMapping;
  scene.environment = hdr;
  scene.environmentIntensity = 0.52;

  const textureLoader = new THREE.TextureLoader();
  const hasStrata = scene.userData.fathomMaterialKitId === "rock_strata";
  const materialSet = environmentId === "canyon_rim" || hasStrata ? "rock_ground" : "sand_01";
  const resolution = mobileLow ? "512" : "1k";
  const results = await Promise.allSettled([
    textureLoader.loadAsync(`${ASSET_ROOT}${materialSet}_diff_${resolution}.jpg`),
    textureLoader.loadAsync(`${ASSET_ROOT}${materialSet}_nor_gl_${resolution}.jpg`),
    textureLoader.loadAsync(`${ASSET_ROOT}${materialSet}_rough_${resolution}.jpg`)
  ]);
  const ready = results.filter((result): result is PromiseFulfilledResult<THREE.Texture> => result.status === "fulfilled").map((result) => result.value);
  if (ready.length !== 3) {
    ready.forEach((texture) => texture.dispose());
    return [hdr];
  }
  const [diffuse, normal, roughness] = ready as [THREE.Texture, THREE.Texture, THREE.Texture];
  diffuse.colorSpace = THREE.SRGBColorSpace;
  const owned: THREE.Texture[] = [hdr];
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const material = object.material as THREE.MeshStandardMaterial;
    if (!material || !["fathom-ground", "fathom-field-surface", "fathom-strata-surface"].includes(material.name)) return;
    const geometry = object.geometry as THREE.PlaneGeometry;
    const width = geometry.parameters?.width ?? 100;
    const depth = geometry.parameters?.height ?? 100;
    const repeat = new THREE.Vector2(Math.max(1, width / 7), Math.max(1, depth / 7));
    const setMap = (source: THREE.Texture) => {
      const texture = source.clone();
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.RepeatWrapping;
      texture.repeat.copy(repeat);
      texture.anisotropy = 4;
      texture.needsUpdate = true;
      owned.push(texture);
      return texture;
    };
    material.map = setMap(diffuse);
    material.normalMap = setMap(normal);
    material.roughnessMap = setMap(roughness);
    material.needsUpdate = true;
  });
  diffuse.dispose(); normal.dispose(); roughness.dispose();
  return owned;
}
