import * as THREE from 'three';
import type { Fighter } from './fighter';

const down = new THREE.Vector3(0, -1, 0);
const smooth = (value: number, lo = 0, hi = 1) => THREE.MathUtils.smoothstep(value, lo, hi);
type PoseBone = { bone: THREE.Object3D; base: THREE.Quaternion; shown: THREE.Quaternion };

/** Keep clip samples separate from the displayed procedural pose. Three.js
 * can skip a property write when two successive clip samples are equal. */
export class PoseBlender {
  private bones: PoseBone[] = [];
  private initialized = false;
  private hips?: THREE.Object3D;
  private readonly hipSample = new THREE.Vector3();
  private readonly hipShown = new THREE.Vector3();
  private readonly position = new THREE.Vector3();
  private readonly rotation = new THREE.Quaternion();
  private readonly localDown = new THREE.Vector3();
  private readonly parentRotation = new THREE.Quaternion();
  private readonly cuffTarget = new THREE.Quaternion();

  restore(): void {
    if (!this.initialized) return;
    this.hips?.position.copy(this.hipSample);
    for (const { bone, base } of this.bones) bone.quaternion.copy(base);
  }

  reset(): void {
    this.restore();
    this.initialized = false;
  }

  sample(f: Fighter): void {
    if (!this.bones.length) {
      for (const bone of Object.values(f.rig.bones)) {
        if (bone && !bone.name.startsWith('Cuff')) {
          this.bones.push({ bone, base: new THREE.Quaternion(), shown: new THREE.Quaternion() });
        }
      }
    }
    this.hips = f.rig.bones.Hips;
    if (this.hips) this.hipSample.copy(this.hips.position);
    for (const { bone, base } of this.bones) base.copy(bone.quaternion);
  }

  display(f: Fighter, dt: number, contact: number): void {
    const { body, bones } = f.rig;
    const striking = f.state === 'attack' || f.state === 'heavy_attack' || !!f.rushStrike;
    const rate = striking ? 56 : f.state === 'hitstun' || f.state === 'grab_lunge' ? 38
      : f.state === 'idle' || f.state === 'win' ? 15 : 24;
    // Land on the exact contact pose even at low FPS and during hitstop.
    const blend = this.initialized ? 1 - Math.exp(-rate * dt) * (1 - contact) : 1;
    for (const { bone, shown } of this.bones) {
      shown.slerp(bone.quaternion, blend);
      bone.quaternion.copy(shown);
    }
    if (this.hips) this.hips.position.copy(this.hipShown.lerp(this.hips.position, blend));
    body.position.copy(this.position.lerp(body.position, blend));
    body.quaternion.copy(this.rotation.slerp(body.quaternion, blend));
    if (bones.CuffL && bones.CuffR) {
      this.drape(bones.CuffL, dt);
      this.drape(bones.CuffR, dt);
    }
    this.initialized = true;
  }

  private drape(cuff: THREE.Object3D, dt: number): void {
    if (!cuff.parent) return;
    cuff.parent.getWorldQuaternion(this.parentRotation);
    this.localDown.copy(down).applyQuaternion(this.parentRotation.invert());
    // Let the hem trail a fast hand, with a limit to avoid folding it over the wrist.
    this.cuffTarget.setFromUnitVectors(down, this.localDown);
    const angle = this.cuffTarget.angleTo(identity);
    if (angle > 1.38) this.cuffTarget.slerp(identity, 1 - 1.38 / angle);
    cuff.quaternion.slerp(this.cuffTarget, this.initialized ? 1 - Math.exp(-dt * 19) : 1);
  }
}
const identity = new THREE.Quaternion();

/** 0 is the start of a strike, 0.5 the damage window, 1 the end of recovery. */
export function attackPhase(f: Fighter): number {
  if (f.state === 'rush_cinematic') return f.rushStrike?.phase ?? 0;
  const heavy = f.state === 'heavy_attack';
  const duration = f.attackDuration || (heavy ? .38 : .26);
  const contact = heavy ? .28 : .16;
  if (f.attackHasHit && f.stateTimer >= contact) return .5;
  if (f.stateTimer <= contact) return 1 - .5 * Math.max(0, f.stateTimer) / contact;
  return .5 * Math.max(0, duration - f.stateTimer) / Math.max(.001, duration - contact);
}

type StrikeKind = 'straight' | 'hook' | 'kick' | 'lift' | 'press' | 'slam';
const combo: StrikeKind[] = ['straight', 'hook', 'kick', 'lift', 'press'];
const rapid: Record<string, StrikeKind[]> = {
  dragon: ['straight', 'hook', 'lift', 'straight'],
  claude: ['straight', 'straight', 'hook', 'lift'],
  gemini: ['hook', 'straight', 'kick', 'hook'],
  deepseek: ['straight', 'hook', 'straight', 'lift'],
};

function strikeKind(f: Fighter): StrikeKind {
  if (f.state === 'rush_cinematic' && f.rushStrike) {
    const { finisher, index, rush } = f.rushStrike;
    if (finisher) {
      if (rush.isSonnetUlt || rush.isOpusHammer || f.isGpt) return 'slam';
      return f.isGemini ? 'kick' : f.isDeepSeek ? 'lift' : 'press';
    }
    const sequence = rapid[f.profile.id] ?? combo;
    return sequence[index % sequence.length];
  }
  if (f.state === 'heavy_attack') {
    if (f.activeDerivation === 'Up_K' || f.activeDerivation === 'J2_K') return 'lift';
    if (f.activeDerivation === 'Down_K' || f.activeDerivation === 'J3_K') return 'slam';
    return 'press';
  }
  return combo[(Math.max(1, f.comboStep) - 1) % combo.length];
}

// 普攻以接触帧为中心。先移髋、再转肩，肘和膝最后打直，命中后继续送出一小段。
const lightMoves = ['cross', 'sweep', 'roundhouse', 'uppercut', 'sideKick'] as const;

export interface LightFrame { step: number; phase: number; range: number }

function poseLight(f: Fighter, phase: number, targetHeight: number, distance: number, index: number) {
  const b = f.rig.bones;
  const step = Math.max(1, index);
  const move = lightMoves[(step - 1) % lightMoves.length];
  const finish = move === 'sideKick';
  const kick = finish || move === 'roundhouse';
  const lift = move === 'uppercut';
  const sweep = move === 'sweep';
  const sign = step % 2 ? 1 : -1;
  const height = THREE.MathUtils.clamp(targetHeight, -.36, .32);
  const wind = smooth(phase, 0, .18) * (1 - smooth(phase, .2, .45));
  const plant = smooth(phase, .04, .43) * (1 - smooth(phase, .62, 1));
  const turn = smooth(phase, .16, .49) * (1 - smooth(phase, .64, 1));
  const extend = smooth(phase, kick ? .29 : .23, .49) * (1 - smooth(phase, .61, .94));
  const follow = smooth(phase, .49, .68) * (1 - smooth(phase, .68, 1));
  const tucked = smooth(phase, .02, .26) * (1 - extend) * (1 - smooth(phase, .78, 1));
  const width = f.isGemini ? 1.1 : f.isDeepSeek ? .94 : 1;
  const arc = (sweep ? 1.23 : lift ? .88 : .92) * width;
  const hipYaw = kick ? (finish ? .95 : .69) * plant - .44 * wind
    : sign * (.41 * plant - .29 * wind + .08 * follow);
  const yaw = kick ? -.52 * turn + .43 * wind : sign * (arc * turn - .72 * wind + .19 * follow);
  const lean = kick ? -(finish ? .85 : .25) * turn : (lift ? -.14 : .14) * turn + (lift ? .42 : -.16) * wind;
  const tilt = kick ? (finish ? -.48 : -.24) * plant : sign * ((sweep ? .25 : .13) * turn - .19 * wind);
  b.Hips?.rotation.set(0, hipYaw, tilt * .32);
  b.Spine?.rotation.set(lean * .56, (yaw - hipYaw) * .52, tilt * .38);
  b.Chest?.rotation.set(lean * .44, (yaw - hipYaw) * .48, tilt * .30);
  b.Head?.rotation.set(-lean * .75, -yaw * .73, -tilt * .80);

  for (const side of sides) {
    const hand = side === 'R' ? 1 : -1;
    const lead = hand === sign;
    const striking = lead && !kick;
    const drop = f.isGemini ? .87 : .59;
    let shoulder = -.52, open = drop, elbow = -.93, cross = .12;
    if (striking) {
      // 直拳与横摆走不同弧线。上勾从腰下起手，抬肘后再翻腕。
      const aim = (lift ? -1.78 : sweep ? -1.60 : -1.82) - height * 1.32;
      shoulder += (lift ? .64 : 1.14) * wind + (aim - shoulder) * extend - .26 * follow;
      open -= (sweep ? .94 : .38) * wind + (f.isGemini ? .48 : .40) * turn;
      elbow += (sweep ? .43 : lift ? .57 : .86) * extend + .25 * wind;
      cross += (sweep ? .47 : .06) * turn;
    } else {
      // 对侧手臂向身后打开，避免两手同时缩在胸前。
      shoulder += (kick && !lead ? -.67 : 1.82) * turn - .49 * wind;
      open -= (kick ? .86 : .73) * turn;
      elbow += (kick ? .65 : .46) * turn;
    }
    b[`UpperArm${side}`]?.rotation.set(shoulder, hand * cross, hand * open);
    b[`ForeArm${side}`]?.rotation.set(elbow, hand * .14, hand * .08);
    b[`Hand${side}`]?.rotation.set(-.13 * extend, 0, 0);

    if (kick && lead) {
      // 先抬膝再甩小腿，转髋时脚从外侧横扫到身前。
      const sweepOut = (finish ? .92 : .57) * extend + (finish ? .48 : 1.28) * tucked;
      const swing = (finish ? 1.75 : 2.28) + .8 * height;
      b.UpLegR?.rotation.set(-.26 - 1.42 * tucked - swing * extend, -.09 * turn, -.12 - sweepOut + .39 * follow);
      b.LegR?.rotation.set(.34 + 1.23 * tucked - (finish ? .32 : .14) * extend, 0, 0);
    } else {
      const stride = kick ? (finish ? 1.22 : .32) : lead ? -.64 : .73;
      b[`UpLeg${side}`]?.rotation.set(-.24 + stride * plant - .33 * wind, 0, -hand * (.16 + .24 * plant));
      b[`Leg${side}`]?.rotation.set(.37 + .53 * wind + (kick ? (finish ? -.14 : .75) : lead ? .28 : -.25) * plant, 0, 0);
    }
  }
  // 跟步按两人实际距离限幅，收招后视觉根节点归位。
  const gap = kick ? (finish ? .87 : .78) : lift ? .71 : .87;
  const reach = THREE.MathUtils.clamp(distance - gap, .25, 1.25);
  const stepIn = step > 1 ? .42 * (1 - smooth(phase, .1, .5)) : 0;
  return {
    contact: smooth(extend, .72, 1),
    advance: stepIn + reach * (.68 * plant + .32 * turn) - .07 * wind,
    rise: (kick ? (finish ? .38 : .29) : lift ? .16 : .02) * plant - (lift ? .16 : .07) * wind,
  };
}

/** Arm axes are those of the exported A-pose. Rotate the whole chain into
 * the strike plane, then extend the elbow slightly after the hip turns. */
export function poseStrike(f: Fighter, targetHeight: number, distance = 1.95, replay?: LightFrame) {
  if (f.state === 'attack') {
    const range = replay?.range ?? f.lightContactRange;
    return poseLight(f, replay?.phase ?? attackPhase(f), targetHeight, range || distance, replay?.step ?? f.comboStep);
  }
  const b = f.rig.bones;
  const rush = f.state === 'rush_cinematic' ? f.rushStrike : null;
  const phase = attackPhase(f);
  const kind = strikeKind(f);
  const heavy = f.state === 'heavy_attack' || rush?.finisher || kind === 'press';
  const right = ((rush?.index ?? Math.max(0, f.comboStep-1)) % 2 === 0);
  const sign = right ? 1 : -1;
  const wind = smooth(phase, 0, .2) * (1 - smooth(phase, .2, .46));
  const drive = smooth(phase, .10, .45) * (1 - smooth(phase, .58, 1));
  const reach = smooth(phase, .21, .49) * (1 - smooth(phase, .54, .98));
  const twoHands = kind === 'press' || kind === 'slam';
  const kick = kind === 'kick';
  const lift = kind === 'lift';
  const twist = sign * (twoHands ? .16 : kind === 'hook' ? .62 : .43) * (drive - .64 * wind);
  const height = rush ? THREE.MathUtils.clamp(targetHeight, -.36, .25) : 0;
  const lean = (kick ? -.13 : lift ? -.04 : kind === 'slam' ? .20 : .115) * drive - .10 * wind;
  b.Hips?.rotation.set(0, twist * .3, -.04 * sign * drive);
  b.Spine?.rotation.set(lean * .55, twist * .34, 0);
  b.Chest?.rotation.set(lean * .45, twist * .36, .065 * sign * drive);
  b.Head?.rotation.set(-lean * .72, -twist * .74, -.04 * sign * drive);

  for (const side of sides) {
    const hand = side === 'R' ? 1 : -1;
    const lead = hand === sign;
    const active = !kick && (twoHands || lead);
    const bend = f.isGemini ? .93 : .69;
    let swing = -.48, elbow = -.86, drop = bend - .18;
    if (active) {
      const aim = (kind === 'slam' ? -1.45 : lift ? -1.86 : kind === 'hook' ? -1.43 : -1.62) - height * 1.15;
      swing += (aim - swing) * reach + (kind === 'slam' ? -1.62 : .55) * wind;
      elbow += (kind === 'hook' ? .37 : .78) * reach - .22 * wind;
      drop += (kind === 'hook' ? -.12 : twoHands ? .33 : .15) * reach - .23 * wind;
    } else {
      swing += (kick && lead ? .94 : .34) * drive;
      elbow += (kick ? .41 : -.28) * reach;
    }
    b[`UpperArm${side}`]?.rotation.set(swing, active && kind === 'hook' ? hand * .45 * reach : 0, hand * drop);
    b[`ForeArm${side}`]?.rotation.set(elbow, hand * (active ? .10 : .26), hand * .10);
    b[`Hand${side}`]?.rotation.set(-.08 * reach, 0, 0);
    const raised = lead && kick;
    b[`UpLeg${side}`]?.rotation.set(raised ? -.18 - (1.71 + height * .75) * drive : -.16 + (lead ? -.19 : .31) * drive,
      0, -hand * (.11 + (raised ? .19 * reach : .04 * wind)));
    b[`Leg${side}`]?.rotation.set(raised ? .28 + .84 * (drive - reach) : .26 + .22 * wind, 0, 0);
  }
  return {
    contact: smooth(reach, .7, 1),
    advance: rush ? .19 + (f.isGemini || lift ? .18 : .13) * drive - (heavy ? .11 : .025) * wind
      : (heavy ? .52 : .39) * drive - (heavy ? .15 : .06) * wind,
    rise: (lift ? (rush ? .02 : .16) : kick ? .15 : kind === 'slam' ? .08 : .015) * drive - .038 * wind,
  };
}
const sides = ['L', 'R'] as const;

/** Anticipation and counter-motion for the states between strikes. */
export function poseStance(f: Fighter, elapsed: number): void {
  const b = f.rig.bones;
  const state = f.state;
  if (state === 'win') {
    const wave = Math.sin(elapsed * 3.1);
    const lift = f.isGpt ? .16 : f.isGemini ? .28 : .08;
    b.Chest?.rotation.set(-.06 + .024 * wave, -.12, .04);
    b.Head?.rotation.set(.035 * wave, .14, .085 + .025 * wave);
    b.UpperArmL?.rotation.set(-.37 - lift + .06 * wave, -.17, .09 + lift);
    b.UpperArmR?.rotation.set(-.45 + .04 * wave, .10, -.20);
    b.ForeArmL?.rotation.set(-.35, -.24, .04 * wave);
    b.ForeArmR?.rotation.set(-.61 - .08 * wave, .16, -.06);
    return;
  }
  if ((state === 'rush_cinematic' && !f.rushStrike) || state === 'dash') {
    const attack = state === 'rush_cinematic';
    const tuck = f.isDeepSeek ? .84 : f.isGemini ? .69 : .53;
    const lean = attack ? tuck : .39;
    b.Spine?.rotation.set(lean * .64, -.15, 0);
    b.Chest?.rotation.set(lean * .36, -.11, 0);
    b.Head?.rotation.set(-lean * .75, .22, 0);
    b.UpperArmR?.rotation.set(.49, .12, .30);
    b.ForeArmR?.rotation.set(-.56, .15, .17);
    b.UpperArmL?.rotation.set(attack ? -.97 : .28, -.18, -.42);
    b.ForeArmL?.rotation.set(-.69, -.18, -.15);
    b.UpLegL?.rotation.set(-.71, 0, .10);
    b.LegL?.rotation.set(1.06, 0, 0);
    b.UpLegR?.rotation.set(.43, 0, -.14);
    b.LegR?.rotation.set(.34, 0, 0);
    return;
  }
  if (state === 'hitstun') {
    // A short compression in the ribs leaves room for the next strike.
    // Large back bends are reserved for the actual launch.
    const recoil = smooth(f.shakeTimer, 0, .105);
    const stagger = Math.sin(recoil * Math.PI);
    if (f.lastReactKey.startsWith('light:') && recoil > 0) {
      const side = f.lastReactKey === 'light:2' || f.lastReactKey === 'light:4' ? -1 : 1;
      const high = f.lastReactKey === 'light:4';
      const bodyHit = f.lastReactKey === 'light:3';
      const pitch = (bodyHit ? .34 : high ? -.32 : -.14) * recoil;
      const twist = side * (bodyHit ? .14 : .44) * recoil;
      if (b.Hips) {
        b.Hips.position.z = -.05 * recoil;
        b.Hips.rotation.set(-.06 * recoil, .28 * twist, 0);
      }
      b.Spine?.rotation.set(pitch * .65, .34 * twist, -.24 * twist);
      b.Chest?.rotation.set(pitch * .35, .38 * twist, -.28 * twist);
      b.Head?.rotation.set(.6 * pitch - .15 * stagger, .36 * twist, -.23 * twist);
      for (const arm of sides) {
        const s = arm === 'R' ? 1 : -1;
        b[`UpperArm${arm}`]?.rotation.set(-.46 + s * twist, 0, s * (.34 - .77 * recoil));
        b[`ForeArm${arm}`]?.rotation.set(-.82 + .56 * recoil, s * .16, 0);
      }
      return;
    }
    if (b.Hips) {
      b.Hips.position.z = -.027 * stagger;
      b.Hips.rotation.set(-.05 * stagger, -.09 * recoil, .04 * recoil);
    }
    b.Spine?.rotation.set(.08 * recoil, 0, 0);
    b.Chest?.rotation.set(-.12 * recoil - .12 * stagger, .15 * recoil, .08 * recoil);
    b.Head?.rotation.set(-.13 * stagger, -.18 * recoil, .05 * recoil);
    return;
  }
  if (f.isMenuShowcase || (state !== 'idle' && state !== 'move' && state !== 'guard')) return;
  const moving = state === 'move';
  const guard = state === 'guard';
  // Synchronize the opposing shoulder to the sampled leg, even after a speed change.
  const stride = moving ? THREE.MathUtils.clamp((b.UpLegL?.rotation.x ?? 0) * 1.4, -1, 1) : 0;
  const breath = Math.sin(elapsed * (f.isGemini ? 4.4 : f.isDeepSeek ? 3.8 : 3.3));
  const twist = .16 + stride * .22 + .033 * breath;
  b.Spine?.rotation.set((guard ? .15 : moving ? .12 : .05) + .022 * breath, twist * .55, 0);
  b.Chest?.rotation.set(.028 * breath, twist * .45, .025 * breath);
  b.Head?.rotation.set(guard ? .04 : -.052 - .023 * breath, -twist * .93, -.022 * breath);
  for (const side of sides) {
    const sign = side === 'R' ? 1 : -1;
    const drop = (f.isGemini ? .81 : .47) + (guard ? .18 : 0);
    b[`UpperArm${side}`]?.rotation.set((guard ? -.98 : -.32) + sign * (.14 + .62 * stride) + .044 * breath,
      sign * (guard ? .24 : .06), sign * drop);
    b[`ForeArm${side}`]?.rotation.set((guard ? -1.17 : -.77) + sign * .12 - .06 * breath,
      sign * (guard ? .32 : .16), sign * .16);
  }
}
