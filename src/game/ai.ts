import * as THREE from 'three';
import type { ArenaPickup, Destructible } from './arena';
import { getDeepSeekSkill } from './data/deepseekData';
import type { SkillSlot } from './data/movesetTypes';
import type { Projectile } from './effects';
import type { Fighter, FighterInput } from './fighter';
import { DISTILL_TOKEN_LIMIT, type AiPersonality, type GameMode, type TrainingAiPreset } from './types';

const TRANSFORM_MIN_TOKEN = 200;
const TOKEN_RESERVE = DISTILL_TOKEN_LIMIT + 10;
const UPKEEP_SECONDS = 8;

function emptyInput(): FighterInput {
  return {
    moveForward: 0,
    moveRight: 0,
    moveUp: 0,
    dash: false,
    dashPressed: false,
    grabPressed: false,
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

interface AiSkillInfo {
  slot: SkillSlot;
  type: string;
  kiCost: number;
  stockCost: number;
  ready: boolean;
  clashable: boolean;
}

/**
 * 四档 AI 系统（完全公平规则：零锁血、零加攻防、零偷气偷 Token！）：
 * - easy（新兵 AI）：动作偏慢，极少防反，不变身，适合新手练连段
 * - pve（标准 AI）：会拉距聚气、绕障接近、适度防御/变身/拾取/对拼，有来有回
 * - hard（宗师 AI）：高速连段、双角色智能变身、主动对波/对冲对拼、蓄力击飞气弹、捡拾掉落物
 * - super_ai（满血超级 AI）：帧级 TAS 博弈大脑——弹道 ETA 预测极限反弹、
 *   BEAM/SPEED CLASH 智能迎撞或绕侧抓后摇、真实蓄力气弹与蓄力破防、资源争夺拾取、
 *   Z-Counter/识破弹反/Z-Vanish 反瞬移对拼、动态习惯适应，凭纯操作与决策压制人类！
 */
export class FighterAI {
  private decisionTimer = 0;
  private strafeDir = 1;
  private tactic: 'approach' | 'strafe' | 'charge' | 'guard' | 'retreat' | 'bait' = 'approach';
  private superBeat: 'neutral' | 'mixup' | 'bait' | 'preserve' | 'zoning' = 'neutral';
  private superBeatTimer = 0.55;
  private baitHold = 0;
  private attackTick = 0;
  private blastTick = 0;
  private superChargeHold = 0;
  private blastChargeHold = 0;
  private blastChargeTarget = 0.68;
  private clashPickCooldown = 0;
  private clashWantCommit = false;
  private beamReactKey = '';
  private beamReactDelay = 0;
  private beamReactChoice: 'pending' | 'clash' | 'guard' | 'evade' | 'eat' = 'pending';
  private aiVanishCooldown = 0;
  private superGuardBias = 0;
  private superBlastBias = 0;
  private superRushBias = 0;
  private superGrabBias = 0;
  // 滞后信念快照（~2.2s 更新一次，用于立回猜拳与读习惯）
  private adaptTimer = 0;
  private beliefGuard = 0.25;
  private beliefAttack = 0.3;
  private beliefGrab = 0.08;

  /** 帧率无关概率（以 60Hz 基准概率 p60 换算至当前 dt，避免随帧率变化） */
  private rollFrame(p60: number, dt: number): boolean {
    if (p60 <= 0) return false;
    if (p60 >= 1) return true;
    const eff = 1 - Math.pow(1 - p60, Math.max(0.25, Math.min(4, dt * 60)));
    return Math.random() < eff;
  }

  private getSkillInfo(self: Fighter, slot: SkillSlot): AiSkillInfo {
    if (self.isClaude || self.isGpt || self.isGemini) {
      const sk = self.getSkillBySlot(slot);
      if (!sk) {
        return { slot, type: 'none', kiCost: 9999, stockCost: 99, ready: false, clashable: false };
      }
      const kiCost = sk.cost.ki ?? 0;
      const stockCost = sk.cost.blastStock ?? 0;
      const ultOk = !sk.requirement.sparkingOnly || self.sparking;
      const notSpOk = !sk.requirement.notWhileSparking || !self.sparking;
      const kiOk = sk.requirement.sparkingOnly ? self.sparking : (self.sparking || self.ki >= this.attackBudget(self, kiCost));
      const stockOk = self.blastStock >= stockCost;
      const ready = ultOk && notSpOk && kiOk && stockOk;
      return {
        slot,
        type: sk.type,
        kiCost,
        stockCost,
        ready,
        clashable: sk.type === 'beam' || sk.type === 'energy_ball',
      };
    }

    if (self.isDeepSeek) {
      const sk = getDeepSeekSkill(self.deepSeekFormId, slot);
      const kiCost = sk.cost.kiPoints;
      const stockCost = sk.cost.blastStocks;
      const ultOk = !sk.isUltimate || self.sparking;
      const notSpOk = !sk.instantSparking || !self.sparking;
      const minKiOk = sk.instantSparking ? self.ki >= sk.instantSparking.minKiBeforeCast : true;
      const kiOk = sk.isUltimate ? self.sparking : (self.sparking || self.ki >= this.attackBudget(self, kiCost));
      const stockOk = self.blastStock >= stockCost;
      const ready = ultOk && notSpOk && minKiOk && kiOk && stockOk;
      return {
        slot,
        type: sk.type,
        kiCost,
        stockCost,
        ready,
        clashable: sk.type === 'beam' || sk.type === 'energy_ball',
      };
    }

    return { slot, type: 'none', kiCost: 9999, stockCost: 99, ready: false, clashable: false };
  }

  private findClashableSlot(self: Fighter): SkillSlot | null {
    const order: SkillSlot[] = self.sparking ? ['ultimate', 'blast2_a', 'blast2_b'] : ['blast2_a', 'blast2_b'];
    for (const slot of order) {
      const info = this.getSkillInfo(self, slot);
      if (info.ready && info.clashable) return slot;
    }
    return null;
  }

  private findRushSlot(self: Fighter): SkillSlot | null {
    for (const slot of ['blast2_b', 'blast2_a', 'ultimate'] as SkillSlot[]) {
      const info = this.getSkillInfo(self, slot);
      if (info.ready && info.type === 'rush_super') return slot;
    }
    return null;
  }

  private findBestOffenseSlot(self: Fighter, preferUlt: boolean, dist = 16): SkillSlot | null {
    if (preferUlt) {
      const ult = this.getSkillInfo(self, 'ultimate');
      if (ult.ready) return 'ultimate';
    }
    const candidates: AiSkillInfo[] = [];
    for (const slot of ['blast2_a', 'blast2_b'] as SkillSlot[]) {
      const info = this.getSkillInfo(self, slot);
      if (info.ready) candidates.push(info);
    }
    if (candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0].slot;
    // 按距离与技能类型动态分配权重（不再死板只放 blast2_b！）
    const score = (c: AiSkillInfo): number => {
      if (c.type === 'rush_super' || c.type === 'aoe_burst') return dist < 20 ? 1.45 : 0.75;
      if (c.type === 'beam' || c.type === 'energy_ball' || c.type === 'barrage') return dist >= 16 ? 1.35 : 0.85;
      return 1.0;
    };
    const w0 = score(candidates[0]);
    const w1 = score(candidates[1]);
    return Math.random() < w0 / (w0 + w1) ? candidates[0].slot : candidates[1].slot;
  }

  // 变身后出招尽量留出一次蒸馏加少量防御的 Token，突进技按命中后的全额费用计算。
  private attackBudget(self: Fighter, cost: number): number {
    if (!self.isTransformed() || cost <= 0) return cost;
    return Math.min(self.maxKi, cost + TOKEN_RESERVE);
  }

  private getBlast2ChargeTarget(self: Fighter): number {
    const a = this.getSkillInfo(self, 'blast2_a').kiCost;
    const b = this.getSkillInfo(self, 'blast2_b').kiCost;
    const valid = [a, b].filter((c) => c > 0 && c < 900);
    if (valid.length === 0) return 220;
    return Math.max(220, this.attackBudget(self, Math.min(...valid)));
  }

  // 读取目标形态的算力变化率。能自行恢复算力的形态无需额外预留。
  private upkeepReserve(self: Fighter, form = self.formId): number {
    return Math.max(0, -self.getTokenDrainRate(form)) * UPKEEP_SECONDS;
  }

  /** 在安全距离准备变身，优先用聚气补足 Token 和维持算力。 */
  private planFormAction(
    self: Fighter, target: Fighter, dist: number, inp: FighterInput, chance: number, dt: number
  ): boolean {
    if (self.isBusyLocked() || self.activeRush || self.freezeTimer > 0 || !self.lockedOn) return false;
    if (target.state === 'grab_lunge' || target.activeRush) return false;
    const down = target.state === 'knockback' || target.state === 'knockdown';
    if (!down && dist < 12) return false;

    const next = self.canTransform('next');
    const stock = self.blastStock + self.blastStockGauge;
    const canUpgrade = next.ok && next.target !== null;
    if (
      canUpgrade && self.ki >= TRANSFORM_MIN_TOKEN &&
      stock - next.cost >= this.upkeepReserve(self, next.target)
    ) {
      if (chance < 1 && !this.rollFrame(chance, dt)) return false;
      inp.transformAction = 'next';
      return true;
    }

    // 有机会变身却缺资源时主动聚气。已变身的角色也要在空槽前找机会续航。
    const low = self.isTransformed() && (self.ki < TOKEN_RESERVE + 40 || stock < this.upkeepReserve(self));
    if ((canUpgrade || low) && !self.sparking && (dist >= 12 || (down && dist >= 7))) {
      inp.charge = true;
      return true;
    }
    return false;
  }

  private availableStock(self: Fighter): number {
    const upkeep = this.upkeepReserve(self);
    const reserve = self.hp > 300 ? self.nextTransformCost : 0;
    return Math.min(self.blastStock - reserve, Math.floor(self.blastStock + self.blastStockGauge - upkeep));
  }

  private findSafeBlast1Slot(self: Fighter): SkillSlot | null {
    const available = this.availableStock(self);
    if (self.isGpt || self.isGemini) {
      if (available >= 2 && self.armorBuffTimer <= 0 && self.ki < 180) return 'blast1_b';
      if (available >= 1 && self.autoDodgeCharges === 0) return 'blast1_a';
      return null;
    }
    const hasBuff =
      self.autoDodgeCharges > 0 ||
      self.armorBuffTimer > 0 ||
      self.cotOverclockTimer > 0;
    const hasCounter =
      self.counterTimer > 0 ||
      self.causalCounterTimer > 0 ||
      self.tidalBarrierCharges > 0 ||
      self.autoDodgeCharges > 0;
    for (const slot of ['blast1_a', 'blast1_b'] as SkillSlot[]) {
      const info = this.getSkillInfo(self, slot);
      if (!info.ready) continue;
      if (available < info.stockCost) continue;
      if (info.type === 'instant_sparking' && !self.sparking) return slot;
      if (info.type === 'buff' && !hasBuff) return slot;
      if (info.type === 'counter' && !hasCounter) return slot;
    }
    return null;
  }

  private computeObstacleAvoid(
    self: Fighter,
    goalPos: THREE.Vector3,
    destructibles: Destructible[]
  ): { avoidRight: number; avoidUp: number; blocked: boolean } {
    const toGoal = goalPos.clone().sub(self.pos).setY(0);
    const dist = toGoal.length();
    if (dist < 1.5) return { avoidRight: 0, avoidUp: 0, blocked: false };
    const dir = toGoal.divideScalar(dist);
    const right = new THREE.Vector3(-dir.z, 0, dir.x);

    for (const b of destructibles) {
      if (b.state === 'falling' || b.state === 'destroyed') continue;
      if (self.pos.y > b.height + 1.0) continue;
      const toB = new THREE.Vector3(b.pos.x - self.pos.x, 0, b.pos.z - self.pos.z);
      const ahead = toB.dot(dir);
      if (ahead > 0 && ahead < Math.min(13, dist - 1.5)) {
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

  /** 将世界目标点转换为 engine.ts 使用的 (moveForward, moveRight, moveUp) 坐标系 */
  private steerToward(
    self: Fighter,
    target: Fighter,
    goalPos: THREE.Vector3,
    destructibles: Destructible[],
    inp: FighterInput
  ): void {
    const toEnemyFlat = target.pos.clone().sub(self.pos).setY(0);
    if (toEnemyFlat.lengthSq() < 0.01) toEnemyFlat.set(0, 0, 1);
    else toEnemyFlat.normalize();
    const rightAxis = new THREE.Vector3(-toEnemyFlat.z, 0, toEnemyFlat.x);

    const toGoalFlat = goalPos.clone().sub(self.pos).setY(0);
    if (toGoalFlat.lengthSq() > 0.04) {
      toGoalFlat.normalize();
      inp.moveForward = THREE.MathUtils.clamp(toGoalFlat.dot(toEnemyFlat), -1, 1);
      inp.moveRight = THREE.MathUtils.clamp(toGoalFlat.dot(rightAxis), -1, 1);
    }

    const dy = goalPos.y - self.pos.y;
    if (dy > 1.2) inp.moveUp = 0.9;
    else if (dy < -1.2) inp.moveUp = -0.9;

    const avoid = this.computeObstacleAvoid(self, goalPos, destructibles);
    if (avoid.blocked) {
      const toGoal = goalPos.clone().sub(self.pos).setY(0);
      if (toGoal.lengthSq() > 0.04) {
        toGoal.normalize();
        const goalRight = new THREE.Vector3(-toGoal.z, 0, toGoal.x);
        const steer = toGoal.multiplyScalar(0.35).addScaledVector(goalRight, avoid.avoidRight).normalize();
        inp.moveForward = THREE.MathUtils.clamp(steer.dot(toEnemyFlat), -1, 1);
        inp.moveRight = THREE.MathUtils.clamp(steer.dot(rightAxis), -1, 1);
      }
      inp.moveUp = Math.max(inp.moveUp, avoid.avoidUp);
    }
  }

  private findBestPickup(
    self: Fighter,
    target: Fighter,
    pickups: ArenaPickup[],
    maxDist: number,
    aggressive: boolean
  ): ArenaPickup | null {
    if (pickups.length === 0) return null;
    let best: ArenaPickup | null = null;
    let bestScore = 0;

    const needHp = self.hp < self.profile.maxHp * 0.88;
    const needToken =
      self.blastStock < 4 ||
      self.isTransformed();
    const needKi = !self.sparking && self.ki < 420;

    for (const pk of pickups) {
      if (pk.life <= 1.2) continue;
      const dSelf = self.pos.distanceTo(pk.pos);
      if (dSelf > maxDist) continue;
      const dTarget = target.pos.distanceTo(pk.pos);
      // 避免冲到敌人脸前白吃一套
      if (dTarget < 4.5 && dSelf > dTarget + 2 && !target.isBusyLocked()) continue;

      let value = 0;
      if (pk.kind === 'rice') {
        value = (needHp ? 1.8 : 0.7) + (needKi ? 0.6 : 0);
      } else if (pk.kind === 'token') {
        value = needToken ? 1.6 : aggressive ? 0.9 : 0.35;
      } else {
        value = needKi ? 1.2 : aggressive ? 0.55 : 0.2;
      }
      if (aggressive && dTarget < 12 && dSelf < dTarget + 4) {
        value += 0.45; // 抢资源不留给对手白嫖
      }
      const score = value / Math.max(4, dSelf);
      if (score > bestScore) {
        bestScore = score;
        best = pk;
      }
    }
    return best;
  }

  private isEnemyBeamOrBallThreat(
    self: Fighter,
    target: Fighter,
    projectiles: Projectile[]
  ): { threat: boolean; isProjectileBall: boolean; eta: number } {
    for (const proj of projectiles) {
      if (proj.owner === self.profile.id || proj.deflected || !proj.isEnergyBall) continue;
      const toSelf = self.chestPos.clone().sub(proj.pos);
      const pDist = toSelf.length();
      const spd = proj.vel.length();
      if (spd < 1 || pDist > 52) continue;
      const approaching = toSelf.normalize().dot(proj.vel.clone().normalize());
      if (approaching >= 0.55) {
        return { threat: true, isProjectileBall: true, eta: pDist / spd };
      }
    }

    const firingOrCharging =
      target.state === 'super_charge' ||
      target.state === 'ult_charge' ||
      target.state === 'super_fire' ||
      target.state === 'ult_fire';
    if (firingOrCharging) {
      const toSelf = self.chestPos.clone().sub(target.chestPos);
      const dist = toSelf.length();
      if (dist < 62 && dist > 1) {
        const facing = target.forward.dot(toSelf.divideScalar(dist));
        if (facing > 0.35) {
          return { threat: true, isProjectileBall: false, eta: dist / 95 };
        }
      }
    }
    return { threat: false, isProjectileBall: false, eta: 99 };
  }

  private isEnemyRushClashThreat(self: Fighter, target: Fighter): boolean {
    const enemyCharging = Boolean(target.activeRush) || (target.state === 'dash' && target.vel.length() > 26);
    if (!enemyCharging) return false;
    const toSelf = self.chestPos.clone().sub(target.chestPos);
    const dist = toSelf.length();
    if (dist > 22 || dist < 0.5) return false;
    const eDir = target.vel.lengthSq() > 1 ? target.vel.clone().normalize() : target.forward;
    return eDir.dot(toSelf.divideScalar(dist)) > 0.38;
  }

  private isEnemyGrabThreat(self: Fighter, target: Fighter): boolean {
    if (target.state !== 'grab_lunge') return false;
    const toSelf = self.chestPos.clone().sub(target.chestPos);
    const dist = toSelf.length();
    return dist <= 16 && dist > 0.3 && target.forward.dot(toSelf.divideScalar(dist)) > 0.35;
  }

  private resetBlastCharge(): void {
    this.blastChargeHold = 0;
  }

  public computeInput(
    self: Fighter,
    target: Fighter,
    dt: number,
    mode: GameMode,
    trainingPreset: TrainingAiPreset = 'dummy',
    projectiles: Projectile[] = [],
    destructibles: Destructible[] = [],
    pickups: ArenaPickup[] = [],
    personality: AiPersonality = 'balanced'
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
      return this.computeSuperAI(self, target, dt, projectiles, destructibles, pickups, personality);
    }

    const easy = mode === 'easy';
    const hard = mode === 'hard' || (mode === 'training' && trainingPreset === 'aggressive');
    const isSteady = personality === 'steady';
    const isRushdown = personality === 'rushdown';
    const isDistiller = personality === 'distiller';
    const dist = self.pos.distanceTo(target.pos);
    const dy = target.pos.y - self.pos.y;

    this.decisionTimer -= dt;
    this.attackTick -= dt;
    this.blastTick -= dt;
    this.clashPickCooldown = Math.max(0, this.clashPickCooldown - dt);
    this.aiVanishCooldown = Math.max(0, this.aiVanishCooldown - dt);

    // 丢失锁定：公平遵守脱锁机制，绕障升空或短停聚气扩大气息搜索范围重锁！
    if (!self.lockedOn && !easy) {
      if (self.blindTimer <= 0 && self.sightBlocked) {
        inp.moveUp = self.pos.y < 24 ? 0.85 : 0.2;
        inp.moveRight = this.strafeDir * 0.85;
        inp.dash = self.ki > 25 || self.sparking;
      } else {
        inp.charge = self.ki < self.maxKi - 1;
        inp.moveRight = this.strafeDir * 0.5;
      }
      return inp;
    }

    // 正在真实长按蓄力气弹时：遇威胁或受击立即取消，否则蓄至目标时长松手轰倒对手
    if (this.blastChargeHold > 0) {
      const threat = this.isEnemyBeamOrBallThreat(self, target, projectiles);
      if (
        threat.threat ||
        this.isEnemyRushClashThreat(self, target) ||
        dist < 7 ||
        (self.state !== 'idle' && self.state !== 'move')
      ) {
        this.resetBlastCharge();
      } else {
        this.blastChargeHold += dt;
        inp.blastHeld = true;
        inp.blastHoldMs = Math.min(1200, this.blastChargeHold * 1000);
        if (this.blastChargeHold >= this.blastChargeTarget) {
          inp.blastReleased = true;
          inp.blastHoldMs = Math.min(1200, this.blastChargeHold * 1000);
          this.resetBlastCharge();
          this.blastTick = hard ? 0.78 : 1.35;
        }
        return inp;
      }
    }

    // 1.5) 角色专属博弈：激活因果回响 / 故事改写 / 韵律感知后短暂停步钓对手出手！
    if (!easy && (self.causalCounterTimer > 0 || self.counterTimer > 0) && dist < 12) {
      inp.moveRight = this.strafeDir * 0.25;
      return inp;
    }

    // 更新观察记忆（用于立回猜拳）
    this.adaptTimer -= dt;
    this.superGuardBias = THREE.MathUtils.lerp(this.superGuardBias, target.state === 'guard' ? 1 : 0, dt * 0.8);
    this.superBlastBias = THREE.MathUtils.lerp(this.superBlastBias, target.state === 'blast' ? 1 : 0, dt * 0.8);
    this.superGrabBias = THREE.MathUtils.lerp(this.superGrabBias, target.state === 'grab_lunge' ? 1 : 0, dt * 0.8);
    if (this.adaptTimer <= 0) {
      this.adaptTimer = 2.2;
      this.beliefGuard = this.superGuardBias;
      this.beliefAttack = target.state === 'attack' || target.state === 'heavy_attack' ? 0.65 : 0.25;
      this.beliefGrab = this.superGrabBias;
    }

    // 2) 被击飞时的空中受身（hard 会稳定受身，pve 偶尔）
    if (self.state === 'knockback' && self.stateTimer <= 0.42 && self.ki >= 10) {
      if (Math.random() < (hard ? 0.3 : easy ? 0.02 : 0.08)) {
        inp.dashPressed = true;
        return inp;
      }
    }

    // 3) 击飞对手后的瞬移追击（支持 ↑抽飞砸楼 / ↓下砸造坑 / ←→横绕背踢！）
    if (self.vanishChaseWindow > 0 && self.vanishChaseDelay <= 0 && target.state === 'knockback') {
      const chaseCost = 100 + self.vanishChaseCount * 25;
      if ((self.sparking || self.ki >= this.attackBudget(self, chaseCost)) && Math.random() < (hard ? 0.34 : easy ? 0.03 : 0.12)) {
        inp.attackPressed = true;
        if (target.pos.y > 12) inp.moveForward = -1;
        else if (Math.random() < 0.45) inp.moveForward = 1;
        else inp.moveRight = this.strafeDir;
        return inp;
      }
    }

    // 3.5) 耗气冲刺取消（Dash Cancel）：连段/重击命中后按 K 耗半格气突进延连！
    if (
      !easy &&
      (self.state === 'attack' || self.state === 'heavy_attack') &&
      self.attackHasHit &&
      (self.ki >= 180 || self.sparking) &&
      (self.state === 'heavy_attack' || self.comboStep >= 3) &&
      Math.random() < (isRushdown ? 0.32 : hard ? 0.14 : 0.04)
    ) {
      inp.dashPressed = true;
      return inp;
    }

    // 4) 对手释放光束 / 巨型能量球：主动识别并触发真实 BEAM CLASH 或绕侧闪避
    const beamThreat = this.isEnemyBeamOrBallThreat(self, target, projectiles);
    if (beamThreat.threat) {
      const clashSlot = this.findClashableSlot(self);
      if (this.clashPickCooldown <= 0) {
        this.clashPickCooldown = hard ? 0.9 : 1.5;
        this.clashWantCommit = Boolean(clashSlot) && Math.random() < (hard ? 0.42 : easy ? 0.04 : 0.18);
      }
      if (this.clashWantCommit && clashSlot) {
        inp.skillSlotPressed = clashSlot;
        this.clashWantCommit = false;
        return inp;
      }
      if (!easy && beamThreat.eta < 0.85) {
        inp.moveRight = this.strafeDir;
        inp.moveUp = self.pos.y < 14 ? 0.7 : -0.5;
        inp.dash = true;
        inp.hyperDash = hard && (self.ki > 80 || self.sparking);
        return inp;
      }
    }

    // 5) 对手爆气冲刺 / O+K 超高速冲刺 / 肉身突进技能对撞 => 主动迎撞触发 SPEED CLASH 或侧闪
    if (!easy && this.isEnemyRushClashThreat(self, target)) {
      if (this.clashPickCooldown <= 0) {
        this.clashPickCooldown = hard ? 0.9 : 1.6;
        this.clashWantCommit = Math.random() < (hard ? 0.45 : 0.22);
      }
      if (this.clashWantCommit && (self.ki > 30 || self.sparking)) {
        inp.moveForward = 1;
        inp.dash = true;
        inp.hyperDash = true;
        return inp;
      }
      inp.moveRight = this.strafeDir;
      inp.dash = true;
      return inp;
    }

    // 5.5) 对手扑抓蒸馏（grab_lunge）：贴近瞬间卡点按 U 甩开（Grab Tech!），远点横闪或开火打断
    if (!easy && this.isEnemyGrabThreat(self, target)) {
      if (dist <= 5.4 && Math.random() < (hard ? (isSteady ? 0.42 : 0.28) : 0.08)) {
        inp.guard = true;
        inp.guardPressed = true;
        return inp;
      }
      if (Math.random() < (hard ? 0.65 : 0.22)) {
        if (dist > 5 && self.blastCooldown <= 0 && (self.ki >= 20 || self.sparking) && Math.random() < 0.4) {
          inp.blastPressed = true;
          inp.blastReleased = true;
          return inp;
        }
        inp.moveRight = this.strafeDir;
        inp.dash = true;
        inp.hyperDash = hard && (self.ki > 50 || self.sparking);
        return inp;
      }
    }

    // 5.6) 主动双击冲刺扑抓蒸馏（受 AI 性格加成：蒸馏猎手大幅提高频率！）
    const canRevertSnipe = target.isTransformed() && target.ki > 0 && target.ki <= DISTILL_TOKEN_LIMIT;
    if (!easy && self.grabCooldown <= 0 && dist >= 3.5 && dist <= (isDistiller ? 13.5 : 12) && !target.isBusyLocked()) {
      const targetGuarding = target.state === 'guard';
      const needTokens = self.ki < (isDistiller ? 400 : 200) && target.ki > 0;
      const distMul = isDistiller ? 2.8 : isRushdown ? 1.15 : isSteady ? 0.55 : 1.0;
      const wantGrab =
        (targetGuarding && (hard ? 0.045 : 0.015) * distMul) ||
        (canRevertSnipe && (hard ? 0.055 : 0.012) * distMul) ||
        (needTokens && (hard ? 0.02 : 0.006) * distMul);
      if (wantGrab && Math.random() < Math.min(0.45, wantGrab)) {
        inp.grabPressed = true;
        return inp;
      }
    }

    // 6) 探测即将击中的常规/蓄力气功弹（技能气弹不可弹反，改为防御或冲刺避让）
    if (!easy) {
      for (const proj of projectiles) {
        if (proj.owner === self.profile.id || proj.deflected || proj.isEnergyBall) continue;
        const pDist = proj.pos.distanceTo(self.chestPos);
        if (pDist < 10.5 && proj.vel.length() > 1) {
          const toSelf = self.chestPos.clone().sub(proj.pos).normalize();
          if (toSelf.dot(proj.vel.clone().normalize()) < 0.55) continue;
          const eta = pDist / proj.vel.length();
          if (proj.isSkill) {
            if (eta <= 0.3 && Math.random() < (hard ? 0.55 : 0.2)) {
              inp.moveRight = this.strafeDir;
              inp.dash = hard && (self.ki > 25 || self.sparking);
              return inp;
            }
            continue;
          }
          const reactProb = proj.causesHitstun ? (hard ? 0.52 : 0.16) : (hard ? 0.45 : 0.14);
          if (eta <= 0.18 && Math.random() < reactProb) {
            inp.guard = true;
            inp.guardPressed = true;
            return inp;
          }
        }
      }
    }

    // 先应对来袭光束、冲刺和抓取，再判断是否适合升阶或补充资源。
    if (!easy && !beamThreat.threat && this.planFormAction(self, target, dist, inp, hard ? 0.09 : 0.025, dt)) return inp;

    // 7) 安全状态下主动捡拾废墟掉落物（Token / 算力块 / 大碗米饭）
    if (!easy && (dist > 10 || target.state === 'knockdown' || target.state === 'knockback')) {
      const pk = this.findBestPickup(self, target, pickups, hard ? 22 : 16, hard);
      if (pk) {
        this.steerToward(self, target, pk.pos, destructibles, inp);
        inp.dash = self.pos.distanceTo(pk.pos) > 6 && (self.ki > 20 || self.sparking);
        return inp;
      }
    }

    if (this.decisionTimer <= 0) {
      this.decisionTimer = hard
        ? 0.28 + Math.random() * 0.35
        : easy
          ? 0.9 + Math.random() * 0.9
          : 0.6 + Math.random() * 0.6;
      if (Math.random() < 0.45) this.strafeDir *= -1;

      if (self.ki < (isSteady ? 190 : 110) && dist > (isSteady ? 9 : 12)) {
        this.tactic = 'charge';
      } else if (!easy && self.isTransformed() && self.ki < 110 && !self.sparking) {
        this.tactic = 'retreat'; // 空蓝保全变身形态！
      } else if (dist > 16) {
        this.tactic = Math.random() < (easy ? 0.45 : isRushdown ? 0.72 : isSteady ? 0.42 : 0.56) ? 'approach' : self.ki < 350 ? 'charge' : 'strafe';
      } else if (dist < 4.8) {
        if (
          (target.state === 'attack' || target.state === 'heavy_attack') &&
          Math.random() < (hard ? (isSteady ? 0.72 : isRushdown ? 0.35 : 0.55) : easy ? 0.12 : 0.26)
        ) {
          this.tactic = 'guard';
        } else {
          this.tactic = 'approach';
        }
      } else {
        const r = Math.random();
        if (r < (isRushdown ? 0.52 : 0.32)) this.tactic = 'approach';
        else if (r < 0.64) this.tactic = 'strafe';
        else if (!easy && r < 0.8) this.tactic = 'bait';
        else if (r < 0.9 && self.ki < 340) this.tactic = 'charge';
        else this.tactic = 'retreat';
      }
    }

    const avoid = this.computeObstacleAvoid(self, target.pos, destructibles);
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
        inp.moveForward = dist > 18 ? 0.55 : dist < 8.5 ? -0.45 : 0;
        break;
      case 'bait':
        this.baitHold += dt;
        if (target.state === 'attack' || target.state === 'heavy_attack' || target.state === 'grab_lunge') {
          this.tactic = 'approach';
          this.baitHold = 0;
          inp.moveRight = avoid.blocked ? avoid.avoidRight : this.strafeDir;
          inp.dash = hard;
        } else if (this.baitHold < 0.32) {
          inp.moveForward = 0.5;
          inp.moveRight = this.strafeDir * 0.8;
        } else {
          inp.moveForward = -0.35;
          if (self.ki < 460 && Math.random() < 0.4) inp.charge = true;
        }
        if (this.baitHold > 0.65) this.baitHold = 0;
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

    // 近战连击（停手陷阱 / 蒸馏吸空 Token / 破防重击）
    if (!easy && self.grabCooldown <= 0 && dist <= 11.5 && dist > 4.2 && canRevertSnipe && Math.random() < (hard ? 0.14 : 0.05)) {
      inp.grabPressed = true;
      return inp;
    }
    if (dist < 4.6 && this.attackTick <= 0 && !inp.guard && !inp.charge) {
      if (!easy && this.beliefAttack > 0.45 && self.comboStep === 2 && Math.random() < (hard ? 0.32 : 0.14)) {
        inp.guard = true; // J2 停手陷阱骗对手乱按！
        this.attackTick = 0.2;
      } else if (self.comboStep >= 1 && Math.random() < (hard ? (self.comboStep >= 3 || this.beliefGuard > 0.35 ? 0.52 : 0.24) : easy ? 0.14 : 0.26)) {
        inp.heavyPressed = true;
        inp.heavyReleased = true;
        this.attackTick = hard ? 0.18 : easy ? 0.56 : 0.32;
      } else {
        inp.attackPressed = true;
        this.attackTick = hard ? 0.16 : easy ? 0.56 : 0.32;
      }
    }

    // 远距离气弹：pve/hard 适度真实长按蓄力发射击飞倒地强气弹（420~1200ms）
    if (
      dist > 8 &&
      dist < 40 &&
      this.blastTick <= 0 &&
      (self.ki > this.attackBudget(self, 35) || self.sparking) &&
      !inp.guard && !inp.charge &&
      Math.random() < (hard ? 0.55 : easy ? 0.12 : 0.25)
    ) {
      const wantCharged =
        !easy &&
        dist >= 12 &&
        (self.ki >= this.attackBudget(self, 70) || self.sparking) &&
        Math.random() < (hard ? (target.state === 'charge' ? 0.65 : 0.35) : 0.22);
      if (wantCharged) {
        this.blastChargeHold = dt;
        this.blastChargeTarget = hard ? 0.62 + Math.random() * 0.34 : 0.52 + Math.random() * 0.22;
        inp.blastPressed = true;
        inp.blastHeld = true;
        inp.blastHoldMs = Math.min(1200, this.blastChargeHold * 1000);
        return inp;
      }
      inp.blastPressed = true;
      inp.blastReleased = true;
      this.blastTick = hard ? 0.62 : easy ? 1.85 : 1.25;
    }

    // 必杀技 / 终极技 / 战术技（frames 归一化，杜绝高刷新率翻倍狂放！）
    if (self.sparking && dist > 5 && dist < 38 && this.rollFrame(hard ? 0.022 : easy ? 0.004 : 0.01, dt)) {
      const ult = this.getSkillInfo(self, 'ultimate');
      if (ult.ready) inp.skillSlotPressed = 'ultimate';
    } else if (dist > 6 && dist < 34 && this.rollFrame(hard ? 0.016 : easy ? 0.002 : 0.007, dt)) {
      const offSlot = this.findBestOffenseSlot(self, false, dist);
      if (offSlot) inp.skillSlotPressed = offSlot;
    } else if (self.blastStock >= 1 && this.rollFrame(hard ? 0.009 : 0.003, dt)) {
      const b1 = this.findSafeBlast1Slot(self);
      if (b1) inp.skillSlotPressed = b1;
    }

    return inp;
  }

  /**
   * 满血超级 AI 大脑（100% 公平规则，零作弊数值！）
   * 依靠帧级弹道 ETA 计算、完美弹反/Z反击/受身/对拼、真实长按蓄力、破防识别、资源争夺与立体绕障
   */
  private computeSuperAI(
    self: Fighter,
    target: Fighter,
    dt: number,
    projectiles: Projectile[],
    destructibles: Destructible[],
    pickups: ArenaPickup[],
    personality: AiPersonality = 'balanced'
  ): FighterInput {
    const inp = emptyInput();
    const isSteady = personality === 'steady';
    const isRushdown = personality === 'rushdown';
    const isDistiller = personality === 'distiller';
    const dist = self.pos.distanceTo(target.pos);
    const dy = target.pos.y - self.pos.y;
    const toTarget = target.pos.clone().sub(self.pos).setY(0).normalize();

    this.decisionTimer -= dt;
    this.attackTick -= dt;
    this.blastTick -= dt;
    this.clashPickCooldown = Math.max(0, this.clashPickCooldown - dt);
    this.aiVanishCooldown = Math.max(0, this.aiVanishCooldown - dt);
    if (this.decisionTimer <= 0) {
      this.decisionTimer = 0.14;
      this.strafeDir = Math.random() < 0.5 ? -1 : 1;
    }

    // 丢失锁定：零作弊遵守脱锁规则，升空绕障或聚气扩窗搜敌！
    if (!self.lockedOn) {
      this.resetBlastCharge();
      this.superChargeHold = 0;
      if (self.blindTimer <= 0 && self.sightBlocked) {
        inp.moveUp = self.pos.y < 26 ? 0.9 : 0.15;
        inp.moveRight = this.strafeDir * 0.9;
        inp.dash = self.ki > 25 || self.sparking;
      } else {
        inp.charge = true;
      }
      return inp;
    }

    // 0) 动态读取玩家习惯（纯观察统计，零偷窥输入）+ 滞后记忆信念更新
    this.superGuardBias = THREE.MathUtils.lerp(this.superGuardBias, target.state === 'guard' ? 1 : 0, dt * 1.4);
    this.superBlastBias = THREE.MathUtils.lerp(this.superBlastBias, target.state === 'blast' ? 1 : 0, dt * 1.4);
    this.superRushBias = THREE.MathUtils.lerp(this.superRushBias, target.state === 'dash' ? 1 : 0, dt * 1.4);
    this.superGrabBias = THREE.MathUtils.lerp(this.superGrabBias, target.state === 'grab_lunge' ? 1 : 0, dt * 1.4);
    this.adaptTimer -= dt;
    if (this.adaptTimer <= 0) {
      this.adaptTimer = 2.0;
      this.beliefGuard = this.superGuardBias;
      this.beliefAttack = target.state === 'attack' || target.state === 'heavy_attack' ? 0.65 : 0.28;
      this.beliefGrab = this.superGrabBias;
    }
    this.superBeatTimer -= dt;
    const foeKillableTrans = target.isTransformed() && target.ki > 0 && target.ki <= DISTILL_TOKEN_LIMIT;
    if (this.superBeatTimer <= 0) {
      if (self.isTransformed() && self.ki < 115 && !self.sparking) {
        this.superBeat = 'preserve';
        this.superBeatTimer = 0.7;
      } else if (foeKillableTrans && dist < 18 && self.grabCooldown <= 0) {
        this.superBeat = 'mixup';
        this.superBeatTimer = 0.55;
      } else if (dist > 15) {
        this.superBeat = Math.random() < 0.45 ? 'neutral' : 'mixup';
        this.superBeatTimer = 0.48 + Math.random() * 0.45;
      } else {
        const r = Math.random();
        this.superBeat = r < 0.24 ? 'zoning' : r < 0.44 ? 'neutral' : r < 0.80 ? 'mixup' : 'bait';
        this.superBeatTimer = this.superBeat === 'zoning' ? 1.4 + Math.random() * 0.7 : 0.38 + Math.random() * 0.42;
      }
    }

    // 0.5) 边冲边蓄重拳：远距持续冲刺蓄力，进贴脸射程、满蓄或遇大招/能量球威胁时主动松手解除蓄冲！
    if (self.dashSmashCharging && !self.isBusyLocked()) {
      const beamDanger = this.isEnemyBeamOrBallThreat(self, target, projectiles).threat;
      const reach = 4.75 * self.getEffectiveStats().reachMul;
      const shouldRelease =
        beamDanger ||
        (dist <= reach && self.dashSmashChargeTime >= 0.18) ||
        self.dashSmashChargeTime >= 1.1;
      if (shouldRelease) {
        inp.attackHeld = false;
        inp.attackReleased = true;
        inp.attackHoldMs = self.dashSmashChargeTime * 1000;
      } else {
        inp.dash = true;
        inp.hyperDash = self.isHyperDashing;
        inp.attackHeld = true;
        inp.moveForward = 1;
      }
      return inp;
    }

    // 1) 被击飞 / 晕眩 / 倒地 / 气竭：狂按加速脱离，hitstun 首帧允许 Z-Counter 绕背，倒地遇压制主动 4 向翻滚受身！
    if (
      self.state === 'hitstun' ||
      self.state === 'gut_stun' ||
      self.state === 'ki_exhausted' ||
      self.state === 'knockdown' ||
      self.state === 'guard_broken'
    ) {
      this.resetBlastCharge();
      this.superChargeHold = 0;
      if (self.state === 'hitstun' && self.stateTimer >= 0.14 && self.vanishCooldown <= 0 && this.aiVanishCooldown <= 0 && (self.ki >= 45 || self.sparking) && this.rollFrame(0.24, dt)) {
        this.aiVanishCooldown = 1.6;
        inp.guardPressed = true;
        return inp;
      }
      if (self.state === 'knockdown' && dist < 9 && this.rollFrame(0.32, dt)) {
        inp.moveRight = this.strafeDir;
        inp.moveForward = -0.6;
        inp.dashPressed = true;
        return inp;
      }
      if (this.rollFrame(self.state === 'ki_exhausted' ? 0.48 : 0.26, dt)) {
        inp.attackPressed = true;
      }
      if (self.state !== 'hitstun') return inp;
    }
    if (self.state === 'knockback') {
      this.resetBlastCharge();
      this.superChargeHold = 0;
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

    // 2) 实时弹道 ETA 预测：常规气弹与蓄力强气弹精准极限反弹（REFLECT!）；巨球优先考虑对波或高速绕侧！
    for (const proj of projectiles) {
      if (proj.owner === self.profile.id || proj.deflected) continue;
      const toSelf = self.chestPos.clone().sub(proj.pos);
      const pDist = toSelf.length();
      const spd = proj.vel.length();
      if (spd < 1 || pDist > 34) continue;
      const approaching = toSelf.normalize().dot(proj.vel.clone().normalize());
      if (approaching < 0.6) continue;
      const eta = pDist / spd;

      if (!proj.isEnergyBall && !proj.isSkill && eta <= 0.15) {
        // 单次弹体感知：每颗普通气弹只判定一次弹反，保留极高水准但不做 0 帧 100% 脚本必反！
        this.resetBlastCharge();
        if (!proj.aiSeen) {
          proj.aiSeen = true;
          if (Math.random() < 0.84) {
            inp.guard = true;
            inp.guardPressed = true;
            return inp;
          }
        }
        inp.guard = true;
        return inp;
      }
      if (!proj.isEnergyBall && proj.isSkill && eta <= 0.36) {
        // 技能气弹不可弹反，高速绕侧冲刺躲避或稳防硬接！
        this.resetBlastCharge();
        if (self.ki > 22 || self.sparking) {
          inp.moveRight = this.strafeDir;
          inp.moveUp = self.pos.y < 14 ? 0.7 : -0.5;
          inp.dash = true;
          inp.hyperDash = eta <= 0.22;
        } else {
          inp.guard = true;
        }
        return inp;
      }
      if (proj.isEnergyBall && eta <= 0.85) {
        this.resetBlastCharge();
        const clashSlot = this.findClashableSlot(self);
        if (this.clashPickCooldown <= 0 && clashSlot && pDist > 12 && self.hp >= target.hp * 0.65) {
          this.clashPickCooldown = 1.0;
          this.clashWantCommit = Math.random() < 0.42;
        }
        if (this.clashWantCommit && clashSlot && pDist > 12) {
          inp.skillSlotPressed = clashSlot;
          this.clashWantCommit = false;
          return inp;
        }
        // 能量球横向超高速绕侧逃逸！
        inp.moveRight = this.strafeDir;
        inp.moveUp = self.pos.y < 14 ? 0.9 : -0.6;
        inp.dash = true;
        inp.hyperDash = self.ki > 20 || self.sparking;
        return inp;
      }
    }

    // 3) 玩家蓄力重击（lightCharging）：半蓄可稳防；接近满蓄（≥0.82s 会碎盾破防！）优先高速侧闪抓后摇！
    if (target.lightCharging && dist < 8.5) {
      this.resetBlastCharge();
      const dangerBreak = target.lightChargeTime >= 0.82;
      if (!dangerBreak && dist < 4.8 && Math.random() < (isSteady ? 0.68 : 0.45)) {
        inp.guard = true;
        inp.guardPressed = true;
        return inp;
      }
      inp.moveRight = this.strafeDir;
      inp.moveForward = dangerBreak ? -0.6 : -0.3;
      inp.dash = true;
      inp.hyperDash = dangerBreak || self.ki > 60 || self.sparking;
      return inp;
    }

    // 4) 对手蓄大招/射波：真实反应延迟 + 非 100% 躲避（优先对波/架防/偶有吃波，大幅提升观赏性！）
    const beamThreat = this.isEnemyBeamOrBallThreat(self, target, projectiles);
    if (beamThreat.threat) {
      this.resetBlastCharge();
      const key = `${target.profile.id}:${target.state}:${Math.round(target.pos.x)}:${Math.round(target.pos.z)}`;
      if (!this.beamReactKey || !this.beamReactKey.startsWith(`${target.profile.id}:${target.state}`)) {
        this.beamReactKey = key;
        this.beamReactDelay = 0.13 + Math.random() * 0.11;
        this.beamReactChoice = 'pending';
      }
      if (this.beamReactDelay > 0) {
        this.beamReactDelay -= dt;
        // 反应延迟期间保持当前姿态或缓慢移动，不再 0 帧必闪！
        inp.moveForward = dist < 14 ? 0.5 : 0;
        return inp;
      }
      if (this.beamReactChoice === 'pending') {
        const clashSlot = this.findClashableSlot(self);
        const r = Math.random();
        if (clashSlot && dist >= 10 && dist < 56 && r < 0.54) {
          this.beamReactChoice = 'clash';
        } else if (dist < 13) {
          this.beamReactChoice = r < 0.58 ? (Math.random() < 0.72 ? 'guard' : 'eat') : 'evade';
        } else {
          this.beamReactChoice = r < 0.34 ? 'guard' : r < 0.90 ? 'evade' : 'eat';
        }
      }
      if (this.beamReactChoice === 'clash') {
        const clashSlot = this.findClashableSlot(self);
        if (clashSlot && dist < 56) {
          inp.skillSlotPressed = clashSlot;
          this.beamReactKey = '';
          return inp;
        }
        this.beamReactChoice = 'guard';
      }
      if (this.beamReactChoice === 'guard') {
        inp.guard = true;
        return inp;
      }
      if (this.beamReactChoice === 'eat') {
        // 迟疑硬吃/迎面硬刚！
        inp.moveForward = dist < 14 ? 0.6 : 0;
        return inp;
      }
      // evade：垂直+横向侧闪
      inp.moveRight = this.strafeDir;
      inp.moveUp = self.pos.y < 20 ? 0.85 : -0.85;
      inp.dash = true;
      inp.hyperDash = self.ki > 20 || self.sparking;
      return inp;
    } else if (this.beamReactKey) {
      this.beamReactKey = '';
      this.beamReactDelay = 0;
      this.beamReactChoice = 'pending';
    }

    // 5) 对手高速爆气冲刺 / O+K 超高速冲刺 / 肉身突进技能袭来 => 智能触发 SPEED CLASH 或绕侧抓后摇！
    if (this.isEnemyRushClashThreat(self, target)) {
      this.resetBlastCharge();
      if (this.clashPickCooldown <= 0) {
        this.clashPickCooldown = 0.75;
        const wantClash = (self.sparking || self.ki >= 80) && Math.random() < (this.superRushBias > 0.35 ? 0.55 : 0.42);
        this.clashWantCommit = wantClash;
      }
      if (this.clashWantCommit) {
        const rushSlot = dist > 8 ? this.findRushSlot(self) : null;
        if (rushSlot && self.ki >= 260) {
          inp.skillSlotPressed = rushSlot;
          this.clashWantCommit = false;
          return inp;
        }
        inp.moveForward = 1;
        inp.dash = true;
        inp.hyperDash = true;
        return inp;
      }
      // 侧向高速闪避，等对方突进收招抓后摇！
      inp.moveRight = this.strafeDir;
      inp.moveUp = self.pos.y < 14 ? 0.65 : -0.5;
      inp.dash = true;
      inp.hyperDash = self.ki > 30 || self.sparking;
      return inp;
    }

    // 5.5) 对手扑抓蒸馏（grab_lunge）：零作弊帧级应对（贴近卡点按 U 甩开 Grab Tech / 识破 / 侧闪打断！）
    if (this.isEnemyGrabThreat(self, target)) {
      this.resetBlastCharge();
      if (dist <= 5.6 && Math.random() < (isSteady ? 0.82 : 0.68)) {
        inp.guard = true;
        inp.guardPressed = true;
        return inp;
      }
      if (dist <= 4.6 && self.ki >= 25 && self.perceptionTimer <= 0 && Math.random() < 0.4) {
        inp.perceptionPressed = true;
        return inp;
      }
      if (dist > 5.0 && self.blastCooldown <= 0 && (self.ki >= 20 || self.sparking) && Math.random() < 0.45) {
        inp.blastPressed = true;
        inp.blastReleased = true;
        return inp;
      }
      inp.moveRight = this.strafeDir;
      inp.moveUp = self.pos.y < 16 ? 0.7 : -0.6;
      inp.dash = true;
      inp.hyperDash = self.ki > 20 || self.sparking;
      return inp;
    }

    // 5.6) 主动扑抓蒸馏：狙击快枯竭的变身对手 / 撕开龟防 / 补充自身 Token！
    if (self.grabCooldown <= 0 && dist >= 3.2 && dist <= (isDistiller ? 15 : 13.5) && !target.isBusyLocked()) {
      const punishGuard = target.state === 'guard' || this.superGuardBias > 0.42;
      const needTokens = self.ki < (isDistiller ? 400 : 200);
      const distMul = isDistiller ? 2.4 : isSteady ? 0.65 : 1.0;
      if (
        (foeKillableTrans && Math.random() < Math.min(0.45, 0.16 * distMul)) ||
        (punishGuard && dist <= 11.5 && Math.random() < Math.min(0.4, 0.12 * distMul)) ||
        (needTokens && target.ki >= 80 && dist <= 11 && Math.random() < Math.min(0.25, 0.04 * distMul))
      ) {
        this.resetBlastCharge();
        this.superChargeHold = 0;
        inp.grabPressed = true;
        return inp;
      }
    }

    // 6) 近身防御与帧级反制（Z-Counter 受 aiVanishCooldown 限制避免连闪抽搐）
    if ((target.state === 'attack' || target.state === 'heavy_attack') && dist < 5.2) {
      this.resetBlastCharge();
      if (self.state === 'hitstun' && self.stateTimer >= 0.14 && self.vanishCooldown <= 0 && this.aiVanishCooldown <= 0 && (self.ki >= 45 || self.sparking)) {
        this.aiVanishCooldown = 1.6;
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

    // 7) 正在真实蓄力击飞强气弹：保持蓄力直到达到目标时长松手（与玩家一样暴露前摇，100% 公平！）
    if (this.blastChargeHold > 0) {
      if (dist < 7.5 || (self.state !== 'idle' && self.state !== 'move')) {
        this.resetBlastCharge();
      } else {
        this.blastChargeHold += dt;
        inp.blastHeld = true;
        inp.blastHoldMs = Math.min(1200, this.blastChargeHold * 1000);
        if (this.blastChargeHold >= this.blastChargeTarget) {
          inp.blastReleased = true;
          inp.blastHoldMs = Math.min(1200, this.blastChargeHold * 1000);
          this.resetBlastCharge();
          this.blastTick = 0.65;
        }
        return inp;
      }
    }

    // 8) 击飞对手后的精准方向追击（阶梯气耗 100/125/150 Token，第 4 次触发弹开，留足保命气力！）
    if (self.vanishChaseWindow > 0 && self.vanishChaseDelay <= 0 && target.state === 'knockback' && self.vanishChaseCount < 4) {
      const nextCost = 100 + self.vanishChaseCount * 25;
      const budget = Math.max(this.attackBudget(self, nextCost), nextCost + (self.vanishChaseCount < 2 ? 0 : 90));
      if (self.sparking || self.ki >= budget) {
        inp.attackPressed = true;
        if (self.pos.y > 14) {
          inp.moveForward = -1; // 高空砸地制造大弹坑与倒地
        } else {
          // 寻找附近建筑方向把对手抽飞触发 Wall Bounce！
          let hitSide = 0;
          let hitFwd = 1;
          const flatToT = target.pos.clone().sub(self.pos).setY(0);
          if (flatToT.lengthSq() > 0.1) {
            flatToT.normalize();
            const rAxis = new THREE.Vector3(-flatToT.z, 0, flatToT.x);
            for (const b of destructibles) {
              if (b.state === 'falling' || b.state === 'destroyed') continue;
              const vB = new THREE.Vector3(b.pos.x - target.pos.x, 0, b.pos.z - target.pos.z);
              const dB = vB.length();
              if (dB < 24 && dB > 1) {
                const nB = vB.divideScalar(dB);
                if (Math.abs(nB.dot(rAxis)) > 0.72) {
                  hitSide = nB.dot(rAxis) >= 0 ? 1 : -1;
                  hitFwd = 0;
                  break;
                }
              }
            }
          }
          inp.moveForward = hitFwd;
          inp.moveRight = hitSide;
        }
        return inp;
      }
    }

    // 8.5) 耗气冲刺取消（Dash Cancel）：命中连段末或重击后，耗半格气突进延连压制！
    if (
      (self.state === 'attack' || self.state === 'heavy_attack') &&
      self.attackHasHit &&
      (self.ki >= 180 || self.sparking) &&
      (self.state === 'heavy_attack' || self.comboStep >= 4) &&
      Math.random() < (isRushdown ? 0.55 : isSteady ? 0.12 : 0.28)
    ) {
      inp.dashPressed = true;
      return inp;
    }

    // 9) 破防/气竭/硬直黄金输出窗口：毫不留情砸终极奥义 / 必杀技！
    if (
      target.state === 'guard_broken' ||
      target.state === 'ki_exhausted' ||
      target.state === 'blind' ||
      target.state === 'time_stopped'
    ) {
      const fin = this.findBestOffenseSlot(self, self.sparking && dist < 40, dist);
      if (fin && dist < 40) {
        inp.skillSlotPressed = fin;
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

    // 10) 安全升阶与补给
    if (this.planFormAction(self, target, dist, inp, 1, dt)) return inp;
    if (self.blastStock >= 1 && dist > 6.5) {
      const b1 = this.findSafeBlast1Slot(self);
      if (b1 && this.rollFrame(0.055, dt)) {
        inp.skillSlotPressed = b1;
        return inp;
      }
    }
    // 激活因果回响 / 故事改写 / 韵律感知后主动短暂停步钓对手出手！
    if ((self.causalCounterTimer > 0 || self.counterTimer > 0) && dist < 12) {
      inp.moveRight = this.strafeDir * 0.2;
      return inp;
    }

    // 11) 主动争夺废墟掉落物（米饭回血/Token 续航/算力块用于爆气，不留给玩家白嫖！）
    if (dist > 8 || target.state === 'knockdown' || target.state === 'knockback') {
      const pk = this.findBestPickup(self, target, pickups, 28, true);
      if (pk) {
        this.steerToward(self, target, pk.pos, destructibles, inp);
        const pkDist = self.pos.distanceTo(pk.pos);
        inp.dash = pkDist > 5 && (self.ki > 15 || self.sparking);
        inp.hyperDash = pkDist > 12 && (self.ki > 100 || self.sparking);
        return inp;
      }
    }

    // 12) 空蓝 / 低气保全（修复 ki 120..199 决策死角；进入爆气状态 先校验持有 >=1 颗算力！）
    const targetKi = this.getBlast2ChargeTarget(self);
    const lowKi = self.ki < 120 && !self.sparking;
    if (lowKi && dist < 18) {
      const avoid = this.computeObstacleAvoid(self, target.pos, destructibles);
      inp.moveForward = -1;
      inp.moveRight = avoid.blocked ? avoid.avoidRight : this.strafeDir * 0.65;
      inp.moveUp = dy < 0 ? 0.8 : -0.4;
      inp.dash = true;
      return inp;
    }
    const wantSparkCharge = self.ki >= 480 && !self.sparking && this.availableStock(self) >= 1;
    if ((self.ki < targetKi && dist >= 14) || (wantSparkCharge && dist >= 18)) {
      inp.charge = true;
      return inp;
    }

    // 13) 对付龟防玩家：只要对手在防御就果断蓄满破防（若松防则立即取消抢攻，不呆站吃变招！）
    if (this.superGuardBias > 0.55 && target.state === 'guard' && dist < 4.8 && !target.isBusyLocked()) {
      this.superChargeHold += dt;
      inp.attackHeld = true;
      inp.attackHoldMs = this.superChargeHold * 1000;
      if (this.superChargeHold >= 1.06) {
        inp.attackReleased = true;
        inp.attackHoldMs = this.superChargeHold * 1000;
        this.superChargeHold = 0;
      }
      return inp;
    } else if (this.superChargeHold > 0) {
      inp.attackReleased = true;
      inp.attackHoldMs = this.superChargeHold * 1000;
      this.superChargeHold = 0;
      return inp;
    }

    // 13.5) 诱骗与晃步拍（bait）：制造呼吸节奏，钓对手出招后抓后摇确反！
    if (this.superBeat === 'bait' && dist >= 4.8 && dist <= 10.5 && !self.isBusyLocked()) {
      if (target.state === 'attack' || target.state === 'heavy_attack' || target.state === 'dash') {
        this.superBeat = 'mixup';
        this.superBeatTimer = 0.7;
        this.baitHold = 0;
      } else {
        this.baitHold += dt;
        if (this.baitHold < 0.25) {
          inp.moveForward = 0.55;
          inp.moveRight = this.strafeDir * 0.85;
        } else {
          inp.moveForward = -0.35;
          inp.charge = self.ki < 460 && Math.random() < 0.35;
        }
        if (this.baitHold > 0.55) this.baitHold = 0;
        return inp;
      }
    }

    // 13.8) 远程波战节奏拍（zoning）：拉开 16..30m 聚气、发蓄力气弹与互射大招对波！
    if (this.superBeat === 'zoning' && !self.isBusyLocked()) {
      if (self.sparking) {
        const ult = this.getSkillInfo(self, 'ultimate');
        if (ult.ready && dist >= 10 && dist <= 52) {
          inp.skillSlotPressed = 'ultimate';
          return inp;
        }
      }
      if (dist >= 12 && dist <= 46 && this.rollFrame(0.042, dt)) {
        const offSlot = this.findBestOffenseSlot(self, false, dist);
        if (offSlot) {
          inp.skillSlotPressed = offSlot;
          return inp;
        }
      }
      if (dist < 16) {
        inp.moveForward = -1;
        inp.moveRight = this.strafeDir * 0.55;
        inp.dash = true;
        return inp;
      }
      if (self.ki < 340) {
        inp.charge = true;
        return inp;
      }
      if (this.blastTick <= 0 && (self.ki >= 180 || self.sparking)) {
        this.blastChargeHold = dt;
        this.blastChargeTarget = 0.55 + Math.random() * 0.35;
        inp.blastPressed = true;
        inp.blastHeld = true;
        inp.blastHoldMs = Math.min(1200, this.blastChargeHold * 1000);
        return inp;
      }
      inp.moveRight = this.strafeDir * 0.7;
      return inp;
    }

    // 14) 高效立体避障追踪压制
    const avoid = this.computeObstacleAvoid(self, target.pos, destructibles);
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

      // 对手聚气（尤其满 Token 霸体进入爆气状态）：优先突进技/爆发冲刺绕背重击/必杀技打断，不拿轻拳硬挠！
      if (target.state === 'charge' && dist < 38) {
        const sparkArmor = target.ki >= target.maxKi - 1 && !target.sparking;
        const punisher = this.findRushSlot(self) ?? this.findBestOffenseSlot(self, false);
        if (punisher && (sparkArmor || Math.random() < 0.75)) {
          inp.skillSlotPressed = punisher;
          return inp;
        }
        if (sparkArmor && dist < 13 && (self.sparking || self.ki >= 40)) {
          inp.hyperDash = true;
          inp.attackPressed = true; // 爆发冲刺绕背重击打断满槽蓄气！
          return inp;
        }
      }
      // 边冲边蓄重拳：中距冲刺逼近对手龟防时直接边飞边蓄，贴脸自动碎盾破防！
      if (
        self.state === 'dash' &&
        dist >= 6.5 &&
        dist <= 16.5 &&
        self.attackCooldown <= 0 &&
        (target.state === 'guard' || this.beliefGuard > 0.34 || (isRushdown && Math.random() < 0.08))
      ) {
        inp.attackHeld = true;
        inp.dash = true;
        inp.hyperDash = self.isHyperDashing;
        return inp;
      }
      // 超级 AI 主动使用爆发冲刺重击（O+K+J 绕背轰飞接追击；对手龟防时更高频！）
      if (self.isHyperDashing && dist <= 12 && dist >= 5.5 && (self.sparking || self.ki >= 110)) {
        const bp = this.beliefGuard > 0.32 ? 0.3 : 0.16;
        if (Math.random() < bp) {
          inp.attackPressed = true;
          return inp;
        }
      }
      // 用蒸馏吸空已变身对手的 Token，或抓取防守中的对手。
      if (self.grabCooldown <= 0 && dist <= 11.5 && (foeKillableTrans || this.beliefGuard > 0.36) && Math.random() < (isDistiller ? 0.3 : 0.18)) {
        inp.grabPressed = true;
        return inp;
      }
      // 中远距气弹压制：真实蓄力 0.56~1.05s 发射击飞强气弹，轰倒后顺势追击/拾取
      if (this.blastTick <= 0 && (self.ki >= 200 || self.sparking) && dist < 36) {
        if (dist >= 13 && (self.ki >= 220 || self.sparking) && Math.random() < (target.state === 'charge' ? 0.7 : 0.42)) {
          this.blastChargeHold = dt;
          this.blastChargeTarget = 0.56 + Math.random() * 0.46;
          inp.blastPressed = true;
          inp.blastHeld = true;
          inp.blastHoldMs = Math.min(1200, this.blastChargeHold * 1000);
          return inp;
        }
        inp.blastPressed = true;
        inp.blastReleased = true;
        inp.blastHoldMs = 0;
        this.blastTick = 0.52;
      }
    } else {
      // 近战混招（蒸馏吸空 Token / J2 停手陷阱 / 任意段位接重击追击）
      if (this.attackTick <= 0) {
        if (self.grabCooldown <= 0 && (foeKillableTrans || this.beliefGuard > 0.38) && Math.random() < (isDistiller ? 0.3 : 0.18)) {
          inp.grabPressed = true;
          this.attackTick = 0.22;
        } else if (this.beliefAttack > 0.45 && self.comboStep === 2 && Math.random() < 0.26) {
          inp.guard = true; // J2 停手陷阱！
          this.attackTick = 0.18;
        } else if (self.comboStep >= 1 && (self.comboStep >= 4 || Math.random() < (isRushdown ? 0.34 : 0.22))) {
          inp.heavyPressed = true;
          inp.heavyReleased = true;
          this.attackTick = 0.20;
        } else {
          inp.attackPressed = true;
          this.attackTick = 0.16;
        }
      }
      inp.moveForward = dist > 3.0 ? 0.8 : 0.1;
      if (target.state !== 'hitstun') {
        inp.moveRight = this.strafeDir * 0.45 * (toTarget.lengthSq() > 0 ? 1 : 0);
      }
    }

    // 15) 常态高价值必杀技与爆气终极奥义收割（适度提高频率增强大招观赏性！）
    if (self.sparking && dist > 5.5 && dist < 48 && !target.isBusyLocked()) {
      const ult = this.getSkillInfo(self, 'ultimate');
      const wantUlt = self.sparkingGauge < 32 || this.rollFrame(0.048, dt);
      if (ult.ready && wantUlt) {
        inp.skillSlotPressed = 'ultimate';
        return inp;
      }
    }
    if (dist > 7.5 && dist < 44 && !target.isBusyLocked() && this.rollFrame(isSteady ? 0.026 : isRushdown ? 0.036 : 0.032, dt)) {
      const offSlot = this.findBestOffenseSlot(self, false, dist);
      if (offSlot) {
        inp.skillSlotPressed = offSlot;
        return inp;
      }
    }

    return inp;
  }
}
