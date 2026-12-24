import rawConfig from './deepseek.config.json';

export type DeepSeekFormId = 'flash' | 'pro' | 'r';
export type DeepSeekSkillSlot = 'blast1_primary' | 'blast1_up' | 'blast2_primary' | 'blast2_up' | 'ultimate';

export interface DeepSeekSkillJson {
  id: string;
  form: DeepSeekFormId;
  slot: DeepSeekSkillSlot;
  nameZh: string;
  nameEn: string;
  command: {
    display: string;
    keys: string[];
    direction: 'up' | 'down' | null;
  };
  type: 'beam' | 'rush_super' | 'energy_ball' | 'barrage' | 'aoe_burst' | 'buff' | 'counter' | 'instant_sparking';
  isUltimate: boolean;
  sparkingRequired: boolean;
  cost: {
    kiPoints: number;
    kiBars: number;
    blastStocks: number;
    requiresSparking: boolean;
    endsSparkingOnCast: boolean;
  };
  frames: {
    startup: number;
    active: number;
    recovery: number;
    total: number;
    hitstopFrames?: number;
  };
  damage: {
    total: number;
    hits: number;
    perHit?: number[];
    mode: 'scaled' | 'fixed';
    chipRatio: number;
    minFalloffRatio?: number;
  };
  guard: {
    tag: 'blockable' | 'unblockable' | 'utility';
    guardCrush: boolean;
  };
  clash: {
    enabled: boolean;
    kind: 'beam' | 'orb' | null;
    output: number;
    tapGain: number;
  };
  knockback: {
    kind: string;
    distanceM: number;
    angleDeg: number;
    speedMps: number;
    wallBounce: boolean;
    groundBounce: boolean;
  };
  hitstunFrames: number;
  blockstunFrames: number;
  cooldownMs: number;
  range: {
    shape: string;
    maxDistanceM: number;
    radiusM?: number;
    widthM?: number;
    lengthM?: number;
  };
  statusIds: string[];
  projectiles?: Array<{
    count: number;
    spawnIntervalFrames: number;
    speedMps: number;
    homingDegPerSec: number;
    homingDurationMs: number;
    lifetimeMs: number;
    hitRadiusM: number;
    pierce: boolean;
  }>;
  beam?: {
    lengthM: number;
    widthM: number;
    tickIntervalFrames: number;
    steeringDegPerSec: number;
    sweepLimitDeg: number;
    holdable: boolean;
  };
  rush?: {
    maxTravelM: number;
    travelSpeedMps: number;
    travelFrames: number;
    hitCount: number;
    onBlockRecoveryFrames: number;
    onWhiffRecoveryFrames: number;
  };
  aoe?: {
    center: string;
    trigger: string;
    radiusM: number;
    delayFrames: number;
    maxTargets: number;
    nodeCount?: number;
    nodeRingRadiusM?: number;
    nodeArmFrames?: number;
    nodeLifeMs?: number;
    pullSpeedMps?: number;
  };
  counter?: {
    kind: 'afterimage_dodge' | 'aegis_barrier' | 'causal_counter';
    charges?: number;
    hitCharges?: number;
    durationMs?: number;
    windowMs?: number;
    blinkDistanceM?: number;
    retaliationDamage?: number;
    counterDamage?: number;
    teleportBehindM?: number;
  };
  instantSparking?: {
    durationMs: number;
    minKiBeforeCast: number;
    setKiTo: number;
  };
  specialRulesZh: string[];
  presentation: {
    cameraZh: string[];
    animationZh: string[];
    vfxZh: string[];
  };
}

export interface DeepSeekFormJson {
  id: DeepSeekFormId;
  nameZh: string;
  nameEn: string;
  tierLabelZh: string;
  roleZh: string;
  combat: {
    ratiosRelativeToPro: {
      attackSpeed: number;
      moveSpeed: number;
      kiCharge: number;
      damageOutput: number;
      damageTaken: number;
      maxJHitCount: number;
      maxVanishChases: number;
    };
    damageTakenMul: number;
    kiChargePerSec: number;
    maxJHitCount: number;
    comboScaling: { decayPerHit: number; floor: number };
    sparkingNormalLoop: boolean;
  };
  movement: {
    lockOnSpeedMps: number;
    freeRunSpeedMps: number;
    airSpeedMps: number;
    verticalSpeedMps: number;
    dragonDash: {
      distanceM: number;
      durationFrames: number;
      speedMps: number;
      cooldownMs: number;
    };
  };
  vanish: {
    triggerWindowFrames: number;
    triggerWindowMs: number;
    maxChases: number;
    kiCostPerChase: number;
    damagePerChase: number;
  };
  normals: Array<{
    index: number;
    id: string;
    nameZh: string;
    nameEn: string;
    frames: { startup: number; active: number; recovery: number; total: number };
    damage: { total: number; hits: number; chipRatio: number };
    hitstunFrames: number;
    knockback: { kind: string; distanceM: number; angleDeg: number; speedMps: number };
    rangeM: number;
    descriptionZh: string;
  }>;
  rushDerivatives: Array<{
    afterJ: number;
    id: string;
    nameZh: string;
    damage: { total: number; hits: number };
    knockback: { kind: string; distanceM: number; angleDeg: number; speedMps: number };
    descriptionZh: string;
    teleportBehind?: boolean;
  }>;
  heavies: Array<{
    input: string;
    nameZh: string;
    damage: { total: number; hits: number };
    guard: { guardCrush: boolean };
    descriptionZh: string;
  }>;
  dashStrikes: Array<{
    input: string;
    nameZh: string;
    damage: { total: number; hits: number };
    descriptionZh: string;
  }>;
  kiBlasts: {
    tap: { damagePerShot: number; shots: number; speedMps: number; homingDegPerSec: number; kiCostPoints: number };
    charged: { damagePerShot: number; shots: number; speedMps: number; homingDegPerSec: number; kiCostPoints: number };
    moving: { damagePerShot: number; shots: number; speedMps: number; homingDegPerSec: number; kiCostPoints: number };
    dashing: { damagePerShot: number; shots: number; speedMps: number; homingDegPerSec: number; kiCostPoints: number };
  };
  visuals: {
    form: DeepSeekFormId;
    labelZh: string;
    palette: {
      hairRoot: string;
      hairMid: string;
      hairTip: string;
      hairSpecular: string;
      eyeCore: string;
      eyeRing: string;
      outfitPrimary: string;
      outfitSecondary: string;
      outfitAccent: string;
      tailBase: string;
      tailPulsePrimary: string;
      tailPulseSecondary: string;
      outlineInner: string;
      outlineOuter: string;
      auraCore: string;
      auraMid: string;
      auraEdge: string;
      afterimageStart: string;
      afterimageEnd: string;
      afterimageThread: string;
      sonarRingPrimary: string;
      sonarRingSecondary: string;
      sparkLightning: string;
    };
    shader: {
      outlineWidthPx: number;
      rimIntensity: number;
      tailEmissive: number;
    };
    rings: {
      backSonarRingCount: number;
      radiiM: number[];
      thicknessM: number[];
      tiltsDeg: number[];
      spinsDegPerSec: number[];
      opacity: number;
    };
    aura: {
      particleCount: number;
      densityScale: number;
      shape: 'comet' | 'flame' | 'abyssal_columns';
    };
  };
  skills: Record<DeepSeekSkillSlot, DeepSeekSkillJson>;
}

export interface DeepSeekRiceFormMotif {
  labelZh: string;
  bowlStyleZh: string;
  bowlRadiusM: number;
  bowlHeightM: number;
  radialSegments: number;
  bowlColor: string;
  rimColor: string;
  accentColor: string;
  steamCount: number;
  steamColor: string;
  grainColor: string;
}

export interface DeepSeekConfigJson {
  schemaVersion: string;
  ricePersona: {
    enabledByDefault: boolean;
    identity: {
      titleZh: string;
      playerAddressZh: string;
      retortZh: string;
    };
    uiSkin: {
      kiLabelZh: string;
      blastStockLabelZh: string;
      sparkingBannerZh: string;
      ultimateBannerZh: string;
      kiGainPopupTemplateZh: string;
      counterPopupZh: string;
    };
    formMotifs: Record<DeepSeekFormId, DeepSeekRiceFormMotif>;
    voices: {
      events: Record<string, string[]>;
    };
  };
  transformation: {
    upgradeSteps: Array<{
      from: DeepSeekFormId;
      to: DeepSeekFormId;
      blastStockCost: number;
      shockwave: { radiusM: number; damage: number; removesProjectiles: boolean };
    }>;
  };
  forms: Record<DeepSeekFormId, DeepSeekFormJson>;
}

export const DEEPSEEK_CONFIG = rawConfig as unknown as DeepSeekConfigJson;
export const DEEPSEEK_FORM_ORDER: DeepSeekFormId[] = ['flash', 'pro', 'r'];

export const DEEPSEEK_SLOT_ORDER: DeepSeekSkillSlot[] = [
  'blast1_primary',
  'blast1_up',
  'blast2_primary',
  'blast2_up',
  'ultimate',
];

/** 把统一的 BT3 SkillSlot（Claude 与引擎通用）映射到 DeepSeek JSON 的槽位名 */
export function mapToDeepSeekSlot(slot: 'blast1_a' | 'blast1_b' | 'blast2_a' | 'blast2_b' | 'ultimate'): DeepSeekSkillSlot {
  switch (slot) {
    case 'blast1_a':
      return 'blast1_primary';
    case 'blast1_b':
      return 'blast1_up';
    case 'blast2_a':
      return 'blast2_primary';
    case 'blast2_b':
      return 'blast2_up';
    case 'ultimate':
      return 'ultimate';
  }
}

export function getDeepSeekForm(formId: DeepSeekFormId): DeepSeekFormJson {
  return DEEPSEEK_CONFIG.forms[formId];
}

export function getDeepSeekSkill(
  formId: DeepSeekFormId,
  slot: 'blast1_a' | 'blast1_b' | 'blast2_a' | 'blast2_b' | 'ultimate'
): DeepSeekSkillJson {
  return DEEPSEEK_CONFIG.forms[formId].skills[mapToDeepSeekSlot(slot)];
}

export function pickRiceLine(eventKey: string): string {
  const list = DEEPSEEK_CONFIG.ricePersona.voices.events[eventKey];
  if (!list || list.length === 0) return '';
  return list[Math.floor(Math.random() * list.length)];
}
