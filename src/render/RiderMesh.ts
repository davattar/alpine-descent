import * as THREE from 'three';
import type { RiderState } from '../core/types';

const THIGH_LEN = 0.42;
const CALF_LEN = 0.41;
const BOOT_SOLE_OFFSET = 0.04;

/**
 * Fully articulated procedural alpine rider (two-segment legs & arms,
 * independent snowplow skis, yaw-kicking snowboard deck, geometric knee flexion
 * keeping boots planted firmly on bindings, airborne pose & stumble recovery).
 */
export class RiderMesh {
  readonly root = new THREE.Group();
  readonly headAnchor = new THREE.Object3D();

  private readonly bodyPivot = new THREE.Group();
  private readonly hips = new THREE.Group();
  private readonly torso = new THREE.Group();
  private readonly head = new THREE.Group();

  private readonly leftThigh = new THREE.Group();
  private readonly leftKnee = new THREE.Group();
  private readonly rightThigh = new THREE.Group();
  private readonly rightKnee = new THREE.Group();

  private readonly leftUpperArm = new THREE.Group();
  private readonly leftElbow = new THREE.Group();
  private readonly rightUpperArm = new THREE.Group();
  private readonly rightElbow = new THREE.Group();

  private readonly skiGroup = new THREE.Group();
  private readonly leftSkiPivot = new THREE.Group();
  private readonly rightSkiPivot = new THREE.Group();
  private readonly boardGroup = new THREE.Group();

  private readonly leftPole: THREE.Mesh;
  private readonly rightPole: THREE.Mesh;

  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpUp = new THREE.Vector3(0, 1, 0);
  private readonly tmpPitchNormal = new THREE.Vector3();
  private stumbleClock = 0;

  constructor() {
    const jacketMat = new THREE.MeshStandardMaterial({
      color: '#d94225',
      roughness: 0.56,
      metalness: 0.05,
    });
    const jacketAccentMat = new THREE.MeshStandardMaterial({
      color: '#f2f5f9',
      roughness: 0.52,
      metalness: 0.04,
    });
    const pantsMat = new THREE.MeshStandardMaterial({
      color: '#1e2530',
      roughness: 0.72,
      metalness: 0.05,
    });
    const gloveMat = new THREE.MeshStandardMaterial({
      color: '#151a22',
      roughness: 0.62,
      metalness: 0.1,
    });
    const helmetMat = new THREE.MeshStandardMaterial({
      color: '#f4f7fb',
      roughness: 0.28,
      metalness: 0.12,
    });
    const goggleMat = new THREE.MeshStandardMaterial({
      color: '#e59a24',
      roughness: 0.12,
      metalness: 0.85,
      emissive: '#3a2204',
      emissiveIntensity: 0.3,
    });
    const gearMat = new THREE.MeshStandardMaterial({
      color: '#1c2430',
      roughness: 0.34,
      metalness: 0.45,
    });
    const boardAccentMat = new THREE.MeshStandardMaterial({
      color: '#1f8ea6',
      roughness: 0.32,
      metalness: 0.35,
    });
    const poleMat = new THREE.MeshStandardMaterial({
      color: '#9aa5b5',
      roughness: 0.3,
      metalness: 0.8,
    });

    this.root.add(this.bodyPivot);
    this.bodyPivot.add(this.hips);

    // Pelvis seals waist transition cleanly
    const pelvis = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.17, 0.23), pantsMat);
    pelvis.position.set(0, 0.02, 0);
    this.hips.add(pelvis);

    // Two-segment articulated legs (thigh -> knee -> calf + boot)
    const thighGeo = new THREE.CapsuleGeometry(0.082, 0.28, 6, 10);
    const calfGeo = new THREE.CapsuleGeometry(0.072, 0.26, 6, 10);
    const bootGeo = new THREE.BoxGeometry(0.13, 0.13, 0.27);

    this.buildLeg(this.leftThigh, this.leftKnee, thighGeo, calfGeo, bootGeo, pantsMat, gloveMat);
    this.buildLeg(this.rightThigh, this.rightKnee, thighGeo, calfGeo, bootGeo, pantsMat, gloveMat);
    this.leftThigh.position.set(-0.15, -0.02, 0);
    this.rightThigh.position.set(0.15, -0.02, 0);
    this.hips.add(this.leftThigh, this.rightThigh);

    // Torso
    this.torso.position.set(0, 0.04, 0);
    const chest = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.56, 0.26), jacketMat);
    chest.position.set(0, 0.30, 0);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.43, 0.10, 0.27), jacketAccentMat);
    stripe.position.set(0, 0.39, 0);
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.1, 10), pantsMat);
    collar.position.set(0, 0.60, 0);
    const backpack = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.38, 0.13), pantsMat);
    backpack.position.set(0, 0.32, 0.17);
    this.torso.add(chest, stripe, collar, backpack);
    this.hips.add(this.torso);

    // Head + helmet + goggles
    this.head.position.set(0, 0.72, -0.02);
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.15, 14, 12), helmetMat);
    const goggles = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.085, 0.12), goggleMat);
    goggles.position.set(0, 0.01, -0.11);
    this.head.add(helmet, goggles);
    this.headAnchor.position.set(0, 0.09, -0.13);
    this.head.add(this.headAnchor);
    this.torso.add(this.head);

    // Two-segment articulated arms (upper arm -> elbow -> forearm + glove + pole)
    const upperArmGeo = new THREE.CapsuleGeometry(0.062, 0.19, 5, 8);
    const forearmGeo = new THREE.CapsuleGeometry(0.054, 0.19, 5, 8);
    const gloveGeo = new THREE.SphereGeometry(0.056, 8, 8);
    const poleGeo = new THREE.CylinderGeometry(0.009, 0.007, 1.08, 6);

    this.leftPole = this.buildArm(
      this.leftUpperArm,
      this.leftElbow,
      upperArmGeo,
      forearmGeo,
      gloveGeo,
      poleGeo,
      jacketMat,
      gloveMat,
      poleMat,
      -0.02,
    );
    this.rightPole = this.buildArm(
      this.rightUpperArm,
      this.rightElbow,
      upperArmGeo,
      forearmGeo,
      gloveGeo,
      poleGeo,
      jacketMat,
      gloveMat,
      poleMat,
      0.02,
    );
    this.leftUpperArm.position.set(-0.26, 0.50, 0);
    this.rightUpperArm.position.set(0.26, 0.50, 0);
    this.torso.add(this.leftUpperArm, this.rightUpperArm);

    // Independent left/right ski pivots (supports snowplow V & crisp edge rolling)
    const skiBladeGeo = new THREE.BoxGeometry(0.11, 0.025, 1.72);
    const skiTipGeo = new THREE.BoxGeometry(0.11, 0.025, 0.24);
    for (const [pivot, offsetX] of [
      [this.leftSkiPivot, -0.16],
      [this.rightSkiPivot, 0.16],
    ] as const) {
      pivot.position.set(offsetX, 0.02, 0);
      const blade = new THREE.Mesh(skiBladeGeo, gearMat);
      const tip = new THREE.Mesh(skiTipGeo, jacketMat);
      tip.position.set(0, 0.045, -0.93);
      tip.rotation.x = 0.38;
      pivot.add(blade, tip);
      this.skiGroup.add(pivot);
    }
    this.bodyPivot.add(this.skiGroup);

    // Twin-tip snowboard deck
    const deck = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.03, 1.56), gearMat);
    deck.position.set(0, 0.02, 0);
    const deckStripe = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.034, 1.2), boardAccentMat);
    deckStripe.position.set(0, 0.022, 0);
    const nose = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.03, 0.24), boardAccentMat);
    nose.position.set(0, 0.06, -0.84);
    nose.rotation.x = 0.36;
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.03, 0.22), boardAccentMat);
    tail.position.set(0, 0.056, 0.83);
    tail.rotation.x = -0.34;
    this.boardGroup.add(deck, deckStripe, nose, tail);
    this.boardGroup.visible = false;
    this.bodyPivot.add(this.boardGroup);

    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = false;
      }
    });
  }

  private buildLeg(
    thigh: THREE.Group,
    knee: THREE.Group,
    thighGeo: THREE.BufferGeometry,
    calfGeo: THREE.BufferGeometry,
    bootGeo: THREE.BufferGeometry,
    pantsMat: THREE.Material,
    bootMat: THREE.Material,
  ): void {
    const thighMesh = new THREE.Mesh(thighGeo, pantsMat);
    thighMesh.position.set(0, -THIGH_LEN * 0.5, 0);
    knee.position.set(0, -THIGH_LEN, 0);

    const calfMesh = new THREE.Mesh(calfGeo, pantsMat);
    calfMesh.position.set(0, -CALF_LEN * 0.5, 0);
    const boot = new THREE.Mesh(bootGeo, bootMat);
    boot.position.set(0, -CALF_LEN + 0.03, -0.045);

    knee.add(calfMesh, boot);
    thigh.add(thighMesh, knee);
  }

  private buildArm(
    upper: THREE.Group,
    elbow: THREE.Group,
    upperGeo: THREE.BufferGeometry,
    foreGeo: THREE.BufferGeometry,
    gloveGeo: THREE.BufferGeometry,
    poleGeo: THREE.BufferGeometry,
    jacketMat: THREE.Material,
    gloveMat: THREE.Material,
    poleMat: THREE.Material,
    poleOffsetX: number,
  ): THREE.Mesh {
    const upperMesh = new THREE.Mesh(upperGeo, jacketMat);
    upperMesh.position.set(0, -0.14, 0);
    elbow.position.set(0, -0.27, 0);

    const foreMesh = new THREE.Mesh(foreGeo, jacketMat);
    foreMesh.position.set(0, -0.13, 0);
    const hand = new THREE.Mesh(gloveGeo, gloveMat);
    hand.position.set(0, -0.26, 0);

    const pole = new THREE.Mesh(poleGeo, poleMat);
    pole.position.set(poleOffsetX, -0.19, 0.42);
    pole.rotation.x = 1.25;

    elbow.add(foreMesh, hand, pole);
    upper.add(upperMesh, elbow);
    return pole;
  }

  sync(state: RiderState, terrainNormal: THREE.Vector3, dt: number): void {
    const isSki = state.mode === 'ski';
    this.skiGroup.visible = isSki;
    this.boardGroup.visible = !isSki;
    this.leftPole.visible = isSki;
    this.rightPole.visible = isSki;

    if (state.stumbleIntensity > 0.01) {
      this.stumbleClock += dt * 13.5;
    } else {
      this.stumbleClock = 0;
    }

    this.root.position.copy(state.position);
    this.tmpPitchNormal.copy(state.grounded ? terrainNormal : this.tmpUp);
    this.tmpQuat.setFromUnitVectors(this.tmpUp, this.tmpPitchNormal);
    this.root.quaternion.copy(this.tmpQuat);

    // Base facing -Z: yaw = -state.heading + transverse skid kick + airborne twist
    const stumbleWobble = Math.sin(this.stumbleClock) * state.stumbleIntensity;
    this.bodyPivot.rotation.set(
      state.grounded ? 0 : state.airPitch * 0.65,
      -state.heading - state.boardYawSlip - state.airYawOffset,
      -state.edgeAngle * 0.58 + stumbleWobble * 0.28,
    );

    // Geometric knee flexion driven by landing shock, G-force & schuss tuck
    const tuck = Math.max(0, state.pitchLean);
    const baseBend = state.grounded
      ? 0.22 + tuck * 0.48 + state.compression * 0.65 + Math.abs(state.edgeAngle) * 0.14
      : 0.48;
    const clampedBend = Math.min(1.05, baseBend);

    // Compute exact hip height so boots stay planted on skis/board at all knee bends
    const legHeight = THIGH_LEN * Math.cos(clampedBend) + CALF_LEN * Math.cos(clampedBend * 0.9);
    this.hips.position.y = Math.max(0.42, legHeight + BOOT_SOLE_OFFSET);

    // Slight forward torso lean & alpine counter-angulation
    this.torso.rotation.x =
      -0.16 - tuck * 0.56 - state.compression * 0.26 + (state.pitchLean < 0 ? 0.26 : 0) + stumbleWobble * 0.16;

    if (isSki) {
      // Independent ski snowplow V + edge roll (tips approach cleanly without crossing)
      const plowAngle = state.snowplowFactor * 0.18;
      const footOffset = 0.15 + state.snowplowFactor * 0.11;
      const hipOffset = 0.14;
      this.leftSkiPivot.position.set(-footOffset, 0.02, 0);
      this.rightSkiPivot.position.set(footOffset, 0.02, 0);
      this.leftSkiPivot.rotation.set(0, -plowAngle, -state.edgeAngle * 0.26);
      this.rightSkiPivot.rotation.set(0, plowAngle, -state.edgeAngle * 0.26);

      // Inside leg flexes slightly deeper during carving turns
      const leftBend = clampedBend + Math.max(0, -state.edgeAngle) * 0.18;
      const rightBend = clampedBend + Math.max(0, state.edgeAngle) * 0.18;

      this.hips.rotation.y = 0;
      this.torso.rotation.y = -state.edgeAngle * 0.22;
      this.torso.rotation.z = state.edgeAngle * 0.22 + stumbleWobble * 0.18;

      // Thighs stay firmly socketed in pelvis; gentle abduction flares boots outward
      const abduction = state.snowplowFactor * 0.16;
      this.leftThigh.position.set(-hipOffset, -0.02, 0);
      this.rightThigh.position.set(hipOffset, -0.02, 0);
      this.leftThigh.rotation.set(-leftBend, -plowAngle * 0.55, -abduction);
      this.leftKnee.rotation.set(leftBend * 1.85, 0, abduction * 0.65);
      this.rightThigh.rotation.set(-rightBend, plowAngle * 0.55, abduction);
      this.rightKnee.rotation.set(rightBend * 1.85, 0, -abduction * 0.65);

      // Arms balanced forward, elbows tucked in schuss or wide during jumps/stumbles
      const spread = state.grounded ? 0.28 + state.stumbleIntensity * 0.55 : 0.72;
      this.leftUpperArm.rotation.set(
        -0.48 - tuck * 0.5 + stumbleWobble * 0.38,
        0.18,
        spread + Math.max(0, -state.edgeAngle) * 0.26,
      );
      this.rightUpperArm.rotation.set(
        -0.48 - tuck * 0.5 - stumbleWobble * 0.38,
        -0.18,
        -spread - Math.max(0, state.edgeAngle) * 0.26,
      );
      this.leftElbow.rotation.set(-0.62 - tuck * 0.45, 0, 0);
      this.rightElbow.rotation.set(-0.62 - tuck * 0.45, 0, 0);
    } else {
      // Snowboard: sideways stance with both boots planted along deck centerline
      this.boardGroup.rotation.set(0, 0, -state.edgeAngle * 0.24);
      this.hips.rotation.y = 0;
      this.torso.rotation.y = 0.86 - state.edgeAngle * 0.26;
      this.torso.rotation.z = state.edgeAngle * 0.14 + stumbleWobble * 0.22;

      this.leftThigh.position.set(0, -0.02, -0.27);
      this.rightThigh.position.set(0, -0.02, 0.27);
      this.leftThigh.rotation.set(-clampedBend, 1.25, 0);
      this.leftKnee.rotation.set(clampedBend * 1.82, 0, 0);
      this.rightThigh.rotation.set(-clampedBend, 1.38, 0);
      this.rightKnee.rotation.set(clampedBend * 1.82, 0, 0);

      const spread = state.grounded ? 0.68 + state.stumbleIntensity * 0.35 : 0.92;
      this.leftUpperArm.rotation.set(
        -0.18 + stumbleWobble * 0.42,
        0.18,
        spread + state.edgeAngle * 0.24,
      );
      this.rightUpperArm.rotation.set(
        -0.14 - stumbleWobble * 0.42,
        -0.18,
        -spread + state.edgeAngle * 0.24,
      );
      this.leftElbow.rotation.set(-0.32, 0, 0);
      this.rightElbow.rotation.set(-0.32, 0, 0);
    }

    // Keep head eyes locked downhill through turns
    this.head.rotation.y = isSki ? state.edgeAngle * 0.18 : -0.82;
    this.head.rotation.x = 0.12 + tuck * 0.35;
  }

  dispose(): void {
    this.root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        const mat = obj.material;
        if (Array.isArray(mat)) {
          mat.forEach((m) => m.dispose());
        } else {
          mat.dispose();
        }
      }
    });
  }
}
