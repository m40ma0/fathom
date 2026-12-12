import * as THREE from "three";
import { WALK_SPEED_MPS } from "@fathom/spec";

export type DirectionInput = { forward: number; strafe: number };
export class FixedSpeedLocomotion {
  private readonly speed = WALK_SPEED_MPS;
  update(position: THREE.Vector3, direction: DirectionInput, deltaSeconds: number, pathLengthM: number) {
    const delta = new THREE.Vector3(direction.forward, 0, direction.strafe);
    if (delta.lengthSq() > 0) {
      delta.normalize().multiplyScalar(this.speed * Math.max(0, deltaSeconds));
      position.add(delta);
      position.x = THREE.MathUtils.clamp(position.x, 0, pathLengthM);
    }
    return position;
  }
  get speedMps() { return this.speed; }
}
