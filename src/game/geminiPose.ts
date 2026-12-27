import type { Fighter } from './fighter';

/**
 * GEMINI Gemini程序化骨骼姿态增强（严格遵循 A-Pose 骨骼右手定则，杜绝拧袖子）：
 * - 左臂 (+X): rz < 0 落肩向下, ry < 0 向前挥 (+Z), ForeArmL ry < 0 向前屈肘
 * - 右臂 (-X): rz > 0 落肩向下, ry > 0 向前挥 (+Z), ForeArmR ry > 0 向前屈肘
 */
export function poseGemini(f: Fighter, elapsed: number): void {
  const b = f.rig.bones;
  const tier = f.getFormTier();
  const state = f.state;
  if (state === 'time_stopped') return;

  const attacking = state === 'attack' || state === 'heavy_attack';
  const rush = state === 'rush_cinematic';
  const windup = state === 'ult_charge' || state === 'super_charge';
  const release = state === 'ult_fire' || state === 'super_fire';
  const moving = state === 'move' || state === 'dash';
  const spread = state === 'transform' || windup || state === 'win';

  // 三节猫尾灵动摆动
  const tailFreq = rush ? 15 : windup || state === 'charge' ? 10 : moving ? 8 : 3.2;
  const tailAmp = spread ? 0.34 : rush ? 0.30 : moving ? 0.28 : 0.22;
  const tailLift = windup || release || state === 'transform' ? 0.36 : state === 'dash' ? 0.30 : 0.10 + tier * 0.03;
  b.TailBase?.rotation.set(tailLift, Math.sin(elapsed * tailFreq) * tailAmp, 0);
  b.TailMid?.rotation.set(tailLift * 0.35, Math.sin(elapsed * tailFreq - 0.7) * tailAmp * 1.2, 0);
  b.TailTip?.rotation.set(0.05, Math.sin(elapsed * tailFreq - 1.35) * tailAmp * 1.35, 0);

  if (b.HairBack) {
    const swing = moving ? 0.18 : release ? 0.28 : 0.04;
    b.HairBack.rotation.x = Math.max(b.HairBack.rotation.x, swing + Math.sin(elapsed * 3.0) * 0.03);
  }

  if (attacking) {
    const heavy = state === 'heavy_attack';
    const duration = heavy ? 0.36 : 0.25 / f.getEffectiveStats().attackSpeedMul;
    const contact = heavy ? 0.26 : 0.15;
    const phase = Math.max(0, Math.min(1, (duration - f.stateTimer) / (duration - contact)));
    const strike = Math.sin((phase * Math.PI) / 2) * Math.min(1, Math.max(0, f.stateTimer / contact));
    const step = heavy ? 5 : ((Math.max(1, f.comboStep) - 1) % 5) + 1;
    const side = step % 2 === 0 ? 1 : -1;
    const twist = [0.36, 0.42, 0.48, 0.54][tier] * strike;

    b.Hips?.rotation.set(0, side * twist * 0.4, -0.06 * side * strike);
    b.Chest?.rotation.set(0.08 * strike, side * twist * 0.7, 0);

    if (step === 1) {
      // 右爪向前直刺（-X 臂向前为 ry > 0）
      b.UpperArmR?.rotation.set(0, 1.15 * strike, 0.14 * strike);
      b.ForeArmR?.rotation.set(0, 0.18 * strike, 0);
      b.UpperArmL?.rotation.set(0, -0.18, -0.46);
      b.ForeArmL?.rotation.set(0, -0.48, 0);
    } else if (step === 2) {
      // 左爪横向挥击（+X 臂向前为 ry < 0）
      b.UpperArmL?.rotation.set(0, -1.18 * strike, -0.14 * strike);
      b.ForeArmL?.rotation.set(0, -0.26 * strike, 0);
      b.UpperArmR?.rotation.set(0, 0.20, 0.46);
      b.ForeArmR?.rotation.set(0, 0.48, 0);
    } else if (step === 3) {
      // 星尾回旋高踢
      b.Spine?.rotation.set(-0.20 * strike, 0.28 * strike, 0);
      b.UpLegR?.rotation.set(-1.26 * strike, 0, -0.20 * strike);
      b.LegR?.rotation.set((tier === 2 ? 0.22 : 0.78) * strike, 0, 0);
      b.UpperArmL?.rotation.set(0, -0.18, -0.24);
      b.UpperArmR?.rotation.set(0, 0.18, 0.24);
    } else if (step === 4) {
      // 左爪上挑
      b.UpperArmL?.rotation.set(0, -0.82 * strike, 0.56 * strike);
      b.ForeArmL?.rotation.set(0, -0.28 * strike, 0);
      b.UpperArmR?.rotation.set(0, 0.28, 0.46);
    } else {
      // 双星合掌 / 挑空 / 下劈
      const lift = f.activeDerivation === 'Up_K' || f.activeDerivation === 'J2_K';
      const slam = f.activeDerivation === 'Down_K' || f.activeDerivation === 'J3_K';
      const zTilt = heavy && lift ? 0.62 : heavy && slam ? -0.52 : -0.14;
      b.UpperArmL?.rotation.set(0, -1.12 * strike, zTilt * strike);
      b.ForeArmL?.rotation.set(0, -0.18 * strike, 0);
      b.UpperArmR?.rotation.set(0, 1.12 * strike, -zTilt * strike);
      b.ForeArmR?.rotation.set(0, 0.18 * strike, 0);
    }
  } else if (rush) {
    const wave = f.activeRush ? 0 : Math.sin((f.stateTimer * Math.PI) / 0.1);
    const finish = !f.activeRush && f.stateTimer < 0.4;
    b.Spine?.rotation.set(0.24, wave * 0.34, 0);
    b.UpperArmL?.rotation.set(0, finish ? -1.18 : -0.68 - wave * 0.45, -0.16);
    b.ForeArmL?.rotation.set(0, -0.25, 0);
    b.UpperArmR?.rotation.set(0, finish ? 1.18 : 0.68 - wave * 0.45, 0.16);
    b.ForeArmR?.rotation.set(0, 0.25, 0);
    b.UpLegL?.rotation.set(-0.48, 0, 0);
    b.LegL?.rotation.set(0.82, 0, 0);
  } else if (state === 'skill_cast' && (f.gptCastSlot === 'blast1_a' || f.gptCastSlot === 'blast1_b')) {
    const guard = f.gptCastSlot === 'blast1_b';
    b.Chest?.rotation.set(0.08, guard ? 0 : 0.42, 0);
    b.UpperArmL?.rotation.set(0, guard ? -0.92 : -0.45, guard ? -0.26 : -0.14);
    b.ForeArmL?.rotation.set(0, guard ? -0.95 : -0.35, 0);
    b.UpperArmR?.rotation.set(0, guard ? 0.92 : 0.45, guard ? 0.26 : 0.14);
    b.ForeArmR?.rotation.set(0, guard ? 0.95 : 0.35, 0);
  } else if (windup || release || state === 'transform') {
    const ult = state === 'ult_charge' || state === 'ult_fire';
    const overhead = ult && tier === 2 && windup;
    const zOpen = overhead ? 0.78 : state === 'transform' ? 0.42 : windup ? -0.22 : -0.06;
    const yFwd = windup ? 0.48 : 1.24;
    b.Spine?.rotation.set(windup ? -0.12 : 0.14, 0, 0);
    b.UpperArmL?.rotation.set(0, -yFwd, zOpen);
    b.ForeArmL?.rotation.set(0, windup ? -0.42 : -0.12, 0);
    b.UpperArmR?.rotation.set(0, yFwd, -zOpen);
    b.ForeArmR?.rotation.set(0, windup ? 0.42 : 0.12, 0);
  }
}
