import { GPT_FORMS, GPT_ORDER, isGptForm } from './data/gptMoveset';
import { poseGpt } from './gptPose';
import { GEMINI_FORMS, GEMINI_ORDER, isGeminiForm } from './data/geminiMoveset';
import { poseGemini } from './geminiPose';
import * as THREE from 'three';
import CLAUDE_MOVESET from './data/claudeMoveset';
import {
  DEEPSEEK_CONFIG,
  DEEPSEEK_FORM_ORDER,
  DEEPSEEK_SLOT_ORDER,
  getDeepSeekForm,
  mapToDeepSeekSlot,
  type DeepSeekFormId,
} from './data/deepseekData';
import type { FormDef, FormId, FormStats, SkillDef, SkillSlot } from './data/movesetTypes';
import type { LoadedFighterRig } from './modelLoader';
import type { AnyFormId, FighterHudState, FighterId, FighterProfile, FighterState, HudSkillChip } from './types';

export type FacialExpression =
  | 'neutral'
  | 'happy'
  | 'blush'
  | 'angry'
  | 'shout'
  | 'surprised'
  | 'eat'
  | 'hurt'
  | 'ko';

export interface FighterInput {
  moveForward: number; // -1..1
  moveRight: number; // -1..1
  moveUp: number; // -1..1 (M 上升 / N 下降)
  dash: boolean; // K (小冲刺) 或 O+K (超高速移动)
  dashPressed: boolean;
  grabPressed: boolean; // 双击冲刺扑抓蒸馏
  hyperDash: boolean; // O+K 超高速追踪移动（耗气）
  charge: boolean; // O 聚气
  guard: boolean; // U 防御
  guardPressed: boolean; // U just pressed (极限反弹气弹 / Z-Counter)
  attackPressed: boolean; // J just pressed
  attackHeld: boolean; // J held (长按蓄力重击)
  attackReleased: boolean; // J released
  attackHoldMs: number;
  heavyPressed: boolean; // AI/派生兼容
  heavyHeld: boolean;
  heavyReleased: boolean;
  heavyHoldMs: number;
  blastPressed: boolean; // I just pressed
  blastHeld: boolean; // I held
  blastReleased: boolean; // I released
  blastHoldMs: number;
  perceptionPressed: boolean; // U + I
  skillSlotPressed: SkillSlot | null; // O+U, Up+O+U, O+I, Up+O+I, Down+O+I
  transformAction: 'next' | 'skip' | 'revert' | 'revert_all' | null; // P / ↓+P / 长按P / ↓+O+U
}

export interface ActiveRushChase {
  skillId: string;
  elapsed: number;
  maxDuration: number;
  speed: number;
  hitRadius: number;
  isUlt: boolean;
  guardCrush: boolean;
  totalHits: number;
  totalDmg: number;
  isDeepSeek: boolean;
  colorCore: string;
  colorOuter: string;
  recoverySec: number;
  vanishChaseAfter: boolean;
  isSonnetUlt: boolean;
  isOpusHammer: boolean;
  pendingKiCost?: number; // BT3 两段式扣气：命中进演出时才扣另一半！
  pendingSparkCost?: number;
}

const FORM_ORDER: FormId[] = ['haiku', 'sonnet', 'opus', 'fable'];

const FORM_PRIMARY_HEX: Record<AnyFormId, string> = {
  luna: GPT_FORMS.luna.visual.aura.outer,
  terra: GPT_FORMS.terra.visual.aura.outer,
  sol: GPT_FORMS.sol.visual.aura.outer,
  astra: GPT_FORMS.astra.visual.aura.outer,
  hydrogen: GEMINI_FORMS.hydrogen.visual.aura.outer,
  helium: GEMINI_FORMS.helium.visual.aura.outer,
  neon: GEMINI_FORMS.neon.visual.aura.outer,
  carbon: GEMINI_FORMS.carbon.visual.aura.outer,
  haiku: '#ff6f24',
  sonnet: '#ffc93c',
  opus: '#d8361f',
  fable: '#b9a8ff',
  flash: '#67e7ff',
  pro: '#2f84e8',
  r: '#b994ff',
};

export interface ActiveSkillCast {
  skill: SkillDef;
  elapsed: number;
  duration: number;
  fired: boolean;
  hitCount: number;
  phase: number;
  rushTargetHit: boolean;
}

export class Fighter {
  public readonly profile: FighterProfile;
  public readonly rig: LoadedFighterRig;
  public pos = new THREE.Vector3();
  public vel = new THREE.Vector3();
  public yaw = 0;

  public hp: number;
  public hpTrail: number;
  public ki = 100; // 0..500 (5 bars × 100)
  public readonly maxKi = 500;
  public blastStock = 1; // 0..5
  public blastStockGauge = 0; // 0..1 进度
  public damageAccumForStock = 0;
  public sparking = false;
  public sparkingGauge = 0; // 0..100
  public sparkingChargeHold = 0; // 满气按住 L 1.0s 进入 Sparking!

  // 多形态系统（CLAUDE 四阶 / DEEPSEEK 三阶，Silveria 为 null）
  public formId: AnyFormId | null = null;
  // HUD 沿用原字段，两位四阶角色共享剩余时间。Astra 每次变身另有总续时额度。
  public fableTimer = 0;
  private astraExtensionLeft = 0;

  private get fourthTierUnlocked(): boolean {
    return this.hp <= this.profile.maxHp * 0.5 || this.sparking;
  }
  public opusZeroKiTimer = 0;
  public opusFatigueTimer = 0;
  public transformCooldown = 0;
  public pendingTransformTarget: AnyFormId | null = null;
  public pendingTransformIsRevert = false;
  public transformShockwaveDone = false;

  // DeepSeek 专属状态（潮汐壁垒、思考链超频、因果回响、饭碗演出）
  public tidalBarrierTimer = 0;
  public tidalBarrierCharges = 0;
  public cotOverclockTimer = 0;
  public causalCounterTimer = 0;
  public riceIdleTimer = 0;
  public riceEatingTimer = 0;
  public riceBowlShowTimer = 0;
  public ricePersonaEnabled = true;
  public isMenuShowcase = false;
  // 程序化脸部表情（Pseudo-BlendShape）与大厅互动状态
  private faceCur = {
    blink: 0,
    happy: 0,
    angry: 0,
    surprise: 0,
    blush: 0,
    eyeX: 0,
    eyeY: 0,
    mouthOpen: 0,
    mouthSmile: 0.45,
  };
  private blinkTimer = 2.2 + Math.random() * 2.5;
  private blinkElapsed = -1;
  private blinkDoublePending = false;
  private overrideExpr: FacialExpression | null = null;
  private overrideExprTimer = 0;
  private gazeTargetX = 0;
  private gazeTargetY = 0;
  private headPatTimer = 0;
  private pokeBounceTimer = 0;
  private pokeKind: 'startle' | 'eat' | 'cheer' = 'startle';
  private menuHeadRotX = 0;
  private menuHeadRotY = 0;
  private menuHeadRotZ = 0;
  private menuBowlLift = 0;

  // 被动与战术 Buff / Debuff
  public rhymeStacks = 0; // sonnet 押韵 0..5
  public lastRhymeType: 'melee' | 'blast' | null = null;
  public autoDodgeCharges = 0;
  public autoDodgeTimer = 0;
  public fableAutoDodgeCooldown = 0;
  public counterType: 'none' | 'sonnet_sense' | 'fable_retcon' = 'none';
  public counterTimer = 0;
  public armorBuffTimer = 0;
  public blindTimer = 0;
  public timeStopTimer = 0;
  public timeStopDamageTaken = 0;
  public timeStopCooldown = 0;
  public slowTimer = 0;
  public markedTimer = 0;
  public perceptionTimer = 0;
  public invulnTimer = 0;
  public superArmorTimer = 0;
  public temperature = 0; // 0..100 模型温度/过载值
  public overheatedTimer = 0; // 高温过载倒计时
  public skillCooldowns: Record<string, number> = {};

  // 战斗动作状态
  public state: FighterState = 'idle';
  public stateTimer = 0;
  public comboStep = 0;
  public comboResetTimer = 0;
  public attackHasHit = false;
  public attackCooldown = 0;
  public blastCooldown = 0;
  public vanishCooldown = 0;
  public vanishBlinkTimer = 0; // 瞬移快速消失与重现拉伸闪烁演出
  public hitFlash = 0;
  public comboCount = 0;
  public comboDamage = 0;
  public comboDisplayTimer = 0;
  public pendingBeamIsUlt = false;
  public activeBeamRef: unknown = null;
  public activeSkillCast: ActiveSkillCast | null = null;
  public activeDerivation: string | null = null;
  public activeDerivationDamage = 0;
  public activeDerivationHoldRatio = 0;
  public afterimageTimer = 0;
  public rockTimer = 0;

  // Z 瞬移追击 & Z-Counter 反击对抗 & 气功弹拍飞/反弹 & 长按 J 蓄力重击 & 持续突进追击
  public vanishChaseWindow = 0;
  public vanishChaseDelay = 0; // 击飞后短暂飞出再亮起完美追击窗口
  public vanishChaseCueShown = false;
  public vanishChaseCount = 0;
  public vanishChaseFreeFirst = false;
  public zCounterWindow = 0;
  public zCounterChain = 0;
  public guardPerfectTimer = 0; // 按下防御瞬间极限反弹窗口（对齐 BT3，误按进冷却）
  public guardPerfectLockTimer = 0; // 误按防连按惩罚冷却
  public guardDeflectTimer = 0; // 按住防御左右摇杆拍飞窗口（380ms）
  public guardDeflectCooldown = 0;
  public guardLastStrafeSign = 0;
  // BT3 独立冻帧、确定性受击横颤、同反应连吃保护、气竭硬直 (0xBE / 0xEA)
  public freezeTimer = 0;
  public freezeDelay = 0;
  public shakeTimer = 0;
  public lastReactKey = '';
  public lastReactCount = 0;
  public kiExhausted = false;
  public kiRecoverGoal = 110;
  public lightCharging = false; // 长按 J 蓄力中（期间拥有霸体！）
  public lightChargeTime = 0;
  public dashSmashCharging = false; // BT3 BtlAct_DashSmashHandler：边高速追踪冲刺边蓄重拳！
  public dashSmashChargeTime = 0;
  public dashTurnMul = 1.0; // BT3 0xF：急转弯速度倍率 1.0..1.5
  public dashLastMoveDir = new THREE.Vector3();
  public vanishStepTimer = 0; // BT3 0x20..0x23：7帧无敌残影闪侧（继承对手速度跟移）
  public dashLungeTimer = 0; // BT3 0x84：满蓄重击爆发扑脸突进期
  public isHyperDashing = false; // 当前是否处于 O+K 超高速爆冲状态（供爆发冲刺重击判定）
  public isBurstSmash = false; // 当前重击是否为爆发冲刺绕背重击
  public sparkChargeRingTimer = 0;
  // BT3 锁定与脱锁搜索状态（flag 5 / flag 0xBA / searchAngle / searchRange）
  public lockedOn = true;
  public sightBlocked = false;
  public sightBlockedTimer = 0;
  public searchAngle = 0.5;
  public searchRange = 18;
  public searchElapsed = 0;
  public relockCooldown = 0;
  public activeRush: ActiveRushChase | null = null;
  public tradePending: {
    damage: number;
    stunSec: number;
    knock: THREE.Vector3 | null;
    priority: number;
    guardable: boolean;
    guardCrush: boolean;
    chipRatio: number;
    isHeavy: boolean;
    isBurst: boolean;
    isFinisher: boolean;
    trigger: string;
    kiGain: number;
    hitPos: THREE.Vector3;
    attackerYaw: number;
    isPlayer: boolean;
  } | null = null;

  // 双击冲刺扑抓蒸馏状态
  public grabCooldown = 0;
  public grabPhase = 0;
  public grabVictimId: FighterId | null = null;
  public grabDistillAccum = 0;
  public grabDistillFxTimer = 0;
  public grabDistillTickTimer = 0;
  public grabThrowFired = false;
  public grabRevertedVictim = false;

  public currentGroundY = 0; // 当前位置下方真实地形高度（供接触软阴影与脚底环精确接地）
  public currentGroundNormal = new THREE.Vector3(0, 1, 0); // 当前位置地形法线（倒地贴合坡面零穿模）
  public groundBounceCount = 0; // 击飞落地弹跳次数（限制单次阻尼回弹）
  public terrainHeightFn: ((x: number, z: number) => number) | null = null; // 实时多点地形查询函数（防任意肢体穿模）
  private fallStateElapsed = 0;
  private lastPoseState: FighterState = 'idle';
  private smoothedBodyRx = 0;
  private smoothedBodyRz = 0;
  private smoothedGroundLift = 0;
  private knockdownAsymSign = 1;

  private auraIntensity = 0;
  private activeClipName = '';
  private lastComboStepPlayed = -1;
  private lastHitFlashTrigger = 0;
  private poseScale = 1.0;
  private poseHoverOffset = 0.0;
  private poseIdleBobAmp = 0.08;
  private poseAnimTimeScale = 1.0;
  private auraScaleMul = 1.0;
  private emblemRotSpeed = 0.9;

  constructor(profile: FighterProfile, rig: LoadedFighterRig) {
    this.profile = profile;
    this.rig = rig;
    this.hp = profile.maxHp;
    this.hpTrail = profile.maxHp;
    if (profile.id === 'claude') {
      this.formId = 'haiku';
    } else if (profile.id === 'deepseek') {
      this.formId = 'flash';
    } else if (profile.id === 'gemini') {
      this.formId = 'hydrogen';
    } else {
      this.formId = 'luna';
    }
  }

  private resonanceHits = 0;
  public gptCastSlot: SkillSlot | null = null;

  public get isGpt(): boolean {
    return this.profile.id === 'dragon';
  }

  public get isGemini(): boolean {
    return this.profile.id === 'gemini';
  }

  public get isClaude(): boolean {
    return this.profile.id === 'claude';
  }

  public get isDeepSeek(): boolean {
    return this.profile.id === 'deepseek';
  }

  public get deepSeekFormId(): DeepSeekFormId {
    if (this.formId === 'pro' || this.formId === 'r') return this.formId;
    return 'flash';
  }

  public getFormDef(): FormDef | null {
    if (this.isGpt && isGptForm(this.formId)) return GPT_FORMS[this.formId];
    if (this.isGemini && isGeminiForm(this.formId)) return GEMINI_FORMS[this.formId];
    if (!this.isClaude || !this.formId) return null;
    if (this.formId === 'haiku' || this.formId === 'sonnet' || this.formId === 'opus' || this.formId === 'fable') {
      return CLAUDE_MOVESET.forms[this.formId];
    }
    return null;
  }

  public getSkillBySlot(slot: SkillSlot): SkillDef | null {
    const form = this.getFormDef();
    if (!form) return null;
    return form.skills.find((s) => s.slot === slot) ?? null;
  }

  /** 变身档位：haiku/flash=0，sonnet/pro=1，opus/r=2，fable=3 */
  public getFormTier(): number {
    switch (this.formId) {
      case 'terra':
      case 'helium':
      case 'sonnet':
      case 'pro':
        return 1;
      case 'sol':
      case 'neon':
      case 'opus':
      case 'r':
        return 2;
      case 'astra':
      case 'carbon':
      case 'fable':
        return 3;
      default:
        return 0;
    }
  }

  public getEffectiveStats(): FormStats {
    const tier = this.getFormTier();
    // 高档位变身综合收益强化（攻击/减伤/机动/充 Token 全面感知拉升！）
    const tierAtkMul = tier === 3 ? 1.3 : tier === 2 ? 1.2 : tier === 1 ? 1.12 : 1.0;
    const tierTakenMul = tier === 3 ? 0.76 : tier === 2 ? 0.8 : tier === 1 ? 0.88 : 1.0;
    const tierSpdMul = tier === 3 ? 1.2 : tier === 2 ? 1.14 : tier === 1 ? 1.08 : 1.0;
    const tierChgMul = tier === 3 ? 1.35 : tier === 2 ? 1.25 : tier === 1 ? 1.15 : 1.0;

    const form = this.getFormDef();
    if (form) {
      const s = { ...form.stats };
      s.attackMul *= tierAtkMul;
      s.damageTakenMul *= tierTakenMul;
      s.moveSpeed *= tierSpdMul;
      s.dashSpeed *= tierSpdMul;
      s.kiChargeMul *= tierChgMul;
      if (this.armorBuffTimer > 0) {
        s.attackMul *= 1.1;
        s.kiDrainPerSec *= 2;
      }
      if (this.overheatedTimer > 0) {
        s.attackMul *= 1.15;
        s.damageTakenMul *= 1.1;
      }
      if (this.formId === 'sonnet' && this.rhymeStacks > 0) {
        s.attackMul *= 1 + this.rhymeStacks * 0.04;
      }
      if (this.opusFatigueTimer > 0) {
        s.kiChargeMul *= 0.5;
      }
      if (this.slowTimer > 0) {
        s.moveSpeed *= 0.55;
        s.dashSpeed *= 0.6;
        s.attackSpeedMul *= 0.75;
      }
      return s;
    }

    if (this.isDeepSeek) {
      const df = getDeepSeekForm(this.deepSeekFormId);
      const r = df.combat.ratiosRelativeToPro;
      const slowMul = this.slowTimer > 0 ? 0.55 : 1.0;
      const cot = this.cotOverclockTimer > 0;
      const oh = this.overheatedTimer > 0;
      return {
        attackMul: r.damageOutput * tierAtkMul * (cot ? 1.1 : 1.0) * (oh ? 1.15 : 1.0),
        damageTakenMul: df.combat.damageTakenMul * tierTakenMul * (cot ? 0.92 : 1.0) * (oh ? 1.1 : 1.0),
        moveSpeed: df.movement.freeRunSpeedMps * 1.55 * tierSpdMul * slowMul * (cot ? 1.1 : 1.0),
        dashSpeed: df.movement.dragonDash.speedMps * 1.12 * tierSpdMul * slowMul * (cot ? 1.1 : 1.0),
        kiChargeMul: (df.combat.kiChargePerSec / 60) * tierChgMul * (cot ? 1.2 : 1.0),
        attackSpeedMul: r.attackSpeed * slowMul * (cot ? 1.12 : 1.0),
        reachMul: this.deepSeekFormId === 'r' ? 1.18 : this.deepSeekFormId === 'pro' ? 1.08 : 1.0,
        hitstunDealtMul: this.deepSeekFormId === 'r' ? 1.15 : 1.0,
        knockbackTakenMul: df.combat.damageTakenMul,
        comboMaxHits: df.combat.maxJHitCount,
        sparkingComboCap: 18,
        blastStockRegenMul: 1.0,
        kiDrainPerSec: 0,
        sparkingDrainMul: 1.0,
      };
    }

    const slowMul = this.slowTimer > 0 ? 0.55 : 1.0;
    return {
      attackMul: this.profile.attackPower,
      damageTakenMul: 1.0,
      moveSpeed: this.profile.moveSpeed * slowMul,
      dashSpeed: this.profile.dashSpeed * slowMul,
      kiChargeMul: this.profile.kiChargeRate,
      attackSpeedMul: 1.0 * (this.slowTimer > 0 ? 0.75 : 1.0),
      reachMul: 1.0,
      hitstunDealtMul: 1.0,
      knockbackTakenMul: 1.0,
      comboMaxHits: 5,
      sparkingComboCap: 15,
      blastStockRegenMul: 1.0,
      kiDrainPerSec: 0,
      sparkingDrainMul: 1.0,
    };
  }

  public getThemeColors(): { primary: string; core: string; outer: string } {
    const form = this.getFormDef();
    if (form) {
      return {
        primary: FORM_PRIMARY_HEX[form.id],
        core: form.visual.aura.core,
        outer: form.visual.aura.outer,
      };
    }
    if (this.isDeepSeek) {
      const df = getDeepSeekForm(this.deepSeekFormId);
      return {
        primary: FORM_PRIMARY_HEX[df.id],
        core: df.visuals.palette.auraCore,
        outer: df.visuals.palette.auraEdge,
      };
    }
    return {
      primary: this.profile.primaryColor,
      core: this.profile.auraCoreColor,
      outer: this.profile.auraOuterColor,
    };
  }

  public applyFormVisuals(formId: FormDef['id']): void {
    const form = isGptForm(formId)
      ? GPT_FORMS[formId]
      : isGeminiForm(formId)
        ? GEMINI_FORMS[formId]
        : CLAUDE_MOVESET.forms[formId];
    const v = form.visual;
    const { celMat, outlineMat, auraMat, groundRing, formEmblems, baseOutlineThickness } = this.rig;

    // 1) 更新 celMat 形态 uniforms（默认重置回 haiku 原色再覆盖）
    const baseDefaults: Record<string, string> = {
      uPrimaryColor: '#dc7242',
      uSecondaryColor: '#f6eedc',
      uAccentColor: '#f4a236',
      uDarkCloth: '#342c29',
      uGoldTrim: '#d8b068',
      uOrangeRibbon: '#d25b2a',
      uHairTip: '#e89b8d',
      uEyeLight: '#e8a238',
      uShadowTint: '#d09686',
      uAuraColor: '#ff6f24',
      uOutlineColor: '#4a2e24',
    };
    for (const [k, hex] of Object.entries(this.isGpt || this.isGemini ? {} : baseDefaults)) {
      if (celMat.uniforms[k]?.value?.set) {
        celMat.uniforms[k].value.set(hex);
      }
    }
    for (const [k, val] of Object.entries(v.celUniforms)) {
      if (!celMat.uniforms[k]) continue;
      if (typeof val === 'string' && celMat.uniforms[k].value?.set) {
        celMat.uniforms[k].value.set(val);
      } else if (typeof val === 'number') {
        celMat.uniforms[k].value = val;
      }
    }
    if (celMat.uniforms.uAuraColor?.value?.set) {
      celMat.uniforms.uAuraColor.value.set(v.aura.outer);
    }
    if (celMat.uniforms.uHueCycle) {
      celMat.uniforms.uHueCycle.value = v.aura.hueCycle ? 1.0 : 0.0;
    }

    // 2) 描边壳
    if (outlineMat.uniforms.uColor?.value?.set) outlineMat.uniforms.uColor.value.set(v.outline.color);
    if (outlineMat.uniforms.uGlowColor?.value?.set) outlineMat.uniforms.uGlowColor.value.set(v.outline.glowColor);
    if (outlineMat.uniforms.uThickness) outlineMat.uniforms.uThickness.value = baseOutlineThickness * v.outline.thicknessMul;

    // 3) 气焰外壳 & 脚底光环
    if (auraMat.uniforms.uCoreColor?.value?.set) auraMat.uniforms.uCoreColor.value.set(v.aura.core);
    if (auraMat.uniforms.uOuterColor?.value?.set) auraMat.uniforms.uOuterColor.value.set(v.aura.outer);
    const ringMat = groundRing.material as THREE.MeshBasicMaterial;
    ringMat.color.set(v.groundRingColor);

    // 4) 背环切换
    if (formEmblems) {
      for (const [fid, grp] of Object.entries(formEmblems)) {
        const active = fid === formId;
        grp.visible = active;
        if (!active) grp.scale.setScalar(0.01);
      }
      if (formEmblems[formId]) this.rig.emblemGroup = formEmblems[formId]!;
    }

    // 5) 姿态参数
    this.poseScale = v.pose.bodyScale;
    this.poseHoverOffset = v.pose.hoverOffset;
    this.poseIdleBobAmp = v.pose.idleBobAmp;
    this.poseAnimTimeScale = v.pose.animTimeScale;
    this.auraScaleMul = v.aura.scale;
    this.emblemRotSpeed = v.emblem.rotationSpeed;
  }

  public applyDeepSeekFormVisuals(formId: DeepSeekFormId): void {
    const df = getDeepSeekForm(formId);
    const pal = df.visuals.palette;
    const { celMat, outlineMat, auraMat, groundRing, formEmblems, riceBowlRig, baseOutlineThickness } = this.rig;

    // 1) 更新 celMat 形态 uniforms（保持模型几何不变，仅通过色彩/脉冲/描边/光环进化！）
    const setColor = (key: string, hex: string) => {
      if (celMat.uniforms[key]?.value?.set) celMat.uniforms[key].value.set(hex);
    };
    setColor('uPrimaryColor', pal.hairRoot);
    setColor('uHairTip', pal.hairTip);
    setColor('uEyeColor', pal.eyeCore);
    setColor('uEyeLight', pal.eyeRing);
    setColor('uDarkCloth', pal.outfitPrimary);
    setColor('uSecondaryColor', pal.outfitSecondary);
    setColor('uGoldTrim', formId === 'r' ? '#ffe6a6' : '#d2bc8c');
    setColor('uOrangeRibbon', pal.tailPulsePrimary);
    setColor('uTailBelly', formId === 'r' ? '#e6dcff' : '#d6e6f5');
    setColor('uTailDeep', pal.tailBase);
    setColor('uAuraColor', pal.auraEdge);
    setColor('uOutlineColor', pal.outlineInner);
    if (celMat.uniforms.uHueCycle) {
      celMat.uniforms.uHueCycle.value = formId === 'r' ? 0.45 : 0.0;
    }

    // 2) 描边壳
    if (outlineMat.uniforms.uColor?.value?.set) outlineMat.uniforms.uColor.value.set(pal.outlineInner);
    if (outlineMat.uniforms.uGlowColor?.value?.set) outlineMat.uniforms.uGlowColor.value.set(pal.outlineOuter);
    if (outlineMat.uniforms.uThickness) {
      const mul = formId === 'r' ? 1.25 : formId === 'pro' ? 1.12 : 1.0;
      outlineMat.uniforms.uThickness.value = baseOutlineThickness * mul;
    }

    // 3) 气焰外壳 & 脚底光环
    if (auraMat.uniforms.uCoreColor?.value?.set) auraMat.uniforms.uCoreColor.value.set(pal.auraCore);
    if (auraMat.uniforms.uOuterColor?.value?.set) auraMat.uniforms.uOuterColor.value.set(pal.auraEdge);
    const ringMat = groundRing.material as THREE.MeshBasicMaterial;
    ringMat.color.set(pal.sonarRingPrimary);

    // 4) 背环切换（Flash 1环 / Pro 2环 / R 3环！）
    if (formEmblems) {
      for (const [fid, grp] of Object.entries(formEmblems)) {
        if (!grp) continue;
        const active = fid === formId;
        grp.visible = active;
        if (!active) grp.scale.setScalar(0.01);
      }
      if (formEmblems[formId]) this.rig.emblemGroup = formEmblems[formId]!;
    }

    // 5) 白米饭碗挂件外观切换（白瓷冰青小碗 / 青花海浪大碗 / 黑釉金缮碗）
    if (riceBowlRig) {
      const motif = DEEPSEEK_CONFIG.ricePersona.formMotifs[formId];
      riceBowlRig.bowlMat.color.set(motif.bowlColor);
      riceBowlRig.rimMat.color.set(motif.rimColor);
      riceBowlRig.accentMat.color.set(motif.accentColor);
      riceBowlRig.riceMat.color.set(motif.grainColor);
      riceBowlRig.steamMat.color.set(motif.steamColor);
      const scaleMul = formId === 'r' ? 1.26 : formId === 'pro' ? 1.12 : 0.96;
      riceBowlRig.group.scale.setScalar(scaleMul);
    }

    // 6) 姿态参数
    this.poseScale = 1.0;
    this.poseHoverOffset = formId === 'r' ? 0.14 : formId === 'pro' ? 0.05 : 0.0;
    this.poseIdleBobAmp = formId === 'r' ? 0.12 : 0.08;
    this.poseAnimTimeScale = df.combat.ratiosRelativeToPro.attackSpeed;
    this.auraScaleMul = formId === 'r' ? 1.26 : formId === 'pro' ? 1.1 : 1.0;
    this.emblemRotSpeed = formId === 'r' ? 1.35 : formId === 'pro' ? 1.05 : 1.5;
  }

  public setForm(newForm: AnyFormId): void {
    if (this.isDeepSeek && (newForm === 'flash' || newForm === 'pro' || newForm === 'r')) {
      this.formId = newForm;
      this.tidalBarrierTimer = 0;
      this.tidalBarrierCharges = 0;
      this.causalCounterTimer = 0;
      this.applyDeepSeekFormVisuals(newForm);
      return;
    }
    if (this.isGpt && isGptForm(newForm)) {
      this.formId = newForm;
      const limit = GPT_FORMS[newForm].maintenance;
      this.fableTimer = (limit.timeLimitMs ?? 0) / 1000;
      this.astraExtensionLeft = (limit.timeLimitMaxMs ?? 0) / 1000 - this.fableTimer;
      this.resonanceHits = 0;
      this.gptCastSlot = null;
      this.applyFormVisuals(newForm);
      return;
    }
    if (this.isGemini && isGeminiForm(newForm)) {
      this.formId = newForm;
      const limit = GEMINI_FORMS[newForm].maintenance;
      this.fableTimer = (limit.timeLimitMs ?? 0) / 1000;
      this.astraExtensionLeft = (limit.timeLimitMaxMs ?? 0) / 1000 - this.fableTimer;
      this.resonanceHits = 0;
      this.gptCastSlot = null;
      this.applyFormVisuals(newForm);
      return;
    }
    if (!this.isClaude) return;
    if (newForm !== 'haiku' && newForm !== 'sonnet' && newForm !== 'opus' && newForm !== 'fable') return;
    this.formId = newForm;
    this.rhymeStacks = 0;
    this.lastRhymeType = null;
    this.opusZeroKiTimer = 0;
    if (newForm === 'fable') {
      this.fableTimer = 25.0;
    } else {
      this.fableTimer = 0;
    }
    if (newForm !== 'opus') {
      this.armorBuffTimer = 0;
    }
    this.applyFormVisuals(newForm);
  }

  public reset(x: number, y: number, z: number, yaw: number): void {
    this.pos.set(x, y, z);
    this.vel.set(0, 0, 0);
    this.yaw = yaw;
    this.hp = this.profile.maxHp;
    this.hpTrail = this.profile.maxHp;
    this.ki = 100;
    this.isHyperDashing = false;
    this.isBurstSmash = false;
    this.dashSmashCharging = false;
    this.dashSmashChargeTime = 0;
    this.dashTurnMul = 1.0;
    this.dashLastMoveDir.set(0, 0, 0);
    this.vanishStepTimer = 0;
    this.dashLungeTimer = 0;
    this.tradePending = null;
    this.sparkChargeRingTimer = 0;
    this.blastStock = 1; // 双方公平开局统一 1 算力 / 1 饭团
    this.blastStockGauge = 0;
    this.damageAccumForStock = 0;
    this.sparking = false;
    this.sparkingGauge = 0;
    this.sparkingChargeHold = 0;

    this.fableTimer = 0;
    this.opusZeroKiTimer = 0;
    this.opusFatigueTimer = 0;
    this.transformCooldown = 0;
    this.pendingTransformTarget = null;
    this.pendingTransformIsRevert = false;
    this.transformShockwaveDone = false;

    this.tidalBarrierTimer = 0;
    this.tidalBarrierCharges = 0;
    this.cotOverclockTimer = 0;
    this.causalCounterTimer = 0;
    this.riceIdleTimer = 0;
    this.riceEatingTimer = 0;
    this.riceBowlShowTimer = 0;

    this.rhymeStacks = 0;
    this.lastRhymeType = null;
    this.autoDodgeCharges = 0;
    this.autoDodgeTimer = 0;
    this.fableAutoDodgeCooldown = 0;
    this.counterType = 'none';
    this.counterTimer = 0;
    this.armorBuffTimer = 0;
    this.blindTimer = 0;
    this.timeStopTimer = 0;
    this.timeStopDamageTaken = 0;
    this.timeStopCooldown = 0;
    this.slowTimer = 0;
    this.markedTimer = 0;
    this.perceptionTimer = 0;
    this.invulnTimer = 0;
    this.superArmorTimer = 0;
    this.temperature = 0;
    this.overheatedTimer = 0;
    this.skillCooldowns = {};

    this.state = 'idle';
    this.stateTimer = 0;
    this.comboStep = 0;
    this.comboResetTimer = 0;
    this.attackHasHit = false;
    this.attackCooldown = 0;
    this.blastCooldown = 0;
    this.vanishCooldown = 0;
    this.vanishBlinkTimer = 0;
    this.hitFlash = 0;
    this.comboCount = 0;
    this.comboDamage = 0;
    this.comboDisplayTimer = 0;
    this.activeBeamRef = null;
    this.activeSkillCast = null;
    this.activeDerivation = null;
    this.lightCharging = false;
    this.lightChargeTime = 0;
    this.lockedOn = true;
    this.sightBlocked = false;
    this.sightBlockedTimer = 0;
    this.searchAngle = 0.5;
    this.searchRange = 18;
    this.searchElapsed = 0;
    this.relockCooldown = 0;
    this.activeRush = null;
    this.grabCooldown = 0;
    this.grabPhase = 0;
    this.grabVictimId = null;
    this.grabDistillAccum = 0;
    this.grabDistillFxTimer = 0;
    this.grabDistillTickTimer = 0;
    this.grabThrowFired = false;
    this.grabRevertedVictim = false;
    this.vanishChaseWindow = 0;
    this.vanishChaseDelay = 0;
    this.vanishChaseCueShown = false;
    this.vanishChaseCount = 0;
    this.vanishChaseFreeFirst = false;
    this.groundBounceCount = 0;
    this.currentGroundNormal.set(0, 1, 0);
    this.fallStateElapsed = 0;
    this.lastPoseState = 'idle';
    this.smoothedBodyRx = 0;
    this.smoothedBodyRz = 0;
    this.smoothedGroundLift = 0;
    this.zCounterWindow = 0;
    this.zCounterChain = 0;
    this.guardPerfectTimer = 0;
    this.guardPerfectLockTimer = 0;
    this.guardDeflectTimer = 0;
    this.guardDeflectCooldown = 0;
    this.guardLastStrafeSign = 0;
    this.freezeTimer = 0;
    this.freezeDelay = 0;
    this.shakeTimer = 0;
    this.lastReactKey = '';
    this.lastReactCount = 0;
    this.kiExhausted = false;
    this.kiRecoverGoal = 110;
    this.lightCharging = false;
    this.lightChargeTime = 0;
    this.lockedOn = true;
    this.sightBlocked = false;
    this.sightBlockedTimer = 0;
    this.searchAngle = 0.5;
    this.searchRange = 18;
    this.searchElapsed = 0;
    this.relockCooldown = 0;
    this.activeRush = null;
    this.auraIntensity = 0;
    this.activeClipName = '';
    this.lastComboStepPlayed = -1;
    this.lastHitFlashTrigger = 0;

    if (this.isClaude) {
      this.setForm('haiku');
    } else if (this.isDeepSeek) {
      this.setForm('flash');
    } else {
      this.setForm('luna');
    }

    if (this.rig.mixer && this.rig.actions.idle) {
      this.rig.mixer.stopAllAction();
      this.rig.actions.idle.reset().play();
      this.activeClipName = 'idle';
      this.rig.mixer.update(0);
    }
    this.syncVisuals(0.016, 0, new THREE.Vector3(0, 0, 1));
  }

  public get forward(): THREE.Vector3 {
    return new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }

  public get chestPos(): THREE.Vector3 {
    return new THREE.Vector3(this.pos.x, this.pos.y + 1.15, this.pos.z);
  }

  public isBusyLocked(): boolean {
    return (
      this.state === 'hitstun' ||
      this.state === 'gut_stun' ||
      this.state === 'ki_exhausted' ||
      this.state === 'guard_broken' ||
      this.state === 'knockback' ||
      this.state === 'knockdown' ||
      this.state === 'getup' ||
      this.state === 'roll_recovery' ||
      this.state === 'time_stopped' ||
      this.state === 'transform' ||
      this.state === 'skill_cast' ||
      this.state === 'rush_cinematic' ||
      this.state === 'super_charge' ||
      this.state === 'super_fire' ||
      this.state === 'ult_charge' ||
      this.state === 'ult_fire' ||
      this.state === 'clash' ||
      this.state === 'grab_lunge' ||
      this.state === 'grab_distill' ||
      this.state === 'grab_throw' ||
      this.state === 'grabbed' ||
      this.state === 'ko' ||
      this.state === 'win'
    );
  }

  public faceTowards(target: THREE.Vector3, lerpRate = 1): void {
    const dx = target.x - this.pos.x;
    const dz = target.z - this.pos.z;
    if (dx * dx + dz * dz < 1e-4) return;
    const targetYaw = Math.atan2(dx, dz);
    if (lerpRate >= 1) {
      this.yaw = targetYaw;
      return;
    }
    let diff = targetYaw - this.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.yaw += diff * Math.min(1, lerpRate);
  }

  public addKi(amount: number): void {
    this.ki = Math.max(0, Math.min(this.maxKi, this.ki + amount));
  }

  public addBlastStock(amount: number): void {
    this.blastStock = Math.max(0, Math.min(5, this.blastStock + amount));
    if (this.blastStock >= 5) this.blastStockGauge = 1;
  }

  /** 读取真实连续 Token/饭团总量（0.00 ~ 5.00，避免满 5 颗时进度条满格被误算成 6） */
  public getEffectiveStockValue(): number {
    if (this.blastStock >= 5) return 5;
    return Math.max(0, Math.min(5, this.blastStock + Math.max(0, Math.min(0.999, this.blastStockGauge))));
  }

  /** 精确写入连续 Token/饭团总量（0.00 ~ 5.00），供蒸馏等量转移使用 */
  public setEffectiveStockValue(val: number): void {
    const v = Math.max(0, Math.min(5, val));
    if (v >= 5 - 1e-4) {
      this.blastStock = 5;
      this.blastStockGauge = 1;
    } else {
      this.blastStock = Math.floor(v);
      this.blastStockGauge = v - this.blastStock;
    }
  }

  /** 获取抓取举起右手掌心世界坐标（供被抓者脖颈精准吸附与蒸馏流光落点使用） */
  public getGrabHandWorldPos(out = new THREE.Vector3()): THREE.Vector3 {
    this.rig.root.updateMatrixWorld(true);
    const hand = this.rig.bones.HandR;
    if (hand) {
      hand.getWorldPosition(out);
      return out;
    }
    return out.copy(this.pos).addScaledVector(this.forward, 1.15).add(new THREE.Vector3(0, 2.05, 0));
  }

  /** 主动增加 Token / 饭团进度（命中对手与聚气时调用；变身后收集算力更快！） */
  public addTokenProgress(delta: number): void {
    if (this.blastStock >= 5) {
      this.blastStockGauge = 1;
      return;
    }
    const tier = this.getFormTier();
    const formGainMul = tier === 3 ? 1.65 : tier === 2 ? 1.45 : tier === 1 ? 1.25 : 1.0;
    this.blastStockGauge += delta * formGainMul;
    while (this.blastStockGauge >= 1 && this.blastStock < 5) {
      this.blastStockGauge -= 1;
      this.addBlastStock(1);
    }
  }

  /** 获取当前形态 算力/饭团变化率（正数=恢复/s，负数=变身缓减/s） */
  public getTokenDrainRate(): number {
    switch (this.formId) {
      case 'terra':
      case 'sonnet':
        return -0.015; // ~67s / 1 算力
      case 'sol':
      case 'opus':
        return -0.035; // ~28s / 1 算力
      case 'astra':
      case 'carbon':
      case 'fable':
        return -0.055; // ~18s / 1 算力
      case 'pro':
        return -0.015; // ~67s / 1 饭团
      case 'r':
        return -0.035; // ~28s / 1 饭团
      default:
        return 1 / 7.0; // 常态每 7s 自动恢复 1 颗算力/饭团
    }
  }

  /** 推高模型温度（释放高耗技时调用，满 100 进入高温过载：攻击+15%、承伤+10%） */
  public addTemperature(amount: number): boolean {
    if (this.overheatedTimer > 0) return false;
    this.temperature = Math.min(100, this.temperature + amount);
    if (this.temperature >= 100) {
      this.overheatedTimer = 6.0;
      return true;
    }
    return false;
  }

  public get tokenUnit(): string {
    return this.isDeepSeek && this.ricePersonaEnabled ? '饭团' : '算力';
  }

  public isTransformed(): boolean {
    if (this.isGpt || this.isGemini) return this.getFormTier() > 0;
    if (this.isClaude) return this.formId !== null && this.formId !== 'haiku';
    if (this.isDeepSeek) return this.formId !== null && this.formId !== 'flash';
    return false;
  }

  public getBaseFormId(): AnyFormId | null {
    if (this.isGpt) return 'luna';
    if (this.isGemini) return 'hydrogen';
    if (this.isClaude) return 'haiku';
    if (this.isDeepSeek) return 'flash';
    return null;
  }

  public spendBlastStock(amount: number): boolean {
    if (this.blastStock < amount) return false;
    this.blastStock -= amount;
    return true;
  }

  /** BT3 连段补正（btl_char_member.c）：1~4 击不衰减，第 5 击起每击平滑 -3%，下限 50%；移除技能起手 0.85 惩罚 */
  public getProration(_isSkill = false): number {
    const extraHits = this.comboCount - 4;
    if (extraHits <= 0) return 1.0;
    return Math.max(0.5, 1.0 - extraHits * 0.03);
  }

  public registerHitDealt(dmg: number, source: 'melee' | 'blast' | 'skill' = 'melee'): void {
    this.comboCount += 1;
    this.comboDamage += Math.round(dmg);
    // BT3 动态连击保持计时器：1.2s ~ 3.0s
    this.comboDisplayTimer = Math.min(3.0, Math.max(1.2, 1.0 + this.comboDamage * 0.0025));

    if ((this.isGpt || this.isGemini) && source === 'melee' && dmg > 0 && ++this.resonanceHits === 3) {
      this.resonanceHits = 0;
      this.addKi(Number(this.getFormDef()!.passive.params.refund));
      if (this.formId === 'astra') this.addTokenProgress(0.12);
      if (this.formId === 'carbon') this.addTokenProgress(0.1);
    }

    // sonnet 押韵被动：近战与气弹交替命中，每次 +4%（最高 5 层）
    if (this.formId === 'sonnet' && (source === 'melee' || source === 'blast')) {
      if (this.lastRhymeType && this.lastRhymeType !== source) {
        this.rhymeStacks = Math.min(5, this.rhymeStacks + 1);
      }
      this.lastRhymeType = source;
    }
    if ((this.formId === 'astra' || this.formId === 'carbon') && this.fableTimer > 0 && dmg > 0 && this.astraExtensionLeft > 0) {
      const extMs = this.formId === 'carbon'
        ? GEMINI_FORMS.carbon.maintenance.timeExtendPerHitMs!
        : GPT_FORMS.astra.maintenance.timeExtendPerHitMs!;
      const extra = Math.min(this.astraExtensionLeft, extMs / 1000);
      this.astraExtensionLeft -= extra;
      this.fableTimer += extra;
    }
    // fable 命中延长篇章计时 +0.5s（上限 40s）
    if (this.formId === 'fable' && this.fableTimer > 0) {
      this.fableTimer = Math.min(40, this.fableTimer + 0.5);
    }
  }

  public hasSuperArmor(isHeavyOrSkill = false, isKiBlast = false): boolean {
    if (this.armorBuffTimer > 0 || this.superArmorTimer > 0 || this.dashLungeTimer > 0) return true;
    // 发射中的光线与不可打断演出：绝不被小气弹、蓄力气弹或普通攻击打碎/打断！
    if (
      this.state === 'super_fire' ||
      this.state === 'ult_fire' ||
      this.state === 'ult_charge' ||
      this.state === 'transform' ||
      this.state === 'rush_cinematic'
    ) {
      if (isKiBlast || !isHeavyOrSkill) return true;
    }
    // 普通必杀蓄力抬手：免疫气弹与普通攻击打断，仍允许近战重击/破防/必杀抓破绽打断
    if (this.state === 'super_charge' && (isKiBlast || !isHeavyOrSkill)) return true;
    // 长按 J 蓄力重击 / 边冲边蓄重拳期间：普通攻击不能轻易打断（霸体）！
    if ((this.lightCharging || this.dashSmashCharging) && !isHeavyOrSkill) return true;
    // 满 Token 继续按住聚气冲入 Sparking! 期间自带霸体（重击/必杀/扑抓仍可打断！）
    if (this.state === 'charge' && this.ki >= this.maxKi - 1 && !this.sparking && !isHeavyOrSkill) return true;
    if (this.sparking && !isHeavyOrSkill) return true;
    return false;
  }

  public takeDamage(
    dmg: number,
    stunSec: number,
    knockVel: THREE.Vector3 | null,
    opts?: {
      guardable?: boolean;
      chipRatio?: number;
      guardCrush?: boolean;
      isHeavyOrSkill?: boolean;
      isSkill?: boolean;
      isKiBlast?: boolean;
      noStockGain?: boolean;
      attackerYaw?: number;
      reactKey?: string;
      gutStun?: boolean;
      guardKiCost?: number;
    }
  ): { dealt: number; guarded: boolean; guardBroken: boolean; emptyKiDevolved: boolean; isBackHit: boolean; kiExhaustedTriggered: boolean } {
    if (this.state === 'ko' || this.invulnTimer > 0) {
      return { dealt: 0, guarded: false, guardBroken: false, emptyKiDevolved: false, isBackHit: false, kiExhaustedTriggered: false };
    }

    // BT3 BtlHit_IsFromBehind：攻击者朝向与受击者朝向夹角 < 90° => 背面命中（近战/气弹/光束全部生效，直接破防 +20% 伤！）
    let isBackHit = false;
    if (opts?.attackerYaw !== undefined) {
      let diff = this.yaw - opts.attackerYaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      if (Math.abs(diff) < Math.PI * 0.5) {
        isBackHit = true;
      }
    }

    const stats = this.getEffectiveStats();
    let mult = stats.damageTakenMul;
    if (isBackHit) mult *= 1.2;
    if (this.timeStopTimer > 0) mult *= 0.7;
    // 破防（GUARD BREAK!）或气竭（0xEA）期间额外 +20% 承伤加成！
    if (this.state === 'guard_broken' || this.state === 'ki_exhausted') mult *= 1.2;
    if (opts?.isSkill && this.markedTimer > 0) {
      mult *= 1.15;
      this.markedTimer = 0;
    }

    const guardable = opts?.guardable !== false && !isBackHit;
    const guarded = this.state === 'guard' && guardable;
    const chipRatio = opts?.chipRatio ?? 0.25;
    let kiExhaustedTriggered = false;

    // BT3 BtlHit_ApplyGuard result 5：防御挡招支付 Token；若 Token 归零立即进气竭喘息态 (0xBE -> 0xEA)！
    if (guarded && !this.sparking) {
      const cost = opts?.guardKiCost ?? (opts?.isHeavyOrSkill ? 14 : 6);
      this.addKi(-cost);
      if (this.ki <= 0.1) {
        this.ki = 0;
        this.kiExhausted = true;
        this.kiRecoverGoal = 110;
        this.state = 'ki_exhausted';
        this.stateTimer = 2.6;
        kiExhaustedTriggered = true;
      }
    }

    if (guarded && opts?.guardCrush) {
      // 破防！
      const finalDmg = Math.min(Math.max(0, this.hp - 1), dmg * mult * 0.45);
      this.hp = Math.max(1, this.hp - finalDmg);
      this.hitFlash = 1.0;
      this.shakeTimer = 0.14;
      this.state = 'guard_broken';
      this.stateTimer = Math.max(1.15, stunSec);
      this.accumulateStockFromDamage(finalDmg);
      return { dealt: finalDmg, guarded: false, guardBroken: true, emptyKiDevolved: false, isBackHit, kiExhaustedTriggered };
    }

    // BT3 flags = 0xC：防御削血绝不致死（最低保底 1 HP）！
    const rawFinal = guarded ? dmg * mult * chipRatio : dmg * mult;
    const finalDmg = guarded ? Math.min(Math.max(0, this.hp - 1), rawFinal) : rawFinal;
    this.hp = Math.max(guarded ? 1 : 0, this.hp - finalDmg);
    this.hitFlash = guarded ? 0.35 : 1.0;
    this.shakeTimer = guarded ? 0.06 : 0.11;
    if (!guarded) {
      this.lastHitFlashTrigger += 1;
    }
    if (!opts?.noStockGain) {
      this.accumulateStockFromDamage(finalDmg);
    }

    // 空蓝受击强制降回最低形态！
    let emptyKiDevolved = false;
    if (!guarded && finalDmg > 0 && this.isTransformed() && this.ki <= 0.1 && !this.sparking) {
      const baseForm = this.getBaseFormId();
      if (baseForm) {
        this.setForm(baseForm);
        this.transformCooldown = 2.0;
        emptyKiDevolved = true;
      }
    }

    // 时停累计 120 伤提前解冻
    if (this.timeStopTimer > 0) {
      this.timeStopDamageTaken += finalDmg;
      if (this.timeStopDamageTaken >= 120) {
        this.timeStopTimer = 0;
        this.state = 'hitstun';
        this.stateTimer = 0.25;
      }
      if (this.hp <= 0) this.triggerKO(knockVel);
      return { dealt: finalDmg, guarded: false, guardBroken: false, emptyKiDevolved, isBackHit, kiExhaustedTriggered };
    }

    if (!guarded) {
      const armored = this.hasSuperArmor(opts?.isHeavyOrSkill, opts?.isKiBlast);
      const beamOrUltProtected =
        this.state === 'super_fire' ||
        this.state === 'ult_fire' ||
        this.state === 'ult_charge' ||
        this.state === 'transform' ||
        this.state === 'rush_cinematic';
      if (!armored) {
        // BT3 同反应连吃保护 & 不可覆盖吹飞/眩晕保护
        const isLockedReact = this.state === 'knockback' || this.state === 'gut_stun';
        const reactKey = opts?.reactKey ?? (opts?.gutStun ? 'gut' : opts?.isHeavyOrSkill ? 'heavy' : 'light');
        if (!knockVel && !opts?.isSkill && this.state === 'hitstun' && this.lastReactKey === reactKey) {
          this.lastReactCount += 1;
        } else if (!knockVel && !opts?.isSkill) {
          this.lastReactKey = reactKey;
          this.lastReactCount = 1;
        }
        const forceBlowAway = !knockVel && !opts?.isSkill && this.lastReactCount >= 3 && reactKey !== 'light';
        const effKnock =
          knockVel ??
          (forceBlowAway
            ? new THREE.Vector3(-Math.sin(this.yaw) * 20, 6, -Math.cos(this.yaw) * 20)
            : null);

        if (effKnock && !(beamOrUltProtected && (opts?.isKiBlast || !opts?.isSkill))) {
          this.lastReactCount = 0;
          this.vel.copy(effKnock).multiplyScalar(stats.knockbackTakenMul);
          this.state = 'knockback';
          this.groundBounceCount = 0;
          this.knockdownAsymSign = Math.random() < 0.5 ? 1 : -1;
          if (Math.hypot(effKnock.x, effKnock.z) > 1.5) {
            this.yaw = Math.atan2(-effKnock.x, -effKnock.z);
          }
          this.stateTimer = Math.max(0.55, stunSec);
        } else if (
          !effKnock &&
          !isLockedReact &&
          this.state !== 'super_charge' &&
          this.state !== 'ult_charge' &&
          this.state !== 'super_fire' &&
          this.state !== 'ult_fire' &&
          this.state !== 'transform' &&
          this.state !== 'rush_cinematic'
        ) {
          this.state = opts?.gutStun ? 'gut_stun' : 'hitstun';
          this.stateTimer = opts?.gutStun ? Math.max(0.72, stunSec) : stunSec;
        }
      }
      if (this.hp <= 0) {
        this.triggerKO(knockVel);
      }
    } else if (knockVel) {
      this.vel.addScaledVector(knockVel, 0.22);
    }

    return { dealt: finalDmg, guarded, guardBroken: false, emptyKiDevolved, isBackHit, kiExhaustedTriggered };
  }

  private triggerKO(knockVel: THREE.Vector3 | null): void {
    this.state = 'ko';
    this.stateTimer = 999;
    this.sparking = false;
    this.timeStopTimer = 0;
    if (knockVel) this.vel.copy(knockVel).multiplyScalar(1.2);
  }

  private accumulateStockFromDamage(dmg: number): void {
    const regenMul = this.getEffectiveStats().blastStockRegenMul;
    if (regenMul <= 0 || this.blastStock >= 5) return;
    this.damageAccumForStock += dmg * regenMul;
    while (this.damageAccumForStock >= 150 && this.blastStock < 5) {
      this.damageAccumForStock -= 150;
      this.addBlastStock(1);
    }
  }

  public canTransform(mode: 'next' | 'skip' | 'revert' | 'revert_all'): { ok: boolean; target: AnyFormId | null; cost: number; reason?: string } {
    if (
      this.state === 'hitstun' ||
      this.state === 'knockback' ||
      this.state === 'guard_broken' ||
      this.state === 'clash' ||
      this.state === 'ult_charge' ||
      this.state === 'ult_fire' ||
      this.state === 'time_stopped' ||
      this.state === 'transform' ||
      this.blindTimer > 0
    ) {
      return { ok: false, target: null, cost: 0, reason: '当前状态不可变身' };
    }

    // DeepSeek 三阶变身：Flash -> Pro (2珠) -> R (2珠)；双击 skip 从 Flash 直跃 R (4珠)，与 Claude 同阶成本对称
    if (this.isDeepSeek) {
      const idx = DEEPSEEK_FORM_ORDER.indexOf(this.deepSeekFormId);
      if (mode === 'revert_all') {
        if (idx <= 0) return { ok: false, target: null, cost: 0, reason: '已是常态' };
        return { ok: true, target: DEEPSEEK_FORM_ORDER[0], cost: 0 };
      }
      if (mode === 'revert') {
        if (idx <= 0) return { ok: false, target: null, cost: 0, reason: '已是常态' };
        return { ok: true, target: DEEPSEEK_FORM_ORDER[idx - 1], cost: 0 };
      }
      if (this.transformCooldown > 0) {
        return { ok: false, target: null, cost: 0, reason: '变身冷却中' };
      }
      if (mode === 'skip' && this.deepSeekFormId === 'flash' && this.blastStock >= 4) {
        return { ok: true, target: 'r', cost: 4 };
      }
      if (idx >= DEEPSEEK_FORM_ORDER.length - 1) {
        return { ok: false, target: null, cost: 0, reason: '已达终极档位 R（↓+L 降阶 / 长按 L 解除）' };
      }
      const step = DEEPSEEK_CONFIG.transformation.upgradeSteps[idx];
      const nextForm = step?.to ?? DEEPSEEK_FORM_ORDER[idx + 1];
      const cost = 2; // 统一同阶变身成本（与 Claude Haiku→Sonnet→Opus 1:1 对称）
      if (this.blastStock < cost) {
        return { ok: false, target: nextForm, cost, reason: `需要 ${cost} ${this.tokenUnit}` };
      }
      return { ok: true, target: nextForm, cost };
    }

    if (this.isGpt && isGptForm(this.formId)) {
      const tier = GPT_ORDER.indexOf(this.formId);
      if (mode === 'revert' || mode === 'revert_all') {
        return { ok: tier > 0, target: tier ? GPT_ORDER[mode === 'revert' ? tier - 1 : 0] : null, cost: 0 };
      }
      // GPT 始终逐阶升格，双击变身也只前进一步。
      const target = GPT_ORDER[tier + 1] ?? null;
      if (!target) return { ok: false, target, cost: 0, reason: '已达 Astra' };
      const cost = 2;
      if (this.transformCooldown > 0) return { ok: false, target, cost, reason: '变身冷却中' };
      if (target === 'astra' && !this.fourthTierUnlocked) {
        return { ok: false, target, cost, reason: '需 HP≤50% 或 Sparking' };
      }
      if (this.blastStock < cost) return { ok: false, target, cost, reason: '需要 2 算力' };
      return { ok: true, target, cost };
    }
    if (this.isGemini && isGeminiForm(this.formId)) {
      const tier = GEMINI_ORDER.indexOf(this.formId);
      if (mode === 'revert' || mode === 'revert_all') {
        return { ok: tier > 0, target: tier ? GEMINI_ORDER[mode === 'revert' ? tier - 1 : 0] : null, cost: 0 };
      }
      const target = GEMINI_ORDER[tier + 1] ?? null;
      if (!target) return { ok: false, target, cost: 0, reason: '已达 Carbon' };
      const cost = 2;
      if (this.transformCooldown > 0) return { ok: false, target, cost, reason: '变身冷却中' };
      if (target === 'carbon' && !this.fourthTierUnlocked) {
        return { ok: false, target, cost, reason: '需 HP≤50% 或 Sparking' };
      }
      if (this.blastStock < cost) return { ok: false, target, cost, reason: '需要 2 算力' };
      return { ok: true, target, cost };
    }
    if (!this.isClaude || !this.formId) return { ok: false, target: null, cost: 0, reason: '非变身角色' };
    const idx = FORM_ORDER.indexOf(this.formId as FormId);
    if (mode === 'revert_all') {
      if (idx <= 0) return { ok: false, target: null, cost: 0, reason: '已是常态' };
      return { ok: true, target: FORM_ORDER[0], cost: 0 };
    }
    if (mode === 'revert') {
      if (idx <= 0) return { ok: false, target: null, cost: 0, reason: '已是常态' };
      return { ok: true, target: FORM_ORDER[idx - 1], cost: 0 };
    }

    if (this.transformCooldown > 0) {
      return { ok: false, target: null, cost: 0, reason: '变身冷却中' };
    }

    const fableUnlocked = this.fourthTierUnlocked;

    if (mode === 'skip') {
      if (this.formId === 'haiku' && this.blastStock >= 4) {
        return { ok: true, target: 'opus', cost: 4 };
      }
      if (this.formId === 'sonnet' && this.blastStock >= 4 && fableUnlocked) {
        return { ok: true, target: 'fable', cost: 4 };
      }
    }

    if (idx >= FORM_ORDER.length - 1) return { ok: false, target: null, cost: 0, reason: '已达终极形态（↓+L 降阶 / 长按 L 解除）' };
    const nextForm = FORM_ORDER[idx + 1];
    if (nextForm === 'fable' && !fableUnlocked) {
      return { ok: false, target: nextForm, cost: 2, reason: '需 HP≤50% 或 Sparking' };
    }
    if (this.blastStock < 2) {
      return { ok: false, target: nextForm, cost: 2, reason: `需要 2 ${this.tokenUnit}` };
    }
    return { ok: true, target: nextForm, cost: 2 };
  }

  public updateTimers(dt: number, infiniteTokens = false, infiniteSparking = false): { autoRevertTo: AnyFormId | null; reason: string } {
    let autoRevertTo: AnyFormId | null = null;
    let reason = '';

    this.attackCooldown = Math.max(0, this.attackCooldown - dt);
    this.blastCooldown = Math.max(0, this.blastCooldown - dt);
    this.vanishCooldown = Math.max(0, this.vanishCooldown - dt);
    this.grabCooldown = Math.max(0, this.grabCooldown - dt);
    this.comboResetTimer = Math.max(0, this.comboResetTimer - dt);
    if (this.comboResetTimer <= 0) {
      this.comboStep = 0;
    }
    this.hitFlash = Math.max(0, this.hitFlash - dt * 6.5);
    this.afterimageTimer = Math.max(0, this.afterimageTimer - dt);
    this.vanishBlinkTimer = Math.max(0, this.vanishBlinkTimer - dt);
    this.vanishStepTimer = Math.max(0, this.vanishStepTimer - dt);
    this.dashLungeTimer = Math.max(0, this.dashLungeTimer - dt);
    this.rockTimer = Math.max(0, this.rockTimer - dt);

    this.invulnTimer = Math.max(0, this.invulnTimer - dt);
    this.superArmorTimer = Math.max(0, this.superArmorTimer - dt);
    this.transformCooldown = Math.max(0, this.transformCooldown - dt);
    this.opusFatigueTimer = Math.max(0, this.opusFatigueTimer - dt);
    this.fableAutoDodgeCooldown = Math.max(0, this.fableAutoDodgeCooldown - dt);
    this.armorBuffTimer = Math.max(0, this.armorBuffTimer - dt);
    this.blindTimer = Math.max(0, this.blindTimer - dt);
    this.timeStopCooldown = Math.max(0, this.timeStopCooldown - dt);
    this.slowTimer = Math.max(0, this.slowTimer - dt);
    this.markedTimer = Math.max(0, this.markedTimer - dt);
    this.perceptionTimer = Math.max(0, this.perceptionTimer - dt);
    if (this.vanishChaseDelay > 0) {
      this.vanishChaseDelay = Math.max(0, this.vanishChaseDelay - dt);
    } else {
      this.vanishChaseWindow = Math.max(0, this.vanishChaseWindow - dt);
      if (this.vanishChaseWindow <= 0) {
        this.vanishChaseCount = 0;
        this.vanishChaseFreeFirst = false;
        this.vanishChaseCueShown = false;
      }
    }
    this.zCounterWindow = Math.max(0, this.zCounterWindow - dt);
    this.guardPerfectTimer = Math.max(0, this.guardPerfectTimer - dt);
    this.guardPerfectLockTimer = Math.max(0, this.guardPerfectLockTimer - dt);
    this.guardDeflectTimer = Math.max(0, this.guardDeflectTimer - dt);
    this.guardDeflectCooldown = Math.max(0, this.guardDeflectCooldown - dt);
    this.shakeTimer = Math.max(0, this.shakeTimer - dt);
    if (this.freezeDelay > 0) {
      this.freezeDelay = Math.max(0, this.freezeDelay - dt);
    } else if (this.freezeTimer > 0) {
      this.freezeTimer = Math.max(0, this.freezeTimer - dt);
    }
    if (this.state === 'ki_exhausted') {
      this.addKi(dt * 42);
      if (this.ki >= this.kiRecoverGoal || this.stateTimer <= 0) {
        this.kiExhausted = false;
        this.ki = Math.max(this.ki, Math.min(this.maxKi, this.kiRecoverGoal * 0.85));
        this.state = 'idle';
        this.stateTimer = 0;
      }
    }

    if (this.autoDodgeTimer > 0) {
      this.autoDodgeTimer -= dt;
      if (this.autoDodgeTimer <= 0) this.autoDodgeCharges = 0;
    }
    if (this.counterTimer > 0) {
      this.counterTimer -= dt;
      if (this.counterTimer <= 0) this.counterType = 'none';
    }
    if (this.timeStopTimer > 0) {
      this.timeStopTimer -= dt;
      if (this.timeStopTimer <= 0 && this.state === 'time_stopped') {
        this.state = 'idle';
      }
    }

    // DeepSeek 专属状态计时
    if (this.tidalBarrierTimer > 0) {
      this.tidalBarrierTimer -= dt;
      if (this.tidalBarrierTimer <= 0) this.tidalBarrierCharges = 0;
    }
    this.cotOverclockTimer = Math.max(0, this.cotOverclockTimer - dt);
    this.causalCounterTimer = Math.max(0, this.causalCounterTimer - dt);

    // 模型温度自然冷却 / 高温过载倒计时
    if (this.overheatedTimer > 0) {
      this.overheatedTimer = Math.max(0, this.overheatedTimer - dt);
      this.temperature = (this.overheatedTimer / 6.0) * 100;
    } else if (this.temperature > 0) {
      this.temperature = Math.max(0, this.temperature - dt * 5.8);
    }
    this.riceBowlShowTimer = Math.max(0, this.riceBowlShowTimer - dt);
    this.riceEatingTimer = Math.max(0, this.riceEatingTimer - dt);
    // 待机干饭触发（仅非受击/非锁定 idle 且开启 ricePersona）
    if (this.isDeepSeek && this.ricePersonaEnabled && this.state === 'idle' && !this.isMenuShowcase) {
      this.riceIdleTimer += dt;
      if (this.riceIdleTimer >= 3.2 && this.riceEatingTimer <= 0) {
        this.riceIdleTimer = 0;
        this.riceEatingTimer = 1.6;
      }
    } else if (this.state !== 'idle') {
      this.riceIdleTimer = 0;
      if (this.state === 'hitstun' || this.state === 'knockback' || this.state === 'guard_broken') {
        this.riceEatingTimer = 0;
        this.riceBowlShowTimer = 0;
      }
    }

    for (const k of Object.keys(this.skillCooldowns)) {
      this.skillCooldowns[k] = Math.max(0, this.skillCooldowns[k] - dt);
    }

    if (this.comboDisplayTimer > 0) {
      this.comboDisplayTimer -= dt;
      if (this.comboDisplayTimer <= 0) {
        this.comboCount = 0;
        this.resonanceHits = 0;
        this.comboDamage = 0;
        this.zCounterChain = 0;
      }
    }

    // 血条滞后尾迹（对齐 BT3 分段加速：缺口越大掉得越快！）
    if (this.hpTrail > this.hp) {
      const gap = this.hpTrail - this.hp;
      const drainSpeed = gap > 220 ? 480 : gap > 110 ? 340 : 210;
      this.hpTrail = Math.max(this.hp, this.hpTrail - dt * drainSpeed);
    } else {
      this.hpTrail = this.hp;
    }

    // Token / 饭团生态：常态缓慢恢复；变身档位持续缓减（越高阶烧得越快），归零强制降回最低常态！
    const stats = this.getEffectiveStats();
    const rate = this.getTokenDrainRate();
    if (this.state !== 'ko' && this.state !== 'transform') {
      if (infiniteTokens) {
        this.blastStock = 5;
        this.blastStockGauge = 1;
      } else if (rate > 0) {
        if (this.blastStock < 5) {
          this.blastStockGauge += rate * dt * stats.blastStockRegenMul;
          if (this.blastStockGauge >= 1) {
            this.blastStockGauge -= 1;
            this.addBlastStock(1);
          }
        } else {
          this.blastStockGauge = 1;
        }
      } else {
        // 变身期间消耗 Token/饭团
        this.blastStockGauge += rate * dt;
        if (this.blastStockGauge < 0) {
          if (this.blastStock > 0) {
            this.blastStock -= 1;
            this.blastStockGauge = 1 + this.blastStockGauge;
          } else {
            this.blastStockGauge = 0;
            const baseForm = this.getBaseFormId();
            if (baseForm) {
              this.setForm(baseForm);
              this.transformCooldown = 2.0;
              autoRevertTo = baseForm;
              reason = `${this.tokenUnit} 枯竭 · 强制退回常态`;
            }
          }
        }
      }
    }

    // Sparking 爆气衰减（对齐 BT3 flag 0xBB：必杀/乱舞/变身/对波演出期间暂停衰减！）
    const pauseSparkDrain =
      this.state === 'super_charge' ||
      this.state === 'super_fire' ||
      this.state === 'ult_charge' ||
      this.state === 'ult_fire' ||
      this.state === 'rush_cinematic' ||
      this.state === 'transform' ||
      this.state === 'clash';
    if (this.sparking) {
      if (infiniteSparking) {
        this.sparkingGauge = 100;
      } else if (!pauseSparkDrain) {
        this.sparkingGauge -= dt * 5.0 * stats.sparkingDrainMul;
        if (this.sparkingGauge <= 0) {
          this.sparking = false;
          this.sparkingGauge = 0;
        }
      }
    }

    // 形态维持机制（opus Ki -3/s，归零 2s 强制降阶；fable 25s 篇章计时）
    if (this.formId === 'opus' && this.state !== 'ko' && this.state !== 'transform') {
      if (this.state !== 'charge' && !this.sparking) {
        this.addKi(-stats.kiDrainPerSec * dt);
      }
      if (this.ki <= 0.1 && !this.sparking) {
        this.opusZeroKiTimer += dt;
        if (this.opusZeroKiTimer >= 2.0) {
          this.setForm('sonnet');
          this.opusFatigueTimer = 2.0;
          autoRevertTo = 'sonnet';
          reason = 'Token 耗尽 · 退回十四行诗';
        }
      } else {
        this.opusZeroKiTimer = 0;
      }
    }
    // 四阶到期后退回本角色的三阶，结束爆气，保留一格 Token。
    if ((this.formId === 'fable' || this.formId === 'astra' || this.formId === 'carbon') && this.state !== 'ko' && this.state !== 'transform') {
      this.fableTimer -= dt;
      // 减去固定时间步后可能残留极小正数，避免 Astra/Carbon 多维持一帧。
      if (this.fableTimer <= (this.formId === 'astra' || this.formId === 'carbon' ? 1e-9 : 0)) {
        autoRevertTo = this.formId === 'astra' ? 'sol' : this.formId === 'carbon' ? 'neon' : 'opus';
        this.setForm(autoRevertTo);
        this.ki = 100;
        this.sparking = false;
        this.sparkingGauge = 0;
        reason = autoRevertTo === 'sol'
          ? '星海落幕 · 退回耀日'
          : autoRevertTo === 'neon'
            ? '星穹退隐 · 退回霓虹'
            : '篇章终结 · 退回巨著';
      }
    }

    return { autoRevertTo, reason };
  }

  private resolveAnimationClip(): { name: string; fade: number; speed: number; forceRestart: boolean } {
    const spdMul = this.poseAnimTimeScale;
    switch (this.state) {
      case 'idle':
        return { name: 'idle', fade: 0.16, speed: 1.0 * spdMul, forceRestart: false };
      case 'move':
        return { name: 'move', fade: 0.12, speed: 1.15 * spdMul, forceRestart: false };
      case 'dash':
        return { name: 'dash', fade: 0.08, speed: 1.35 * spdMul, forceRestart: false };
      case 'charge':
      case 'transform':
        return { name: 'charge', fade: 0.1, speed: (this.sparking ? 1.5 : 1.2) * spdMul, forceRestart: false };
      case 'attack': {
        const idx = ((Math.max(1, this.comboStep) - 1) % 4) + 1;
        const restarted = this.comboStep !== this.lastComboStepPlayed;
        this.lastComboStepPlayed = this.comboStep;
        return { name: `attack_${idx}`, fade: 0.04, speed: (this.sparking ? 1.28 : 1.12) * spdMul, forceRestart: restarted };
      }
      case 'heavy_attack':
        return { name: 'attack_4', fade: 0.05, speed: 1.05 * spdMul, forceRestart: false };
      case 'rush_cinematic':
        return { name: `attack_${((Math.floor(performance.now() / 110) % 4) + 1)}`, fade: 0.04, speed: 1.65, forceRestart: false };
      case 'skill_cast': {
        const clip = this.activeSkillCast?.skill.presentation.animClips[0] ?? 'super_charge';
        return { name: clip, fade: 0.06, speed: 1.15 * spdMul, forceRestart: false };
      }
      case 'blast':
        return { name: 'blast', fade: 0.04, speed: 1.25 * spdMul, forceRestart: this.activeClipName !== 'blast' };
      case 'super_charge':
        return { name: 'super_charge', fade: 0.1, speed: 1.2, forceRestart: false };
      case 'super_fire':
        return { name: 'super_fire', fade: 0.06, speed: 1.25, forceRestart: false };
      case 'ult_charge':
        return { name: 'ult_charge', fade: 0.1, speed: 1.25, forceRestart: false };
      case 'ult_fire':
        return { name: 'ult_fire', fade: 0.06, speed: 1.3, forceRestart: false };
      case 'clash':
        return { name: 'clash', fade: 0.06, speed: 1.6, forceRestart: false };
      case 'guard':
      case 'perception':
        return { name: 'guard', fade: 0.06, speed: 1.0, forceRestart: false };
      case 'vanish':
        return { name: 'dash', fade: 0.04, speed: 1.6, forceRestart: false };
      case 'grab_lunge':
        return { name: 'dash', fade: 0.04, speed: 1.7, forceRestart: false };
      case 'grab_distill':
        return { name: 'idle', fade: 0.06, speed: 1.0, forceRestart: false };
      case 'grab_throw':
        return { name: 'attack_4', fade: 0.04, speed: 1.15, forceRestart: false };
      case 'grabbed':
        return { name: 'hitstun', fade: 0.04, speed: 1.0, forceRestart: false };
      case 'hitstun':
      case 'guard_broken':
      case 'blind':
        return { name: 'hitstun', fade: 0.04, speed: 1.15, forceRestart: false };
      case 'knockback':
        return { name: 'idle', fade: 0.08, speed: 0.4, forceRestart: false };
      case 'knockdown':
        return { name: 'idle', fade: 0.08, speed: 0.35, forceRestart: false };
      case 'getup':
        return { name: 'idle', fade: 0.14, speed: 0.9, forceRestart: false };
      case 'recovery':
        return { name: 'dash', fade: 0.05, speed: 1.8, forceRestart: false };
      case 'ko':
        return { name: 'idle', fade: 0.08, speed: 0.25, forceRestart: false };
      case 'win':
        return { name: 'win', fade: 0.2, speed: 1.0, forceRestart: false };
      default:
        return { name: 'idle', fade: 0.16, speed: 1.0, forceRestart: false };
    }
  }

  public syncVisuals(dt: number, elapsed: number, targetDir: THREE.Vector3): void {
    const { root, body, mixer, actions, celMat, outlineMat, auraMat, auraMesh, groundRing, emblemGroup } = this.rig;

    root.position.copy(this.pos);
    root.rotation.y = this.yaw;

    // 目标气焰强度：变身形态不再常驻厚重气焰（背后 AI 标志光盘已足够！）
    // 平时仅随气力比例极轻柔泛光；仅 Sparking / 主动聚气 / 开大 / 变身瞬间显现明显火焰！
    const kiRatio = this.ki / this.maxKi;
    let targetAura = kiRatio * 0.34;
    if (this.sparking) targetAura = Math.max(targetAura, 0.94);
    if (this.state === 'charge' || this.state === 'transform') targetAura = Math.max(targetAura, 1.05);
    if (this.state === 'super_charge' || this.state === 'ult_charge') targetAura = 1.22;
    if (this.state === 'super_fire' || this.state === 'ult_fire' || this.state === 'clash') targetAura = 1.32;
    if (this.state === 'ko') targetAura = 0;
    this.auraIntensity = THREE.MathUtils.lerp(this.auraIntensity, targetAura, Math.min(1, dt * 9));

    // 骨骼动画混合驱动（时停时冻结动画！）
    const hasSkeletalAnim = mixer !== null && Object.keys(actions).length > 0;
    if (hasSkeletalAnim && this.state !== 'time_stopped') {
      if (this.state !== 'attack') {
        this.lastComboStepPlayed = -1;
      }
      const { name, fade, speed, forceRestart } = this.resolveAnimationClip();
      const targetAction = actions[name] ?? actions.idle;
      if (targetAction) {
        targetAction.setEffectiveTimeScale(speed);
        const needRetriggerHit =
          name === 'hitstun' && this.lastHitFlashTrigger > 0 && this.activeClipName === 'hitstun';
        if (needRetriggerHit) {
          this.lastHitFlashTrigger = 0;
          targetAction.reset().play();
        } else if (name !== this.activeClipName || forceRestart) {
          const prevAction = this.activeClipName ? actions[this.activeClipName] : undefined;
          targetAction.reset().play();
          if (prevAction && prevAction !== targetAction) {
            prevAction.crossFadeTo(targetAction, fade, false);
          }
          this.activeClipName = name;
          if (name === 'hitstun') this.lastHitFlashTrigger = 0;
        }
      }
      mixer.update(dt);
    }

    // 记录击飞/倒地/KO/起身的独立演化时间，消除跳帧感
    if (this.state !== this.lastPoseState) {
      this.lastPoseState = this.state;
      this.fallStateElapsed = 0;
    } else {
      this.fallStateElapsed += dt;
    }

    // 扑抓 -> 掐脖举起蒸馏 -> 狠狠扔下、清晰打击挥拳/踢腿 与 关节化物理倒飞/倒地/起身 的无扭曲欧拉骨骼覆盖！
    this.applyGrabBonePose(elapsed);
    this.applyCombatBonePose();
    if (this.isGpt) poseGpt(this, elapsed);
    if (this.isGemini) poseGemini(this, elapsed);
    this.applyRagdollFallPose(elapsed);
    this.applyMenuShowcasePose(elapsed, dt);

    // 轻量程序化打击感增强 + 形态姿态偏移
    let rx = 0, ry = 0, rz = 0;
    const baseS = this.poseScale * (this.armorBuffTimer > 0 ? 1.04 : 1.0);
    let sx = baseS, sy = baseS, sz = baseS;
    let ox = 0;
    let oy = this.poseHoverOffset;
    let oz = 0;

    const bob = Math.sin(elapsed * 4.5 + (this.profile.id === 'claude' ? 0 : 1.7)) * this.poseIdleBobAmp;

    if (hasSkeletalAnim) {
      switch (this.state) {
        case 'idle':
          oy += this.pos.y > 0.25 || this.poseHoverOffset > 0.01 ? bob : 0;
          break;
        case 'charge':
        case 'transform':
          ox = (Math.random() - 0.5) * 0.036;
          oz = (Math.random() - 0.5) * 0.036;
          oy += 0.05 + Math.sin(elapsed * 28) * 0.02;
          break;
        case 'attack': {
          const phase = Math.max(0, Math.min(1, 1 - this.stateTimer / 0.26));
          const swing = Math.sin(phase * Math.PI);
          const step = ((Math.max(1, this.comboStep) - 1) % 5) + 1;
          // 每段击打给予鲜明的突进冲量与身法幅度！
          oz = (step === 5 ? 0.66 : 0.48) * swing;
          if (step === 1) ry = -0.32 * swing;
          else if (step === 2) ry = 0.36 * swing;
          else if (step === 3) {
            ry = phase * Math.PI * 1.15;
            rx = -0.2 * swing;
          } else if (step === 4) {
            oy += 0.26 * swing;
            rx = -0.14 * swing;
          } else {
            ry = phase * Math.PI * 2;
            oy += 0.22 * swing;
          }
          break;
        }
        case 'heavy_attack': {
          const phase = Math.max(0, Math.min(1, 1 - this.stateTimer / 0.38));
          if (phase < 0.34) {
            // 蓄力后仰拉满前摇
            const w = phase / 0.34;
            oz = -0.28 * w;
            rx = -0.22 * w;
            ry = -0.45 * w;
          } else {
            // 猛烈向前爆发轰砸！
            const s = (phase - 0.34) / 0.66;
            const snap = Math.sin(s * Math.PI);
            oz = THREE.MathUtils.lerp(-0.28, 0.72, Math.sin(s * Math.PI * 0.6));
            rx = THREE.MathUtils.lerp(-0.22, 0.34, snap);
            ry = THREE.MathUtils.lerp(-0.45, 0.48, Math.min(1, s * 1.5));
          }
          break;
        }
        case 'super_charge':
        case 'ult_charge':
        case 'skill_cast':
          ox = (Math.random() - 0.5) * 0.042;
          oz = (Math.random() - 0.5) * 0.042;
          oy += 0.08;
          break;
        case 'super_fire':
        case 'ult_fire':
        case 'clash':
          ox = (Math.random() - 0.5) * 0.028;
          oz = -0.08 + Math.sin(elapsed * 48) * 0.035;
          break;
        case 'hitstun':
        case 'gut_stun':
        case 'guard_broken':
        case 'ki_exhausted': {
          // BT3 确定性正交横摆受击震颤（奇偶步交替，绝不无规律抖碎！）
          if (this.shakeTimer > 0) {
            const odd = (Math.floor(this.shakeTimer * 48) & 1) ? 1 : -1;
            ox = odd * 0.085;
          }
          if (this.state === 'gut_stun') {
            rx = 0.28;
            oz = -0.14;
            oy -= 0.08;
          } else if (this.state === 'ki_exhausted') {
            rx = 0.22 + Math.sin(elapsed * 7) * 0.08;
            oy -= 0.1 + Math.sin(elapsed * 7) * 0.04;
          } else {
            oz = -0.08;
          }
          break;
        }
        case 'roll_recovery': {
          rx = elapsed * 20;
          oy = 0.18;
          break;
        }
        case 'knockback': {
          // 抛物线物理后仰倒飞：依据垂直速度动态俯仰（平滑过渡，绝不立正转圈！）
          const hSpd = Math.max(4, Math.hypot(this.vel.x, this.vel.z));
          const pitchBias = THREE.MathUtils.clamp(this.vel.y / (hSpd * 1.55), -0.45, 0.35);
          const targetRx = -0.82 - pitchBias + Math.sin(elapsed * 14) * 0.04;
          const targetRz = Math.sin(elapsed * 9) * 0.06 * this.knockdownAsymSign;
          this.smoothedBodyRx = THREE.MathUtils.lerp(this.smoothedBodyRx, targetRx, Math.min(1, dt * 13));
          this.smoothedBodyRz = THREE.MathUtils.lerp(this.smoothedBodyRz, targetRz, Math.min(1, dt * 12));
          rx = this.smoothedBodyRx;
          rz = this.smoothedBodyRz;
          break;
        }
        case 'knockdown':
        case 'ko': {
          // 全关节化软着陆：不再叠加 stiff ko 剪辑，仅平滑贴合真实地形坡面法线！
          const n = this.currentGroundNormal;
          const sinY = Math.sin(this.yaw);
          const cosY = Math.cos(this.yaw);
          const slopeFwd = n.x * sinY + n.z * cosY;
          const slopeSide = n.x * cosY - n.z * sinY;
          const targetRx = THREE.MathUtils.clamp(slopeFwd * 0.85, -0.42, 0.42);
          const targetRz = THREE.MathUtils.clamp(-slopeSide * 0.85, -0.42, 0.42);
          this.smoothedBodyRx = THREE.MathUtils.lerp(this.smoothedBodyRx, targetRx, Math.min(1, dt * 10));
          this.smoothedBodyRz = THREE.MathUtils.lerp(this.smoothedBodyRz, targetRz, Math.min(1, dt * 10));
          rx = this.smoothedBodyRx;
          rz = this.smoothedBodyRz;
          break;
        }
        case 'getup': {
          const p = Math.max(0, Math.min(1, 1 - this.stateTimer / 0.42));
          const targetRx = Math.sin(p * Math.PI) * 0.16;
          this.smoothedBodyRx = THREE.MathUtils.lerp(this.smoothedBodyRx, targetRx, Math.min(1, dt * 12));
          this.smoothedBodyRz = THREE.MathUtils.lerp(this.smoothedBodyRz, 0, Math.min(1, dt * 12));
          rx = this.smoothedBodyRx;
          rz = this.smoothedBodyRz;
          break;
        }
        case 'recovery':
          // 空中受身高速翻滚稳姿
          rx = elapsed * 18;
          oy = 0.25;
          break;
        case 'grab_lunge':
          rx = 0.26;
          oy += 0.06;
          break;
        case 'grab_distill':
          rx = -0.05;
          ox = (Math.random() - 0.5) * 0.015;
          break;
        case 'grab_throw': {
          const p = Math.max(0, Math.min(1, this.grabPhase));
          rx = p < 0.26 ? -0.18 : THREE.MathUtils.lerp(-0.18, 0.34, (p - 0.26) / 0.74);
          oz = p >= 0.26 ? Math.sin(((p - 0.26) / 0.74) * Math.PI) * 0.3 : -0.08;
          break;
        }
        case 'grabbed':
          ox = Math.sin(elapsed * 32) * 0.032;
          oz = Math.cos(elapsed * 28) * 0.025;
          rx = -0.08 + Math.sin(elapsed * 14) * 0.05;
          break;
        default:
          break;
      }
    }

    if ((this.state === 'move' || this.state === 'dash') && targetDir.lengthSq() > 0.01) {
      const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
      const sideVel = this.vel.dot(right);
      rz = THREE.MathUtils.clamp(-sideVel * 0.015, -0.34, 0.34);
    }

    if (this.state !== 'knockback' && this.state !== 'knockdown' && this.state !== 'ko' && this.state !== 'getup') {
      this.smoothedBodyRx = THREE.MathUtils.lerp(this.smoothedBodyRx, 0, Math.min(1, dt * 16));
      this.smoothedBodyRz = THREE.MathUtils.lerp(this.smoothedBodyRz, 0, Math.min(1, dt * 16));
    }

    if (this.vanishBlinkTimer > 0) {
      const vt = this.vanishBlinkTimer / 0.16;
      if (vt > 0.55) {
        // 瞬移首瞬间：极速收窄拉细并隐现，营造「嗖地消失」残像感
        sx *= 0.18;
        sy *= 1.42;
        sz *= 0.18;
      } else {
        // 瞬移重现：从细光弹回本体并带微幅过冲
        const p = 1 - vt / 0.55;
        const pop = Math.sin(p * Math.PI) * 0.1;
        sx *= 0.18 + 0.82 * p + pop;
        sy *= 1.42 - 0.42 * p;
        sz *= 0.18 + 0.82 * p + pop;
      }
    }

    if (this.headPatTimer > 0) {
      this.headPatTimer = Math.max(0, this.headPatTimer - dt);
      const hp = 1 - this.headPatTimer / 1.25;
      const env = Math.sin(Math.min(1, hp / 0.16) * Math.PI * 0.5) * Math.pow(Math.max(0, 1 - Math.max(0, hp - 0.16) / 0.84), 1.3);
      oy -= 0.06 * env;
      sy *= 1 - env * 0.015;
      sx *= 1 + env * 0.012;
      sz *= 1 + env * 0.012;
    }
    if (this.pokeBounceTimer > 0) {
      this.pokeBounceTimer = Math.max(0, this.pokeBounceTimer - dt);
      const dur = this.pokeKind === 'eat' ? 1.35 : 1.05;
      const pp = 1 - this.pokeBounceTimer / dur;
      if (this.pokeKind === 'eat') {
        oy += Math.abs(Math.sin(pp * Math.PI * 5.5)) * 0.028;
      } else if (this.pokeKind === 'cheer') {
        const hop2 = Math.abs(Math.sin(pp * Math.PI * 2)) * (1 - pp * 0.3);
        oy += hop2 * 0.14;
        sy *= 1 + hop2 * 0.02;
        sx *= 1 - hop2 * 0.012;
        sz *= 1 - hop2 * 0.012;
      } else {
        const hop = Math.sin(Math.min(1, pp * 1.9) * Math.PI) * (1 - pp * 0.35);
        oy += hop * 0.20;
        sy *= 1 + hop * 0.024;
        sx *= 1 - hop * 0.015;
        sz *= 1 - hop * 0.015;
      }
    }

    body.position.set(ox, oy, oz);
    body.rotation.set(rx, ry, rz);
    body.scale.set(sx, sy, sz);

    // 多点真地形防穿模实时解算（直接采样头、胸、髋、双腿、双肘的世界坐标 vs 该点下方真实地形高度！）
    const isFallingPose =
      this.state === 'knockback' || this.state === 'knockdown' || this.state === 'getup' || this.state === 'ko';
    if (isFallingPose) {
      root.updateMatrixWorld(true);
      const b = this.rig.bones;
      const samplePts: Array<{ obj: THREE.Object3D | undefined; rad: number }> = [
        { obj: b.Head, rad: 0.72 },      // Q 版大头与后脑长发厚度（全顶点零穿模实测校准）
        { obj: b.Chest, rad: 0.64 },     // 后背发梢与肩袖厚度
        { obj: b.Hips, rad: 0.62 },      // 含长发后摆/裙摆/鲸尾/龙尾最深顶点厚度
        { obj: b.LegL, rad: 0.28 },
        { obj: b.LegR, rad: 0.28 },
        { obj: b.UpperArmL, rad: 0.38 },
        { obj: b.UpperArmR, rad: 0.38 },
        { obj: b.ForeArmL, rad: 0.3 },
        { obj: b.ForeArmR, rad: 0.3 },
      ];
      const wp = new THREE.Vector3();
      let maxPen = 0;
      const queryY = this.terrainHeightFn;
      for (const sp of samplePts) {
        if (!sp.obj) continue;
        sp.obj.getWorldPosition(wp);
        const surfY = queryY ? queryY(wp.x, wp.z) : this.currentGroundY;
        const pen = surfY + sp.rad - wp.y;
        if (pen > maxPen) maxPen = pen;
      }
      // 只要有任何肢体贴破地表立刻瞬时托起（绝对零穿模！）；下降时温和阻尼落回（不抖动！）
      if (maxPen > this.smoothedGroundLift) {
        this.smoothedGroundLift = maxPen;
      } else {
        this.smoothedGroundLift = THREE.MathUtils.lerp(this.smoothedGroundLift, maxPen, Math.min(1, dt * 12));
      }
      if (this.smoothedGroundLift > 0.002) {
        body.position.y += this.smoothedGroundLift;
      }
    } else if (this.smoothedGroundLift > 0.001) {
      this.smoothedGroundLift = THREE.MathUtils.lerp(this.smoothedGroundLift, 0, Math.min(1, dt * 16));
      body.position.y += this.smoothedGroundLift;
    }

    // 材质 uniform 更新
    celMat.uniforms.uTime.value = elapsed;
    celMat.uniforms.uAuraIntensity.value = this.auraIntensity;
    celMat.uniforms.uHitFlash.value = this.hitFlash;
    this.updateFacialExpression(dt, elapsed);
    outlineMat.uniforms.uAuraIntensity.value = this.auraIntensity;

    // 气焰外壳（收敛透明度，不遮挡角色精致外观！）
    auraMat.uniforms.uTime.value = elapsed;
    auraMat.uniforms.uOpacity.value = Math.min(0.82, Math.max(0, (this.auraIntensity - 0.14) * 0.68));
    auraMesh.visible = auraMat.uniforms.uOpacity.value > 0.02;
    const auraScale = (this.sparking ? 1.18 : 1.0 + this.auraIntensity * 0.1) * this.auraScaleMul;
    auraMesh.scale.set(auraScale, auraScale * (0.95 + Math.sin(elapsed * 22) * 0.07), auraScale);

    // 脚下聚气光环（精确贴合当前地形高度）
    const groundOffY = this.currentGroundY - this.pos.y + 0.09;
    const heightAboveGround = Math.max(0, this.pos.y - this.currentGroundY);
    const ringMat = groundRing.material as THREE.MeshBasicMaterial;
    ringMat.opacity = Math.min(0.85, Math.max(0, (this.auraIntensity - 0.2) * 0.65));
    const ringScale = 0.85 + Math.sin(elapsed * 14) * 0.12 + this.auraIntensity * 0.35;
    groundRing.scale.setScalar(ringScale);
    groundRing.visible = ringMat.opacity > 0.02 && heightAboveGround < 6.0;
    groundRing.position.y = groundOffY;

    // 接触软阴影圈（飞越高阴影越淡越小，贴地时清晰扎根地面！）
    const cs = this.rig.contactShadow;
    if (cs) {
      cs.position.y = this.currentGroundY - this.pos.y + 0.07;
      const shFade = Math.max(0, 1 - heightAboveGround / 28);
      (cs.material as THREE.MeshBasicMaterial).opacity = shFade * 0.82;
      const shScale = Math.max(0.45, 1.0 - heightAboveGround * 0.022);
      cs.scale.setScalar(shScale);
      cs.visible = shFade > 0.03;
    }

    // 背后专属能量光环（变身形态常驻可见！）
    const alwaysEmblem = this.isGpt ||
      this.isGemini ||
      this.formId === 'sonnet' ||
      this.formId === 'opus' ||
      this.formId === 'fable' ||
      this.formId === 'pro' ||
      this.formId === 'r';
    const emblemTarget = alwaysEmblem || this.auraIntensity > 0.45 || this.state === 'win'
      ? 0.95 + this.auraIntensity * 0.35
      : 0.01;
    const curS = THREE.MathUtils.lerp(emblemGroup.scale.x, emblemTarget, Math.min(1, dt * 10));
    emblemGroup.scale.setScalar(curS);
    emblemGroup.rotation.z = elapsed * (this.sparking ? this.emblemRotSpeed * 2.2 : this.emblemRotSpeed);
    emblemGroup.visible = curS > 0.05;

    // 常驻 3D Buff / Counter / 蓄力进度环 / 碎盾环可视化更新
    const sv = this.rig.statusVfx;
    if (sv) {
      // 1) 3D 蓄力进度环（长按 J）
      if (this.lightCharging) {
        const pct = Math.min(1, this.lightChargeTime / 0.62);
        sv.chargeRing.visible = true;
        sv.chargeRing.scale.setScalar(0.55 + pct * 0.95);
        sv.chargeRingMat.color.set(this.lightChargeTime >= 0.62 ? '#ffdf4d' : '#67e7ff');
        sv.chargeRingMat.opacity = 0.65 + Math.sin(elapsed * 26) * 0.28;
      } else {
        sv.chargeRing.visible = false;
      }
      // 2) 碎盾裂纹标记环（破防 +20% 增伤期）
      sv.breakRing.visible = this.state === 'guard_broken';
      if (sv.breakRing.visible) {
        sv.breakRing.rotation.z = -elapsed * 2.4;
        sv.breakRing.scale.setScalar(1.0 + Math.sin(elapsed * 20) * 0.08);
      }
      // 3) 巨著霸体六边金盾
      sv.armorHex.visible = this.armorBuffTimer > 0;
      if (sv.armorHex.visible) {
        sv.armorHex.rotation.y = elapsed * 2.6;
        sv.armorHex.rotation.z = Math.sin(elapsed * 4) * 0.2;
      }
      // 4) 潮汐壁垒声纳护盾球
      sv.tidalDome.visible = this.tidalBarrierCharges > 0 && this.tidalBarrierTimer > 0;
      if (sv.tidalDome.visible) {
        const dScale = 0.96 + Math.sin(elapsed * 6) * 0.05;
        sv.tidalDome.scale.setScalar(dScale);
        (sv.tidalDome.material as THREE.MeshBasicMaterial).opacity = 0.16 + this.tidalBarrierCharges * 0.06;
      }
      // 5) 残影自动闪避羽点（剩几次亮几颗）
      for (let i = 0; i < sv.dodgeOrbs.length; i++) {
        const orb = sv.dodgeOrbs[i];
        const show = this.autoDodgeCharges > i && this.autoDodgeTimer > 0;
        orb.visible = show;
        if (show) {
          const a = elapsed * 3.4 + (i / Math.max(1, this.autoDodgeCharges)) * Math.PI * 2;
          orb.position.set(Math.cos(a) * 1.38, 1.25 + Math.sin(elapsed * 5 + i) * 0.18, Math.sin(a) * 1.38);
          orb.rotation.y = elapsed * 4;
        }
      }
      // 6) 反制架势紫/金法阵（韵律感知 / 故事改写 / 因果回响）
      const hasCounter = this.counterType !== 'none' || this.causalCounterTimer > 0;
      sv.counterSigil.visible = hasCounter;
      if (hasCounter) {
        sv.counterSigil.rotation.z = elapsed * 2.2;
      }
      // 7) 思考链超频 / 高温过载双螺旋数据流光环
      const hasOverclock = this.cotOverclockTimer > 0 || this.overheatedTimer > 0;
      sv.overclockRings.visible = hasOverclock;
      if (hasOverclock) {
        sv.overclockRings.rotation.y = elapsed * (this.overheatedTimer > 0 ? 4.8 : 2.8);
        sv.overclockRings.rotation.z = Math.sin(elapsed * 3.5) * 0.25;
      }
    }

    // 独立可拆卸白米饭碗挂件（仅 DeepSeek 且开启 ricePersona 时显示，绝不参与判定！）
    const bowlRig = this.rig.riceBowlRig;
    if (bowlRig) {
      const wantShow =
        this.ricePersonaEnabled &&
        this.state !== 'ko' &&
        (this.isMenuShowcase ||
          this.state === 'win' ||
          this.riceEatingTimer > 0 ||
          this.riceBowlShowTimer > 0);
      bowlRig.group.visible = wantShow;
      if (wantShow) {
        // 菜单/胜利/干饭/技能起手端到胸前左手旁，轻盈浮动；热汽向上飘散
        const bobB = Math.sin(elapsed * 4.2) * 0.035;
        if (this.state === 'win') {
          bowlRig.group.position.set(0.28, 0.98 + bobB, 0.36);
        } else if (this.isMenuShowcase && this.state === 'idle') {
          const handL = this.rig.bones.HandL;
          if (handL) {
            body.updateMatrixWorld(true);
            const handLocal = new THREE.Vector3();
            handL.getWorldPosition(handLocal);
            body.worldToLocal(handLocal);
            bowlRig.group.position.set(
              handLocal.x + 0.04,
              handLocal.y + 0.04 + bobB * 0.4 + this.menuBowlLift * 0.12,
              handLocal.z + 0.03 + this.menuBowlLift * 0.05
            );
          } else {
            bowlRig.group.position.set(
              0.28,
              0.86 + bobB + this.menuBowlLift * 0.16,
              0.34 + this.menuBowlLift * 0.08
            );
          }
        } else {
          bowlRig.group.position.set(0.36, 0.94 + bobB, 0.34);
        }
        bowlRig.group.rotation.set(0.08, elapsed * 0.4, Math.sin(elapsed * 2.4) * 0.06);

        const posAttr = bowlRig.steamPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
        const baseOff = bowlRig.steamBaseOffsets;
        const maxSteam = this.deepSeekFormId === 'r' ? 22 : this.deepSeekFormId === 'pro' ? 14 : 8;
        for (let i = 0; i < posAttr.count; i++) {
          if (i >= maxSteam) {
            posAttr.setXYZ(i, 0, -99, 0);
            continue;
          }
          const phase = (elapsed * 0.8 + i * 0.23) % 1;
          posAttr.setXYZ(
            i,
            baseOff[i * 3 + 0] + Math.sin(elapsed * 3 + i) * 0.025,
            0.20 + phase * 0.34,
            baseOff[i * 3 + 2] + Math.cos(elapsed * 2.6 + i) * 0.025
          );
        }
        posAttr.needsUpdate = true;
      }
    }
  }

  private buildSkillChips(): HudSkillChip[] {
    // 1) Claude 四形态技能条
    const form = this.getFormDef();
    if (form) {
      const slotKeys: Record<SkillSlot, string> = {
        blast1_a: 'O+U',
        blast1_b: '↑+O+U',
        blast2_a: 'O+I',
        blast2_b: '↑+O+I',
        ultimate: '↓+O+I',
      };
      const stockUnit = this.tokenUnit;
      const chips: HudSkillChip[] = form.skills.map((s) => {
        let cost = '';
        let ready = true;
        if (s.slot === 'ultimate') {
          cost = 'SP';
          ready = this.sparking;
        } else if (s.cost.blastStock) {
          cost = `${s.cost.blastStock}${stockUnit}`;
          ready = this.blastStock >= s.cost.blastStock && !(s.requirement.notWhileSparking && this.sparking);
        } else if (s.cost.ki) {
          const bars = Math.round(s.cost.ki / 100);
          cost = this.sparking ? `SP` : `${bars}T`;
          ready = this.sparking || this.ki >= s.cost.ki;
        }
        return {
          key: slotKeys[s.slot],
          name: s.nameZh,
          cost,
          ready,
          highlight: s.slot === 'ultimate' && this.sparking,
          slot: s.slot,
        };
      });

      const tx = this.canTransform('next');
      const canRev = this.canTransform('revert').ok;
      chips.push({
        key: 'L / ↓+O+U',
        name: tx.target ? `${(isGptForm(tx.target) ? GPT_FORMS[tx.target] : isGeminiForm(tx.target) ? GEMINI_FORMS[tx.target] : CLAUDE_MOVESET.forms[tx.target as FormId]).nameZh}` : '已达终极',
        cost: (tx.target === 'astra' || tx.target === 'carbon') && !this.fourthTierUnlocked ? '半血或爆气' : tx.target ? `${tx.cost}${stockUnit}` : canRev ? '↓+L 降阶' : '',
        ready: tx.ok,
        highlight: tx.ok,
        slot: 'transform',
      });
      return chips;
    }

    // 2) DeepSeek 三阶形态技能条（严格 2+2+1 + 变身！）
    if (this.isDeepSeek) {
      const df = getDeepSeekForm(this.deepSeekFormId);
      const slotMap: Record<typeof DEEPSEEK_SLOT_ORDER[number], SkillSlot> = {
        blast1_primary: 'blast1_a',
        blast1_up: 'blast1_b',
        blast2_primary: 'blast2_a',
        blast2_up: 'blast2_b',
        ultimate: 'ultimate',
      };
      const slotKeys: Record<typeof DEEPSEEK_SLOT_ORDER[number], string> = {
        blast1_primary: 'O+U',
        blast1_up: '↑+O+U',
        blast2_primary: 'O+I',
        blast2_up: '↑+O+I',
        ultimate: '↓+O+I',
      };
      const stockUnit = this.tokenUnit;
      const chips: HudSkillChip[] = DEEPSEEK_SLOT_ORDER.map((dsSlot) => {
        const s = df.skills[dsSlot];
        let cost = '';
        let ready = true;
        if (s.isUltimate) {
          cost = 'SP';
          ready = this.sparking;
        } else if (s.cost.blastStocks > 0) {
          cost = `${s.cost.blastStocks}${stockUnit}`;
          ready = this.blastStock >= s.cost.blastStocks && !(s.instantSparking && this.sparking);
          if (s.instantSparking) {
            ready = ready && this.ki >= s.instantSparking.minKiBeforeCast;
          }
        } else {
          cost = this.sparking ? 'SP' : `${s.cost.kiBars}T`;
          ready = this.sparking || this.ki >= s.cost.kiPoints;
        }
        return {
          key: slotKeys[dsSlot],
          name: s.nameZh,
          cost,
          ready,
          highlight: s.isUltimate && this.sparking,
          slot: slotMap[dsSlot],
        };
      });

      const tx = this.canTransform('next');
      const canRev = this.canTransform('revert').ok;
      chips.push({
        key: 'L / ↓+O+U',
        name: tx.target ? `升阶·${getDeepSeekForm(tx.target as DeepSeekFormId).nameZh}` : '已达终极 R',
        cost: tx.target ? `${tx.cost}${stockUnit}` : canRev ? '↓+L 降阶' : '',
        ready: tx.ok,
        highlight: tx.ok,
        slot: 'transform',
      });
      return chips;
    }

    return [
      { key: 'O+I', name: this.profile.superName, cost: '2T', ready: this.sparking || this.ki >= 200, slot: 'blast2_a' },
      { key: '↑+O+I', name: `${this.profile.vanishName}·乱舞`, cost: '2T', ready: this.sparking || this.ki >= 200, slot: 'blast2_b' },
      { key: '↓+O+I', name: this.profile.ultName, cost: 'SP', ready: this.sparking, highlight: this.sparking, slot: 'ultimate' },
    ];
  }

  /** 触发指定脸部程序化表情（大厅摸头 / 戳互动 / 小剧场对话共用） */
  public triggerExpression(expr: FacialExpression, duration = 1.6): void {
    this.overrideExpr = expr;
    this.overrideExprTimer = Math.max(this.overrideExprTimer, duration);
  }

  /** 设置视线偏移目标（归一化 -1..1，大厅跟随鼠标/手指） */
  public setGazeOffset(x: number, y: number): void {
    this.gazeTargetX = THREE.MathUtils.clamp(x, -1, 1);
    this.gazeTargetY = THREE.MathUtils.clamp(y, -1, 1);
  }

  /** 大厅摸头杀互动反馈 */
  public triggerHeadPat(): void {
    this.headPatTimer = 1.25;
    this.pokeBounceTimer = 0;
    this.blinkElapsed = 0; // 先温柔轻眨一下眼，再绽放水润闪亮笑眸！
    this.triggerExpression('blush', 2.2);
  }

  /** 大厅戳身体俏皮反馈（DeepSeek 有几率顺手端出白米饭咀嚼） */
  public triggerPoke(triggerRice = false): void {
    this.headPatTimer = 0;
    if (triggerRice && this.isDeepSeek && this.ricePersonaEnabled) {
      this.pokeKind = 'eat';
      this.pokeBounceTimer = 1.35;
      this.riceEatingTimer = Math.max(this.riceEatingTimer, 2.0);
      this.riceBowlShowTimer = Math.max(this.riceBowlShowTimer, 2.4);
      this.triggerExpression('eat', 2.0);
    } else {
      this.pokeKind = Math.random() < 0.58 ? 'startle' : 'cheer';
      this.pokeBounceTimer = 1.05;
      this.triggerExpression(this.pokeKind === 'startle' ? 'surprised' : 'happy', 1.45);
    }
  }

  /** 更新 Shader 程序化 BlendShape 表情参数并写入 uniform */
  private updateFacialExpression(dt: number, elapsed: number): void {
    const uniforms = this.rig.celMat.uniforms;
    if (!uniforms.uBlink) return;

    if (this.overrideExprTimer > 0) {
      this.overrideExprTimer = Math.max(0, this.overrideExprTimer - dt);
      if (this.overrideExprTimer <= 0) this.overrideExpr = null;
    }

    // 自然随机眨眼（每 2.4~5.0s，偶发可爱双击眨眼）
    let autoBlink = 0;
    if (this.blinkElapsed >= 0) {
      this.blinkElapsed += dt;
      const dur = 0.16;
      if (this.blinkElapsed >= dur) {
        this.blinkElapsed = -1;
        if (this.blinkDoublePending) {
          this.blinkDoublePending = false;
          this.blinkTimer = 0.09;
        } else {
          this.blinkTimer = 2.4 + Math.random() * 2.8;
        }
      } else {
        autoBlink = Math.sin((this.blinkElapsed / dur) * Math.PI);
      }
    } else {
      this.blinkTimer -= dt;
      if (this.blinkTimer <= 0) {
        this.blinkElapsed = 0;
        if (Math.random() < 0.18) this.blinkDoublePending = true;
      }
    }

    // 计算目标表情参数
    let tBlink = autoBlink;
    let tHappy = 0;
    let tAngry = 0;
    let tSurprise = 0;
    let tBlush = this.isMenuShowcase ? 0.24 : 0.05;
    let tMouthOpen = 0;
    let tMouthSmile = this.isMenuShowcase ? 0.72 : 0.35;

    const expr = this.overrideExpr;
    if (expr) {
      switch (expr) {
        case 'happy':
          tHappy = 0.88;
          tBlink = autoBlink;
          tBlush = 0.48;
          tMouthSmile = 1.0;
          tMouthOpen = 0.34;
          break;
        case 'blush':
          tHappy = 1.0;
          tBlink = autoBlink;
          tBlush = 0.88;
          tMouthSmile = 1.0;
          tMouthOpen = 0.24;
          break;
        case 'surprised':
          tSurprise = 1;
          tBlink = 0;
          tBlush = 0.38;
          tMouthSmile = -0.10;
          tMouthOpen = 0.56;
          break;
        case 'eat':
          tHappy = 0.76;
          tBlink = autoBlink;
          tBlush = 0.56;
          tMouthSmile = 0.12;
          tMouthOpen = 0.18 + Math.max(0, Math.sin(elapsed * 14.5)) * 0.54;
          break;
        case 'angry':
          tAngry = 0.92;
          tMouthSmile = -0.35;
          tMouthOpen = 0.22;
          break;
        case 'shout':
          tAngry = 1;
          tBlink = 0;
          tMouthSmile = -0.25;
          tMouthOpen = 0.85;
          break;
        case 'hurt':
          tBlink = 0.92;
          tSurprise = 0.4;
          tMouthSmile = -0.82;
          tMouthOpen = 0.58;
          break;
        case 'ko':
          tBlink = 1;
          tMouthSmile = -0.95;
          tMouthOpen = 0.16;
          break;
        default:
          break;
      }
    } else if (this.state === 'ko') {
      tBlink = 1;
      tMouthSmile = -0.95;
      tMouthOpen = 0.18;
    } else if (this.state === 'win') {
      tHappy = 0.95;
      tBlink = 0;
      tBlush = 0.48;
      tMouthSmile = 1.0;
      tMouthOpen = 0.30;
    } else if (
      this.state === 'hitstun' ||
      this.state === 'gut_stun' ||
      this.state === 'grabbed' ||
      this.state === 'knockback' ||
      this.state === 'knockdown'
    ) {
      tBlink = this.state === 'knockdown' ? 0.96 : 0.78;
      tSurprise = this.state === 'knockdown' ? 0.15 : 0.45;
      tMouthSmile = -0.78;
      tMouthOpen = this.state === 'knockdown' ? 0.22 : 0.62;
    } else if (this.state === 'guard_broken' || this.state === 'ki_exhausted') {
      tSurprise = 0.95;
      tBlink = 0;
      tMouthSmile = -0.85;
      tMouthOpen = 0.48;
    } else if (
      this.state === 'super_charge' ||
      this.state === 'super_fire' ||
      this.state === 'ult_charge' ||
      this.state === 'ult_fire' ||
      this.state === 'rush_cinematic' ||
      this.state === 'transform' ||
      this.state === 'clash'
    ) {
      tAngry = 1.0;
      tBlink = 0;
      tMouthSmile = -0.25;
      tMouthOpen = this.state === 'super_fire' || this.state === 'ult_fire' ? 0.92 : 0.68;
    } else if (
      this.state === 'attack' ||
      this.state === 'heavy_attack' ||
      this.state === 'charge' ||
      this.state === 'blast' ||
      this.state === 'skill_cast' ||
      this.state === 'grab_lunge' ||
      this.state === 'grab_distill' ||
      this.state === 'grab_throw'
    ) {
      tAngry = 0.74;
      tMouthSmile = -0.15;
      tMouthOpen = this.state === 'heavy_attack' || this.state === 'grab_throw' ? 0.46 : 0.26;
    } else if (this.riceEatingTimer > 0) {
      tHappy = 0.78;
      tBlink = 0;
      tBlush = 0.42;
      tMouthSmile = 0.85;
      tMouthOpen = 0.12 + Math.max(0, Math.sin(elapsed * 16.0)) * 0.56;
    } else if (this.sparking) {
      tAngry = 0.48;
      tMouthSmile = 0.55;
    }

    const k = Math.min(1, dt * 14);
    const kBlink = Math.min(1, dt * 26);
    const kEye = Math.min(1, dt * 10);
    const fc = this.faceCur;
    fc.blink = THREE.MathUtils.lerp(fc.blink, tBlink, kBlink);
    fc.happy = THREE.MathUtils.lerp(fc.happy, tHappy, k);
    fc.angry = THREE.MathUtils.lerp(fc.angry, tAngry, k);
    fc.surprise = THREE.MathUtils.lerp(fc.surprise, tSurprise, k);
    fc.blush = THREE.MathUtils.lerp(fc.blush, tBlush, k);
    fc.eyeX = THREE.MathUtils.lerp(fc.eyeX, this.gazeTargetX, kEye);
    fc.eyeY = THREE.MathUtils.lerp(fc.eyeY, this.gazeTargetY, kEye);
    fc.mouthOpen = THREE.MathUtils.lerp(fc.mouthOpen, tMouthOpen, Math.min(1, dt * 18));
    fc.mouthSmile = THREE.MathUtils.lerp(fc.mouthSmile, tMouthSmile, k);

    uniforms.uBlink.value = fc.blink;
    uniforms.uHappy.value = fc.happy;
    uniforms.uAngry.value = fc.angry;
    uniforms.uSurprise.value = fc.surprise;
    uniforms.uBlush.value = fc.blush;
    uniforms.uEyeOffset.value.set(fc.eyeX, fc.eyeY);
    uniforms.uMouthOpen.value = fc.mouthOpen;
    uniforms.uMouthSmile.value = fc.mouthSmile;
  }

  public getHudState(): FighterHudState {
    const form = this.getFormDef();
    const df = this.isDeepSeek ? getDeepSeekForm(this.deepSeekFormId) : null;
    const badges: string[] = [];
    if (this.isGpt && this.resonanceHits) badges.push('共振 ' + this.resonanceHits + '/3');
    if (this.isGemini && this.resonanceHits) badges.push('共鸣 ' + this.resonanceHits + '/3');
    if (this.autoDodgeCharges > 0 && this.autoDodgeTimer > 0) badges.push(`残影×${this.autoDodgeCharges}`);
    if (this.counterType === 'sonnet_sense') badges.push('韵律感知');
    if (this.counterType === 'fable_retcon') badges.push('故事改写');
    if (this.tidalBarrierCharges > 0 && this.tidalBarrierTimer > 0) badges.push(`潮汐壁垒×${this.tidalBarrierCharges}`);
    if (this.cotOverclockTimer > 0) badges.push(`思考链超频 ${this.cotOverclockTimer.toFixed(0)}s`);
    if (this.causalCounterTimer > 0) badges.push('因果回响');
    if (this.armorBuffTimer > 0) badges.push(`${this.isGpt || this.isGemini ? '星铠' : '巨著霸体'} ${this.armorBuffTimer.toFixed(0)}s`);
    if (this.formId === 'sonnet' && this.rhymeStacks > 0) badges.push(`韵×${this.rhymeStacks}`);
    // 精简纯净状态徽标：去掉所有教学/时机提示词（如完美追击、反弹窗、偏转、蓄力百分比等）
    if (this.markedTimer > 0) badges.push('标记');
    if (this.blindTimer > 0) badges.push('致盲');
    if (this.timeStopTimer > 0) badges.push('时停');
    if (this.opusFatigueTimer > 0) badges.push('疲劳');
    if (this.overheatedTimer > 0) badges.push('过载');
    if (this.riceEatingTimer > 0) badges.push('🍚');

    const buffBars: Array<{ label: string; pct: number; color: string }> = [];
    if (this.armorBuffTimer > 0) buffBars.push({ label: '霸体', pct: (this.armorBuffTimer / 10) * 100, color: '#ffbe3b' });
    if (this.autoDodgeCharges > 0 && this.autoDodgeTimer > 0) buffBars.push({ label: `残影×${this.autoDodgeCharges}`, pct: (this.autoDodgeTimer / 10) * 100, color: '#ffd480' });
    if (this.tidalBarrierCharges > 0 && this.tidalBarrierTimer > 0) buffBars.push({ label: `壁垒×${this.tidalBarrierCharges}`, pct: (this.tidalBarrierTimer / 5.5) * 100, color: '#58d4ff' });
    if (this.cotOverclockTimer > 0) buffBars.push({ label: '超频', pct: (this.cotOverclockTimer / 12) * 100, color: '#b994ff' });
    if (this.overheatedTimer > 0) buffBars.push({ label: '过载', pct: (this.overheatedTimer / 6) * 100, color: '#ff6454' });
    if (this.causalCounterTimer > 0) buffBars.push({ label: '因果反', pct: (this.causalCounterTimer / 1.5) * 100, color: '#c88aff' });

    let formName = '';
    let formColor = this.profile.primaryColor;
    let primaryColor = this.profile.primaryColor;
    let accentColor = this.profile.accentColor;
    if (form) {
      formName = `${form.id.toUpperCase()} · ${form.nameZh}`;
      formColor = FORM_PRIMARY_HEX[form.id];
      primaryColor = FORM_PRIMARY_HEX[form.id];
      accentColor = form.visual.emblem.accent;
    } else if (df) {
      formName = `${df.nameZh} · ${df.id === 'flash' ? '极速' : df.id === 'pro' ? '主力' : '终极'}`;
      formColor = FORM_PRIMARY_HEX[df.id];
      primaryColor = FORM_PRIMARY_HEX[df.id];
      accentColor = df.visuals.palette.sonarRingPrimary;
    }

    return {
      id: this.profile.id,
      name: this.profile.name,
      hp: Math.round(this.hp),
      maxHp: this.profile.maxHp,
      hpTrail: Math.round(this.hpTrail),
      ki: Math.round(this.ki),
      maxKi: this.maxKi,
      blastStock: this.blastStock,
      blastStockProgress: this.blastStockGauge,
      sparking: this.sparking,
      sparkingGauge: Math.round(this.sparkingGauge),
      combo: this.comboCount,
      comboDamage: this.comboDamage,
      state: this.state,
      primaryColor,
      accentColor,
      formId: this.formId,
      formName,
      formColor,
      fableTimer: this.fableTimer,
      rhymeStacks: this.rhymeStacks,
      temperature: Math.round(this.temperature),
      overheated: this.overheatedTimer > 0,
      tokenDrainRate: this.getTokenDrainRate(),
      statusBadges: badges,
      buffBars,
      skillChips: this.buildSkillChips(),
    };
  }

  /**
   * 真实关节化物理击飞 / 软着陆倒地 / 撑地起身 / KO 全套程序化骨骼驱动
   * 彻底告别刚体木板旋转与 stiff ko 剪辑！所有手臂均采用 XYZ 零扭曲欧拉角！
   */
  /** 大厅展示页自然可爱站姿 + 大幅灵动全身骨骼互动动作（左臂 +Z / 右臂 -Z 外展彻底脱离裙摆不黏连） */
  private applyMenuShowcasePose(elapsed: number, dt: number): void {
    if (!this.isMenuShowcase || this.state !== 'idle' || this.isGpt || this.isGemini) {
      this.menuBowlLift = 0;
      return;
    }
    const b = this.rig.bones;
    const sway = this.isClaude ? Math.sin(elapsed * 1.05 + 0.6) : Math.sin(elapsed * 1.15);
    const breathe = this.isClaude ? Math.sin(elapsed * 2.0) : Math.sin(elapsed * 2.2 + 1.0);

    // 计算当前互动包络与骨骼增量（全部遵循 glb 原生轴向：左臂 +Z 外抬，右臂 -Z 外抬，-X 向前上举）
    let reactHeadX = 0;
    let reactHeadY = 0;
    let reactHeadZ = 0;
    let reactSpineX = 0;
    let reactSpineY = 0;
    let reactSpineZ = 0;
    let reactLegBend = 0;
    let reactRightLegLift = 0;
    let reactArmLX = 0;
    let reactArmLY = 0;
    let reactArmLZ = 0;
    let reactForeArmLX = 0;
    let reactArmRX = 0;
    let reactArmRY = 0;
    let reactArmRZ = 0;
    let reactForeArmRX = 0;
    let reactForeArmRZ = 0;
    let targetBowlLift = 0;
    let tailExcited = 0;
    let tailStartle = 0;

    if (this.headPatTimer > 0) {
      const hp = 1 - this.headPatTimer / 1.25;
      const env = Math.sin(Math.min(1, hp / 0.16) * Math.PI * 0.5) * Math.pow(Math.max(0, 1 - Math.max(0, hp - 0.16) / 0.84), 1.3);
      const nuzzle = Math.sin(hp * Math.PI * 4.5);
      // 享受地大幅低头歪头蹭手心 + 羞怯前倾摇身 + 明显微蹲（手臂仅柔和随动，绝不拉扯 y=0.85 融合接缝）
      reactHeadX = 0.30 * env;
      reactHeadY = nuzzle * 0.16 * env;
      reactHeadZ = (this.isClaude ? 0.36 : -0.36) * env + nuzzle * 0.18 * env;
      reactSpineX = 0.18 * env;
      reactSpineZ = (this.isClaude ? 0.12 : -0.12) * env + nuzzle * 0.08 * env;
      reactLegBend = 0.22 * env;
      tailExcited = env;
      reactArmLX = -0.18 * env;
      reactArmLZ = 0.05 * env;
      reactForeArmLX = -0.18 * env;
      reactArmRX = -0.18 * env;
      reactArmRZ = -0.05 * env;
      reactForeArmRX = -0.18 * env;
    } else if (this.pokeBounceTimer > 0) {
      if (this.pokeKind === 'eat' && this.isDeepSeek) {
        const pp = 1 - this.pokeBounceTimer / 1.35;
        const env = Math.sin(Math.min(1, pp / 0.15) * Math.PI * 0.5) * Math.pow(Math.max(0, 1 - Math.max(0, pp - 0.15) / 0.85), 1.15);
        const chew = Math.sin(pp * Math.PI * 7.5);
        targetBowlLift = env;
        tailExcited = env;
        reactHeadX = 0.22 * env + chew * 0.10 * env;
        reactHeadZ = -0.14 * env + chew * 0.06 * env;
        reactSpineX = 0.10 * env;
        reactArmLX = -0.28 * env;
        reactForeArmLX = -0.22 * env;
        reactArmRX = -0.30 * env;
        reactForeArmRX = -0.32 * env + chew * 0.18 * env;
      } else if (this.pokeKind === 'startle') {
        const pp = 1 - this.pokeBounceTimer / 1.05;
        const env = Math.sin(Math.min(1, pp / 0.12) * Math.PI * 0.5) * Math.pow(Math.max(0, 1 - Math.max(0, pp - 0.12) / 0.88), 1.3);
        const shake = Math.sin(pp * Math.PI * 6.5);
        // 受惊离地小跳 + 大幅扭腰后仰闪躲 + 仰头快摇 + 明显勾起右腿 + 炸毛翘尾（双臂克制不扯衣）
        reactHeadX = -0.24 * env;
        reactHeadY = (this.isClaude ? -0.26 : 0.26) * env + shake * 0.16 * env;
        reactHeadZ = shake * 0.18 * env;
        reactSpineX = -0.24 * env;
        reactSpineY = (this.isClaude ? -0.34 : 0.34) * env;
        reactSpineZ = (this.isClaude ? -0.14 : 0.14) * env;
        reactRightLegLift = 0.36 * env;
        tailStartle = env;
        reactArmLX = -0.24 * env;
        reactArmLZ = 0.10 * env;
        reactArmRX = -0.24 * env;
        reactArmRZ = -0.10 * env;
      } else {
        // cheer：开心元气双跳 + 大幅俏皮歪头晃身 + 勾腿 + 高速摇尾（双臂轻快小摆）
        const pp = 1 - this.pokeBounceTimer / 1.05;
        const env = Math.sin(Math.min(1, pp / 0.14) * Math.PI * 0.5) * Math.pow(Math.max(0, 1 - Math.max(0, pp - 0.14) / 0.86), 1.2);
        const wave = Math.sin(pp * Math.PI * 5.0);
        reactHeadX = -0.08 * env;
        reactHeadZ = (this.isClaude ? -0.28 : 0.30) * env + wave * 0.15 * env;
        reactSpineX = -0.08 * env;
        reactSpineZ = (this.isClaude ? -0.12 : 0.12) * env + wave * 0.06 * env;
        reactRightLegLift = 0.28 * env;
        tailExcited = env;
        reactArmRX = -0.28 * env;
        reactArmRZ = -0.14 * env + wave * 0.08 * env;
        reactForeArmRX = -0.16 * env;
        reactArmLX = -0.12 * env;
        reactArmLZ = 0.05 * env;
      }
    }

    this.menuBowlLift = THREE.MathUtils.lerp(this.menuBowlLift, targetBowlLift, Math.min(1, dt * 10));

    if (this.isClaude) {
      if (b.Hips) b.Hips.rotation.set(0.02, 0.18 + sway * 0.06, 0.045 - sway * 0.02);
      if (b.Spine) b.Spine.rotation.set(0.01 + reactSpineX, -0.09 + reactSpineY, -0.035 + sway * 0.015 + reactSpineZ);
      if (b.Chest) b.Chest.rotation.set(0.02 + breathe * 0.02 + reactSpineX * 0.5, -0.05, -0.02);
      // 双臂贴近自然 Bind Pose，把静态手腕/裙边拉伸降到最低
      if (b.UpperArmL) b.UpperArmL.rotation.set(-0.12 + breathe * 0.015 + reactArmLX, 0.05 + reactArmLY, 0.02 + reactArmLZ);
      if (b.ForeArmL) b.ForeArmL.rotation.set(-0.12 + reactForeArmLX, 0.08, 0);
      if (b.UpperArmR) b.UpperArmR.rotation.set(-0.12 - breathe * 0.015 + reactArmRX, -0.05 + reactArmRY, -0.02 + reactArmRZ);
      if (b.ForeArmR) b.ForeArmR.rotation.set(-0.12 + reactForeArmRX, -0.08, 0 + reactForeArmRZ);
      if (b.UpLegL) b.UpLegL.rotation.set(0.06 - reactLegBend, 0.05, 0.09);
      if (b.UpLegR) b.UpLegR.rotation.set(-0.16 - reactLegBend - reactRightLegLift, -0.08, -0.10);
      if (b.LegL) b.LegL.rotation.set(0.08 + reactLegBend * 2, 0, 0);
      if (b.LegR) b.LegR.rotation.set(0.22 + reactLegBend * 2 + reactRightLegLift * 1.5, 0, 0);
    } else if (this.isDeepSeek) {
      // 自然俏皮女仆 S 曲线站姿：微侧身偏重心、左腿稳站外展、右腿微前迈屈膝、右手贴近自然 Bind Pose
      if (b.Hips) b.Hips.rotation.set(0.03, -0.22 + sway * 0.08, -0.07 + sway * 0.035);
      if (b.Spine) b.Spine.rotation.set(-0.02 + reactSpineX, 0.11 - sway * 0.03 + reactSpineY, 0.055 - sway * 0.02 + reactSpineZ);
      if (b.Chest) b.Chest.rotation.set(0.02 + breathe * 0.025 + reactSpineX * 0.5, 0.08, 0.035);
      if (b.UpLegL) b.UpLegL.rotation.set(0.10 - reactLegBend, 0.08, 0.14);
      if (b.LegL) b.LegL.rotation.set(0.10 + reactLegBend * 2, 0, 0);
      if (b.UpLegR) b.UpLegR.rotation.set(-0.32 + sway * 0.04 - reactLegBend - reactRightLegLift, -0.18, -0.18);
      if (b.LegR) b.LegR.rotation.set(0.40 - sway * 0.04 + reactLegBend * 2 + reactRightLegLift * 1.6, 0, 0);
      if (b.UpperArmR) b.UpperArmR.rotation.set(-0.14 + breathe * 0.02 + reactArmRX, -0.06 + reactArmRY, -0.04 + reactArmRZ);
      if (b.ForeArmR) b.ForeArmR.rotation.set(-0.18 + reactForeArmRX, -0.08, 0 + reactForeArmRZ);
      if (this.ricePersonaEnabled) {
        if (b.UpperArmL) b.UpperArmL.rotation.set(-0.34 + breathe * 0.02 + reactArmLX, 0.14 + reactArmLY, 0.08 + reactArmLZ);
        if (b.ForeArmL) b.ForeArmL.rotation.set(-0.38 + reactForeArmLX, 0.24, 0.06);
        if (b.HandL) b.HandL.rotation.set(-0.10, 0.08, 0.30);
      } else {
        if (b.UpperArmL) b.UpperArmL.rotation.set(-0.14 - breathe * 0.02 + reactArmLX, 0.06 + reactArmLY, 0.04 + reactArmLZ);
        if (b.ForeArmL) b.ForeArmL.rotation.set(-0.18 + reactForeArmLX, 0.08, 0);
      }
      // 驱动 DeepSeek 三段大鲸鱼尾：悠闲慢摇 / 摸头干饭欢快高速摇 / 受惊炸毛上翘！
      const tailFreq = tailExcited > 0.05 ? 8.5 : 2.6;
      const tailAmpBase = 0.26 + tailExcited * 0.22;
      const tailAmpMid = 0.34 + tailExcited * 0.22;
      const tailAmpTip = 0.30 + tailExcited * 0.18;
      if (b.TailBase) b.TailBase.rotation.set(-0.35 * tailStartle, Math.sin(elapsed * tailFreq) * tailAmpBase, 0);
      if (b.TailMid) b.TailMid.rotation.set(-0.14 * tailStartle, Math.sin(elapsed * tailFreq - 0.65) * tailAmpMid, 0);
      if (b.TailTip) b.TailTip.rotation.set(0, Math.sin(elapsed * tailFreq - 1.3) * tailAmpTip, 0);
    }

    // 统一头部姿态驱动（平滑融合跟鼠视线 + 基础俏皮歪头 + 互动头部动作）
    if (b.Head) {
      const tx = -this.gazeTargetY * 0.09 + reactHeadX;
      const ty = this.gazeTargetX * 0.18 + reactHeadY;
      const tz = (this.isClaude ? 0.045 - sway * 0.02 : -0.07 + sway * 0.032) + reactHeadZ;
      const k = Math.min(1, dt * 11);
      this.menuHeadRotX = THREE.MathUtils.lerp(this.menuHeadRotX, tx, k);
      this.menuHeadRotY = THREE.MathUtils.lerp(this.menuHeadRotY, ty, k);
      this.menuHeadRotZ = THREE.MathUtils.lerp(this.menuHeadRotZ, tz, k);
      b.Head.rotation.set(this.menuHeadRotX, this.menuHeadRotY, this.menuHeadRotZ);
    }
  }

  private applyRagdollFallPose(elapsed: number): void {
    const s = this.state;
    if (s !== 'knockback' && s !== 'knockdown' && s !== 'getup' && s !== 'ko') return;
    const b = this.rig.bones;
    const sign = this.knockdownAsymSign;
    const t = this.fallStateElapsed;

    if (s === 'knockback') {
      // 双手双脚朝前（+Z）抵御冲击、腰腹弓曲向后高速倒飞，弹跳后增加明显四肢甩动！
      const bounced = this.groundBounceCount > 0;
      const flutter = Math.sin(elapsed * (bounced ? 26 : 19)) * (bounced ? 0.16 : 0.09);
      const legFlail = Math.sin(elapsed * (bounced ? 24 : 15)) * (bounced ? 0.22 : 0.13);
      if (b.Hips) {
        b.Hips.position.set(0, 0.62, 0);
        b.Hips.rotation.set(-0.18, 0.08 * sign, 0.05 * sign);
      }
      if (b.Spine) b.Spine.rotation.set(0.24, 0, 0);
      if (b.Chest) b.Chest.rotation.set(0.2, 0, 0);
      if (b.Head) b.Head.rotation.set(0.22, Math.sin(elapsed * 12) * 0.1, 0);
      if (b.UpperArmR) b.UpperArmR.rotation.set(-1.32 + flutter, 0, 0.56);
      if (b.ForeArmR) b.ForeArmR.rotation.set(0, 0, 0.28 + flutter * 0.4);
      if (b.UpperArmL) b.UpperArmL.rotation.set(-1.32 - flutter, 0, -0.56);
      if (b.ForeArmL) b.ForeArmL.rotation.set(0, 0, -0.28 - flutter * 0.4);
      if (b.UpLegR) b.UpLegR.rotation.set(-0.84 + legFlail, 0, 0.12);
      if (b.LegR) b.LegR.rotation.set(0.42 + Math.max(0, -legFlail), 0, 0);
      if (b.UpLegL) b.UpLegL.rotation.set(-0.66 - legFlail, 0, -0.12);
      if (b.LegL) b.LegL.rotation.set(0.36 + Math.max(0, legFlail), 0, 0);
      return;
    }

    if (s === 'knockdown' || s === 'ko') {
      // 两阶段软着陆：0~0.16s 砸地卸力反弹微弓 -> 0.16~0.42s 四肢不对称瘫软放松 + 轻微呼吸起伏！
      const slam = Math.min(1, t / 0.16);
      const settle = Math.min(1, Math.max(0, (t - 0.12) / 0.3));
      const bounceBump = Math.sin(slam * Math.PI) * (s === 'ko' ? 0.18 : 0.12) * (1 - settle);
      const breath = s === 'ko' ? 0 : Math.sin(elapsed * 5.2) * 0.025;
      const easeS = 1 - Math.pow(1 - settle, 2);

      // 髋部平滑放平（-86°）同时保持腰背自然微弯，绝非死板直棍！
      if (b.Hips) {
        b.Hips.position.set(0, THREE.MathUtils.lerp(0.56, 0.36, slam) + bounceBump * 0.25, 0);
        b.Hips.rotation.set(THREE.MathUtils.lerp(-0.92, -1.48, slam), 0.1 * sign * easeS, 0.06 * sign * easeS);
      }
      if (b.Spine) b.Spine.rotation.set(0.16 * (1 - easeS * 0.55) + breath, 0.08 * sign, 0);
      if (b.Chest) b.Chest.rotation.set(0.12 * (1 - easeS * 0.5) + breath, 0.08 * sign, 0);
      // 头部砸地后轻偏一侧放松（不再朝天僵直！）
      if (b.Head) {
        b.Head.rotation.set(
          THREE.MathUtils.lerp(0.24, -0.04, easeS) - bounceBump * 0.4,
          0.34 * sign * easeS,
          0.14 * sign * easeS
        );
      }
      // 双臂不对称甩开卸力（保持在身体两侧及微前侧，绝不向后穿进地板！）
      if (b.UpperArmR) b.UpperArmR.rotation.set(THREE.MathUtils.lerp(-1.1, -0.55, easeS), 0, THREE.MathUtils.lerp(0.52, 0.36, easeS));
      if (b.ForeArmR) b.ForeArmR.rotation.set(0, 0, THREE.MathUtils.lerp(0.32, 0.48, easeS));
      if (b.UpperArmL) b.UpperArmL.rotation.set(THREE.MathUtils.lerp(-1.25, -0.78, easeS), 0, THREE.MathUtils.lerp(-0.52, -0.32, easeS));
      if (b.ForeArmL) b.ForeArmL.rotation.set(0, 0, THREE.MathUtils.lerp(-0.32, -0.52, easeS));
      // 双腿不对称屈膝着地（绝不直挺挺两根棍！）
      const kneeR = sign > 0 ? 0.88 : 0.34;
      const kneeL = sign > 0 ? 0.32 : 0.84;
      const hipR = sign > 0 ? -0.46 : -0.14;
      const hipL = sign > 0 ? -0.14 : -0.44;
      if (b.UpLegR) b.UpLegR.rotation.set(THREE.MathUtils.lerp(-0.7, hipR, easeS), 0, 0.14);
      if (b.LegR) b.LegR.rotation.set(THREE.MathUtils.lerp(0.42, kneeR, easeS), 0, 0);
      if (b.UpLegL) b.UpLegL.rotation.set(THREE.MathUtils.lerp(-0.6, hipL, easeS), 0, -0.14);
      if (b.LegL) b.LegL.rotation.set(THREE.MathUtils.lerp(0.38, kneeL, easeS), 0, 0);
      return;
    }

    // s === 'getup'：两阶段真实撑地起身（0~0.45 屈膝卷腹手撑地 -> 0.45~1.0 蹬腿站稳！）
    const p = Math.max(0, Math.min(1, 1 - this.stateTimer / 0.42));
    if (p < 0.45) {
      const w = p / 0.45;
      const e = w * w * (3 - 2 * w);
      if (b.Hips) {
        b.Hips.position.set(0, THREE.MathUtils.lerp(0.36, 0.54, e), 0);
        b.Hips.rotation.set(THREE.MathUtils.lerp(-1.48, -0.42, e), 0, 0);
      }
      if (b.Spine) b.Spine.rotation.set(THREE.MathUtils.lerp(0.08, 0.42, e), 0, 0);
      if (b.Chest) b.Chest.rotation.set(THREE.MathUtils.lerp(0.06, 0.28, e), 0, 0);
      if (b.Head) b.Head.rotation.set(THREE.MathUtils.lerp(-0.04, -0.22, e), 0, 0);
      if (b.UpperArmR) b.UpperArmR.rotation.set(THREE.MathUtils.lerp(-0.35, -0.78, e), 0, 0.35);
      if (b.UpperArmL) b.UpperArmL.rotation.set(THREE.MathUtils.lerp(-0.65, -0.78, e), 0, -0.35);
      if (b.UpLegL) b.UpLegL.rotation.set(THREE.MathUtils.lerp(-0.2, -1.05, e), 0, -0.1);
      if (b.LegL) b.LegL.rotation.set(THREE.MathUtils.lerp(0.4, 1.32, e), 0, 0);
      if (b.UpLegR) b.UpLegR.rotation.set(THREE.MathUtils.lerp(-0.4, -0.32, e), 0, 0.1);
      if (b.LegR) b.LegR.rotation.set(THREE.MathUtils.lerp(0.8, 0.45, e), 0, 0);
    } else {
      const w = (p - 0.45) / 0.55;
      const e = 1 - Math.pow(1 - w, 2);
      if (b.Hips) {
        b.Hips.position.set(0, THREE.MathUtils.lerp(0.54, 0.68, e), 0);
        b.Hips.rotation.set(THREE.MathUtils.lerp(-0.42, 0, e), 0, 0);
      }
      if (b.Spine) b.Spine.rotation.set(THREE.MathUtils.lerp(0.42, 0, e), 0, 0);
      if (b.Chest) b.Chest.rotation.set(THREE.MathUtils.lerp(0.28, 0, e), 0, 0);
      if (b.Head) b.Head.rotation.set(THREE.MathUtils.lerp(-0.22, 0, e), 0, 0);
      if (b.UpperArmR) b.UpperArmR.rotation.set(THREE.MathUtils.lerp(-0.78, 0, e), 0, THREE.MathUtils.lerp(0.35, 0, e));
      if (b.UpperArmL) b.UpperArmL.rotation.set(THREE.MathUtils.lerp(-0.78, 0, e), 0, THREE.MathUtils.lerp(-0.35, 0, e));
      if (b.UpLegL) b.UpLegL.rotation.set(THREE.MathUtils.lerp(-1.05, 0, e), 0, 0);
      if (b.LegL) b.LegL.rotation.set(THREE.MathUtils.lerp(1.32, 0, e), 0, 0);
      if (b.UpLegR) b.UpLegR.rotation.set(THREE.MathUtils.lerp(-0.32, 0, e), 0, 0);
      if (b.LegR) b.LegR.rotation.set(THREE.MathUtils.lerp(0.45, 0, e), 0, 0);
    }
  }

  /**
   * 普攻 5 段与重击的无扭曲清晰骨骼挥击覆盖（使用 XYZ 内旋欧拉角：先 Rz 落肩再 Rx 前后摆臂，杜绝袖口压扁扭曲！）
   */
  private applyCombatBonePose(): void {
    if (this.isGemini) return;
    const s = this.state;
    if (s !== 'attack' && s !== 'heavy_attack') return;
    const b = this.rig.bones;

    if (s === 'attack') {
      const p = Math.max(0, Math.min(1, 1 - this.stateTimer / 0.26));
      const snap = Math.sin(p * Math.PI);
      const step = ((Math.max(1, this.comboStep) - 1) % 5) + 1;
      if (step === 1) {
        if (b.Spine) b.Spine.rotation.set(0.14 * snap, -0.3 * snap, 0);
        if (b.Chest) b.Chest.rotation.set(0.12 * snap, -0.26 * snap, 0);
        if (b.UpperArmR) b.UpperArmR.rotation.set(-1.62 * snap, 0, 0.68 * snap);
        if (b.ForeArmR) b.ForeArmR.rotation.set(0, 0, 0.42 * snap);
        if (b.UpperArmL) b.UpperArmL.rotation.set(0.55 * snap, 0, -0.35 * snap);
      } else if (step === 2) {
        if (b.Spine) b.Spine.rotation.set(0.14 * snap, 0.32 * snap, 0);
        if (b.Chest) b.Chest.rotation.set(0.12 * snap, 0.28 * snap, 0);
        if (b.UpperArmL) b.UpperArmL.rotation.set(-1.62 * snap, 0, -0.68 * snap);
        if (b.ForeArmL) b.ForeArmL.rotation.set(0, 0, -0.42 * snap);
        if (b.UpperArmR) b.UpperArmR.rotation.set(0.55 * snap, 0, 0.35 * snap);
      } else if (step === 3) {
        if (b.Spine) b.Spine.rotation.set(-0.16 * snap, 0.2 * snap, 0);
        if (b.UpLegR) b.UpLegR.rotation.set(-1.28 * snap, 0, -0.18 * snap);
        if (b.LegR) b.LegR.rotation.set(0.12 * snap, 0, 0);
        if (b.UpLegL) b.UpLegL.rotation.set(0.32 * snap, 0, 0);
        if (b.UpperArmR) b.UpperArmR.rotation.set(0.45 * snap, 0, 0.25 * snap);
        if (b.UpperArmL) b.UpperArmL.rotation.set(-0.8 * snap, 0, -0.35 * snap);
      } else if (step === 4) {
        if (b.Spine) b.Spine.rotation.set(-0.1 * snap, 0.3 * snap, 0);
        if (b.UpperArmL) b.UpperArmL.rotation.set(-2.15 * snap, 0, -0.62 * snap);
        if (b.ForeArmL) b.ForeArmL.rotation.set(0, 0, -0.22 * snap);
        if (b.UpperArmR) b.UpperArmR.rotation.set(0.65 * snap, 0, 0.35 * snap);
        if (b.UpLegL) b.UpLegL.rotation.set(-0.65 * snap, 0, 0);
        if (b.LegL) b.LegL.rotation.set(0.8 * snap, 0, 0);
      } else {
        if (b.Spine) b.Spine.rotation.set(0.24 * snap, 0, 0);
        if (b.Chest) b.Chest.rotation.set(0.18 * snap, 0, 0);
        if (b.UpperArmR) b.UpperArmR.rotation.set(-1.55 * snap, 0, 0.58 * snap);
        if (b.UpperArmL) b.UpperArmL.rotation.set(-1.55 * snap, 0, -0.58 * snap);
        if (b.UpLegR) b.UpLegR.rotation.set(-1.05 * snap, 0, 0);
        if (b.UpLegL) b.UpLegL.rotation.set(0.55 * snap, 0, 0);
      }
      return;
    }

    const p = Math.max(0, Math.min(1, 1 - this.stateTimer / 0.38));
    if (p < 0.34) {
      const w = p / 0.34;
      if (b.Spine) b.Spine.rotation.set(-0.18 * w, -0.35 * w, 0);
      if (b.Chest) b.Chest.rotation.set(-0.14 * w, -0.3 * w, 0);
      if (b.UpperArmR) b.UpperArmR.rotation.set(-2.35 * w, 0, 0.58 * w);
      if (b.UpperArmL) b.UpperArmL.rotation.set(0.5 * w, 0, -0.35 * w);
    } else {
      const sl = Math.min(1, (p - 0.34) / 0.45);
      const ease = 1 - Math.pow(1 - sl, 3);
      if (b.Spine) b.Spine.rotation.set(THREE.MathUtils.lerp(-0.18, 0.32, ease), THREE.MathUtils.lerp(-0.35, 0.36, ease), 0);
      if (b.Chest) b.Chest.rotation.set(THREE.MathUtils.lerp(-0.14, 0.24, ease), THREE.MathUtils.lerp(-0.3, 0.28, ease), 0);
      if (b.UpperArmR) b.UpperArmR.rotation.set(THREE.MathUtils.lerp(-2.35, -1.25, ease), 0, 0.62);
      if (b.ForeArmR) b.ForeArmR.rotation.set(0, 0, 0.35 * ease);
      if (b.UpperArmL) b.UpperArmL.rotation.set(THREE.MathUtils.lerp(0.5, -1.25, ease), 0, -0.58);
      if (b.ForeArmL) b.ForeArmL.rotation.set(0, 0, -0.35 * ease);
    }
  }

  /**
   * 双击冲刺扑抓 -> 掐脖举起蒸馏 -> 狠狠扔下 的零扭曲 XYZ 欧拉骨骼覆盖
   * 先 Rz 落肩再 Rx 前后摆臂，杜绝轴向翻滚导致袖口与胸腔模型变瘪！
   */
  private applyGrabBonePose(elapsed: number): void {
    const s = this.state;
    if (s !== 'grab_lunge' && s !== 'grab_distill' && s !== 'grab_throw' && s !== 'grabbed') return;
    const b = this.rig.bones;

    if (s === 'grab_lunge') {
      if (b.Spine) b.Spine.rotation.set(0.24, 0, 0);
      if (b.Chest) b.Chest.rotation.set(0.18, 0, 0);
      if (b.Head) b.Head.rotation.set(-0.26, 0, 0);
      if (b.UpperArmR) b.UpperArmR.rotation.set(-1.55, 0, 0.62);
      if (b.UpperArmL) b.UpperArmL.rotation.set(-1.55, 0, -0.62);
      if (b.ForeArmR) b.ForeArmR.rotation.set(0, 0, 0.32);
      if (b.ForeArmL) b.ForeArmL.rotation.set(0, 0, -0.32);
      if (b.UpLegR) b.UpLegR.rotation.set(0.38, 0, 0);
      if (b.UpLegL) b.UpLegL.rotation.set(0.22, 0, 0);
      if (b.LegR) b.LegR.rotation.set(0.3, 0, 0);
      if (b.LegL) b.LegL.rotation.set(0.45, 0, 0);
      return;
    }

    if (s === 'grab_distill') {
      const p = Math.max(0, Math.min(1, this.grabPhase));
      const windup = p > 0.84 ? (p - 0.84) / 0.16 : 0;
      const wobble = Math.sin(elapsed * 22) * 0.04;
      if (b.Spine) b.Spine.rotation.set(-0.04 - windup * 0.08, -0.14, 0);
      if (b.Chest) b.Chest.rotation.set(-0.04 - windup * 0.08, -0.12, 0);
      if (b.Head) b.Head.rotation.set(-0.08, 0.08, 0);
      if (b.UpperArmR) b.UpperArmR.rotation.set(-1.95 - windup * 0.55 + wobble, 0, 0.62);
      if (b.ForeArmR) b.ForeArmR.rotation.set(0, 0, 0.42);
      if (b.UpperArmL) b.UpperArmL.rotation.set(0.35, 0, -0.32);
      if (b.ForeArmL) b.ForeArmL.rotation.set(0, 0, -0.15);
      if (b.UpLegR) b.UpLegR.rotation.set(-0.08, 0, -0.05);
      if (b.UpLegL) b.UpLegL.rotation.set(0.12, 0, 0.05);
      return;
    }

    if (s === 'grab_throw') {
      const p = Math.max(0, Math.min(1, this.grabPhase));
      if (p < 0.26) {
        const w = p / 0.26;
        if (b.Spine) b.Spine.rotation.set(-0.14 * (1 - w), -0.16, 0);
        if (b.Chest) b.Chest.rotation.set(-0.1 * (1 - w), -0.14, 0);
        if (b.UpperArmR) b.UpperArmR.rotation.set(-2.5, 0, 0.62);
        if (b.ForeArmR) b.ForeArmR.rotation.set(0, 0, 0.35);
        if (b.UpperArmL) b.UpperArmL.rotation.set(0.45, 0, -0.35);
      } else {
        const sl = Math.min(1, (p - 0.26) / 0.42);
        const ease = 1 - Math.pow(1 - sl, 3);
        if (b.Spine) b.Spine.rotation.set(THREE.MathUtils.lerp(0, 0.32, ease), THREE.MathUtils.lerp(-0.16, 0.18, ease), 0);
        if (b.Chest) b.Chest.rotation.set(THREE.MathUtils.lerp(0, 0.24, ease), THREE.MathUtils.lerp(-0.14, 0.14, ease), 0);
        if (b.Head) b.Head.rotation.set(-0.14, 0, 0);
        if (b.UpperArmR) b.UpperArmR.rotation.set(THREE.MathUtils.lerp(-2.5, -0.72, ease), 0, 0.62);
        if (b.ForeArmR) b.ForeArmR.rotation.set(0, 0, 0.42);
        if (b.UpperArmL) b.UpperArmL.rotation.set(0.55, 0, -0.4);
      }
      return;
    }

    const kick = Math.sin(elapsed * 20);
    const flail = Math.sin(elapsed * 16) * 0.14;
    if (b.Spine) b.Spine.rotation.set(-0.08 + Math.sin(elapsed * 12) * 0.04, Math.sin(elapsed * 10) * 0.08, 0);
    if (b.Chest) b.Chest.rotation.set(-0.06, Math.cos(elapsed * 11) * 0.06, 0);
    if (b.Head) b.Head.rotation.set(-0.2 + Math.sin(elapsed * 16) * 0.06, Math.sin(elapsed * 13) * 0.1, 0);
    if (b.UpperArmR) b.UpperArmR.rotation.set(-1.68 + flail, 0, 0.46);
    if (b.UpperArmL) b.UpperArmL.rotation.set(-1.68 - flail, 0, -0.46);
    if (b.ForeArmR) b.ForeArmR.rotation.set(0, 0, 0.18);
    if (b.ForeArmL) b.ForeArmL.rotation.set(0, 0, -0.18);
    if (b.UpLegR) b.UpLegR.rotation.set(-0.18 + kick * 0.34, 0, 0.06);
    if (b.UpLegL) b.UpLegL.rotation.set(-0.18 - kick * 0.34, 0, -0.06);
    if (b.LegR) b.LegR.rotation.set(0.32 + Math.max(0, -kick) * 0.32, 0, 0);
    if (b.LegL) b.LegL.rotation.set(0.32 + Math.max(0, kick) * 0.32, 0, 0);
  }
}
