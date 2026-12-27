/**
 * 《AI 大乱斗：星芒 × 深海》招式配置类型定义
 * - 帧数一律按 60fps 计；时间单位 ms；距离单位 m（Three.js 世界单位 1 = 1m）
 * - 伤害为最终值（已含形态攻击倍率，未含连段补正）
 */

export type GptFormId = 'luna' | 'terra' | 'sol' | 'astra';
export type GeminiFormId = 'hydrogen' | 'helium' | 'neon' | 'carbon';
export type FormId = 'haiku' | 'sonnet' | 'opus' | 'fable';

export type SkillType =
  | 'beam'
  | 'rush_super'
  | 'energy_ball'
  | 'barrage'
  | 'aoe_burst'
  | 'buff'
  | 'counter'
  | 'instant_sparking';

export type SkillSlot = 'blast1_a' | 'blast1_b' | 'blast2_a' | 'blast2_b' | 'ultimate';

/** Up = ↑/W（前/上），Down = ↓/S（后/下） */
export type InputToken = 'U' | 'J' | 'K' | 'I' | 'L' | 'O' | 'Shift' | 'Space' | 'C' | 'T' | 'Up' | 'Down';

export type StatusTag =
  | 'guard_crush'
  | 'launch'
  | 'ground_bounce'
  | 'wall_splat'
  | 'knockdown'
  | 'teleport_behind'
  | 'super_armor'
  | 'auto_dodge'
  | 'blind'
  | 'time_stop'
  | 'slow'
  | 'mark'
  | 'echo'
  | 'stun'
  | 'unblockable'
  | 'pierce'
  | 'homing'
  | 'invulnerable';

export type AttackCategory = 'melee' | 'rush_super' | 'ki_blast' | 'beam' | 'energy_ball' | 'barrage' | 'aoe_burst';

/** 现有 rig 已提供的骨骼动画片段（模型不变，四形态共用） */
export type AnimClip =
  | 'idle' | 'move' | 'dash' | 'charge'
  | 'attack_1' | 'attack_2' | 'attack_3' | 'attack_4'
  | 'blast' | 'super_charge' | 'super_fire' | 'ult_charge' | 'ult_fire'
  | 'clash' | 'guard' | 'hitstun' | 'knockback' | 'ko' | 'win';

export type DerivationTrigger =
  | 'K_tap' | 'K_hold' | 'Up_K' | 'Down_K'
  | 'J1_K' | 'J2_K' | 'J3_K' | 'J4_K' | 'J5_K'
  | 'Dash_J' | 'Dash_K';

export interface InputSpec {
  tokens: InputToken[];
  holdMs?: number;
  tapCount?: number;
  note?: string;
}

export interface FrameData {
  startup: number;
  active: number;
  recovery: number;
}

export interface Knockback {
  distance: number;
  direction: 'back' | 'up' | 'down' | 'side' | 'none';
  launchHeight?: number;
  triggersVanishChase: boolean;
}

export interface HitSpec {
  totalDamage: number;
  hits: number;
  guardable: boolean;
  /** 防御时承受伤害比例 */
  chipRatio: number;
  hitstunMs: number;
  knockback?: Knockback;
  tags: StatusTag[];
}

export interface ProjectileSpec {
  count: number;
  speed: number;
  homingDegPerSec: number;
  radius: number;
  lifetimeMs: number;
  pierce: boolean;
  perceptionDeflectable: boolean;
}

export interface BeamClashSpec {
  enabled: boolean;
  mode?: 'beam' | 'ball';
  /** 拼波基础推力，1.0 为基准 */
  clashPower?: number;
  /** 连打效率倍率 */
  mashEfficiency?: number;
}

export interface SkillCost {
  ki?: number;
  blastStock?: number;
  /** Sparking 中释放 Blast 2 时改为消耗 Sparking 计量 */
  sparkingGaugeIfSparking?: number;
  consumesSparking?: boolean;
  kiAfterUse?: number;
}

export interface SkillRequirement {
  forms: (FormId | GptFormId | GeminiFormId)[];
  sparkingOnly: boolean;
  notWhileSparking?: boolean;
  usableInGuard?: boolean;
  internalCooldownMs?: number;
}

export interface CameraCue {
  atFrame: number;
  shot: string;
  durationMs: number;
}

export interface VfxCue {
  kind:
    | 'beam' | 'particles' | 'afterimage' | 'shockwave' | 'ring' | 'trail'
    | 'lightning' | 'sphere' | 'decal' | 'screen' | 'glyph' | 'post' | 'lines';
  color: string;
  color2?: string;
  atFrame: number;
  durationMs: number;
  params?: Record<string, number | string | boolean>;
}

export interface Presentation {
  animClips: AnimClip[];
  camera: CameraCue[];
  boneNotes: string[];
  vfx: VfxCue[];
  sfx: string[];
  titleCard?: string;
}

export interface CounterSpec {
  activeFromFrame: number;
  windowMs: number;
  counters: AttackCategory[];
  excludesUltimate: boolean;
  onSuccess: {
    damage: number;
    hits: number;
    teleportBehind: boolean;
    refundStock?: number;
    applyTag?: StatusTag;
    knockback?: Knockback;
  };
}

export interface SkillEffect {
  durationMs?: number;
  statMods?: Partial<FormStats>;
  autoDodge?: { maxDodges: number; kiPerDodge: number; dodgeDistance: number; excludes: string[] };
  counter?: CounterSpec;
  enemyStatus?: { tag: StatusTag; durationMs: number; radius?: number; coneDeg?: number; breakOnDamage?: number };
  setKi?: number;
  setSparkingGauge?: number;
}

export interface SkillDef {
  id: string;
  slot: SkillSlot;
  nameZh: string;
  nameEn: string;
  type: SkillType;
  input: InputSpec;
  requirement: SkillRequirement;
  cost: SkillCost;
  frames: FrameData;
  hit: HitSpec | null;
  projectile?: ProjectileSpec;
  beamClash: BeamClashSpec;
  effect?: SkillEffect;
  invulnFrames?: [number, number];
  superArmorFrames?: [number, number];
  presentation: Presentation;
  designNote: string;
}

export interface FormStats {
  attackMul: number;
  damageTakenMul: number;
  moveSpeed: number;
  dashSpeed: number;
  kiChargeMul: number;
  attackSpeedMul: number;
  reachMul: number;
  hitstunDealtMul: number;
  knockbackTakenMul: number;
  comboMaxHits: number;
  sparkingComboCap: number;
  blastStockRegenMul: number;
  kiDrainPerSec: number;
  sparkingDrainMul: number;
}

export interface ComboHit {
  index: number;
  nameZh: string;
  animClip: AnimClip;
  damage: number;
  frames: FrameData;
  hitstunMs: number;
  pushback: number;
  reach: number;
  tags: StatusTag[];
  note: string;
}

export interface RushDerivation {
  trigger: DerivationTrigger;
  nameZh: string;
  animClip: AnimClip;
  damage: number;
  /** 仅 K_hold：最低蓄力伤害 */
  minDamage?: number;
  holdMs?: [number, number];
  frames: FrameData;
  hitstunMs: number;
  knockback: Knockback;
  tags: StatusTag[];
  kiCost?: number;
  note: string;
}

export interface KiBlastSpec {
  mode: 'tap' | 'charged' | 'moving';
  nameZh: string;
  damagePerShot: number;
  shotsPerInput: number;
  maxBurst: number;
  speed: number;
  homingDegPerSec: number;
  kiCostPerShot: number;
  chargeMs?: number;
  pierce: boolean;
  causesHitstun: boolean;
  note: string;
}

export interface VanishChaseSpec {
  inputWindowMs: number;
  maxChases: number;
  kiCostPerChase: number[];
  damagePerChase: number;
  dragonHomingKiCost: number;
  defenderCounterWindowMs: number;
  sparking: { extraChases: number; kiCost: number; sparkingGaugeCost: number };
  note: string;
}

export interface DefenseSpec {
  guardChip: { melee: number; kiBlast: number; beam: number };
  zCounter: { windowMs: number; kiCost: number; chainDecayMs: number; minWindowMs: number; maxExchanges: number };
  perception: {
    startupMs: number;
    activeMs: number;
    whiffRecoveryMs: number;
    kiCost: number;
    deflects: AttackCategory[];
    onMeleeCounterStunMs: number;
  };
}

export interface FormPassive {
  nameZh: string;
  nameEn: string;
  description: string;
  params: Record<string, number | string | boolean>;
}

export interface FormVisual {
  /** 直接写入现有 celMat.uniforms 的颜色覆盖 */
  celUniforms: Record<string, string>;
  outline: { color: string; glowColor: string; thicknessMul: number };
  aura: { core: string; outer: string; scale: number; noiseSpeed: number; baseOpacity: number; hueCycle: boolean };
  emblem: { builder: string; color: string; accent: string; rotationSpeed: number };
  groundRingColor: string;
  particles: { kind: string; color: string; color2?: string; count: number; note: string };
  afterimage: { onMoveHz: number; color: string; fadeMs: number };
  pose: { bodyScale: number; hoverOffset: number; idleBobAmp: number; animTimeScale: number };
  post: { bloomBoost: number; chromaticAberration: number; fovOffset: number; desaturateWorld: number };
  sfx: { voicePitch: number; ambienceLoop: string };
}

export interface FormMaintenance {
  timeLimitMs?: number;
  timeExtendPerHitMs?: number;
  timeLimitMaxMs?: number;
  kiDrainPerSec: number;
  forcedRevertTo?: FormId;
  forcedRevertCondition?: string;
  fatigueOnForcedRevert?: { durationMs: number; kiChargeMul: number };
}

export interface FormBasics {
  combo: ComboHit[];
  derivations: RushDerivation[];
  kiBlasts: KiBlastSpec[];
  vanishChase: VanishChaseSpec;
  defense: DefenseSpec;
}

export interface FormDef {
  id: FormId | GptFormId | GeminiFormId;
  tier: number;
  nameZh: string;
  nameEn: string;
  archetype: string;
  stats: FormStats;
  passive: FormPassive;
  maintenance: FormMaintenance;
  visual: FormVisual;
  basics: FormBasics;
  skills: SkillDef[];
}

export interface TransformRoute {
  from: FormId;
  to: FormId;
  blastStockCost: number;
  conditions: string[];
}

export interface TransformationSpec {
  input: { next: InputSpec; skipToMax: InputSpec; revert: InputSpec };
  totalFrames: number;
  invulnerable: boolean;
  forbiddenStates: string[];
  shockwave: Record<Exclude<FormId, 'haiku'>, { radius: number; damage: number; knockbackSpeed: number; destroysProjectiles: boolean }>;
  onComplete: { kiGain: number; keepsSparking: boolean; resetsSkillCooldowns: boolean };
  revert: { frames: number; kiGain: number; retransformCooldownMs: number };
  routes: TransformRoute[];
}

export interface GlobalRules {
  fps: number;
  maxHp: number;
  ki: { max: number; barSize: number; start: number; chargePerSec: number };
  sparking: {
    enterHoldMs: number;
    gaugeMax: number;
    drainPerSec: number;
    effects: string[];
  };
  blastStock: { max: number; start: number; regenIntervalMs: number; damageTakenPerStock: number };
  comboProration: { fromHit: number; mul: number }[];
  skillInComboMul: number;
  keyMap: Record<string, string>;
}

export interface CharacterMoveset {
  characterId: 'claude';
  version: string;
  globals: GlobalRules;
  transformation: TransformationSpec;
  forms: Record<FormId, FormDef>;
}
