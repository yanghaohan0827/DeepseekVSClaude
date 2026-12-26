import type { Fighter } from './fighter';

/** 混合器先计算基础动作，再按命中窗口驱动龙翼、躯干和四肢。 */
export function poseGpt(f: Fighter, elapsed: number): void {
  const b = f.rig.bones;
  const tier = f.getFormTier();
  const state = f.state;
  if (state === 'time_stopped') return;
  const attacking = state === 'attack' || state === 'heavy_attack';
  const rush = state === 'rush_cinematic';
  const windup = state === 'ult_charge' || state === 'super_charge';
  const release = state === 'ult_fire' || state === 'super_fire';
  const spread = state === 'transform' || windup || state === 'win';
  const pulse = Math.sin(elapsed * (rush ? 21 : 3.6));
  const flap = (spread ? 0.52 : rush || release ? 0.32 : 0.09) + 0.04 * tier + 0.09 * pulse;
  b.WingL?.rotation.set(0.06, -flap, flap * 0.55);
  b.WingR?.rotation.set(0.06, flap, -flap * 0.55);
  b.TailMid?.rotation.set(0.09 + flap * 0.25, Math.sin(elapsed * 3.1) * 0.26, 0);

  if (attacking) {
    const heavy = state === 'heavy_attack';
    const duration = heavy ? 0.38 : 0.26 / f.getEffectiveStats().attackSpeedMul;
    const contact = heavy ? 0.28 : 0.16;
    const phase = Math.max(0, Math.min(1, (duration - f.stateTimer) / (duration - contact)));
    const strike = Math.sin(phase * Math.PI / 2) * Math.min(1, Math.max(0, f.stateTimer / contact));
    const step = heavy ? 5 : ((Math.max(1, f.comboStep) - 1) % 5) + 1;
    const side = step % 2 === 0 ? 1 : -1;
    const twist = [0.45, 0.28, 0.58, 0.67][tier] * strike;
    b.Hips?.rotation.set(0, side * twist * 0.45, -0.08 * side * strike);
    b.Chest?.rotation.set((tier === 1 ? 0.27 : 0.11) * strike, side * twist, 0);
    if (step === 1 || step === 2) {
      const arm = step === 1 ? b.UpperArmR : b.UpperArmL;
      const fore = step === 1 ? b.ForeArmR : b.ForeArmL;
      arm?.rotation.set(-1.55 * strike, 0, -side * (tier === 1 ? 0.98 : 0.54) * strike);
      fore?.rotation.set(0, 0, -side * (tier === 1 || step === 2 ? 1.1 : 0.22) * strike);
    } else if (step === 3 || (tier === 2 && step === 5 && !heavy)) {
      b.Spine?.rotation.set(-0.27 * strike, 0.34 * strike, 0);
      b.UpLegR?.rotation.set(-(tier === 2 ? 1.88 : 1.48) * strike, 0, -0.31 * strike);
      b.LegR?.rotation.set((tier === 1 || step === 5 ? 1.36 : 0.24) * strike, 0, 0);
    } else if (step === 4) {
      b.UpperArmL?.rotation.set(-(tier === 1 ? 1.24 : 2.08) * strike, 0, -0.53 * strike);
      b.ForeArmL?.rotation.set(0, 0, -(tier === 2 ? 1.12 : 0.4) * strike);
    } else {
      const lift = f.activeDerivation === 'Up_K' || f.activeDerivation === 'J2_K';
      const slam = f.activeDerivation === 'Down_K' || f.activeDerivation === 'J3_K';
      const angle = heavy && lift ? -2.3 : heavy && slam ? -0.75 : -1.52;
      const wind = tier === 1 || heavy ? 2.5 * Math.sin(phase * Math.PI) : 0;
      b.UpperArmR?.rotation.set(angle * strike - wind, 0, (tier === 3 ? 0.28 : 0.55) * strike);
      b.UpperArmL?.rotation.set(angle * strike - wind, 0, -(tier === 3 ? 0.28 : 0.55) * strike);
    }
  } else if (rush) {
    const wave = f.activeRush ? 0 : Math.sin(f.stateTimer * Math.PI / 0.105);
    const finish = !f.activeRush && f.stateTimer < 0.42;
    b.Spine?.rotation.set(0.32, wave * 0.42, 0);
    b.UpperArmR?.rotation.set(finish ? -1.6 : -0.66 - wave, 0, 0.58);
    b.UpperArmL?.rotation.set(finish ? -1.6 : -0.66 + wave, 0, -0.58);
    b.UpLegL?.rotation.set(-0.65, 0, 0);
    b.LegL?.rotation.set(1.07, 0, 0);
  } else if (state === 'skill_cast' && (f.gptCastSlot === 'blast1_a' || f.gptCastSlot === 'blast1_b')) {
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

