import type { Fighter } from './fighter';

/** 混合器先计算基础动作，再按命中窗口驱动龙翼、躯干和四肢。 */
export function poseGpt(f: Fighter, elapsed: number): void {
  const b = f.rig.bones;
  const tier = f.getFormTier();
  const state = f.state;
  if (state === 'time_stopped') return;
  const rush = state === 'rush_cinematic';
  const windup = state === 'ult_charge' || state === 'super_charge';
  const release = state === 'ult_fire' || state === 'super_fire';
  const spread = state === 'transform' || windup || state === 'win';
  const pulse = Math.sin(elapsed * (rush ? 21 : 3.6));
  const flap = (spread ? 0.52 : rush || release ? 0.32 : 0.09) + 0.04 * tier + 0.09 * pulse;
  b.WingL?.rotation.set(0.06, -flap, flap * 0.55);
  b.WingR?.rotation.set(0.06, flap, -flap * 0.55);
  b.TailMid?.rotation.set(0.09 + flap * 0.25, Math.sin(elapsed * 3.1) * 0.26, 0);

  if (state === 'skill_cast' && (f.gptCastSlot === 'blast1_a' || f.gptCastSlot === 'blast1_b')) {
    const guard = f.gptCastSlot === 'blast1_b';
    b.Chest?.rotation.set(0.13, guard ? 0 : 0.66, 0);
    b.UpperArmR?.rotation.set(-1.25, 0, guard ? 0.28 : 1.32);
    b.UpperArmL?.rotation.set(-1.25, 0, guard ? -0.28 : -1.32);
    b.ForeArmR?.rotation.set(0, 0, guard ? 1.35 : 0.2);
    b.ForeArmL?.rotation.set(0, 0, guard ? -1.35 : -0.2);
  } else if (windup || release || state === 'transform') {
    const ult = state === 'ult_charge' || state === 'ult_fire';
    const open = state === 'transform' || (ult && tier === 0);
    const overhead = ult && tier === 2 && windup;
    const ground = ult && tier === 1;
    const angle = overhead ? -2.84 : ground && release ? -0.48 : windup ? -1.02 : -1.58;
    const width = open ? 1.45 : windup ? 0.92 : 0.37;
    b.Spine?.rotation.set(ground && release ? 0.55 : windup ? -0.18 : 0.18, 0, 0);
    b.UpperArmR?.rotation.set(angle, 0, width);
    b.UpperArmL?.rotation.set(angle, 0, -width);
    b.ForeArmR?.rotation.set(0, 0, windup ? 0.78 : 0.18);
    b.ForeArmL?.rotation.set(0, 0, windup ? -0.78 : -0.18);
  }
}

