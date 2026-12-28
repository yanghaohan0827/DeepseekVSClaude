import * as THREE from 'three';
import { FighterAI } from './ai';
import { attackPhase, type LightFrame } from './combatPose';
import { buildArena, type ArenaHandles } from './arena';
import { wallContact } from './wallContact';
import { SoundEngine } from './audio';
import { startTransformation, tryCastFormSkill, type SkillRuntimeHost } from './formSkills';
import { startDeepSeekTransformation, tryCastDeepSeekSkill } from './deepseekSkills';
import CLAUDE_MOVESET from './data/claudeMoveset';
import { DEEPSEEK_CONFIG, pickRiceLine } from './data/deepseekData';
import type { DerivationTrigger, SkillSlot } from './data/movesetTypes';
import { EffectsManager, type ActiveBeam } from './effects';
import { Fighter, type FighterInput, type TransformAction } from './fighter';
import { loadFighterRig } from './modelLoader';
import {
  DEFAULT_KEY_BINDINGS,
  DEFAULT_TOUCH_LAYOUT,
  assignKeyBinding,
  formatSlotKey,
  loadKeyBindings,
  loadTouchLayout,
  saveKeyBindings,
  saveTouchLayout,
  type BindableAction,
  type KeyBindings,
  type TouchLayout,
} from './keyBindings';
import { loadAiPersonality, recordBattleResult, saveAiPersonality } from './records';
import {
  DISTILL_TOKEN_LIMIT,
  FIGHTER_PROFILES,
  MAP_PROFILES,
  type AiPersonality,
  type AiTier,
  type AnyFormId,
  type AudioSettings,
  type BattleStats,
  type FighterId,
  type FighterState,
  type GameMode,
  type GamePhase,
  type HudSnapshot,
  type MapId,
  type MobileControlsMode,
  type SpectatorCamMode,
  type TrainingSandbox,
} from './types';

interface KoReplayFrame {
  pPos: THREE.Vector3;
  pYaw: number;
  pState: FighterState;
  pStrike: Fighter['rushStrike'];
  pLight?: LightFrame;
  ePos: THREE.Vector3;
  eYaw: number;
  eState: FighterState;
  eStrike: Fighter['rushStrike'];
  eLight?: LightFrame;
}

function replayLight(a: LightFrame | undefined, b: LightFrame | undefined, alpha: number) {
  if (!a || !b || a.step !== b.step) return a;
  return { ...a, phase: THREE.MathUtils.lerp(a.phase, b.phase, alpha) };
}

interface ScheduledEvent {
  delay: number;
  ownerId: FighterId;
  fn: () => void;
}

const GLOBAL_GAME_SPEED = 0.8;
const RUSH_WINDUP_SEC = 0.06;
const LIGHT_SPACING = 1.43;

export interface MenuBubbleState {
  id: FighterId;
  text: string;
  xPct: number;
  yPct: number;
  mood: 'happy' | 'blush' | 'surprised' | 'eat' | 'chat';
}

export interface EngineCallbacks {
  onHudUpdate: (snapshot: HudSnapshot) => void;
  onLoadProgress: (pct: number, label: string) => void;
  onFlash: (color: string, opacity: number) => void;
  onMenuBubbles?: (bubbles: MenuBubbleState[]) => void;
}

export class SparkingEngine {
  private canvas: HTMLCanvasElement;
  private fxCanvas: HTMLCanvasElement;
  private callbacks: EngineCallbacks;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private arena: ArenaHandles;
  private menuStageGroup: THREE.Group;
  private menuStageDecor: THREE.Object3D[] = [];
  private menuStageRings: THREE.Object3D[] = [];
  private menuView: string = 'title';
  private menuRenderSuspended = false;
  private menuFocusId: FighterId | null = null;
  private menuFocusTimer = 0;
  private menuCamPos = new THREE.Vector3(0, 1.9, 5.8);
  private menuCamLook = new THREE.Vector3(0, 1.15, 0.25);
  // 大厅《赛马娘》式互动状态：光标视线追踪、摸头/戳彩蛋气泡与自动小剧场
  private menuPointerNdc = new THREE.Vector2(0, 0);
  private menuPointerActive = false;
  private menuRaycaster = new THREE.Raycaster();
  private menuBubbles: Partial<Record<FighterId, { text: string; mood: MenuBubbleState['mood']; timer: number }>> = {};
  private menuBubbleHadActive = false;
  private menuSkitTimer = 4.2;
  private menuSkitIdx = 0;
  private menuInteractCooldown = 0;
  private effects: EffectsManager;
  private sound = new SoundEngine();
  private ai = new FighterAI();
  private playerAi = new FighterAI();
  private aiVsAiTier: AiTier = 'super_ai';
  private aiVsAiP1Tier: AiTier = 'super_ai';
  private aiVsAiP2Tier: AiTier = 'super_ai';
  private aiVsAiP1Personality: AiPersonality = 'balanced';
  private aiVsAiP2Personality: AiPersonality = 'balanced';
  private frameParity = 0;
  private spectatorCamMode: SpectatorCamMode = 'broadcast';
  private spectatorSpeed = 1.0;
  private broadcastShot: 'wide' | 'over_p1' | 'over_p2' | 'low_hero' | 'high_angle' = 'wide';
  private broadcastShotTimer = 3.8;

  private fighters: Record<FighterId, Fighter> | null = null;
  private playerId: FighterId = 'claude';
  private enemyId: FighterId = 'deepseek';
  private mode: GameMode = 'pve';
  private mapId: MapId = 'wasteland';
  private phase: GamePhase = 'menu';
  private isTouchDevice = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
  private trainingSandbox: TrainingSandbox = {
    infiniteTokens: false,
    infiniteSparking: false,
    aiPreset: 'dummy',
  };
  private chaseCamTimer = 0;
  private statMaxCombo = 0;
  private statDeflects = 0;
  private statReflects = 0;
  private statBuildingsDestroyed = 0;
  private statTokensSpent = 0;
  private statDistillReverts = 0;
  private statGrabTechs = 0;
  private statClashesWon = 0;
  private aiPersonality: AiPersonality = loadAiPersonality();
  private koSlowMoTimer = 0;
  private koReplayFrames: KoReplayFrame[] = [];
  private koReplayAccum = 0;
  private koReplayActive = false;
  private koReplayCursor = 0;
  private koEndPosSnap: { pPos: THREE.Vector3; pYaw: number; ePos: THREE.Vector3; eYaw: number } | null = null;
  private finalBattleStats: BattleStats | null = null;

  private elapsed = 0;
  private lastTime = 0;
  private rafId = 0;
  private hudTimer = 0;
  private phaseTimer = 0;
  private roundTimer = 180;
  private winner: FighterId | null = null;

  // 打击感系统（4 槽并发 dt 驱动震屏队列 + 分层停帧/受击微震/FOV Punch）
  private hitstop = 0;
  private hitstopVictim: Fighter | null = null;
  private hitstopVibrateAmp = 0;
  private hitstopVibrateElapsed = 0;
  private hitstopVictimBaseX = 0;
  private readonly baseFov = 56;
  private fovPunch = 0;
  private shakeSlots: Array<{ strength: number; remaining: number; total: number }> = [];
  private get shakeIntensity(): number {
    let best = 0;
    for (const s of this.shakeSlots) {
      const val = s.total > 0 ? s.strength * (s.remaining / s.total) : 0;
      if (val > best) best = val;
    }
    return best;
  }
  private set shakeIntensity(v: number) {
    if (v <= 0.01) {
      this.shakeSlots = [];
      return;
    }
    const dur = THREE.MathUtils.clamp(0.18 + v * 0.24, 0.16, 0.52);
    if (this.shakeSlots.length < 4) {
      this.shakeSlots.push({ strength: v, remaining: dur, total: dur });
    } else {
      let repIdx = 0;
      let repScore = Infinity;
      for (let i = 0; i < this.shakeSlots.length; i++) {
        const sc = this.shakeSlots[i].strength * this.shakeSlots[i].remaining;
        if (sc < repScore) {
          repScore = sc;
          repIdx = i;
        }
      }
      this.shakeSlots[repIdx] = { strength: v, remaining: dur, total: dur };
    }
  }
  private lastFrameDt = 0.016;
  private camSideBias = 1.9;
  private superCamKey = '';
  private superCamElapsed = 0;
  private skyDarkenTarget = 0;
  private skyTintHex = '#ff7a2b';
  private camPos = new THREE.Vector3(0, 4, 18);
  private camLook = new THREE.Vector3(0, 1.5, 0);
  private scheduledEvents: ScheduledEvent[] = [];

  // 横幅提示
  private bannerText = '';
  private bannerSub = '';
  private bannerColor = '#ff9922';
  private bannerKey = 0;
  private bannerTimer = 0;

  // 白米饭皮肤 & 语音字幕 & 干饭弹字 & 手机端设置
  private ricePersonaEnabled = DEEPSEEK_CONFIG.ricePersona.enabledByDefault;
  private mobileControlsMode: MobileControlsMode = 'auto';
  private subtitleText = '';
  private subtitleSpeaker = '';
  private subtitleColor = '#67e7ff';
  private subtitleKey = 0;
  private subtitleTimer = 0;
  private kiPopupText = '';
  private kiPopupKey = 0;
  private kiPopupTimer = 0;
  private previewForms: Partial<Record<FighterId, AnyFormId>> = {
    claude: 'haiku',
    deepseek: 'flash',
    dragon: 'luna',
    gemini: 'hydrogen',
  };
  private paused = false;

  // 手机端虚拟输入状态（独立 pointerId 追踪）
  private virtualMove = { forward: 0, right: 0, up: 0 };
  private virtualHolds = { dash: false, charge: false, guard: false, attack: false, blast: false };
  private suppressBlastRelease = false;
  private lastBlastDownAt = 0;
  private lastGuardDownAt = 0;
  private keyBindings: KeyBindings = loadKeyBindings();
  private touchLayout: TouchLayout = loadTouchLayout();
  private showMobileSkillShortcuts = (() => {
    try {
      const v = localStorage.getItem('sparking_ai_mobile_skills_v1');
      return v === null ? true : v === '1';
    } catch {
      return true;
    }
  })();
  private unlimitedTime = (() => {
    try {
      return localStorage.getItem('sparking_ai_unlimited_time_v1') === '1';
    } catch {
      return false;
    }
  })();
  private suspendKeys = false;
  // 多槽 160ms 输入缓冲队列：覆盖攻/防/冲/气弹/技能/变身，仅在真正可执行动作时弹出（修复 guard 死分支与吞键！）
  private inputBuffers: Record<
    'attack' | 'guard' | 'dash' | 'blast' | 'skill' | 'transform',
    {
      expiresAt: number;
      skillSlot?: SkillSlot;
      transformAction?: TransformAction;
    } | null
  > = {
    attack: null,
    guard: null,
    dash: null,
    blast: null,
    skill: null,
    transform: null,
  };

  // 经典 Beam Clash / 大球对拼 / Speed Impact 冲撞高速连打状态
  private clashActive = false;
  private clashKind: 'beam' | 'rush' = 'beam';
  private clashProgress = 0.5;
  private clashTimer = 0;
  private clashMashCount = 0;
  private clashCooldown = 0;
  private clashFlurryTimer = 0;
  private clashElapsed = 0;
  private clashPlayerBallIdx = -1;
  private clashEnemyBallIdx = -1;
  private clashPlayerPower = 1.0;
  private clashEnemyPower = 1.0;
  private clashPlayerMashEff = 1.0;
  private clashEnemyMashEff = 1.0;
  private clashPlayerDmg = 180;
  private clashEnemyDmg = 180;
  private playerBeam: ActiveBeam | null = null;
  private enemyBeam: ActiveBeam | null = null;

  // 组合输入状态
  private keys = new Set<string>();
  private lightDownAt = 0;
  private lightChargeFired = false;
  private lightImmediateAttack = false;
  private lightChargeRingTimer = 0;
  private heavyDownAt = 0;
  private blastDownAt = 0;
  private blastChargeFired = false;
  private blastChargeRingTimer = 0;
  private lastTransformTapAt = 0;
  private lastDashTapAt = 0;
  private dashLatch = false;
  private queued: {
    attack: boolean;
    attackReleased: boolean;
    attackHoldMs: number;
    heavyPressed: boolean;
    heavyReleased: boolean;
    heavyHoldMs: number;
    blastPressed: boolean;
    blastReleased: boolean;
    blastHoldMs: number;
    guardPressed: boolean;
    dashPressed: boolean;
    grabPressed: boolean;
    perception: boolean;
    skillSlot: SkillSlot | null;
    transformAction: TransformAction | null;
  } = {
    attack: false,
    attackReleased: false,
    attackHoldMs: 0,
    heavyPressed: false,
    heavyReleased: false,
    heavyHoldMs: 0,
    blastPressed: false,
    blastReleased: false,
    blastHoldMs: 0,
    guardPressed: false,
    dashPressed: false,
    grabPressed: false,
    perception: false,
    skillSlot: null,
    transformAction: null,
  };

  constructor(canvas: HTMLCanvasElement, fxCanvas: HTMLCanvasElement, callbacks: EngineCallbacks) {
    this.canvas = canvas;
    this.fxCanvas = fxCanvas;
    this.callbacks = callbacks;

    const isMobileLike = /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || window.innerWidth <= 960;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !isMobileLike,
      powerPreference: isMobileLike ? 'default' : 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobileLike ? 1.5 : 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.88;

    this.scene = new THREE.Scene();
    const mp = MAP_PROFILES[this.mapId];
    this.scene.fog = new THREE.FogExp2(mp.fogColor, 0.0076);

    this.camera = new THREE.PerspectiveCamera(56, window.innerWidth / window.innerHeight, 0.1, 680);

    // 灯光（主要服务于擂台和浮空岩柱，角色本体由定制 Cel Shader 渲染）
    const hemi = new THREE.HemisphereLight(0xdff2ff, 0x73563c, 0.95);
    const sun = new THREE.DirectionalLight(0xfff1d6, 1.35);
    sun.position.set(22, 34, 18);
    this.scene.add(hemi, sun);

    this.arena = buildArena(this.mapId);
    this.arena.group.visible = false;
    this.scene.add(this.arena.group);

    this.menuStageGroup = this.buildMenuStage();
    this.scene.add(this.menuStageGroup);
    this.scene.fog = new THREE.FogExp2(0xecf7ff, 0.0045);

    this.effects = new EffectsManager(fxCanvas);
    this.scene.add(this.effects.group);

    this.handleResize();
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    canvas.addEventListener('mousedown', this.handleMouseDown);
    canvas.addEventListener('contextmenu', this.handleContextMenu);
    canvas.addEventListener('pointerdown', this.handleMenuPointerDown);
    window.addEventListener('pointermove', this.handleMenuPointerMove);
  }

  private dragonLoadPromise: Promise<void> | null = null;
  private dragonReady = false;
  private geminiLoadPromise: Promise<void> | null = null;
  private geminiReady = false;

  public async init(): Promise<void> {
    this.callbacks.onLoadProgress(5, '正在连接角色模型...');

    const progressMap = { claude: 0, deepseek: 0 };
    const totalMap = { claude: 3.1 * 1024 * 1024, deepseek: 2.75 * 1024 * 1024 };
    const report = () => {
      const loaded = progressMap.claude + progressMap.deepseek;
      const total = Math.max(loaded, totalMap.claude + totalMap.deepseek);
      const pct = Math.min(96, Math.round(5 + (loaded / total) * 90));
      const lMB = (loaded / 1024 / 1024).toFixed(1);
      const tMB = (total / 1024 / 1024).toFixed(1);
      this.callbacks.onLoadProgress(pct, `正在加载 Claude & DeepSeek（${lMB} / ${tMB} MB）...`);
    };

    // 首屏并行加载 Claude 与 DeepSeek（体积小、进游戏快 2.5 倍！）
    const [claudeRig, deepseekRig] = await Promise.all([
      loadFighterRig(FIGHTER_PROFILES.claude, (l, t) => {
        progressMap.claude = l;
        if (t > 0) totalMap.claude = t;
        report();
      }),
      loadFighterRig(FIGHTER_PROFILES.deepseek, (l, t) => {
        progressMap.deepseek = l;
        if (t > 0) totalMap.deepseek = t;
        report();
      }),
    ]);

    const claude = new Fighter(FIGHTER_PROFILES.claude, claudeRig);
    const deepseek = new Fighter(FIGHTER_PROFILES.deepseek, deepseekRig);

    this.scene.add(claude.rig.root, deepseek.rig.root);
    // 先用 claude/deepseek 占位，ChatGPT 与 Gemini 在进入首页后后台静默懒加载！
    this.fighters = { claude, deepseek, dragon: claude, gemini: claude };

    this.positionForMenu();
    this.callbacks.onLoadProgress(100, '准备就绪！');

    this.lastTime = performance.now();
    this.emitHud();
    this.loop(this.lastTime);

    // 后台懒加载第三/第四角色，不阻塞首屏进入
    this.ensureDragonLoaded();
    this.ensureGeminiLoaded();
  }

  private ensureDragonLoaded(): Promise<void> {
    if (this.dragonReady) return Promise.resolve();
    if (!this.dragonLoadPromise) {
      this.dragonLoadPromise = loadFighterRig(FIGHTER_PROFILES.dragon)
        .then((dragonRig) => {
          if (!this.fighters) return;
          const dragon = new Fighter(FIGHTER_PROFILES.dragon, dragonRig);
          dragon.rig.root.visible = false;
          this.scene.add(dragon.rig.root);
          this.fighters.dragon = dragon;
          this.dragonReady = true;
          this.syncFighterVisibility();
        })
        .catch((err) => {
          console.warn('Background dragon model load failed:', err);
          this.dragonLoadPromise = null;
        });
    }
    return this.dragonLoadPromise;
  }

  private ensureGeminiLoaded(): Promise<void> {
    if (this.geminiReady) return Promise.resolve();
    if (!this.geminiLoadPromise) {
      this.geminiLoadPromise = loadFighterRig(FIGHTER_PROFILES.gemini)
        .then((geminiRig) => {
          if (!this.fighters) return;
          const gemini = new Fighter(FIGHTER_PROFILES.gemini, geminiRig);
          gemini.rig.root.visible = false;
          this.scene.add(gemini.rig.root);
          this.fighters.gemini = gemini;
          this.geminiReady = true;
          this.syncFighterVisibility();
        })
        .catch((err) => {
          console.warn('Background gemini model load failed:', err);
          this.geminiLoadPromise = null;
        });
    }
    return this.geminiLoadPromise;
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    this.canvas.removeEventListener('mousedown', this.handleMouseDown);
    this.canvas.removeEventListener('contextmenu', this.handleContextMenu);
    this.canvas.removeEventListener('pointerdown', this.handleMenuPointerDown);
    window.removeEventListener('pointermove', this.handleMenuPointerMove);
    this.sound.stopCharge();
    this.sound.stopBeam();
    this.renderer.dispose();
  }

  private pendingDragonPick: 'p1' | 'p2' | null = null;

  private async pickDragonWhenReady(slot: 'p1' | 'p2'): Promise<void> {
    this.pendingDragonPick = slot;
    await this.ensureDragonLoaded();
    if (this.pendingDragonPick !== slot) return;
    this.pendingDragonPick = null;
    if (!this.dragonReady) {
      this.showBanner(`${FIGHTER_PROFILES.dragon.name} 加载失败`, '请重新选择角色', '#be8aff', 2);
      return;
    }
    if (slot === 'p1') this.selectPlayer('dragon');
    else this.selectEnemy('dragon');
  }

  private pendingGeminiPick: 'p1' | 'p2' | null = null;

  private async pickGeminiWhenReady(slot: 'p1' | 'p2'): Promise<void> {
    this.pendingGeminiPick = slot;
    await this.ensureGeminiLoaded();
    if (this.pendingGeminiPick !== slot) return;
    this.pendingGeminiPick = null;
    if (!this.geminiReady) {
      this.showBanner(`${FIGHTER_PROFILES.gemini.name} 加载失败`, '请重新选择角色', '#7b6dff', 2);
      return;
    }
    if (slot === 'p1') this.selectPlayer('gemini');
    else this.selectEnemy('gemini');
  }

  public selectPlayer(id: FighterId): void {
    this.sound.unlock();
    this.sound.playUI();
    if (id === 'dragon' && !this.dragonReady) {
      void this.pickDragonWhenReady('p1');
      return;
    }
    if (id === 'gemini' && !this.geminiReady) {
      void this.pickGeminiWhenReady('p1');
      return;
    }
    this.pendingDragonPick = null;
    this.pendingGeminiPick = null;
    if (this.enemyId === id) this.enemyId = this.playerId;
    this.playerId = id;
    this.positionForMenu();
    this.emitHud();
  }

  public selectEnemy(id: FighterId): void {
    this.sound.unlock();
    this.sound.playUI();
    if (id === 'dragon' && !this.dragonReady) {
      void this.pickDragonWhenReady('p2');
      return;
    }
    if (id === 'gemini' && !this.geminiReady) {
      void this.pickGeminiWhenReady('p2');
      return;
    }
    this.pendingDragonPick = null;
    this.pendingGeminiPick = null;
    if (this.playerId === id) this.playerId = this.enemyId;
    this.enemyId = id;
    this.menuFocusId = id;
    this.menuFocusTimer = 1.6;
    this.positionForMenu();
    this.emitHud();
  }

  public setAiVsAiTier(tier: AiTier, slot?: 'p1' | 'p2'): void {
    if (slot === 'p1') {
      this.aiVsAiP1Tier = tier;
    } else if (slot === 'p2') {
      this.aiVsAiP2Tier = tier;
    } else {
      this.aiVsAiP1Tier = tier;
      this.aiVsAiP2Tier = tier;
    }
    this.aiVsAiTier = this.aiVsAiP1Tier;
    this.sound.playUI();
    this.emitHud();
  }

  public setAiVsAiPersonality(p: AiPersonality, slot?: 'p1' | 'p2'): void {
    if (!p) return;
    if (slot === 'p1') {
      this.aiVsAiP1Personality = p;
    } else if (slot === 'p2') {
      this.aiVsAiP2Personality = p;
    } else {
      this.aiVsAiP1Personality = p;
      this.aiVsAiP2Personality = p;
    }
    this.sound.playUI();
    this.emitHud();
  }

  public setSpectatorCamMode(mode: SpectatorCamMode): void {
    this.spectatorCamMode = mode;
    this.sound.playUI();
    this.emitHud();
  }

  public setSpectatorSpeed(spd: number): void {
    this.spectatorSpeed = spd;
    this.sound.playUI();
    this.emitHud();
  }

  public selectMode(mode: GameMode): void {
    this.sound.unlock();
    this.sound.playUI();
    this.mode = mode;
    this.emitHud();
  }

  public selectMap(mapId: MapId): void {
    if (this.mapId === mapId) return;
    this.sound.unlock();
    this.sound.playUI();
    this.mapId = mapId;
    this.scene.remove(this.arena.group);
    this.arena.dispose();
    this.arena = buildArena(mapId);
    this.arena.group.visible = this.phase !== 'menu';
    this.scene.add(this.arena.group);
    const mp = MAP_PROFILES[mapId];
    if (this.phase !== 'menu') {
      this.scene.fog = new THREE.FogExp2(mp.fogColor, 0.0076);
    }
    this.emitHud();
  }

  public setTrainingSandbox(patch: Partial<TrainingSandbox>): void {
    this.trainingSandbox = { ...this.trainingSandbox, ...patch };
    this.sound.playUI();
    this.emitHud();
  }

  public setAiPersonality(p: AiPersonality): void {
    if (!p) return;
    this.aiPersonality = p;
    saveAiPersonality(p);
    this.sound.playUI();
    this.emitHud();
  }

  public setAudioSettings(patch: Partial<AudioSettings>): void {
    this.sound.unlock();
    this.sound.setAudioSettings(patch);
    this.emitHud();
  }

  public replayKoMoment(): void {
    if (this.phase !== 'ko' || this.koReplayFrames.length < 2 || !this.fighters) return;
    this.sound.unlock();
    this.sound.playUI();
    this.koReplayActive = true;
    this.koReplayCursor = 0;
    this.koSlowMoTimer = 0;
    this.emitHud();
  }

  public resetArenaBuildings(): void {
    this.arena.resetDestructibles();
    this.sound.playSparkingBurst();
    this.showBanner('建筑已重置', '所有山体与高楼已恢复完整', MAP_PROFILES[this.mapId].accent, 0.95);
    this.emitHud();
  }

  public toggleMute(): void {
    this.sound.unlock();
    this.sound.toggleMute();
    this.emitHud();
  }

  public setRicePersona(enabled: boolean): void {
    this.ricePersonaEnabled = enabled;
    if (this.fighters) {
      this.fighters.deepseek.ricePersonaEnabled = enabled;
    }
    this.sound.playUI();
    this.emitHud();
  }

  public setMobileControlsMode(mode: MobileControlsMode): void {
    this.mobileControlsMode = mode;
    this.sound.playUI();
    this.emitHud();
  }

  public setKeyBinding(action: BindableAction, code: string): void {
    if (!assignKeyBinding(this.keyBindings, action, code)) return;
    saveKeyBindings(this.keyBindings);
    this.sound.playUI();
    this.emitHud();
  }

  public resetKeyBindings(): void {
    this.keyBindings = { ...DEFAULT_KEY_BINDINGS };
    saveKeyBindings(this.keyBindings);
    this.sound.playUI();
    this.emitHud();
  }

  public setTouchLayout(patch: Partial<TouchLayout>): void {
    this.touchLayout = {
      ...this.touchLayout,
      ...patch,
      positions: patch.positions ? { ...patch.positions } : { ...this.touchLayout.positions },
    };
    saveTouchLayout(this.touchLayout);
    this.emitHud();
  }

  public resetTouchLayout(): void {
    this.touchLayout = { ...DEFAULT_TOUCH_LAYOUT, positions: {} };
    saveTouchLayout(this.touchLayout);
    this.sound.playUI();
    this.emitHud();
  }

  public setShowMobileSkillShortcuts(show: boolean): void {
    this.showMobileSkillShortcuts = show;
    try {
      localStorage.setItem('sparking_ai_mobile_skills_v1', show ? '1' : '0');
    } catch {
      // ignore
    }
    this.sound.playUI();
    this.emitHud();
  }

  public setUnlimitedTime(enabled: boolean): void {
    this.unlimitedTime = enabled;
    try {
      localStorage.setItem('sparking_ai_unlimited_time_v1', enabled ? '1' : '0');
    } catch {
      // ignore
    }
    this.sound.playUI();
    this.emitHud();
  }

  public setSuspendKeys(suspend: boolean): void {
    this.suspendKeys = suspend;
  }

  public setPreviewForm(id: FighterId, form: AnyFormId): void {
    if (!this.fighters) return;
    this.previewForms[id] = form;
    this.menuFocusId = id;
    this.menuFocusTimer = 1.6;
    const f = this.fighters[id];
    if (f) {
      f.setForm(form);
      this.sound.playSparkingBurst();
      this.effects.spawnShockwaveRing(f.chestPos, f.getThemeColors().outer, 0.4, 18, 0.34, true);
    }
    this.emitHud();
  }

  public setMenuView(page: string): void {
    if (page !== 'select') {
      this.pendingDragonPick = null;
      this.pendingGeminiPick = null;
    }
    this.menuView = page;
    if (page !== 'select') {
      this.menuFocusId = null;
      this.menuFocusTimer = 0;
    }
    if (page !== 'title' && page !== 'home' && page !== 'select') {
      this.clearMenuBubbles();
    }
  }

  /** 当 302 室背景覆盖主大厅时挂起主画布菜单渲染，避免双 WebGL 空转耗电 */
  public setMenuRenderSuspended(suspended: boolean): void {
    if (this.menuRenderSuspended === suspended) return;
    this.menuRenderSuspended = suspended;
    if (suspended && this.phase === 'menu') {
      this.clearMenuBubbles();
      this.canvas.style.cursor = '';
    }
  }

  private clearMenuBubbles(): void {
    this.menuBubbles = {};
    if (this.menuBubbleHadActive) {
      this.menuBubbleHadActive = false;
      this.callbacks.onMenuBubbles?.([]);
    }
  }

  private setMenuBubble(id: FighterId, text: string, mood: MenuBubbleState['mood'], duration = 2.8): void {
    this.menuBubbles[id] = { text, mood, timer: duration };
  }

  /** 将指针屏幕坐标精确换算为画布 NDC（兼容正常横屏与手机竖屏 CSS force-landscape 90° 旋转） */
  private pointerToCanvasNdc(e: PointerEvent): THREE.Vector2 | null {
    const isRotated = document.documentElement.classList.contains('force-landscape');
    if (isRotated) {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      if (vw <= 0 || vh <= 0) return null;
      // html.force-landscape 为 rotate(90deg) translateY(-100%)：逻辑 X = 物理 Y，逻辑 Y = 1 - 物理 X
      const lx = e.clientY / vh;
      const ly = 1 - e.clientX / vw;
      return new THREE.Vector2(lx * 2 - 1, -(ly * 2 - 1));
    }
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );
  }

  /** 读取角色实时骨骼头部与躯干世界坐标（确保摸头判定、光环与气泡 100% 同步不偏位） */
  private getMenuAnchorPos(f: Fighter, kind: 'head' | 'body' | 'bubble'): THREE.Vector3 {
    f.rig.root.updateMatrixWorld(true);
    const out = new THREE.Vector3();
    if (kind === 'body') {
      if (f.rig.bones.Chest) {
        f.rig.bones.Chest.getWorldPosition(out);
        out.y -= 0.14;
      } else {
        out.set(f.pos.x, f.pos.y + 0.88, f.pos.z);
      }
      return out;
    }
    if (f.rig.bones.Head) {
      f.rig.bones.Head.getWorldPosition(out);
      out.y += kind === 'bubble' ? (f.isClaude ? 0.68 : 0.72) : (f.isClaude ? 0.22 : 0.20);
      return out;
    }
    out.set(
      f.pos.x,
      f.pos.y + (kind === 'bubble' ? (f.isClaude ? 2.38 : 2.32) : (f.isClaude ? 1.62 : 1.52)),
      f.pos.z
    );
    return out;
  }

  private hitTestMenuCharacter(ndc: THREE.Vector2): { fighter: Fighter; zone: 'head' | 'body' } | null {
    if (!this.fighters) return null;
    this.camera.updateMatrixWorld();
    this.menuRaycaster.setFromCamera(ndc, this.camera);
    const ray = this.menuRaycaster.ray;
    let best: { fighter: Fighter; zone: 'head' | 'body'; dist: number } | null = null;
    for (const f of [this.player, this.enemy]) {
      if (!f.rig.root.visible) continue;
      const headCenter = this.getMenuAnchorPos(f, 'head');
      const bodyCenter = this.getMenuAnchorPos(f, 'body');
      const dHead = ray.distanceToPoint(headCenter);
      const dBody = ray.distanceToPoint(bodyCenter);
      // 头部与躯干按最近距离公平竞争，避免胸口/肩部被宽头球抢判成摸头
      if (dHead < 0.48 && dHead <= dBody + 0.04 && (!best || dHead < best.dist)) {
        best = { fighter: f, zone: 'head', dist: dHead };
      } else if (dBody < 0.46 && (!best || dBody < best.dist)) {
        best = { fighter: f, zone: 'body', dist: dBody };
      }
    }
    return best ? { fighter: best.fighter, zone: best.zone } : null;
  }

  private handleMenuPointerMove = (e: PointerEvent): void => {
    if (this.menuRenderSuspended) return;
    if (this.phase !== 'menu') {
      this.menuPointerActive = false;
      this.canvas.style.cursor = '';
      return;
    }
    const ndc = this.pointerToCanvasNdc(e);
    if (!ndc) return;
    this.menuPointerNdc.copy(ndc);
    this.menuPointerActive = true;
    const interactive = this.menuView === 'home' || this.menuView === 'select';
    this.canvas.style.cursor = interactive && this.hitTestMenuCharacter(this.menuPointerNdc) ? 'pointer' : '';
  };

  private handleMenuPointerDown = (e: PointerEvent): void => {
    if (this.menuRenderSuspended) return;
    if (this.phase !== 'menu' || !this.fighters) return;
    if (this.menuView !== 'title' && this.menuView !== 'home' && this.menuView !== 'select') return;
    if (this.menuInteractCooldown > 0) return;

    const ndc = this.pointerToCanvasNdc(e);
    if (!ndc) return;
    this.menuPointerNdc.copy(ndc);
    this.menuPointerActive = true;

    const best = this.hitTestMenuCharacter(ndc);
    if (!best) return;
    this.sound.unlock();
    this.sound.playUI();
    this.menuInteractCooldown = 0.25;
    this.menuSkitTimer = 8.5;

    const target = best.fighter;
    const other = target === this.player ? this.enemy : this.player;
    const patPos = this.getMenuAnchorPos(target, best.zone === 'head' ? 'head' : 'body');
    patPos.z += 0.28;

    if (best.zone === 'head') {
      target.triggerHeadPat();
      this.effects.spawnShockwaveRing(
        patPos,
        target.isClaude ? '#ff9fb4' : '#76d5ff',
        0.06,
        1.15,
        0.28,
        true
      );
      const headLines = target.isGemini
        ? ['喵呜～猫耳很敏感的啦！', '再揉的话，星星就要发光咯！', '哼哼，双色瞳好看吗？']
        : target.isGpt ? ['月亮也在看你呢。', '小心龙角，别扎到手。'] : target.isClaude
        ? ['欸、摸头的话推理速度会变慢的…！', '哼嗯…暖洋洋的，不算讨厌。', '头发会被弄乱啦！再、再摸一下也可以。']
        : ['唔哇！鲸鱼耳鳍不能乱揉啦～', '嘿嘿，再摸下去就要交饭团税咯！', '好舒服…今天算力满满！'];
      const text = headLines[Math.floor(Math.random() * headLines.length)];
      this.setMenuBubble(target.profile.id, text, 'blush', 2.8);
      if (other !== target) {
        other.triggerExpression('happy', 1.4);
        this.setMenuBubble(
          other.profile.id,
          other.isClaude ? '（笑）感情真好呢。' : '我也想要摸头～',
          'chat',
          2.0
        );
      }
    } else {
      const eatRoll = target.isDeepSeek && target.ricePersonaEnabled && Math.random() < 0.6;
      target.triggerPoke(eatRoll);
      this.effects.spawnShockwaveRing(patPos, target.getThemeColors().outer, 0.1, 1.5, 0.24, true);
      if (eatRoll) {
        const eatLines = ['啊呜啊呜…热腾腾的白米饭最棒了！', '干饭补充 Token，随时能开战！', '嗯嗯，一口饭团满血复活！'];
        this.setMenuBubble(target.profile.id, eatLines[Math.floor(Math.random() * eatLines.length)], 'eat', 2.6);
      } else {
        const bodyLines = target.isGemini
          ? ['喵～尾巴可不能乱拽哦！', '氢氦氖碳四阶共振，随时开战！', '星芒折射已校准完毕♪']
          : target.isGpt ? ['翅膀已经热好身了！', '再打三拳，就能听见星星的回声。'] : target.isClaude
          ? ['呜哇！别突然戳我呀～', '准备好了！随时可以开始推演对决！', '要来一局还是看看招式图鉴？']
          : ['呀！痒痒的啦！', '要开打了嘛？鲸影冲刺已就绪！', '别戳裙摆上的小鲸鱼徽章啦～'];
        this.setMenuBubble(
          target.profile.id,
          bodyLines[Math.floor(Math.random() * bodyLines.length)],
          Math.random() < 0.5 ? 'surprised' : 'happy',
          2.4
        );
      }
    }
  };

  private get acceptsPlayerInput(): boolean {
    return !this.paused && this.mode !== 'ai_vs_ai' &&
      (this.phase === 'fight' || this.phase === 'intro' || this.phase === 'clash');
  }

  /** 取消输入时不派发松键攻击，也不把按住的时间或连按窗口带入下一段战斗。 */
  private resetBattleInput(): void {
    this.keys.clear();
    this.virtualMove = { forward: 0, right: 0, up: 0 };
    this.virtualHolds = { dash: false, charge: false, guard: false, attack: false, blast: false };
    this.dashLatch = false;
    this.lastDashTapAt = this.lastTransformTapAt = 0;
    this.lastBlastDownAt = this.lastGuardDownAt = 0;
    this.lightDownAt = this.heavyDownAt = this.blastDownAt = 0;
    this.lightChargeFired = this.lightImmediateAttack = false;
    if (this.fighters && this.player) this.player.queuedLight = false;
    this.blastChargeFired = this.suppressBlastRelease = false;
    this.clearQueuedActions();
    for (const key of Object.keys(this.inputBuffers) as (keyof typeof this.inputBuffers)[]) {
      this.inputBuffers[key] = null;
    }
  }

  public setPaused(p: boolean): void {
    this.paused = p;
    if (p) {
      this.resetBattleInput();
      // 清空攻击键后不能让蓄力状态在恢复首帧被判定为主动松手。
      if (this.fighters && this.mode !== 'ai_vs_ai') {
        this.player.lightCharging = this.player.dashSmashCharging = false;
        this.player.lightChargeTime = this.player.dashSmashChargeTime = 0;
      }
      this.sound.stopCharge();
      this.sound.stopBeam();
      this.sound.stopAmbient();
    }
    this.emitHud();
  }

  public setVirtualMove(forward: number, right: number, up?: number): void {
    if (!this.acceptsPlayerInput) return;
    this.virtualMove.forward = forward;
    this.virtualMove.right = right;
    if (up !== undefined) this.virtualMove.up = up;
  }

  public setVirtualUp(up: number): void {
    if (!this.acceptsPlayerInput) return;
    this.virtualMove.up = up;
  }

  /** 统一读取当前合并后的垂直/前后方向（键盘 + 手机摇杆，阈值 0.25 容错更跟手） */
  private getComboDirection(): { upHeld: boolean; downHeld: boolean } {
    const kbUp = this.keys.has('KeyW') || this.keys.has('ArrowUp');
    const kbDown = this.keys.has('KeyS') || this.keys.has('ArrowDown');
    const upHeld = kbUp || this.virtualMove.forward > 0.25;
    const downHeld = kbDown || this.virtualMove.forward < -0.25;
    return { upHeld, downHeld };
  }

  /** 判断此刻是否在聚气 O / 防御 U / 气弹 I 按住状态（同时兼容键盘 + 手机触控） */
  private isChargeHeldNow(): boolean {
    return this.keys.has(this.keyBindings.charge) || this.virtualHolds.charge;
  }

  private isGuardHeldNow(): boolean {
    return this.keys.has(this.keyBindings.guard) || this.virtualHolds.guard;
  }

  private isBlastHeldNow(): boolean {
    return this.keys.has(this.keyBindings.ki) || this.virtualHolds.blast;
  }

  /** 触发 O+I / I+O（含 ↑ / ↓ 方向）必杀技与终极奥义 */
  private fireBlastCombo(): void {
    const { upHeld, downHeld } = this.getComboDirection();
    this.queued.skillSlot = downHeld ? 'ultimate' : upHeld ? 'blast2_b' : 'blast2_a';
    this.queued.blastPressed = false;
    this.queued.blastReleased = false;
    this.suppressBlastRelease = true;
    this.blastDownAt = 0;
  }

  /** 触发 O+U / U+O（含 ↑ / ↓ 方向）战术技与变身 */
  private fireGuardCombo(now: number): void {
    const { upHeld, downHeld } = this.getComboDirection();
    if (downHeld) {
      this.queueTransform(now);
    } else {
      this.queued.skillSlot = upHeld ? 'blast1_b' : 'blast1_a';
    }
    this.queued.guardPressed = false;
  }

  public setVirtualHold(btn: 'dash' | 'charge' | 'guard' | 'attack', held: boolean): void {
    if (!this.acceptsPlayerInput) return;
    this.sound.unlock();
    if (this.phase === 'clash' && held && btn === 'charge') {
      this.registerClashMash();
      return;
    }
    const now = performance.now();
    this.virtualHolds[btn] = held;
    if (held) {
      if (btn === 'dash') {
        this.triggerDashTap(now);
      } else if (btn === 'charge') {
        // 手机端支持先按 I 再按 O（I+O），以及先按 U 再按 O（U+O）！
        if (this.isBlastHeldNow() || now - this.lastBlastDownAt <= 280) {
          this.fireBlastCombo();
          return;
        }
        if (this.isGuardHeldNow() || now - this.lastGuardDownAt <= 220) {
          this.fireGuardCombo(now);
          return;
        }
      } else if (btn === 'guard') {
        this.lastGuardDownAt = now;
        // 手机端支持按住 O 再按 U（O+U / ↑+O+U / ↓+O+U）
        if (this.isChargeHeldNow()) {
          this.fireGuardCombo(now);
          return;
        }
        if (this.isBlastHeldNow()) {
          this.queued.perception = true;
          this.suppressBlastRelease = true;
          return;
        }
        this.queued.guardPressed = true;
      } else if (btn === 'attack') {
        this.onLightDown(now);
      }
    } else if (btn === 'attack' && this.lightDownAt > 0) {
      this.onLightUp(now - this.lightDownAt);
    }
  }

  /** 统一的轻/重击按下处理：站立/冲刺起手先判点按还是长按蓄力，绝不先挥出一记轻拳！ */
  private onLightDown(now: number): void {
    this.lightDownAt = now;
    this.lightChargeFired = false;
    this.lightImmediateAttack = false;
    if (this.phase === 'fight' && this.fighters) {
      const p = this.player;
      const inChase = p.vanishChaseWindow > 0 && p.vanishChaseDelay <= 0;
      const inCombo = p.state === 'attack';
      // 冲刺/爆冲不再强制秒出，先走长按/点按分流：点按(<165ms)出 Dash_J / Burst Smash，长按(≥150ms)边冲刺边蓄重拳！
      if (inChase || inCombo) {
        this.queued.attack = true;
        this.lightImmediateAttack = true;
      }
    } else {
      this.queued.attack = true;
      this.lightImmediateAttack = true;
    }
  }

  /** 统一的轻/重击松开处理：短按(<150ms)立即出轻击；长按蓄力中松手按真实蓄力值释放重击！ */
  private onLightUp(holdMs: number): void {
    this.lightDownAt = 0;
    if (this.lightChargeFired) {
      this.lightChargeFired = false;
      this.lightImmediateAttack = false;
      return;
    }
    const playerCharging = this.fighters ? (this.player.lightCharging || this.player.dashSmashCharging) : false;
    if (!this.lightImmediateAttack && !playerCharging && holdMs < 165) {
      this.queued.attack = true;
    }
    this.queued.attackReleased = true;
    this.queued.attackHoldMs = holdMs;
    this.lightImmediateAttack = false;
  }

  public triggerVirtualPress(btn: 'attack' | 'heavy' | 'blast' | 'perception'): void {
    if (!this.acceptsPlayerInput) return;
    if (this.phase === 'clash') {
      this.registerClashMash();
      return;
    }
    this.sound.unlock();
    const now = performance.now();
    if (btn === 'attack') {
      this.virtualHolds.attack = true;
      this.onLightDown(now);
    }
    if (btn === 'heavy') this.queued.heavyPressed = true;
      if (btn === 'blast') {
        this.virtualHolds.blast = true;
        this.lastBlastDownAt = now;
        this.suppressBlastRelease = false;
        this.blastChargeFired = false;
        const inBurstBlitz =
          this.phase === 'fight' &&
          this.fighters &&
          this.player.state === 'dash' &&
          this.player.isHyperDashing &&
          (this.player.sparking || this.player.ki >= 45);
        // 爆气冲刺中按 I：优先触发爆气冲刺组合技「爆气瞬闪裂空连弹」
        if (inBurstBlitz) {
          this.suppressBlastRelease = true;
          this.blastDownAt = 0;
          this.queued.blastPressed = true;
          return;
        }
      // 手机端支持按住 O 再按 I（O+I / ↑+O+I / ↓+O+I）！
      if (this.isChargeHeldNow()) {
        this.fireBlastCombo();
        return;
      }
      if (this.isGuardHeldNow()) {
        this.queued.perception = true;
        this.suppressBlastRelease = true;
        return;
      }
      this.blastDownAt = now;
      this.queued.blastPressed = true;
    }
    if (btn === 'perception') this.queued.perception = true;
  }

  public triggerVirtualRelease(btn: 'attack' | 'heavy' | 'blast', holdMs: number): void {
    if (!this.acceptsPlayerInput || (btn !== 'heavy' && !this.virtualHolds[btn])) return;
    if (btn === 'attack') {
      this.virtualHolds.attack = false;
      if (this.lightDownAt > 0) {
        this.onLightUp(holdMs);
      } else {
        this.lightChargeFired = false;
        this.lightImmediateAttack = false;
      }
    } else if (btn === 'heavy') {
      this.queued.heavyReleased = true;
      this.queued.heavyHoldMs = holdMs;
    } else {
      this.virtualHolds.blast = false;
      this.blastDownAt = 0;
      if (this.suppressBlastRelease || this.blastChargeFired) {
        this.suppressBlastRelease = false;
        this.blastChargeFired = false;
        return;
      }
      this.queued.blastReleased = true;
      this.queued.blastHoldMs = holdMs;
    }
  }

  public triggerVirtualSkill(slot: SkillSlot): void {
    if (!this.acceptsPlayerInput) return;
    if (this.phase === 'clash') {
      this.registerClashMash();
      return;
    }
    this.sound.unlock();
    this.queued.skillSlot = slot;
  }

  public triggerVirtualTransform(): void {
    if (!this.acceptsPlayerInput || this.phase === 'clash') return;
    this.sound.unlock();
    this.queueTransform(performance.now());
  }

  public returnToMenu(): void {
    this.resetBattleInput();
    this.sound.unlock();
    this.sound.playUI();
    this.sound.stopCharge();
    this.sound.stopBeam();
    this.sound.stopAmbient();
    this.paused = false;
    this.clearHitstopState();
    this.camera.fov = this.baseFov;
    this.camera.updateProjectionMatrix();
    this.effects.clearAll();
    this.scheduledEvents = [];
    this.clashActive = false;
    this.playerBeam = null;
    this.enemyBeam = null;
    this.phase = 'menu';
    this.winner = null;
    this.clearBanner();
    this.subtitleTimer = 0;
    this.subtitleText = '';
    this.arena.group.visible = false;
    this.menuStageGroup.visible = true;
    this.scene.fog = new THREE.FogExp2(0xecf7ff, 0.0045);
    this.positionForMenu();
    this.emitHud();
  }

  public startBattle(): void {
    this.resetBattleInput();
    this.pendingDragonPick = null;
    this.pendingGeminiPick = null;
    if (!this.fighters) return;
    this.sound.unlock();
    this.sound.playSparkingBurst();
    this.paused = false;
    this.clearHitstopState();
    this.effects.clearAll();
    this.scheduledEvents = [];
    this.clashActive = false;
    this.clashCooldown = 0;
    this.clashPlayerBallIdx = -1;
    this.clashEnemyBallIdx = -1;
    this.playerBeam = null;
    this.enemyBeam = null;
    this.winner = null;
    this.roundTimer = 180;
    this.arena.resetDestructibles();
    this.statMaxCombo = 0;
    this.statDeflects = 0;
    this.statReflects = 0;
    this.statBuildingsDestroyed = 0;
    this.statTokensSpent = 0;
    this.statDistillReverts = 0;
    this.statGrabTechs = 0;
    this.statClashesWon = 0;
    this.koSlowMoTimer = 0;
    this.koReplayFrames = [];
    this.koReplayAccum = 0;
    this.koReplayActive = false;
    this.koReplayCursor = 0;
    this.koEndPosSnap = null;
    this.finalBattleStats = null;
    this.chaseCamTimer = 0;
    this.frameParity = 0;
    this.broadcastShot = 'wide';
    this.broadcastShotTimer = 3.8;

    const p = this.player;
    const e = this.enemy;
    this.syncFighterVisibility();
    p.isMenuShowcase = false;
    e.isMenuShowcase = false;
    p.ricePersonaEnabled = this.ricePersonaEnabled;
    e.ricePersonaEnabled = this.ricePersonaEnabled;
    p.reset(-6.5, 0.0, 4.5, Math.atan2(13, -9));
    e.reset(6.5, 0.0, -4.5, Math.atan2(-13, 9));

    if ((p.isDeepSeek || e.isDeepSeek) && this.ricePersonaEnabled) {
      const ds = p.isDeepSeek ? p : e;
      ds.riceBowlShowTimer = 1.45;
      this.showSubtitle(FIGHTER_PROFILES.deepseek.name, pickRiceLine('intro') || '开饭了，鱼片。先干饭，再干活。', '#67e7ff', 2.0);
    }

    this.phase = 'intro';
    this.phaseTimer = 1.65;
    this.clearMenuBubbles();
    this.menuStageGroup.visible = false;
    this.arena.group.visible = true;
    this.scene.fog = new THREE.FogExp2(MAP_PROFILES[this.mapId].fogColor, 0.0076);
    this.showBanner('READY?', '', p.getThemeColors().outer, 0.9);
    this.emitHud();
  }

  private get player(): Fighter {
    return this.fighters![this.playerId];
  }

  private get enemy(): Fighter {
    return this.fighters![this.enemyId];
  }

  private syncFighterVisibility(): void {
    if (!this.fighters) return;
    for (const [id, fighter] of Object.entries(this.fighters)) {
      if (id === 'dragon' && !this.dragonReady) continue;
      if (id === 'gemini' && !this.geminiReady) continue;
      fighter.rig.root.visible = id === this.playerId || id === this.enemyId;
    }
  }

  private positionForMenu(): void {
    if (!this.fighters) return;
    this.syncFighterVisibility();
    // 蔚蓝档案风海报合照：两位 Q 版萌妹并排近景面向镜头微内偏！
    this.player.reset(-1.45, 0, 0.28, 0.16);
    this.enemy.reset(1.45, 0, 0.28, -0.16);
    this.player.isMenuShowcase = true;
    this.enemy.isMenuShowcase = true;
    this.player.ricePersonaEnabled = this.ricePersonaEnabled;
    this.enemy.ricePersonaEnabled = this.ricePersonaEnabled;
    if (this.previewForms[this.playerId]) this.player.setForm(this.previewForms[this.playerId]!);
    if (this.previewForms[this.enemyId]) this.enemy.setForm(this.previewForms[this.enemyId]!);
  }

  private showSubtitle(speaker: string, text: string, color: string, duration = 2.0): void {
    this.subtitleSpeaker = speaker;
    this.subtitleText = text;
    this.subtitleColor = color;
    this.subtitleTimer = duration;
    this.subtitleKey += 1;
  }

  private showKiPopup(amount: number): void {
    if (!this.ricePersonaEnabled || amount <= 0) return;
    this.kiPopupText = DEEPSEEK_CONFIG.ricePersona.uiSkin.kiGainPopupTemplateZh.replace('{value}', String(Math.round(amount)));
    this.kiPopupTimer = 0.95;
    this.kiPopupKey += 1;
  }

  private showBanner(text: string, sub: string, color: string, duration = 1.3): void {
    this.bannerText = text;
    this.bannerSub = sub;
    this.bannerColor = color;
    this.bannerTimer = duration;
    this.bannerKey += 1;
  }

  private clearBanner(): void {
    this.bannerText = '';
    this.bannerSub = '';
    this.bannerTimer = 0;
  }

  private handleResize = (): void => {
    const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    const shortSide = Math.min(window.innerWidth, window.innerHeight);
    const rotated = isTouch && shortSide <= 540 && window.innerHeight > window.innerWidth && window.innerWidth < 600;
    document.documentElement.classList.toggle('force-landscape', rotated);
    const w = rotated ? window.innerHeight : window.innerWidth;
    const h = rotated ? window.innerWidth : window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.effects.resize(w, h);
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (this.suspendKeys || this.paused) return;
    if (this.mode === 'ai_vs_ai' && (this.phase === 'fight' || this.phase === 'intro')) {
      if (e.code === 'Tab' || e.code === 'KeyC') {
        e.preventDefault();
        if (e.repeat) return;
        const order: SpectatorCamMode[] = ['broadcast', 'follow_p1', 'follow_p2', 'overhead'];
        const next = order[(order.indexOf(this.spectatorCamMode) + 1) % order.length];
        this.setSpectatorCamMode(next);
      }
      return;
    }
    if (!this.acceptsPlayerInput) return;
    const kb = this.keyBindings;
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code) || e.code === kb.up || e.code === kb.down) {
      e.preventDefault();
    }
    this.sound.unlock();
    if (e.repeat || this.keys.has(e.code)) return;
    this.keys.add(e.code);
    const now = performance.now();

    if (this.phase === 'clash') {
      if (e.code === kb.light || e.code === kb.ki || e.code === kb.charge) {
        this.registerClashMash();
      }
      return;
    }

    const chargeHeld = this.isChargeHeldNow();
    const guardHeld = this.isGuardHeldNow();

    if (e.code === kb.ki) {
      this.lastBlastDownAt = now;
      this.suppressBlastRelease = false;
      const inBurstBlitz =
        this.phase === 'fight' &&
        this.fighters &&
        this.player.state === 'dash' &&
        this.player.isHyperDashing &&
        (this.player.sparking || this.player.ki >= 45);
      if (inBurstBlitz) {
        this.suppressBlastRelease = true;
        this.blastDownAt = 0;
        this.queued.blastPressed = true;
        return;
      }
      if (chargeHeld) {
        this.fireBlastCombo();
        return;
      }
      if (guardHeld) {
        this.queued.perception = true;
        this.suppressBlastRelease = true;
        return;
      }
      this.blastDownAt = now;
      this.queued.blastPressed = true;
      return;
    }

    if (e.code === kb.charge) {
      // PC 端同样支持先按 I 再按 O（I+O）以及先按 U 再按 O（U+O）！
      if (this.isBlastHeldNow() || now - this.lastBlastDownAt <= 220) {
        this.fireBlastCombo();
        return;
      }
      if (guardHeld || now - this.lastGuardDownAt <= 200) {
        this.fireGuardCombo(now);
        return;
      }
      return;
    }

    if (e.code === kb.guard) {
      this.lastGuardDownAt = now;
      if (chargeHeld) {
        this.fireGuardCombo(now);
        return;
      }
      if (this.isBlastHeldNow()) {
        this.queued.perception = true;
        this.suppressBlastRelease = true;
        return;
      }
      this.queued.guardPressed = true;
      return;
    }

    if (e.code === kb.transform) {
      this.queueTransform(now);
      return;
    }

    if (e.code === kb.light) {
      this.onLightDown(now);
    }
    if (e.code === kb.dash) {
      this.triggerDashTap(now);
    }
  };

  /** 单按小冲刺（移动中点击即可锁定持续冲刺！）/ 320ms 内双击冲刺 => 向前扑抓蒸馏！ */
  private triggerDashTap(now: number): void {
    const canGrab = this.phase === 'fight' && this.fighters && this.player.state !== 'knockback';
    if (canGrab && !this.player.isBusyLocked()) {
      const kb = this.keyBindings;
      const movingNow =
        Math.hypot(this.virtualMove.forward, this.virtualMove.right) > 0.15 ||
        Math.abs(this.virtualMove.up) > 0.15 ||
        this.keys.has('KeyW') ||
        this.keys.has('KeyS') ||
        this.keys.has('KeyA') ||
        this.keys.has('KeyD') ||
        this.keys.has('ArrowUp') ||
        this.keys.has('ArrowDown') ||
        this.keys.has('ArrowLeft') ||
        this.keys.has('ArrowRight') ||
        this.keys.has(kb.up) ||
        this.keys.has(kb.down);
      if (movingNow) {
        this.dashLatch = true;
      }
    }
    if (canGrab && now - this.lastDashTapAt <= 320) {
      this.queued.grabPressed = true;
      this.lastDashTapAt = 0;
    } else {
      this.lastDashTapAt = now;
      this.queued.dashPressed = true;
    }
  }

  private queueTransform(now: number): void {
    if (this.lastTransformTapAt > 0 && now - this.lastTransformTapAt <= 300) {
      this.queued.transformAction = 'skip';
      this.lastTransformTapAt = 0;
    } else {
      this.queued.transformAction = 'next';
      this.lastTransformTapAt = now;
    }
  }

  private handleKeyUp = (e: KeyboardEvent): void => {
    if (!this.keys.delete(e.code) || !this.acceptsPlayerInput) return;
    const kb = this.keyBindings;
    const now = performance.now();
    if (e.code === kb.light && this.lightDownAt > 0) {
      this.onLightUp(now - this.lightDownAt);
    }
    if (e.code === kb.ki && this.blastDownAt > 0) {
      const holdMs = now - this.blastDownAt;
      this.blastDownAt = 0;
      if (this.suppressBlastRelease || this.blastChargeFired) {
        this.suppressBlastRelease = false;
        this.blastChargeFired = false;
      } else {
        this.queued.blastReleased = true;
        this.queued.blastHoldMs = holdMs;
      }
    }
  };

  private handleMouseDown = (e: MouseEvent): void => {
    // 屏蔽手机/触屏设备点击空白区域派发的兼容 mousedown 误触发轻击！
    if (this.isTouchDevice || !this.acceptsPlayerInput) return;
    if (this.phase !== 'fight' && this.phase !== 'clash') return;
    this.sound.unlock();
    if (this.phase === 'clash') {
      if (e.button === 0) this.registerClashMash();
      return;
    }
    if (e.button === 0) this.queued.attack = true;
    if (e.button === 2) {
      this.queued.heavyPressed = true;
      this.queued.heavyReleased = true;
      this.queued.heavyHoldMs = 0;
    }
  };

  private handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private readPlayerInput(): FighterInput {
    const kb = this.keyBindings;
    let mf = 0, mr = 0, mu = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) mf += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) mf -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) mr += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) mr -= 1;
    if (this.keys.has(kb.up)) mu += 1;
    if (this.keys.has(kb.down)) mu -= 1;

    // 合并手机端虚拟摇杆与升降
    if (Math.abs(this.virtualMove.forward) > 0.05) mf = this.virtualMove.forward;
    if (Math.abs(this.virtualMove.right) > 0.05) mr = this.virtualMove.right;
    if (Math.abs(this.virtualMove.up) > 0.05) mu = this.virtualMove.up;

    const rawDashHeld = this.keys.has(kb.dash) || this.virtualHolds.dash;
    const rawChargeHeld = this.keys.has(kb.charge) || this.virtualHolds.charge;
    const isMovingNow = Math.hypot(mf, mr) > 0.12 || Math.abs(mu) > 0.12;
    const rawGuardHeld = this.keys.has(kb.guard) || this.virtualHolds.guard;
    if (
      this.phase !== 'fight' ||
      !isMovingNow ||
      rawGuardHeld ||
      (this.fighters && this.player.isBusyLocked())
    ) {
      this.dashLatch = false;
    }
    const dashHeld = rawDashHeld || this.dashLatch;
    // O+K 同时按住时进入超高速移动（耗气龙冲），不卡在原地聚气！
    const hyperDash = rawChargeHeld && rawDashHeld;
    const chargeHeld = rawChargeHeld && !hyperDash;
    const guardHeld = rawGuardHeld && !chargeHeld;
    const attackHeld = (this.keys.has(kb.light) || this.virtualHolds.attack) && !chargeHeld && !guardHeld;

    // 多槽 160ms 输入缓冲：收集玩家提前按下的指令，真正可执行瞬间才消费弹出！
    const bufNow = performance.now();
    const bufMs = 160;
    if (this.queued.skillSlot) {
      this.inputBuffers.skill = { skillSlot: this.queued.skillSlot, expiresAt: bufNow + bufMs };
    }
    if (this.queued.attack) {
      this.inputBuffers.attack = { expiresAt: bufNow + bufMs };
    }
    if (this.queued.guardPressed) {
      this.inputBuffers.guard = { expiresAt: bufNow + bufMs };
    }
    if (this.queued.dashPressed) {
      this.inputBuffers.dash = { expiresAt: bufNow + bufMs };
    }
    if (this.queued.blastPressed) {
      this.inputBuffers.blast = { expiresAt: bufNow + bufMs };
    }
    if (this.queued.transformAction) {
      this.inputBuffers.transform = { transformAction: this.queued.transformAction, expiresAt: bufNow + bufMs };
    }

    // 过期清理
    for (const key of ['attack', 'guard', 'dash', 'blast', 'skill', 'transform'] as const) {
      const b = this.inputBuffers[key];
      if (b && b.expiresAt < bufNow) this.inputBuffers[key] = null;
    }

    if (this.fighters && this.phase === 'fight') {
      const pf = this.player;
      const idleFree = !pf.isBusyLocked() && pf.state === 'idle';
      if (this.inputBuffers.guard && !this.queued.guardPressed && (idleFree || pf.state === 'guard' || pf.state === 'hitstun' || pf.state === 'knockback' || pf.state === 'knockdown')) {
        this.queued.guardPressed = true;
        this.inputBuffers.guard = null;
      }
      if (this.inputBuffers.dash && !this.queued.dashPressed && (idleFree || pf.state === 'move' || pf.state === 'attack' || pf.state === 'heavy_attack' || pf.state === 'knockback' || pf.state === 'knockdown')) {
        this.queued.dashPressed = true;
        this.inputBuffers.dash = null;
      }
      if (this.inputBuffers.skill && !this.queued.skillSlot && (!pf.isBusyLocked() || (pf.state === 'guard' && !pf.isDeepSeek))) {
        this.queued.skillSlot = this.inputBuffers.skill.skillSlot ?? null;
        this.inputBuffers.skill = null;
      }
      if (this.inputBuffers.attack && !this.queued.attack && idleFree && pf.attackCooldown <= 0) {
        this.queued.attack = true;
        this.inputBuffers.attack = null;
      }
      if (this.inputBuffers.blast && !this.queued.blastPressed && idleFree && pf.blastCooldown <= 0) {
        this.queued.blastPressed = true;
        this.inputBuffers.blast = null;
      }
      if (this.inputBuffers.transform && !this.queued.transformAction && idleFree) {
        this.queued.transformAction = this.inputBuffers.transform.transformAction ?? null;
        this.inputBuffers.transform = null;
      }
    }

    const inp: FighterInput = {
      moveForward: mf,
      moveRight: mr,
      moveUp: mu,
      dash: dashHeld,
      dashPressed: this.queued.dashPressed,
      grabPressed: this.queued.grabPressed,
      hyperDash,
      charge: chargeHeld,
      guard: guardHeld,
      guardPressed: this.queued.guardPressed,
      attackPressed: this.queued.attack,
      attackHeld,
      attackReleased: this.queued.attackReleased,
      attackHoldMs: this.queued.attackHoldMs,
      heavyPressed: this.queued.heavyPressed,
      heavyHeld: false,
      heavyReleased: this.queued.heavyReleased,
      heavyHoldMs: this.queued.heavyHoldMs,
      blastPressed: this.queued.blastPressed,
      blastHeld: (this.keys.has(kb.ki) || this.virtualHolds.blast) && !chargeHeld && !guardHeld,
      blastReleased: this.queued.blastReleased,
      blastHoldMs: this.queued.blastHoldMs,
      perceptionPressed: this.queued.perception,
      skillSlotPressed: this.queued.skillSlot,
      transformAction: this.queued.transformAction,
    };

    this.clearQueuedActions();
    return inp;
  }

  private clearQueuedActions(): void {
    this.queued.attack = false;
    this.queued.attackReleased = false;
    this.queued.attackHoldMs = 0;
    this.queued.heavyPressed = false;
    this.queued.heavyReleased = false;
    this.queued.heavyHoldMs = 0;
    this.queued.blastPressed = false;
    this.queued.blastReleased = false;
    this.queued.blastHoldMs = 0;
    this.queued.guardPressed = false;
    this.queued.dashPressed = false;
    this.queued.grabPressed = false;
    this.queued.perception = false;
    this.queued.skillSlot = null;
    this.queued.transformAction = null;
  }

  private schedule(delay: number, ownerId: FighterId, fn: () => void): void {
    this.scheduledEvents.push({ delay, ownerId, fn });
  }

  private stepScheduledEvents(dt: number): void {
    for (let i = this.scheduledEvents.length - 1; i >= 0; i--) {
      const ev = this.scheduledEvents[i];
      const owner = this.fighters?.[ev.ownerId];
      if (owner?.state === 'ko') {
        this.scheduledEvents.splice(i, 1);
        continue;
      }
      if (
        owner &&
        (owner.state === 'time_stopped' ||
          owner.state === 'clash' ||
          owner.state === 'grabbed' ||
          (owner.freezeTimer > 0 && owner.freezeDelay <= 0))
      ) {
        continue;
      }
      ev.delay -= dt;
      if (ev.delay <= 0) {
        this.scheduledEvents.splice(i, 1);
        if (this.phase === 'fight' || this.phase === 'clash') {
          ev.fn();
        }
      }
    }
  }

  private registerClashMash(): void {
    // 前 0.35s 开场特写期不吃连打
    if (!this.acceptsPlayerInput || this.phase !== 'clash' || this.clashElapsed < 0.35) return;
    this.clashMashCount += 1;
    const eff = this.clashPlayerMashEff;
    const pTierMul = 1 + this.player.getFormTier() * 0.22;
    const eTierMul = 1 + this.enemy.getFormTier() * 0.22;
    const formAdv = THREE.MathUtils.clamp(pTierMul / eTierMul, 0.65, 1.65);
    const pow = this.clashPlayerPower / Math.max(0.5, this.clashEnemyPower);
    // 非线性阻尼位移：接近极端时越难一秒推死
    const lead = (this.clashProgress - 0.5) * 2;
    const damp = Math.max(0.35, 1 - Math.abs(lead) * 0.55);
    this.clashProgress = Math.min(0.98, this.clashProgress + 0.056 * eff * pow * formAdv * damp);
    this.shakeIntensity = Math.max(this.shakeIntensity, 0.35);
    this.sound.playHit(false);
    this.effects.setSpeedLines(0.9, this.player.getThemeColors().core);
  }

  private loop = (now: number): void => {
    this.rafId = requestAnimationFrame(this.loop);
    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    const baseDt = Math.min(0.05, Math.max(0.001, rawDt));
    const spdMul =
      GLOBAL_GAME_SPEED *
      (this.mode === 'ai_vs_ai' && (this.phase === 'fight' || this.phase === 'clash') && !this.paused
        ? this.spectatorSpeed
        : 1.0);
    const dt = Math.min(0.06, baseDt * spdMul);
    this.elapsed += dt;

    if (this.phase === 'menu' && this.menuRenderSuspended) {
      return;
    }

    if (this.fighters) {
      this.step(dt, baseDt);
    }

    this.renderer.render(this.scene, this.camera);
  };

  private step(dt: number, bgmDt = dt): void {
    this.lastFrameDt = bgmDt;
    if (this.paused && this.phase !== 'menu') {
      return;
    }

    // 顿帧 Hitstop：按真实帧时间结算（不受全局 0.8× 或观战慢放拉长），叠加受击方高频微震
    if (this.hitstop > 0) {
      const realDt = Math.min(0.05, Math.max(0.001, bgmDt));
      this.hitstop -= realDt;
      if (this.hitstopVictim && this.hitstopVibrateAmp > 0) {
        this.hitstopVibrateElapsed += realDt;
        const bodyPos = this.hitstopVictim.rig.body?.position;
        if (this.hitstop <= 0) {
          if (bodyPos) bodyPos.x = this.hitstopVictimBaseX;
          this.hitstopVictim = null;
          this.hitstopVibrateAmp = 0;
        } else if (bodyPos) {
          const sign = Math.floor(this.hitstopVibrateElapsed * 56) & 1 ? 1 : -1;
          const decay = THREE.MathUtils.clamp(this.hitstop / 0.055, 0.35, 1.0);
          bodyPos.x = this.hitstopVictimBaseX + sign * this.hitstopVibrateAmp * decay;
        }
      }
      this.updateCamera(dt);
      this.effects.update(realDt * 0.55, this.elapsed);
      return;
    }

    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) this.clearBanner();
    }
    if (this.subtitleTimer > 0) {
      this.subtitleTimer -= dt;
      if (this.subtitleTimer <= 0) this.subtitleText = '';
    }
    if (this.kiPopupTimer > 0) {
      this.kiPopupTimer -= dt;
      if (this.kiPopupTimer <= 0) this.kiPopupText = '';
    }

    const p = this.player;
    const e = this.enemy;

    this.sound.updateBgm(bgmDt, !this.paused && (this.phase === 'fight' || this.phase === 'clash'), p.sparking || e.sparking);

    this.skyDarkenTarget = p.sparking || e.sparking ? 0.55 : 0;
    if (p.sparking) this.skyTintHex = p.profile.auraOuterColor;
    else if (e.sparking) this.skyTintHex = e.profile.auraOuterColor;

    if (this.phase === 'menu') {
      p.state = 'idle';
      e.state = 'idle';
      // 选人切换/预览形态时让对应角色轻快迈前聚焦！
      if (this.menuFocusTimer > 0) this.menuFocusTimer = Math.max(0, this.menuFocusTimer - dt);
      const pTargetZ = this.menuView === 'select' && this.menuFocusId === p.profile.id && this.menuFocusTimer > 0 ? 0.85 : 0.28;
      const eTargetZ = this.menuView === 'select' && this.menuFocusId === e.profile.id && this.menuFocusTimer > 0 ? 0.85 : 0.28;
      const pTargetX = this.menuView === 'select' ? -1.25 : -1.35;
      const eTargetX = this.menuView === 'select' ? 1.25 : 1.35;
      p.pos.x = THREE.MathUtils.lerp(p.pos.x, pTargetX, Math.min(1, dt * 8));
      p.pos.z = THREE.MathUtils.lerp(p.pos.z, pTargetZ, Math.min(1, dt * 8));
      e.pos.x = THREE.MathUtils.lerp(e.pos.x, eTargetX, Math.min(1, dt * 8));
      e.pos.z = THREE.MathUtils.lerp(e.pos.z, eTargetZ, Math.min(1, dt * 8));
      p.pos.y = 0;
      e.pos.y = 0;
      p.currentGroundY = 0;
      e.currentGroundY = 0;
      p.yaw = THREE.MathUtils.lerp(p.yaw, 0.16 + Math.sin(this.elapsed * 0.9) * 0.05, Math.min(1, dt * 6));
      e.yaw = THREE.MathUtils.lerp(e.yaw, -0.16 - Math.sin(this.elapsed * 0.8 + 1.0) * 0.05, Math.min(1, dt * 6));
      p.syncVisuals(dt, this.elapsed, new THREE.Vector3(0, 0, 1));
      e.syncVisuals(dt, this.elapsed, new THREE.Vector3(0, 0, 1));
      this.updateMenuStage(dt);
      this.effects.update(dt, this.elapsed);
      this.updateMenuCamera(dt);
    } else if (this.phase === 'intro') {
      this.phaseTimer -= dt;
      p.state = 'charge';
      e.state = 'charge';
      if (p.rockTimer <= 0) {
        this.effects.spawnChargeRock(p.pos);
        p.rockTimer = 0.16;
      }
      if (e.rockTimer <= 0) {
        this.effects.spawnChargeRock(e.pos);
        e.rockTimer = 0.16;
      }
      p.syncVisuals(dt, this.elapsed, new THREE.Vector3());
      e.syncVisuals(dt, this.elapsed, new THREE.Vector3());
      this.arena.update(dt, this.elapsed, 0.35, p.profile.auraOuterColor);
      this.effects.update(dt, this.elapsed);
      this.updateCamera(dt);

      if (this.phaseTimer <= 0) {
        this.phase = 'fight';
        this.effects.spawnShockwaveRing(p.pos, p.profile.auraOuterColor, 0.6, 26, 0.45);
        this.effects.spawnShockwaveRing(e.pos, e.profile.auraOuterColor, 0.6, 26, 0.45);
        this.showBanner('FIGHT!', '', '#ffd85b', 0.8);
        this.callbacks.onFlash('#ffffff', 0.35);
        this.sound.playSparkingBurst();
      }
    } else if (this.phase === 'fight') {
      if (!this.unlimitedTime) {
        this.roundTimer = Math.max(0, this.roundTimer - dt);
      }
      const isSpectate = this.mode === 'ai_vs_ai';
      const pAiTier: GameMode = isSpectate ? this.aiVsAiP1Tier : this.mode;
      const eAiTier: GameMode = isSpectate ? this.aiVsAiP2Tier : this.mode;
      const pAiPers: AiPersonality = isSpectate ? this.aiVsAiP1Personality : this.aiPersonality;
      const eAiPers: AiPersonality = isSpectate ? this.aiVsAiP2Personality : this.aiPersonality;
      const pInput = isSpectate
        ? this.playerAi.computeInput(
            p,
            e,
            dt,
            pAiTier,
            'aggressive',
            this.effects.projectiles,
            this.arena.destructibles,
            this.arena.pickups,
            pAiPers
          )
        : this.readPlayerInput();
      const eInput = this.ai.computeInput(
        e,
        p,
        dt,
        eAiTier,
        this.trainingSandbox.aiPreset,
        this.effects.projectiles,
        this.arena.destructibles,
        this.arena.pickups,
        eAiPers
      );

      this.stepScheduledEvents(dt);
      this.updateLockOnSystem(p, e, dt);
      p.tradePending = null;
      e.tradePending = null;
      this.frameParity = (this.frameParity + 1) & 1;
      if (this.frameParity === 0) {
        this.updateFighter(p, e, pInput, dt, true);
        this.updateFighter(e, p, eInput, dt, false);
      } else {
        this.updateFighter(e, p, eInput, dt, false);
        this.updateFighter(p, e, pInput, dt, true);
      }
      this.resolveMeleeTrades(p, e);
      this.sound.updateAmbient(dt, p.sparking || e.sparking, !this.unlimitedTime && this.roundTimer > 0 && this.roundTimer <= 30);

      // 练习模式自动缓慢回血 + 沙盒开关
      if (this.mode === 'training') {
        if (
          e.hp > 0 && e.hp < e.profile.maxHp && e.state !== 'ko' &&
          e.state !== 'hitstun' && e.state !== 'knockback' && e.state !== 'knockdown' && e.state !== 'guard_broken'
        ) {
          e.hp = Math.min(e.profile.maxHp, e.hp + dt * 110);
        }
        if (this.trainingSandbox.infiniteSparking && !p.sparking) {
          p.sparking = true;
          p.sparkingGauge = 100;
          p.ki = p.maxKi;
        }
      }

      // 双方防穿模分离 & 对拼冷却
      this.clashCooldown = Math.max(0, this.clashCooldown - dt);
      this.resolveBodySeparation(p, e);
      // 双方同时爆气冲刺 / O+K 超高速冲刺 / 肉身突进技能正面相撞 => 触发高速连打！
      if (this.checkRushClash(p, e)) {
        return;
      }
      // 捡取废墟掉落的黄金 Token / 气力 / 大碗米饭
      this.updatePickups(p, e);
      // 先结算必杀光束吞噬敌方气弹与对波判定，再结算剩余气弹（绝不让迎面小气弹抢先打碎光线！）
      this.updateBeams(dt);
      if (!this.clashActive && this.phase === 'fight') {
        this.updateProjectilesCollision(dt);
      }

      // 气弹反击、光束牵引、投技和推挤都可能改写位置。最后统一校正，避免重复撞墙伤害。
      this.resolveWallPair(p, e);
      if (p.comboCount > this.statMaxCombo) this.statMaxCombo = p.comboCount;
      this.statBuildingsDestroyed = this.arena.destroyedCount;
      this.chaseCamTimer = Math.max(0, this.chaseCamTimer - dt);

      p.syncVisuals(dt, this.elapsed, e.pos.clone().sub(p.pos));
      e.syncVisuals(dt, this.elapsed, p.pos.clone().sub(e.pos));

      // 记录末尾 ~3.1s 的轻量姿态帧供 KO 慢放回放使用（仅内存约十几 KB）
      this.koReplayAccum += dt;
      if (this.koReplayAccum >= 0.033) {
        this.koReplayAccum = 0;
        this.koReplayFrames.push({
          pPos: p.pos.clone(),
          pYaw: p.yaw,
          pState: p.state,
          pStrike: p.rushStrike && { ...p.rushStrike },
          pLight: p.state === 'attack' ? { step: p.comboStep, phase: attackPhase(p), range: p.lightContactRange } : undefined,
          ePos: e.pos.clone(),
          eYaw: e.yaw,
          eState: e.state,
          eStrike: e.rushStrike && { ...e.rushStrike },
          eLight: e.state === 'attack' ? { step: e.comboStep, phase: attackPhase(e), range: e.lightContactRange } : undefined,
        });
        if (this.koReplayFrames.length > 95) {
          this.koReplayFrames.shift();
        }
      }

      // 天空变暗反馈
      if (p.state === 'super_charge' || p.state === 'ult_charge' || p.state === 'super_fire' || p.state === 'ult_fire' || p.state === 'transform') {
        this.skyDarkenTarget = 0.78;
        this.skyTintHex = p.getThemeColors().outer;
      } else if (e.state === 'super_charge' || e.state === 'ult_charge' || e.state === 'super_fire' || e.state === 'ult_fire' || e.state === 'transform') {
        this.skyDarkenTarget = 0.78;
        this.skyTintHex = e.getThemeColors().outer;
      }

      this.arena.update(dt, this.elapsed, this.skyDarkenTarget, this.skyTintHex);
      this.effects.update(dt, this.elapsed);
      this.updateCamera(dt);

      // 判定胜负（无限时间模式下仅 KO 决胜）
      if (p.hp <= 0 || e.hp <= 0 || (!this.unlimitedTime && this.roundTimer <= 0)) {
        this.finishBattle();
      }
    } else if (this.phase === 'clash') {
      this.stepClash(dt);
    } else if (this.phase === 'ko') {
      this.phaseTimer -= dt;
      if (this.koReplayActive && this.koReplayFrames.length >= 2) {
        // 0.35x 慢放重播最后 3 秒终结瞬间！
        this.koReplayCursor += (dt * 0.35) / 0.033;
        const maxIdx = this.koReplayFrames.length - 1;
        const idx = Math.min(maxIdx, Math.floor(this.koReplayCursor));
        const nextIdx = Math.min(maxIdx, idx + 1);
        const alpha = Math.min(1, this.koReplayCursor - idx);
        const a = this.koReplayFrames[idx];
        const b = this.koReplayFrames[nextIdx];
        const lerpYaw = (y0: number, y1: number, t: number) => {
          let d = y1 - y0;
          while (d > Math.PI) d -= Math.PI * 2;
          while (d < -Math.PI) d += Math.PI * 2;
          return y0 + d * t;
        };
        p.pos.lerpVectors(a.pPos, b.pPos, alpha);
        e.pos.lerpVectors(a.ePos, b.ePos, alpha);
        p.yaw = lerpYaw(a.pYaw, b.pYaw, alpha);
        e.yaw = lerpYaw(a.eYaw, b.eYaw, alpha);
        p.state = a.pState;
        e.state = a.eState;
        p.rushStrike = a.pStrike;
        e.rushStrike = a.eStrike;
        this.resolveWalls(p);
        this.resolveWalls(e);
        p.syncVisuals(dt * 0.35, this.elapsed, e.pos.clone().sub(p.pos), replayLight(a.pLight, b.pLight, alpha));
        e.syncVisuals(dt * 0.35, this.elapsed, p.pos.clone().sub(e.pos), replayLight(a.eLight, b.eLight, alpha));
        this.arena.update(dt * 0.35, this.elapsed, 0.35, this.winner ? FIGHTER_PROFILES[this.winner].auraOuterColor : '#ff9922');
        this.effects.update(dt * 0.35, this.elapsed);
        this.updateCamera(dt);
        if (this.koReplayCursor >= maxIdx) {
          this.koReplayActive = false;
          p.rushStrike = null;
          e.rushStrike = null;
          if (this.koEndPosSnap) {
            p.pos.copy(this.koEndPosSnap.pPos);
            p.yaw = this.koEndPosSnap.pYaw;
            e.pos.copy(this.koEndPosSnap.ePos);
            e.yaw = this.koEndPosSnap.eYaw;
          }
          if (this.winner === p.profile.id) {
            p.state = 'win';
            e.state = 'ko';
          } else {
            e.state = 'win';
            p.state = 'ko';
          }
          this.emitHud();
        }
      } else {
        // 终结击杀前 2.0 秒电影感慢动作演进！
        const scale =
          this.koSlowMoTimer > 0
            ? THREE.MathUtils.lerp(0.22, 0.85, 1 - this.koSlowMoTimer / 2.0)
            : 1.0;
        if (this.koSlowMoTimer > 0) {
          this.koSlowMoTimer = Math.max(0, this.koSlowMoTimer - dt);
        }
        const simDt = dt * scale;
        p.updateTimers(simDt);
        e.updateTimers(simDt);
        // 获胜方立即高阻尼刹停并在低空平稳落地，彻底杜绝胜利后惯性漂移！
        for (const f of [p, e]) {
          if (f.state === 'win') {
            const brake = Math.max(0, 1 - simDt * 18);
            f.vel.x *= brake;
            f.vel.z *= brake;
            if (Math.abs(f.vel.x) < 0.08) f.vel.x = 0;
            if (Math.abs(f.vel.z) < 0.08) f.vel.z = 0;
            const gY = this.arena.getGroundHeight(f.pos.x, f.pos.z);
            if (f.pos.y - gY < 1.2) {
              f.pos.y = THREE.MathUtils.lerp(f.pos.y, gY, Math.min(1, simDt * 10));
              f.vel.y = 0;
            } else {
              f.vel.y *= brake;
            }
          }
        }
        this.applyPhysics(p, simDt);
        this.applyPhysics(e, simDt);
        p.syncVisuals(simDt, this.elapsed, new THREE.Vector3());
        e.syncVisuals(simDt, this.elapsed, new THREE.Vector3());
        this.arena.update(simDt, this.elapsed, 0.3, this.winner ? FIGHTER_PROFILES[this.winner].auraOuterColor : '#ff9922');
        this.effects.update(simDt * 0.75, this.elapsed);
        this.updateCamera(dt);
        if (this.koEndPosSnap && this.koSlowMoTimer <= 0.05) {
          this.koEndPosSnap.pPos.copy(p.pos);
          this.koEndPosSnap.pYaw = p.yaw;
          this.koEndPosSnap.ePos.copy(e.pos);
          this.koEndPosSnap.eYaw = e.yaw;
        }
      }
    }

    this.hudTimer += dt;
    if (this.hudTimer >= 0.016) {
      this.hudTimer = 0;
      this.emitHud();
    }
  }

  private createSkillHost(): SkillRuntimeHost {
    return {
      effects: this.effects,
      sound: this.sound,
      isPlayer: (f) => f === this.player,
      setBeamRef: (isPlayer, beam) => {
        if (isPlayer) this.playerBeam = beam;
        else this.enemyBeam = beam;
      },
      showBanner: (text, sub, color, dur) => this.showBanner(text, sub, color, dur),
      showSubtitle: (speaker, text, color, dur) => this.showSubtitle(speaker, text, color, dur),
      showKiPopup: (amt) => this.showKiPopup(amt),
      flash: (c, o) => this.callbacks.onFlash(c, o),
      shake: (a) => {
        this.shakeIntensity = Math.max(this.shakeIntensity, a);
      },
      setHitstop: (s) => {
        this.triggerHitstop(s, { fovPunchDeg: s >= 0.08 ? 2.2 : 0 });
      },
      schedule: (d, ownerId, fn) => this.schedule(d, ownerId, fn),
      tryDodgeOrCounter: (att, def, cat, isUlt) => this.tryDodgeOrCounter(att, def, cat, isUlt),
    };
  }

  /** 统一处理：季语·残影、fable 25% 叙事护甲、sonnet 韵律感知、fable 故事改写、DeepSeek 潮汐壁垒/因果回响、识破弹反！ */
  private tryDodgeOrCounter(
    attacker: Fighter,
    defender: Fighter,
    category: 'melee' | 'rush_super' | 'ki_blast' | 'beam' | 'energy_ball' | 'barrage' | 'aoe_burst',
    isUltimate = false
  ): boolean {
    if (defender.state === 'ko' || defender.state === 'time_stopped' || defender.invulnTimer > 0) return false;
    const defColors = defender.getThemeColors();

    // 0A) DeepSeek 因果回响（R 阶 1.5s 反制窗口：瞬移敌后 + 130 固定伤！）
    if (defender.causalCounterTimer > 0 && !isUltimate) {
      defender.causalCounterTimer = 0;
      const fromPos = defender.pos.clone();
      const behind = attacker.forward.clone().multiplyScalar(-2.6);
      defender.pos.copy(attacker.pos).add(behind);
      defender.faceTowards(attacker.pos, 1);
      defender.state = 'idle';
      this.triggerVanishBlinkFX(defender, fromPos, defender.pos, '#ffe6a6', '#b994ff');
      const push = attacker.pos.clone().sub(defender.pos).setY(0).normalize().multiplyScalar(26);
      const res = attacker.takeDamage(130, 0.85, push, { guardable: false, isHeavyOrSkill: true, isSkill: true });
      defender.registerHitDealt(res.dealt, 'skill');
      this.sound.playHit(true);
      this.effects.spawnShockwaveRing(attacker.chestPos, '#ffe6a6', 0.6, 30, 0.38, true);
      this.callbacks.onFlash('#e6dcff', 0.5);
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.72);
      this.showBanner('因果回响!', '你的出招已被提前算出！', '#b994ff', 1.15);
      if (defender.ricePersonaEnabled) {
        this.showSubtitle(FIGHTER_PROFILES.deepseek.name, DEEPSEEK_CONFIG.ricePersona.uiSkin.counterPopupZh, '#b994ff', 1.6);
      }
      return true;
    }

    // 0B) DeepSeek 潮汐壁垒·声纳伞（Pro 阶护盾吸收并反击！）
    if (defender.tidalBarrierCharges > 0 && defender.tidalBarrierTimer > 0 && !isUltimate && (category === 'melee' || category === 'ki_blast' || category === 'barrage')) {
      defender.tidalBarrierCharges -= 1;
      if (defender.tidalBarrierCharges <= 0) defender.tidalBarrierTimer = 0;
      this.sound.playVanish();
      this.effects.spawnDomeBurst(defender.chestPos, 3.0, '#2f84e8', 0.32);
      this.effects.spawnShockwaveRing(defender.chestPos, '#8be8ff', 0.5, 22, 0.3, true);
      if (defender.pos.distanceTo(attacker.pos) <= 5.5) {
        const push = attacker.pos.clone().sub(defender.pos).setY(0).normalize().multiplyScalar(16);
        const res = attacker.takeDamage(28, 0.42, push, { guardable: false, isSkill: true });
        defender.registerHitDealt(res.dealt, 'skill');
      }
      this.showBanner('潮汐壁垒!', `声纳伞吸收冲击 (${defender.tidalBarrierCharges} 剩余)`, '#67e7ff', 0.85);
      return true;
    }

    // 1) fable 故事改写（4f 全类型反制，除终极奥义外含光束与能量球！）
    if (defender.counterType === 'fable_retcon' && defender.counterTimer > 0 && !isUltimate) {
      defender.counterType = 'none';
      defender.counterTimer = 0;
      defender.addBlastStock(1);
      const fromPos = defender.pos.clone();
      const behind = attacker.forward.clone().multiplyScalar(-2.8);
      defender.pos.copy(attacker.pos).add(behind);
      defender.faceTowards(attacker.pos, 1);
      defender.state = 'idle';
      this.triggerVanishBlinkFX(defender, fromPos, defender.pos, '#9ff3ff', '#b9a8ff');
      attacker.markedTimer = 10.0;
      const push = attacker.pos.clone().sub(defender.pos).setY(0).normalize().multiplyScalar(22);
      const res = attacker.takeDamage(60 * defender.getProration(true), 0.75, push, { guardable: false, isHeavyOrSkill: true, isSkill: true });
      defender.registerHitDealt(res.dealt, 'skill');
      this.sound.playHit(true);
      this.effects.spawnShockwaveRing(attacker.chestPos, '#b9a8ff', 0.6, 28, 0.35, true);
      this.callbacks.onFlash('#d8ccff', 0.45);
      this.showBanner('故事改写!', `反制成功 · 返还${defender.tokenUnit} + 标记`, '#9ff3ff', 1.1);
      return true;
    }

    // 2) sonnet 韵律感知（仅近战 / 突进乱舞）
    if (defender.counterType === 'sonnet_sense' && defender.counterTimer > 0 && (category === 'melee' || category === 'rush_super')) {
      defender.counterType = 'none';
      defender.counterTimer = 0;
      const fromPos = defender.pos.clone();
      const behind = attacker.forward.clone().multiplyScalar(-2.6);
      defender.pos.copy(attacker.pos).add(behind);
      defender.faceTowards(attacker.pos, 1);
      defender.state = 'idle';
      this.triggerVanishBlinkFX(defender, fromPos, defender.pos, '#fff2b0', '#ffc93c');
      const push = attacker.pos.clone().sub(defender.pos).setY(0).normalize().multiplyScalar(28).add(new THREE.Vector3(0, 6, 0));
      const res = attacker.takeDamage(40 * defender.getProration(true), 0.75, push, { guardable: false, isHeavyOrSkill: true, isSkill: true });
      defender.registerHitDealt(res.dealt, 'skill');
      defender.vanishChaseWindow = 0.5;
      defender.vanishChaseCount = 0;
      this.triggerHitstop(0.09, { victim: attacker, vibrateAmp: 0.12, fovPunchDeg: 2.2 });
      this.sound.playHit(true);
      this.effects.spawnShockwaveRing(attacker.chestPos, '#ffc93c', 0.6, 26, 0.32, true);
      this.showBanner('韵律感知!', '瞬移反击！', '#ffc93c', 1.0);
      return true;
    }

    // 3) 识破弹反 Perception (U + I)：技能弹幕与巨型能量球不可被弹反！
    if (defender.state === 'perception' && defender.perceptionTimer > 0 && !isUltimate) {
      const formDef = defender.getFormDef();
      const deflects = formDef?.basics.defense.perception.deflects ?? ['melee', 'ki_blast', 'barrage'];
      if (deflects.includes(category) && category !== 'barrage' && category !== 'energy_ball') {
        defender.perceptionTimer = 0;
        defender.state = 'idle';
        if (category === 'melee' || category === 'rush_super') {
          const behind = attacker.forward.clone().multiplyScalar(-2.8);
          defender.pos.copy(attacker.pos).add(behind);
          defender.faceTowards(attacker.pos, 1);
          attacker.state = 'hitstun';
          attacker.stateTimer = 0.45;
          this.sound.playVanish();
          this.showBanner('识破弹反!', '瞬间绕背！', defColors.core, 0.85);
        } else {
          // 气弹反弹回去！
          const dir = attacker.chestPos.clone().sub(defender.chestPos).normalize();
          this.effects.spawnKiBlast(defender.profile.id, defender.chestPos.clone().addScaledVector(dir, 1.3), dir, defColors.outer, defColors.core, 28, {
            speed: 55,
            homingDegPerSec: 52,
            causesHitstun: true,
          });
          this.sound.playGuard();
          this.showBanner('气弹弹反!', '原路奉还！', defColors.core, 0.85);
        }
        this.effects.spawnShockwaveRing(defender.chestPos, defColors.core, 0.5, 22, 0.28, true);
        return true;
      }
    }

    // 4) haiku 季语·残影自动闪避（最多 5 次，每次扣 15 Ki）
    if (defender.autoDodgeCharges > 0 && defender.autoDodgeTimer > 0 && !isUltimate && defender.ki >= 15) {
      defender.autoDodgeCharges -= 1;
      defender.addKi(-15);
      for (let i = 0; i < 3; i++) {
        this.effects.spawnAfterimage(defender.rig.ghostGeometry, defender.pos, defender.yaw, '#ff9a52', 0.32 + i * 0.06);
      }
      const side = new THREE.Vector3(Math.cos(defender.yaw), 0, -Math.sin(defender.yaw)).multiplyScalar(Math.random() < 0.5 ? 2.5 : -2.5);
      defender.pos.add(side);
      defender.faceTowards(attacker.pos, 1);
      this.sound.playVanish();
      this.effects.spawnShockwaveRing(defender.chestPos, '#ffbe8a', 0.4, 18, 0.25, true);
      return true;
    }

    // 5) fable 被动「叙事护甲」25% 自动残影闪避（3s 冷却）
    if (defender.formId === 'fable' && defender.fableAutoDodgeCooldown <= 0 && !isUltimate && Math.random() < 0.25) {
      defender.fableAutoDodgeCooldown = 3.0;
      const fromPos = defender.pos.clone();
      const side = new THREE.Vector3(Math.cos(defender.yaw), 0, -Math.sin(defender.yaw)).multiplyScalar(Math.random() < 0.5 ? 2.6 : -2.6);
      defender.pos.add(side);
      defender.faceTowards(attacker.pos, 1);
      this.triggerVanishBlinkFX(defender, fromPos, defender.pos, '#e8e0ff', '#b9a8ff');
      this.showBanner('叙事护甲', '自动残影回避！', '#b9a8ff', 0.7);
      return true;
    }

    // 5.5) 受击瞬闪：被大招/必杀技/突进乱舞/光束/能量球击中的一瞬间精准按防御 U（200ms 窗口）
    //      直接快速消失并瞬移至攻击者侧后方攻击范围附近！
    const isSuperHit =
      isUltimate ||
      category === 'beam' ||
      category === 'energy_ball' ||
      category === 'rush_super' ||
      category === 'aoe_burst' ||
      category === 'barrage';
    if (
      isSuperHit &&
      defender.guardPerfectTimer > 0 &&
      defender.vanishCooldown <= 0 &&
      defender.state !== 'clash' &&
      (defender.sparking || defender.ki >= 45)
    ) {
      defender.guardPerfectTimer = 0;
      defender.vanishCooldown = 0.65;
      defender.invulnTimer = Math.max(defender.invulnTimer, 0.5);
      if (defender.sparking) {
        defender.sparkingGauge = Math.max(0, defender.sparkingGauge - 10);
        if (defender.sparkingGauge <= 0) defender.sparking = false;
      } else {
        defender.addKi(-45);
      }
      const fromPos = defender.pos.clone();
      const backDir = attacker.forward.clone().multiplyScalar(-1).setY(0);
      if (backDir.lengthSq() < 0.01) backDir.set(0, 0, -1);
      else backDir.normalize();
      const side = new THREE.Vector3(-backDir.z, 0, backDir.x).multiplyScalar(Math.random() < 0.5 ? 1.15 : -1.15);
      defender.pos.copy(attacker.pos).addScaledVector(backDir, 3.05).add(side);
      defender.pos.y = Math.max(this.arena.getGroundHeight(defender.pos.x, defender.pos.z), attacker.pos.y + 0.1);
      defender.faceTowards(attacker.pos, 1);
      defender.vel.set(0, 0, 0);
      defender.state = 'idle';
      this.triggerVanishBlinkFX(defender, fromPos, defender.pos, defColors.core, defColors.outer);
      this.hitstop = Math.max(this.hitstop, 0.06);
      this.callbacks.onFlash('#f0fbff', 0.28);
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.36);
      this.showBanner('Z-VANISH!', '', defColors.core, 0.72);
      return true;
    }

    return false;
  }

  private updateFighter(self: Fighter, foe: Fighter, inp: FighterInput, dt: number, isPlayer: boolean): void {
    const isHuman = isPlayer && this.mode !== 'ai_vs_ai';
    const infTok = isPlayer && this.mode === 'training' && this.trainingSandbox.infiniteTokens;
    const infSp = isPlayer && this.mode === 'training' && this.trainingSandbox.infiniteSparking;
    const transformInput = inp.transformAction && !self.isBusyLocked() && self.freezeTimer <= 0
      ? inp.transformAction : null;
    const timerRes = self.updateTimers(dt, infTok, infSp, transformInput);
    if (timerRes.autoRevertTo) {
      const targetName = self.isClaude
        ? CLAUDE_MOVESET.forms[timerRes.autoRevertTo as 'haiku' | 'sonnet' | 'opus' | 'fable']?.nameZh ?? timerRes.autoRevertTo
        : timerRes.autoRevertTo.toUpperCase();
      this.showBanner(`${self.profile.name} 退回 ${targetName}`, timerRes.reason, '#ffd466', 1.35);
      this.sound.playUI();
    }

    const stats = self.getEffectiveStats();
    const colors = self.getThemeColors();

    // 同帧先处理进攻方时，终结击的击飞速度留到顿帧结束后再积分。
    if (this.hitstop > 0 && this.hitstopVictim === self && foe.rushStrike?.finisher && self.state === 'knockback') return;

    // 默认非蓄气状态关闭蓄气音
    if (isPlayer && self.state === 'charge' && (!inp.charge || self.isBusyLocked())) {
      this.sound.stopCharge();
    }

    // 时停冻结或逐角色独立冻帧（变身冻对手 / 防反独立帧差）
    if (self.state === 'time_stopped' || (self.freezeTimer > 0 && self.freezeDelay <= 0)) {
      return;
    }

    // 按下防御键 U 瞬间开启严格 130ms 极限反弹窗（防连按惩罚：误按进入 360ms 锁死冷却！）
    if (inp.guardPressed && self.state !== 'ko' && self.state !== 'clash') {
      if (self.guardPerfectLockTimer <= 0) {
        self.guardPerfectTimer = 0.13;
        self.guardPerfectLockTimer = 0.36;
      }
    }

    // 持续 3D 跨高度肉体突进追击（一旦被打断/被抓/入硬直立刻清空，防止拖着硬直往前冲！）
    if (self.rushStrike && self.state !== 'rush_cinematic') self.rushStrike = null;
    if (self.activeRush) {
      if (
        self.state === 'ko' ||
        self.state === 'hitstun' ||
        self.state === 'gut_stun' ||
        self.state === 'knockback' ||
        self.state === 'knockdown' ||
        self.state === 'guard_broken' ||
        self.state === 'ki_exhausted' ||
        self.state === 'grabbed' ||
        self.state === 'clash'
      ) {
        self.activeRush = null;
      } else {
        this.stepActiveRush(self, foe, dt);
        this.applyPhysics(self, dt);
        return;
      }
    }
    if (self.rushStrike) {
      this.stepRushStrikes(self, foe, dt);
      this.applyPhysics(self, dt);
      return;
    }

    // 空中受身（Recovery）：被击飞后半段点按 K 或 U 翻滚稳姿（不弹提示词，纯净动作+音效！）
    if (self.state === 'knockback' && self.stateTimer <= 0.45 && (inp.dashPressed || inp.guardPressed) && self.ki >= 10) {
      self.state = 'recovery';
      self.stateTimer = 0.24;
      self.invulnTimer = Math.max(self.invulnTimer, 0.28);
      self.vel.multiplyScalar(0.18).add(new THREE.Vector3(0, 4.5, 0));
      self.addKi(-10);
      this.sound.playVanish();
      this.effects.spawnShockwaveRing(self.chestPos, colors.core, 0.35, 16, 0.22, true);
      this.applyPhysics(self, dt);
      return;
    }

    // 互拼瞬移反击（Z-Vanish 对踢）：被对方追击踢飞瞬间卡点按 U（耗 1 格气）反瞬移踢回去！
    if (
      inp.guardPressed &&
      self.state === 'knockback' &&
      self.stateTimer > 0.4 &&
      foe.vanishChaseCount > 0 &&
      (self.ki >= 100 || self.sparking)
    ) {
      if (self.sparking) self.sparkingGauge = Math.max(0, self.sparkingGauge - 20);
      else self.addKi(-100);
      foe.vanishChaseWindow = 0;
      foe.vanishChaseDelay = 0;
      this.performVanishChase(self, foe, 0, 0);
      return;
    }

    // Z-Counter 瞬移反击（仅在受击硬直刚发生/前半段或 Z 窗有效，耗 45 Token！）
    if (
      inp.guardPressed &&
      (self.zCounterWindow > 0 || (self.state === 'hitstun' && self.stateTimer >= 0.14) || (self.state === 'knockback' && self.stateTimer >= 0.42)) &&
      self.vanishCooldown <= 0 &&
      self.state !== 'ko' &&
      self.state !== 'clash'
    ) {
      const baseCost = Math.max(45, self.getFormDef()?.basics.defense.zCounter.kiCost ?? 45);
      const cost = self.formId === 'haiku' ? Math.round(baseCost * 0.8) : baseCost;
      if (self.ki >= cost || self.sparking) {
        if (!self.sparking) self.addKi(-cost);
        else self.sparkingGauge = Math.max(0, self.sparkingGauge - 9);
        if (isPlayer) this.sound.stopCharge();
        this.performVanish(self, foe);
        self.zCounterChain += 1;
        return;
      }
    }

    // 防御中允许发动的特殊技能（如 opus 强音冲击 ↑+L+O）
    if (self.state === 'guard' && inp.skillSlotPressed && !self.isDeepSeek) {
      const sk = self.getSkillBySlot(inp.skillSlotPressed);
      if (sk?.requirement.usableInGuard && tryCastFormSkill(self, foe, inp.skillSlotPressed, this.createSkillHost())) {
        return;
      }
    }

    if (isHuman && self.state === 'transform' && inp.transformAction === 'skip') {
      self.trySkipPendingTransform();
      this.inputBuffers.transform = null;
    }

    // 处于硬直/必杀/变身/击飞/扑抓蒸馏状态时更新计时与物理
    if (self.isBusyLocked()) {
      if (self.state === 'grab_lunge') {
        this.stepGrabLunge(self, foe, dt);
        this.applyPhysics(self, dt);
        return;
      }
      if (self.state === 'grab_distill') {
        this.stepGrabDistill(self, foe, dt, isPlayer);
        this.applyPhysics(self, dt);
        return;
      }
      if (self.state === 'grab_throw') {
        this.stepGrabThrow(self, foe, dt);
        this.applyPhysics(self, dt);
        return;
      }
      if (self.state === 'grabbed') {
        // 被抓期间由抓取者每帧精确同步到掌心，若抓取者意外脱离则立刻恢复
        if (foe.state !== 'grab_distill' && foe.state !== 'grab_throw') {
          self.state = 'idle';
          self.stateTimer = 0;
        }
        return;
      }
      self.stateTimer -= dt;
      if (self.state === 'super_charge' || self.state === 'ult_charge' || self.state === 'transform') {
        if (self.blindTimer <= 0) self.faceTowards(foe.pos, dt * 16);
        self.vel.multiplyScalar(Math.exp(-dt * 12));
        if (self.rockTimer <= 0) {
          this.effects.spawnChargeRock(self.pos);
          self.rockTimer = 0.09;
        }
        if (self.stateTimer <= 0) {
          // 防止 FABLE_ULT_ENDING / HAIKU_ULT_COMETS / OPUS_ULT / DeepSeek 蓄力技倒计时结束后永久死锁在 ult_charge！
          self.state = 'idle';
          if (self.pendingTransformTarget) self.pendingTransformTarget = null;
        }
      } else if (self.state === 'super_fire' || self.state === 'ult_fire') {
        self.vel.multiplyScalar(Math.exp(-dt * 12));
        // sonnet 十四行光矛：发射期间可用左右方向键微调偏转！
        const activeBeam = self.activeBeamRef as ActiveBeam | null;
        if (activeBeam && self.formId === 'sonnet' && Math.abs(inp.moveRight) > 0.1) {
          activeBeam.dir.applyAxisAngle(new THREE.Vector3(0, 1, 0), -inp.moveRight * dt * 0.75).normalize();
        }
        if (self.stateTimer <= 0) {
          // 若光束还没打完终结击飞且目标在光束内，收波瞬间触发终结击飞！
          if (activeBeam && !activeBeam.finisherFired) {
            this.tryBeamFinisherKnockback(self, foe, activeBeam);
          }
          self.state = 'idle';
          this.sound.stopBeam();
          if (activeBeam) {
            this.effects.removeBeam(activeBeam);
            if (isPlayer) this.playerBeam = null;
            else this.enemyBeam = null;
          }
          self.activeBeamRef = null;
        }
      } else if (self.state === 'knockback' && self.stateTimer <= 0) {
        // 遵循真实重力：若仍在空中，保持击飞落体直到真实触地后再进入倒地！
        if (self.pos.y <= self.currentGroundY + 0.35) {
          self.state = 'knockdown';
          self.stateTimer = 0.6;
          self.vel.y = 0;
          self.vel.x *= 0.6;
          self.vel.z *= 0.6;
          this.effects.spawnShockwaveRing(new THREE.Vector3(self.pos.x, self.currentGroundY + 0.12, self.pos.z), '#ffe8ba', 0.5, 18, 0.3);
        }
      } else if (self.state === 'knockdown' && self.stateTimer <= 0) {
        self.state = 'getup';
        self.stateTimer = 0.42;
        self.invulnTimer = Math.max(self.invulnTimer, 0.46);
      } else if (self.state === 'roll_recovery' && self.stateTimer <= 0) {
        self.state = 'idle';
      } else if (self.stateTimer <= 0 && self.state !== 'ki_exhausted') {
        self.state = 'idle';
      }
      // 倒地 4 向翻滚受身：倒地中按方向+按键立即带无敌翻滚起身躲压制！
      if (
        self.state === 'knockdown' &&
        (Math.abs(inp.moveForward) > 0.25 || Math.abs(inp.moveRight) > 0.25) &&
        (inp.attackPressed || inp.dashPressed || inp.guardPressed)
      ) {
        const toFoe = foe.pos.clone().sub(self.pos).setY(0);
        if (toFoe.lengthSq() < 0.01) toFoe.set(0, 0, 1);
        else toFoe.normalize();
        const rightV = new THREE.Vector3(-toFoe.z, 0, toFoe.x);
        const rollDir = toFoe.clone().multiplyScalar(inp.moveForward).addScaledVector(rightV, inp.moveRight).normalize();
        self.state = 'roll_recovery';
        self.stateTimer = 0.28;
        self.invulnTimer = Math.max(self.invulnTimer, 0.3);
        self.vel.copy(rollDir.multiplyScalar(18));
        this.sound.playVanish();
        this.effects.spawnAfterimage(self.rig.ghostGeometry, self.pos, self.yaw, colors.outer, 0.2);
      }
      // 气竭喘息硬直：连打按键 ×4 加速回气解锁！
      if (
        self.state === 'ki_exhausted' &&
        (inp.attackPressed || inp.blastPressed || inp.guardPressed || inp.dashPressed)
      ) {
        self.addKi(28);
        self.stateTimer = Math.max(0, self.stateTimer - 0.12);
      }
      // 受击/倒地/破防/腹击狂按加速挣脱（每次按键缩短 0.08s ≈ 3~5 帧！）
      if (
        (self.state === 'hitstun' || self.state === 'gut_stun' || self.state === 'knockdown' || self.state === 'guard_broken') &&
        (inp.attackPressed || inp.blastPressed || inp.guardPressed || inp.dashPressed)
      ) {
        self.stateTimer = Math.max(0, self.stateTimer - 0.08);
      }
      // 被打入硬直或释放技能时清空普通蓄力与冲刺蓄拳状态
      self.lightCharging = false;
      self.lightChargeTime = 0;
      self.dashSmashCharging = false;
      self.dashSmashChargeTime = 0;
      this.applyPhysics(self, dt);
      return;
    }

    // 7帧全无敌残影闪侧，继承对手速度跟移！
    if (self.vanishStepTimer > 0) {
      self.invulnTimer = Math.max(self.invulnTimer, 0.06);
      self.pos.addScaledVector(foe.vel, dt * 0.55);
      if (self.blindTimer <= 0) self.faceTowards(foe.pos, dt * 20);
      if (self.afterimageTimer <= 0) {
        this.effects.spawnAfterimage(self.rig.ghostGeometry, self.pos, self.yaw, colors.core, 0.22);
        self.afterimageTimer = 0.06;
      }
      self.vel.multiplyScalar(0.86);
      if (inp.attackPressed && self.vanishStepTimer <= 0.09) {
        self.vanishStepTimer = 0;
        this.startAttack(self, foe);
        return;
      }
      this.applyPhysics(self, dt);
      return;
    }

    // 识破弹反姿态中
    if (self.state === 'perception') {
      self.stateTimer -= dt;
      self.vel.multiplyScalar(0.8);
      if (self.stateTimer <= 0) self.state = 'idle';
      this.applyPhysics(self, dt);
      return;
    }

    // 击飞后的 Z 瞬移追击窗口（阶梯气耗 100/125/150 Token；连续互踢满 4 次强制弹开回中距防拉锯！）
    if (self.vanishChaseWindow > 0 && foe.state === 'knockback') {
      if (self.vanishChaseDelay <= 0) {
        const maxChases = 4;
        if (inp.attackPressed && self.vanishChaseCount < maxChases) {
          const kiCost = 100 + self.vanishChaseCount * 25;
          if (self.sparking) {
            self.sparkingGauge = Math.max(0, self.sparkingGauge - (20 + self.vanishChaseCount * 5));
            if (self.sparkingGauge <= 0) self.sparking = false;
            this.performVanishChase(self, foe, inp.moveForward, inp.moveRight);
            return;
          } else if (self.ki >= kiCost) {
            self.addKi(-kiCost);
            this.performVanishChase(self, foe, inp.moveForward, inp.moveRight);
            return;
          }
        }
        if (inp.dashPressed) {
          const homingCost = 50;
          if (self.sparking || self.ki >= homingCost) {
            if (!self.sparking) self.addKi(-homingCost);
            const dir = foe.chestPos.clone().sub(self.chestPos).normalize();
            self.vel.copy(dir.multiplyScalar(stats.dashSpeed * 1.25));
            self.vanishChaseWindow = 0;
            self.vanishChaseDelay = 0;
            self.vanishChaseCueShown = false;
            self.state = 'dash';
            this.sound.playVanish();
            this.effects.setSpeedLines(0.9, colors.core);
          }
        }
      }
    }

    // 正在挥拳连招（支持 J1~5 -> K 派生！）
    if (self.state === 'attack') {
      self.stateTimer -= dt;
      if (self.blindTimer <= 0) self.faceTowards(foe.pos, dt * 18);

      const reach = 4.2 * stats.reachMul;
      const wasHit = self.attackHasHit;
      if (!self.attackHasHit && self.stateTimer < 0.16 && self.stateTimer > 0.02) {
        if (self.pos.distanceTo(foe.pos) < reach && this.isTargetInFrontCone(self, foe)) {
          self.attackHasHit = true;
          if (!this.tryDodgeOrCounter(self, foe, 'melee')) {
            const formDef = self.getFormDef();
            const hitIdx = Math.min(4, Math.max(0, (self.comboStep - 1) % 5));
            const hitCfg = formDef?.basics.combo[hitIdx];
            const isFinisher = self.comboStep % 5 === 0;
            const rawDmg = hitCfg ? hitCfg.damage : (isFinisher ? 34 : 16 + hitIdx * 3) * stats.attackMul;
            const finalDmg = rawDmg * (self.formId === 'sonnet' ? 1 + self.rhymeStacks * 0.04 : 1) * self.getProration(false);
            const stunSec = ((hitCfg?.hitstunMs ?? (isFinisher ? 460 : 300)) / 1000) * stats.hitstunDealtMul;
            const dir = foe.pos.clone().sub(self.pos).setY(0).normalize();
            // 普攻最后一段强力打飞拉开距离（防止连两套无限连到死），且与重击不同：绝不开启瞬移追击窗口！
            const knock = isFinisher
              ? dir.multiplyScalar(38 + (self.formId === 'opus' ? 8 : 0)).add(new THREE.Vector3(0, 8, 0))
              : null;
            const hitPos = foe.chestPos.addScaledVector(self.forward, -.22);
            hitPos.y += [-.06, .04, .10, .24, -.08][hitIdx];
            self.tradePending = {
              damage: finalDmg,
              stunSec,
              knock,
              priority: isFinisher ? 2 : 1,
              guardable: true,
              guardCrush: false,
              chipRatio: 0.2,
              isHeavy: false,
              isBurst: false,
              isFinisher,
              trigger: 'attack',
              kiGain: isFinisher ? 18 : 10,
              hitPos,
              attackerYaw: self.yaw,
              isPlayer,
            };
          }
        }
      }

      // 连段中耗气残影闪侧（U + 左右/后方向）：7 帧无敌贴侧并继承对手速度跟移，无缝续连！
      if (
        (self.attackHasHit || self.stateTimer < 0.2) &&
        inp.guardPressed &&
        (Math.abs(inp.moveRight) > 0.25 || inp.moveForward < -0.25) &&
        (self.sparking || self.ki >= 35)
      ) {
        if (self.sparking) {
          self.sparkingGauge = Math.max(0, self.sparkingGauge - 8);
          if (self.sparkingGauge <= 0) self.sparking = false;
        } else {
          self.addKi(-35);
        }
        const fromPos = self.pos.clone();
        const rightAxis = new THREE.Vector3(Math.cos(self.yaw), 0, -Math.sin(self.yaw));
        const backAxis = self.forward.clone().multiplyScalar(-1).setY(0).normalize();
        const sideDir =
          Math.abs(inp.moveRight) > 0.25
            ? rightAxis.multiplyScalar(inp.moveRight >= 0 ? 3.1 : -3.1)
            : backAxis.multiplyScalar(3.4);
        self.pos.add(sideDir);
        self.pos.y = Math.max(this.arena.getGroundHeight(self.pos.x, self.pos.z), self.pos.y);
        self.faceTowards(foe.pos, 1);
        self.vanishStepTimer = 0.22;
        self.invulnTimer = Math.max(self.invulnTimer, 0.22);
        self.state = 'idle';
        self.comboStep = 0;
        self.attackCooldown = 0.05;
        this.triggerVanishBlinkFX(self, fromPos, self.pos, colors.core, colors.outer);
        this.applyPhysics(self, dt);
        return;
      }

      // 每一段普通攻击（J1~J5）均可衔接重击：
      // - AI/派生通道：inp.heavyPressed 随时触发 J1~5_K
      // - 玩家通道（PC/手机）：在任意段普通攻击中按住 J ≥185ms 直接取消进对应段位重击！
      if ((inp.heavyPressed && (self.attackHasHit || self.stateTimer < 0.22)) || ((self.isGpt || self.isGemini) && inp.blastPressed && !inp.skillSlotPressed)) {
        const trig = `J${Math.min(5, Math.max(1, ((self.comboStep - 1) % 5) + 1))}_K` as DerivationTrigger;
        if ((self.isGpt || self.isGemini) && isHuman && inp.blastPressed) {
          this.inputBuffers.blast = null;
          this.suppressBlastRelease = !inp.blastReleased;
        }
        this.startHeavyDerivation(self, foe, trig, 0);
        return;
      }
      if (
        isHuman &&
        inp.attackHeld &&
        this.lightDownAt > 0 &&
        performance.now() - this.lightDownAt >= 220 &&
        (self.attackHasHit || self.stateTimer < 0.2)
      ) {
        // 连段中长按 J：不再强制进 0.4 半蓄重击，而是无缝切入真正可蓄满破防的蓄力态！
        self.lightCharging = true;
        self.lightChargeTime = (performance.now() - this.lightDownAt) / 1000;
        this.lightChargeRingTimer = 0;
        self.state = 'idle';
        self.vel.multiplyScalar(0.35);
        this.sound.playSuperCharge();
        this.applyPhysics(self, dt);
        return;
      }

      // 耗气冲刺取消（Dash Cancel）：命中后按 K 耗半格气(50 Ki)立即取消硬直突进延连！
      if (self.attackHasHit && inp.dashPressed && this.tryDashCancel(self, foe, inp)) {
        return;
      }

      // 预存连按，命中后留出短暂随动，挥空时更晚才能续接。
      const maxStr = self.sparking ? 8 : 5;
      const hitInString = self.comboStep > 0 && self.comboStep % maxStr === 0;
      const cancelWin = self.attackHasHit ? .125 : .10;
      // 先显示当前段的命中姿势，等顿帧和随动结束再出下一拳。
      if (inp.attackPressed && !hitInString && self.stateTimer < .18) self.queuedLight = true;
      if (self.queuedLight && self.stateTimer < cancelWin && (wasHit || !self.attackHasHit)) {
        this.startAttack(self, foe);
      } else if (self.stateTimer <= 0) {
        if (hitInString) {
          self.comboStep = 0;
          self.attackCooldown = self.sparking ? 0.42 : 0.72;
        } else {
          self.attackCooldown = Math.max(self.attackCooldown, 0.22);
        }
        self.state = 'idle';
      }
      this.applyPhysics(self, dt);
      return;
    }

    // 正在释放重击 / 连段派生
    if (self.state === 'heavy_attack') {
      self.stateTimer -= dt;
      if (self.blindTimer <= 0) self.faceTowards(foe.pos, dt * 16);
      if (!self.attackHasHit && self.stateTimer < 0.28 && self.stateTimer > 0.04) {
        if (self.pos.distanceTo(foe.pos) < 4.9 * stats.reachMul && this.isTargetInFrontCone(self, foe)) {
          self.attackHasHit = true;
          this.resolveHeavyHit(self, foe);
        }
      }
      // 重击命中后同样支持耗气冲刺取消（Dash Cancel）与直接取消进必杀技！
      if (self.attackHasHit && inp.skillSlotPressed) {
        if (!self.isDeepSeek && tryCastFormSkill(self, foe, inp.skillSlotPressed, this.createSkillHost())) return;
        if (self.isDeepSeek && tryCastDeepSeekSkill(self, foe, inp.skillSlotPressed, this.createSkillHost())) return;
      }
      if (self.attackHasHit && inp.dashPressed && this.tryDashCancel(self, foe, inp)) {
        return;
      }
      if (self.stateTimer <= 0) {
        self.comboStep = 0;
        self.attackCooldown = Math.max(self.attackCooldown, 0.22);
        self.state = 'idle';
      }
      this.applyPhysics(self, dt);
      return;
    }

    // 冲刺边飞边蓄重拳：
    // - 远距离高速 3D 追踪飞行并持续蓄力闪烁；贴身未松手时减速伴飞维持压迫，绝不硬撞穿模
    // - 仅在玩家真正松开攻击键（或气力彻底耗尽）时才挥拳释放！
    if (self.dashSmashCharging) {
      const chargeDt = dt / GLOBAL_GAME_SPEED;
      self.dashSmashChargeTime = isHuman && this.lightDownAt > 0
        ? (performance.now() - this.lightDownAt) / 1000
        : self.dashSmashChargeTime + chargeDt;
      const toFoe3D = foe.chestPos.clone().sub(self.chestPos);
      const dist3D = Math.max(0.01, toFoe3D.length());
      const gapXZ = Math.hypot(toFoe3D.x, toFoe3D.z);
      const steerScale = Math.min(1.0, gapXZ * 0.032 + 0.18);
      const desiredDir = toFoe3D.clone().divideScalar(dist3D);
      const dashSpd = stats.dashSpeed * (self.isHyperDashing || self.sparking ? 1.24 : 1.04);
      if (dist3D <= 3.6) {
        // 贴身未松手：收势悬停伴飞，保持压迫感等待玩家松手出拳！
        self.vel.lerp(foe.vel.clone().multiplyScalar(0.6), Math.min(1, dt * 12));
      } else {
        self.vel.lerp(desiredDir.multiplyScalar(dashSpd), Math.min(1, dt * (9.5 * steerScale + 4.5)));
      }
      if (self.blindTimer <= 0) self.faceTowards(foe.pos, dt * 16);
      self.state = 'dash';

      // 耗气（非爆气状态）
      if (!self.sparking) {
        self.addKi(-(self.isHyperDashing ? 16 : 7) * dt);
      }
      if (self.afterimageTimer <= 0) {
        this.effects.spawnAfterimage(self.rig.ghostGeometry, self.pos, self.yaw, self.dashSmashChargeTime >= 0.85 ? '#ffdf6b' : colors.core, 0.24);
        self.afterimageTimer = 0.065;
      }
      this.lightChargeRingTimer -= chargeDt;
      if (this.lightChargeRingTimer <= 0) {
        this.lightChargeRingTimer = 0.14;
        const full = self.dashSmashChargeTime >= 0.85;
        this.effects.spawnShockwaveRing(self.chestPos, full ? '#ff6a3c' : colors.outer, 0.35, full ? 26 : 16, 0.18, true);
        if (full && self.dashSmashChargeTime - chargeDt < 0.85) {
          this.sound.playDeflect(true);
          this.effects.spawnShockwaveRing(self.chestPos, '#ffdf6b', 0.5, 34, 0.28, true);
        }
      }
      if (isPlayer) this.effects.setSpeedLines(self.dashSmashChargeTime >= 0.85 ? 0.92 : 0.58, colors.core);

      const released = !inp.attackHeld || inp.attackReleased;
      const outOfKi = self.ki <= 0 && !self.sparking;
      if (released || outOfKi) {
        const holdMs = Math.max(inp.attackHoldMs, self.dashSmashChargeTime * 1000);
        self.dashSmashCharging = false;
        self.dashSmashChargeTime = 0;
        if (isHuman && outOfKi) {
          this.lightChargeFired = true;
          this.lightDownAt = 0;
        }
        const closeImpact = dist3D <= 4.75 * stats.reachMul;
        this.startDashSmashRelease(self, foe, holdMs, closeImpact, inp.moveForward);
        return;
      }
      this.applyPhysics(self, dt);
      return;
    }

    // 长按 J 蓄力重击（使用真实秒数推进蓄力，绝不被 0.8x 拖慢；自带霸体！）
    if (self.lightCharging && inp.attackHeld) {
      const chargeDt = dt / GLOBAL_GAME_SPEED;
      self.lightChargeTime = isHuman && this.lightDownAt > 0
        ? (performance.now() - this.lightDownAt) / 1000
        : self.lightChargeTime + chargeDt;
      this.lightChargeRingTimer -= chargeDt;
      self.vel.multiplyScalar(0.84);
      if (self.blindTimer <= 0) self.faceTowards(foe.pos, dt * 14);
      if (this.lightChargeRingTimer <= 0) {
        this.lightChargeRingTimer = 0.14;
        const full = self.lightChargeTime >= 0.85;
        this.effects.spawnShockwaveRing(
          self.chestPos,
          full ? '#ff6a3c' : colors.outer,
          0.35,
          full ? 28 : 16,
          full ? 0.22 : 0.2,
          true
        );
        if (full) {
          this.effects.spawnHitSpark(self.chestPos, '#ffdf6b', true);
          this.shakeIntensity = Math.max(this.shakeIntensity, 0.16);
        }
        if (full && self.lightChargeTime - chargeDt < 0.85) {
          this.sound.playDeflect(true);
          this.effects.spawnShockwaveRing(self.chestPos, '#ffdf6b', 0.5, 34, 0.28, true);
        }
      }
      // 蓄满 1.35s 自动爆裂释放（必定破防碎盾！）
      if (self.lightChargeTime >= 1.35) {
        const holdMs = self.lightChargeTime * 1000;
        self.lightCharging = false;
        self.lightChargeTime = 0;
        if (isHuman) {
          this.lightChargeFired = true;
          this.lightDownAt = 0;
        }
        this.startChargedLightSmash(self, foe, holdMs, inp.moveForward);
        return;
      }
      this.applyPhysics(self, dt);
      return;
    } else if (self.lightCharging && (!inp.attackHeld || inp.attackReleased)) {
      const holdMs = Math.max(inp.attackHoldMs, self.lightChargeTime * 1000);
      self.lightCharging = false;
      self.lightChargeTime = 0;
      if (holdMs >= 200) {
        this.startChargedLightSmash(self, foe, holdMs, inp.moveForward);
        return;
      }
      // 极短蓄力松手：干脆补出轻攻击，绝不吞按键！
      this.startAttack(self, foe);
      return;
    }

    // 变身键和 ↓+聚气+防御均只触发升阶。
    if (inp.transformAction) {
      const transform = self.isDeepSeek ? startDeepSeekTransformation : startTransformation;
      if (transform(self, foe, inp.transformAction, this.createSkillHost())) {
        if (isPlayer) this.inputBuffers.transform = null;
        return;
      }
    }

    // 1.5) 双击冲刺扑抓蒸馏，穿过普通防御，吸取 Token 后摔投。
    if (inp.grabPressed && self.grabCooldown <= 0) {
      this.startGrabLunge(self, foe);
      return;
    }

    // 2) 技能组合槽位（O+U / ↑+O+U / O+I / ↑+O+I / ↓+O+I）
    if (inp.skillSlotPressed) {
      const cast = self.isDeepSeek ? tryCastDeepSeekSkill : tryCastFormSkill;
      if (cast(self, foe, inp.skillSlotPressed, this.createSkillHost())) return;
    }

    // 3) 识破弹反 Perception (U + I)
    if (inp.perceptionPressed && self.ki >= 20) {
      self.addKi(-20);
      self.state = 'perception';
      const activeMs = self.getFormDef()?.basics.defense.perception.activeMs ?? 500;
      self.perceptionTimer = activeMs / 1000;
      self.stateTimer = activeMs / 1000 + 0.18;
      self.vel.multiplyScalar(0.3);
      this.sound.playUI();
      this.effects.spawnShockwaveRing(self.chestPos, colors.core, 0.35, 16, 0.3, true);
      return;
    }

    // 4) 冲刺攻击四段体系：
    //    - O+K 超高速爆冲中按 I：爆气瞬闪裂空连弹
    //    - 冲刺/爆冲中长按 J (≥150ms)：不断冲刺！进入「边飞边蓄重拳 dashSmashCharging」，靠近自动轰飞或松手挥拳！
    //    - 爆冲中点按 J (<165ms)：Burst Smash 瞬切绕背重击
    //    - 普通冲刺中点按 J：Dash_J 冲刺突袭
    if (self.state === 'dash') {
      const hyperBurstReady =
        (self.isHyperDashing || (self.sparking && inp.hyperDash)) &&
        (self.sparking || self.ki >= 35);
      const hyperBlitzReady =
        (self.isHyperDashing || (self.sparking && inp.hyperDash)) &&
        (self.sparking || self.ki >= 45);
      if (inp.blastPressed && hyperBlitzReady && self.blastCooldown <= 0) {
        this.startBurstBlitz(self, foe);
        return;
      }
      const startDashChargePlayer = isHuman && this.lightDownAt > 0 && performance.now() - this.lightDownAt >= 150;
      const startDashChargeAi = !isHuman && inp.attackHeld && self.attackCooldown <= 0;
      if (inp.attackHeld && (startDashChargePlayer || startDashChargeAi)) {
        self.dashSmashCharging = true;
        self.dashSmashChargeTime = isHuman ? (performance.now() - this.lightDownAt) / 1000 : 0;
        this.lightChargeRingTimer = 0;
        this.sound.playSuperCharge();
        this.applyPhysics(self, dt);
        return;
      }
      if (inp.heavyPressed) {
        this.startHeavyDerivation(self, foe, 'Dash_K', 0.5);
        return;
      }
      if (inp.attackPressed && hyperBurstReady) {
        this.startBurstSmash(self, foe);
        return;
      }
      if (inp.attackPressed) {
        this.startHeavyDerivation(self, foe, 'Dash_J', 0);
        return;
      }
    }

    // 5) AI/内部派生重击兼容
    if (inp.heavyReleased) {
      if (inp.heavyHoldMs >= 400) {
        const ratio = Math.min(1, (inp.heavyHoldMs - 400) / 800);
        this.startHeavyDerivation(self, foe, 'K_hold', ratio);
      } else if (inp.moveForward > 0.3) {
        this.startHeavyDerivation(self, foe, 'Up_K', 0);
      } else if (inp.moveForward < -0.3) {
        this.startHeavyDerivation(self, foe, 'Down_K', 0);
      } else {
        this.startHeavyDerivation(self, foe, 'K_tap', 0);
      }
      return;
    }

    // 6) 近战攻击 J：点按（<150ms 松手）高速轻击 / 长按 ≥150ms 直接进蓄力重击（绝不先打轻拳！）
    const startChargePlayer = isHuman && this.lightDownAt > 0 && performance.now() - this.lightDownAt >= 150;
    const startChargeAi = !isHuman && inp.attackHeld && self.attackCooldown <= 0;
    if (inp.attackHeld && (startChargePlayer || startChargeAi)) {
      self.lightCharging = true;
      self.lightChargeTime = isHuman ? (performance.now() - this.lightDownAt) / 1000 : 0;
      this.lightChargeRingTimer = 0;
      self.state = 'idle';
      this.sound.playSuperCharge();
      this.applyPhysics(self, dt);
      return;
    }
    if (inp.attackPressed && self.attackCooldown <= 0) {
      this.startAttack(self, foe);
      return;
    }

    // 7) 气功弹 I：长按蓄力上限 1.2s（蓄满自动释放！），松手释放（>=0.42s 为击飞强气弹！AI 同样展示蓄力波纹）
    if (inp.blastHeld && ((isHuman && this.blastDownAt > 0 && !this.blastChargeFired) || !isHuman)) {
      const heldMs = isHuman ? performance.now() - this.blastDownAt : inp.blastHoldMs;
      if (heldMs >= 180) {
        this.blastChargeRingTimer -= dt;
        if (this.blastChargeRingTimer <= 0) {
          this.blastChargeRingTimer = 0.16;
          this.effects.spawnShockwaveRing(
            self.chestPos,
            heldMs >= 420 ? colors.core : colors.outer,
            0.35,
            heldMs >= 1000 ? 22 : 14,
            0.18,
            true
          );
        }
      }
      if (isHuman && heldMs >= 1200 && self.blastCooldown <= 0) {
        this.blastChargeFired = true;
        this.blastDownAt = 0;
        this.fireKiBlast(self, foe, { ...inp, blastHoldMs: 1200 });
        return;
      }
    }
    if (inp.blastReleased && self.blastCooldown <= 0) {
      this.fireKiBlast(self, foe, inp);
      return;
    }

    // 8) 防御 U（按住左右摇杆/方向键 => 拍飞气功弹！）
    if (inp.guard) {
      self.state = 'guard';
      if (self.blindTimer <= 0) self.faceTowards(foe.pos, dt * 14);
      self.vel.multiplyScalar(0.75);

      const strafeSign = inp.moveRight > 0.25 ? 1 : inp.moveRight < -0.25 ? -1 : 0;
      if (strafeSign !== 0 && strafeSign !== self.guardLastStrafeSign) {
        self.guardDeflectTimer = 0.38; // 摇动左右触发 380ms 拍飞判定窗
        if (self.guardLastStrafeSign !== 0) {
          this.effects.spawnShockwaveRing(self.chestPos, colors.core, 0.28, 12, 0.16, true);
        }
      } else if (strafeSign !== 0 && self.guardDeflectTimer < 0.14) {
        self.guardDeflectTimer = 0.22;
      }
      self.guardLastStrafeSign = strafeSign;

      this.applyPhysics(self, dt);
      return;
    } else {
      self.guardLastStrafeSign = 0;
    }

    // 9) 聚气 O：集气速率与满槽进入爆气状态的读条均按 1 / GLOBAL_GAME_SPEED 还原至 0.8 倍速之前原速！
    if (inp.charge) {
      const chargeDt = dt / GLOBAL_GAME_SPEED;
      self.state = 'charge';
      self.isHyperDashing = false;
      if (self.blindTimer <= 0) self.faceTowards(foe.pos, dt * 10);
      self.vel.multiplyScalar(0.76);
      self.addKi(75 * stats.kiChargeMul * chargeDt);
      self.addTokenProgress(0.13 * chargeDt);
      if (isPlayer) {
        this.sound.startCharge();
        this.sound.updateChargePitch(self.ki / self.maxKi);
      }
      if (self.rockTimer <= 0) {
        this.effects.spawnChargeRock(self.pos);
        self.rockTimer = 0.11;
      }
      if (!self.sparking && self.ki >= self.maxKi - 1) {
        // 进入爆气状态须持有至少 1 颗算力/饭团（练习无限豁免）！
        const canSpark = infTok || infSp || self.blastStock >= 1;
        if (!canSpark) {
          self.sparkingChargeHold = 0;
          self.sparkChargeRingTimer = 0;
        } else {
          self.sparkChargeRingTimer -= chargeDt;
          if (self.sparkChargeRingTimer <= 0) {
            self.sparkChargeRingTimer = 0.16;
            this.effects.spawnShockwaveRing(self.chestPos, '#ffdf6b', 0.42, 26, 0.22, true);
          }
          self.sparkingChargeHold += chargeDt;
          if (self.sparkingChargeHold >= 1.0) {
            self.sparkingChargeHold = 0;
            self.sparkChargeRingTimer = 0;
            if (!infTok && !infSp) self.spendBlastStock(1);
            self.sparking = true;
            self.sparkingGauge = 100;
            if (isPlayer) this.sound.stopCharge();
            this.sound.playSparkingBurst();
            this.effects.spawnShockwaveRing(self.pos, colors.outer, 0.8, 36, 0.5);
            this.effects.spawnShockwaveRing(self.chestPos, colors.core, 0.8, 28, 0.4, true);
            this.effects.setSpeedLines(1.0, colors.core);
            this.callbacks.onFlash(colors.core, 0.5);
            this.shakeIntensity = Math.max(this.shakeIntensity, 0.72);
            this.showBanner('爆气！', '', colors.outer, 1.05);
          }
        }
      } else {
        self.sparkingChargeHold = 0;
        self.sparkChargeRingTimer = 0;
      }
      this.applyPhysics(self, dt);
      return;
    } else {
      self.sparkingChargeHold = 0;
      self.sparkChargeRingTimer = 0;
    }

    // 10) 自由 3D 飞翔移动 & K 小冲刺 & O+K 超高速 3D 跨高度追踪移动！
    const hasLock = self.lockedOn && self.blindTimer <= 0;
    if (hasLock) {
      self.faceTowards(foe.pos, dt * 12);
    } else if (!isHuman && Math.abs(inp.moveRight) > 0.2) {
      // 未锁定时 AI 可用左右输入自然转身搜敌
      self.yaw -= inp.moveRight * dt * 2.4;
    } else if (isHuman && Math.abs(inp.moveRight) > 0.2) {
      // 未锁定时玩家按左右方向键自由转向搜敌
      self.yaw -= inp.moveRight * dt * 2.6;
    }
    const toEnemy3D = foe.chestPos.clone().sub(self.chestPos);
    const dist3D = Math.max(0.01, toEnemy3D.length());
    const toEnemyFlat = toEnemy3D.clone().setY(0);
    if (toEnemyFlat.lengthSq() < 0.01) toEnemyFlat.set(0, 0, 1);
    else toEnemyFlat.normalize();
    const right = new THREE.Vector3(-toEnemyFlat.z, 0, toEnemyFlat.x);

    const canHyper = inp.hyperDash && (self.ki > 2 || self.sparking);
    const isSmallDash = inp.dash && !canHyper;
    const isDashing = canHyper || isSmallDash;

    // 解决"冲刺没办法跨 Z 轴（垂直高度 Y 轴）不同高度无法冲刺"，并加入绕背弧线冲刺：
    const moveDir = new THREE.Vector3();
    if (canHyper && Math.abs(inp.moveRight) > 0.35 && Math.abs(inp.moveForward) < 0.65) {
      // O+K + 左右方向 => 高速弧线绕向对手侧后方！
      const tangent = right.clone().multiplyScalar(inp.moveRight >= 0 ? 0.88 : -0.88);
      moveDir.copy(tangent).addScaledVector(toEnemyFlat, dist3D > 12 ? 0.58 : 0.25);
      moveDir.y = inp.moveUp * 0.65 + (toEnemy3D.y / dist3D) * 0.35;
    } else if (canHyper && Math.abs(inp.moveForward) < 0.1 && Math.abs(inp.moveRight) < 0.1 && Math.abs(inp.moveUp) < 0.1) {
      // 单按 O+K 直接跨高度直奔对手！
      moveDir.copy(toEnemy3D).divideScalar(dist3D);
    } else if (isDashing && inp.moveForward > 0.15 && Math.abs(inp.moveUp) < 0.1) {
      const dir3D = toEnemy3D.clone().divideScalar(dist3D);
      moveDir.addScaledVector(dir3D, inp.moveForward).addScaledVector(right, inp.moveRight * 0.8);
    } else if (isSmallDash && Math.abs(inp.moveForward) < 0.1 && Math.abs(inp.moveRight) < 0.1 && Math.abs(inp.moveUp) < 0.1) {
      // 单按 K：朝对手 3D 位置小冲刺贴近
      moveDir.copy(toEnemy3D).divideScalar(dist3D);
    } else {
      moveDir.addScaledVector(toEnemyFlat, inp.moveForward).addScaledVector(right, inp.moveRight);
      moveDir.y = inp.moveUp;
    }

    const moving = moveDir.lengthSq() > 0.01;
    if (moving) {
      moveDir.normalize();
      // 普通冲刺急转折返（夹角 >95°）每次叠加 +0.1 速度倍率（上限 ×1.5）
      if (isSmallDash) {
        if (self.dashLastMoveDir.lengthSq() > 0.1 && self.dashLastMoveDir.dot(moveDir) < -0.1) {
          self.dashTurnMul = Math.min(1.5, self.dashTurnMul + 0.1);
        }
        self.dashLastMoveDir.copy(moveDir);
      } else {
        self.dashTurnMul = Math.max(1.0, self.dashTurnMul - dt * 0.8);
        self.dashLastMoveDir.set(0, 0, 0);
      }
      const speed = canHyper
        ? stats.dashSpeed * (self.sparking ? 1.42 : 1.28)
        : isSmallDash
          ? stats.moveSpeed * 1.85 * self.dashTurnMul * (self.sparking ? 1.22 : 1)
          : stats.moveSpeed * (self.sparking ? 1.15 : 1);
      self.vel.lerp(moveDir.multiplyScalar(speed), Math.min(1, dt * (canHyper ? 13 : isSmallDash ? 11 : 9)));
      self.state = isDashing ? 'dash' : 'move';
      self.isHyperDashing = canHyper;

      if (canHyper) {
        if (!self.sparking) self.addKi(-26 * dt);
        if (self.afterimageTimer <= 0) {
          this.effects.spawnAfterimage(self.rig.ghostGeometry, self.pos, self.yaw, colors.core, 0.28);
          self.afterimageTimer = 0.055;
        }
        if (isPlayer) this.effects.setSpeedLines(0.75, colors.core);
      } else if (isSmallDash) {
        if (!self.sparking) self.addKi(-6 * dt);
        if (self.afterimageTimer <= 0) {
          this.effects.spawnAfterimage(self.rig.ghostGeometry, self.pos, self.yaw, colors.outer, 0.2);
          self.afterimageTimer = 0.11;
        }
        if (isPlayer) this.effects.setSpeedLines(0.32, colors.core);
      } else if (self.formId === 'fable' && self.afterimageTimer <= 0) {
        // fable 移动时常驻 8Hz 银紫残影
        this.effects.spawnAfterimage(self.rig.ghostGeometry, self.pos, self.yaw, '#b9a8ff', 0.28);
        self.afterimageTimer = 0.125;
      }
    } else {
      self.vel.multiplyScalar(Math.max(0, 1 - dt * 9));
      self.state = 'idle';
      self.isHyperDashing = false;
      self.addKi(4 * dt);
    }

    this.applyPhysics(self, dt);
  }

  /** 长按普通攻击 J 蓄力重击（支持方向派生 Up_K 挑飞 / Down_K 下砸；Just-Frame 满蓄突进+无敌！） */
  private startChargedLightSmash(self: Fighter, foe: Fighter, holdMs: number, moveForward = 0): void {
    const ratio = Math.min(1, Math.max(0, (holdMs - 150) / 870));
    const stats = self.getEffectiveStats();
    self.state = 'heavy_attack';
    self.isHyperDashing = false;
    self.isBurstSmash = false;
    // 打通玩家主动 Up_K（浮空挑飞）与 Down_K（下砸弹地）！
    if (moveForward > 0.35) self.activeDerivation = 'Up_K';
    else if (moveForward < -0.35) self.activeDerivation = 'Down_K';
    else self.activeDerivation = holdMs >= 520 ? 'K_hold' : 'K_tap';
    self.activeDerivationHoldRatio = ratio;
    self.activeDerivationDamage = (40 + ratio * 38) * stats.attackMul;
    self.attackDuration = self.stateTimer = 0.32;
    self.attackHasHit = false;
    self.superArmorTimer = Math.max(self.superArmorTimer, 0.34);
    if (self.blindTimer <= 0) self.faceTowards(foe.pos, 1);

    // 仅刚满蓄的黄金窗口（820~1040ms）松手触发 Just-Frame 爆发突进与无敌！
    const isJustFull = holdMs >= 820 && holdMs <= 1040;
    if (isJustFull) {
      self.dashLungeTimer = 0.14;
      self.invulnTimer = Math.max(self.invulnTimer, 0.14);
      self.vel.copy(self.forward.multiplyScalar(32));
    } else {
      self.vel.copy(self.forward.multiplyScalar(11));
    }
    this.effects.spawnAfterimage(self.rig.ghostGeometry, self.pos, self.yaw, isJustFull ? '#ffdf6b' : self.getThemeColors().core, 0.24);
    this.sound.playWhoosh(true, self === this.player ? -0.2 : 0.2, 1);
    this.sound.playDash();
  }

  /** 冲刺重击释放：支持方向派生与撞身刹停！ */
  private startDashSmashRelease(self: Fighter, foe: Fighter, holdMs: number, autoImpact: boolean, moveForward = 0): void {
    const ratio = Math.min(1, Math.max(0, (holdMs - 150) / 700));
    const isFull = holdMs >= 850;
    const stats = self.getEffectiveStats();
    self.state = 'heavy_attack';
    self.isBurstSmash = false;
    if (moveForward > 0.35) self.activeDerivation = 'Up_K';
    else if (moveForward < -0.35) self.activeDerivation = 'Down_K';
    else self.activeDerivation = isFull ? 'K_hold' : 'Dash_K';
    self.activeDerivationHoldRatio = ratio;
    self.activeDerivationDamage = (42 + ratio * 38) * stats.attackMul;
    self.attackDuration = self.stateTimer = 0.34;
    self.attackHasHit = false;
    self.superArmorTimer = Math.max(self.superArmorTimer, 0.34);
    if (self.blindTimer <= 0) self.faceTowards(foe.pos, 1);

    if (autoImpact) {
      self.vel.multiplyScalar(0.15);
      self.attackHasHit = true;
      this.resolveHeavyHit(self, foe);
    } else {
      self.dashLungeTimer = isFull ? 0.16 : 0.1;
      self.vel.copy(self.forward.multiplyScalar(self.isHyperDashing ? 34 : 28));
    }
    self.isHyperDashing = false;
    this.effects.spawnAfterimage(self.rig.ghostGeometry, self.pos, self.yaw, isFull ? '#ffdf6b' : self.getThemeColors().outer, 0.28);
    this.sound.playWhoosh(true, self === this.player ? -0.2 : 0.2, 1);
    this.sound.playDash();
  }

  /** 持续 3D 跨高度追踪的肉体突进技能 */
  private stepActiveRush(self: Fighter, foe: Fighter, dt: number): void {
    const rush = self.activeRush!;
    rush.elapsed += dt;

    // 朝目标完整 3D 胸口位置（含高度 Y 轴！）高速追击
    const toFoe = foe.pos.clone().sub(self.pos);
    const dist = toFoe.length();
    if (dist > 0.05) {
      // 低帧率下限制最后一步的长度，避免一帧跨过目标再向后猛转。
      const speed = Math.min(rush.speed, Math.max(0, dist - 1.3) / Math.max(0.001, dt));
      self.vel.copy(toFoe).multiplyScalar(speed / dist);
      self.faceTowards(foe.pos, 1 - Math.exp(-dt * 38));
    }

    if (dist > rush.hitRadius * 2 && self.afterimageTimer <= 0) {
      this.effects.spawnAfterimage(self.rig.ghostGeometry, self.pos, self.yaw, rush.colorOuter, 0.12);
      self.afterimageTimer = 0.09;
    }
    this.effects.setSpeedLines(rush.isUlt ? 0.75 : 0.52, rush.colorOuter);

    // 命中！展开多段演出连打！
    if (dist <= rush.hitRadius) {
      self.activeRush = null;
      self.vel.set(0, 0, 0);

      if (this.tryDodgeOrCounter(self, foe, 'rush_super', rush.isUlt)) {
        self.state = 'idle';
        self.stateTimer = 0;
        return;
      }

      // 首击防住且非破防 -> 攻击者弹开，防御方硬扣 100 Token（归零进气竭喘息！）
      if (foe.state === 'guard' && !rush.guardCrush) {
        this.sound.playGuard();
        this.effects.spawnShockwaveRing(foe.chestPos, '#fff5cc', 0.5, 18, 0.25, true);
        if (foe.resolveGuardHit(100, false, 2.4)) {
          this.triggerGuardBreakFx(foe.chestPos, '#9beaff', foe);
          this.showBanner('EXHAUSTED!', `${foe.profile.name} Token 耗尽气竭`, '#ff8855', 1.0);
        }
        foe.vel.addScaledVector(self.forward, 12);
        self.state = 'skill_cast';
        self.stateTimer = rush.recoverySec;
        return;
      }

      // 破防分支（如终章重锤）：触发玻璃破碎特效！
      if (foe.state === 'guard' && rush.guardCrush) {
        const res = foe.takeDamage(45, 1.15, null, { guardCrush: true, isHeavyOrSkill: true, isSkill: true, attackerYaw: self.yaw });
        self.registerHitDealt(res.dealt, 'skill');
        this.triggerGuardBreakFx(foe.chestPos, rush.colorOuter, foe);
        self.state = 'skill_cast';
        self.stateTimer = 0.35;
        return;
      }

      // 命中进演出才扣除剩余 50% 气耗！
      if (rush.pendingSparkCost && rush.pendingSparkCost > 0 && self.sparking) {
        self.sparkingGauge = Math.max(0, self.sparkingGauge - rush.pendingSparkCost);
        if (self.sparkingGauge <= 0) self.sparking = false;
      } else if (rush.pendingKiCost && rush.pendingKiCost > 0) {
        self.addKi(-rush.pendingKiCost);
      }

      // 以接敌方向为基准做步法。整套连击共享一条时间轴，顿帧、时停与慢放同步。
      const axis = toFoe.setY(0);
      if (axis.lengthSq() < 0.001) axis.copy(self.forward);
      axis.normalize();
      rush.elapsed = 0;
      self.rushStrike = { rush, axis, index: 0, phase: 0, finisher: false, nextHit: 0 };
      self.state = 'rush_cinematic';
      self.stateTimer = rush.totalHits * (rush.isDeepSeek ? 0.082 : 0.105) + 0.35;
      self.invulnTimer = Math.max(self.invulnTimer, self.stateTimer);
      foe.invulnTimer = 0;
      // 确认命中后用短暂的接触前摇收完最后一段距离，防止目标在第一拳前移出。
      foe.freezeTimer = Math.max(foe.freezeTimer, RUSH_WINDUP_SEC);
      this.stepRushStrikes(self, foe, dt);
      return;
    }

    // 超时未撞到则干净收招
    if (rush.elapsed >= rush.maxDuration) {
      self.activeRush = null;
      self.vel.multiplyScalar(0.25);
      self.state = 'skill_cast';
      self.stateTimer = Math.min(0.32, rush.recoverySec);
    }
  }

  /** 接敌后的踏步、出拳、受击与收招。phase 0 到 0.5 出拳，0.5 到 1 回收。 */
  private stepRushStrikes(self: Fighter, foe: Fighter, dt: number): void {
    const strike = self.rushStrike!;
    const { rush, axis, nextHit } = strike;
    const interval = rush.isDeepSeek ? 0.082 : 0.105;
    const last = rush.totalHits - 1;
    const finishAt = RUSH_WINDUP_SEC + last * interval + 0.08;
    rush.elapsed += dt;
    self.stateTimer -= dt;
    if (self.stateTimer <= 0 || foe.state === 'ko') {
      self.rushStrike = null;
      self.state = 'idle';
      self.vel.set(0, 0, 0);
      return;
    }
    if (nextHit > last) {
      // 终结击出手后留在原地制动，不追着已击飞的对手继续滑行。
      const recover = Math.min(1, (rush.elapsed - finishAt) / 0.24);
      strike.phase = 0.5 + 0.5 * recover;
      self.vel.copy(axis).multiplyScalar(-2 * (1 - recover) ** 2);
      return;
    }

    // 反制闪至身后或被其他攻击击飞后，停止追着空位打，不再把攻击者搬到目标身边。
    if (nextHit > 0 && foe.pos.distanceToSquared(self.pos) > 2.2 ** 2) {
      self.rushStrike = null;
      self.state = 'skill_cast';
      self.stateTimer = Math.min(0.32, rush.recoverySec);
      self.invulnTimer = Math.min(self.invulnTimer, self.stateTimer);
      self.vel.set(0, 0, 0);
      return;
    }
    const hitAt = nextHit === last ? finishAt : RUSH_WINDUP_SEC + nextHit * interval;
    const previousAt = nextHit === 0 ? 0 : RUSH_WINDUP_SEC + (nextHit - 1) * interval;
    const beat = Math.min(1, (rush.elapsed - previousAt) / (hitAt - previousAt));
    const returning = nextHit > 0 && beat < 0.42;
    strike.index = returning ? nextHit - 1 : nextHit;
    strike.finisher = strike.index === last;
    strike.phase = returning ? 0.5 + 0.5 * beat / 0.42
      : nextHit === 0 ? beat * 0.5 : 0.5 * (beat - 0.42) / 0.58;

    // 以接敌时的轴线做有限侧步，转身始终朝向目标。终结前扩大引拳距离。
    const t = Math.min(1, rush.elapsed / finishAt);
    const arc = Math.sin(Math.PI * t);
    const sway = Math.sin(2 * Math.PI * t);
    const impact = Math.sin(Math.PI * strike.phase);
    const gap = .94 + (1 - impact) * (nextHit === last ? .37 : .12);
    let angle = 0.13 * sway;
    let elevation = 0.08 * arc;
    if (self.isGpt) {
      // ChatGPT 向上切入，逐渐俯冲出掌。
      angle = 0.28 * arc;
      elevation = 0.29 * arc;
    } else if (self.isGemini) {
      // Gemini 两次交叉侧步。
      angle = 0.5 * Math.sin(4 * Math.PI * t);
      elevation = 0.17 * Math.abs(sway);
    } else if (self.isDeepSeek) {
      // DeepSeek 沿低弧线切向侧腹，后半段反向上挑。
      angle = -0.66 * arc;
      elevation = 0.10 * (1 - Math.cos(Math.PI * t));
    } else if (rush.isSonnetUlt || rush.isOpusHammer) {
      elevation = 0.38 * t ** 3;
    }
    const c = Math.cos(angle), s = Math.sin(angle);
    const dir = new THREE.Vector3(axis.x * c - axis.z * s, 0, axis.z * c + axis.x * s);
    const goal = foe.pos.clone().addScaledVector(dir, -gap);
    goal.y += elevation;
    // 只交给常规物理积分一次，保留地形和墙面碰撞。
    self.vel.subVectors(goal, self.pos).divideScalar(Math.max(0.001, dt))
      .clampLength(0, nextHit === 0 ? rush.speed : 16);
    self.faceTowards(self.pos.clone().add(dir), 1 - Math.exp(-dt * 62));
    if (rush.elapsed < hitAt) return;

    strike.nextHit++;
    const contact = foe.chestPos.addScaledVector(dir, -0.3);
    if (nextHit !== last) {
      const accent = nextHit === 0 || nextHit % 3 === 2;
      const res = foe.takeDamage(rush.totalDmg * 0.68 / last, 0.42, null,
        { guardable: false, isHeavyOrSkill: true, isSkill: true });
      self.registerHitDealt(res.dealt, 'skill');
      if (foe.state === 'hitstun') {
        // 短促后移由受击阻尼自然缓停，最后一击才进入真正的击飞。
        foe.vel.copy(dir).multiplyScalar(accent ? 3.8 : 2.2);
        foe.vel.y = self.isDeepSeek ? 0.9 : 0.25;
      }
      foe.hitFlash = Math.min(foe.hitFlash, accent ? 0.24 : 0.12);
      this.sound.playHit(accent);
      this.effects.spawnHitSpark(contact, rush.colorOuter, accent, dir);
      this.shakeIntensity = Math.max(this.shakeIntensity, accent ? 0.28 : 0.11);
      if (accent) this.triggerHitstop(nextHit === 0 ? 0.045 : 0.028, { victim: foe, vibrateAmp: 0.04 });
      return;
    }

    const knockVel = rush.isSonnetUlt
      ? new THREE.Vector3(dir.x * 16, -24, dir.z * 16)
      : new THREE.Vector3(dir.x * 34, 10, dir.z * 34);
    const res = foe.takeDamage(rush.totalDmg * 0.32, 0.95, knockVel,
      { guardable: false, isHeavyOrSkill: true, isSkill: true });
    self.registerHitDealt(res.dealt, 'skill');
    foe.hitFlash = Math.min(foe.hitFlash, 0.42);
    this.sound.playExplosion();
    this.effects.spawnHitSpark(contact, rush.colorCore, true);
    this.effects.spawnShockwaveRing(foe.chestPos, rush.colorOuter, 0.8, 34, 0.45, true);
    if (rush.isSonnetUlt) {
      this.effects.spawnLightPillar(foe.pos, 2.4, '#ffc93c', '#ffffff', 0.6);
    }
    this.callbacks.onFlash('#ffffff', 0.16);
    this.shakeIntensity = Math.max(this.shakeIntensity, 0.9);
    this.triggerHitstop(0.105, { victim: foe, vibrateAmp: 0.13, fovPunchDeg: 2.8 });
    if (rush.vanishChaseAfter) {
      self.vanishChaseDelay = 0.08;
      self.vanishChaseWindow = 1.05;
      self.vanishChaseCueShown = false;
      self.vanishChaseCount = 0;
    }
  }

  /** 触发分层顿帧（真实帧时间）+ 受击方高频微震 + FOV 瞬间推进 */
  private triggerHitstop(
    durationSec: number,
    opts?: { victim?: Fighter | null; vibrateAmp?: number; fovPunchDeg?: number }
  ): void {
    if (durationSec > 0 && durationSec >= this.hitstop) {
      if (this.hitstopVictim?.rig.body?.position) {
        this.hitstopVictim.rig.body.position.x = this.hitstopVictimBaseX;
      }
      this.hitstop = durationSec;
      if (opts?.victim?.rig.body?.position && (opts.vibrateAmp ?? 0) > 0) {
        this.hitstopVictim = opts.victim;
        this.hitstopVictimBaseX = opts.victim.rig.body.position.x;
        this.hitstopVibrateAmp = opts.vibrateAmp!;
        this.hitstopVibrateElapsed = 0;
      } else {
        this.hitstopVictim = null;
        this.hitstopVibrateAmp = 0;
      }
    }
    if ((opts?.fovPunchDeg ?? 0) > 0) {
      this.fovPunch = Math.max(-6.5, Math.min(this.fovPunch, -opts!.fovPunchDeg!));
    }
  }

  /** 清理顿帧与受击微震残留状态（开战/回大厅时调用） */
  private clearHitstopState(): void {
    if (this.hitstopVictim?.rig.body?.position) {
      this.hitstopVictim.rig.body.position.x = this.hitstopVictimBaseX;
    }
    this.hitstop = 0;
    this.hitstopVictim = null;
    this.hitstopVibrateAmp = 0;
    this.hitstopVibrateElapsed = 0;
    this.fovPunch = 0;
  }

  /** 统一的破防玻璃破碎特效 + 音效 + 重顿帧 */
  private triggerGuardBreakFx(pos: THREE.Vector3, colorHex = '#9beaff', victim: Fighter | null = null): void {
    this.sound.playGlassShatter();
    this.effects.spawnGlassShatter(pos, colorHex);
    this.callbacks.onFlash('#e6faff', 0.55);
    this.triggerHitstop(0.155, { victim, vibrateAmp: 0.175, fovPunchDeg: 4.8 });
    this.shakeIntensity = Math.max(this.shakeIntensity, 0.88);
  }

  /** 光束结束时施加一次终结击飞（确保光束全段伤害都能打满！） */
  private tryBeamFinisherKnockback(caster: Fighter, target: Fighter, beam: ActiveBeam): void {
    if (beam.finisherFired || target.state === 'ko') return;
    const toTarget = target.chestPos.clone().sub(beam.origin);
    const projLen = toTarget.dot(beam.dir);
    if (projLen > 0 && projLen <= beam.length + 3.0) {
      const closest = beam.origin.clone().addScaledVector(beam.dir, projLen);
      if (closest.distanceTo(target.chestPos) < beam.width + 2.6) {
        beam.finisherFired = true;
        const knock = beam.dir.clone().multiplyScalar(32).add(new THREE.Vector3(0, 8, 0));
        const res = target.takeDamage(beam.damagePerSec * 0.14, 0.9, knock, {
          chipRatio: 0.35,
          isHeavyOrSkill: true,
          isSkill: true,
        });
        caster.registerHitDealt(res.dealt, 'skill');
        this.effects.spawnShockwaveRing(closest, beam.color, 0.8, 34, 0.45, true);
        this.effects.spawnHitSpark(closest, '#ffffff', true);
        this.sound.playExplosion();
        this.shakeIntensity = Math.max(this.shakeIntensity, beam.isUlt ? 0.88 : 0.58);
        this.triggerHitstop(beam.isUlt ? 0.11 : 0.075, {
          victim: target,
          vibrateAmp: 0.12,
          fovPunchDeg: beam.isUlt ? 3.2 : 1.8,
        });
      }
    }
  }

  private startAttack(self: Fighter, foe: Fighter): void {
    const stats = self.getEffectiveStats();
    self.queuedLight = false;
    self.lightContactRange = 0;
    self.comboStep = self.comboStep >= 5 ? 1 : self.comboStep + 1;
    self.comboResetTimer = 0.85;
    self.state = 'attack';
    self.attackDuration = self.stateTimer = 0.26 / stats.attackSpeedMul;
    self.attackCooldown = 0.14 / stats.attackSpeedMul;
    self.attackHasHit = false;
    if (self.blindTimer <= 0) self.faceTowards(foe.pos, 1);

    const toFoe = foe.pos.clone().sub(self.pos);
    const dist = toFoe.length();
    if (dist > 2.2 && dist < 11.5) {
      toFoe.normalize();
      self.vel.copy(toFoe.multiplyScalar(Math.min(36, dist * 7.5)));
      if (dist > 6.5) {
        this.effects.spawnAfterimage(self.rig.ghostGeometry, self.pos, self.yaw, self.getThemeColors().outer, 0.24);
      }
    } else {
      self.vel.copy(self.forward.multiplyScalar(9));
    }
    this.sound.playWhoosh(self.comboStep === 5, self === this.player ? -0.18 : 0.18, 0.9);
  }

  private startHeavyDerivation(self: Fighter, foe: Fighter, trigger: DerivationTrigger, holdRatio: number): void {
    const formDef = self.getFormDef();
    const deriv = formDef?.basics.derivations.find((d) => d.trigger === trigger);
    self.state = 'heavy_attack';
    self.isHyperDashing = false;
    self.isBurstSmash = false;
    self.activeDerivation = trigger;
    self.activeDerivationHoldRatio = holdRatio;
    const stats = self.getEffectiveStats();
    self.attackDuration = self.stateTimer = trigger === 'Dash_K' ? 0.4 : 0.38;
    self.attackHasHit = false;
    if (self.blindTimer <= 0) self.faceTowards(foe.pos, 1);

    // opus 巨著之重：K 系起手自带霸体！冲刺重击 Dash_K 同样带短暂起手霸体！
    if (self.formId === 'opus' || trigger === 'Dash_K' || deriv?.tags.includes('super_armor')) {
      self.superArmorTimer = Math.max(self.superArmorTimer, 0.34);
    }
    // J4_K 瞬移背击：瞬间闪现至敌后
    if (trigger === 'J4_K') {
      const behind = foe.forward.clone().multiplyScalar(-2.4);
      self.pos.copy(foe.pos).add(behind);
      self.faceTowards(foe.pos, 1);
      this.sound.playVanish();
      this.effects.spawnAfterimage(self.rig.ghostGeometry, self.pos, self.yaw, self.getThemeColors().core, 0.3);
    } else if (trigger === 'Dash_K') {
      // 冲刺重击：保留更强冲刺惯性贴脸轰飞！
      self.vel.copy(self.forward.multiplyScalar(26));
      this.effects.spawnAfterimage(self.rig.ghostGeometry, self.pos, self.yaw, self.getThemeColors().outer, 0.28);
      this.sound.playDash();
    } else if (trigger === 'Dash_J') {
      // 冲刺轻突袭
      self.vel.copy(self.forward.multiplyScalar(20));
    } else {
      // 普通/派生重击取消自动向敌人冲刺，原地稳稳挥砸（仅保留极小前踏步）
      self.vel.copy(self.forward.multiplyScalar(3.5));
    }

    if (deriv) {
      const dmg = trigger === 'K_hold' && deriv.minDamage
        ? deriv.minDamage + (deriv.damage - deriv.minDamage) * holdRatio
        : deriv.damage;
      self.activeDerivationDamage = dmg;
    } else {
      self.activeDerivationDamage =
        trigger === 'Dash_K'
          ? 42 * stats.attackMul
          : (trigger === 'K_hold' ? 35 + holdRatio * 25 : 28) * stats.attackMul;
    }
  }

  /** 爆发冲刺重击（O+K 超高速爆冲中按 J）：瞬切绕侧后方轰出强击飞重击并开启追击窗！ */
  private startBurstSmash(self: Fighter, foe: Fighter): void {
    if (self.sparking) {
      self.sparkingGauge = Math.max(0, self.sparkingGauge - 8);
      if (self.sparkingGauge <= 0) self.sparking = false;
    } else {
      self.addKi(-35);
    }
    const stats = self.getEffectiveStats();
    const colors = self.getThemeColors();
    self.state = 'heavy_attack';
    self.isHyperDashing = false;
    self.isBurstSmash = true;
    self.activeDerivation = 'Dash_K';
    self.activeDerivationHoldRatio = 0.75;
    self.activeDerivationDamage = 44 * stats.attackMul;
    self.attackDuration = self.stateTimer = 0.36;
    self.attackHasHit = false;
    self.superArmorTimer = Math.max(self.superArmorTimer, 0.36);

    // 高速瞬切到对手侧后方（保持 2.5m 安全间距避免穿模），绕开正面普通防御！
    const fromPos = self.pos.clone();
    const backDir = foe.forward.clone().multiplyScalar(-1).setY(0);
    if (backDir.lengthSq() < 0.01) backDir.set(0, 0, -1);
    else backDir.normalize();
    const right = new THREE.Vector3(-backDir.z, 0, backDir.x);
    const sideSign = Math.random() < 0.5 ? 1 : -1;
    self.pos.copy(foe.pos).addScaledVector(backDir, 2.35).addScaledVector(right, sideSign * 0.9);
    self.pos.y = Math.max(foe.pos.y, self.pos.y);
    self.faceTowards(foe.pos, 1);
    self.vel.copy(self.forward.multiplyScalar(14));

    this.triggerVanishBlinkFX(self, fromPos, self.pos, '#ffdf6b', colors.outer);
  }

  /** 新增爆气冲刺组合技「爆气瞬闪裂空连弹」（O+K 超高速爆冲中按 I）：
   *  快速消失并瞬移至对手斜上方侧翼，连发 3 枚不可弹反强追踪爆气脉冲弹！ */
  private startBurstBlitz(self: Fighter, foe: Fighter): void {
    if (self.sparking) {
      self.sparkingGauge = Math.max(0, self.sparkingGauge - 10);
      if (self.sparkingGauge <= 0) self.sparking = false;
    } else {
      self.addKi(-45);
    }
    const stats = self.getEffectiveStats();
    const colors = self.getThemeColors();
    self.isHyperDashing = false;
    self.state = 'skill_cast';
    self.stateTimer = 0.42;
    self.blastCooldown = 0.55;
    self.invulnTimer = Math.max(self.invulnTimer, 0.28);

    const fromPos = self.pos.clone();
    const toSelf = self.pos.clone().sub(foe.pos).setY(0);
    if (toSelf.lengthSq() < 0.01) toSelf.set(1, 0, 0);
    else toSelf.normalize();
    const right = new THREE.Vector3(-toSelf.z, 0, toSelf.x);
    const sideSign = Math.random() < 0.5 ? 1 : -1;
    self.pos.copy(foe.pos).addScaledVector(toSelf, 5.2).addScaledVector(right, sideSign * 3.8);
    self.pos.y = Math.min(28, Math.max(this.arena.getGroundHeight(self.pos.x, self.pos.z) + 1.8, foe.pos.y + 2.8));
    self.faceTowards(foe.pos, 1);
    self.vel.set(0, 0, 0);

    this.triggerVanishBlinkFX(self, fromPos, self.pos, colors.core, colors.outer);
    this.showBanner('爆气瞬闪!', '裂空连弹', colors.core, 0.72);

    const perDmg = 21 * stats.attackMul * self.getProration(true);
    for (let i = 0; i < 3; i++) {
      this.schedule(0.06 + i * 0.09, self.profile.id, () => {
        if (self.hp <= 0 || foe.hp <= 0) return;
        const r = new THREE.Vector3(Math.cos(self.yaw), 0, -Math.sin(self.yaw));
        const origin = self.chestPos.clone().addScaledVector(r, (i - 1) * 0.85).addScaledVector(self.forward, 1.0);
        const dir = foe.chestPos.clone().sub(origin).normalize();
        this.effects.spawnKiBlast(self.profile.id, origin, dir, colors.outer, colors.core, perDmg, {
          speed: 62,
          radius: i === 2 ? 1.05 : 0.78,
          life: 2.5,
          homingDegPerSec: 135,
          causesHitstun: i === 2,
          perceptionDeflectable: false,
          chipRatio: 0.28,
          isSkill: true,
        });
        this.sound.playKiBlast();
      });
    }
  }

  /** 正面 ±100° 锥角判定 */
  private isTargetInFrontCone(attacker: Fighter, target: Fighter, halfAngleRad = Math.PI * 0.56): boolean {
    const toT = target.pos.clone().sub(attacker.pos).setY(0);
    if (toT.lengthSq() < 0.04) return true;
    toT.normalize();
    const fwd = attacker.forward.clone().setY(0).normalize();
    return fwd.dot(toT) >= Math.cos(halfAngleRad);
  }

  /** 双人同帧互中时按优先级裁决（平手双弹开零伤！） */
  private resolveMeleeTrades(p: Fighter, e: Fighter): void {
    const ph = p.tradePending;
    const eh = e.tradePending;
    p.tradePending = null;
    e.tradePending = null;
    if (!ph && !eh) return;

    if (ph && eh) {
      if (ph.priority === eh.priority) {
        const sep = e.pos.clone().sub(p.pos).setY(0);
        if (sep.lengthSq() < 0.01) sep.set(1, 0, 0);
        else sep.normalize();
        p.vel.copy(sep.clone().multiplyScalar(-26)).add(new THREE.Vector3(0, 5, 0));
        e.vel.copy(sep.clone().multiplyScalar(26)).add(new THREE.Vector3(0, 5, 0));
        p.state = 'idle';
        e.state = 'idle';
        p.attackCooldown = 0.22;
        e.attackCooldown = 0.22;
        const mid = p.chestPos.clone().lerp(e.chestPos, 0.5);
        this.sound.playDeflect(true);
        this.effects.spawnHitSpark(mid, '#fff6cc', true);
        this.effects.spawnShockwaveRing(mid, '#ffdf6b', 0.65, 32, 0.3, true);
        this.triggerHitstop(0.105, { fovPunchDeg: 2.8 });
        this.shakeIntensity = Math.max(this.shakeIntensity, 0.56);
        this.callbacks.onFlash('#fff8dc', 0.28);
        this.showBanner('CLASH!', '对招拼拳弹开', '#ffdf6b', 0.68);
        return;
      }
      if (ph.priority > eh.priority) this.applyMeleeTradeHit(p, e, ph);
      else this.applyMeleeTradeHit(e, p, eh);
      return;
    }

    if (ph) this.applyMeleeTradeHit(p, e, ph);
    if (eh) this.applyMeleeTradeHit(e, p, eh);
  }

  private applyMeleeTradeHit(
    self: Fighter,
    foe: Fighter,
    hit: NonNullable<Fighter['tradePending']>
  ): void {
    const colors = self.getThemeColors();
    const res = foe.takeDamage(hit.damage, hit.stunSec, hit.knock, {
      guardable: hit.guardable,
      guardCrush: hit.guardCrush,
      chipRatio: hit.chipRatio,
      isHeavyOrSkill: hit.isHeavy,
      attackerYaw: hit.attackerYaw,
      gutStun: !hit.knock && hit.isHeavy && !hit.guardCrush,
      // 各段攻向不同，不能把整套普攻击中当成连续三次同招而提前击飞。
      reactKey: hit.trigger === 'attack' ? `light:${self.comboStep}` : hit.trigger,
    });
    if (hit.trigger === 'attack') {
      // 在击飞前记录出脚距离，防止收腿时身体继续向飞走的对手前移。
      self.lightContactRange = Math.max(LIGHT_SPACING, Math.hypot(self.pos.x - foe.pos.x, self.pos.z - foe.pos.z));
    }
    // 修复 Bug：防御格挡绝不计入连击数、押韵层数与伤害衰减！
    if (!res.guarded) {
      self.registerHitDealt(res.dealt, 'melee');
    } else {
      // 逐角色独立冻帧：防御反击帧优势
      self.freezeDelay = 0.025;
      self.freezeTimer = Math.max(self.freezeTimer, 0.04);
      foe.freezeTimer = Math.max(foe.freezeTimer, 0.06);
      if (res.kiExhaustedTriggered) {
        this.triggerGuardBreakFx(foe.chestPos, '#9beaff', foe);
        this.showBanner('EXHAUSTED!', `${foe.profile.name} Token 耗尽气竭`, '#ff8855', 1.0);
      }
    }

    if (!res.guarded) {
      if (!hit.isHeavy) {
        self.addTokenProgress(0.075);
        if (res.emptyKiDevolved) {
          this.showBanner('Token 耗尽!', `${foe.profile.name} Token 见底受击，退回常态！`, '#ff8855', 1.2);
        }
      }
      if (res.isBackHit) {
        this.showBanner('BACK HIT!', '背袭破防 · 伤害 +20%', '#ffae52', 0.65);
      }
    }

    const kiGain = Math.round(hit.kiGain * (self.cotOverclockTimer > 0 ? 1.3 : 1));
    self.addKi(kiGain);
    if (hit.isPlayer && !hit.isHeavy && self.isDeepSeek && self.ricePersonaEnabled) {
      this.showKiPopup(kiGain);
    }
    foe.addKi(hit.isHeavy ? 8 : 6);
    if (!hit.isHeavy) {
      foe.zCounterWindow = (foe.getFormDef()?.basics.defense.zCounter.windowMs ?? 120) / 1000;
      if (self.formId === 'fable' && !res.guarded) {
        this.schedule(0.12, self.profile.id, () => {
          if (self.hp <= 0 || foe.hp <= 0) return;
          const echoRes = foe.takeDamage(3, 0.1, null, { guardable: false });
          self.registerHitDealt(echoRes.dealt, 'melee');
          this.effects.spawnHitSpark(foe.chestPos, '#b9a8ff', false);
        });
      }
      if (self.formId === 'sonnet' && hit.isFinisher) {
        const bDir = foe.chestPos.clone().sub(self.chestPos).normalize();
        this.effects.spawnKiBlast(self.profile.id, self.chestPos.clone().addScaledVector(bDir, 1.2), bDir, '#ffc93c', '#ffffff', 8, {
          speed: 55,
          homingDegPerSec: 58,
        });
      }
      if (res.guarded) {
        this.sound.playGuard();
        this.effects.spawnShockwaveRing(hit.hitPos, '#fff5cc', 0.4, 14, 0.2, true);
        this.triggerHitstop(0.030, { victim: foe, vibrateAmp: 0.045 });
        this.shakeIntensity = Math.max(this.shakeIntensity, 0.14);
      } else {
        this.sound.playHit(hit.isFinisher);
        foe.hitFlash = Math.min(foe.hitFlash, hit.isFinisher ? .38 : .18);
        this.effects.spawnHitSpark(hit.hitPos, colors.outer, hit.isFinisher, self.forward);
        if (hit.isFinisher) {
          this.effects.spawnShockwaveRing(hit.hitPos, colors.core, .32, 18, .18, true, .07);
          this.triggerHitstop(0.095, { victim: foe, vibrateAmp: 0.125, fovPunchDeg: 2.6 });
        } else {
          this.triggerHitstop(0.045, { victim: foe, vibrateAmp: 0.075, fovPunchDeg: 0.7 });
        }
        this.shakeIntensity = Math.max(this.shakeIntensity, hit.isFinisher ? 0.58 : 0.22);
      }
      return;
    }

    // 重击 / 爆发重击结算
    const trigger = hit.trigger as DerivationTrigger;
    const deriv = self.getFormDef()?.basics.derivations.find((d) => d.trigger === trigger);
    if (hit.isBurst && !res.guarded) {
      this.showBanner('BURST SMASH!', '爆发冲刺绕背重击', '#ffdf6b', 0.72);
      this.triggerHitstop(0.145, { victim: foe, vibrateAmp: 0.16, fovPunchDeg: 4.2 });
    }
    if (!res.guarded) {
      if (deriv?.tags.includes('mark')) foe.markedTimer = 10.0;
      if (deriv?.tags.includes('slow')) foe.slowTimer = 0.4;
      if (self.formId === 'fable' && trigger === 'J4_K') {
        this.schedule(0.5, self.profile.id, () => {
          if (self.hp <= 0 || foe.hp <= 0) return;
          const r = foe.takeDamage(10, 0.25, null, { guardable: false });
          self.registerHitDealt(r.dealt, 'melee');
          this.effects.spawnHitSpark(foe.chestPos, '#b9a8ff', true);
        });
      }
    }
    if (res.guardBroken) {
      this.triggerGuardBreakFx(foe.chestPos, '#ffbe55', foe);
      this.showBanner('MAX SMASH!', '满蓄破防 · 护盾击碎', '#ffdf6b', 0.85);
      return;
    }
    if (res.guarded) {
      const dir = foe.pos.clone().sub(self.pos).setY(0).normalize();
      foe.vel.addScaledVector(dir, 14);
      this.sound.playGuard();
      this.effects.spawnShockwaveRing(hit.hitPos, '#fff5cc', 0.55, 22, 0.28, true);
      this.triggerHitstop(0.055, { victim: foe, vibrateAmp: 0.07, fovPunchDeg: 1.0 });
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.3);
      return;
    }
    self.vanishChaseDelay = 0.08;
    self.vanishChaseWindow = 1.05;
    self.vanishChaseCueShown = false;
    self.vanishChaseCount = 0;
    self.vanishChaseFreeFirst = false;
    this.sound.playHit(true);
    this.effects.spawnHitSpark(hit.hitPos, colors.outer, true);
    this.effects.spawnShockwaveRing(hit.hitPos, colors.core, 0.62, 30, 0.32, true);
    this.triggerHitstop(0.095, { victim: foe, vibrateAmp: 0.13, fovPunchDeg: 2.8 });
    this.shakeIntensity = Math.max(this.shakeIntensity, 0.62);
  }

  private resolveHeavyHit(self: Fighter, foe: Fighter): void {
    if (this.tryDodgeOrCounter(self, foe, 'melee')) return;
    const trigger = (self.activeDerivation as DerivationTrigger) ?? 'K_tap';
    const formDef = self.getFormDef();
    const deriv = formDef?.basics.derivations.find((d) => d.trigger === trigger);
    const dmg = self.activeDerivationDamage * self.getProration(false);
    // 半蓄/常规重击依旧可防御；完全蓄满（≥0.88比例）重击碎盾破防；爆发冲刺重击绕开正面防御！
    const isBurst = self.isBurstSmash;
    self.isBurstSmash = false;
    const isFullChargedSmash = !isBurst && (trigger === 'K_hold' || trigger === 'Dash_K') && (self.activeDerivationHoldRatio ?? 0) >= 0.88;
    const guardCrush = isFullChargedSmash;

    const dir = foe.pos.clone().sub(self.pos).setY(0).normalize();
    if (dir.lengthSq() < 0.01) dir.set(0, 0, 1);
    const launchSpd = isBurst
      ? 62
      : trigger === 'Dash_K'
        ? 58
        : 52 + (self.activeDerivationHoldRatio ?? 0) * 14;
    let knock: THREE.Vector3 | null = dir.clone().multiplyScalar(launchSpd).add(new THREE.Vector3(0, isBurst ? 10 : 9, 0));
    if (!isBurst && deriv?.knockback.direction === 'up') knock = new THREE.Vector3(dir.x * 8, 22, dir.z * 8);
    else if (!isBurst && deriv?.knockback.direction === 'down') knock = new THREE.Vector3(dir.x * 9, -28, dir.z * 9);

    const priority = isBurst ? 5 : trigger === 'Dash_K' || trigger === 'K_hold' ? 4 : trigger === 'Dash_J' ? 2 : 3;
    self.tradePending = {
      damage: dmg,
      stunSec: (deriv?.hitstunMs ?? 550) / 1000,
      knock,
      priority,
      guardable: !isBurst,
      guardCrush,
      chipRatio: trigger === 'Dash_K' ? 0.38 : 0.3,
      isHeavy: true,
      isBurst,
      isFinisher: false,
      trigger,
      kiGain: 16,
      hitPos: self.chestPos.clone().lerp(foe.chestPos, 0.6),
      attackerYaw: self.yaw,
      isPlayer: self === this.player,
    };
  }

  /** 耗气冲刺取消（Dash Cancel）：消耗半格气(50 Ki)或 10 点爆气值，立即取消攻击硬直突进续连！ */
  private tryDashCancel(self: Fighter, foe: Fighter, inp: FighterInput): boolean {
    if (self.sparking) {
      self.sparkingGauge = Math.max(0, self.sparkingGauge - 10);
      if (self.sparkingGauge <= 0) self.sparking = false;
    } else if (self.ki >= 50) {
      self.addKi(-50);
    } else {
      return false;
    }
    const stats = self.getEffectiveStats();
    const colors = self.getThemeColors();
    const toEnemy = foe.chestPos.clone().sub(self.chestPos);
    const flat = toEnemy.clone().setY(0);
    if (flat.lengthSq() < 0.01) flat.copy(self.forward);
    else flat.normalize();
    const right = new THREE.Vector3(-flat.z, 0, flat.x);

    const dir = new THREE.Vector3();
    if (Math.abs(inp.moveForward) > 0.15 || Math.abs(inp.moveRight) > 0.15 || Math.abs(inp.moveUp) > 0.15) {
      dir.addScaledVector(flat, inp.moveForward).addScaledVector(right, inp.moveRight);
      dir.y = inp.moveUp * 0.7;
    } else {
      dir.copy(toEnemy);
    }
    if (dir.lengthSq() < 0.01) dir.copy(self.forward);
    dir.normalize();

    self.state = 'dash';
    self.stateTimer = 0;
    self.attackCooldown = 0.06;
    self.vel.copy(dir.multiplyScalar(stats.dashSpeed * 1.15));
    if (self.blindTimer <= 0) self.faceTowards(foe.pos, 1);
    this.sound.playDash();
    this.effects.spawnAfterimage(self.rig.ghostGeometry, self.pos, self.yaw, colors.core, 0.3);
    this.effects.spawnShockwaveRing(self.chestPos, '#7beaff', 0.4, 22, 0.24, true);
    return true;
  }

  private performVanishChase(self: Fighter, foe: Fighter, dirInput: number, sideInput = 0): void {
    const colors = self.getThemeColors();
    const fromPos = self.pos.clone();
    self.vanishChaseCount += 1;

    // 确定对手飞行方向（若对手刚撞墙速度归零，回退使用相对向量避免重合穿模）
    const flyDir = foe.vel.clone();
    if (flyDir.lengthSq() < 1.0) {
      flyDir.copy(foe.pos).sub(self.pos);
    }
    if (flyDir.lengthSq() < 0.01) {
      flyDir.copy(self.forward);
    } else {
      flyDir.normalize();
    }

    const flatFly = flyDir.clone().setY(0);
    if (flatFly.lengthSq() < 0.01) flatFly.copy(self.forward);
    else flatFly.normalize();
    const rightAxis = new THREE.Vector3(-flatFly.z, 0, flatFly.x);
    const lateral = Math.abs(sideInput) > 0.3 && Math.abs(dirInput) <= 0.45;
    const sideSign = sideInput >= 0 ? 1 : -1;

    // 按对手当前飞行速度计算提前量（0.08s 拦截点），避免高速飞离打空！
    const leadPos = foe.pos.clone().addScaledVector(foe.vel, 0.08);
    const intercept = lateral
      ? leadPos.clone().addScaledVector(rightAxis, -sideSign * 2.45)
      : leadPos.clone().addScaledVector(flyDir, 2.45);
    const ir = Math.hypot(intercept.x, intercept.z);
    if (ir > this.arena.radius - 2.5) {
      intercept.x = (intercept.x / ir) * (this.arena.radius - 2.5);
      intercept.z = (intercept.z / ir) * (this.arena.radius - 2.5);
    }
    intercept.y = Math.max(this.arena.getGroundHeight(intercept.x, intercept.z) + 0.35, Math.min(34, intercept.y));
    self.pos.copy(intercept);
    self.faceTowards(foe.pos, 1);
    self.vel.set(0, 0, 0);
    self.state = 'attack';
    self.stateTimer = 0.24;
    self.attackHasHit = true;
    this.triggerVanishBlinkFX(self, fromPos, self.pos, colors.core, colors.outer);

    const kickDir = self.pos.clone().sub(foe.pos).setY(0);
    if (kickDir.lengthSq() < 0.01) kickDir.copy(flatFly);
    else kickDir.normalize().multiplyScalar(-1);

    // 追击方向派生完整化：
    // ↑+J：高速抽飞砸楼（触发 Wall Bounce）
    // ↓+J：垂直斜下猛砸地面弹坑
    // ←/→+J：横绕背抽飞侧方建筑
    const knock =
      dirInput > 0.35
        ? kickDir.multiplyScalar(44).add(new THREE.Vector3(0, 4, 0))
        : dirInput < -0.35
          ? new THREE.Vector3(kickDir.x * 11, -38, kickDir.z * 11)
          : lateral
            ? rightAxis.multiplyScalar(sideSign * 38).addScaledVector(kickDir, 8).add(new THREE.Vector3(0, 6, 0))
            : kickDir.multiplyScalar(34).add(new THREE.Vector3(0, 6, 0));

    const dmg = 32 * self.getEffectiveStats().attackMul * self.getProration(false);
    const res = foe.takeDamage(dmg, 0.9, knock, { guardable: false, isHeavyOrSkill: true });
    self.registerHitDealt(res.dealt, 'melee');
    self.addTokenProgress(0.14);
    this.chaseCamTimer = 0.24; // 瞬移追击微拉镜特写！

    // 连续互踢达到第 4 次：触发「冲击弹开」结束追击循环回中距，避免无限拉锯耗空蓝条！
    const isImpactBreak = self.vanishChaseCount >= 4;
    if (isImpactBreak) {
      const sep = foe.pos.clone().sub(self.pos).setY(0);
      if (sep.lengthSq() < 0.01) sep.copy(flatFly);
      else sep.normalize();
      self.vel.copy(sep.clone().multiplyScalar(-18)).add(new THREE.Vector3(0, 6, 0));
      foe.vel.copy(sep.clone().multiplyScalar(28)).add(new THREE.Vector3(0, 8, 0));
      self.vanishChaseWindow = 0;
      self.vanishChaseDelay = 0;
      foe.vanishChaseWindow = 0;
      foe.vanishChaseDelay = 0;
      self.vanishChaseCount = 0;
      foe.vanishChaseCount = 0;
      this.effects.spawnShockwaveRing(foe.chestPos, '#fff5cc', 0.9, 44, 0.42, true);
      this.showBanner('IMPACT BREAK', '连追上限 · 震开回中距', '#ffd86e', 0.85);
      this.sound.playExplosion();
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.72);
    } else {
      // 重新开启下一次完美追击时间窗（飞出 0.08s 后亮起 1.05s）
      self.vanishChaseDelay = 0.08;
      self.vanishChaseWindow = 1.05;
      self.vanishChaseCueShown = false;
    }

    this.sound.playVanish();
    this.sound.playHit(true);
    this.effects.spawnHitSpark(foe.chestPos, colors.core, true);
    this.effects.spawnShockwaveRing(foe.chestPos, colors.outer, 0.6, 30, 0.32, true);
    const isChaseFinisher = isImpactBreak || dirInput < -0.35;
    if (isChaseFinisher) {
      this.triggerHitstop(0.15, { victim: foe, vibrateAmp: 0.17, fovPunchDeg: 4.6 });
    } else {
      this.triggerHitstop(0.115, { victim: foe, vibrateAmp: 0.14, fovPunchDeg: 3.2 });
    }
    this.shakeIntensity = Math.max(this.shakeIntensity, dirInput < -0.35 ? 0.78 : 0.62);
  }

  private fireKiBlast(self: Fighter, foe: Fighter, inp: FighterInput): void {
    const formDef = self.getFormDef();
    const colors = self.getThemeColors();
    // 严格限制同屏在场普通/蓄力气弹上限（常态 3 发，爆气 5 发）
    const activeOwnBlasts = this.effects.projectiles.filter(
      (pr) => pr.owner === self.profile.id && !pr.isSkill && !pr.isEnergyBall && !pr.deflected
    ).length;
    const blastLimit = self.sparking ? 5 : 3;
    if (activeOwnBlasts >= blastLimit) return;

    // 严格封顶 1.2s（1200ms），避免无限长按无上限！
    const clampedHold = Math.min(1200, Math.max(0, inp.blastHoldMs));
    const isCharged = clampedHold >= 420;
    const chargeRatio = isCharged ? Math.min(1, (clampedHold - 420) / 780) : 0;
    const isMoving = Math.abs(inp.moveForward) > 0.1 || Math.abs(inp.moveRight) > 0.1 || self.state === 'dash';
    const mode = isCharged ? 'charged' : isMoving ? 'moving' : 'tap';
    const spec = formDef?.basics.kiBlasts.find((k) => k.mode === mode);

    const kiCost = isCharged ? Math.round(32 + chargeRatio * 28) : (spec?.kiCostPerShot ?? 10);
    if (!self.sparking && self.ki < kiCost) return;
    if (self.sparking) self.sparkingGauge = Math.max(0, self.sparkingGauge - (isCharged ? 5 + chargeRatio * 4 : 1.5));
    else self.addKi(-kiCost);

    self.blastCooldown = isCharged ? 0.5 : self.sparking ? 0.14 : 0.2;
    self.state = 'blast';
    self.stateTimer = 0.18;
    if (self.blindTimer <= 0) self.faceTowards(foe.pos, 1);

    // 统一所有角色点按/移动/蓄力气弹均为单发（1 个）
    const count = 1;
    const baseDir = (!self.lockedOn || self.blindTimer > 0)
      ? self.forward.clone()
      : foe.chestPos.clone().sub(self.chestPos).normalize();
    const right = new THREE.Vector3(-baseDir.z, 0, baseDir.x).normalize();

    for (let i = 0; i < count; i++) {
      const dir = baseDir.clone().normalize();
      void right;
      const origin = self.chestPos.clone().addScaledVector(dir, 1.2);
      const dmg = isCharged ? 34 + chargeRatio * 34 + ((self.isGpt || self.isGemini) ? self.getFormTier() * 5 : 0) : Math.max(12, spec?.damagePerShot ?? 14);
      const rad = isCharged ? 0.95 + chargeRatio * 0.55 : 0.62;
      const spd = isCharged ? 52 + chargeRatio * 10 : (spec?.speed ?? 48);
      this.effects.spawnKiBlast(
        self.profile.id,
        origin,
        dir,
        colors.outer,
        colors.core,
        dmg * self.getProration(false),
        {
          speed: spd,
          radius: rad,
          homingDegPerSec: Math.min(58, spec?.homingDegPerSec ?? (isCharged ? 45 : 32)),
          pierce: spec?.pierce ?? false,
          causesHitstun: isCharged || Boolean(spec?.causesHitstun),
        }
      );
    }
    this.sound.playBlastForFighter(self.profile.id);
  }

  /** 统一瞬移快速消失并重现特效：原位残影光柱 + 新位细光闪现 + 角色纵向收缩弹回 */
  private triggerVanishBlinkFX(
    f: Fighter,
    fromPos: THREE.Vector3,
    toPos: THREE.Vector3,
    colorCore: string,
    colorOuter: string
  ): void {
    const fromChest = fromPos.clone().add(new THREE.Vector3(0, 1.5, 0));
    const toChest = toPos.clone().add(new THREE.Vector3(0, 1.5, 0));
    this.effects.spawnAfterimage(f.rig.ghostGeometry, fromPos, f.yaw, colorCore, 0.24);
    this.effects.spawnShockwaveRing(fromChest, colorCore, 0.35, 22, 0.2, true);
    this.effects.spawnLightPillar(fromPos, 0.55, colorOuter, colorCore, 0.14);

    f.vanishBlinkTimer = 0.16;
    this.effects.spawnLightPillar(toPos, 0.65, colorOuter, '#ffffff', 0.15);
    this.effects.spawnShockwaveRing(toChest, colorOuter, 0.45, 24, 0.24, true);
    this.effects.spawnHitSpark(toChest, colorCore, false);
    this.sound.playVanish();
    this.effects.setSpeedLines(0.68, colorCore);
  }

  private performVanish(self: Fighter, foe: Fighter): void {
    const colors = self.getThemeColors();
    self.vanishCooldown = 0.78;
    const fromPos = self.pos.clone();

    const behind = foe.forward.clone().multiplyScalar(-3.0);
    self.pos.copy(foe.pos).add(behind);
    self.pos.y = Math.max(0, foe.pos.y + 0.15);
    self.faceTowards(foe.pos, 1);
    self.vel.set(0, 0, 0);
    self.state = 'idle';

    this.triggerVanishBlinkFX(self, fromPos, self.pos, colors.core, colors.outer);
  }

  private resolveWallPair(a: Fighter, b: Fighter): void {
    // 抓取或近身推挤时，如果一方背靠墙，另一方也要让出空间。
    const ax = a.pos.x, az = a.pos.z, bx = b.pos.x, bz = b.pos.z;
    this.resolveWalls(a);
    this.resolveWalls(b);
    const dx = ax - bx, dz = az - bz;
    if (dx*dx + dz*dz > 2.5*2.5 || Math.abs(a.pos.y - b.pos.y) > 2.65) return;
    const pushAX = a.pos.x - ax, pushAZ = a.pos.z - az;
    const pushBX = b.pos.x - bx, pushBZ = b.pos.z - bz;
    if ((pushAX-pushBX)*dx + (pushAZ-pushBZ)*dz >= 0) return;
    a.pos.x += pushBX;
    a.pos.z += pushBZ;
    b.pos.x += pushAX;
    b.pos.z += pushAZ;
    for (const f of [a, b]) {
      this.resolveWalls(f);
      f.currentGroundY = this.arena.getGroundHeight(f.pos.x, f.pos.z);
      f.pos.y = Math.max(f.pos.y, f.currentGroundY);
    }
  }

  private resolveWalls(f: Fighter, impacts = false): void {
    const lying = f.state === 'knockdown' || f.state === 'ko';
    for (const b of this.arena.destructibles) {
      const contact = wallContact(b, f.pos, lying ? 1.85 : 1.2, .12, lying ? 1.25 : 2.65);
      if (!contact) continue;
      const { nx, nz, depth } = contact;
      if (impacts) {
        const hitDir = new THREE.Vector3(-nx, 0, -nz);

        // 1) Token 爆冲 / 爆气冲刺 / 突进必杀 / 蓄冲重拳：直接一撞即碎穿楼而过！
        const canBreakDash =
          (f.sparking || f.isHyperDashing || Boolean(f.activeRush) || f.dashSmashCharging) &&
          f.vel.length() > 22;
        if (canBreakDash) {
          const res = this.arena.damageDestructible(b, b.maxHp + 50, hitDir, true);
          if (res.broken) this.sound.playCollapse();
          else this.sound.playExplosion();
          this.effects.spawnHitSpark(f.chestPos, f.getThemeColors().core, true);
          this.effects.spawnShockwaveRing(f.chestPos, f.getThemeColors().outer, 0.7, 28, 0.35, true);
          this.shakeIntensity = Math.max(this.shakeIntensity, res.broken ? 0.95 : 0.45);
          if (res.broken) continue;
        }

        // 2) 击飞撞楼/撞山触发 Wall Bounce 墙面反弹 + 额外撞击伤害！
        if (f.state === 'knockback' && f.vel.length() > 14) {
          this.arena.damageDestructible(b, 115, hitDir, true);
          const dot = f.vel.x * nx + f.vel.z * nz;
          if (dot < 0) {
            f.vel.x -= 1.65 * dot * nx;
            f.vel.z -= 1.65 * dot * nz;
            f.vel.multiplyScalar(0.68);
          }
          f.takeDamage(22, 0.55, null, { guardable: false });
          this.sound.playExplosion();
          this.effects.spawnShockwaveRing(f.chestPos, '#ffe3a8', 0.6, 26, 0.35, true);
          this.shakeIntensity = Math.max(this.shakeIntensity, 0.72);
          this.hitstop = Math.max(this.hitstop, 0.07);
        }
      }
      f.pos.x += nx * depth;
      f.pos.z += nz * depth;
      f.currentGroundY = this.arena.getGroundHeight(f.pos.x, f.pos.z);
      f.pos.y = Math.max(f.pos.y, f.currentGroundY);
    }
  }

  private applyPhysics(f: Fighter, dt: number): void {
    f.terrainHeightFn = (x, z) => this.arena.getGroundHeight(x, z);
    const groundY = this.arena.getGroundHeight(f.pos.x, f.pos.z);
    f.currentGroundY = groundY;

    // 采样真实起伏地形坡面法线（供倒地/KO 平躺完美贴合地表零穿模！）
    const hL = this.arena.getGroundHeight(f.pos.x - 0.6, f.pos.z);
    const hR = this.arena.getGroundHeight(f.pos.x + 0.6, f.pos.z);
    const hB = this.arena.getGroundHeight(f.pos.x, f.pos.z - 0.6);
    const hF = this.arena.getGroundHeight(f.pos.x, f.pos.z + 0.6);
    f.currentGroundNormal.set(hL - hR, 1.2, hB - hF).normalize();

    // 现实重力（g = 34 m/s²）：击飞呈真实抛物线弧度，倒地/KO 空中受击者真实坠地！
    const needsGravity =
      f.state === 'knockback' ||
      ((f.state === 'knockdown' || f.state === 'getup' || f.state === 'ko') && f.pos.y > groundY + 0.02);
    if (needsGravity) {
      f.vel.y -= 34 * dt;
    }

    // 水平空气阻力与帧率无关指数高阻尼（彻底消除施法/硬直/起身滑冰漂移！）
    if (f.state === 'knockback') {
      const drag = Math.max(0, 1 - dt * 1.35);
      f.vel.x *= drag;
      f.vel.z *= drag;
    } else if (f.state === 'hitstun') {
      f.vel.multiplyScalar(Math.exp(-dt * 4.5));
    } else if (
      f.state === 'super_charge' ||
      f.state === 'ult_charge' ||
      f.state === 'super_fire' ||
      f.state === 'ult_fire' ||
      f.state === 'transform' ||
      f.state === 'skill_cast' ||
      f.state === 'perception'
    ) {
      f.vel.multiplyScalar(Math.exp(-dt * 12));
      if (f.vel.lengthSq() < 0.04) f.vel.set(0, 0, 0);
    } else if (
      f.state === 'guard_broken' ||
      f.state === 'gut_stun' ||
      f.state === 'ki_exhausted' ||
      f.state === 'getup' ||
      f.state === 'blind'
    ) {
      const damp = Math.exp(-dt * 9);
      f.vel.x *= damp;
      f.vel.z *= damp;
      if (f.state !== 'getup' || f.pos.y <= groundY + 0.05) {
        f.vel.y *= damp;
      }
      if (f.vel.lengthSq() < 0.04) f.vel.set(0, 0, 0);
    }

    const prevVy = f.vel.y;
    f.pos.addScaledVector(f.vel, dt);

    // 地面碰撞、阻尼弹跳与滑动摩擦（严禁穿入地下！）
    const newGroundY = this.arena.getGroundHeight(f.pos.x, f.pos.z);
    f.currentGroundY = newGroundY;
    if (f.pos.y <= newGroundY) {
      f.pos.y = newGroundY;
      if (f.state === 'knockback') {
        const heavySlam = prevVy < -22;
        if (prevVy < -14 && f.groundBounceCount < 1) {
          // 现实单次阻尼回弹 + 砸地伤害（未受身时触发 25 伤！）
          f.groundBounceCount += 1;
          f.vel.y = Math.min(12.5, -prevVy * 0.34);
          f.vel.x *= 0.66;
          f.vel.z *= 0.66;
          if (heavySlam) {
            f.takeDamage(25, 0.55, null, { guardable: false, noStockGain: true });
          }
          this.effects.spawnShockwaveRing(
            new THREE.Vector3(f.pos.x, newGroundY + 0.14, f.pos.z),
            heavySlam ? '#ffd796' : '#ffe8ba',
            heavySlam ? 0.9 : 0.6,
            heavySlam ? 28 : 18,
            heavySlam ? 0.44 : 0.32
          );
          this.arena.spawnCrater(f.pos.x, f.pos.z, heavySlam ? 4.2 : 2.6);
          if (heavySlam) {
            this.sound.playGrabSlam();
            this.shakeIntensity = Math.max(this.shakeIntensity, 0.72);
          } else {
            this.shakeIntensity = Math.max(this.shakeIntensity, 0.36);
          }
        } else {
          if (prevVy < -7) {
            this.effects.spawnShockwaveRing(
              new THREE.Vector3(f.pos.x, newGroundY + 0.12, f.pos.z),
              '#ffe8ba',
              0.55,
              18,
              0.3
            );
            this.arena.spawnCrater(f.pos.x, f.pos.z, 2.2);
          }
          // 落地滑行过渡到倒地状态
          f.state = 'knockdown';
          f.stateTimer = heavySlam ? 0.7 : 0.58;
          f.vel.y = 0;
          f.vel.x *= 0.7;
          f.vel.z *= 0.7;
        }
      } else if (f.state === 'knockdown' || f.state === 'ko') {
        // 真实地面滑动摩擦力减速至静止
        const fric = Math.max(0, 1 - dt * 5.8);
        f.vel.x *= fric;
        f.vel.z *= fric;
        f.vel.y = 0;
      } else if (f.vel.y < 0) {
        f.vel.y = 0;
      }
    }
    if (f.pos.y > 48) {
      f.pos.y = 48;
      if (f.vel.y > 0) f.vel.y = 0;
    }

    this.resolveWalls(f, true);

    // 竞技场半径边界反弹（击飞撞边沿回弹中心并加短暂受击僵直，方便追击！）
    const maxR = this.arena.radius - 1.5;
    const horizDist = Math.hypot(f.pos.x, f.pos.z);
    if (horizDist > maxR) {
      const s = maxR / horizDist;
      f.pos.x *= s;
      f.pos.z *= s;
      if (f.state === 'knockback') {
        const nx = f.pos.x / maxR;
        const nz = f.pos.z / maxR;
        const dot = f.vel.x * nx + f.vel.z * nz;
        if (dot > 0) {
          f.vel.x = -nx * Math.max(12, Math.abs(dot) * 0.72);
          f.vel.z = -nz * Math.max(12, Math.abs(dot) * 0.72);
          f.stateTimer = Math.max(f.stateTimer, 0.45);
          this.effects.spawnShockwaveRing(f.chestPos, '#bde9ff', 0.45, 22, 0.28, true);
          this.shakeIntensity = Math.max(this.shakeIntensity, 0.34);
        }
      }
    }
  }

  /** 拾取废墟掉落物（黄金算力 / Token 块 / 大碗米饭） */
  private updatePickups(p: Fighter, e: Fighter): void {
    for (let i = this.arena.pickups.length - 1; i >= 0; i--) {
      const pk = this.arena.pickups[i];
      const order = this.frameParity === 0 ? [p, e] : [e, p];
      for (const f of order) {
        if (f.state === 'ko') continue;
        if (f.pos.distanceTo(pk.pos) <= 3.6) {
          if (pk.kind === 'token') {
            f.addBlastStock(1);
            if (f === p) this.showBanner(`+1 ${f.tokenUnit}`, `拾取黄金${f.tokenUnit}！`, '#ffd85b', 0.75);
          } else if (pk.kind === 'rice') {
            f.addKi(120);
            f.hp = Math.min(f.profile.maxHp, f.hp + 45);
            if (f === p) this.showBanner('干饭回血!', '+120 Token / +45 HP', '#67e7ff', 0.75);
          } else {
            f.addKi(100);
            if (f === p) this.showBanner('+1 格 Token', '拾取开源 Token 块！', '#58e2ff', 0.7);
          }
          this.sound.playUI();
          this.effects.spawnShockwaveRing(pk.pos, '#ffe89c', 0.5, 20, 0.3, true);
          this.arena.removePickup(pk.id);
          break;
        }
      }
    }
  }

  /** 双击冲刺扑抓起手：跨 Y 轴 3D 高速前扑抓人 */
  private startGrabLunge(self: Fighter, foe: Fighter): void {
    self.lightCharging = false;
    self.lightChargeTime = 0;
    self.state = 'grab_lunge';
    self.stateTimer = 0.34;
    self.grabPhase = 0;
    self.grabVictimId = null;
    self.grabDistillAccum = 0;
    self.grabDistillGain = 0;
    self.grabThrowFired = false;
    self.grabRevertedVictim = false;
    self.grabCooldown = 0.9;
    if (self.blindTimer <= 0) self.faceTowards(foe.pos, 1);
    const toFoe = foe.chestPos.clone().sub(self.chestPos);
    if (toFoe.lengthSq() > 0.01) {
      self.vel.copy(toFoe.normalize().multiplyScalar(44));
    }
    this.sound.playDash();
    this.effects.spawnAfterimage(self.rig.ghostGeometry, self.pos, self.yaw, self.getThemeColors().core, 0.25);
  }

  private stepGrabLunge(self: Fighter, foe: Fighter, dt: number): void {
    self.stateTimer -= dt;
    self.grabPhase = Math.min(1, 1 - self.stateTimer / 0.34);
    const toFoe = foe.chestPos.clone().sub(self.chestPos);
    const dist = toFoe.length();
    if (dist > 0.05) {
      self.vel.copy(toFoe.divideScalar(dist).multiplyScalar(44));
      if (self.blindTimer <= 0) self.faceTowards(foe.pos, 1);
    }
    if (self.afterimageTimer <= 0) {
      this.effects.spawnAfterimage(self.rig.ghostGeometry, self.pos, self.yaw, self.getThemeColors().outer, 0.22);
      self.afterimageTimer = 0.06;
    }

    const ungrabbable =
      foe.state === 'ko' ||
      foe.state === 'clash' ||
      foe.state === 'transform' ||
      foe.state === 'ult_charge' ||
      foe.state === 'ult_fire' ||
      foe.state === 'super_fire' ||
      foe.state === 'rush_cinematic' ||
      foe.state === 'getup' ||
      foe.state === 'roll_recovery' ||
      foe.state === 'grabbed' ||
      foe.state === 'grab_distill' ||
      foe.state === 'grab_throw' ||
      foe.state === 'knockdown' ||
      foe.state === 'time_stopped' ||
      foe.invulnTimer > 0;

    if (dist <= 3.1 && !ungrabbable) {
      // 识破弹反姿态可反制扑抓
      if (foe.perceptionTimer > 0) {
        foe.perceptionTimer = 0;
        self.vel.copy(self.forward.clone().multiplyScalar(-18));
        self.state = 'hitstun';
        self.stateTimer = 0.5;
        self.grabCooldown = 1.4;
        this.sound.playDeflect(true);
        this.effects.spawnDeflectSpark(self.chestPos, foe.getThemeColors().core, true);
        return;
      }

      // 被抓瞬间同时按防御 U（200ms 极限窗口）=> 双方震开甩脱！（真正被抓进蒸馏后不可挣脱！）
      if (foe.guardPerfectTimer > 0) {
        foe.guardPerfectTimer = 0;
        const pushDir = foe.pos.clone().sub(self.pos).setY(0);
        if (pushDir.lengthSq() < 0.01) pushDir.copy(self.forward);
        else pushDir.normalize();
        self.vel.copy(pushDir.clone().multiplyScalar(-22)).add(new THREE.Vector3(0, 4, 0));
        foe.vel.copy(pushDir.clone().multiplyScalar(16)).add(new THREE.Vector3(0, 3, 0));
        self.state = 'hitstun';
        self.stateTimer = 0.42;
        self.grabCooldown = 1.6;
        foe.state = 'idle';
        foe.stateTimer = 0;
        if (foe === this.player) this.statGrabTechs += 1;
        this.sound.playDeflect(true);
        const mid = self.chestPos.clone().lerp(foe.chestPos, 0.5);
        this.effects.spawnShockwaveRing(mid, '#ffffff', 0.55, 28, 0.34, true);
        this.effects.spawnHitSpark(mid, foe.getThemeColors().core, true);
        this.callbacks.onFlash('#ffffff', 0.28);
        this.shakeIntensity = Math.max(this.shakeIntensity, 0.45);
        this.hitstop = Math.max(this.hitstop, 0.06);
        return;
      }

      // 扑抓命中！（无视普通防御直接破开龟防！）
      self.state = 'grab_distill';
      self.stateTimer = 0.95;
      self.grabPhase = 0;
      self.grabVictimId = foe.profile.id;
      self.grabDistillAccum = 0;
      self.grabDistillGain = 0;
      self.grabDistillFxTimer = 0;
      self.grabDistillTickTimer = 0;
      self.grabRevertedVictim = false;
      self.vel.set(0, 0, 0);
      self.invulnTimer = Math.max(self.invulnTimer, 1.32);

      foe.lightCharging = false;
      foe.lightChargeTime = 0;
      foe.activeRush = null;
      foe.state = 'grabbed';
      foe.stateTimer = 1.4;
      foe.vel.set(0, 0, 0);
      foe.invulnTimer = Math.max(foe.invulnTimer, 1.32);
      if (foe.activeBeamRef) {
        this.effects.removeBeam(foe.activeBeamRef as ActiveBeam);
        if (foe === this.player) this.playerBeam = null;
        else this.enemyBeam = null;
        foe.activeBeamRef = null;
      }

      this.sound.playGrabCatch();
      this.effects.spawnShockwaveRing(foe.chestPos, self.getThemeColors().core, 0.45, 22, 0.28, true);
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.35);
      this.hitstop = Math.max(this.hitstop, 0.05);
      return;
    }

    if (self.stateTimer <= 0) {
      // 扑空：短暂收招硬直（可被对手抓后摇）
      self.vel.multiplyScalar(0.2);
      self.state = 'skill_cast';
      self.stateTimer = 0.26;
      self.grabCooldown = 1.15;
    }
  }

  /** 蒸馏只吸取 Token 气条。对手被吸空时退回初始形态。 */
  private stepGrabDistill(self: Fighter, foe: Fighter, dt: number, isPlayer: boolean): void {
    const dur = 0.95;
    const previousPhase = self.grabPhase;
    self.stateTimer -= dt;
    self.grabPhase = Math.max(0, Math.min(1, 1 - self.stateTimer / dur));
    self.vel.set(0, 0, 0);
    foe.vel.set(0, 0, 0);
    foe.state = 'grabbed';
    foe.stateTimer = 0.5;
    foe.faceTowards(self.pos, 1);

    // 确保高空抓取时不会贴进地底
    const minGrabY = this.arena.getGroundHeight(self.pos.x, self.pos.z) + 0.1;
    if (self.pos.y < minGrabY) self.pos.y = minGrabY;

    // 保持两人清晰间距（1.18m）避免 chibi 模型穿模变瘪，同时被抓者平滑举离地面 0.88m 双脚悬空！
    const liftBlend = Math.min(1, self.grabPhase / 0.16);
    const holdDist = 1.18;
    const victimX = self.pos.x + self.forward.x * holdDist;
    const victimZ = self.pos.z + self.forward.z * holdDist;
    const victimGround = this.arena.getGroundHeight(victimX, victimZ);
    const victimY = THREE.MathUtils.lerp(self.pos.y + 0.05, self.pos.y + 0.88, liftBlend);
    foe.pos.set(victimX, Math.max(victimGround + 0.12, victimY), victimZ);
    const palmTarget = self.chestPos.clone().addScaledVector(self.forward, 0.68).add(new THREE.Vector3(0, 0.28, 0));

    // 按动作进度结算，在跨过吸取窗口的最后一帧补足一格，避免帧率影响总量。
    const drainProgress = THREE.MathUtils.clamp((self.grabPhase - 0.14) / 0.7, 0, 1);
    if (previousPhase < 0.84 && drainProgress > 0 && foe.ki > 0) {
      const wantDrain = Math.floor(DISTILL_TOKEN_LIMIT * drainProgress) - self.grabDistillAccum;
      const actualDrain = Math.min(wantDrain, foe.ki);
      const previousKi = self.ki;
      foe.addKi(-actualDrain);
      self.addKi(actualDrain);
      self.grabDistillGain += self.ki - previousKi;
      self.grabDistillAccum += actualDrain;

      if (foe.ki === 0 && foe.isTransformed() && !self.grabRevertedVictim) {
        const baseForm = foe.getBaseFormId();
        if (baseForm) {
          self.grabRevertedVictim = true;
          foe.setForm(baseForm);
          foe.transformCooldown = 2.5;
          this.sound.playGlassShatter();
          this.effects.spawnShockwaveRing(foe.chestPos, '#ff9d5c', 0.65, 36, 0.5, true);
          this.callbacks.onFlash('#fff0d8', 0.38);
          this.shakeIntensity = Math.max(this.shakeIntensity, 0.65);
          if (self === this.player) this.statDistillReverts += 1;
          this.showBanner('蒸馏退变', `${foe.profile.name} Token 耗尽 · 退回常态`, '#ffd072', 1.25);
        }
      }

      self.grabDistillFxTimer -= dt;
      if (self.grabDistillFxTimer <= 0) {
        self.grabDistillFxTimer = 0.042;
        const c = self.getThemeColors();
        const streamColor = foe.isDeepSeek && foe.ricePersonaEnabled ? '#c8f8ff' : c.outer;
        this.effects.spawnDistillStream(foe.chestPos, palmTarget, streamColor, c.core);
      }
      self.grabDistillTickTimer -= dt;
      if (self.grabDistillTickTimer <= 0) {
        self.grabDistillTickTimer = 0.14;
        this.sound.playDistillTick(drainProgress);
        this.effects.spawnShockwaveRing(palmTarget, self.getThemeColors().core, 0.25, 10, 0.18, true);
      }
    }

    if (self.stateTimer <= 0) {
      self.state = 'grab_throw';
      self.stateTimer = 0.36;
      self.grabPhase = 0;
      self.grabThrowFired = false;
      if (self.grabDistillAccum > 0 && isPlayer && !self.grabRevertedVictim) {
        this.showBanner(
          '蒸馏完成',
          `对手 −${Math.round(self.grabDistillAccum)} Token · 自身 +${Math.round(self.grabDistillGain)} Token`,
          self.getThemeColors().core,
          0.75
        );
      }
    }
  }

  /** 抡臂狠狠把对方砸向地面！ */
  private stepGrabThrow(self: Fighter, foe: Fighter, dt: number): void {
    const dur = 0.36;
    self.stateTimer -= dt;
    self.grabPhase = Math.max(0, Math.min(1, 1 - self.stateTimer / dur));
    self.vel.set(0, 0, 0);

    if (!self.grabThrowFired) {
      // 挥臂前段仍保持清晰间距举至最高点
      const holdDist = 1.18;
      const vx = self.pos.x + self.forward.x * holdDist;
      const vz = self.pos.z + self.forward.z * holdDist;
      const minY = this.arena.getGroundHeight(vx, vz) + 0.35;
      foe.pos.set(vx, Math.max(minY, self.pos.y + 1.02), vz);
      foe.vel.set(0, 0, 0);

      if (self.grabPhase >= 0.26) {
        self.grabThrowFired = true;
        foe.invulnTimer = 0;
        const dir = foe.pos.clone().sub(self.pos).setY(0);
        if (dir.lengthSq() < 0.01) dir.copy(self.forward);
        else dir.normalize();
        // 保证有明显下落高度，触发狠狠砸地弹坑与倒地！
        const groundY = this.arena.getGroundHeight(foe.pos.x, foe.pos.z);
        if (foe.pos.y < groundY + 1.4) foe.pos.y = groundY + 1.4;
        const slamVel = new THREE.Vector3(dir.x * 20, -34, dir.z * 20);
        const dmg = 58 * self.getProration(false);
        const res = foe.takeDamage(dmg, 0.9, slamVel, {
          guardable: false,
          isHeavyOrSkill: true,
          noStockGain: true, // 摔投伤害不额外增加对方的算力或饭团。
        });
        self.registerHitDealt(res.dealt, 'melee');
        self.grabCooldown = 1.6;
        self.grabVictimId = null;
        this.sound.playGrabSlam();
        this.effects.spawnHitSpark(foe.chestPos, self.getThemeColors().core, true);
        this.effects.spawnShockwaveRing(foe.chestPos, self.getThemeColors().outer, 0.75, 34, 0.42, true);
        this.callbacks.onFlash('#ffffff', 0.35);
        this.shakeIntensity = Math.max(this.shakeIntensity, 0.85);
        this.hitstop = Math.max(this.hitstop, 0.085);
      }
    }

    if (self.stateTimer <= 0) {
      self.state = 'idle';
      self.invulnTimer = Math.min(self.invulnTimer, 0.08);
      if (foe.state === 'grabbed') {
        foe.state = 'idle';
      }
    }
  }

  /** 检查双方是否同时高速冲刺 / 冲刺蓄拳 / 肉身突进技能正面相撞 => 区分必杀拼拳与轻冲对撞！ */
  private checkRushClash(p: Fighter, e: Fighter): boolean {
    if (this.clashActive || this.clashCooldown > 0) return false;
    const isStrongRush = (f: Fighter) =>
      Boolean(f.activeRush) || f.dashSmashCharging || (f.state === 'dash' && f.isHyperDashing && f.vel.length() > 28);
    if (!isStrongRush(p) || !isStrongRush(e)) return false;

    const toE = e.chestPos.clone().sub(p.chestPos);
    const dist = toE.length();
    if (dist > 4.4 || dist < 0.01) return false;
    const dirPE = toE.divideScalar(dist);
    const pDir = p.vel.lengthSq() > 1 ? p.vel.clone().normalize() : p.forward;
    const eDir = e.vel.lengthSq() > 1 ? e.vel.clone().normalize() : e.forward;
    if (pDir.dot(dirPE) > 0.25 && eDir.dot(dirPE) < -0.25) {
      // 仅当至少一方不是普通冲刺，或双方均在高速爆冲/冲刺蓄拳时触发高速互殴！
      this.startClash('rush');
      return true;
    }
    return false;
  }

  private resolveBodySeparation(a: Fighter, b: Fighter): void {
    if (
      a.state === 'grab_distill' ||
      a.state === 'grab_throw' ||
      a.state === 'grabbed' ||
      b.state === 'grab_distill' ||
      b.state === 'grab_throw' ||
      b.state === 'grabbed'
    ) {
      return;
    }
    // 先检查垂直高度重叠，高空错位飞过绝不横向弹开！
    if (Math.abs(a.pos.y - b.pos.y) > 2.25) return;
    const diff = b.pos.clone().sub(a.pos);
    diff.y = 0;
    const d = diff.length();
    // 确认突进命中时允许拳掌真正接触目标，避免普通移动的分离半径将两人反复弹开。
    const inRush = (a.state === 'rush_cinematic' && a.rushStrike) || (b.state === 'rush_cinematic' && b.rushStrike);
    const lying = a.state === 'knockdown' || b.state === 'knockdown' || a.state === 'ko' || b.state === 'ko';
    // 近身出拳时给跨步留出空间，收招时逐渐回到普通站距。
    const lightTime = Math.max(a.state === 'attack' ? a.stateTimer : 0, b.state === 'attack' ? b.stateTimer : 0);
    const minDist = inRush ? .92 : lying ? 2.25 : THREE.MathUtils.lerp(1.95, LIGHT_SPACING, THREE.MathUtils.smoothstep(lightTime, 0, .09));
    if (d < minDist && d > 0.001) {
      const n = diff.divideScalar(d);
      const overlap = minDist - d;
      // 按双方相对靠近速度比例分摊推挤量（静止方几乎不动！）
      const approachA = Math.max(0.01, a.vel.dot(n));
      const approachB = Math.max(0.01, -b.vel.dot(n));
      const total = approachA + approachB;
      const shareA = approachA / total;
      const shareB = approachB / total;
      a.pos.addScaledVector(n, -overlap * shareA);
      b.pos.addScaledVector(n, overlap * shareB);
    }
  }

  private updateProjectilesCollision(dt: number): void {
    const p = this.player;
    const e = this.enemy;

    for (let i = this.effects.projectiles.length - 1; i >= 0; i--) {
      const proj = this.effects.projectiles[i];
      const target = proj.owner === p.profile.id ? e : p;
      const attacker = proj.owner === p.profile.id ? p : e;

      // 施法者被时停时冻结其射弹
      if (attacker.state === 'time_stopped') {
        proj.pos.addScaledVector(proj.vel, -dt);
        proj.mesh.position.copy(proj.pos);
        continue;
      }

      if (proj.isEnergyBall) {
        proj.mesh.rotation.y += dt * 3.2;
        proj.mesh.rotation.x += dt * 1.4;
      }

      // 气弹追踪分流（收紧追踪锥角，且未锁定时不自动拐弯锁敌！）
      if (proj.homingDegPerSec > 0 && attacker.lockedOn && attacker.blindTimer <= 0) {
        const toTarget = target.chestPos.clone().sub(proj.pos);
        const dist = toTarget.length();
        if (dist > 0.5 && proj.vel.lengthSq() > 0.1) {
          const curDir = proj.vel.clone().normalize();
          const desiredDir = toTarget.divideScalar(dist);
          const forwardDot = curDir.dot(desiredDir);
          const minDot = proj.isSkill ? 0.25 : 0.55;
          if (forwardDot > minDot) {
            const angle = Math.acos(Math.min(1, Math.max(-1, forwardDot)));
            const effDegPerSec = proj.isSkill
              ? Math.min(115, proj.homingDegPerSec * 0.92)
              : Math.min(48, proj.homingDegPerSec * 0.5);
            const maxStep = THREE.MathUtils.degToRad(effDegPerSec) * dt;
            if (angle > 0.001) {
              const t = Math.min(1, maxStep / angle);
              curDir.lerp(desiredDir, t).normalize();
              proj.vel.copy(curDir.multiplyScalar(proj.speed));
            }
          } else {
            proj.homingDegPerSec = 0;
          }
        }
      }

      // 0) 气弹 vs 气弹分级对消
      if (!proj.deflected) {
        let destroyedByClash = false;
        for (let j = i - 1; j >= 0; j--) {
          const other = this.effects.projectiles[j];
          if (!other || other.deflected || other.owner === proj.owner) continue;
          if (proj.isEnergyBall && other.isEnergyBall) continue; // 双巨球留给 Beam Clash
          if (proj.pos.distanceTo(other.pos) <= proj.radius + other.radius + 0.45) {
            const lvA = proj.blastLevel ?? 1;
            const lvB = other.blastLevel ?? 1;
            const mid = proj.pos.clone().lerp(other.pos, 0.5);
            if (lvA > lvB) {
              this.effects.spawnHitSpark(mid, proj.color, false);
              this.effects.removeProjectile(j);
              i -= 1; // 调整外层索引防止跳过
            } else if (lvB > lvA) {
              this.effects.spawnHitSpark(mid, other.color, false);
              this.effects.removeProjectile(i);
              destroyedByClash = true;
              break;
            } else {
              this.effects.spawnHitSpark(mid, '#fff5cc', false);
              this.effects.spawnShockwaveRing(mid, proj.color, 0.3, 12, 0.2, true);
              this.effects.removeProjectile(i);
              this.effects.removeProjectile(j);
              i -= 1;
              destroyedByClash = true;
              break;
            }
          }
        }
        if (destroyedByClash) continue;
      }

      const hitDist = proj.isEnergyBall ? proj.radius + 1.4 : proj.radius + 1.2;
      const deflectDist = hitDist + 0.95;
      const distToTarget = proj.pos.distanceTo(target.chestPos);
      // 来弹方向是否在受击者正面半球（背面来弹一律不可弹反/拍飞/防御！）
      const incomingFromFront = proj.vel.x * target.forward.x + proj.vel.z * target.forward.z < 0.15;
      const canAutoDeflectPose =
        target.state === 'idle' || target.state === 'move' || target.state === 'dash' || target.state === 'guard';

      // 0.2) 爆气状态自动弹飞常规小气功弹（仅空闲/移动/冲刺/防御姿态且清空伤害防炸楼！）
      if (!proj.isEnergyBall && !proj.isSkill && !proj.deflected && target.sparking && canAutoDeflectPose && incomingFromFront && distToTarget < deflectDist) {
        proj.deflected = true;
        proj.damage = 0;
        proj.causesHitstun = false;
        proj.owner = target.profile.id;
        const side = new THREE.Vector3(Math.random() - 0.5, 0.85, Math.random() - 0.5).normalize();
        proj.vel.copy(side.multiplyScalar(proj.speed * 1.15));
        proj.homingDegPerSec = 0;
        proj.life = 0.42;
        this.effects.spawnDeflectSpark(proj.pos, target.getThemeColors().core, false);
        this.sound.playDeflect(false);
        continue;
      }

      // 0.5) 气弹碰撞可破坏建筑（已弹飞废弹不再炸楼！）
      if (proj.deflected) continue;
      let hitBuilding = false;
      for (const b of this.arena.destructibles) {
        if (b.state === 'falling' || b.state === 'destroyed') continue;
        if (wallContact(b, proj.pos, proj.radius, proj.radius, proj.radius)) {
          const isHeavy = proj.isEnergyBall || proj.causesHitstun || proj.isSkill;
          const bDmg = proj.isEnergyBall ? b.maxHp + 50 : proj.causesHitstun ? 110 : proj.isSkill ? 48 : 16;
          const resB = this.arena.damageDestructible(b, bDmg, proj.vel, isHeavy);
          if (proj.isEnergyBall) {
            this.arena.damageInRadius(proj.pos, 14, 420, true);
            this.effects.spawnDomeBurst(proj.pos, 10.5, proj.color, 0.65);
            this.sound.playExplosion();
            this.shakeIntensity = Math.max(this.shakeIntensity, 0.95);
          } else if (resB.broken) {
            this.sound.playCollapse();
            this.shakeIntensity = Math.max(this.shakeIntensity, 0.65);
          } else {
            this.effects.spawnHitSpark(proj.pos, proj.color, false);
          }
          this.effects.removeProjectile(i);
          hitBuilding = true;
          break;
        }
      }
      if (hitBuilding) continue;

      // 1) 极限时间按下防御 U：仅正面来弹可反弹（算力奖励 +0.12）
      if (!proj.isEnergyBall && !proj.isSkill && !proj.deflected && incomingFromFront && target.guardPerfectTimer > 0 && distToTarget < deflectDist) {
        target.guardPerfectTimer = 0;
        const nextReflects = (proj.reflectCount ?? 0) + 1;
        proj.reflectCount = nextReflects;
        const tCol = target.getThemeColors().core;
        if (target === p) this.statReflects += 1;
        if (nextReflects >= 2) {
          this.effects.spawnDeflectSpark(proj.pos, tCol, true);
          this.effects.spawnShockwaveRing(proj.pos, proj.color, 0.45, 22, 0.28, true);
          this.sound.playDeflect(true);
          this.hitstop = Math.max(this.hitstop, 0.045);
          this.shakeIntensity = Math.max(this.shakeIntensity, 0.36);
          this.callbacks.onFlash('#fff9df', 0.24);
          this.effects.removeProjectile(i);
          continue;
        }
        const backDir = attacker.chestPos.clone().sub(proj.pos).normalize();
        proj.owner = target.profile.id;
        proj.speed = proj.speed * 1.32;
        proj.vel.copy(backDir.multiplyScalar(proj.speed));
        proj.damage = proj.damage * Math.min(2.2, 1.25);
        proj.homingDegPerSec = Math.max(proj.homingDegPerSec, 95);
        proj.life = 2.6;
        target.addTokenProgress(0.12);
        this.effects.spawnDeflectSpark(proj.pos, tCol, true);
        this.sound.playDeflect(true);
        this.hitstop = Math.max(this.hitstop, 0.055);
        this.shakeIntensity = Math.max(this.shakeIntensity, 0.42);
        this.callbacks.onFlash('#fff9df', 0.32);
        continue;
      }

      // 2) 按住防御 U 并左右摇动摇杆/方向键：仅正面来弹可拍飞！（奖励 +0.06 算力）
      if (
        !proj.isEnergyBall &&
        !proj.isSkill &&
        !proj.deflected &&
        incomingFromFront &&
        target.state === 'guard' &&
        target.guardDeflectTimer > 0 &&
        target.guardDeflectCooldown <= 0 &&
        distToTarget < deflectDist
      ) {
        target.guardDeflectCooldown = 0.14;
        proj.deflected = true;
        proj.damage = 0;
        proj.owner = target.profile.id;
        const right = new THREE.Vector3(Math.cos(target.yaw), 0, -Math.sin(target.yaw));
        const sideSign = target.guardLastStrafeSign !== 0 ? target.guardLastStrafeSign : Math.random() < 0.5 ? 1 : -1;
        const deflectDir = right.multiplyScalar(sideSign * 1.15).add(new THREE.Vector3(0, 0.65, 0)).normalize();
        proj.vel.copy(deflectDir.multiplyScalar(proj.speed * 1.15));
        proj.homingDegPerSec = 0;
        proj.life = 0.5;
        target.addKi(12);
        target.addTokenProgress(0.06);
        if (target === p) this.statDeflects += 1;
        this.effects.spawnDeflectSpark(proj.pos, target.getThemeColors().outer, false);
        this.sound.playDeflect(false);
        this.shakeIntensity = Math.max(this.shakeIntensity, 0.22);
        continue;
      }

      if (distToTarget < hitDist && !proj.deflected) {
        const cat = proj.isEnergyBall ? 'energy_ball' : proj.isSkill ? 'barrage' : 'ki_blast';
        if (this.tryDodgeOrCounter(attacker, target, cat, proj.isEnergyBall)) {
          this.effects.removeProjectile(i);
          continue;
        }

        const dir = target.chestPos.clone().sub(proj.pos).normalize();
        // 蓄力强气弹（causesHitstun）现在会真正把敌方击飞倒地！
        const knock = proj.isEnergyBall
          ? dir.clone().multiplyScalar(38).add(new THREE.Vector3(0, 10, 0))
          : proj.causesHitstun && !proj.isSkill
            ? dir.clone().multiplyScalar(28).add(new THREE.Vector3(0, 8, 0))
            : null;
        const stun = proj.isEnergyBall ? 1.2 : proj.causesHitstun ? 0.8 : 0.16;
        const projYaw = Math.atan2(proj.vel.x, proj.vel.z);
        const res = target.takeDamage(proj.damage, stun, knock, {
          guardable: proj.guardable,
          chipRatio: proj.chipRatio,
          isHeavyOrSkill: proj.isEnergyBall || proj.causesHitstun || proj.isSkill,
          isSkill: proj.isSkill,
          isKiBlast: !proj.isEnergyBall,
          attackerYaw: projYaw,
        });

        const pushBlocked =
          target.state === 'ko' ||
          target.state === 'knockback' ||
          target.state === 'knockdown' ||
          target.state === 'super_charge' ||
          target.state === 'ult_charge' ||
          target.state === 'super_fire' ||
          target.state === 'ult_fire' ||
          target.state === 'transform' ||
          target.state === 'rush_cinematic' ||
          target.state === 'grab_distill' ||
          target.state === 'grab_throw' ||
          target.state === 'grabbed' ||
          target.state === 'clash' ||
          target.state === 'getup';
        if (!proj.isEnergyBall && !pushBlocked) {
          const pushDir = dir.clone();
          pushDir.y *= 0.25;
          if (res.guarded) {
            target.vel.addScaledVector(pushDir, 1.4);
          } else {
            const pushSpeed = proj.causesHitstun ? 8.0 : 3.8;
            target.vel.copy(pushDir.multiplyScalar(pushSpeed));
          }
        }
        if (!res.guarded) {
          attacker.registerHitDealt(res.dealt, proj.isSkill ? 'skill' : 'blast');
        } else if (res.kiExhaustedTriggered) {
          this.triggerGuardBreakFx(target.chestPos, '#9beaff', target);
          this.showBanner('EXHAUSTED!', `${target.profile.name} Token 耗尽气竭`, '#ff8855', 1.0);
        }

        if (proj.isEnergyBall) {
          this.effects.spawnDomeBurst(proj.pos, 10.5, proj.color, 0.65);
          this.effects.spawnShockwaveRing(proj.pos, '#ffffff', 1.2, 42, 0.55);
          this.callbacks.onFlash('#ffffff', 0.72);
          this.sound.playExplosion();
          this.shakeIntensity = Math.max(this.shakeIntensity, 1.0);
        } else {
          this.effects.spawnHitSpark(proj.pos, proj.color, proj.causesHitstun);
          this.effects.spawnShockwaveRing(proj.pos, proj.color, 0.35, 14, 0.22, true);
          if (res.guarded) this.sound.playGuard();
          else this.sound.playHit(proj.causesHitstun);
          this.shakeIntensity = Math.max(this.shakeIntensity, proj.causesHitstun ? 0.3 : 0.14);
        }
        this.effects.removeProjectile(i);
      }
    }
  }

  private updateBeams(dt: number): void {
    const p = this.player;
    const e = this.enemy;

    // 1) 修复背向乱射误触发：严格判断双方光束/大球是否真实正对相向！
    if (!this.clashActive && this.clashCooldown <= 0) {
      const toE = e.chestPos.clone().sub(p.chestPos);
      const flatLen = toE.length();
      const dirPE = flatLen > 0.01 ? toE.clone().divideScalar(flatLen) : new THREE.Vector3(0, 0, 1);

      // A) 光束 vs 光束
      if (this.playerBeam && this.enemyBeam) {
        const pToward = this.playerBeam.dir.dot(dirPE) > 0.35;
        const eToward = this.enemyBeam.dir.dot(dirPE) < -0.35;
        if (pToward && eToward && flatLen < 68) {
          this.startClash('beam');
          return;
        }
      }

      // B) 光束 vs 巨型能量球 & 巨型能量球 vs 巨型能量球
      const pBallIdx = this.effects.projectiles.findIndex((pr) => pr.owner === p.profile.id && pr.isEnergyBall);
      const eBallIdx = this.effects.projectiles.findIndex((pr) => pr.owner === e.profile.id && pr.isEnergyBall);
      if (this.playerBeam && eBallIdx >= 0 && this.playerBeam.dir.dot(dirPE) > 0.35) {
        const eb = this.effects.projectiles[eBallIdx];
        if (eb.vel.clone().normalize().dot(dirPE) < -0.2 && eb.pos.distanceTo(p.chestPos) < this.playerBeam.length + 14) {
          this.clashEnemyBallIdx = eBallIdx;
          this.startClash('beam');
          return;
        }
      }
      if (this.enemyBeam && pBallIdx >= 0 && this.enemyBeam.dir.dot(dirPE) < -0.35) {
        const pb = this.effects.projectiles[pBallIdx];
        if (pb.vel.clone().normalize().dot(dirPE) > 0.2 && pb.pos.distanceTo(e.chestPos) < this.enemyBeam.length + 14) {
          this.clashPlayerBallIdx = pBallIdx;
          this.startClash('beam');
          return;
        }
      }
      if (pBallIdx >= 0 && eBallIdx >= 0) {
        const pb = this.effects.projectiles[pBallIdx];
        const eb = this.effects.projectiles[eBallIdx];
        if (pb.pos.distanceTo(eb.pos) <= pb.radius + eb.radius + 3.5) {
          this.clashPlayerBallIdx = pBallIdx;
          this.clashEnemyBallIdx = eBallIdx;
          this.startClash('beam');
          return;
        }
      }
    }

    for (const beam of [...this.effects.beams]) {
      const caster = beam.owner === p.profile.id ? p : e;
      const target = beam.owner === p.profile.id ? e : p;
      // 兜底防留存：施法者一旦脱离发射/对拼状态或光束超时，立即销毁光束并停音！
      if (
        beam.life <= 0 ||
        (caster.state !== 'super_fire' && caster.state !== 'ult_fire' && caster.state !== 'clash')
      ) {
        this.effects.removeBeam(beam);
        if (caster === p && this.playerBeam === beam) this.playerBeam = null;
        if (caster === e && this.enemyBeam === beam) this.enemyBeam = null;
        if (caster.activeBeamRef === beam) caster.activeBeamRef = null;
        if (this.effects.beams.length === 0) this.sound.stopBeam();
        continue;
      }

      // 锁定状态下允许光线微幅偏转追踪慢移目标（每秒最多 3.2°）
      if (caster.lockedOn && caster.blindTimer <= 0 && beam.life > 0.35) {
        const aimDir = target.chestPos.clone().sub(beam.origin);
        if (aimDir.lengthSq() > 1.0) {
          aimDir.normalize();
          const ang = Math.acos(Math.min(1, Math.max(-1, beam.dir.dot(aimDir))));
          const maxStep = THREE.MathUtils.degToRad(3.2) * dt;
          if (ang > 0.001 && ang < THREE.MathUtils.degToRad(42)) {
            beam.dir.lerp(aimDir, Math.min(1, maxStep / ang)).normalize();
          }
        }
      }
      beam.origin.copy(caster.chestPos).addScaledVector(beam.dir, 1.3);
      beam.length = Math.min(beam.maxLength, beam.length + dt * 145);
      this.effects.updateBeamTransform(beam);

      // 必杀光束直接吞噬湮灭路径上及施法者身前保护区内的全部敌方非巨球气弹！
      for (let pi = this.effects.projectiles.length - 1; pi >= 0; pi--) {
        const pr = this.effects.projectiles[pi];
        if (pr.owner === beam.owner || pr.isEnergyBall) continue;
        const tp = pr.pos.clone().sub(beam.origin);
        const pl = tp.dot(beam.dir);
        if (pl >= -1.5 && pl <= beam.length + 1.2) {
          const clp = beam.origin.clone().addScaledVector(beam.dir, Math.max(0, pl));
          if (clp.distanceTo(pr.pos) <= beam.width + pr.radius + 1.35) {
            this.effects.spawnHitSpark(pr.pos, beam.color, false);
            this.effects.removeProjectile(pi);
          }
        }
      }

      // 光线扫到建筑/山体直接瞬间破坏，终极光线顺带震毁周围临近建筑！
      for (const b of this.arena.destructibles) {
        if (b.state === 'falling' || b.state === 'destroyed') continue;
        const tb = new THREE.Vector3(b.pos.x, Math.min(b.pos.y + b.height * 0.5, beam.origin.y), b.pos.z).sub(beam.origin);
        const pLen = tb.dot(beam.dir);
        if (pLen > 0 && pLen <= beam.length) {
          const cl = beam.origin.clone().addScaledVector(beam.dir, pLen);
          if (wallContact(b, cl, beam.width + .9, beam.width, beam.width)) {
            const br = this.arena.damageDestructible(b, b.maxHp + 50, beam.dir, true);
            if (beam.isUlt) {
              this.arena.damageInRadius(b.pos, b.radius + 4.5, 420, true);
            }
            if (br.broken) {
              this.sound.playCollapse();
              this.shakeIntensity = Math.max(this.shakeIntensity, 0.78);
            }
          }
        }
      }

      const toTarget = target.chestPos.clone().sub(beam.origin);
      const projLen = toTarget.dot(beam.dir);
      if (projLen > 0 && projLen <= beam.length + 1.5) {
        const closest = beam.origin.clone().addScaledVector(beam.dir, projLen);
        const perpDist = closest.distanceTo(target.chestPos);
        const hitRadius = beam.width * 1.12 + 1.95 + (beam.isUlt ? 0.35 : 0);
        if (perpDist < hitRadius) {
          if (this.tryDodgeOrCounter(caster, target, 'beam', beam.isUlt)) {
            beam.hitCooldown = 0.5;
            continue;
          }
          beam.length = Math.max(2, projLen);
          this.effects.updateBeamTransform(beam);

          // 修复"气功波会把人打飞导致伤害打不全"：
          // 持续命中期间锁住目标在光束轴线上（不打飞！），直到光束最后 0.18s 才施加终结击飞！
          const isFinishing = beam.life <= 0.18;
          if (isFinishing && !beam.finisherFired) {
            this.tryBeamFinisherKnockback(caster, target, beam);
          } else if (beam.hitCooldown <= 0 && !beam.finisherFired) {
            beam.hitCooldown = 0.085;
            const dmg = beam.damagePerSec * 0.09;
            const beamYaw = Math.atan2(beam.dir.x, beam.dir.z);
            const res = target.takeDamage(dmg, 0.26, null, {
              chipRatio: 0.35,
              isHeavyOrSkill: true,
              isSkill: true,
              attackerYaw: beamYaw,
            });
            if (!res.guarded) {
              caster.registerHitDealt(res.dealt, 'skill');
            } else if (res.kiExhaustedTriggered) {
              this.triggerGuardBreakFx(target.chestPos, '#9beaff', target);
              this.showBanner('EXHAUSTED!', `${target.profile.name} Token 耗尽气竭`, '#ff8855', 1.0);
            }

            // 温和吸附在光束射线轴线上并裁剪地形高度防止拖穿地面/建筑！
            if (!res.guarded && target.state !== 'ko') {
              const lockDist = Math.min(beam.maxLength - 2.5, Math.max(2.5, projLen + 0.18));
              const lockPos = beam.origin.clone().addScaledVector(beam.dir, lockDist);
              const nx = THREE.MathUtils.lerp(target.pos.x, lockPos.x, 0.55);
              const nz = THREE.MathUtils.lerp(target.pos.z, lockPos.z, 0.55);
              const gY = this.arena.getGroundHeight(nx, nz);
              const maxR = this.arena.radius - 1.8;
              const hD = Math.hypot(nx, nz);
              if (hD > maxR) {
                target.pos.x = (nx / hD) * maxR;
                target.pos.z = (nz / hD) * maxR;
              } else {
                target.pos.x = nx;
                target.pos.z = nz;
              }
              target.pos.y = THREE.MathUtils.lerp(target.pos.y, Math.max(gY, lockPos.y - 1.15), 0.55);
              target.vel.multiplyScalar(0.15);
            } else if (res.guarded) {
              target.vel.addScaledVector(beam.dir, 0.8);
            }

            this.effects.spawnHitSpark(closest, beam.color, true);
            this.shakeIntensity = Math.max(this.shakeIntensity, beam.isUlt ? 0.52 : 0.32);
            this.sound.playHit(true);
          }
        }
      }
    }
  }

  private startClash(kind: 'beam' | 'rush'): void {
    this.phase = 'clash';
    this.clashKind = kind;
    this.clashActive = true;
    this.clashProgress = 0.5;
    this.clashTimer = kind === 'rush' ? 3.8 : 5.4;
    this.clashElapsed = 0;
    this.clashMashCount = 0;
    this.clashFlurryTimer = 0;

    // 锁定双方专属拼波强度、连打效率与原始技能伤害（供 stepClash AI/玩家与反噬结算共用！）
    const pBall = this.clashPlayerBallIdx >= 0 ? this.effects.projectiles[this.clashPlayerBallIdx] : null;
    const eBall = this.clashEnemyBallIdx >= 0 ? this.effects.projectiles[this.clashEnemyBallIdx] : null;
    this.clashPlayerPower = this.playerBeam?.clashPower ?? pBall?.clashPower ?? 1.0;
    this.clashEnemyPower = this.enemyBeam?.clashPower ?? eBall?.clashPower ?? 1.0;
    this.clashPlayerMashEff = this.playerBeam?.mashEfficiency ?? 1.0;
    this.clashEnemyMashEff = this.enemyBeam?.mashEfficiency ?? 1.0;
    this.clashPlayerDmg = this.playerBeam ? Math.round(this.playerBeam.damagePerSec * 1.15) : pBall ? Math.round(pBall.damage) : 160;
    this.clashEnemyDmg = this.enemyBeam ? Math.round(this.enemyBeam.damagePerSec * 1.15) : eBall ? Math.round(eBall.damage) : 160;

    const p = this.player;
    const e = this.enemy;
    p.activeRush = null;
    e.activeRush = null;
    p.rushStrike = null;
    e.rushStrike = null;
    p.dashSmashCharging = false;
    e.dashSmashCharging = false;
    p.vel.set(0, 0, 0);
    e.vel.set(0, 0, 0);
    p.state = 'clash';
    e.state = 'clash';

    if (kind === 'rush') {
      const mid = p.pos.clone().lerp(e.pos, 0.5);
      const axis = e.pos.clone().sub(p.pos).setY(0);
      if (axis.lengthSq() < 0.01) axis.set(1, 0, 0);
      else axis.normalize();
      p.pos.copy(mid).addScaledVector(axis, -1.1);
      e.pos.copy(mid).addScaledVector(axis, 1.1);
      this.resolveWallPair(p, e);
    }

    p.faceTowards(e.pos, 1);
    e.faceTowards(p.pos, 1);

    this.showBanner(kind === 'rush' ? 'SPEED CLASH!' : 'BEAM CLASH!', '', '#ffe35c', 0.9);
    this.callbacks.onFlash('#ffffff', 0.62);
    this.sound.playSparkingBurst();
    this.emitHud();
  }

  private stepClash(dt: number): void {
    const p = this.player;
    const e = this.enemy;
    const pCol = p.getThemeColors();
    const eCol = e.getThemeColors();
    this.clashTimer -= dt;
    this.clashElapsed += dt;

    // 接入双方专属 clashPower / mashEfficiency + 变身档位推力优势 + 非线性阻尼！
    const pTierMul = 1 + p.getFormTier() * 0.22;
    const eTierMul = 1 + e.getFormTier() * 0.22;
    const tierPush = (t: AiTier | GameMode): number =>
      t === 'super_ai' ? 0.34 : t === 'hard' ? 0.24 : t === 'easy' ? 0.1 : 0.16;
    const lead = (this.clashProgress - 0.5) * 2;
    const damp = Math.max(0.32, 1 - Math.abs(lead) * 0.58);
    if (this.clashElapsed >= 0.35) {
      if (this.mode === 'ai_vs_ai') {
        const pPush = tierPush(this.aiVsAiP1Tier) * pTierMul * this.clashPlayerPower * this.clashPlayerMashEff * (0.65 + Math.random() * 0.72);
        const ePush = tierPush(this.aiVsAiP2Tier) * eTierMul * this.clashEnemyPower * this.clashEnemyMashEff * (0.65 + Math.random() * 0.72);
        this.clashProgress = Math.min(0.96, Math.max(0.04, this.clashProgress + (pPush - ePush) * dt * 1.35 * damp));
      } else {
        const formAdv = THREE.MathUtils.clamp((eTierMul * this.clashEnemyPower * this.clashEnemyMashEff) / Math.max(0.4, pTierMul * this.clashPlayerPower * this.clashPlayerMashEff), 0.52, 1.85);
        const aiPush =
          (this.mode === 'super_ai'
            ? 0.36
            : this.mode === 'hard'
              ? 0.23
              : this.mode === 'easy'
                ? 0.09
                : 0.14) * formAdv * damp;
        this.clashProgress = Math.max(0.02, this.clashProgress - aiPush * dt);
      }
    }

    const pOrigin = p.chestPos.clone().addScaledVector(p.forward, 1.3);
    const eOrigin = e.chestPos.clone().addScaledVector(e.forward, 1.3);
    const clashPoint = pOrigin.clone().lerp(eOrigin, this.clashProgress);

    if (this.clashKind === 'beam') {
      if (this.playerBeam) {
        this.playerBeam.origin.copy(pOrigin);
        this.playerBeam.dir.copy(clashPoint.clone().sub(pOrigin).normalize());
        this.playerBeam.length = Math.max(1, pOrigin.distanceTo(clashPoint));
        this.effects.updateBeamTransform(this.playerBeam);
      }
      if (this.enemyBeam) {
        this.enemyBeam.origin.copy(eOrigin);
        this.enemyBeam.dir.copy(clashPoint.clone().sub(eOrigin).normalize());
        this.enemyBeam.length = Math.max(1, eOrigin.distanceTo(clashPoint));
        this.effects.updateBeamTransform(this.enemyBeam);
      }
      // 若有参与对拼的巨型能量球，冻结并贴合对波交界点
      if (this.clashPlayerBallIdx >= 0 && this.effects.projectiles[this.clashPlayerBallIdx]) {
        const pb = this.effects.projectiles[this.clashPlayerBallIdx];
        pb.pos.copy(clashPoint).addScaledVector(p.forward, -0.6);
        pb.mesh.position.copy(pb.pos);
        pb.vel.set(0, 0, 0);
      }
      if (this.clashEnemyBallIdx >= 0 && this.effects.projectiles[this.clashEnemyBallIdx]) {
        const eb = this.effects.projectiles[this.clashEnemyBallIdx];
        eb.pos.copy(clashPoint).addScaledVector(e.forward, -0.6);
        eb.mesh.position.copy(eb.pos);
        eb.vel.set(0, 0, 0);
      }

      // 使用当前变身形态色绘制对波光球！
      this.effects.updateClashOrb(true, clashPoint, pCol.outer, eCol.outer, this.elapsed);

      // 多机位快切分镜：开场轮流给双方特写 → 均势偏摆中景 → 占优侧仰近景 → 终结推镜！
      const mid = p.chestPos.clone().lerp(e.chestPos, 0.5);
      const axis = e.pos.clone().sub(p.pos).setY(0).normalize();
      const side = new THREE.Vector3(-axis.z, 0, axis.x);
      const dist = Math.max(13, p.pos.distanceTo(e.pos) * 0.92);
      let targetCam: THREE.Vector3;
      let targetLook: THREE.Vector3 = clashPoint;
      if (this.clashElapsed < 0.55) {
        targetCam = p.chestPos.clone().addScaledVector(p.forward, 3.8).addScaledVector(side, 2.1).add(new THREE.Vector3(0, 0.5, 0));
        targetLook = p.chestPos;
      } else if (this.clashElapsed < 1.1) {
        targetCam = e.chestPos.clone().addScaledVector(e.forward, 3.8).addScaledVector(side, -2.1).add(new THREE.Vector3(0, 0.5, 0));
        targetLook = e.chestPos;
      } else if (this.clashTimer < 0.55 || this.clashProgress > 0.82 || this.clashProgress < 0.18) {
        const winActor = this.clashProgress >= 0.5 ? p : e;
        targetCam = winActor.chestPos.clone().addScaledVector(winActor.forward, 3.2).addScaledVector(side, 1.5).add(new THREE.Vector3(0, 0.3, 0));
        targetLook = winActor.chestPos;
      } else if (Math.abs(this.clashProgress - 0.5) > 0.22) {
        const leadActor = this.clashProgress >= 0.5 ? p : e;
        targetCam = leadActor.chestPos.clone().addScaledVector(side, this.clashProgress >= 0.5 ? 7.8 : -7.8).add(new THREE.Vector3(0, 1.9, 0));
        targetLook = clashPoint;
      } else {
        targetCam = mid.clone().addScaledVector(side, dist).add(new THREE.Vector3(0, 3.2, 0));
        targetLook = p.chestPos.clone().lerp(e.chestPos, 0.5 + (this.clashProgress - 0.5) * 0.65);
      }
      this.camPos.lerp(targetCam, Math.min(1, dt * 8.5));
      this.camLook.lerp(targetLook, Math.min(1, dt * 10));
    } else {
      // 高速冲撞连打（Speed Impact）热血互殴演出！
      const mid = p.chestPos.clone().lerp(e.chestPos, 0.5);
      this.clashFlurryTimer -= dt;
      if (this.clashFlurryTimer <= 0) {
        this.clashFlurryTimer = 0.085;
        const jx = (Math.random() - 0.5) * 1.1;
        const jy = (Math.random() - 0.5) * 0.9;
        const jz = (Math.random() - 0.5) * 1.1;
        const sparkPos = mid.clone().add(new THREE.Vector3(jx, jy, jz));
        const isP = Math.random() < this.clashProgress;
        this.effects.spawnHitSpark(sparkPos, isP ? pCol.core : eCol.core, true);
        this.effects.spawnShockwaveRing(sparkPos, isP ? pCol.outer : eCol.outer, 0.25, 16, 0.16, true);
        this.effects.spawnAfterimage(p.rig.ghostGeometry, p.pos, p.yaw, pCol.outer, 0.18);
        this.effects.spawnAfterimage(e.rig.ghostGeometry, e.pos, e.yaw, eCol.outer, 0.18);
        this.sound.playHit(Math.random() < 0.35);
      }

      // 动态近景环绕镜头
      const ang = this.elapsed * 1.65;
      const targetCam = mid.clone().add(new THREE.Vector3(Math.cos(ang) * 7.2, 1.85 + Math.sin(this.elapsed * 3) * 0.4, Math.sin(ang) * 7.2));
      this.camPos.lerp(targetCam, Math.min(1, dt * 8));
      this.camLook.lerp(mid, Math.min(1, dt * 10));
    }

    this.effects.setSpeedLines(0.95, '#fff4b8');
    this.shakeIntensity = Math.max(this.shakeIntensity, 0.48);
    this.resolveWallPair(p, e);
    p.syncVisuals(dt, this.elapsed, e.pos.clone().sub(p.pos));
    e.syncVisuals(dt, this.elapsed, p.pos.clone().sub(e.pos));
    this.arena.update(dt, this.elapsed, 0.88, this.clashProgress >= 0.5 ? pCol.outer : eCol.outer);
    this.effects.update(dt, this.elapsed);
    this.applyCameraShake();

    // 保底至少拉锯 1.6s 再允许决出胜负（消除脚本/超快连点 0.3s 秒杀！）
    const canFinishByMargin = this.clashElapsed >= 1.6 && (this.clashProgress >= 0.94 || this.clashProgress <= 0.06);
    if (this.clashTimer <= 0 || canFinishByMargin) {
      const playerWon = this.clashProgress >= 0.5;
      if (playerWon) this.statClashesWon += 1;
      const winF = playerWon ? p : e;
      const loseF = playerWon ? e : p;
      const winCol = winF.getThemeColors();
      const winOrigDmg = playerWon ? this.clashPlayerDmg : this.clashEnemyDmg;
      const loseOrigDmg = playerWon ? this.clashEnemyDmg : this.clashPlayerDmg;

      // 对波败者承受「胜招全伤 + 败招 50% 反噬」；拼拳胜者返还一半气量（+100 Ki）！
      const clashDmg =
        this.clashKind === 'rush'
          ? THREE.MathUtils.clamp(140 + this.clashMashCount * 12, 140, 260)
          : THREE.MathUtils.clamp(Math.round(winOrigDmg + loseOrigDmg * 0.5), 180, 440);
      if (this.clashKind === 'rush') {
        winF.addKi(100);
      }

      this.clashActive = false;
      this.clashCooldown = 1.2;
      this.effects.updateClashOrb(false, clashPoint, '#fff', '#fff', 0);
      this.sound.stopBeam();
      this.sound.playExplosion();

      if (this.playerBeam) this.effects.removeBeam(this.playerBeam);
      if (this.enemyBeam) this.effects.removeBeam(this.enemyBeam);
      this.playerBeam = null;
      this.enemyBeam = null;
      p.activeBeamRef = null;
      e.activeBeamRef = null;

      // 清理参与对拼的大球（先按高索引删避免下标错位）
      const idxs = [this.clashPlayerBallIdx, this.clashEnemyBallIdx].filter((v) => v >= 0).sort((a, b) => b - a);
      for (const bi of idxs) {
        if (this.effects.projectiles[bi]) this.effects.removeProjectile(bi);
      }
      this.clashPlayerBallIdx = -1;
      this.clashEnemyBallIdx = -1;

      const knockDir = loseF.pos.clone().sub(winF.pos).setY(0).normalize();
      const clashRes = loseF.takeDamage(clashDmg, 1.15, knockDir.multiplyScalar(42).add(new THREE.Vector3(0, 10, 0)), {
        guardable: false,
        isHeavyOrSkill: true,
        isSkill: true,
      });
      winF.registerHitDealt(clashRes.dealt, 'skill');
      winF.state = 'idle';
      winF.vel.set(0, 0, 0);
      winF.isHyperDashing = false;
      winF.dashLungeTimer = 0;
      winF.dashSmashCharging = false;
      this.effects.spawnShockwaveRing(loseF.chestPos, winCol.outer, 1.2, 42, 0.65, true);
      this.effects.spawnHitSpark(loseF.chestPos, winCol.core, true);
      this.callbacks.onFlash('#ffffff', 0.82);
      this.shakeIntensity = 1.25;
      this.phase = loseF.hp <= 0 ? 'ko' : 'fight';
      if (loseF.hp <= 0) this.finishBattle();
    }
  }

  private finishBattle(): void {
    this.phase = 'ko';
    this.phaseTimer = 999;
    this.koSlowMoTimer = 2.0;
    this.koReplayActive = false;
    this.sound.stopCharge();
    this.sound.stopBeam();
    this.sound.stopAmbient();
    this.sound.playExplosion();
    // 清理残余延迟技能回调、光束与射弹，防止 KO 慢放中幽灵爆炸或篡改状态
    this.scheduledEvents = [];
    for (const b of [...this.effects.beams]) this.effects.removeBeam(b);
    for (let i = this.effects.projectiles.length - 1; i >= 0; i--) this.effects.removeProjectile(i);
    this.playerBeam = null;
    this.enemyBeam = null;
    const p = this.player;
    const e = this.enemy;
    p.activeBeamRef = null;
    e.activeBeamRef = null;
    p.rushStrike = null;
    e.rushStrike = null;
    if (p.hp >= e.hp) {
      this.winner = p.profile.id;
      p.state = 'win';
      e.state = 'ko';
      p.vel.set(0, 0, 0);
      p.activeRush = null;
      p.dashSmashCharging = false;
      p.isHyperDashing = false;
      p.dashLungeTimer = 0;
      p.lightCharging = false;
      p.faceTowards(e.pos, 1);
    } else {
      this.winner = e.profile.id;
      e.state = 'win';
      p.state = 'ko';
      e.vel.set(0, 0, 0);
      e.activeRush = null;
      e.dashSmashCharging = false;
      e.isHyperDashing = false;
      e.dashLungeTimer = 0;
      e.lightCharging = false;
      e.faceTowards(p.pos, 1);
    }
    this.koEndPosSnap = {
      pPos: p.pos.clone(),
      pYaw: p.yaw,
      ePos: e.pos.clone(),
      eYaw: e.yaw,
    };
    if (this.winner === 'deepseek' && this.ricePersonaEnabled) {
      this.showSubtitle(FIGHTER_PROFILES.deepseek.name, pickRiceLine('victory') || '吃饱了才有力气推理。鱼片，下一碗你请。', '#67e7ff', 4.5);
    }
    // 一对一战斗中，以对手本局实际承受的伤害与破防计分，覆盖反击、飞行物和击飞撞击。
    const guardBreaks = e.guardBreaksTakenThisBattle;
    const score =
      this.statMaxCombo * 8 +
      guardBreaks * 35 +
      this.statReflects * 40 +
      this.statDeflects * 12 +
      this.statBuildingsDestroyed * 18 +
      this.statDistillReverts * 45 +
      this.statGrabTechs * 25 +
      this.statClashesWon * 35 +
      (this.winner === p.profile.id ? 120 : 0);
    const grade: BattleStats['grade'] = score >= 300 ? 'S' : score >= 190 ? 'A' : score >= 100 ? 'B' : 'C';
    this.finalBattleStats = {
      maxCombo: this.statMaxCombo,
      guardBreaks,
      deflects: this.statDeflects,
      reflects: this.statReflects,
      buildingsDestroyed: this.arena.destroyedCount,
      tokensSpent: this.statTokensSpent,
      damageDealt: Math.round(e.damageTakenThisBattle),
      distillReverts: this.statDistillReverts,
      grabTechs: this.statGrabTechs,
      clashesWon: this.statClashesWon,
      grade,
    };
    recordBattleResult({
      playerId: this.playerId,
      enemyId: this.enemyId,
      mode: this.mode,
      personality: this.aiPersonality,
      mapId: this.mapId,
      won: this.winner === p.profile.id,
      stats: this.finalBattleStats,
    });
    this.callbacks.onFlash('#ffffff', 0.72);
    this.showBanner('K.O.!', `${FIGHTER_PROFILES[this.winner].name} 胜出！`, FIGHTER_PROFILES[this.winner].auraOuterColor, 999);
    this.emitHud();
  }

  /** 搭建《蔚蓝档案》清爽蓝白青春感 3D 云端摄影棚圆台（仅在 menu/select 阶段可见） */
  private buildMenuStage(): THREE.Group {
    const g = new THREE.Group();

    // 1) 明亮透澈晴空渐变天球（顶部蔚蓝 -> 中部浅天青 -> 地平纯白云雾）
    const skyGeo = new THREE.SphereGeometry(220, 32, 20);
    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uTop: { value: new THREE.Color('#66baff') },
        uMid: { value: new THREE.Color('#c8ecff') },
        uBot: { value: new THREE.Color('#f7fcff') },
        uWarm: { value: new THREE.Color('#ffe5d1') },
      },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uTop;
        uniform vec3 uMid;
        uniform vec3 uBot;
        uniform vec3 uWarm;
        varying vec3 vDir;
        void main() {
          float h = clamp(vDir.y * 0.5 + 0.5, 0.0, 1.0);
          vec3 col = mix(uBot, uMid, smoothstep(0.45, 0.68, h));
          col = mix(col, uTop, smoothstep(0.66, 0.96, h));
          // 左上柔和杏橘晨曦光晕呼应 Claude，右侧冰蓝呼应 DeepSeek
          float leftGlow = max(0.0, dot(normalize(vDir), normalize(vec3(-0.7, 0.25, -0.5))));
          col = mix(col, uWarm, pow(leftGlow, 4.0) * 0.42);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    g.add(new THREE.Mesh(skyGeo, skyMat));

    // 2) 白瓷双层圆台展盘
    const stageTop = new THREE.Mesh(
      new THREE.CylinderGeometry(5.6, 6.2, 0.36, 64),
      new THREE.MeshBasicMaterial({ color: 0xffffff })
    );
    stageTop.position.y = -0.18;
    const stageRim = new THREE.Mesh(
      new THREE.CylinderGeometry(6.3, 6.9, 0.22, 64),
      new THREE.MeshBasicMaterial({ color: 0xcbe9ff, transparent: true, opacity: 0.72 })
    );
    stageRim.position.y = -0.44;
    const floorGlow = new THREE.Mesh(
      new THREE.RingGeometry(2.6, 4.4, 64),
      new THREE.MeshBasicMaterial({
        color: 0x8ad6ff,
        transparent: true,
        opacity: 0.32,
        side: THREE.DoubleSide,
      })
    );
    floorGlow.rotation.x = -Math.PI / 2;
    floorGlow.position.y = 0.01;
    g.add(stageTop, stageRim, floorGlow);

    // 3) 干净透澈背景（移除地平线橙细环与发硬细蓝铁丝圈，避免横穿角色身后杂线）

    // 4) 漂浮半透明青春菱星（杏橘 / 冰蓝 / 纯白交替）
    const colors = [0xffa368, 0x5cc4ff, 0xffffff, 0xffc773, 0x8ae0ff, 0xffffff];
    for (let i = 0; i < 10; i++) {
      const ang = (i / 10) * Math.PI * 2;
      const rad = 4.2 + (i % 3) * 1.4;
      const gem = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.16 + (i % 3) * 0.06, 0),
        new THREE.MeshBasicMaterial({
          color: colors[i % colors.length],
          transparent: true,
          opacity: 0.72,
        })
      );
      gem.position.set(Math.cos(ang) * rad, 0.9 + (i % 4) * 0.72, Math.sin(ang) * rad - 1.2);
      gem.userData = { baseY: gem.position.y, phase: i * 0.9 };
      this.menuStageDecor.push(gem);
      g.add(gem);
    }

    // 5) 柔和远景云朵圆球簇（清透梦幻不杂乱）
    const cloudMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.78 });
    const cloudCenters: Array<[number, number, number, number]> = [
      [-12, -1.6, -15, 2.8],
      [-9, -1.2, -16, 2.1],
      [11, -1.4, -14, 3.0],
      [8, -1.0, -16.5, 2.2],
      [0, -2.5, -21, 3.8],
      [-4, -2.2, -20, 2.5],
      [4.5, -2.1, -19.5, 2.6],
    ];
    for (const [cx, cy, cz, cr] of cloudCenters) {
      const puff = new THREE.Mesh(new THREE.SphereGeometry(cr, 16, 12), cloudMat);
      puff.scale.set(1.5, 0.62, 0.9);
      puff.position.set(cx, cy, cz);
      g.add(puff);
    }

    // 6) 细腻白色光尘点阵
    const ptsCount = 56;
    const posArr = new Float32Array(ptsCount * 3);
    for (let i = 0; i < ptsCount; i++) {
      posArr[i * 3] = (Math.random() - 0.5) * 16;
      posArr[i * 3 + 1] = 0.3 + Math.random() * 6.5;
      posArr[i * 3 + 2] = (Math.random() - 0.5) * 12 - 1.5;
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
    const sc = document.createElement('canvas');
    sc.width = 64;
    sc.height = 64;
    const sctx = sc.getContext('2d');
    if (sctx) {
      const sg = sctx.createRadialGradient(32, 32, 2, 32, 32, 30);
      sg.addColorStop(0, 'rgba(255,255,255,1)');
      sg.addColorStop(0.45, 'rgba(255,255,255,0.55)');
      sg.addColorStop(1, 'rgba(255,255,255,0)');
      sctx.fillStyle = sg;
      sctx.fillRect(0, 0, 64, 64);
    }
    const pTex = new THREE.CanvasTexture(sc);
    const pMat = new THREE.PointsMaterial({
      color: 0xffffff,
      map: pTex,
      size: 0.22,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });
    const stars = new THREE.Points(pGeo, pMat);
    stars.name = 'menuSparkles';
    this.menuStageDecor.push(stars);
    g.add(stars);

    return g;
  }

  private updateMenuStage(dt: number): void {
    if (this.menuStageRings[0]) this.menuStageRings[0].rotation.z += dt * 0.25;
    if (this.menuStageRings[1]) this.menuStageRings[1].rotation.z -= dt * 0.18;
    for (const obj of this.menuStageDecor) {
      if (obj.name === 'menuSparkles') {
        obj.rotation.y += dt * 0.04;
      } else {
        const ud = obj.userData as { baseY?: number; phase?: number };
        obj.position.y = (ud.baseY ?? 1.5) + Math.sin(this.elapsed * 1.4 + (ud.phase ?? 0)) * 0.25;
        obj.rotation.y += dt * 0.8;
        obj.rotation.x += dt * 0.35;
      }
    }

    if (!this.fighters) return;
    if (this.menuInteractCooldown > 0) this.menuInteractCooldown = Math.max(0, this.menuInteractCooldown - dt);

    // 1) 光标/手指视线跟随（让角色眼珠 + 轻微偏头灵动盯着你！）
    for (const f of [this.player, this.enemy]) {
      if (!f.rig.root.visible) continue;
      if (this.menuPointerActive) {
        const eyeAnchor = new THREE.Vector3(f.pos.x, f.pos.y + (f.isClaude ? 1.65 : 1.50), f.pos.z + 0.18);
        eyeAnchor.project(this.camera);
        const dx = THREE.MathUtils.clamp((this.menuPointerNdc.x - eyeAnchor.x) * 1.4, -1, 1);
        const dy = THREE.MathUtils.clamp((this.menuPointerNdc.y - eyeAnchor.y) * 1.3, -1, 1);
        f.setGazeOffset(dx, dy);
      } else {
        f.setGazeOffset(Math.sin(this.elapsed * 0.55) * 0.22, 0.04);
      }
    }

    // 2) 主大厅空闲双人小剧场轮播（仅 home 页自动轻触发）
    const canShowBubbles = this.menuView === 'home' || this.menuView === 'title' || this.menuView === 'select';
    if (this.menuView === 'home') {
      this.menuSkitTimer -= dt;
      if (this.menuSkitTimer <= 0) {
        this.menuSkitTimer = 8.8;
        const skits: Array<{
          speaker: 'claude' | 'deepseek';
          text: string;
          expr: 'happy' | 'blush' | 'surprised' | 'eat';
          mood: MenuBubbleState['mood'];
          reply?: { text: string; expr: 'happy' | 'blush' | 'surprised' | 'eat'; mood: MenuBubbleState['mood'] };
        }> = [
          {
            speaker: 'claude',
            text: '今天的阳光真好，试着摸摸头或直接开战吧～',
            expr: 'happy',
            mood: 'happy',
            reply: { text: '顺便给我留一碗米饭呀！', expr: 'eat', mood: 'eat' },
          },
          {
            speaker: 'deepseek',
            text: '呼啊…干饭补充算力中，啊呜！',
            expr: 'eat',
            mood: 'eat',
            reply: { text: '你刚才不是才吃过一大碗吗…', expr: 'surprised', mood: 'surprised' },
          },
          {
            speaker: 'claude',
            text: '如果点我的话，可以随时切换推理形态哦。',
            expr: 'blush',
            mood: 'blush',
          },
          {
            speaker: 'deepseek',
            text: '听说在选人台能看到超帅的 R 形态背环！',
            expr: 'happy',
            mood: 'happy',
          },
        ];
        const sk = skits[this.menuSkitIdx % skits.length];
        this.menuSkitIdx += 1;
        const spF = sk.speaker === 'claude' ? this.fighters.claude : this.fighters.deepseek;
        const otF = sk.speaker === 'claude' ? this.fighters.deepseek : this.fighters.claude;
        if (spF === this.player || spF === this.enemy) {
          if (sk.expr === 'eat' && spF.isDeepSeek && spF.ricePersonaEnabled) {
            spF.riceEatingTimer = Math.max(spF.riceEatingTimer, 2.6);
            spF.riceBowlShowTimer = Math.max(spF.riceBowlShowTimer, 3.0);
          }
          spF.triggerExpression(sk.expr, 2.8);
          this.setMenuBubble(spF.profile.id, sk.text, sk.mood, 3.3);
        }
        if (sk.reply && (otF === this.player || otF === this.enemy)) {
          if (sk.reply.expr === 'eat' && otF.isDeepSeek && otF.ricePersonaEnabled) {
            otF.riceEatingTimer = Math.max(otF.riceEatingTimer, 2.4);
            otF.riceBowlShowTimer = Math.max(otF.riceBowlShowTimer, 2.8);
          }
          otF.triggerExpression(sk.reply.expr, 2.4);
          this.setMenuBubble(otF.profile.id, sk.reply.text, sk.reply.mood, 3.0);
        }
      }
    }

    // 3) 投影并推送气泡屏幕坐标
    if (!canShowBubbles) {
      this.clearMenuBubbles();
      return;
    }
    const out: MenuBubbleState[] = [];
    for (const id of ['claude', 'deepseek', 'dragon', 'gemini'] as FighterId[]) {
      const b = this.menuBubbles[id];
      if (!b) continue;
      b.timer -= dt;
      if (b.timer <= 0) {
        delete this.menuBubbles[id];
        continue;
      }
      const f = this.fighters[id];
      if (!f || !f.rig.root.visible) continue;
      const headTop = this.getMenuAnchorPos(f, 'bubble');
      headTop.project(this.camera);
      const xPct = THREE.MathUtils.clamp((headTop.x * 0.5 + 0.5) * 100, 14, 86);
      const yPct = THREE.MathUtils.clamp((-headTop.y * 0.5 + 0.5) * 100, 16, 62);
      out.push({ id, text: b.text, xPct, yPct, mood: b.mood });
    }
    if (out.length > 0 || this.menuBubbleHadActive) {
      this.menuBubbleHadActive = out.length > 0;
      this.callbacks.onMenuBubbles?.(out);
    }
  }

  private updateMenuCamera(dt = 0.016): void {
    const swayX = Math.sin(this.elapsed * 0.42) * 0.35;
    const swayY = Math.sin(this.elapsed * 0.55) * 0.1;
    let tx = swayX;
    let ty = 1.95 + swayY;
    let tz = 5.4;
    let lx = 0;
    let ly = 1.15;
    let lz = 0.25;

    if (this.menuView === 'select') {
      // 选人页稍微拉远一点让左右分屏 VS 大卡完整包裹中央双人合照！
      tz = 6.35;
      ty = 2.05 + swayY * 0.6;
      ly = 1.05;
      if (this.menuFocusId && this.menuFocusTimer > 0 && this.fighters) {
        const focusF = this.fighters[this.menuFocusId];
        tx = THREE.MathUtils.clamp(focusF.pos.x * 0.38, -0.7, 0.7);
        lx = focusF.pos.x * 0.32;
        tz = 5.5;
      }
    } else if (this.menuView === 'title') {
      tz = 5.1;
      ty = 1.85 + swayY;
      ly = 1.22;
    } else if (this.menuView === 'mode' || this.menuView === 'movelist' || this.menuView === 'records' || this.menuView === 'settings') {
      tz = 6.6;
      ty = 2.2;
      ly = 1.15;
    }

    const alpha = Math.min(1, dt * 6);
    this.menuCamPos.lerp(new THREE.Vector3(tx, ty, tz), alpha);
    this.menuCamLook.lerp(new THREE.Vector3(lx, ly, lz), alpha);
    this.camera.position.copy(this.menuCamPos);
    this.camera.lookAt(this.menuCamLook);
  }

  private updateCamera(dt: number): void {
    const p = this.player;
    const e = this.enemy;

    if (this.phase === 'ko' && this.winner) {
      if (this.koReplayActive) {
        const mid = p.chestPos.clone().lerp(e.chestPos, 0.5);
        const ang = this.elapsed * 0.55;
        const targetPos = mid.clone().add(new THREE.Vector3(Math.sin(ang) * 9.5, 3.2, Math.cos(ang) * 9.5));
        const safe = this.arena.clampCameraFromObstacles(mid, targetPos);
        this.camPos.lerp(safe, Math.min(1, dt * 6));
        this.camLook.lerp(mid, Math.min(1, dt * 8));
        this.applyCameraShake();
        return;
      }
      const winF = this.fighters![this.winner];
      const ang = this.elapsed * 0.65;
      const targetPos = winF.pos.clone().add(new THREE.Vector3(Math.sin(ang) * 5.6, 2.5, Math.cos(ang) * 5.6));
      this.camPos.lerp(targetPos, Math.min(1, dt * 4));
      this.camLook.lerp(winF.chestPos, Math.min(1, dt * 6));
      this.applyCameraShake();
      return;
    }

    if (this.phase === 'intro') {
      const ang = this.elapsed * 0.8;
      const mid = p.chestPos.clone().lerp(e.chestPos, 0.5);
      const targetPos = mid.clone().add(new THREE.Vector3(Math.sin(ang) * 14, 4.2, Math.cos(ang) * 14));
      this.camPos.lerp(targetPos, Math.min(1, dt * 4));
      this.camLook.lerp(mid, Math.min(1, dt * 6));
      this.applyCameraShake();
      return;
    }

    // 掐脖举起蒸馏 / 狠狠摔投 电影感侧仰特写镜头
    const grabber =
      p.state === 'grab_distill' || p.state === 'grab_throw'
        ? p
        : e.state === 'grab_distill' || e.state === 'grab_throw'
          ? e
          : null;
    if (grabber) {
      const victim = grabber === p ? e : p;
      const mid = grabber.chestPos.clone().lerp(victim.chestPos, 0.45);
      const axis = victim.pos.clone().sub(grabber.pos).setY(0);
      if (axis.lengthSq() < 0.01) axis.copy(grabber.forward);
      else axis.normalize();
      const side = new THREE.Vector3(-axis.z, 0, axis.x);
      const desired = mid
        .clone()
        .addScaledVector(side, 5.4)
        .addScaledVector(axis, 1.3)
        .add(new THREE.Vector3(0, 0.35, 0));
      const safe = this.arena.clampCameraFromObstacles(mid, desired);
      this.camPos.lerp(safe, Math.min(1, dt * 10));
      this.camLook.lerp(mid.clone().add(new THREE.Vector3(0, 0.35, 0)), Math.min(1, dt * 12));
      this.applyCameraShake();
      return;
    }

    // AI vs AI 观战模式：非导播机位（锁定 1P / 锁定 2P / 上帝俯瞰）直接响应；
    // broadcast 导播模式则延后到大招/必杀/变身分镜系统之后，完整呈现变身特写、能量球追踪与光波广角轰击！
    if (this.mode === 'ai_vs_ai' && this.spectatorCamMode !== 'broadcast') {
      const camMode = this.spectatorCamMode;
      if (camMode === 'overhead') {
        const mid = p.chestPos.clone().lerp(e.chestPos, 0.5);
        const dist = Math.max(6, p.pos.distanceTo(e.pos));
        const ang = this.elapsed * 0.14;
        const desiredCam = mid
          .clone()
          .add(new THREE.Vector3(Math.sin(ang) * (18 + dist * 0.4), 26 + dist * 0.35, Math.cos(ang) * (18 + dist * 0.4)));
        const safe = this.arena.clampCameraFromObstacles(mid, desiredCam);
        this.camPos.lerp(safe, Math.min(1, dt * 4.5));
        this.camLook.lerp(mid, Math.min(1, dt * 6));
        this.applyCameraShake();
        return;
      }
      if (camMode === 'follow_p1' || camMode === 'follow_p2') {
        const focus = camMode === 'follow_p1' ? p : e;
        const other = camMode === 'follow_p1' ? e : p;
        const toOther = other.pos.clone().sub(focus.pos).setY(0);
        const d = Math.max(2, toOther.length());
        toOther.normalize();
        const right = new THREE.Vector3(-toOther.z, 0, toOther.x);
        const followD = THREE.MathUtils.clamp(6.8 + d * 0.16, 6.8, 14.5);
        const desiredCam = focus.pos
          .clone()
          .addScaledVector(toOther, -followD)
          .addScaledVector(right, 1.9)
          .add(new THREE.Vector3(0, 3.0 + Math.max(0, (focus.pos.y - other.pos.y) * 0.12), 0));
        const desiredLook = focus.chestPos.clone().lerp(other.chestPos, 0.62);
        const safe = this.arena.clampCameraFromObstacles(desiredLook, desiredCam);
        this.camPos.lerp(safe, Math.min(1, dt * 8));
        this.camLook.lerp(desiredLook, Math.min(1, dt * 9.5));
        this.applyCameraShake();
        return;
      }
    }

    // 大招/必杀/变身分镜导演系统：
    // 1) 变身：前 0.55s 高光特写自己 → 冲击波爆发后拉远展示全景
    // 2) 必杀/终极奥义：先给自己 0.42s / 0.58s 帅气高光起手特写 → 立刻切向弹道/光束侧景或对手受击震撼视角！
    const isSuperState = (st: FighterState) =>
      st === 'super_charge' || st === 'ult_charge' || st === 'super_fire' || st === 'ult_fire' || st === 'transform';
    const caster = isSuperState(p.state) ? p : isSuperState(e.state) ? e : null;
    if (caster) {
      const victim = caster === p ? e : p;
      const isTransform = caster.state === 'transform';
      const isUlt = caster.state === 'ult_charge' || caster.state === 'ult_fire';
      const key = `${caster.profile.id}:${isTransform ? 'tf' : isUlt ? 'ult' : 'sup'}`;
      if (this.superCamKey !== key) {
        this.superCamKey = key;
        this.superCamElapsed = 0;
      } else {
        this.superCamElapsed += dt;
      }

      const highlightDur = isTransform ? 0.55 : isUlt ? 0.58 : 0.42;
      const axis = victim.pos.clone().sub(caster.pos).setY(0);
      if (axis.lengthSq() < 0.01) axis.copy(caster.forward);
      else axis.normalize();
      const side = new THREE.Vector3(-axis.z, 0, axis.x);

      if (this.superCamElapsed < highlightDur) {
        // 第一幕：施法者低角度高光近景特写
        const sideCaster = new THREE.Vector3(Math.cos(caster.yaw), 0, -Math.sin(caster.yaw));
        const distF = isTransform ? 3.2 : 3.9;
        const closePos = caster.chestPos
          .clone()
          .addScaledVector(caster.forward, distF)
          .addScaledVector(sideCaster, isTransform ? 1.4 : 2.0)
          .add(new THREE.Vector3(0, 0.35, 0));
        const safeClose = this.arena.clampCameraFromObstacles(caster.chestPos, closePos);
        this.camPos.lerp(safeClose, Math.min(1, dt * 11));
        this.camLook.lerp(caster.chestPos, Math.min(1, dt * 14));
        this.applyCameraShake();
        return;
      }

      if (isTransform) {
        // 变身第二幕：拉远展示震飞全景
        const widePos = caster.chestPos
          .clone()
          .addScaledVector(side, 8.8)
          .addScaledVector(axis, -2.5)
          .add(new THREE.Vector3(0, 2.8, 0));
        const safeWide = this.arena.clampCameraFromObstacles(caster.chestPos, widePos);
        this.camPos.lerp(safeWide, Math.min(1, dt * 8.5));
        this.camLook.lerp(caster.chestPos.clone().lerp(victim.chestPos, 0.35), Math.min(1, dt * 10));
        this.applyCameraShake();
        return;
      }

      // 第二幕 A：若场上有施法者的巨型能量球，跟随能量球望向对手！
      const energyBall = this.effects.projectiles.find((pr) => pr.owner === caster.profile.id && pr.isEnergyBall);
      if (energyBall) {
        const ballDir = victim.chestPos.clone().sub(energyBall.pos).setY(0);
        if (ballDir.lengthSq() < 0.01) ballDir.copy(axis);
        else ballDir.normalize();
        const ballSide = new THREE.Vector3(-ballDir.z, 0, ballDir.x);
        const targetCam = energyBall.pos
          .clone()
          .addScaledVector(ballDir, -7.2)
          .addScaledVector(ballSide, 5.4)
          .add(new THREE.Vector3(0, 2.4, 0));
        const targetLook = victim.chestPos.clone().lerp(energyBall.pos, 0.28);
        const safe = this.arena.clampCameraFromObstacles(targetLook, targetCam);
        this.camPos.lerp(safe, Math.min(1, dt * 9.0));
        this.camLook.lerp(targetLook, Math.min(1, dt * 11));
        this.applyCameraShake();
        return;
      }

      // 第二幕 B：若场上有施法者的光束，切至偏对手一侧的影院广角，完整展现光波轰击对手！
      const activeBeam = caster.activeBeamRef as ActiveBeam | null;
      if (activeBeam) {
        const dBeam = Math.max(4, caster.pos.distanceTo(victim.pos));
        const targetCam = victim.chestPos
          .clone()
          .addScaledVector(side, THREE.MathUtils.clamp(6.8 + dBeam * 0.22, 7.2, 13.5))
          .addScaledVector(axis, 2.6)
          .add(new THREE.Vector3(0, 2.2, 0));
        const targetLook = victim.chestPos.clone().lerp(caster.chestPos, 0.24);
        const safe = this.arena.clampCameraFromObstacles(targetLook, targetCam);
        this.camPos.lerp(safe, Math.min(1, dt * 8.5));
        this.camLook.lerp(targetLook, Math.min(1, dt * 10));
        this.applyCameraShake();
        return;
      }

      // 第二幕 C：彗星雨 / 天降光柱 / 终章轰炸 / 追踪弹幕（即使仍停在 ult_charge/super_charge！）：
      // 干脆利落切至对手身旁低仰角广角受击机位，直击对手头顶/四周漫天炸裂！
      const targetCam = victim.chestPos
        .clone()
        .addScaledVector(axis, 7.2)
        .addScaledVector(side, 5.2)
        .add(new THREE.Vector3(0, 2.1, 0));
      const targetLook = victim.chestPos.clone().add(new THREE.Vector3(0, 0.6, 0));
      const safe = this.arena.clampCameraFromObstacles(targetLook, targetCam);
      this.camPos.lerp(safe, Math.min(1, dt * 9.5));
      this.camLook.lerp(targetLook, Math.min(1, dt * 12));
      this.applyCameraShake();
      return;
    } else {
      this.superCamKey = '';
      this.superCamElapsed = 0;
    }

    // 电影感多机位自动导播（观战 broadcast 模式，位于大招/变身分镜之后，平稳切换不抽搐！）
    if (this.mode === 'ai_vs_ai' && this.spectatorCamMode === 'broadcast') {
      this.broadcastShotTimer -= dt;
      if (this.broadcastShotTimer <= 0) {
        const shots: Array<typeof this.broadcastShot> = ['wide', 'over_p1', 'over_p2', 'low_hero', 'high_angle'];
        const pool = shots.filter((s) => s !== this.broadcastShot);
        this.broadcastShot = pool[Math.floor(Math.random() * pool.length)];
        this.broadcastShotTimer = 3.5 + Math.random() * 1.7;
      }
      const mid = p.chestPos.clone().lerp(e.chestPos, 0.5);
      const axis = e.pos.clone().sub(p.pos).setY(0);
      const d = Math.max(3.0, axis.length());
      if (axis.lengthSq() < 0.01) axis.set(1, 0, 0);
      else axis.normalize();
      const side = new THREE.Vector3(-axis.z, 0, axis.x);
      let desiredCam: THREE.Vector3;
      let desiredLook = mid;

      if (this.broadcastShot === 'over_p1') {
        desiredCam = p.pos.clone().addScaledVector(axis, -THREE.MathUtils.clamp(6.8 + d * 0.14, 6.8, 12.5)).addScaledVector(side, 2.2).add(new THREE.Vector3(0, 3.0, 0));
        desiredLook = p.chestPos.clone().lerp(e.chestPos, 0.62);
      } else if (this.broadcastShot === 'over_p2') {
        desiredCam = e.pos.clone().addScaledVector(axis, THREE.MathUtils.clamp(6.8 + d * 0.14, 6.8, 12.5)).addScaledVector(side, -2.2).add(new THREE.Vector3(0, 3.0, 0));
        desiredLook = e.chestPos.clone().lerp(p.chestPos, 0.62);
      } else if (this.broadcastShot === 'low_hero') {
        const sideDist = THREE.MathUtils.clamp(6.6 + d * 0.44, 7.6, 18.0);
        desiredCam = mid.clone().addScaledVector(side, sideDist).add(new THREE.Vector3(0, 1.35, 0));
        desiredLook = mid.clone().add(new THREE.Vector3(0, 0.85, 0));
      } else if (this.broadcastShot === 'high_angle') {
        const ang = this.elapsed * 0.18;
        desiredCam = mid.clone().add(new THREE.Vector3(Math.sin(ang) * (13 + d * 0.45), 14 + d * 0.25, Math.cos(ang) * (13 + d * 0.45)));
      } else {
        const drift = Math.sin(this.elapsed * 0.24) * 0.35;
        const sideDist = THREE.MathUtils.clamp(8.5 + d * 0.56, 9.4, 24.0);
        desiredCam = mid
          .clone()
          .addScaledVector(side, sideDist * Math.cos(drift))
          .addScaledVector(axis, sideDist * Math.sin(drift) * 0.45)
          .add(new THREE.Vector3(0, 3.2 + Math.min(4.8, d * 0.12), 0));
      }
      const safe = this.arena.clampCameraFromObstacles(desiredLook, desiredCam);
      this.camPos.lerp(safe, Math.min(1, dt * 4.2));
      this.camLook.lerp(desiredLook, Math.min(1, dt * 5.8));
      this.applyCameraShake();
      return;
    }

    // 丢失锁定 / 致盲时切换为自由随身朝向视角！
    if (!p.lockedOn || p.blindTimer > 0) {
      const fwd = p.forward.clone().setY(0);
      if (fwd.lengthSq() < 0.01) fwd.set(0, 0, 1);
      else fwd.normalize();
      const freeCam = p.pos.clone().addScaledVector(fwd, -7.8).add(new THREE.Vector3(0, 3.1, 0));
      const freeLook = p.chestPos.clone().addScaledVector(fwd, 9.0);
      const safeFree = this.arena.clampCameraFromObstacles(freeLook, freeCam);
      this.camPos.lerp(safeFree, Math.min(1, dt * 6.5));
      this.camLook.lerp(freeLook, Math.min(1, dt * 8.0));
      this.applyCameraShake();
      return;
    }

    // 经典 3D 过肩追尾锁定镜头（动态切肩 + 挡墙自动转正 + 致盲脱锁 + 后脑防穿模平面！）
    const toEnemy = e.pos.clone().sub(p.pos).setY(0);
    const dist = Math.max(2, toEnemy.length());
    toEnemy.normalize();
    const right = new THREE.Vector3(-toEnemy.z, 0, toEnemy.x);

    // 1) 动态左右切肩：随角色横移速度自然滑向外侧肩后，左绕圈不再挡脸！
    const sideTarget =
      this.chaseCamTimer > 0
        ? 1.15
        : THREE.MathUtils.clamp(1.9 - p.vel.dot(right) * 0.14, -1.9, 1.9);
    this.camSideBias = THREE.MathUtils.lerp(this.camSideBias, sideTarget, Math.min(1, dt * 4.5));

    const followDist = this.chaseCamTimer > 0
      ? 5.0
      : THREE.MathUtils.clamp(6.8 + dist * 0.16, 6.8, 16.5);
    const desiredCam = p.pos
      .clone()
      .addScaledVector(toEnemy, -followDist)
      .addScaledVector(right, this.camSideBias)
      .add(new THREE.Vector3(0, 3.0 + Math.max(0, (p.pos.y - e.pos.y) * 0.12), 0));

    // 致盲脱锁期间降低对敌注视权重，改为沿自身朝向自由望前！
    let desiredLook =
      p.blindTimer > 0
        ? p.chestPos.clone().addScaledVector(p.forward, 8.0)
        : p.chestPos.clone().lerp(e.chestPos, 0.62);
    const verticalLift = THREE.MathUtils.clamp((p.pos.y - e.pos.y) * 0.22, -1.6, 3.8);
    desiredCam.y += verticalLift;
    // 贴身连段时镜头平滑移至斜侧，避免近处角色挡住对手和拳脚。
    if (dist < 4.5 && this.chaseCamTimer <= 0) {
      const light = p.state === 'attack' || e.state === 'attack';
      const range = Math.hypot(dist, p.pos.y - e.pos.y);
      const weight = 1 - THREE.MathUtils.smoothstep(range, 2.3, 4.5);
      const side = p.chestPos.lerp(e.chestPos, .58).addScaledVector(right, 3.55).addScaledVector(toEnemy, -2.05);
      side.y += .83;
      // 近距离先让出视线，起手后再推近，避免第一拳被后脑挡住。
      desiredCam.lerp(side, weight * (light ? 1 : .58));
    }
    const safeCam = this.arena.clampCameraFromObstacles(desiredLook, desiredCam);
    // 2) 挡墙拉近自动对准对手（TurnToOpponent）
    const obsClip = safeCam.distanceTo(desiredCam);
    if (obsClip > 0.6 && p.blindTimer <= 0) {
      desiredLook = desiredLook.clone().lerp(e.chestPos, Math.min(0.85, obsClip * 0.15));
    }
    // 3) 后脑安全距钳制（KeepBehindHead）：防止贴墙穿入玩家大头！
    const headDist = safeCam.distanceTo(p.chestPos);
    if (headDist < 2.2) {
      const pushOut = safeCam.clone().sub(p.chestPos);
      if (pushOut.lengthSq() < 0.01) pushOut.copy(toEnemy).negate();
      safeCam.copy(p.chestPos).add(pushOut.normalize().multiplyScalar(2.2));
    }
    this.camPos.lerp(safeCam, Math.min(1, dt * 8.2));
    this.camLook.lerp(desiredLook, Math.min(1, dt * 9.5));
    this.applyCameraShake();
  }

  /** 丢失锁定与气息搜敌系统 */
  private updateLockOnSystem(p: Fighter, e: Fighter, dt: number): void {
    const blocked = this.arena.isLineOfSightBlocked(p.chestPos, e.chestPos);
    p.sightBlocked = blocked;
    e.sightBlocked = blocked;
    const dist = p.pos.distanceTo(e.pos);

    const pairs: Array<[Fighter, Fighter, boolean]> = [
      [p, e, true],
      [e, p, false],
    ];
    for (const [self, foe, isP] of pairs) {
      if (self.relockCooldown > 0) self.relockCooldown = Math.max(0, self.relockCooldown - dt);

      if (self.lockedOn) {
        if (self.blindTimer > 0) {
          self.lockedOn = false;
          self.sightBlockedTimer = 0;
          self.searchAngle = 0.5;
          self.searchRange = 18;
          self.searchElapsed = 0;
          self.relockCooldown = 0.45;
          if (isP && this.mode !== 'ai_vs_ai') this.sound.playUI();
          continue;
        }
        if (blocked && dist > 11.0 && !self.isBusyLocked()) {
          self.sightBlockedTimer += dt;
          const threshold = foe.vanishBlinkTimer > 0 || foe.isHyperDashing ? 0.25 : 0.72;
          if (self.sightBlockedTimer >= threshold) {
            self.lockedOn = false;
            self.sightBlockedTimer = 0;
            self.searchAngle = 0.5;
            self.searchRange = 18;
            self.searchElapsed = 0;
            self.relockCooldown = 0.45;
            if (isP && this.mode !== 'ai_vs_ai') this.sound.playUI();
          }
        } else {
          self.sightBlockedTimer = Math.max(0, self.sightBlockedTimer - dt * 2.0);
        }
      } else if (self.relockCooldown <= 0 && self.blindTimer <= 0) {
        let relocked = false;
        // 1) 近距自动重锁
        if ((dist < 10.5 && !blocked) || dist < 5.5) {
          relocked = true;
        }
        // 2) 正面视野无遮挡重锁（±52°）
        const toFoe = foe.pos.clone().sub(self.pos).setY(0);
        const fwd = self.forward.clone().setY(0);
        let relAngle = Math.PI;
        if (toFoe.lengthSq() > 0.01 && fwd.lengthSq() > 0.01) {
          relAngle = Math.acos(Math.min(1, Math.max(-1, fwd.normalize().dot(toFoe.normalize()))));
        }
        if (!relocked && !blocked && dist < 42 && relAngle <= THREE.MathUtils.degToRad(52)) {
          relocked = true;
        }
        // 3) 气息搜索窗口扩展（聚气时 2x 加速）
        if (!relocked && (self.state === 'idle' || self.state === 'move' || self.state === 'charge')) {
          const boost = self.state === 'charge' ? 2.0 : 1.0;
          self.searchAngle = Math.min(Math.PI, self.searchAngle + 1.45 * boost * dt);
          self.searchRange = Math.min(95, self.searchRange + 48 * boost * dt);
          self.searchElapsed += boost * dt;
          const effRange = self.searchRange * (0.15 + 0.85 * (1 - relAngle / Math.PI));
          if (relAngle <= self.searchAngle && dist < effRange && (!blocked || self.searchElapsed >= 1.15)) {
            relocked = true;
          }
        }
        if (relocked) {
          self.lockedOn = true;
          self.sightBlockedTimer = 0;
          self.searchAngle = 0.5;
          self.searchRange = 18;
          self.searchElapsed = 0;
          self.faceTowards(foe.pos, 1);
          if (isP && this.mode !== 'ai_vs_ai') {
            this.sound.playUI();
            this.effects.spawnShockwaveRing(self.chestPos, '#7fe7ff', 0.28, 12, 0.2, true);
          }
        }
      }
    }
  }

  private applyCameraShake(): void {
    const dt = Math.max(0.001, Math.min(0.05, this.lastFrameDt));
    let amp = 0;
    for (let i = this.shakeSlots.length - 1; i >= 0; i--) {
      const s = this.shakeSlots[i];
      const cur = s.total > 0 ? s.strength * (s.remaining / s.total) : 0;
      if (cur > amp) amp = cur;
      s.remaining -= dt;
      if (s.remaining <= 0) this.shakeSlots.splice(i, 1);
    }
    const sx = (Math.random() - 0.5) * amp;
    const sy = (Math.random() - 0.5) * amp;
    const sz = (Math.random() - 0.5) * amp * 0.5;
    this.camera.position.set(this.camPos.x + sx, this.camPos.y + sy, this.camPos.z + sz);
    this.camera.lookAt(this.camLook);
    // 全机位统一防遮挡：无论战斗/观战/特写/对波/抓取/KO，只要建筑或山体挡在镜头与角色之间就平滑淡出
    if (this.phase !== 'menu' && this.fighters) {
      const targets =
        this.mode !== 'ai_vs_ai' && !this.player.lockedOn
          ? [this.player.chestPos]
          : [this.player.chestPos, this.enemy.chestPos];
      this.arena.updateCameraOcclusion(this.camera.position, targets, dt);
    }
    // 同时叠加微小俯仰/偏航旋转抖动，远距大招震感依然扎实！
    if (amp > 0.005) {
      this.camera.rotation.x += (Math.random() - 0.5) * amp * 0.028;
      this.camera.rotation.y += (Math.random() - 0.5) * amp * 0.028;
    }
    // FOV Punch：命中顿帧期间锁定镜头推进定格，顿帧结束后弹性回弹至基础视野
    const targetFov = this.phase === 'menu' ? this.baseFov : this.baseFov + this.fovPunch;
    if (Math.abs(this.camera.fov - targetFov) > 0.02) {
      const lerpRate = targetFov < this.camera.fov ? 28 : 11;
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, Math.min(1, dt * lerpRate));
      this.camera.updateProjectionMatrix();
    }
    if (this.hitstop <= 0 && this.fovPunch < -0.01) {
      this.fovPunch = THREE.MathUtils.lerp(this.fovPunch, 0, Math.min(1, dt * 10));
      if (Math.abs(this.fovPunch) < 0.03) this.fovPunch = 0;
    }
  }

  /** 计算敌人在屏幕视野外时的边缘方向三角箭头位置与旋转角（无任何文字！） */
  private computeOffscreenEnemy(): HudSnapshot['offscreenEnemy'] {
    if (this.phase !== 'fight' || !this.fighters) return null;
    const e = this.enemy;
    const proj = e.chestPos.clone().project(this.camera);
    const behind = proj.z > 1;
    let nx = proj.x;
    let ny = proj.y;
    if (!behind && Math.abs(nx) <= 0.96 && Math.abs(ny) <= 0.96) {
      return null;
    }
    if (behind) {
      nx = -nx;
      ny = -ny;
    }
    const len = Math.max(0.001, Math.hypot(nx, ny));
    const ux = nx / len;
    const uy = ny / len;
    const xPct = THREE.MathUtils.clamp(50 + ux * 44, 5, 95);
    const yPct = THREE.MathUtils.clamp(50 - uy * 40, 10, 90);
    const angleDeg = (Math.atan2(-uy, ux) * 180) / Math.PI;
    return {
      active: true,
      xPct,
      yPct,
      angleDeg,
      color: e.getThemeColors().outer,
    };
  }

  public getTouchEditorConfig(): { touchLayout: TouchLayout; keyBindings: KeyBindings } {
    return {
      touchLayout: { ...this.touchLayout, positions: { ...this.touchLayout.positions } },
      keyBindings: { ...this.keyBindings },
    };
  }

  private emitHud(): void {
    if (!this.fighters) return;
    const p = this.player;
    const e = this.enemy;
    const pHud = p.getHudState();
    // 动态同步当前自定义键位标签到技能栏
    for (const chip of pHud.skillChips) {
      if (chip.slot) {
        chip.key = formatSlotKey(chip.slot, this.keyBindings);
      }
    }
    this.callbacks.onHudUpdate({
      phase: this.phase,
      mode: this.mode,
      playerId: this.playerId,
      enemyId: this.enemyId,
      timer: Math.ceil(this.roundTimer),
      winner: this.winner,
      player: pHud,
      enemy: e.getHudState(),
      bannerText: this.bannerText,
      bannerSub: this.bannerSub,
      bannerColor: this.bannerColor,
      bannerKey: this.bannerKey,
      clashActive: this.clashActive,
      clashKind: this.clashKind,
      clashProgress: this.clashProgress,
      clashMashCount: this.clashMashCount,
      clashPlayerMul: Number((1 + p.getFormTier() * 0.22).toFixed(2)),
      clashEnemyMul: Number((1 + e.getFormTier() * 0.22).toFixed(2)),
      unlimitedTime: this.unlimitedTime,
      paused: this.paused,
      muted: this.sound.muted,
      playerBlindAlpha: p.blindTimer > 0 ? Math.min(0.92, p.blindTimer * 0.75) : 0,
      playerLockedOn: p.lockedOn,
      playerSightBlocked: p.sightBlocked,
      playerSearchProgress: p.lockedOn ? 1 : Math.min(1, Math.max(0, p.searchElapsed / 1.15)),
      timeStopActive: p.timeStopTimer > 0 || e.timeStopTimer > 0,
      ricePersonaEnabled: this.ricePersonaEnabled,
      mobileControlsMode: this.mobileControlsMode,
      subtitleText: this.subtitleText,
      subtitleSpeaker: this.subtitleSpeaker,
      subtitleColor: this.subtitleColor,
      subtitleKey: this.subtitleKey,
      kiPopupText: this.kiPopupText,
      kiPopupKey: this.kiPopupKey,
      previewForms: { ...this.previewForms },
      keyBindings: { ...this.keyBindings },
      touchLayout: { ...this.touchLayout, positions: { ...this.touchLayout.positions } },
      mapId: this.mapId,
      destructionPct: Math.round(this.arena.destructionPct * 100),
      battleStats: this.finalBattleStats,
      trainingSandbox: { ...this.trainingSandbox },
      showMobileSkillShortcuts: this.showMobileSkillShortcuts,
      aiPersonality: this.aiPersonality,
      aiVsAiTier: this.aiVsAiTier,
      aiVsAiP1Tier: this.aiVsAiP1Tier,
      aiVsAiP2Tier: this.aiVsAiP2Tier,
      aiVsAiP1Personality: this.aiVsAiP1Personality,
      aiVsAiP2Personality: this.aiVsAiP2Personality,
      spectatorCamMode: this.spectatorCamMode,
      spectatorSpeed: this.spectatorSpeed,
      audioSettings: { ...this.sound.audioSettings },
      hasKoReplay: this.koReplayFrames.length >= 2,
      koReplayActive: this.koReplayActive,
      offscreenEnemy: this.computeOffscreenEnemy(),
    });
  }
}
