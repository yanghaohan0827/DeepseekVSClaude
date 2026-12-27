import type { GeminiFormId, GptFormId } from './data/movesetTypes';
import type { FormId } from './data/movesetTypes';
import type { DeepSeekFormId } from './data/deepseekData';
import type { KeyBindings, TouchLayout } from './keyBindings';

export type AnyFormId = FormId | DeepSeekFormId | GptFormId | GeminiFormId;
export type MobileControlsMode = 'auto' | 'on' | 'off';

export type FighterId = 'claude' | 'deepseek' | 'dragon' | 'gemini';

export type MapId = 'wasteland' | 'cybercity' | 'sanctuary';

export interface MapProfile {
  id: MapId;
  name: string;
  subtitle: string;
  radius: number;
  skyTop: string;
  skyMid: string;
  skyHorizon: string;
  stormTint: string;
  accent: string;
  floorColor: string;
  fogColor: number;
}

export const MAP_PROFILES: Record<MapId, MapProfile> = {
  wasteland: {
    id: 'wasteland',
    name: '遗迹荒原',
    subtitle: '山峰巨岩 · 浮空岩柱',
    radius: 88,
    skyTop: '#2a6bd6',
    skyMid: '#7cb5ee',
    skyHorizon: '#ffe4c4',
    stormTint: '#8b2d56',
    accent: '#ffad52',
    floorColor: '#d4b890',
    fogColor: 0x9ac3e8,
  },
  cybercity: {
    id: 'cybercity',
    name: '赛博数据都',
    subtitle: '玻璃高楼 · 算力天桥',
    radius: 94,
    skyTop: '#0d1b3f',
    skyMid: '#1f4488',
    skyHorizon: '#42d4ff',
    stormTint: '#5b1e9c',
    accent: '#5ce8ff',
    floorColor: '#253147',
    fogColor: 0x1a345c,
  },
  sanctuary: {
    id: 'sanctuary',
    name: '天穹圣殿',
    subtitle: '算力棱柱 · 浮空方尖碑',
    radius: 90,
    skyTop: '#1f1654',
    skyMid: '#4f3fa8',
    skyHorizon: '#d9c6ff',
    stormTint: '#c92f8b',
    accent: '#d5a8ff',
    floorColor: '#d7d5eb',
    fogColor: 0x6257a3,
  },
};

export interface BattleStats {
  maxCombo: number;
  guardBreaks: number;
  deflects: number;
  reflects: number;
  buildingsDestroyed: number;
  tokensSpent: number;
  damageDealt: number;
  distillReverts: number;
  grabTechs: number;
  clashesWon: number;
  grade: 'S' | 'A' | 'B' | 'C';
}

export type AiPersonality = 'balanced' | 'steady' | 'rushdown' | 'distiller';

export const AI_PERSONALITIES: Array<{ id: AiPersonality; label: string; desc: string }> = [
  { id: 'balanced', label: '均衡', desc: '攻守兼备 · 全能标准' },
  { id: 'steady', label: '稳健运营', desc: '控距聚气 · 高频防反' },
  { id: 'rushdown', label: '激进压制', desc: '高速冲刺 · 取消连段' },
  { id: 'distiller', label: '蒸馏猎手', desc: '专抓破绽 · 狙击退变' },
];

export interface AudioSettings {
  bgmEnabled: boolean;
  bgmVolume: number; // 0..1
  sfxVolume: number; // 0..1
}

export interface MatchRecord {
  id: number;
  date: string;
  playerId: FighterId;
  enemyId: FighterId;
  mode: GameMode;
  personality: AiPersonality;
  mapId: MapId;
  won: boolean;
  grade: BattleStats['grade'];
  maxCombo: number;
  damageDealt: number;
  distillReverts: number;
}

export interface CareerRecords {
  totalBattles: number;
  totalWins: number;
  bestCombo: number;
  bestDamage: number;
  totalDistillReverts: number;
  totalGrabTechs: number;
  totalClashesWon: number;
  totalBuildingsDestroyed: number;
  totalReflects: number;
  totalGuardBreaks: number;
  byMode: Record<GameMode, { wins: number; losses: number }>;
  history: MatchRecord[];
}

export type TrainingAiPreset = 'dummy' | 'blast' | 'guard' | 'aggressive';

export interface TrainingSandbox {
  infiniteTokens: boolean;
  infiniteSparking: boolean;
  aiPreset: TrainingAiPreset;
}

export type GameMode = 'easy' | 'pve' | 'hard' | 'super_ai' | 'training' | 'ai_vs_ai';
export type AiTier = 'easy' | 'pve' | 'hard' | 'super_ai';
export type SpectatorCamMode = 'broadcast' | 'follow_p1' | 'follow_p2' | 'overhead';

export type GamePhase = 'menu' | 'intro' | 'fight' | 'clash' | 'ko';

export type FighterState =
  | 'idle'
  | 'move'
  | 'dash'
  | 'charge'
  | 'attack'
  | 'heavy_attack'
  | 'blast'
  | 'skill_cast'
  | 'rush_cinematic'
  | 'super_charge'
  | 'super_fire'
  | 'ult_charge'
  | 'ult_fire'
  | 'transform'
  | 'guard'
  | 'perception'
  | 'vanish'
  | 'grab_lunge'
  | 'grab_distill'
  | 'grab_throw'
  | 'grabbed'
  | 'hitstun'
  | 'gut_stun'
  | 'ki_exhausted'
  | 'guard_broken'
  | 'knockback'
  | 'knockdown'
  | 'getup'
  | 'roll_recovery'
  | 'recovery'
  | 'time_stopped'
  | 'blind'
  | 'clash'
  | 'ko'
  | 'win';

export interface FighterProfile {
  id: FighterId;
  name: string;
  title: string;
  modelUrl: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  shadowColor: string;
  outlineColor: string;
  auraCoreColor: string;
  auraOuterColor: string;
  blastName: string;
  superName: string;
  ultName: string;
  vanishName: string;
  maxHp: number;
  moveSpeed: number;
  dashSpeed: number;
  attackPower: number;
  kiChargeRate: number;
  introQuote: string;
  winQuote: string;
}

export const FIGHTER_PROFILES: Record<FighterId, FighterProfile> = {
  claude: {
    id: 'claude',
    name: 'CLAUDE',
    title: '推理策士 · 温暖辉光',
    modelUrl: './models/claude.glb',
    primaryColor: '#e28350',
    secondaryColor: '#f6eedc',
    accentColor: '#f5a842',
    shadowColor: '#8f4f38',
    outlineColor: '#52342a',
    auraCoreColor: '#fff0b3',
    auraOuterColor: '#ff6f24',
    blastName: '星火连弹',
    superName: '辉光耀斑炮',
    ultName: '超新星·推理爆发',
    vanishName: '闪思瞬步',
    maxHp: 1000,
    moveSpeed: 15.5,
    dashSpeed: 38.0,
    attackPower: 1.0,
    kiChargeRate: 1.0,
    introQuote: '「推演完毕，这场对决由我接管。」',
    winQuote: '「优雅的结论——逻辑未曾熄灭。」',
  },
  deepseek: {
    id: 'deepseek',
    name: 'DEEPSEEK',
    title: '鲸影行者 · 极速脉冲',
    modelUrl: './models/deepseek.glb',
    primaryColor: '#5e8fcb',
    secondaryColor: '#f5f8ff',
    accentColor: '#7ec5e8',
    shadowColor: '#2c3d6a',
    outlineColor: '#263252',
    auraCoreColor: '#c9faff',
    auraOuterColor: '#1878ff',
    blastName: '潮汐脉冲',
    superName: '渊海鲸歌波',
    ultName: '零域·静默崩解',
    vanishName: '跃迁潜流',
    maxHp: 1000,
    moveSpeed: 16.2,
    dashSpeed: 40.0,
    attackPower: 0.96,
    kiChargeRate: 1.06,
    introQuote: '「算力潜流就绪，准备迎接浪潮！」',
    winQuote: '「思考链闭合，对局归于寂静。」',
  },
  dragon: {
    id: 'dragon',
    name: 'GPT',
    title: '星轨龙姬 · 四阶共振',
    modelUrl: './models/dragon.glb',
    primaryColor: '#a86cff',
    secondaryColor: '#f6f3ff',
    accentColor: '#e0b3ff',
    shadowColor: '#4c386e',
    outlineColor: '#362452',
    auraCoreColor: '#f7ebff',
    auraOuterColor: '#9c4dff',
    blastName: '弦月星弹',
    superName: '弦月光束',
    ultName: '月落千羽',
    vanishName: '龙翼闪瞬',
    maxHp: 1000,
    moveSpeed: 16.0,
    dashSpeed: 39.5,
    attackPower: 1.02,
    kiChargeRate: 1.04,
    introQuote: '「从新月出发，直到群星回应。」',
    winQuote: '「哼哼，这可是全力一击呢♪」',
  },
  gemini: {
    id: 'gemini',
    name: 'GEMINI',
    title: '星穹猫娘 · 四素星变',
    modelUrl: './models/gemini.glb',
    primaryColor: '#5c7cff',
    secondaryColor: '#f6f0ff',
    accentColor: '#ff74c6',
    shadowColor: '#362e63',
    outlineColor: '#251e45',
    auraCoreColor: '#fff2d6',
    auraOuterColor: '#7b6dff',
    blastName: '星芒折射弹',
    superName: '星芒棱镜束',
    ultName: '碳晶·极光终焉',
    vanishName: '量子猫步',
    maxHp: 1000,
    moveSpeed: 15.8,
    dashSpeed: 39.0,
    attackPower: 0.96,
    kiChargeRate: 1.02,
    introQuote: '「双瞳映星穹，喵～准备好接招了吗？」',
    winQuote: '「星轨校准完毕！下次也陪我玩呀♪」',
  },
};

export interface HudSnapshot {
  phase: GamePhase;
  mode: GameMode;
  playerId: FighterId;
  enemyId: FighterId;
  timer: number;
  winner: FighterId | null;
  player: FighterHudState;
  enemy: FighterHudState;
  bannerText: string;
  bannerSub: string;
  bannerColor: string;
  bannerKey: number;
  clashActive: boolean;
  clashKind: 'beam' | 'rush';
  clashProgress: number; // 0 = enemy wins, 0.5 = tie, 1 = player wins
  clashMashCount: number;
  clashPlayerMul: number;
  clashEnemyMul: number;
  unlimitedTime: boolean;
  muted: boolean;
  playerBlindAlpha: number;
  playerLockedOn: boolean;
  playerSightBlocked: boolean;
  playerSearchProgress: number;
  timeStopActive: boolean;
  ricePersonaEnabled: boolean;
  mobileControlsMode: MobileControlsMode;
  subtitleText: string;
  subtitleSpeaker: string;
  subtitleColor: string;
  subtitleKey: number;
  kiPopupText: string;
  kiPopupKey: number;
  previewForms: Partial<Record<FighterId, AnyFormId>>;
  keyBindings: KeyBindings;
  touchLayout: TouchLayout;
  mapId: MapId;
  destructionPct: number;
  battleStats: BattleStats | null;
  trainingSandbox: TrainingSandbox;
  showMobileSkillShortcuts: boolean;
  aiPersonality: AiPersonality;
  aiVsAiTier: AiTier;
  aiVsAiP1Tier: AiTier;
  aiVsAiP2Tier: AiTier;
  aiVsAiP1Personality: AiPersonality;
  aiVsAiP2Personality: AiPersonality;
  spectatorCamMode: SpectatorCamMode;
  spectatorSpeed: number;
  audioSettings: AudioSettings;
  paused?: boolean;
  hasKoReplay: boolean;
  koReplayActive: boolean;
  offscreenEnemy: {
    active: boolean;
    xPct: number; // 0..100
    yPct: number; // 0..100
    angleDeg: number;
    color: string;
  } | null;
}

export interface HudSkillChip {
  key: string;
  name: string;
  cost: string;
  ready: boolean;
  highlight?: boolean;
  slot?: 'blast1_a' | 'blast1_b' | 'blast2_a' | 'blast2_b' | 'ultimate' | 'transform';
}

export interface FighterHudState {
  id: FighterId;
  name: string;
  hp: number;
  maxHp: number;
  hpTrail: number;
  ki: number; // 0..500 (5 bars of 100)
  maxKi: number;
  blastStock: number; // 0..5
  blastStockProgress: number; // 0..1
  sparking: boolean;
  sparkingGauge: number; // 0..100
  combo: number;
  comboDamage: number;
  state: FighterState;
  primaryColor: string;
  accentColor: string;
  formId: AnyFormId | null;
  formName: string;
  formColor: string;
  fableTimer: number;
  rhymeStacks: number;
  temperature: number; // 0..100 模型温度/过载值
  overheated: boolean;
  tokenDrainRate: number; // 正数=恢复速率/s，负数=变身消耗速率/s
  statusBadges: string[];
  buffBars: Array<{ label: string; pct: number; color: string }>;
  skillChips: HudSkillChip[];
}
