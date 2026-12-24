import type { FormId } from './data/movesetTypes';
import type { DeepSeekFormId } from './data/deepseekData';
import type { KeyBindings, TouchLayout } from './keyBindings';

export type AnyFormId = FormId | DeepSeekFormId;
export type MobileControlsMode = 'auto' | 'on' | 'off';

export type FighterId = 'claude' | 'deepseek' | 'dragon';

export type GameMode = 'pve' | 'hard' | 'training';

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
  | 'hitstun'
  | 'guard_broken'
  | 'knockback'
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
    title: '星芒策士 · 温暖辉光',
    modelUrl: './models/claude.glb',
    primaryColor: '#e28350',
    secondaryColor: '#f6eedc',
    accentColor: '#f5a842',
    shadowColor: '#8f4f38',
    outlineColor: '#52342a',
    auraCoreColor: '#fff0b3',
    auraOuterColor: '#ff6f24',
    blastName: '星火连弹',
    superName: '星芒耀斑炮',
    ultName: '超新星·推理爆发',
    vanishName: '闪思瞬步',
    maxHp: 1000,
    moveSpeed: 15.5,
    dashSpeed: 38.0,
    attackPower: 1.0,
    kiChargeRate: 1.0,
    introQuote: '「推演完毕，这场对决由我接管。」',
    winQuote: '「优雅的结论——星芒未曾熄灭。」',
  },
  deepseek: {
    id: 'deepseek',
    name: 'DEEPSEEK',
    title: '深海鲸影 · 极速脉冲',
    modelUrl: './models/deepseek.glb',
    primaryColor: '#5e8fcb',
    secondaryColor: '#f5f8ff',
    accentColor: '#7ec5e8',
    shadowColor: '#2c3d6a',
    outlineColor: '#263252',
    auraCoreColor: '#c9faff',
    auraOuterColor: '#1878ff',
    blastName: '潮汐脉冲',
    superName: '深渊鲸歌波',
    ultName: '零域·深海寂灭',
    vanishName: '跃迁潜流',
    maxHp: 1000,
    moveSpeed: 16.2,
    dashSpeed: 40.0,
    attackPower: 0.96,
    kiChargeRate: 1.06,
    introQuote: '「算力潜入深海，准备迎接浪潮！」',
    winQuote: '「思考链闭合，深海归于寂静。」',
  },
  dragon: {
    id: 'dragon',
    name: 'SILVERIA',
    title: '银翼龙姬 · 紫瞳圣焰',
    modelUrl: './models/dragon.glb',
    primaryColor: '#a86cff',
    secondaryColor: '#f6f3ff',
    accentColor: '#e0b3ff',
    shadowColor: '#4c386e',
    outlineColor: '#362452',
    auraCoreColor: '#f7ebff',
    auraOuterColor: '#9c4dff',
    blastName: '银星龙弹',
    superName: '圣龙紫焰炮',
    ultName: '星穹·银龙降世',
    vanishName: '龙翼闪瞬',
    maxHp: 1000,
    moveSpeed: 16.0,
    dashSpeed: 39.5,
    attackPower: 1.02,
    kiChargeRate: 1.04,
    introQuote: '「银翼展开——见识一下龙族的烈焰吧！」',
    winQuote: '「哼哼，这可是龙姬的全力一击呢♪」',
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
  clashProgress: number; // 0 = enemy wins, 0.5 = tie, 1 = player wins
  clashMashCount: number;
  muted: boolean;
  playerBlindAlpha: number;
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
  statusBadges: string[];
  skillChips: HudSkillChip[];
}
