import * as THREE from 'three';
import { FighterAI } from './ai';
import { buildArena, type ArenaHandles } from './arena';
import { SoundEngine } from './audio';
import { startTransformation, tryCastClaudeSkill, type SkillRuntimeHost } from './bt3Skills';
import { startDeepSeekTransformation, tryCastDeepSeekSkill } from './deepseekSkills';
import CLAUDE_MOVESET from './data/claudeMoveset';
import { DEEPSEEK_CONFIG, pickRiceLine } from './data/deepseekData';
import type { DerivationTrigger, SkillSlot } from './data/movesetTypes';
import { EffectsManager, type ActiveBeam } from './effects';
import { Fighter, type FighterInput } from './fighter';
import { loadFighterRig } from './modelLoader';
import {
  DEFAULT_KEY_BINDINGS,
  DEFAULT_TOUCH_LAYOUT,
  loadKeyBindings,
  loadTouchLayout,
  saveKeyBindings,
  saveTouchLayout,
  type BindableAction,
  type KeyBindings,
  type TouchLayout,
} from './keyBindings';
import {
  FIGHTER_PROFILES,
  type AnyFormId,
  type FighterId,
  type GameMode,
  type GamePhase,
  type HudSnapshot,
  type MobileControlsMode,
} from './types';

interface ScheduledEvent {
  delay: number;
  ownerId: FighterId;
  fn: () => void;
}

export interface EngineCallbacks {
  onHudUpdate: (snapshot: HudSnapshot) => void;
  onLoadProgress: (pct: number, label: string) => void;
  onFlash: (color: string, opacity: number) => void;
}

export class SparkingEngine {
  private canvas: HTMLCanvasElement;
  private fxCanvas: HTMLCanvasElement;
  private callbacks: EngineCallbacks;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private arena: ArenaHandles;
  private effects: EffectsManager;
  private sound = new SoundEngine();
  private ai = new FighterAI();

  private fighters: Record<FighterId, Fighter> | null = null;
  private playerId: FighterId = 'claude';
  private enemyId: FighterId = 'deepseek';
  private mode: GameMode = 'pve';
  private phase: GamePhase = 'menu';

  private elapsed = 0;
  private lastTime = 0;
  private rafId = 0;
  private hudTimer = 0;
  private phaseTimer = 0;
  private roundTimer = 180;
  private winner: FighterId | null = null;

  // 打击感系统
  private hitstop = 0;
  private shakeIntensity = 0;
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

  // 白米饭鲸鱼娘人格层 & 语音字幕 & 干饭弹字 & 手机端设置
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
  };
  private paused = false;

  // 手机端虚拟输入状态（独立 pointerId 追踪）
  private virtualMove = { forward: 0, right: 0, up: 0 };
  private virtualHolds = { dash: false, charge: false, guard: false };
  private keyBindings: KeyBindings = loadKeyBindings();
  private touchLayout: TouchLayout = loadTouchLayout();
  private suspendKeys = false;

  // 经典 Beam Clash 对波状态
  private clashActive = false;
  private clashProgress = 0.5;
  private clashTimer = 0;
  private clashMashCount = 0;
  private playerBeam: ActiveBeam | null = null;
  private enemyBeam: ActiveBeam | null = null;

  // BT3 组合输入状态
  private keys = new Set<string>();
  private heavyDownAt = 0;
  private blastDownAt = 0;
  private transformDownAt = 0;
  private lastTransformTapAt = 0;
  private transformRevertFired = false;
  private queued: {
    attack: boolean;
    heavyPressed: boolean;
    heavyReleased: boolean;
    heavyHoldMs: number;
    blastPressed: boolean;
    blastReleased: boolean;
    blastHoldMs: number;
    guardPressed: boolean;
    dashPressed: boolean;
    perception: boolean;
    skillSlot: SkillSlot | null;
    transformAction: 'next' | 'skip' | 'revert' | null;
  } = {
    attack: false,
    heavyPressed: false,
    heavyReleased: false,
    heavyHoldMs: 0,
    blastPressed: false,
    blastReleased: false,
    blastHoldMs: 0,
    guardPressed: false,
    dashPressed: false,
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
    this.renderer.toneMappingExposure = 1.08;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x88b9e6, 0.0042);

    this.camera = new THREE.PerspectiveCamera(56, window.innerWidth / window.innerHeight, 0.1, 450);

    // 灯光（主要服务于擂台和浮空岩柱，角色本体由定制 Cel Shader 渲染）
    const hemi = new THREE.HemisphereLight(0xdff2ff, 0x73563c, 0.95);
    const sun = new THREE.DirectionalLight(0xfff1d6, 1.35);
    sun.position.set(22, 34, 18);
    this.scene.add(hemi, sun);

    this.arena = buildArena();
    this.scene.add(this.arena.group);

    this.effects = new EffectsManager(fxCanvas);
    this.scene.add(this.effects.group);

    this.handleResize();
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    canvas.addEventListener('mousedown', this.handleMouseDown);
    canvas.addEventListener('contextmenu', this.handleContextMenu);
  }

  private dragonLoadPromise: Promise<void> | null = null;
  private dragonReady = false;

  public async init(): Promise<void> {
    this.callbacks.onLoadProgress(5, '正在连接星芒与深海模型...');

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
    // 先用 claude/deepseek 占位，Silveria 在进入首页后后台静默懒加载！
    this.fighters = { claude, deepseek, dragon: claude };

    this.positionForMenu();
    this.callbacks.onLoadProgress(100, '准备就绪！');

    this.lastTime = performance.now();
    this.emitHud();
    this.loop(this.lastTime);

    // 后台懒加载第三角色 Silveria，不阻塞首屏进入
    this.ensureDragonLoaded();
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

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    this.canvas.removeEventListener('mousedown', this.handleMouseDown);
    this.canvas.removeEventListener('contextmenu', this.handleContextMenu);
    this.sound.stopCharge();
    this.sound.stopBeam();
    this.renderer.dispose();
  }

  public selectPlayer(id: FighterId): void {
    this.sound.unlock();
    this.sound.playUI();
    if (id === 'dragon' && !this.dragonReady) {
      this.showBanner('正在加载 SILVERIA...', '请稍候 1~2 秒', '#c884ff', 1.4);
      this.ensureDragonLoaded().then(() => {
        if (!this.dragonReady) return;
        this.playerId = 'dragon';
        this.enemyId = 'claude';
        this.positionForMenu();
        this.emitHud();
      });
      return;
    }
    this.playerId = id;
    if (id === 'dragon') this.enemyId = 'claude';
    else if (id === 'claude') this.enemyId = 'deepseek';
    else this.enemyId = this.dragonReady ? 'dragon' : 'claude';
    this.positionForMenu();
    this.emitHud();
  }

  public selectMode(mode: GameMode): void {
    this.sound.unlock();
    this.sound.playUI();
    this.mode = mode;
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
    const prevCode = this.keyBindings[action];
    // 防冲突：若新键已被别的动作占用，则自动互换
    for (const k of Object.keys(this.keyBindings) as BindableAction[]) {
      if (k !== action && this.keyBindings[k] === code) {
        this.keyBindings[k] = prevCode;
      }
    }
    this.keyBindings[action] = code;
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
    this.touchLayout = { ...this.touchLayout, ...patch };
    saveTouchLayout(this.touchLayout);
    this.emitHud();
  }

  public resetTouchLayout(): void {
    this.touchLayout = { ...DEFAULT_TOUCH_LAYOUT };
    saveTouchLayout(this.touchLayout);
    this.sound.playUI();
    this.emitHud();
  }

  public setSuspendKeys(suspend: boolean): void {
    this.suspendKeys = suspend;
  }

  public setPreviewForm(id: FighterId, form: AnyFormId): void {
    if (!this.fighters) return;
    this.previewForms[id] = form;
    const f = this.fighters[id];
    if (f && (f.isClaude || f.isDeepSeek)) {
      f.setForm(form);
      this.sound.playSparkingBurst();
      this.effects.spawnShockwaveRing(f.chestPos, f.getThemeColors().outer, 0.5, 22, 0.36, true);
    }
    this.emitHud();
  }

  public setPaused(p: boolean): void {
    this.paused = p;
    if (p) {
      this.sound.stopCharge();
      this.sound.stopBeam();
    }
    this.emitHud();
  }

  public setVirtualMove(forward: number, right: number, up?: number): void {
    this.virtualMove.forward = forward;
    this.virtualMove.right = right;
    if (up !== undefined) this.virtualMove.up = up;
  }

  public setVirtualUp(up: number): void {
    this.virtualMove.up = up;
  }

  public setVirtualHold(btn: 'dash' | 'charge' | 'guard', held: boolean): void {
    this.sound.unlock();
    this.virtualHolds[btn] = held;
    if (held) {
      if (btn === 'dash') this.queued.dashPressed = true;
      if (btn === 'guard') this.queued.guardPressed = true;
    }
  }

  public triggerVirtualPress(btn: 'attack' | 'heavy' | 'blast' | 'perception'): void {
    if (this.phase === 'clash') {
      this.registerClashMash();
      return;
    }
    this.sound.unlock();
    if (btn === 'attack') this.queued.attack = true;
    if (btn === 'heavy') this.queued.heavyPressed = true;
    if (btn === 'blast') this.queued.blastPressed = true;
    if (btn === 'perception') this.queued.perception = true;
  }

  public triggerVirtualRelease(btn: 'heavy' | 'blast', holdMs: number): void {
    if (btn === 'heavy') {
      this.queued.heavyReleased = true;
      this.queued.heavyHoldMs = holdMs;
    } else {
      this.queued.blastReleased = true;
      this.queued.blastHoldMs = holdMs;
    }
  }

  public triggerVirtualSkill(slot: SkillSlot): void {
    if (this.phase === 'clash') {
      this.registerClashMash();
      return;
    }
    this.sound.unlock();
    this.queued.skillSlot = slot;
  }

  public triggerVirtualTransform(mode: 'next' | 'skip' | 'revert'): void {
    this.sound.unlock();
    this.queued.transformAction = mode;
  }

  public returnToMenu(): void {
    this.sound.unlock();
    this.sound.playUI();
    this.sound.stopCharge();
    this.sound.stopBeam();
    this.paused = false;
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
    this.positionForMenu();
    this.emitHud();
  }

  public startBattle(): void {
    if (!this.fighters) return;
    this.sound.unlock();
    this.sound.playSparkingBurst();
    this.paused = false;
    this.effects.clearAll();
    this.scheduledEvents = [];
    this.clashActive = false;
    this.playerBeam = null;
    this.enemyBeam = null;
    this.winner = null;
    this.roundTimer = 180;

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
      this.showSubtitle('DEEPSEEK', pickRiceLine('intro') || '开饭了，鱼片。先干饭，再干活。', '#67e7ff', 2.0);
    }

    this.phase = 'intro';
    this.phaseTimer = 1.65;
    this.showBanner('READY?', `${p.profile.name} VS ${e.profile.name}`, p.getThemeColors().outer, 1.0);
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
      fighter.rig.root.visible = id === this.playerId || id === this.enemyId;
    }
  }

  private positionForMenu(): void {
    if (!this.fighters) return;
    this.syncFighterVisibility();
    this.player.reset(-2.8, 0, 1.0, Math.atan2(5.6, -2.0));
    this.enemy.reset(2.8, 0, -1.0, Math.atan2(-5.6, 2.0));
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
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.effects.resize(w, h);
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (this.suspendKeys) return;
    const kb = this.keyBindings;
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code) || e.code === kb.up) {
      e.preventDefault();
    }
    this.sound.unlock();
    const firstPress = !this.keys.has(e.code);
    this.keys.add(e.code);
    const now = performance.now();

    if (!firstPress) return;

    if (this.phase === 'clash') {
      if (
        e.code === kb.light ||
        e.code === kb.heavy ||
        e.code === kb.ki ||
        e.code === kb.charge ||
        e.code === kb.up ||
        e.code === 'Space'
      ) {
        this.registerClashMash();
      }
      return;
    }

    const lHeld = this.keys.has(kb.charge);
    const oHeld = this.keys.has(kb.guard);
    const upHeld = this.keys.has('KeyW') || this.keys.has('ArrowUp');
    const downHeld = this.keys.has('KeyS') || this.keys.has('ArrowDown');

    if (e.code === kb.ki) {
      if (lHeld) {
        this.queued.skillSlot = downHeld ? 'ultimate' : upHeld ? 'blast2_b' : 'blast2_a';
        return;
      }
      if (oHeld) {
        this.queued.perception = true;
        return;
      }
      this.blastDownAt = now;
      this.queued.blastPressed = true;
      return;
    }

    if (e.code === kb.guard) {
      if (lHeld) {
        if (downHeld) {
          this.triggerTransformDown(now);
        } else {
          this.queued.skillSlot = upHeld ? 'blast1_b' : 'blast1_a';
        }
        return;
      }
      if (this.keys.has(kb.ki)) {
        this.queued.perception = true;
        return;
      }
      this.queued.guardPressed = true;
      return;
    }

    if (e.code === kb.transform) {
      this.triggerTransformDown(now);
      return;
    }

    if (e.code === kb.light) this.queued.attack = true;
    if (e.code === kb.heavy) {
      this.heavyDownAt = now;
      this.queued.heavyPressed = true;
    }
    if (e.code === kb.dash || (kb.dash === 'ShiftLeft' && e.code === 'ShiftRight')) {
      this.queued.dashPressed = true;
    }
  };

  private triggerTransformDown(now: number): void {
    this.transformDownAt = now;
    this.transformRevertFired = false;
    if (now - this.lastTransformTapAt <= 300) {
      this.queued.transformAction = 'skip';
      this.lastTransformTapAt = 0;
    } else {
      this.queued.transformAction = 'next';
      this.lastTransformTapAt = now;
    }
  }

  private handleKeyUp = (e: KeyboardEvent): void => {
    const kb = this.keyBindings;
    this.keys.delete(e.code);
    const now = performance.now();
    if (e.code === kb.heavy && this.heavyDownAt > 0) {
      this.queued.heavyReleased = true;
      this.queued.heavyHoldMs = now - this.heavyDownAt;
      this.heavyDownAt = 0;
    }
    if (e.code === kb.ki && this.blastDownAt > 0) {
      this.queued.blastReleased = true;
      this.queued.blastHoldMs = now - this.blastDownAt;
      this.blastDownAt = 0;
    }
    if (e.code === kb.transform || e.code === kb.guard) {
      this.transformDownAt = 0;
      this.transformRevertFired = false;
    }
  };

  private handleMouseDown = (e: MouseEvent): void => {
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
    if (this.keys.has(kb.down) || (kb.down === 'KeyC' && this.keys.has('ControlLeft'))) mu -= 1;

    // 合并手机端虚拟摇杆与升降
    if (Math.abs(this.virtualMove.forward) > 0.05) mf = this.virtualMove.forward;
    if (Math.abs(this.virtualMove.right) > 0.05) mr = this.virtualMove.right;
    if (Math.abs(this.virtualMove.up) > 0.05) mu = this.virtualMove.up;

    const now = performance.now();
    if (
      this.transformDownAt > 0 &&
      !this.transformRevertFired &&
      now - this.transformDownAt >= 1000 &&
      (this.keys.has(kb.transform) || (this.keys.has(kb.charge) && this.keys.has(kb.guard) && mf < 0))
    ) {
      this.transformRevertFired = true;
      this.queued.transformAction = 'revert';
    }

    const chargeHeld = this.keys.has(kb.charge) || this.virtualHolds.charge;
    const guardHeld = (this.keys.has(kb.guard) || this.virtualHolds.guard) && !chargeHeld;

    const inp: FighterInput = {
      moveForward: mf,
      moveRight: mr,
      moveUp: mu,
      dash: this.keys.has(kb.dash) || (kb.dash === 'ShiftLeft' && this.keys.has('ShiftRight')) || this.virtualHolds.dash,
      dashPressed: this.queued.dashPressed,
      charge: chargeHeld,
      guard: guardHeld,
      guardPressed: this.queued.guardPressed,
      attackPressed: this.queued.attack,
      heavyPressed: this.queued.heavyPressed,
      heavyHeld: this.keys.has(kb.heavy),
      heavyReleased: this.queued.heavyReleased,
      heavyHoldMs: this.queued.heavyHoldMs,
      blastPressed: this.queued.blastPressed,
      blastHeld: this.keys.has(kb.ki) && !chargeHeld && !guardHeld,
      blastReleased: this.queued.blastReleased,
      blastHoldMs: this.queued.blastHoldMs,
      perceptionPressed: this.queued.perception,
      skillSlotPressed: this.queued.skillSlot,
      transformAction: this.queued.transformAction,
    };

    this.queued.attack = false;
    this.queued.heavyPressed = false;
    this.queued.heavyReleased = false;
    this.queued.heavyHoldMs = 0;
    this.queued.blastPressed = false;
    this.queued.blastReleased = false;
    this.queued.blastHoldMs = 0;
    this.queued.guardPressed = false;
    this.queued.dashPressed = false;
    this.queued.perception = false;
    this.queued.skillSlot = null;
    this.queued.transformAction = null;
    return inp;
  }

  private schedule(delay: number, ownerId: FighterId, fn: () => void): void {
    this.scheduledEvents.push({ delay, ownerId, fn });
  }

  private stepScheduledEvents(dt: number): void {
    for (let i = this.scheduledEvents.length - 1; i >= 0; i--) {
      const ev = this.scheduledEvents[i];
      const owner = this.fighters?.[ev.ownerId];
      if (owner && owner.state === 'time_stopped') continue;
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
    this.clashMashCount += 1;
    const eff = this.playerBeam?.mashEfficiency ?? 1.0;
    const pow = (this.playerBeam?.clashPower ?? 1.0) / Math.max(0.5, this.enemyBeam?.clashPower ?? 1.0);
    this.clashProgress = Math.min(0.98, this.clashProgress + 0.068 * eff * pow);
    this.shakeIntensity = Math.max(this.shakeIntensity, 0.35);
    this.sound.playHit(false);
    this.effects.setSpeedLines(0.9, this.player.getThemeColors().core);
  }

  private loop = (now: number): void => {
    this.rafId = requestAnimationFrame(this.loop);
    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    const dt = Math.min(0.05, Math.max(0.001, rawDt));
    this.elapsed += dt;

    if (this.fighters) {
      this.step(dt);
    }

    this.renderer.render(this.scene, this.camera);
  };

  private step(dt: number): void {
    if (this.paused && this.phase !== 'menu') {
      return;
    }

    // 顿帧 Hitstop
    if (this.hitstop > 0) {
      this.hitstop -= dt;
      this.updateCamera(dt);
      this.effects.update(dt * 0.15, this.elapsed);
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

    this.skyDarkenTarget = p.sparking || e.sparking ? 0.55 : 0;
    if (p.sparking) this.skyTintHex = p.profile.auraOuterColor;
    else if (e.sparking) this.skyTintHex = e.profile.auraOuterColor;

    if (this.phase === 'menu') {
      p.state = 'idle';
      e.state = 'idle';
      p.syncVisuals(dt, this.elapsed, new THREE.Vector3(0, 0, 1));
      e.syncVisuals(dt, this.elapsed, new THREE.Vector3(0, 0, 1));
      this.arena.update(dt, this.elapsed, 0.08, p.profile.auraOuterColor);
      this.effects.update(dt, this.elapsed);
      this.updateMenuCamera();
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
        this.showBanner('FIGHT!', '全速突击！', '#ffd85b', 0.9);
        this.callbacks.onFlash('#ffffff', 0.35);
        this.sound.playSparkingBurst();
      }
    } else if (this.phase === 'fight') {
      this.roundTimer = Math.max(0, this.roundTimer - dt);
      const pInput = this.readPlayerInput();
      const eInput = this.ai.computeInput(e, p, dt, this.mode);

      this.stepScheduledEvents(dt);
      this.updateFighter(p, e, pInput, dt, true);
      this.updateFighter(e, p, eInput, dt, false);

      // 练习模式自动缓慢回血 + 气珠保底（方便随时测试变身与 20 技能！）
      if (this.mode === 'training') {
        if (e.state !== 'hitstun' && e.state !== 'knockback' && e.state !== 'guard_broken' && e.hp < e.profile.maxHp) {
          e.hp = Math.min(e.profile.maxHp, e.hp + dt * 110);
        }
        if (p.blastStock < 4) {
          p.blastStockGauge += dt * 0.45;
        }
      }

      // 双方防穿模分离
      this.resolveBodySeparation(p, e);
      // 射弹碰撞
      this.updateProjectilesCollision(dt);
      // 必杀光束 & 对波触发检测
      this.updateBeams(dt);

      p.syncVisuals(dt, this.elapsed, e.pos.clone().sub(p.pos));
      e.syncVisuals(dt, this.elapsed, p.pos.clone().sub(e.pos));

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

      // 判定胜负
      if (p.hp <= 0 || e.hp <= 0 || this.roundTimer <= 0) {
        this.finishBattle();
      }
    } else if (this.phase === 'clash') {
      this.stepClash(dt);
    } else if (this.phase === 'ko') {
      this.phaseTimer -= dt;
      p.updateTimers(dt);
      e.updateTimers(dt);
      this.applyPhysics(p, dt);
      this.applyPhysics(e, dt);
      p.syncVisuals(dt, this.elapsed, new THREE.Vector3());
      e.syncVisuals(dt, this.elapsed, new THREE.Vector3());
      this.arena.update(dt, this.elapsed, 0.3, this.winner ? FIGHTER_PROFILES[this.winner].auraOuterColor : '#ff9922');
      this.effects.update(dt * 0.55, this.elapsed);
      this.updateCamera(dt);
    }

    this.hudTimer += dt;
    if (this.hudTimer >= 0.05) {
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
        this.hitstop = Math.max(this.hitstop, s);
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
      const behind = attacker.forward.clone().multiplyScalar(-2.6);
      defender.pos.copy(attacker.pos).add(behind);
      defender.faceTowards(attacker.pos, 1);
      defender.state = 'idle';
      const push = attacker.pos.clone().sub(defender.pos).setY(0).normalize().multiplyScalar(26);
      const res = attacker.takeDamage(130, 0.85, push, { guardable: false, isHeavyOrSkill: true, isSkill: true });
      defender.registerHitDealt(res.dealt, 'skill');
      this.sound.playVanish();
      this.sound.playHit(true);
      this.effects.spawnAfterimage(defender.rig.ghostGeometry, defender.pos, defender.yaw, '#b994ff', 0.45);
      this.effects.spawnShockwaveRing(attacker.chestPos, '#ffe6a6', 0.6, 30, 0.38, true);
      this.callbacks.onFlash('#e6dcff', 0.5);
      this.shakeIntensity = Math.max(this.shakeIntensity, 0.72);
      this.showBanner('因果回响!', '你的出招已被提前算出！', '#b994ff', 1.15);
      if (defender.ricePersonaEnabled) {
        this.showSubtitle('DEEPSEEK', DEEPSEEK_CONFIG.ricePersona.uiSkin.counterPopupZh, '#b994ff', 1.6);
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
      const behind = attacker.forward.clone().multiplyScalar(-2.8);
      defender.pos.copy(attacker.pos).add(behind);
      defender.faceTowards(attacker.pos, 1);
      defender.state = 'idle';
      attacker.markedTimer = 10.0;
      const push = attacker.pos.clone().sub(defender.pos).setY(0).normalize().multiplyScalar(22);
      const res = attacker.takeDamage(60 * defender.getProration(true), 0.75, push, { guardable: false, isHeavyOrSkill: true, isSkill: true });
      defender.registerHitDealt(res.dealt, 'skill');
      this.sound.playVanish();
      this.sound.playHit(true);
      this.effects.spawnAfterimage(defender.rig.ghostGeometry, defender.pos, defender.yaw, '#9ff3ff', 0.45);
      this.effects.spawnShockwaveRing(attacker.chestPos, '#b9a8ff', 0.6, 28, 0.35, true);
      this.callbacks.onFlash('#d8ccff', 0.45);
      this.showBanner('故事改写!', '反制成功 · 返还气珠 + 标记', '#9ff3ff', 1.1);
      return true;
    }

    // 2) sonnet 韵律感知（仅近战 / 突进乱舞）
    if (defender.counterType === 'sonnet_sense' && defender.counterTimer > 0 && (category === 'melee' || category === 'rush_super')) {
      defender.counterType = 'none';
      defender.counterTimer = 0;
      const behind = attacker.forward.clone().multiplyScalar(-2.6);
      defender.pos.copy(attacker.pos).add(behind);
      defender.faceTowards(attacker.pos, 1);
      defender.state = 'idle';
      const push = attacker.pos.clone().sub(defender.pos).setY(0).normalize().multiplyScalar(28).add(new THREE.Vector3(0, 6, 0));
      const res = attacker.takeDamage(40 * defender.getProration(true), 0.75, push, { guardable: false, isHeavyOrSkill: true, isSkill: true });
      defender.registerHitDealt(res.dealt, 'skill');
      defender.vanishChaseWindow = 0.5;
      defender.vanishChaseCount = 0;
      this.hitstop = 0.08;
      this.sound.playVanish();
      this.sound.playHit(true);
      this.effects.spawnShockwaveRing(attacker.chestPos, '#ffc93c', 0.6, 26, 0.32, true);
      this.showBanner('韵律感知!', '瞬移反击！', '#ffc93c', 1.0);
      return true;
    }

    // 3) 识破弹反 Perception (O + I)
    if (defender.state === 'perception' && defender.perceptionTimer > 0 && !isUltimate) {
      const formDef = defender.getFormDef();
      const deflects = formDef?.basics.defense.perception.deflects ?? ['melee', 'ki_blast', 'barrage'];
      if (deflects.includes(category)) {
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
            homingDegPerSec: 80,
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
      this.effects.spawnAfterimage(defender.rig.ghostGeometry, defender.pos, defender.yaw, '#b9a8ff', 0.35);
      const side = new THREE.Vector3(Math.cos(defender.yaw), 0, -Math.sin(defender.yaw)).multiplyScalar(Math.random() < 0.5 ? 2.6 : -2.6);
      defender.pos.add(side);
      defender.faceTowards(attacker.pos, 1);
      this.sound.playVanish();
      this.showBanner('叙事护甲', '自动残影回避！', '#b9a8ff', 0.7);
      return true;
    }

    return false;
  }

  private updateFighter(self: Fighter, foe: Fighter, inp: FighterInput, dt: number, isPlayer: boolean): void {
    const timerRes = self.updateTimers(dt);
    if (timerRes.autoRevertTo) {
      this.showBanner(`形态退阶 → ${CLAUDE_MOVESET.forms[timerRes.autoRevertTo].nameZh}`, timerRes.reason, '#ffd466', 1.3);
      this.sound.playUI();
    }

    const stats = self.getEffectiveStats();
    const colors = self.getThemeColors();

    // 默认非蓄气状态关闭蓄气音
    if (isPlayer && self.state === 'charge' && (!inp.charge || self.isBusyLocked())) {
      this.sound.stopCharge();
    }

    // 时停冻结：完全定身
    if (self.state === 'time_stopped') {
      return;
    }

    // Z-Counter 瞬移反击（受击瞬间或防御前摇按 O！）
    if (
      inp.guardPressed &&
      (self.state === 'hitstun' || self.state === 'knockback' || self.zCounterWindow > 0) &&
      self.vanishCooldown <= 0 &&
      self.state !== 'ko' &&
      self.state !== 'clash'
    ) {
      const baseCost = self.getFormDef()?.basics.defense.zCounter.kiCost ?? 25;
      const cost = self.formId === 'haiku' ? Math.round(baseCost * 0.8) : baseCost;
      if (self.ki >= cost || self.sparking) {
        if (!self.sparking) self.addKi(-cost);
        else self.sparkingGauge = Math.max(0, self.sparkingGauge - 4);
        if (isPlayer) this.sound.stopCharge();
        this.performVanish(self, foe);
        self.zCounterChain += 1;
        this.showBanner('Z-COUNTER!', '完美瞬移反击！', colors.core, 0.85);
        return;
      }
    }

    // 防御中允许发动的特殊技能（如 opus 强音冲击 ↑+L+O）
    if (self.state === 'guard' && inp.skillSlotPressed && self.isClaude) {
      const sk = self.getSkillBySlot(inp.skillSlotPressed);
      if (sk?.requirement.usableInGuard && tryCastClaudeSkill(self, foe, inp.skillSlotPressed, this.createSkillHost())) {
        return;
      }
    }

    // 处于硬直/必杀/变身/击飞状态时更新计时与物理
    if (self.isBusyLocked()) {
      self.stateTimer -= dt;
      if (self.state === 'super_charge' || self.state === 'ult_charge' || self.state === 'transform') {
        if (self.blindTimer <= 0) self.faceTowards(foe.pos, dt * 16);
        self.vel.multiplyScalar(0.84);
        if (self.rockTimer <= 0) {
          this.effects.spawnChargeRock(self.pos);
          self.rockTimer = 0.09;
        }
        // 仅非 Claude/DeepSeek 角色（如 Silveria）使用通用光束发射；Claude 与 DeepSeek 由各自的 skills 模块精确调度
        if (!self.isClaude && !self.isDeepSeek && (self.state === 'super_charge' || self.state === 'ult_charge') && self.stateTimer <= 0) {
          const isUlt = self.state === 'ult_charge';
          self.state = isUlt ? 'ult_fire' : 'super_fire';
          self.stateTimer = isUlt ? 2.1 : 1.4;
          const dir = foe.chestPos.clone().sub(self.chestPos).normalize();
          const origin = self.chestPos.clone().addScaledVector(dir, 1.3);
          const beam = this.effects.spawnBeam(self.profile.id, origin, dir, colors.core, colors.outer, isUlt);
          self.activeBeamRef = beam;
          if (isPlayer) this.playerBeam = beam;
          else this.enemyBeam = beam;
          this.sound.startBeam();
          this.effects.spawnShockwaveRing(origin, colors.outer, 0.9, 32, 0.45, true);
          this.effects.setSpeedLines(0.95, colors.core);
          this.callbacks.onFlash(colors.core, 0.42);
          this.shakeIntensity = Math.max(this.shakeIntensity, isUlt ? 0.72 : 0.46);
        } else if (self.stateTimer <= 0) {
          // 防止 FABLE_ULT_ENDING / HAIKU_ULT_COMETS / OPUS_ULT / DeepSeek 蓄力技倒计时结束后永久死锁在 ult_charge！
          self.state = 'idle';
          if (self.pendingTransformTarget) self.pendingTransformTarget = null;
        }
      } else if (self.state === 'super_fire' || self.state === 'ult_fire') {
        self.vel.multiplyScalar(0.86);
        // sonnet 十四行光矛：发射期间可用左右方向键微调偏转！
        const activeBeam = self.activeBeamRef as ActiveBeam | null;
        if (activeBeam && self.formId === 'sonnet' && Math.abs(inp.moveRight) > 0.1) {
          activeBeam.dir.applyAxisAngle(new THREE.Vector3(0, 1, 0), -inp.moveRight * dt * 0.75).normalize();
        }
        if (self.stateTimer <= 0) {
          self.state = 'idle';
          this.sound.stopBeam();
          if (activeBeam) {
            this.effects.removeBeam(activeBeam);
            if (isPlayer) this.playerBeam = null;
            else this.enemyBeam = null;
          }
          self.activeBeamRef = null;
        }
      } else if (self.stateTimer <= 0) {
        self.state = 'idle';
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

    // 击飞后的 Z 瞬移追击窗口（Vanish Chase / Dragon Homing）
    if (self.vanishChaseWindow > 0 && foe.state === 'knockback') {
      const vc = self.getFormDef()?.basics.vanishChase;
      const maxChases = (vc?.maxChases ?? 3) + (self.sparking ? 2 : 0);
      if (inp.attackPressed && self.vanishChaseCount < maxChases) {
        const rawCost = vc?.kiCostPerChase[Math.min(self.vanishChaseCount, (vc.kiCostPerChase.length || 1) - 1)] ?? 50;
        const cost = self.vanishChaseFreeFirst && self.vanishChaseCount === 0
          ? 0
          : self.formId === 'haiku' ? Math.round(rawCost * 0.8) : rawCost;
        if (self.sparking || self.ki >= cost) {
          if (self.sparking) self.sparkingGauge = Math.max(0, self.sparkingGauge - (vc?.sparking.sparkingGaugeCost ?? 6));
          else self.addKi(-cost);
          this.performVanishChase(self, foe, inp.moveForward);
          return;
        }
      }
      if (inp.dashPressed) {
        const homingCost = vc?.dragonHomingKiCost ?? 30;
        if (self.sparking || self.ki >= homingCost) {
          if (!self.sparking) self.addKi(-homingCost);
          const dir = foe.pos.clone().sub(self.pos).normalize();
          self.vel.copy(dir.multiplyScalar(stats.dashSpeed * 1.25));
          self.vanishChaseWindow = 0;
          self.state = 'dash';
          this.sound.playVanish();
          this.effects.setSpeedLines(0.9, colors.core);
        }
      }
    }

    // 正在挥拳连招（支持 J1~5 -> K 派生！）
    if (self.state === 'attack') {
      self.stateTimer -= dt;
      if (self.blindTimer <= 0) self.faceTowards(foe.pos, dt * 18);

      const reach = 4.2 * stats.reachMul;
      if (!self.attackHasHit && self.stateTimer < 0.16 && self.stateTimer > 0.02) {
        if (self.pos.distanceTo(foe.pos) < reach) {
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
            const knock = isFinisher ? dir.multiplyScalar(22 + (self.formId === 'opus' ? 10 : 0)).add(new THREE.Vector3(0, 5, 0)) : null;

            const res = foe.takeDamage(finalDmg, stunSec, knock, { chipRatio: 0.2 });
            self.registerHitDealt(res.dealt, 'melee');
            const kiGainBase = isFinisher ? 18 : 10;
            const kiGain = Math.round(kiGainBase * (self.cotOverclockTimer > 0 ? 1.3 : 1));
            self.addKi(kiGain);
            if (isPlayer && self.isDeepSeek && self.ricePersonaEnabled) {
              this.showKiPopup(kiGain);
            }
            foe.addKi(6);
            foe.zCounterWindow = (foe.getFormDef()?.basics.defense.zCounter.windowMs ?? 120) / 1000;

            // fable 120ms 后残影回声追加 3 伤
            if (self.formId === 'fable' && !res.guarded) {
              this.schedule(0.12, self.profile.id, () => {
                if (foe.state === 'ko') return;
                const echoRes = foe.takeDamage(3, 0.1, null, { guardable: false });
                self.registerHitDealt(echoRes.dealt, 'melee');
                this.effects.spawnHitSpark(foe.chestPos, '#b9a8ff', false);
              });
            }
            // sonnet 第 5 段附带 1 发追踪弹
            if (self.formId === 'sonnet' && isFinisher) {
              const bDir = foe.chestPos.clone().sub(self.chestPos).normalize();
              this.effects.spawnKiBlast(self.profile.id, self.chestPos.clone().addScaledVector(bDir, 1.2), bDir, '#ffc93c', '#ffffff', 8, {
                speed: 55,
                homingDegPerSec: 110,
              });
            }

            const hitPos = self.chestPos.clone().lerp(foe.chestPos, 0.62);
            if (res.guarded) {
              this.sound.playGuard();
              this.effects.spawnShockwaveRing(hitPos, '#fff5cc', 0.4, 14, 0.2, true);
            } else {
              this.sound.playHit(isFinisher);
              this.effects.spawnHitSpark(hitPos, colors.outer, isFinisher);
              this.effects.spawnShockwaveRing(hitPos, colors.core, 0.4, isFinisher ? 24 : 13, 0.24, true);
              this.hitstop = isFinisher ? 0.08 : 0.032;
              this.shakeIntensity = Math.max(this.shakeIntensity, isFinisher ? 0.58 : 0.22);
            }
          }
        }
      }

      // 连段中按 K 立即取消进 J1~5 -> K 派生！
      if (inp.heavyPressed && self.stateTimer < 0.16) {
        const trig = `J${Math.min(5, Math.max(1, ((self.comboStep - 1) % 5) + 1))}_K` as DerivationTrigger;
        this.startHeavyDerivation(self, foe, trig, 0);
        return;
      }

      // 续接下一段 J（Sparking 状态下循环延长至形态上限！）
      const cap = self.sparking ? stats.sparkingComboCap : stats.comboMaxHits;
      if (inp.attackPressed && self.stateTimer < 0.14 && self.comboStep < cap) {
        this.startAttack(self, foe);
      } else if (self.stateTimer <= 0) {
        self.state = 'idle';
      }
      this.applyPhysics(self, dt);
      return;
    }

    // 正在释放重击 / 连段派生
    if (self.state === 'heavy_attack') {
      self.stateTimer -= dt;
      if (self.blindTimer <= 0) self.faceTowards(foe.pos, dt * 16);
      if (!self.attackHasHit && self.stateTimer < 0.18 && self.stateTimer > 0.02) {
        if (self.pos.distanceTo(foe.pos) < 4.6 * stats.reachMul) {
          self.attackHasHit = true;
          this.resolveHeavyHit(self, foe);
        }
      }
      if (self.stateTimer <= 0) self.state = 'idle';
      this.applyPhysics(self, dt);
      return;
    }

    // 1) 变身指令（T 或 ↓+L+O）
    if (inp.transformAction) {
      if (self.isClaude && startTransformation(self, foe, inp.transformAction, this.createSkillHost())) return;
      if (self.isDeepSeek && startDeepSeekTransformation(self, foe, inp.transformAction, this.createSkillHost())) return;
    }

    // 2) 技能组合槽位（L+O / ↑+L+O / L+I / ↑+L+I / ↓+L+I）
    if (inp.skillSlotPressed) {
      if (self.isClaude) {
        if (tryCastClaudeSkill(self, foe, inp.skillSlotPressed, this.createSkillHost())) return;
      } else if (self.isDeepSeek) {
        if (tryCastDeepSeekSkill(self, foe, inp.skillSlotPressed, this.createSkillHost())) return;
      } else {
        // Silveria 通用 BT3 槽位映射
        if (inp.skillSlotPressed === 'ultimate' && self.sparking) {
          this.startGenericSuper(self, true, isPlayer);
          return;
        }
        if ((inp.skillSlotPressed === 'blast2_a' || inp.skillSlotPressed === 'blast2_b') && (self.ki >= 200 || self.sparking)) {
          this.startGenericSuper(self, false, isPlayer);
          return;
        }
      }
    }

    // 3) 识破弹反 Perception (O + I)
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

    // 4) 龙冲中按 J/K 触发冲刺打击
    if (self.state === 'dash' && inp.attackPressed) {
      this.startHeavyDerivation(self, foe, 'Dash_J', 0);
      return;
    }
    if (self.state === 'dash' && inp.heavyPressed) {
      this.startHeavyDerivation(self, foe, 'Dash_K', 0);
      return;
    }

    // 5) 重击 K（单按 / ↑+K / ↓+K / 长按 0.4~1.2s 蓄力破防）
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

    // 6) 近战轻攻 J
    if (inp.attackPressed && self.attackCooldown <= 0) {
      this.startAttack(self, foe);
      return;
    }

    // 7) 气功弹 I（点按连射 / 长按 >=500ms 蓄力强气弹 / 移动滑步弹）
    if (inp.blastReleased && self.blastCooldown <= 0) {
      this.fireKiBlast(self, foe, inp);
      return;
    }

    // 8) 防御 O
    if (inp.guard) {
      self.state = 'guard';
      if (self.blindTimer <= 0) self.faceTowards(foe.pos, dt * 14);
      self.vel.multiplyScalar(0.75);
      this.applyPhysics(self, dt);
      return;
    }

    // 9) 蓄气 L（满 500 Ki 后继续按住 1.0s 进入 Sparking!）
    if (inp.charge) {
      self.state = 'charge';
      if (self.blindTimer <= 0) self.faceTowards(foe.pos, dt * 10);
      self.vel.multiplyScalar(0.76);
      self.addKi(75 * stats.kiChargeMul * dt);
      if (isPlayer) {
        this.sound.startCharge();
        this.sound.updateChargePitch(self.ki / self.maxKi);
      }
      if (self.rockTimer <= 0) {
        this.effects.spawnChargeRock(self.pos);
        self.rockTimer = 0.11;
      }
      if (!self.sparking && self.ki >= self.maxKi - 1) {
        self.sparkingChargeHold += dt;
        if (self.sparkingChargeHold >= 1.0) {
          self.sparkingChargeHold = 0;
          self.sparking = true;
          self.sparkingGauge = 100;
          if (isPlayer) this.sound.stopCharge();
          this.sound.playSparkingBurst();
          this.effects.spawnShockwaveRing(self.pos, colors.outer, 0.8, 36, 0.5);
          this.effects.spawnShockwaveRing(self.chestPos, colors.core, 0.8, 28, 0.4, true);
          this.effects.setSpeedLines(1.0, colors.core);
          this.callbacks.onFlash(colors.core, 0.5);
          this.shakeIntensity = Math.max(this.shakeIntensity, 0.72);
          this.showBanner('SPARKING!', `${self.profile.name} 极限爆发！`, colors.outer, 1.25);
        }
      } else {
        self.sparkingChargeHold = 0;
      }
      this.applyPhysics(self, dt);
      return;
    } else {
      self.sparkingChargeHold = 0;
    }

    // 10) 自由 3D 飞翔移动 & 龙冲
    if (self.blindTimer <= 0) self.faceTowards(foe.pos, dt * 12);
    const toEnemy = foe.pos.clone().sub(self.pos).setY(0);
    if (toEnemy.lengthSq() < 0.01) toEnemy.set(0, 0, 1);
    else toEnemy.normalize();
    const right = new THREE.Vector3(-toEnemy.z, 0, toEnemy.x);

    const moveDir = new THREE.Vector3()
      .addScaledVector(toEnemy, inp.moveForward)
      .addScaledVector(right, inp.moveRight);
    moveDir.y = inp.moveUp;

    const moving = moveDir.lengthSq() > 0.01;
    if (moving) {
      moveDir.normalize();
      const canDash = inp.dash && (self.ki > 2 || self.sparking);
      const speed = (canDash ? stats.dashSpeed : stats.moveSpeed) * (self.sparking ? 1.25 : 1);
      self.vel.lerp(moveDir.multiplyScalar(speed), Math.min(1, dt * (canDash ? 11 : 9)));
      self.state = canDash ? 'dash' : 'move';

      if (canDash) {
        if (!self.sparking) self.addKi(-18 * dt);
        if (self.afterimageTimer <= 0) {
          this.effects.spawnAfterimage(self.rig.ghostGeometry, self.pos, self.yaw, colors.outer, 0.26);
          self.afterimageTimer = 0.07;
        }
        if (isPlayer) this.effects.setSpeedLines(0.58, colors.core);
      } else if (self.formId === 'fable' && self.afterimageTimer <= 0) {
        // fable 移动时常驻 8Hz 银紫残影
        this.effects.spawnAfterimage(self.rig.ghostGeometry, self.pos, self.yaw, '#b9a8ff', 0.28);
        self.afterimageTimer = 0.125;
      }
    } else {
      self.vel.multiplyScalar(Math.max(0, 1 - dt * 9));
      self.state = 'idle';
      self.addKi(4 * dt);
    }

    this.applyPhysics(self, dt);
  }

  private startAttack(self: Fighter, foe: Fighter): void {
    const stats = self.getEffectiveStats();
    const cap = self.sparking ? stats.sparkingComboCap : stats.comboMaxHits;
    self.comboStep = self.comboStep >= cap ? 1 : self.comboStep + 1;
    self.comboResetTimer = 0.88;
    self.state = 'attack';
    self.stateTimer = 0.24 / stats.attackSpeedMul;
    self.attackCooldown = 0.13 / stats.attackSpeedMul;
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
  }

  private startHeavyDerivation(self: Fighter, foe: Fighter, trigger: DerivationTrigger, holdRatio: number): void {
    const formDef = self.getFormDef();
    const deriv = formDef?.basics.derivations.find((d) => d.trigger === trigger);
    self.state = 'heavy_attack';
    self.activeDerivation = trigger;
    self.activeDerivationHoldRatio = holdRatio;
    const stats = self.getEffectiveStats();
    self.stateTimer = Math.max(0.24, ((deriv?.frames.startup ?? 12) + (deriv?.frames.recovery ?? 14)) / 60);
    self.attackHasHit = false;
    if (self.blindTimer <= 0) self.faceTowards(foe.pos, 1);

    // opus 巨著之重：K 系起手自带霸体！
    if (self.formId === 'opus' || deriv?.tags.includes('super_armor')) {
      self.superArmorTimer = Math.max(self.superArmorTimer, 0.32);
    }
    // J4_K 瞬移背击：瞬间闪现至敌后
    if (trigger === 'J4_K') {
      const behind = foe.forward.clone().multiplyScalar(-2.4);
      self.pos.copy(foe.pos).add(behind);
      self.faceTowards(foe.pos, 1);
      this.sound.playVanish();
      this.effects.spawnAfterimage(self.rig.ghostGeometry, self.pos, self.yaw, self.getThemeColors().core, 0.3);
    } else {
      const toFoe = foe.pos.clone().sub(self.pos);
      const dist = toFoe.length();
      if (dist > 2.0 && dist < 10) {
        self.vel.copy(toFoe.normalize().multiplyScalar(Math.min(32, dist * 6.5)));
      }
    }

    if (deriv) {
      const dmg = trigger === 'K_hold' && deriv.minDamage
        ? deriv.minDamage + (deriv.damage - deriv.minDamage) * holdRatio
        : deriv.damage;
      self.activeDerivationDamage = dmg;
    } else {
      self.activeDerivationDamage = (trigger === 'K_hold' ? 35 + holdRatio * 25 : 28) * stats.attackMul;
    }
  }

  private resolveHeavyHit(self: Fighter, foe: Fighter): void {
    if (this.tryDodgeOrCounter(self, foe, 'melee')) return;
    const trigger = (self.activeDerivation as DerivationTrigger) ?? 'K_tap';
    const formDef = self.getFormDef();
    const deriv = formDef?.basics.derivations.find((d) => d.trigger === trigger);
    const colors = self.getThemeColors();
    const dmg = self.activeDerivationDamage * self.getProration(false);
    const guardCrush = deriv?.tags.includes('guard_crush') || trigger === 'K_hold' || trigger === 'J1_K';

    const dir = foe.pos.clone().sub(self.pos).setY(0).normalize();
    if (dir.lengthSq() < 0.01) dir.set(0, 0, 1);
    let knock: THREE.Vector3 | null = dir.clone().multiplyScalar(18);
    if (deriv?.knockback.direction === 'up') knock = new THREE.Vector3(dir.x * 5, 16, dir.z * 5);
    else if (deriv?.knockback.direction === 'down') knock = new THREE.Vector3(dir.x * 6, -20, dir.z * 6);
    else if (deriv?.knockback.triggersVanishChase || trigger === 'K_hold' || trigger === 'J5_K' || trigger === 'Dash_K') {
      knock = dir.clone().multiplyScalar(36).add(new THREE.Vector3(0, 7, 0));
    }

    const res = foe.takeDamage(dmg, (deriv?.hitstunMs ?? 550) / 1000, knock, {
      guardCrush,
      isHeavyOrSkill: true,
    });
    self.registerHitDealt(res.dealt, 'melee');
    self.addKi(16);
    foe.addKi(8);

    if (deriv?.tags.includes('mark')) foe.markedTimer = 10.0;
    if (deriv?.tags.includes('slow')) foe.slowTimer = 0.4;
    if (self.formId === 'fable' && trigger === 'J4_K') {
      this.schedule(0.5, self.profile.id, () => {
        if (foe.state === 'ko') return;
        const r = foe.takeDamage(10, 0.25, null, { guardable: false });
        self.registerHitDealt(r.dealt, 'melee');
        this.effects.spawnHitSpark(foe.chestPos, '#b9a8ff', true);
      });
    }

    if (res.guardBroken) {
      this.showBanner('GUARD CRUSH!', `${deriv?.nameZh ?? '蓄力破防'} 击碎防御！`, '#ffbe3b', 0.9);
    }

    // 触发 Z 瞬移追击窗口！
    if (!res.guarded && (deriv?.knockback.triggersVanishChase || trigger === 'K_hold' || trigger === 'J5_K' || trigger === 'Dash_K')) {
      self.vanishChaseWindow = (formDef?.basics.vanishChase.inputWindowMs ?? 500) / 1000;
      self.vanishChaseCount = 0;
      self.vanishChaseFreeFirst = self.formId === 'fable' && trigger === 'J5_K';
    }

    const hitPos = self.chestPos.clone().lerp(foe.chestPos, 0.6);
    this.sound.playHit(true);
    this.effects.spawnHitSpark(hitPos, colors.outer, true);
    this.effects.spawnShockwaveRing(hitPos, colors.core, 0.5, 24, 0.28, true);
    this.hitstop = 0.065;
    this.shakeIntensity = Math.max(this.shakeIntensity, 0.52);
  }

  private performVanishChase(self: Fighter, foe: Fighter, dirInput: number): void {
    const vc = self.getFormDef()?.basics.vanishChase;
    const colors = self.getThemeColors();
    self.vanishChaseCount += 1;
    this.effects.spawnAfterimage(self.rig.ghostGeometry, self.pos, self.yaw, colors.core, 0.36);

    // 瞬移到对手飞行前方拦截！
    const intercept = foe.pos.clone().add(foe.vel.clone().normalize().multiplyScalar(2.4));
    self.pos.copy(intercept);
    self.pos.y = Math.max(0.5, self.pos.y);
    self.faceTowards(foe.pos, 1);
    self.vel.set(0, 0, 0);
    self.state = 'attack';
    self.stateTimer = 0.22;
    self.attackHasHit = true;

    const backDir = self.pos.clone().sub(foe.pos).setY(0).normalize().multiplyScalar(-1);
    const knock =
      dirInput > 0.3
        ? new THREE.Vector3(backDir.x * 14, 18, backDir.z * 14)
        : dirInput < -0.3
          ? new THREE.Vector3(backDir.x * 14, -22, backDir.z * 14)
          : backDir.multiplyScalar(32).add(new THREE.Vector3(0, 5, 0));

    const dmg = (vc?.damagePerChase ?? 22) * self.getProration(false);
    const res = foe.takeDamage(dmg, 0.8, knock, { guardable: false, isHeavyOrSkill: true });
    self.registerHitDealt(res.dealt, 'melee');
    self.vanishChaseWindow = (vc?.inputWindowMs ?? 500) / 1000;

    this.sound.playVanish();
    this.sound.playHit(true);
    this.effects.spawnHitSpark(foe.chestPos, colors.core, true);
    this.effects.spawnShockwaveRing(foe.chestPos, colors.outer, 0.6, 28, 0.3, true);
    this.hitstop = 0.07;
    this.shakeIntensity = Math.max(this.shakeIntensity, 0.55);
    this.showBanner(`Z 追击 ×${self.vanishChaseCount}!`, 'Vanish Chase!', colors.core, 0.65);
  }

  private fireKiBlast(self: Fighter, foe: Fighter, inp: FighterInput): void {
    const formDef = self.getFormDef();
    const colors = self.getThemeColors();
    const isCharged = inp.blastHoldMs >= 500;
    const isMoving = Math.abs(inp.moveForward) > 0.1 || Math.abs(inp.moveRight) > 0.1 || self.state === 'dash';
    const mode = isCharged ? 'charged' : isMoving ? 'moving' : 'tap';
    const spec = formDef?.basics.kiBlasts.find((k) => k.mode === mode);

    const kiCost = spec ? spec.kiCostPerShot * spec.shotsPerInput : isCharged ? 35 : 10;
    if (!self.sparking && self.ki < kiCost) return;
    if (self.sparking) self.sparkingGauge = Math.max(0, self.sparkingGauge - (isCharged ? 5 : 1.5));
    else self.addKi(-kiCost);

    self.blastCooldown = isCharged ? 0.42 : self.sparking ? 0.12 : 0.2;
    self.state = 'blast';
    self.stateTimer = 0.16;
    if (self.blindTimer <= 0) self.faceTowards(foe.pos, 1);

    const count = spec?.shotsPerInput ?? 1;
    const baseDir = self.blindTimer > 0
      ? self.forward.clone()
      : foe.chestPos.clone().sub(self.chestPos).normalize();
    const right = new THREE.Vector3(-baseDir.z, 0, baseDir.x).normalize();

    for (let i = 0; i < count; i++) {
      const spread = count > 1 ? (i - (count - 1) * 0.5) * 0.28 : 0;
      const dir = baseDir.clone().addScaledVector(right, spread).normalize();
      const origin = self.chestPos.clone().addScaledVector(dir, 1.2);
      const delay = self.formId === 'fable' && mode === 'moving' ? 0.15 + i * 0.12 : 0;
      const fireFn = () => {
        this.effects.spawnKiBlast(
          self.profile.id,
          origin,
          dir,
          colors.outer,
          colors.core,
          (spec?.damagePerShot ?? (isCharged ? 34 : 12)) * self.getProration(false),
          {
            speed: spec?.speed ?? (isCharged ? 52 : 46),
            radius: isCharged ? 1.05 : 0.6,
            homingDegPerSec: spec?.homingDegPerSec ?? 45,
            pierce: spec?.pierce ?? false,
            causesHitstun: spec?.causesHitstun ?? isCharged,
          }
        );
      };
      if (delay > 0) this.schedule(delay, self.profile.id, fireFn);
      else fireFn();
    }
    this.sound.playKiBlast();
  }

  private startGenericSuper(self: Fighter, isUlt: boolean, isPlayer: boolean): void {
    const colors = self.getThemeColors();
    if (isUlt) {
      self.ki = 100;
      self.sparking = false;
      self.sparkingGauge = 0;
    } else if (self.sparking) {
      self.sparkingGauge = Math.max(0, self.sparkingGauge - 20);
      if (self.sparkingGauge <= 0) self.sparking = false;
    } else {
      self.addKi(-200);
    }
    self.state = isUlt ? 'ult_charge' : 'super_charge';
    self.stateTimer = isUlt ? 0.85 : 0.62;
    self.pendingBeamIsUlt = isUlt;
    self.vel.set(0, 0, 0);
    if (isPlayer) this.sound.stopCharge();
    this.sound.playSuperCharge();
    this.effects.spawnShockwaveRing(self.chestPos, colors.outer, 0.5, 22, 0.45, true);
    this.showBanner(
      isUlt ? self.profile.ultName : self.profile.superName,
      `${self.profile.name} ${isUlt ? '终极奥义' : '必杀技'}`,
      colors.outer,
      1.2
    );
    this.callbacks.onFlash(colors.core, isUlt ? 0.52 : 0.28);
  }

  private performVanish(self: Fighter, foe: Fighter): void {
    const colors = self.getThemeColors();
    self.vanishCooldown = 0.45;
    this.effects.spawnAfterimage(self.rig.ghostGeometry, self.pos, self.yaw, colors.core, 0.36);
    this.effects.spawnShockwaveRing(self.chestPos, colors.core, 0.5, 18, 0.25, true);

    const behind = foe.forward.clone().multiplyScalar(-3.0);
    self.pos.copy(foe.pos).add(behind);
    self.pos.y = Math.max(0, foe.pos.y + 0.15);
    self.faceTowards(foe.pos, 1);
    self.vel.set(0, 0, 0);
    self.state = 'idle';

    this.effects.spawnShockwaveRing(self.chestPos, colors.outer, 0.5, 20, 0.28, true);
    this.sound.playVanish();
    this.effects.setSpeedLines(0.7, colors.core);
  }

  private applyPhysics(f: Fighter, dt: number): void {
    f.pos.addScaledVector(f.vel, dt);

    // 击飞状态下加入柔和空气阻力
    if (f.state === 'knockback' || f.state === 'hitstun') {
      f.vel.multiplyScalar(Math.max(0, 1 - dt * 2.8));
    }

    // 地面与飞行高度约束
    if (f.pos.y < 0) {
      f.pos.y = 0;
      if (f.vel.y < -6) {
        this.effects.spawnShockwaveRing(new THREE.Vector3(f.pos.x, 0.12, f.pos.z), '#ffe8ba', 0.6, 16, 0.3);
        f.vel.y = 0;
      } else {
        f.vel.y = 0;
      }
    }
    if (f.pos.y > 22) {
      f.pos.y = 22;
      if (f.vel.y > 0) f.vel.y = 0;
    }

    // 竞技场半径边界反弹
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
          f.vel.x -= 1.6 * dot * nx;
          f.vel.z -= 1.6 * dot * nz;
        }
      }
    }
  }

  private resolveBodySeparation(a: Fighter, b: Fighter): void {
    const diff = b.pos.clone().sub(a.pos);
    diff.y = 0;
    const d = diff.length();
    const minDist = 1.9;
    if (d < minDist && d > 0.001) {
      const push = diff.normalize().multiplyScalar((minDist - d) * 0.5);
      a.pos.sub(push);
      b.pos.add(push);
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

      // 追踪转向
      if (proj.homingDegPerSec > 0 && attacker.blindTimer <= 0) {
        const desired = target.chestPos.clone().sub(proj.pos).normalize();
        const turnRate = Math.min(1, dt * (proj.homingDegPerSec / 32));
        proj.vel.lerp(desired.multiplyScalar(proj.speed), turnRate);
      }

      const hitDist = proj.isEnergyBall ? proj.radius + 1.4 : proj.radius + 1.2;
      if (proj.pos.distanceTo(target.chestPos) < hitDist) {
        const cat = proj.isEnergyBall ? 'energy_ball' : proj.isSkill ? 'barrage' : 'ki_blast';
        if (this.tryDodgeOrCounter(attacker, target, cat, proj.isEnergyBall)) {
          this.effects.removeProjectile(i);
          continue;
        }

        const dir = target.chestPos.clone().sub(proj.pos).normalize();
        const knock = proj.isEnergyBall
          ? dir.clone().multiplyScalar(38).add(new THREE.Vector3(0, 10, 0))
          : null;
        const stun = proj.isEnergyBall ? 1.2 : proj.causesHitstun ? 0.35 : 0.16;
        const res = target.takeDamage(proj.damage, stun, knock, {
          guardable: proj.guardable,
          chipRatio: proj.chipRatio,
          isHeavyOrSkill: proj.isEnergyBall || proj.causesHitstun || proj.isSkill,
          isSkill: proj.isSkill,
        });

        if (!proj.isEnergyBall && target.state !== 'ko' && target.state !== 'super_fire' && target.state !== 'ult_fire') {
          const pushDir = dir.clone();
          pushDir.y *= 0.25;
          const pushSpeed = res.guarded ? 1.6 : proj.causesHitstun ? 8.0 : 3.8;
          target.vel.copy(pushDir.multiplyScalar(pushSpeed));
        }
        attacker.registerHitDealt(res.dealt, proj.isSkill ? 'skill' : 'blast');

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

    // 双方同时发波 => 触发经典《电光火石 3》对波 Beam Clash！
    if (this.playerBeam && this.enemyBeam && !this.clashActive) {
      this.startClash();
      return;
    }

    for (const beam of [...this.effects.beams]) {
      const caster = beam.owner === p.profile.id ? p : e;
      const target = beam.owner === p.profile.id ? e : p;

      beam.origin.copy(caster.chestPos).addScaledVector(beam.dir, 1.3);
      beam.length = Math.min(beam.maxLength, beam.length + dt * 115);
      this.effects.updateBeamTransform(beam);

      const toTarget = target.chestPos.clone().sub(beam.origin);
      const projLen = toTarget.dot(beam.dir);
      if (projLen > 0 && projLen <= beam.length + 1.5) {
        const closest = beam.origin.clone().addScaledVector(beam.dir, projLen);
        const perpDist = closest.distanceTo(target.chestPos);
        if (perpDist < beam.width + 1.55) {
          if (this.tryDodgeOrCounter(caster, target, 'beam', beam.isUlt)) {
            beam.hitCooldown = 0.5;
            continue;
          }
          beam.length = Math.max(2, projLen);
          this.effects.updateBeamTransform(beam);
          if (beam.hitCooldown <= 0) {
            beam.hitCooldown = 0.085;
            const dmg = beam.damagePerSec * 0.09;
            const res = target.takeDamage(dmg, 0.22, beam.dir.clone().multiplyScalar(22), {
              chipRatio: 0.35,
              isHeavyOrSkill: true,
              isSkill: true,
            });
            caster.registerHitDealt(res.dealt, 'skill');
            this.effects.spawnHitSpark(closest, beam.color, true);
            this.shakeIntensity = Math.max(this.shakeIntensity, beam.isUlt ? 0.58 : 0.36);
            this.sound.playHit(true);
          }
        }
      }
    }
  }

  private startClash(): void {
    this.phase = 'clash';
    this.clashActive = true;
    this.clashProgress = 0.5;
    this.clashTimer = 6.2;
    this.clashMashCount = 0;

    const p = this.player;
    const e = this.enemy;
    p.state = 'clash';
    e.state = 'clash';
    p.faceTowards(e.pos, 1);
    e.faceTowards(p.pos, 1);

    this.showBanner('BEAM CLASH!', '狂按 J / SPACE / 左键 对波！', '#ffe35c', 1.6);
    this.callbacks.onFlash('#ffffff', 0.65);
    this.sound.playSparkingBurst();
    this.emitHud();
  }

  private stepClash(dt: number): void {
    const p = this.player;
    const e = this.enemy;
    this.clashTimer -= dt;

    // AI 根据难度自动顶波
    const aiPush = this.mode === 'hard' ? 0.23 : 0.14;
    this.clashProgress = Math.max(0.02, this.clashProgress - aiPush * dt);

    const pOrigin = p.chestPos.clone().addScaledVector(p.forward, 1.3);
    const eOrigin = e.chestPos.clone().addScaledVector(e.forward, 1.3);
    const clashPoint = pOrigin.clone().lerp(eOrigin, this.clashProgress);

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

    this.effects.updateClashOrb(true, clashPoint, p.profile.auraOuterColor, e.profile.auraOuterColor, this.elapsed);
    this.effects.setSpeedLines(0.95, '#fff4b8');
    this.shakeIntensity = Math.max(this.shakeIntensity, 0.45);
    p.syncVisuals(dt, this.elapsed, e.pos.clone().sub(p.pos));
    e.syncVisuals(dt, this.elapsed, p.pos.clone().sub(e.pos));
    this.arena.update(dt, this.elapsed, 0.88, this.clashProgress >= 0.5 ? p.profile.auraOuterColor : e.profile.auraOuterColor);
    this.effects.update(dt, this.elapsed);

    // 侧视剧场对波镜头
    const mid = p.chestPos.clone().lerp(e.chestPos, 0.5);
    const axis = e.pos.clone().sub(p.pos).setY(0).normalize();
    const side = new THREE.Vector3(-axis.z, 0, axis.x);
    const dist = Math.max(13, p.pos.distanceTo(e.pos) * 0.92);
    const targetCam = mid.clone().addScaledVector(side, dist).add(new THREE.Vector3(0, 3.2, 0));
    this.camPos.lerp(targetCam, Math.min(1, dt * 6));
    this.camLook.lerp(clashPoint, Math.min(1, dt * 8));
    this.applyCameraShake();

    if (this.clashTimer <= 0 || this.clashProgress >= 0.94 || this.clashProgress <= 0.06) {
      const playerWon = this.clashProgress >= 0.5;
      const winF = playerWon ? p : e;
      const loseF = playerWon ? e : p;

      this.clashActive = false;
      this.effects.updateClashOrb(false, clashPoint, '#fff', '#fff', 0);
      this.sound.stopBeam();
      this.sound.playExplosion();
      if (this.playerBeam) this.effects.removeBeam(this.playerBeam);
      if (this.enemyBeam) this.effects.removeBeam(this.enemyBeam);
      this.playerBeam = null;
      this.enemyBeam = null;
      p.activeBeamRef = null;
      e.activeBeamRef = null;

      const knockDir = loseF.pos.clone().sub(winF.pos).setY(0).normalize();
      const clashRes = loseF.takeDamage(280, 1.15, knockDir.multiplyScalar(42).add(new THREE.Vector3(0, 10, 0)), {
        guardable: false,
        isHeavyOrSkill: true,
        isSkill: true,
      });
      winF.registerHitDealt(clashRes.dealt, 'skill');
      winF.state = 'idle';
      this.effects.spawnShockwaveRing(loseF.chestPos, winF.profile.auraOuterColor, 1.2, 42, 0.65, true);
      this.effects.spawnHitSpark(loseF.chestPos, winF.profile.auraCoreColor, true);
      this.callbacks.onFlash('#ffffff', 0.85);
      this.shakeIntensity = 1.25;
      this.showBanner(
        playerWon ? 'BREAK THROUGH!' : 'OVERPOWERED!',
        playerWon ? `${p.profile.name} 击破对波！` : `${e.profile.name} 压制胜利！`,
        winF.profile.auraOuterColor,
        1.5
      );
      this.phase = loseF.hp <= 0 ? 'ko' : 'fight';
      if (loseF.hp <= 0) this.finishBattle();
    }
  }

  private finishBattle(): void {
    this.phase = 'ko';
    this.phaseTimer = 999;
    this.sound.stopCharge();
    this.sound.stopBeam();
    this.sound.playExplosion();
    this.effects.clearAll();
    const p = this.player;
    const e = this.enemy;
    if (p.hp >= e.hp) {
      this.winner = p.profile.id;
      p.state = 'win';
      e.state = 'ko';
    } else {
      this.winner = e.profile.id;
      e.state = 'win';
      p.state = 'ko';
    }
    if (this.winner === 'deepseek' && this.ricePersonaEnabled) {
      this.showSubtitle('DEEPSEEK', pickRiceLine('victory') || '吃饱了才有力气推理。鱼片，下一碗你请。', '#67e7ff', 4.5);
    }
    this.callbacks.onFlash('#ffffff', 0.72);
    this.showBanner('K.O.!', `${FIGHTER_PROFILES[this.winner].name} 胜出！`, FIGHTER_PROFILES[this.winner].auraOuterColor, 999);
    this.emitHud();
  }

  private updateMenuCamera(): void {
    const angle = this.elapsed * 0.24;
    const radius = 10.6;
    this.camera.position.set(Math.sin(angle) * radius, 3.1 + Math.sin(this.elapsed * 0.4) * 0.35, Math.cos(angle) * radius);
    this.camera.lookAt(0, 1.35, 0);
  }

  private updateCamera(dt: number): void {
    const p = this.player;
    const e = this.enemy;

    if (this.phase === 'ko' && this.winner) {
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

    // 必杀蓄力 / 变身短特写镜头
    if (p.state === 'super_charge' || p.state === 'ult_charge' || p.state === 'transform') {
      const side = new THREE.Vector3(Math.cos(p.yaw), 0, -Math.sin(p.yaw));
      const distF = p.state === 'transform' ? 3.2 : 4.2;
      const closePos = p.chestPos.clone().addScaledVector(p.forward, distF).addScaledVector(side, p.state === 'transform' ? 1.4 : 2.2).add(new THREE.Vector3(0, 0.45, 0));
      this.camPos.lerp(closePos, Math.min(1, dt * 10));
      this.camLook.lerp(p.chestPos, Math.min(1, dt * 12));
      this.applyCameraShake();
      return;
    }

    // 经典《龙珠 Z：电光火石 3》过肩追尾锁定镜头！
    const toEnemy = e.pos.clone().sub(p.pos).setY(0);
    const dist = Math.max(2, toEnemy.length());
    toEnemy.normalize();
    const right = new THREE.Vector3(-toEnemy.z, 0, toEnemy.x);

    const followDist = THREE.MathUtils.clamp(6.8 + dist * 0.14, 6.8, 10.6);
    const desiredCam = p.pos
      .clone()
      .addScaledVector(toEnemy, -followDist)
      .addScaledVector(right, 1.9)
      .add(new THREE.Vector3(0, 3.0 + Math.max(0, (p.pos.y - e.pos.y) * 0.12), 0));

    desiredCam.y = Math.max(1.2, desiredCam.y);

    const desiredLook = p.chestPos.clone().lerp(e.chestPos, 0.62);
    this.camPos.lerp(desiredCam, Math.min(1, dt * 7.5));
    this.camLook.lerp(desiredLook, Math.min(1, dt * 9.5));
    this.applyCameraShake();
  }

  private applyCameraShake(): void {
    const sx = (Math.random() - 0.5) * this.shakeIntensity;
    const sy = (Math.random() - 0.5) * this.shakeIntensity;
    const sz = (Math.random() - 0.5) * this.shakeIntensity * 0.5;
    this.camera.position.set(this.camPos.x + sx, this.camPos.y + sy, this.camPos.z + sz);
    this.camera.lookAt(this.camLook);
    this.shakeIntensity = Math.max(0, this.shakeIntensity - 0.045);
  }

  private emitHud(): void {
    if (!this.fighters) return;
    const p = this.player;
    const e = this.enemy;
    this.callbacks.onHudUpdate({
      phase: this.phase,
      mode: this.mode,
      playerId: this.playerId,
      enemyId: this.enemyId,
      timer: Math.ceil(this.roundTimer),
      winner: this.winner,
      player: p.getHudState(),
      enemy: e.getHudState(),
      bannerText: this.bannerText,
      bannerSub: this.bannerSub,
      bannerColor: this.bannerColor,
      bannerKey: this.bannerKey,
      clashActive: this.clashActive,
      clashProgress: this.clashProgress,
      clashMashCount: this.clashMashCount,
      muted: this.sound.muted,
      playerBlindAlpha: p.blindTimer > 0 ? Math.min(0.92, p.blindTimer * 0.75) : 0,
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
      touchLayout: { ...this.touchLayout },
    });
  }
}
