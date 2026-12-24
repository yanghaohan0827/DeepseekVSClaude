import type { Fighter, FighterInput } from './fighter';
import type { GameMode, TrainingAiPreset } from './types';

function emptyInput(): FighterInput {
  return {
    moveForward: 0,
    moveRight: 0,
    moveUp: 0,
    dash: false,
    dashPressed: false,
    hyperDash: false,
    charge: false,
    guard: false,
    guardPressed: false,
    attackPressed: false,
    attackHeld: false,
    attackReleased: false,
    attackHoldMs: 0,
    heavyPressed: false,
    heavyHeld: false,
    heavyReleased: false,
    heavyHoldMs: 0,
    blastPressed: false,
    blastHeld: false,
    blastReleased: false,
    blastHoldMs: 0,
    perceptionPressed: false,
    skillSlotPressed: null,
    transformAction: null,
  };
}

/**
 * 《电光火石 3》风格战斗 AI
 * 懂得拉距蓄气、高速龙冲接近、连招接重击派生、气弹骚扰、防反瞬移、释放必杀技（与玩家对波！）以及变身。
 */
export class FighterAI {
  private decisionTimer = 0;
  private strafeDir = 1;
  private tactic: 'approach' | 'strafe' | 'charge' | 'guard' | 'retreat' = 'approach';
  private attackTick = 0;
  private blastTick = 0;

  public computeInput(
    self: Fighter,
    target: Fighter,
    dt: number,
    mode: GameMode,
    trainingPreset: TrainingAiPreset = 'dummy'
  ): FighterInput {
    const inp = emptyInput();
    if (mode === 'training') {
      if (trainingPreset === 'dummy') return inp;
      if (trainingPreset === 'guard') {
        inp.guard = true;
        return inp;
      }
      if (trainingPreset === 'blast') {
        this.blastTick -= dt;
        if (this.blastTick <= 0 && (self.ki > 20 || self.sparking)) {
          inp.blastPressed = true;
          inp.blastReleased = true;
          this.blastTick = 0.72;
        }
        return inp;
      }
      // 'aggressive' 继续往下走正常攻击 AI 逻辑
    }

    const hard = mode === 'hard' || (mode === 'training' && trainingPreset === 'aggressive');
    const dist = self.pos.distanceTo(target.pos);
    const dy = target.pos.y - self.pos.y;

    this.decisionTimer -= dt;
    this.attackTick -= dt;
    this.blastTick -= dt;

    // 扮演 CLAUDE 时，气珠足够可自动升阶变身
    if (self.isClaude && self.canTransform('next').ok && dist > 6 && Math.random() < (hard ? 0.018 : 0.008)) {
      inp.transformAction = 'next';
      return inp;
    }

    // 对方正在蓄力必杀技时：如果有气，有概率反手开大触发热血对波！
    if (
      (target.state === 'super_charge' || target.state === 'ult_charge' || target.state === 'super_fire') &&
      (self.ki >= 200 || self.sparking) &&
      Math.random() < (hard ? 0.065 : 0.032)
    ) {
      inp.skillSlotPressed = 'blast2_a';
      return inp;
    }

    if (this.decisionTimer <= 0) {
      this.decisionTimer = hard ? 0.35 + Math.random() * 0.45 : 0.65 + Math.random() * 0.65;
      if (Math.random() < 0.45) this.strafeDir *= -1;

      if (self.ki < 110 && dist > 10) {
        this.tactic = 'charge';
      } else if (dist > 14) {
        this.tactic = Math.random() < 0.6 ? 'approach' : self.ki < 350 ? 'charge' : 'strafe';
      } else if (dist < 4.8) {
        if ((target.state === 'attack' || target.state === 'heavy_attack') && Math.random() < (hard ? 0.55 : 0.25)) {
          this.tactic = 'guard';
        } else {
          this.tactic = 'approach';
        }
      } else {
        const r = Math.random();
        if (r < 0.42) this.tactic = 'approach';
        else if (r < 0.72) this.tactic = 'strafe';
        else if (r < 0.88 && self.ki < 320) this.tactic = 'charge';
        else this.tactic = 'retreat';
      }
    }

    if (dy > 1.8) inp.moveUp = 0.8;
    else if (dy < -1.8) inp.moveUp = -0.8;

    switch (this.tactic) {
      case 'approach':
        inp.moveForward = 1;
        inp.moveRight = this.strafeDir * 0.25;
        if (dist > 9 && (self.ki > 20 || self.sparking)) inp.dash = true;
        break;
      case 'strafe':
        inp.moveRight = this.strafeDir;
        inp.moveForward = dist > 16 ? 0.5 : 0;
        break;
      case 'retreat':
        inp.moveForward = -0.8;
        inp.moveRight = this.strafeDir * 0.5;
        break;
      case 'charge':
        inp.charge = true;
        break;
      case 'guard':
        inp.guard = true;
        if ((target.state === 'attack' || target.state === 'heavy_attack') && Math.random() < (hard ? 0.08 : 0.03)) {
          inp.guardPressed = true;
        }
        break;
    }

    // 近战连击与重击派生
    if (dist < 4.6 && this.attackTick <= 0 && !inp.guard && !inp.charge) {
      if (self.comboStep >= 3 && Math.random() < 0.45) {
        inp.heavyPressed = true;
        inp.heavyReleased = true;
      } else {
        inp.attackPressed = true;
      }
      this.attackTick = hard ? 0.19 : 0.34;
    }

    // 远距离气弹
    if (dist > 7.5 && dist < 30 && this.blastTick <= 0 && (self.ki > 30 || self.sparking) && Math.random() < (hard ? 0.5 : 0.25)) {
      inp.blastPressed = true;
      inp.blastReleased = true;
      this.blastTick = hard ? 0.65 : 1.25;
    }

    // 必杀技 / 终极技 / 战术技
    if (self.sparking && dist > 5 && dist < 28 && Math.random() < (hard ? 0.018 : 0.009)) {
      inp.skillSlotPressed = 'ultimate';
    } else if ((self.ki >= 210 || self.sparking) && dist > 6 && dist < 26 && Math.random() < (hard ? 0.012 : 0.005)) {
      inp.skillSlotPressed = Math.random() < 0.5 ? 'blast2_a' : 'blast2_b';
    } else if (self.isClaude && self.blastStock >= 2 && Math.random() < (hard ? 0.008 : 0.003)) {
      inp.skillSlotPressed = Math.random() < 0.5 ? 'blast1_a' : 'blast1_b';
    }

    return inp;
  }
}
