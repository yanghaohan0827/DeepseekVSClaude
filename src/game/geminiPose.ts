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

  if (state === 'skill_cast' && (f.gptCastSlot === 'blast1_a' || f.gptCastSlot === 'blast1_b')) {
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
