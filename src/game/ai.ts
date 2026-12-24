import * as THREE from 'three';
import type { Destructible } from './arena';
import type { Projectile } from './effects';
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
 * 四档 AI 系统（完全公平规则：零锁血、零加攻防、零偷气偷 Token！）：
 * - easy（新兵 AI）：动作偏慢，极少防反，不变身，适合新手练连段
 * - pve（标准 AI）：会拉距聚气、绕障接近、适度防御/变身，有来有回
 * - hard（宗师 AI）：高速连段、双角色都会智能变身、会受身/弹反/避障
 * - super_ai（满血超级 AI）：帧级 TAS 博弈大脑——弹道 ETA 预测极限反弹、
 *   Z-Counter/识破弹反/Z-Vanish 反瞬移对拼、破防抓后摇、玩家习惯读秒适应、
 *   精准资源管理与立体绕障，凭纯操作与决策压制人类！
 */
export class FighterAI {
  private decisionTimer = 0;
  private strafeDir = 1;
  private tactic: 'approach' | 'strafe' | 'charge' | 'guard' | 'retreat' = 'approach';
  private attackTick = 0;
  private blastTick = 0;
  private superChargeHold = 0;
  private superGuardBias = 0;
  private superBlastBias = 0;
  private superRushBias = 0;

  private computeObstacleAvoid(
    self: Fighter,
    target: Fighter,
    destructibles: Destructible[]
  ): { avoidRight: number; avoidUp: number; blocked: boolean } {
    const toTarget = target.pos.clone().sub(self.pos).setY(0);
    const dist = toTarget.length();
    if (dist < 1.5) return { avoidRight: 0, avoidUp: 0, blocked: false };
    const dir = toTarget.divideScalar(dist);
    const right = new THREE.Vector3(-dir.z, 0, dir.x);

    for (const b of destructibles) {
      if (b.state === 'falling' || b.state === 'destroyed') continue;
      if (self.pos.y > b.height + 1.0) continue;
      const toB = new THREE.Vector3(b.pos.x - self.pos.x, 0, b.pos.z - self.pos.z);
      const ahead = toB.dot(dir);
      if (ahead > 0 && ahead < Math.min(13, dist - 2)) {
        const side = toB.dot(right);
        if (Math.abs(side) < b.radius + 2.6) {
          return {
            avoidRight: side >= 0 ? -1 : 1,
            avoidUp: b.height < 22 ? 0.85 : 0.35,
            blocked: true,
          };
        }
      }
    }
    return { avoidRight: 0, avoidUp: 0, blocked: false };
  }

  public computeInput(
    self: Fighter,
    target: Fighter,
    dt: number,
    mode: GameMode,
    trainingPreset: TrainingAiPreset = 'dummy',
    projectiles: Projectile[] = [],
    destructibles: Destructible[] = []
  ): FighterInput {
    const inp = emptyInput();

    // 训练场沙盒预设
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
    }

    // 终极公平满血超级 AI：独立帧级博弈大脑！
    if (mode === 'super_ai') {
      return this.computeSuperAI(self, target, dt, projectiles, destructibles);
    }

    const easy = mode === 'easy';
    const hard = mode === 'hard' || (mode === 'training' && trainingPreset === 'aggressive');
    const dist = self.pos.distanceTo(target.pos);
    const dy = target.pos.y - self.pos.y;

    this.decisionTimer -= dt;
    this.attackTick -= dt;
    this.blastTick -= dt;

    // 1) 智能变身（补齐 DeepSeek + Claude 双方都会变身！）
    if (!easy && (self.isClaude || self.isDeepSeek) && self.canTransform('next').ok && dist > 6) {
      if (Math.random() < (hard ? 0.022 : 0.008)) {
        inp.transformAction = 'next';
        return inp;
      }
    }

    // 2) 被击飞时的空中受身（hard 会稳定受身，pve 偶尔）
    if (self.state === 'knockback' && self.stateTimer <= 0.42 && self.ki >= 10) {
      if (Math.random() < (hard ? 0.3 : easy ? 0.02 : 0.08)) {
        inp.dashPressed = true;
        return inp;
      }
    }

    // 3) 击飞对手后的瞬移追击
    if (self.vanishChaseWindow > 0 && self.vanishChaseDelay <= 0 && target.state === 'knockback') {
      if ((self.sparking || self.ki >= 100) && Math.random() < (hard ? 0.28 : easy ? 0.03 : 0.1)) {
        inp.attackPressed = true;
        return inp;
      }
    }

    // 4) 对手蓄大招时：硬核有概率反手拼波或闪避
    if (
      (target.state === 'super_charge' || target.state === 'ult_charge' || target.state === 'super_fire') &&
      (self.ki >= 200 || self.sparking) &&
      Math.random() < (hard ? 0.08 : easy ? 0.01 : 0.035)
    ) {
      inp.skillSlotPressed = 'blast2_a';
      return inp;
    }

    // 5) 探测即将击中的常规气功弹，hard 会尝试弹反/防御
    if (!easy) {
      for (const proj of projectiles) {
        if (proj.owner === self.profile.id || proj.deflected) continue;
        const pDist = proj.pos.distanceTo(self.chestPos);
        if (pDist < 8.5 && proj.vel.length() > 1) {
          const eta = pDist / proj.vel.length();
          if (eta <= 0.18 && !proj.isEnergyBall && Math.random() < (hard ? 0.45 : 0.14)) {
            inp.guard = true;
            inp.guardPressed = true;
            return inp;
          }
        }
      }
    }

    if (this.decisionTimer <= 0) {
      this.decisionTimer = hard
        ? 0.28 + Math.random() * 0.35
        : easy
          ? 0.9 + Math.random() * 0.9
          : 0.6 + Math.random() * 0.6;
      if (Math.random() < 0.45) this.strafeDir *= -1;

      if (self.ki < 110 && dist > 12) {
        this.tactic = 'charge';
      } else if (dist > 16) {
        this.tactic = Math.random() < (easy ? 0.45 : 0.68) ? 'approach' : self.ki < 350 ? 'charge' : 'strafe';
      } else if (dist < 4.8) {
        if (
          (target.state === 'attack' || target.state === 'heavy_attack') &&
          Math.random() < (hard ? 0.55 : easy ? 0.12 : 0.26)
        ) {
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

    const avoid = this.computeObstacleAvoid(self, target, destructibles);
    if (dy > 1.8) inp.moveUp = 0.85;
    else if (dy < -1.8) inp.moveUp = -0.85;
    if (avoid.blocked) {
      inp.moveRight = avoid.avoidRight;
      inp.moveUp = Math.max(inp.moveUp, avoid.avoidUp);
    }

    switch (this.tactic) {
      case 'approach':
        inp.moveForward = 1;
        if (!avoid.blocked) inp.moveRight = this.strafeDir * 0.25;
        if (dist > 9 && (self.ki > 20 || self.sparking)) {
          inp.dash = true;
          if (hard && dist > 20 && self.ki > 120) inp.hyperDash = true;
        }
        break;
      case 'strafe':
        inp.moveRight = avoid.blocked ? avoid.avoidRight : this.strafeDir;
        inp.moveForward = dist > 18 ? 0.55 : 0;
        break;
      case 'retreat':
        inp.moveForward = -0.8;
        inp.moveRight = avoid.blocked ? avoid.avoidRight : this.strafeDir * 0.5;
        break;
      case 'charge':
        inp.charge = true;
        break;
      case 'guard':
        inp.guard = true;
        if ((target.state === 'attack' || target.state === 'heavy_attack') && Math.random() < (hard ? 0.12 : 0.03)) {
          inp.guardPressed = true;
        }
        break;
    }

    // 近战连击
    if (dist < 4.6 && this.attackTick <= 0 && !inp.guard && !inp.charge) {
      if (self.comboStep >= 3 && Math.random() < (hard ? 0.52 : easy ? 0.18 : 0.38)) {
        inp.heavyPressed = true;
        inp.heavyReleased = true;
      } else {
        inp.attackPressed = true;
      }
      this.attackTick = hard ? 0.16 : easy ? 0.56 : 0.32;
    }

    // 远距离气弹
    if (
      dist > 8 &&
      dist < 40 &&
      this.blastTick <= 0 &&
      (self.ki > 30 || self.sparking) &&
      Math.random() < (hard ? 0.55 : easy ? 0.12 : 0.25)
    ) {
      inp.blastPressed = true;
      inp.blastReleased = true;
      this.blastTick = hard ? 0.62 : easy ? 1.85 : 1.25;
    }

    // 必杀技 / 终极技 / 战术技
    if (self.sparking && dist > 5 && dist < 38 && Math.random() < (hard ? 0.022 : easy ? 0.004 : 0.01)) {
      inp.skillSlotPressed = 'ultimate';
    } else if ((self.ki >= 210 || self.sparking) && dist > 6 && dist < 34 && Math.random() < (hard ? 0.014 : easy ? 0.002 : 0.006)) {
      inp.skillSlotPressed = Math.random() < 0.5 ? 'blast2_a' : 'blast2_b';
    } else if ((self.isClaude || self.isDeepSeek) && self.blastStock >= 2 && Math.random() < (hard ? 0.008 : 0.003)) {
      inp.skillSlotPressed = Math.random() < 0.5 ? 'blast1_a' : 'blast1_b';
    }

    return inp;
  }

  /**
   * 满血超级 AI 大脑（100% 公平规则，零作弊数值！）
   * 依靠帧级弹道 ETA 计算、完美弹反/Z反击/受身/对拼、破防识别、动态习惯适应、立体绕障与最优资源调度
   */
  private computeSuperAI(
    self: Fighter,
    target: Fighter,
    dt: number,
    projectiles: Projectile[],
    destructibles: Destructible[]
  ): FighterInput {
    const inp = emptyInput();
    const dist = self.pos.distanceTo(target.pos);
    const dy = target.pos.y - self.pos.y;
    const toTarget = target.pos.clone().sub(self.pos).setY(0).normalize();

    this.decisionTimer -= dt;
    this.attackTick -= dt;
    this.blastTick -= dt;
    if (this.decisionTimer <= 0) {
      this.decisionTimer = 0.14;
      this.strafeDir = Math.random() < 0.5 ? -1 : 1;
    }

    // 0) 动态读取玩家习惯（纯观察统计，零偷窥输入）
    this.superGuardBias = THREE.MathUtils.lerp(this.superGuardBias, target.state === 'guard' ? 1 : 0, dt * 1.4);
    this.superBlastBias = THREE.MathUtils.lerp(this.superBlastBias, target.state === 'blast' ? 1 : 0, dt * 1.4);
    this.superRushBias = THREE.MathUtils.lerp(this.superRushBias, target.state === 'dash' ? 1 : 0, dt * 1.4);

    // 1) 被击飞时：优先 Z-Vanish 反瞬移对踢，其次后半段必空中受身
    if (self.state === 'knockback') {
      if (self.stateTimer > 0.4 && target.vanishChaseCount > 0 && (self.ki >= 100 || self.sparking)) {
        inp.guardPressed = true;
        return inp;
      }
      if (self.stateTimer <= 0.44 && self.ki >= 10) {
        inp.dashPressed = true;
        return inp;
      }
      return inp;
    }

    // 2) 实时弹道 ETA 预测：常规气弹精准极限反弹（REFLECT!）；巨球/能量弹高速闪避！
    for (const proj of projectiles) {
      if (proj.owner === self.profile.id || proj.deflected) continue;
      const toSelf = self.chestPos.clone().sub(proj.pos);
      const pDist = toSelf.length();
      const spd = proj.vel.length();
      if (spd < 1 || pDist > 26) continue;
      const approaching = toSelf.normalize().dot(proj.vel.clone().normalize());
      if (approaching < 0.65) continue;
      const eta = pDist / spd;

      if (!proj.isEnergyBall && eta <= 0.15) {
        // 极限窗口按 U 原路反弹！
        inp.guard = true;
        inp.guardPressed = true;
        return inp;
      }
      if (proj.isEnergyBall && eta <= 0.72) {
        // 能量球横向超高速绕侧逃逸！
        inp.moveRight = this.strafeDir;
        inp.moveUp = self.pos.y < 14 ? 0.9 : -0.6;
        inp.dash = true;
        inp.hyperDash = self.ki > 20 || self.sparking;
        return inp;
      }
    }

    // 3) 玩家蓄力破防（lightCharging）：绝不站着吃破防，立刻冲刺绕背或打断！
    if (target.lightCharging && dist < 8.5) {
      if (dist < 4.4 && self.blastCooldown <= 0 && self.ki >= 25) {
        // 发一发打断或瞬间绕侧
        inp.moveRight = this.strafeDir;
        inp.dash = true;
        inp.hyperDash = self.ki > 60 || self.sparking;
        return inp;
      }
      inp.moveRight = this.strafeDir;
      inp.moveForward = -0.35;
      inp.dash = true;
      return inp;
    }

    // 4) 对手蓄大招/射波：有气直接开波拼 Beam Clash 或瞬移绕侧抓后摇！
    if (target.state === 'super_charge' || target.state === 'ult_charge' || target.state === 'super_fire' || target.state === 'ult_fire') {
      if (dist < 16 && target.state === 'super_charge' && self.attackCooldown <= 0) {
        inp.moveForward = 1;
        inp.dash = true;
        inp.hyperDash = true;
        if (dist < 4.8) inp.attackPressed = true;
        return inp;
      }
      if ((self.ki >= 200 || self.sparking) && Math.random() < 0.18 && dist < 44) {
        inp.skillSlotPressed = self.sparking ? 'ultimate' : 'blast2_a';
        return inp;
      }
      // 垂直+横向超高速绕出光束轴线！
      inp.moveRight = this.strafeDir;
      inp.moveUp = self.pos.y < 20 ? 0.85 : -0.85;
      inp.dash = true;
      inp.hyperDash = self.ki > 20 || self.sparking;
      return inp;
    }

    // 5) 近身防御与帧级反制（Z-Counter / 识破弹反）
    if ((target.state === 'attack' || target.state === 'heavy_attack') && dist < 5.2) {
      if (self.state === 'hitstun' && self.vanishCooldown <= 0 && (self.ki >= 25 || self.sparking)) {
        inp.guardPressed = true;
        return inp;
      }
      if (self.ki >= 40 && self.perceptionTimer <= 0 && target.state === 'attack' && dist < 4.2 && Math.random() < 0.25) {
        inp.perceptionPressed = true;
        return inp;
      }
      inp.guard = true;
      inp.guardPressed = true;
      return inp;
    }

    // 6) 击飞对手后的精准追击（固定留足 1 格保命反击气力！）
    if (self.vanishChaseWindow > 0 && self.vanishChaseDelay <= 0 && target.state === 'knockback') {
      if (self.sparking || self.ki >= 200 || (self.ki >= 100 && self.vanishChaseCount < 2)) {
        inp.attackPressed = true;
        inp.moveForward = self.pos.y > 16 ? -1 : 0; // 高空砸地制造地面弹坑与倒地
        return inp;
      }
    }

    // 7) 破防/硬直黄金输出窗口：毫不留情砸终极奥义 / 必杀技！
    if (target.state === 'guard_broken' || target.state === 'blind' || target.state === 'time_stopped') {
      if (self.sparking && dist < 40) {
        inp.skillSlotPressed = 'ultimate';
        return inp;
      }
      if (self.ki >= 200 && dist < 38) {
        inp.skillSlotPressed = self.isDeepSeek && self.deepSeekFormId === 'r' ? 'blast2_b' : 'blast2_b';
        return inp;
      }
      if (dist < 4.8) {
        inp.attackPressed = true;
        return inp;
      }
      inp.moveForward = 1;
      inp.dash = true;
      inp.hyperDash = true;
      return inp;
    }

    // 8) 战术技 & 变身时机管理（仅在安全距离 + Token 富裕时升阶）
    if ((self.isClaude || self.isDeepSeek) && self.canTransform('next').ok && dist > 11 && target.state !== 'dash') {
      if (self.blastStock >= 3 || (self.hp < 550 && self.blastStock >= 2)) {
        inp.transformAction = 'next';
        return inp;
      }
    }
    if ((self.isClaude || self.isDeepSeek) && self.blastStock >= 2 && self.autoDodgeCharges === 0 && self.tidalBarrierCharges === 0 && dist > 7) {
      if (Math.random() < 0.04) {
        inp.skillSlotPressed = self.isClaude && self.formId === 'opus' ? 'blast1_a' : 'blast1_a';
        return inp;
      }
    }

    // 9) 空蓝 / 低气保全：立刻利用地形拉开距离聚气进 Sparking!
    const lowKi = self.ki < 120 && !self.sparking;
    if (lowKi && dist < 18) {
      const avoid = this.computeObstacleAvoid(self, target, destructibles);
      inp.moveForward = -1;
      inp.moveRight = avoid.blocked ? avoid.avoidRight : this.strafeDir * 0.65;
      inp.moveUp = dy < 0 ? 0.8 : -0.4;
      inp.dash = true;
      return inp;
    }
    if ((self.ki < 220 || (self.ki >= 480 && !self.sparking)) && dist >= 18) {
      inp.charge = true;
      return inp;
    }

    // 10) 对付龟防玩家：主动蓄力 J 破防玻璃碎裂！
    if (this.superGuardBias > 0.45 && dist < 4.8 && !target.isBusyLocked()) {
      this.superChargeHold += dt;
      inp.attackHeld = true;
      if (this.superChargeHold >= 0.72) {
        inp.attackReleased = true;
        inp.attackHoldMs = this.superChargeHold * 1000;
        this.superChargeHold = 0;
      }
      return inp;
    } else {
      this.superChargeHold = 0;
    }

    // 11) 高效立体避障追踪压制
    const avoid = this.computeObstacleAvoid(self, target, destructibles);
    inp.moveUp = dy > 1.6 ? 0.9 : dy < -1.6 ? -0.9 : 0;
    if (avoid.blocked) {
      inp.moveRight = avoid.avoidRight;
      inp.moveUp = Math.max(inp.moveUp, avoid.avoidUp);
    }

    if (dist > 6.0) {
      inp.moveForward = 1;
      if (!avoid.blocked) inp.moveRight = this.strafeDir * (this.superBlastBias > 0.3 ? 0.7 : 0.2);
      inp.dash = true;
      inp.hyperDash = (self.ki > 160 || self.sparking) && (dist > 14 || self.sparking);

      // 远距偶发高精度气弹压制或突进技能抓后摇
      if (target.state === 'charge' && (self.ki >= 200 || self.sparking) && dist < 38) {
        inp.skillSlotPressed = 'blast2_b';
        return inp;
      }
      if (this.blastTick <= 0 && (self.ki >= 240 || self.sparking) && dist < 36) {
        inp.blastPressed = true;
        inp.blastReleased = true;
        inp.blastHoldMs = dist > 18 ? 650 : 0;
        this.blastTick = 0.52;
      }
    } else {
      // 近战黄金距离：极限快攻 + 完美派生 + 终结踢飞
      if (this.attackTick <= 0) {
        if (self.comboStep >= 4 && self.ki >= 160) {
          inp.heavyPressed = true;
          inp.heavyReleased = true;
        } else {
          inp.attackPressed = true;
        }
        this.attackTick = 0.13;
      }
      inp.moveForward = dist > 3.0 ? 0.8 : 0.1;
      // 微绕侧避免与玩家正面互拼
      if (target.state !== 'hitstun') {
        inp.moveRight = this.strafeDir * 0.45 * (toTarget.lengthSq() > 0 ? 1 : 0);
      }
    }

    // 12) Sparking 状态下高价值收割
    if (self.sparking && self.sparkingGauge < 28 && dist < 40 && !target.isBusyLocked()) {
      inp.skillSlotPressed = 'ultimate';
    }

    return inp;
  }
}
