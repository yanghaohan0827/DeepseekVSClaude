import { GPT_FORMS, GPT_ORDER } from '../game/data/gptMoveset';
import { GEMINI_FORMS, GEMINI_ORDER } from '../game/data/geminiMoveset';
import CLAUDE_MOVESET from '../game/data/claudeMoveset';
import {
  DEEPSEEK_FORM_ORDER,
  DEEPSEEK_SLOT_ORDER,
  getDeepSeekForm,
  type DeepSeekFormId,
} from '../game/data/deepseekData';
import type { FormId } from '../game/data/movesetTypes';
import {
  ACTION_LABELS,
  BINDABLE_ACTIONS,
  DEFAULT_KEY_BINDINGS,
  MOVEMENT_KEYS,
  formatKeyCode,
  formatSlotKey,
  type BindableAction,
  type TouchLayout,
} from '../game/keyBindings';
import { loadCareerRecords, resetCareerRecords } from '../game/records';
import {
  AI_PERSONALITIES,
  DISTILL_TOKEN_LIMIT,
  FIGHTER_PROFILES,
  MAP_PROFILES,
  type AiPersonality,
  type AiTier,
  type AnyFormId,
  type AudioSettings,
  type FighterHudState,
  type FighterId,
  type GameMode,
  type HudSnapshot,
  type MapId,
  type MobileControlsMode,
  type SpectatorCamMode,
  type TrainingAiPreset,
  type TrainingSandbox,
} from '../game/types';

export type MenuPage = 'title' | 'home' | 'mode' | 'select' | 'movelist' | 'records' | 'settings';

export interface HudActions {
  onSelectPlayer: (id: FighterId) => void;
  onSelectEnemy: (id: FighterId) => void;
  onSelectMode: (mode: GameMode) => void;
  onSetAiVsAiTier: (tier: AiTier, slot?: 'p1' | 'p2') => void;
  onSetAiVsAiPersonality: (p: AiPersonality, slot?: 'p1' | 'p2') => void;
  onSetSpectatorCam: (cam: SpectatorCamMode) => void;
  onSetSpectatorSpeed: (spd: number) => void;
  onSelectMap: (mapId: MapId) => void;
  onPreviewForm: (id: FighterId, form: AnyFormId) => void;
  onStart: () => void;
  onReturnMenu: () => void;
  onToggleMute: () => void;
  onToggleRicePersona: (enabled: boolean) => void;
  onSetMobileControls: (mode: MobileControlsMode) => void;
  onSetPaused: (paused: boolean) => void;
  onSetKeyBinding: (action: BindableAction, code: string) => void;
  onResetKeyBindings: () => void;
  onSetTouchLayout: (patch: Partial<TouchLayout>) => void;
  onResetTouchLayout: () => void;
  onSetSuspendKeys: (suspend: boolean) => void;
  onToggleFullscreen: () => void;
  onSetTrainingSandbox: (patch: Partial<TrainingSandbox>) => void;
  onResetBuildings: () => void;
  onToggleMobileSkillShortcuts: (show: boolean) => void;
  onSetUnlimitedTime: (enabled: boolean) => void;
  onSetAiPersonality: (p: AiPersonality) => void;
  onSetAudioSettings: (patch: Partial<AudioSettings>) => void;
  onReplayKo: () => void;
  onMenuPageChange?: (page: MenuPage) => void;
  onToggleRoomWeather?: () => void;
  onEnterRoomShowcase?: () => void;
  onOpenTouchEditor: () => void;
}

const CLAUDE_FORM_ORDER: FormId[] = ['haiku', 'sonnet', 'opus', 'fable'];

export class HudView {
  private root: HTMLElement;
  private actions: HudActions;
  private lastPhase = '';
  private menuPage: MenuPage = typeof location !== 'undefined' && location.hash === '#home' ? 'home' : 'title';
  private lastRenderedPage = '';
  private lastBannerKey = -1;
  private lastSubtitleKey = -1;
  private lastKiPopupKey = -1;
  private movelistChar: FighterId = 'deepseek';
  private movelistForm: AnyFormId = 'flash';
  private movelistView: 'skills' | 'combos' = 'skills';
  private settingsTab: 'basic' | 'display' | 'keys' = 'basic';
  private spectatePickSlot: 'p1' | 'p2' = 'p1';
  private selectReturnPage: 'home' | 'mode' = 'mode';
  private returnToPause = false;
  private pausedOverlayOpen = false;
  private roomDay = false;
  private comboAnimState: Record<string, { lastCombo: number; dispDmg: number; targetDmg: number }> = {
    'p-combo': { lastCombo: 0, dispDmg: 0, targetDmg: 0 },
    'e-combo': { lastCombo: 0, dispDmg: 0, targetDmg: 0 },
  };
  private lastHpByPrefix: Record<'p' | 'e', number> = { p: 1000, e: 1000 };
  private titleKeyHandler: ((e: KeyboardEvent) => void) | null = null;
  private rebindAction: BindableAction | null = null;
  private rebindKeyHandler: ((e: KeyboardEvent) => void) | null = null;
  private latestSnap: HudSnapshot | null = null;
  private menuBubbleLayer: HTMLDivElement;
  private menuBubbleNodes = new Map<FighterId, { el: HTMLDivElement; key: string }>();

  constructor(root: HTMLElement, actions: HudActions) {
    this.root = root;
    this.actions = actions;
    this.menuBubbleLayer = document.createElement('div');
    this.menuBubbleLayer.className = 'ba-bubble-layer';
    document.body.appendChild(this.menuBubbleLayer);
    window.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.code !== 'Escape' || e.repeat) return;
      if (this.rebindAction !== null) return;
      const ph = this.latestSnap?.phase;
      if (ph === 'fight' || ph === 'intro' || ph === 'clash') {
        e.preventDefault();
        if (this.pausedOverlayOpen) {
          this.closePauseOverlay();
        } else {
          this.actions.onSetPaused(true);
          this.renderPauseOverlay();
        }
      }
    });
  }

  public updateMenuBubbles(
    bubbles: Array<{ id: FighterId; text: string; xPct: number; yPct: number; mood: string }>
  ): void {
    const alive = new Set<FighterId>();
    for (const b of bubbles) {
      alive.add(b.id);
      const key = `${b.text}|${b.mood}`;
      const existing = this.menuBubbleNodes.get(b.id);
      if (existing && existing.key === key) {
        // 复用同一 DOM 节点，仅平滑更新坐标，杜绝重建重播入场动画导致闪烁！
        existing.el.style.left = `${b.xPct.toFixed(2)}%`;
        existing.el.style.top = `${b.yPct.toFixed(2)}%`;
      } else {
        if (existing) existing.el.remove();
        const el = document.createElement('div');
        el.className = `ba-bubble mood-${b.mood} char-${b.id}`;
        el.style.left = `${b.xPct.toFixed(2)}%`;
        el.style.top = `${b.yPct.toFixed(2)}%`;
        el.innerHTML = `<span class="ba-bubble-dot"></span>${b.text}`;
        this.menuBubbleLayer.appendChild(el);
        this.menuBubbleNodes.set(b.id, { el, key });
      }
    }
    for (const [id, node] of this.menuBubbleNodes) {
      if (!alive.has(id)) {
        node.el.remove();
        this.menuBubbleNodes.delete(id);
      }
    }
  }

  /** 同步 302 室当前晴雨状态到大厅顶栏快捷按钮 */
  public setRoomDay(day: boolean): void {
    this.roomDay = day;
    const btn = this.root.querySelector('#nav-room-weather') as HTMLButtonElement | null;
    if (btn) {
      const ic = btn.querySelector('.bi-ic');
      const lb = btn.querySelector('.bi-lb');
      if (ic) ic.textContent = day ? '☀️' : '🌧';
      if (lb) lb.textContent = day ? '晴天' : '雨夜';
      btn.title = day ? '切换 302 室为雨夜' : '切换 302 室为晴天';
    }
  }

  public closeTouchEditor(): void {
    this.root.style.visibility = '';
    this.root.style.pointerEvents = '';
    this.lastRenderedPage = '';
    if (this.latestSnap) {
      if (this.latestSnap.phase === 'menu') {
        this.render(this.latestSnap);
      } else if (this.pausedOverlayOpen) {
        this.renderPauseOverlay();
      }
    }
  }

  public showLoading(pct: number, label: string, canRetry = false): void {
    this.root.innerHTML = `
      <div class="loading-screen">
        <div class="title-kicker">AI BRAWL ARENA</div>
        <h1 class="game-title" style="font-size:clamp(32px,6vw,52px);">AI 大乱斗</h1>
        <div class="loading-sub" style="text-align:center;max-width:86vw;line-height:1.5;">${label}</div>
        <div class="loading-bar">
          <div class="loading-bar-fill" style="width:${Math.min(100, Math.max(0, pct))}%"></div>
        </div>
        ${canRetry ? '<button class="arena-primary-btn" id="btn-retry-load" style="margin-top:8px;">刷新重试</button>' : ''}
      </div>
    `;
    if (canRetry) {
      this.root.querySelector('#btn-retry-load')?.addEventListener('click', () => location.reload());
    }
  }

  private detachTitleKey(): void {
    if (this.titleKeyHandler) {
      window.removeEventListener('keydown', this.titleKeyHandler);
      this.titleKeyHandler = null;
    }
  }

  private detachRebindKey(): void {
    if (this.rebindKeyHandler) {
      window.removeEventListener('keydown', this.rebindKeyHandler, true);
      this.rebindKeyHandler = null;
    }
    this.rebindAction = null;
    this.actions.onSetSuspendKeys(false);
  }

  private goPage(page: MenuPage): void {
    this.detachTitleKey();
    this.detachRebindKey();
    this.menuPage = page;
    this.lastRenderedPage = '';
    this.actions.onMenuPageChange?.(page);
    if (this.latestSnap) this.render(this.latestSnap);
  }

  public render(snap: HudSnapshot): void {
    if (this.menuPage === 'select' && (this.latestSnap?.playerId !== snap.playerId || this.latestSnap?.enemyId !== snap.enemyId)) {
      this.lastRenderedPage = '';
    }
    this.latestSnap = snap;

    if (snap.phase === 'menu') {
      if (this.lastPhase !== 'menu') {
        this.pausedOverlayOpen = false;
        this.returnToPause = false;
        // 返回菜单默认回到主菜单页（首次启动从 title 页开始）
        if (this.lastPhase === 'battle') {
          this.menuPage = 'home';
        }
        this.lastRenderedPage = '';
      }
      this.lastPhase = 'menu';

      if (this.lastRenderedPage !== this.menuPage) {
        this.actions.onMenuPageChange?.(this.menuPage);
        this.renderMenuPage(snap);
        this.lastRenderedPage = this.menuPage;
      } else if (this.menuPage === 'select') {
        this.updateSelectHighlight(snap);
      } else if (this.menuPage === 'settings') {
        this.updateSettingsButtons(snap);
      }
      return;
    }

    // 进入战斗
    this.detachTitleKey();
    if (this.lastPhase !== 'battle') {
      this.renderBattleShell(snap);
      this.lastPhase = 'battle';
      this.lastBannerKey = -1;
      this.lastSubtitleKey = -1;
      this.lastKiPopupKey = -1;
      this.pausedOverlayOpen = false;
      this.returnToPause = false;
    }

    this.updateFighterBar('p', snap.player, snap.ricePersonaEnabled);
    this.updateFighterBar('e', snap.enemy, snap.ricePersonaEnabled);
    this.updateSkillBar(snap.player);

    // 致盲白屏 & 时停滤镜
    const blindOverlay = this.root.querySelector('#fx-blind-overlay') as HTMLElement | null;
    if (blindOverlay) blindOverlay.style.opacity = String(snap.playerBlindAlpha);
    const tsOverlay = this.root.querySelector('#fx-timestop-overlay') as HTMLElement | null;
    if (tsOverlay) tsOverlay.style.opacity = snap.timeStopActive ? '1' : '0';

    const timerEl = this.root.querySelector('#hud-timer');
    if (timerEl) timerEl.textContent = snap.unlimitedTime ? '∞' : String(snap.timer).padStart(3, '0');
    const destEl = this.root.querySelector('#hud-destruct');
    if (destEl) destEl.textContent = `💥 ${snap.destructionPct}%`;

    // 屏幕外敌人极小方向三角箭头（无文字）
    const offEl = this.root.querySelector('#offscreen-arrow') as HTMLElement | null;
    if (offEl) {
      if (snap.offscreenEnemy && snap.offscreenEnemy.active) {
        const oe = snap.offscreenEnemy;
        offEl.style.display = 'block';
        offEl.style.left = `${oe.xPct}%`;
        offEl.style.top = `${oe.yPct}%`;
        offEl.style.transform = `translate(-50%, -50%) rotate(${oe.angleDeg}deg)`;
        offEl.style.borderLeftColor = oe.color;
      } else {
        offEl.style.display = 'none';
      }
    }

    // 连击显示
    this.updateCombo('p-combo', snap.player);
    this.updateCombo('e-combo', snap.enemy);

    // 干饭 +N 弹字
    const kiPop = this.root.querySelector('#ki-popup-wrap') as HTMLElement | null;
    if (kiPop) {
      if (snap.kiPopupText && snap.kiPopupKey !== this.lastKiPopupKey) {
        this.lastKiPopupKey = snap.kiPopupKey;
        kiPop.innerHTML = `<div class="ki-popup" data-k="${snap.kiPopupKey}">🍚 ${snap.kiPopupText}</div>`;
      } else if (!snap.kiPopupText && kiPop.innerHTML !== '') {
        kiPop.innerHTML = '';
      }
    }

    // 语音字幕气泡
    const subWrap = this.root.querySelector('#subtitle-wrap') as HTMLElement | null;
    if (subWrap) {
      if (snap.subtitleText) {
        if (snap.subtitleKey !== this.lastSubtitleKey) {
          this.lastSubtitleKey = snap.subtitleKey;
          subWrap.innerHTML = `
            <div class="subtitle-toast" style="--sub-col:${snap.subtitleColor}">
              <span class="sub-speaker">${snap.subtitleSpeaker}</span>
              <span class="sub-text">${snap.subtitleText}</span>
            </div>
          `;
        }
      } else if (subWrap.innerHTML !== '') {
        subWrap.innerHTML = '';
      }
    }

    // 爆发横幅
    const bannerWrap = this.root.querySelector('#banner-wrap') as HTMLElement | null;
    if (bannerWrap) {
      if (snap.bannerText) {
        if (snap.bannerKey !== this.lastBannerKey) {
          this.lastBannerKey = snap.bannerKey;
          bannerWrap.innerHTML = `
            <div class="center-banner" style="--banner-glow:${snap.bannerColor}">
              <div class="banner-main">${snap.bannerText}</div>
              <div class="banner-sub">${snap.bannerSub}</div>
            </div>
          `;
        }
      } else if (bannerWrap.innerHTML !== '') {
        bannerWrap.innerHTML = '';
      }
    }

    // 对波 / 冲撞高速连打狂点条（两侧标出变身档位推力倍率！）
    const clashWrap = this.root.querySelector('#clash-wrap') as HTMLElement | null;
    if (clashWrap) {
      if (snap.clashActive) {
        const pct = Math.round(snap.clashProgress * 100);
        const label = snap.clashKind === 'rush' ? 'SPEED CLASH' : 'BEAM CLASH';
        const pAdv = snap.clashPlayerMul > snap.clashEnemyMul;
        const eAdv = snap.clashEnemyMul > snap.clashPlayerMul;
        clashWrap.innerHTML = `
          <div class="clash-overlay">
            <div class="clash-title">⚡ ${label} (${snap.clashMashCount})</div>
            <div class="clash-bar-row">
              <span class="clash-mul ${pAdv ? 'adv' : ''}">1P ×${snap.clashPlayerMul.toFixed(2)}</span>
              <div class="clash-bar-shell" style="background:linear-gradient(90deg, ${snap.enemy.primaryColor}, #102040);">
                <div class="clash-bar-player" style="width:${pct}%;background:linear-gradient(90deg, ${snap.player.primaryColor}, #fff5a8);"></div>
                <div class="clash-divider" style="left:${pct}%;"></div>
              </div>
              <span class="clash-mul ${eAdv ? 'adv' : ''}">2P ×${snap.clashEnemyMul.toFixed(2)}</span>
            </div>
          </div>
        `;
      } else if (clashWrap.innerHTML !== '') {
        clashWrap.innerHTML = '';
      }
    }

    // 同步训练场沙盒快捷栏状态
    const sbWrap = this.root.querySelector('#sandbox-wrap');
    if (sbWrap && snap.mode === 'training') {
      sbWrap.querySelector('#sb-tok')?.classList.toggle('active', snap.trainingSandbox.infiniteTokens);
      sbWrap.querySelector('#sb-sp')?.classList.toggle('active', snap.trainingSandbox.infiniteSparking);
      sbWrap.querySelectorAll('.sb-ai-btn').forEach((btn) => {
        btn.classList.toggle('active', (btn as HTMLElement).dataset.ai === snap.trainingSandbox.aiPreset);
      });
    }

    // 脱锁气息搜索雷达指示（极简脉冲环，仅在玩家脱锁时显示，重锁立刻隐藏）
    const lockHud = this.root.querySelector('#lock-search-hud') as HTMLElement | null;
    if (lockHud) {
      const show = !snap.playerLockedOn && snap.mode !== 'ai_vs_ai' && snap.phase === 'fight';
      lockHud.style.display = show ? 'flex' : 'none';
      if (show) {
        const ring = lockHud.querySelector('.ls-fill') as HTMLElement | null;
        if (ring) {
          ring.style.width = `${Math.round(snap.playerSearchProgress * 100)}%`;
        }
        lockHud.classList.toggle('blocked', snap.playerSightBlocked);
      }
    }

    // 同步观战模式视角与倍速按钮高亮
    const specBar = this.root.querySelector('#spectator-bar');
    if (specBar && snap.mode === 'ai_vs_ai') {
      specBar.querySelectorAll('.spec-cam-btn').forEach((btn) => {
        btn.classList.toggle('active', (btn as HTMLElement).dataset.cam === snap.spectatorCamMode);
      });
      specBar.querySelectorAll('.spec-spd-btn').forEach((btn) => {
        btn.classList.toggle('active', Number((btn as HTMLElement).dataset.spd) === snap.spectatorSpeed);
      });
    }

    // KO 结算面板（含 AI Benchmark 评级报告 + 慢放重播！）
    const koWrap = this.root.querySelector('#ko-wrap') as HTMLElement | null;
    if (koWrap) {
      if (snap.phase === 'ko' && snap.winner) {
        if (snap.koReplayActive) {
          koWrap.innerHTML = `<div class="ko-replay-tag">▶ KO REPLAY · 0.35×</div>`;
        } else if (!koWrap.querySelector('.ko-panel')) {
          const wp = FIGHTER_PROFILES[snap.winner];
          const st = snap.battleStats;
          const statsHtml = st
            ? `
            <div class="bm-card">
              <div class="bm-grade grade-${st.grade}">${st.grade}</div>
              <div class="bm-grid">
                <div><span>最高连击</span><b>${st.maxCombo}</b></div>
                <div><span>破防碎盾</span><b>${st.guardBreaks}</b></div>
                <div><span>弹反/拍飞</span><b>${st.reflects}/${st.deflects}</b></div>
                <div><span>蒸馏退变</span><b>${st.distillReverts}</b></div>
                <div><span>甩抓/对拼</span><b>${st.grabTechs}/${st.clashesWon}</b></div>
                <div><span>拆毁/伤害</span><b>${st.buildingsDestroyed}/${st.damageDealt}</b></div>
              </div>
            </div>
            `
            : '';
          koWrap.innerHTML = `
            <div class="ko-panel">
              ${statsHtml}
              <div class="ko-quote">${wp.name}：${wp.winQuote}</div>
              <div class="ko-btns">
                ${snap.hasKoReplay ? '<button class="arena-ghost-btn" id="btn-replay-ko">▶ 重播 KO 慢放</button>' : ''}
                <button class="arena-primary-btn" id="btn-rematch">再来一局</button>
                <button class="arena-ghost-btn" id="btn-menu-ko">返回主菜单</button>
              </div>
            </div>
          `;
          koWrap.querySelector('#btn-replay-ko')?.addEventListener('click', () => this.actions.onReplayKo());
          koWrap.querySelector('#btn-rematch')?.addEventListener('click', () => this.actions.onStart());
          koWrap.querySelector('#btn-menu-ko')?.addEventListener('click', () => this.actions.onReturnMenu());
        }
      } else if (koWrap.innerHTML !== '') {
        koWrap.innerHTML = '';
      }
    }
  }

  private renderMenuPage(snap: HudSnapshot): void {
    switch (this.menuPage) {
      case 'title':
        this.renderTitlePage();
        break;
      case 'home':
        this.renderHomePage(snap);
        break;
      case 'mode':
        this.renderModePage(snap);
        break;
      case 'select':
        this.renderSelectPage(snap);
        break;
      case 'movelist':
        this.renderMovelistPage(false);
        break;
      case 'records':
        this.renderRecordsPage();
        break;
      case 'settings':
        this.renderSettingsPage(snap);
        break;
    }
  }

  /** 1) 主标题页（蔚蓝档案清爽蓝白青春感，完整留白展示云端圆台双人合照） */
  private renderTitlePage(): void {
    this.root.innerHTML = `
      <div class="page-overlay page-title ba-page" id="title-tap">
        <div class="ba-title-top">
          <div class="ba-kicker">AI BRAWL ARENA // 3D ANIME FIGHTER</div>
          <h1 class="ba-game-title">AI 大乱斗</h1>
          <div class="ba-subtitle">${Object.values(FIGHTER_PROFILES).map(({ name }) => name).join(' · ')}</div>
        </div>
        <div class="ba-title-bottom">
          <button class="ba-cta-btn" id="btn-enter-menu">
            <span class="ba-cta-play">▶</span>
            <span>点击进入大厅</span>
          </button>
          <div class="ba-title-hint">TAP SCREEN OR PRESS ANY KEY</div>
        </div>
      </div>
    `;
    const enter = () => this.goPage('home');
    this.root.querySelector('#title-tap')?.addEventListener('click', enter);
    this.titleKeyHandler = (e: KeyboardEvent) => {
      if (['ShiftLeft', 'ShiftRight', 'ControlLeft', 'AltLeft'].includes(e.code)) return;
      enter();
    };
    window.addEventListener('keydown', this.titleKeyHandler);
  }

  /** 2) 主大厅页（仿米家启动器清爽结构：右上角紧凑图标导航 + 画面正中双人合照 + 底部悬浮开战栏！） */
  private renderHomePage(snap: HudSnapshot): void {
    const modeItems: Array<{ id: GameMode; label: string; tag?: string }> = [
      { id: 'easy', label: '新兵' },
      { id: 'pve', label: '标准' },
      { id: 'hard', label: '宗师' },
      { id: 'super_ai', label: '超级AI', tag: '🔥' },
    ];
    const activeDuelMode: GameMode =
      snap.mode === 'easy' || snap.mode === 'pve' || snap.mode === 'hard' || snap.mode === 'super_ai'
        ? snap.mode
        : 'pve';

    this.root.innerHTML = `
      <div class="page-overlay page-home ba-page ba-home">
        <header class="ba-home-header">
          <div class="ba-brand-pill" id="nav-back-title" title="返回标题">
            <span class="ba-brand-dot"></span>
            <div class="ba-brand-txt">
              <strong>AI 大乱斗</strong>
              <small>302 ROOM · ARENA</small>
            </div>
          </div>

          <nav class="ba-top-nav">
            <button class="ba-icon-btn" id="nav-training">
              <span class="bi-ic">🎯</span><span class="bi-lb">练习</span>
            </button>
            <button class="ba-icon-btn" id="nav-spectate">
              <span class="bi-ic">🍿</span><span class="bi-lb">观战</span>
            </button>
            <button class="ba-icon-btn" id="nav-movelist">
              <span class="bi-ic">📖</span><span class="bi-lb">图鉴</span>
            </button>
            <button class="ba-icon-btn" id="nav-records">
              <span class="bi-ic">🏆</span><span class="bi-lb">战绩</span>
            </button>
            <button class="ba-icon-btn" id="nav-settings">
              <span class="bi-ic">⚙️</span><span class="bi-lb">设置</span>
            </button>
            <button class="ba-icon-btn room-accent" id="nav-room-weather" title="${this.roomDay ? '切换 302 室为雨夜' : '切换 302 室为晴天'}">
              <span class="bi-ic">${this.roomDay ? '☀️' : '🌧'}</span><span class="bi-lb">${this.roomDay ? '晴天' : '雨夜'}</span>
            </button>
            <button class="ba-icon-btn room-accent" id="nav-room-showcase" title="进入完整 302 室观赏与拍照模式">
              <span class="bi-ic">📷</span><span class="bi-lb">观赏</span>
            </button>
            <button class="ba-icon-btn mini" id="nav-mute" title="开关声音">
              <span class="bi-ic">${snap.muted ? '🔇' : '🔊'}</span>
            </button>
          </nav>
        </header>

        <footer class="ba-home-dock">
          <div class="ba-dock-left">
            <div class="ba-dock-meta">
              <span class="ba-status-chip">${snap.ricePersonaEnabled ? '🍙 干饭魂皮肤' : '⚡ 标准皮肤'}</span>
              <button class="ba-link-chip" id="nav-more-modes">全部模式 ›</button>
            </div>
            <div class="ba-quick-modes">
              ${modeItems
                .map(
                  (m) => `<button class="ba-mode-pill ${activeDuelMode === m.id ? 'active' : ''} ${m.id === 'super_ai' ? 'omega' : ''}" data-quick-mode="${m.id}">${m.tag ?? ''}${m.label}</button>`
                )
                .join('')}
            </div>
          </div>

          <button class="ba-start-cta" id="nav-duel">
            <span class="bs-main">⚔️ 开始对战</span>
            <span class="bs-sub">SELECT FIGHTER · 出击</span>
          </button>
        </footer>
      </div>
    `;

    this.root.querySelectorAll('.ba-mode-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        const m = (btn as HTMLElement).dataset.quickMode as GameMode;
        this.actions.onSelectMode(m);
        this.root.querySelectorAll('.ba-mode-pill').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });
    this.root.querySelector('#nav-duel')?.addEventListener('click', () => {
      if (snap.mode === 'training' || snap.mode === 'ai_vs_ai') this.actions.onSelectMode('pve');
      this.selectReturnPage = 'home';
      this.goPage('select');
    });
    this.root.querySelector('#nav-room-weather')?.addEventListener('click', () => this.actions.onToggleRoomWeather?.());
    this.root.querySelector('#nav-room-showcase')?.addEventListener('click', () => this.actions.onEnterRoomShowcase?.());
    this.root.querySelector('#nav-more-modes')?.addEventListener('click', () => this.goPage('mode'));
    this.root.querySelector('#nav-training')?.addEventListener('click', () => {
      this.selectReturnPage = 'home';
      this.actions.onSelectMode('training');
      this.goPage('select');
    });
    this.root.querySelector('#nav-spectate')?.addEventListener('click', () => {
      this.spectatePickSlot = 'p1';
      this.selectReturnPage = 'home';
      this.actions.onSelectMode('ai_vs_ai');
      this.goPage('select');
    });
    this.root.querySelector('#nav-movelist')?.addEventListener('click', () => {
      this.movelistChar = snap.playerId;
      this.movelistForm = snap.playerId === 'dragon' ? 'luna' : snap.playerId === 'gemini' ? 'hydrogen' : snap.playerId === 'deepseek' ? 'flash' : 'haiku';
      this.goPage('movelist');
    });
    this.root.querySelector('#nav-records')?.addEventListener('click', () => this.goPage('records'));
    this.root.querySelector('#nav-settings')?.addEventListener('click', () => this.goPage('settings'));
    this.root.querySelector('#nav-mute')?.addEventListener('click', () => {
      this.actions.onToggleMute();
      this.lastRenderedPage = '';
    });
    this.root.querySelector('#nav-back-title')?.addEventListener('click', () => this.goPage('title'));
  }

  /** 3) 对战模式页 */
  private renderModePage(snap: HudSnapshot): void {
    this.root.innerHTML = `
      <div class="page-overlay page-sub">
        <div class="sub-panel wide">
          <div class="sub-header">
            <button class="back-chip" id="mode-back">‹ 返回</button>
            <h2>选择对战难度</h2>
          </div>

          <div class="mode-cards four">
            <button class="mode-card ${snap.mode === 'easy' ? 'active' : ''}" data-mode="easy">
              <div class="mc-tag">TIER 1 · ROOKIE</div>
              <div class="mc-title">新兵 AI</div>
              <div class="mc-desc">节奏舒缓、极少防御与弹反，适合轻松上手练连段</div>
            </button>
            <button class="mode-card ${snap.mode === 'pve' ? 'active' : ''}" data-mode="pve">
              <div class="mc-tag">TIER 2 · NORMAL</div>
              <div class="mc-title">标准 AI</div>
              <div class="mc-desc">懂避障冲刺、拉距聚气、适度防反与变身</div>
            </button>
            <button class="mode-card hard ${snap.mode === 'hard' ? 'active' : ''}" data-mode="hard">
              <div class="mc-tag">TIER 3 · MASTER</div>
              <div class="mc-title">宗师 AI</div>
              <div class="mc-desc">高频连段、智能变身、会受身与弹反，刺激但可战胜</div>
            </button>
            <button class="mode-card super ${snap.mode === 'super_ai' ? 'active' : ''}" data-mode="super_ai">
              <div class="mc-tag">OMEGA · 零作弊公平</div>
              <div class="mc-title">🔥 满血超级 AI</div>
              <div class="mc-desc">同血同气零隐藏倍率，帧级弹道预测/极限弹反/完美博弈</div>
            </button>
            <button class="mode-card spectate ${snap.mode === 'ai_vs_ai' ? 'active' : ''}" data-mode="ai_vs_ai">
              <div class="mc-tag">SPECTATE · AI vs AI</div>
              <div class="mc-title">👁 观战模式</div>
              <div class="mc-desc">双 AI 自主巅峰对决，自由切换导播/1P/2P/俯瞰视角与倍速</div>
            </button>
          </div>

          <div class="sub-footer">
            <button class="arena-primary-btn" id="mode-next">下一步：选择角色 ›</button>
          </div>
        </div>
      </div>
    `;
    this.root.querySelector('#mode-back')?.addEventListener('click', () => this.goPage('home'));
    this.root.querySelectorAll('.mode-card').forEach((card) => {
      card.addEventListener('click', () => {
        const m = (card as HTMLElement).dataset.mode as GameMode;
        this.actions.onSelectMode(m);
        this.root.querySelectorAll('.mode-card').forEach((c) => c.classList.toggle('active', c === card));
      });
    });
    this.root.querySelector('#mode-next')?.addEventListener('click', () => {
      this.selectReturnPage = 'mode';
      this.goPage('select');
    });
  }

  /** 4) 角色选择页（左右分屏 VS 大卡构图 + 中央完整露出 3D 云端双人合照 + 底部精简开战条！） */
  private renderSelectPage(snap: HudSnapshot): void {
    const ids: FighterId[] = ['claude', 'deepseek', 'dragon', 'gemini'];
    const pProf = FIGHTER_PROFILES[snap.playerId];
    const eProf = FIGHTER_PROFILES[snap.enemyId];
    const isSpec = snap.mode === 'ai_vs_ai';
    const isTrain = snap.mode === 'training';
    const modeLabel =
      isTrain
        ? '🎯 自由练习'
        : isSpec
          ? '🍿 AI vs AI 观战'
          : snap.mode === 'easy'
            ? '新兵 AI'
            : snap.mode === 'hard'
              ? '宗师 AI'
              : snap.mode === 'super_ai'
                ? '🔥 超级 AI'
                : '标准 AI';

    const formTabs = (id: FighterId): string => {
      if (id === 'deepseek') {
        const cur = snap.previewForms.deepseek ?? 'flash';
        return DEEPSEEK_FORM_ORDER.map(
          (f) => `<button class="vs-form-pill ${cur === f ? 'active' : ''}" data-char="deepseek" data-form="${f}">${f.toUpperCase()}</button>`
        ).join('');
      }
      if (id === 'dragon') {
        const cur = snap.previewForms.dragon ?? 'luna';
        return GPT_ORDER.map(f =>
          `<button class="vs-form-pill ${cur === f ? 'active' : ''}" data-char="dragon" data-form="${f}" title="仅预览，开战从 Luna 起步">${f.toUpperCase()}</button>`
        ).join('');
      }
      if (id === 'gemini') {
        const cur = snap.previewForms.gemini ?? 'hydrogen';
        return GEMINI_ORDER.map(f =>
          `<button class="vs-form-pill ${cur === f ? 'active' : ''}" data-char="gemini" data-form="${f}" title="仅预览，开战从 Hydrogen 起步">${f.toUpperCase()}</button>`
        ).join('');
      }
      if (id === 'claude') {
        const cur = snap.previewForms.claude ?? 'haiku';
        return CLAUDE_FORM_ORDER.map(
          (f) => `<button class="vs-form-pill ${cur === f ? 'active' : ''}" data-char="claude" data-form="${f}">${f.toUpperCase()}</button>`
        ).join('');
      }
      return '';
    };

    const sideRoster = (slot: 'p1' | 'p2', selectedId: FighterId): string =>
      ids
        .map((id) => {
          const p = FIGHTER_PROFILES[id];
          const emoji = id === 'gemini' ? '🌟' : id === 'dragon' ? '✨' : id === 'claude' ? '🌼' : '🐳';
          return `<button class="vs-char-btn ${id} ${selectedId === id ? 'selected' : ''}" data-slot="${slot}" data-pick="${id}">
            <span class="vc-emoji">${emoji}</span>
            <span class="vc-name">${p.name}</span>
          </button>`;
        })
        .join('');

    const tierLabel = (t: AiTier): string =>
      t === 'easy' ? '新兵' : t === 'pve' ? '标准' : t === 'hard' ? '宗师' : '🔥超级';
    const persLabel = (id: AiPersonality): string =>
      AI_PERSONALITIES.find((ap) => ap.id === id)?.label ?? '均衡';

    const aiControls = (slot: 'p1' | 'p2', curTier: AiTier, curPers: AiPersonality): string => `
      <div class="vs-ai-box">
        <div class="vs-ai-row">
          <span class="vs-ai-lb">强度</span>
          <div class="vs-ai-pills">
            ${(['easy', 'pve', 'hard', 'super_ai'] as AiTier[])
              .map((t) => `<button class="vs-mini-pill ${curTier === t ? 'active' : ''}" data-slot="${slot}" data-tier="${t}">${tierLabel(t)}</button>`)
              .join('')}
          </div>
        </div>
        <div class="vs-ai-row">
          <span class="vs-ai-lb">风格</span>
          <div class="vs-ai-pills">
            ${AI_PERSONALITIES.map(
              (ap) => `<button class="vs-mini-pill ${curPers === ap.id ? 'active' : ''}" data-slot="${slot}" data-pers="${ap.id}" title="${ap.desc}">${ap.label}</button>`
            ).join('')}
          </div>
        </div>
      </div>
    `;

    this.root.innerHTML = `
      <div class="page-overlay page-select ba-page ba-select">
        <header class="vs-topbar">
          <button class="back-chip" id="sel-back">‹ 返回大厅</button>
          <div class="sel-mode-tag">${modeLabel}</div>
          <button class="back-chip" id="sel-movelist">📖 出招图鉴</button>
        </header>

        <main class="vs-stage-grid">
          <!-- 左侧 1P 大卡 -->
          <section class="vs-card p1 ${snap.playerId}" id="sel-p1-card">
            <div class="vs-card-head">
              <span class="vs-slot-badge p1">${isSpec ? '1P · AI' : '1P · YOU'}</span>
              <span class="vs-cur-tag">${isSpec ? `${tierLabel(snap.aiVsAiP1Tier)} · ${persLabel(snap.aiVsAiP1Personality)}` : '玩家主控'}</span>
            </div>
            <div class="vs-hero-name">${pProf.name}</div>
            <div class="vs-section-lb">切换角色</div>
            <div class="vs-char-grid">${sideRoster('p1', snap.playerId)}</div>
            <div class="vs-section-lb">形态预览</div>
            <div class="vs-forms">${formTabs(snap.playerId)}</div>
            ${isSpec ? aiControls('p1', snap.aiVsAiP1Tier, snap.aiVsAiP1Personality) : ''}
          </section>

          <!-- 中央通透 3D 合照留空 + 立体 VS 徽章 -->
          <div class="vs-center-gap">
            <div class="vs-emblem">VS</div>
          </div>

          <!-- 右侧 2P / CPU 大卡 -->
          <section class="vs-card p2 ${snap.enemyId}" id="sel-cpu-card">
            <div class="vs-card-head">
              <span class="vs-slot-badge p2">${isTrain ? '木桩 · DUMMY' : isSpec ? '2P · AI' : '2P · CPU'}</span>
              <span class="vs-cur-tag">${isTrain ? '自动回血' : isSpec ? `${tierLabel(snap.aiVsAiP2Tier)} · ${persLabel(snap.aiVsAiP2Personality)}` : `${tierLabel(snap.mode === 'easy' || snap.mode === 'hard' || snap.mode === 'super_ai' ? snap.mode : 'pve')} · ${persLabel(snap.aiPersonality)}`}</span>
            </div>
            <div class="vs-hero-name">${eProf.name}</div>
            <div class="vs-section-lb">对手角色</div>
            <div class="vs-char-grid">${sideRoster('p2', snap.enemyId)}</div>
            <div class="vs-section-lb">形态预览</div>
            <div class="vs-forms">${formTabs(snap.enemyId)}</div>
            ${
              isSpec
                ? aiControls('p2', snap.aiVsAiP2Tier, snap.aiVsAiP2Personality)
                : !isTrain
                  ? `<div class="vs-ai-box">
                      <div class="vs-ai-row">
                        <span class="vs-ai-lb">风格</span>
                        <div class="vs-ai-pills">
                          ${AI_PERSONALITIES.map(
                            (ap) => `<button class="vs-mini-pill ${snap.aiPersonality === ap.id ? 'active' : ''}" data-slot="cpu" data-pers="${ap.id}" title="${ap.desc}">${ap.label}</button>`
                          ).join('')}
                        </div>
                      </div>
                    </div>`
                  : ''
            }
          </section>
        </main>

        <footer class="vs-bottom-bar">
          <div class="vs-map-strip">
            <span class="vs-map-lb">舞台</span>
            ${(['wasteland', 'cybercity', 'sanctuary'] as MapId[])
              .map((mid) => {
                const mp = MAP_PROFILES[mid];
                return `<button class="map-pill ${snap.mapId === mid ? 'active' : ''}" data-map="${mid}">${mp.name}</button>`;
              })
              .join('')}
          </div>
          <button class="ba-start-cta compact" id="btn-start">
            <span class="bs-main">${isSpec ? '👁 开始观战' : '⚔️ 开始战斗！'}</span>
          </button>
        </footer>
      </div>
    `;

    this.root.querySelector('#sel-back')?.addEventListener('click', () => this.goPage(this.selectReturnPage));
    this.root.querySelector('#sel-movelist')?.addEventListener('click', () => {
      const cur = this.latestSnap ?? snap;
      this.movelistChar = cur.playerId;
      this.movelistForm = cur.previewForms[cur.playerId] ?? (cur.playerId === 'dragon' ? 'luna' : cur.playerId === 'gemini' ? 'hydrogen' : cur.playerId === 'deepseek' ? 'flash' : 'haiku');
      this.goPage('movelist');
    });
    this.root.querySelectorAll('.vs-char-btn[data-pick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const el = btn as HTMLElement;
        const slot = el.dataset.slot;
        const id = el.dataset.pick as FighterId;
        if (slot === 'p2') this.actions.onSelectEnemy(id);
        else this.actions.onSelectPlayer(id);
        this.lastRenderedPage = '';
      });
    });
    this.root.querySelectorAll('.vs-form-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        const el = btn as HTMLElement;
        const cid = el.dataset.char as FighterId;
        const fid = el.dataset.form as AnyFormId;
        if (!cid || !fid) return;
        this.actions.onPreviewForm(cid, fid);
        this.root.querySelectorAll(`.vs-form-pill[data-char="${cid}"]`).forEach((b) => b.classList.toggle('active', b === btn));
      });
    });
    this.root.querySelectorAll('.vs-mini-pill[data-tier]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const el = btn as HTMLElement;
        const slot = el.dataset.slot as 'p1' | 'p2';
        const t = el.dataset.tier as AiTier;
        this.actions.onSetAiVsAiTier(t, slot);
        this.lastRenderedPage = '';
      });
    });
    this.root.querySelectorAll('.vs-mini-pill[data-pers]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const el = btn as HTMLElement;
        const slot = el.dataset.slot;
        const pid = el.dataset.pers as AiPersonality;
        if (slot === 'p1' || slot === 'p2') {
          this.actions.onSetAiVsAiPersonality(pid, slot);
        } else {
          this.actions.onSetAiPersonality(pid);
        }
        this.lastRenderedPage = '';
      });
    });
    this.root.querySelectorAll('.map-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mid = (btn as HTMLElement).dataset.map as MapId;
        if (!mid) return;
        this.actions.onSelectMap(mid);
        this.root.querySelectorAll('.map-pill').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });
    this.root.querySelector('#btn-start')?.addEventListener('click', () => this.actions.onStart());
  }

  private updateSelectHighlight(snap: HudSnapshot): void {
    this.root.querySelectorAll('.map-pill').forEach((b) => {
      b.classList.toggle('active', (b as HTMLElement).dataset.map === snap.mapId);
    });
    this.root.querySelectorAll('.vs-form-pill').forEach((b) => {
      const el = b as HTMLElement;
      const cid = el.dataset.char as FighterId;
      el.classList.toggle('active', el.dataset.form === snap.previewForms[cid]);
    });
  }

  /** 5) 招式图鉴页（含完整招式详情 + 连招与体术派生表） */
  private renderMovelistPage(inBattle: boolean): void {
    const tabs: Array<{ id: FighterId; label: string }> = [
      { id: 'deepseek', label: FIGHTER_PROFILES.deepseek.name },
      { id: 'claude', label: FIGHTER_PROFILES.claude.name },
      { id: 'dragon', label: FIGHTER_PROFILES.dragon.name },
      { id: 'gemini', label: FIGHTER_PROFILES.gemini.name },
    ];
    const kb = this.latestSnap?.keyBindings ?? DEFAULT_KEY_BINDINGS;
    const stockUnit = this.movelistChar === 'deepseek' && this.latestSnap?.ricePersonaEnabled ? '饭团' : '算力';
    const typeLabelMap: Record<string, string> = {
      beam: '光束',
      rush_super: '突进乱舞',
      energy_ball: '能量球',
      barrage: '追踪弹幕',
      aoe_burst: '范围爆发',
      buff: '增益',
      counter: '反制',
      instant_sparking: '瞬时爆气',
    };
    const normalizeDesc = (txt: string): string =>
      txt
        .replace(/气珠/g, stockUnit)
        .replace(/(\d+)\s*珠/g, `$1 ${stockUnit}`)
        .replace(/\bKi\b/g, 'Token')
        .replace(/气力/g, 'Token')
        .replace(/L\+O/g, `${formatKeyCode(kb.charge)}+${formatKeyCode(kb.guard)}`)
        .replace(/L\+I/g, `${formatKeyCode(kb.charge)}+${formatKeyCode(kb.ki)}`);

    let formHtml = '';
    let contentHtml = '';
    const dsSlotToSkill: Record<typeof DEEPSEEK_SLOT_ORDER[number], 'blast1_a' | 'blast1_b' | 'blast2_a' | 'blast2_b' | 'ultimate'> = {
      blast1_primary: 'blast1_a',
      blast1_up: 'blast1_b',
      blast2_primary: 'blast2_a',
      blast2_up: 'blast2_b',
      ultimate: 'ultimate',
    };

    const kJ = formatKeyCode(kb.light);
    const kK = formatKeyCode(kb.dash);
    const kI = formatKeyCode(kb.ki);
    const kU = formatKeyCode(kb.guard);
    const kO = formatKeyCode(kb.charge);
    const kM = formatKeyCode(kb.up);
    const kN = formatKeyCode(kb.down);
    const kP = formatKeyCode(kb.transform);

    const triggerLabel = (t: string): string => {
      if ((this.movelistChar === 'dragon' || this.movelistChar === 'gemini') && /^J[1-5]_K$/.test(t)) return kJ + ' × ' + t[1] + ' → ' + kI;
      const m: Record<string, string> = {
        K_tap: `长按${kJ}`,
        K_hold: `蓄力长按${kJ}`,
        Up_K: `↑+长按${kJ}`,
        Down_K: `↓+长按${kJ}`,
        J1_K: `${kJ}1 → 长按${kJ}`,
        J2_K: `${kJ}2 → 长按${kJ}`,
        J3_K: `${kJ}3 → 长按${kJ}`,
        J4_K: `${kJ}4 → 长按${kJ}`,
        J5_K: `${kJ}5 → 长按${kJ}`,
        Dash_J: `${kK}冲刺+${kJ}`,
        Dash_K: `${kK}冲刺+长按${kJ}`,
      };
      return m[t] ?? t;
    };

    if (this.movelistChar === 'deepseek') {
      const fid = (this.movelistForm === 'pro' || this.movelistForm === 'r' ? this.movelistForm : 'flash') as DeepSeekFormId;
      formHtml = DEEPSEEK_FORM_ORDER.map(
        (f) => `<button class="ml-form-btn ${fid === f ? 'active' : ''}" data-form="${f}">${f.toUpperCase()} · ${getDeepSeekForm(f).nameZh}</button>`
      ).join('');
      const df = getDeepSeekForm(fid);

      if (this.movelistView === 'skills') {
        contentHtml = DEEPSEEK_SLOT_ORDER.map((slot) => {
          const s = df.skills[slot];
          const costText = s.isUltimate
            ? `爆气 + ${s.cost.kiBars}格Token`
            : s.cost.blastStocks > 0
              ? `${s.cost.blastStocks}${stockUnit}`
              : `${s.cost.kiBars}格Token`;
          const guardTxt =
            s.guard.tag === 'unblockable'
              ? '不可防御'
              : s.guard.tag === 'utility'
                ? '功能技'
                : s.guard.guardCrush
                  ? '破防'
                  : `可防(磨血${Math.round(s.damage.chipRatio * 100)}%)`;
          const rules = s.specialRulesZh.map((r) => `<li>${normalizeDesc(r)}</li>`).join('');
          const vfxNotes = [...s.presentation.cameraZh, ...s.presentation.vfxZh].slice(0, 3).map(normalizeDesc).join('；');
          return `
            <div class="ml-skill-card detail ${s.isUltimate ? 'ult' : ''}">
              <div class="ml-sk-top">
                <div class="ml-sk-badges">
                  <kbd>${formatSlotKey(dsSlotToSkill[slot], kb)}</kbd>
                  <span class="ml-type-tag">${typeLabelMap[s.type] ?? s.type}</span>
                </div>
                <span class="ml-sk-cost">${costText}</span>
              </div>
              <div class="ml-sk-name">${s.nameZh} <small>${s.nameEn}</small></div>
              <div class="ml-sk-stats">
                <span>伤害 <b>${s.damage.total}</b>${s.damage.hits > 1 ? `(${s.damage.hits}段)` : ''}</span>
                <span>帧数 <b>${s.frames.startup}/${s.frames.active}/${s.frames.recovery}f</b></span>
                <span>${guardTxt}</span>
                ${s.clash.enabled ? '<span class="ml-tag-clash">可拼波</span>' : ''}
                ${s.range.maxDistanceM > 0 ? `<span>射程 <b>${s.range.maxDistanceM}m</b></span>` : ''}
              </div>
              ${rules ? `<ul class="ml-sk-desc">${rules}</ul>` : ''}
              ${vfxNotes ? `<details class="ml-sk-fold"><summary>演出与特效详情</summary><p>${vfxNotes}</p></details>` : ''}
            </div>
          `;
        }).join('');
      } else {
        const normalsHtml = (df.normals ?? [])
          .map(
            (n) => `
            <div class="ml-combo-row">
              <kbd>${kJ}${n.index}</kbd>
              <div class="ml-cr-main">
                <strong>${n.nameZh}</strong>
                <span class="ml-cr-meta">伤 ${n.damage.total} · 帧 ${n.frames.startup}/${n.frames.active}/${n.frames.recovery}f · 射程 ${n.rangeM}m · ${n.knockback.kind}</span>
                <p>${normalizeDesc(n.descriptionZh)}</p>
              </div>
            </div>`
          )
          .join('');
        const derivHtml = (df.rushDerivatives ?? [])
          .map(
            (d) => `
            <div class="ml-combo-row">
              <kbd>${kJ}${d.afterJ}→重</kbd>
              <div class="ml-cr-main">
                <strong>${d.nameZh}${d.teleportBehind ? '（背袭）' : ''}</strong>
                <span class="ml-cr-meta">伤 ${d.damage.total} · ${d.knockback.kind} ${d.knockback.distanceM}m</span>
                <p>${normalizeDesc(d.descriptionZh)}</p>
              </div>
            </div>`
          )
          .join('');
        const heavyHtml = (df.heavyMoves ?? [])
          .map(
            (h) => `
            <div class="ml-combo-row">
              <kbd>${h.input.replace(/K/g, `长按${kJ}`)}</kbd>
              <div class="ml-cr-main">
                <strong>${h.nameZh}</strong>
                <span class="ml-cr-meta">伤 ${h.damage.total} · ${h.guard.guardCrush ? '破防' : '常规'}</span>
                <p>${normalizeDesc(h.descriptionZh)}</p>
              </div>
            </div>`
          )
          .join('');
        const dashHtml = (df.dashStrikes ?? [])
          .map(
            (ds) => `
            <div class="ml-combo-row">
              <kbd>${ds.input === 'dash_j' ? `${kK}+${kJ}` : `${kK}+长按${kJ}`}</kbd>
              <div class="ml-cr-main">
                <strong>${ds.nameZh}</strong>
                <span class="ml-cr-meta">伤 ${ds.damage.total}${ds.damage.hits > 1 ? `(${ds.damage.hits}段)` : ''}</span>
                <p>${normalizeDesc(ds.descriptionZh)}</p>
              </div>
            </div>`
          )
          .join('');
        contentHtml = `
          <div class="ml-combo-section">
            <div class="ml-sec-title">${df.nameZh} · 形态定位</div>
            <p class="ml-passive-desc">${normalizeDesc(df.archetypeZh)}</p>
          </div>
          <div class="ml-combo-section">
            <div class="ml-sec-title">${df.nameZh} · 普通攻击 5 段连击（末段打飞不可追击）</div>
            ${normalsHtml}
          </div>
          <div class="ml-combo-section">
            <div class="ml-sec-title">重击、冲刺打击与连段派生（任意段按住 ${kJ} 可接重击）</div>
            ${derivHtml}
            ${heavyHtml}
            ${dashHtml}
          </div>
          <div class="ml-combo-section">
            <div class="ml-sec-title">气弹与追击（追击阶梯耗气 100/125/150 Token，第 4 次震开）</div>
            <div class="ml-combo-row"><kbd>${kI}</kbd><div class="ml-cr-main"><strong>点按气弹</strong><span class="ml-cr-meta">单发 ${Math.max(12, df.kiBlasts.tap.damagePerShot)} × 1 · 弹速 ${df.kiBlasts.tap.speedMps}m/s</span></div></div>
            <div class="ml-combo-row"><kbd>长按${kI}</kbd><div class="ml-cr-main"><strong>蓄力大气弹</strong><span class="ml-cr-meta">伤 ${df.kiBlasts.charged.damagePerShot} · 击飞/打倒</span></div></div>
            <div class="ml-combo-row"><kbd>长按${kJ}蓄满</kbd><div class="ml-cr-main"><strong>满蓄破防重击</strong><span class="ml-cr-meta">半蓄可防御 · 蓄满 ≥1.05s 碎盾破防</span></div></div>
            <div class="ml-combo-row"><kbd>${kK}+长按${kJ}</kbd><div class="ml-cr-main"><strong>冲刺蓄力重拳</strong><span class="ml-cr-meta">不断冲刺边飞边蓄（松手出拳，满蓄破防）</span></div></div>
            <div class="ml-combo-row"><kbd>${kO}+${kK}+←→</kbd><div class="ml-cr-main"><strong>绕背弧线爆冲</strong><span class="ml-cr-meta">高速圆弧绕向对手侧后方（背面命中直接破防 +20% 伤害）</span></div></div>
            <div class="ml-combo-row"><kbd>连段中${kU}+方向</kbd><div class="ml-cr-main"><strong>残影闪侧</strong><span class="ml-cr-meta">耗 35 Token · 7 帧无敌跟移贴侧，无缝续连</span></div></div>
            <div class="ml-combo-row"><kbd>移动中点按${kK}</kbd><div class="ml-cr-main"><strong>持续冲刺锁存</strong><span class="ml-cr-meta">保持摇杆/方向移动即维持冲刺（松开或防御/受击自动解除）</span></div></div>
            <div class="ml-combo-row"><kbd>${kO}+${kK}+${kJ}</kbd><div class="ml-cr-main"><strong>爆发冲刺重击</strong><span class="ml-cr-meta">耗 35 Token / 8 SP · 瞬切绕背强击飞（绕开正面防御）</span></div></div>
            <div class="ml-combo-row"><kbd>${kO}+${kK}+${kI}</kbd><div class="ml-cr-main"><strong>爆气瞬闪裂空连弹</strong><span class="ml-cr-meta">耗 45 Token / 10 SP · 瞬移斜上方侧翼连发 3 枚不可弹反强追踪气弹</span></div></div>
            <div class="ml-combo-row"><kbd>受大招瞬间${kU}</kbd><div class="ml-cr-main"><strong>受击瞬闪</strong><span class="ml-cr-meta">耗 45 Token / 10 SP · 必杀/终极命中瞬间防御，瞬移至对方侧后方反击位</span></div></div>
            <div class="ml-combo-row"><kbd>追击↑/↓/←→+${kJ}</kbd><div class="ml-cr-main"><strong>Z 瞬移追击派生</strong><span class="ml-cr-meta">↑高速抽飞撞楼 / ↓垂直下砸造坑 / ←→横绕背踢</span></div></div>
          </div>
        `;
      }
    } else {
      const isGpt = this.movelistChar === 'dragon';
      const isGemini = this.movelistChar === 'gemini';
      const forms = isGpt
        ? GPT_ORDER.map(id => GPT_FORMS[id])
        : isGemini
          ? GEMINI_ORDER.map(id => GEMINI_FORMS[id])
          : CLAUDE_FORM_ORDER.map(id => CLAUDE_MOVESET.forms[id]);
      const cf = forms.find(form => form.id === this.movelistForm) ?? forms[0];
      formHtml = forms.map(form =>
        `<button class="ml-form-btn ${cf === form ? 'active' : ''}" data-form="${form.id}">${form.id.toUpperCase()} · ${form.nameZh}</button>`
      ).join('');

      if (this.movelistView === 'skills') {
        contentHtml = cf.skills
          .map((s) => {
            const costText =
              s.slot === 'ultimate'
                ? '爆气'
                : s.cost.blastStock
                  ? `${s.cost.blastStock}算力`
                  : `${Math.round((s.cost.ki ?? 0) / 100)}格Token`;
            const guardTxt = s.hit
              ? !s.hit.guardable || s.hit.tags.includes('unblockable')
                ? '不可防御'
                : s.hit.tags.includes('guard_crush')
                  ? '破防'
                  : `可防(磨血${Math.round(s.hit.chipRatio * 100)}%)`
              : '功能技';
            const vfxNotes = [
              ...s.presentation.camera.map((c) => c.shot),
              ...s.presentation.boneNotes.slice(0, 2),
            ]
              .map(normalizeDesc)
              .join('；');
            const tags = s.hit?.tags ?? [];
            const extraBits: string[] = [];
            if (s.beamClash?.enabled) extraBits.push('可拼波');
            if (tags.includes('homing')) extraBits.push('追踪');
            if (tags.includes('blind')) extraBits.push('致盲');
            if (tags.includes('time_stop')) extraBits.push('时停');
            if (tags.includes('pierce')) extraBits.push('穿透');
            return `
              <div class="ml-skill-card detail ${s.slot === 'ultimate' ? 'ult' : ''}">
                <div class="ml-sk-top">
                  <div class="ml-sk-badges">
                    <kbd>${formatSlotKey(s.slot, kb)}</kbd>
                    <span class="ml-type-tag">${typeLabelMap[s.type] ?? s.type}</span>
                  </div>
                  <span class="ml-sk-cost">${costText}</span>
                </div>
                <div class="ml-sk-name">${s.nameZh} <small>${s.nameEn}</small></div>
                <div class="ml-sk-stats">
                  ${s.hit ? `<span>伤害 <b>${s.hit.totalDamage}</b>${s.hit.hits > 1 ? `(${s.hit.hits}段)` : ''}</span>` : '<span>战术功能技</span>'}
                  <span>帧数 <b>${s.frames.startup}/${s.frames.active}/${s.frames.recovery}f</b></span>
                  <span>${guardTxt}</span>
                  ${extraBits.map((b) => `<span class="ml-tag-clash">${b}</span>`).join('')}
                </div>
                <p class="ml-sk-note">${normalizeDesc(s.designNote)}</p>
                ${vfxNotes ? `<details class="ml-sk-fold"><summary>演出与动作要点</summary><p>${vfxNotes}</p></details>` : ''}
              </div>
            `;
          })
          .join('');
      } else {
        const normalsHtml = cf.basics.combo
          .map(
            (c) => `
            <div class="ml-combo-row">
              <kbd>${kJ}${c.index}</kbd>
              <div class="ml-cr-main">
                <strong>${c.nameZh}</strong>
                <span class="ml-cr-meta">伤 ${c.damage} · 帧 ${c.frames.startup}/${c.frames.active}/${c.frames.recovery}f · 硬直 ${c.hitstunMs}ms · 射程 ${c.reach}m</span>
                <p>${normalizeDesc(c.note)}</p>
              </div>
            </div>`
          )
          .join('');
        const derivHtml = cf.basics.derivations
          .map(
            (d) => `
            <div class="ml-combo-row">
              <kbd>${triggerLabel(d.trigger)}</kbd>
              <div class="ml-cr-main">
                <strong>${d.nameZh}${d.knockback.triggersVanishChase ? '（可追击）' : ''}</strong>
                <span class="ml-cr-meta">伤 ${d.damage} · 帧 ${d.frames.startup}/${d.frames.active}/${d.frames.recovery}f · 击退 ${d.knockback.distance}m</span>
                <p>${normalizeDesc(d.note)}</p>
              </div>
            </div>`
          )
          .join('');
        const kbHtml = cf.basics.kiBlasts
          .map(
            (b) => `
            <div class="ml-combo-row">
              <kbd>${b.mode === 'tap' ? kI : b.mode === 'charged' ? `长按${kI}` : `移动+${kI}`}</kbd>
              <div class="ml-cr-main">
                <strong>${b.nameZh}</strong>
                <span class="ml-cr-meta">单发 ${Math.max(12, b.damagePerShot)} × 1 · 弹速 ${b.speed}m/s · 耗 ${b.kiCostPerShot} Token</span>
                <p>${normalizeDesc(b.note)}</p>
              </div>
            </div>`
          )
          .join('');
        contentHtml = `
          ${isGpt ? `<div class="ml-combo-section">
            <div class="ml-sec-title">Luna → Terra → Sol → Astra</div>
            <p class="ml-passive-desc">按 ${kP} 逐阶变身。变身后持续消耗算力，近战命中和聚气能加快积累。</p>
            <p class="ml-passive-desc">挑空追击　${kJ} × 2 → ${kI} → ${kJ}（留 100 Token）</p>
            <p class="ml-passive-desc">共振下砸　${kJ} × 3 → ${kI}　｜　绕背击飞　${kJ} × 4 → ${kI}</p>
          </div>` : isGemini ? `<div class="ml-combo-section">
            <div class="ml-sec-title">Hydrogen → Helium → Neon → Carbon</div>
            <p class="ml-passive-desc">按 ${kP} 逐阶变身。Helium 享省气并行折扣；Carbon 需半血或爆气从 Neon 升阶，限时 25 秒、命中续时上限 40 秒。</p>
            <p class="ml-passive-desc">挑空追击　${kJ} × 2 → ${kI} → ${kJ}（留 100 Token）</p>
            <p class="ml-passive-desc">星尾下劈　${kJ} × 3 → ${kI}　｜　瞬影背袭　${kJ} × 4 → ${kI}</p>
          </div>` : ''}
          <div class="ml-combo-section">
            <div class="ml-sec-title">${cf.nameZh} · 被动特性：${cf.passive.nameZh}</div>
            <p class="ml-passive-desc">${normalizeDesc(cf.passive.description)}</p>
          </div>
          <div class="ml-combo-section">
            <div class="ml-sec-title">普通攻击 5 段连击（末段打飞不可追击）</div>
            ${normalsHtml}
          </div>
          <div class="ml-combo-section">
            <div class="ml-sec-title">重击与连段派生</div>
            ${derivHtml}
          </div>
          <div class="ml-combo-section">
            <div class="ml-sec-title">气功弹与追击派生（追击阶梯耗气 100/125/150 Token，第 4 次震开）</div>
            ${kbHtml}
            <div class="ml-combo-row"><kbd>长按${kJ}蓄满</kbd><div class="ml-cr-main"><strong>满蓄破防重击</strong><span class="ml-cr-meta">半蓄可防御 · 蓄满 ≥1.05s 碎盾破防</span></div></div>
            <div class="ml-combo-row"><kbd>${kK}+长按${kJ}</kbd><div class="ml-cr-main"><strong>冲刺蓄力重拳</strong><span class="ml-cr-meta">不断冲刺边飞边蓄（松手出拳，满蓄破防）</span></div></div>
            <div class="ml-combo-row"><kbd>${kO}+${kK}+←→</kbd><div class="ml-cr-main"><strong>绕背弧线爆冲</strong><span class="ml-cr-meta">高速圆弧绕向对手侧后方（背面命中直接破防 +20% 伤害）</span></div></div>
            <div class="ml-combo-row"><kbd>连段中${kU}+方向</kbd><div class="ml-cr-main"><strong>残影闪侧</strong><span class="ml-cr-meta">耗 35 Token · 7 帧无敌跟移贴侧，无缝续连</span></div></div>
            <div class="ml-combo-row"><kbd>移动中点按${kK}</kbd><div class="ml-cr-main"><strong>持续冲刺锁存</strong><span class="ml-cr-meta">保持摇杆/方向移动即维持冲刺（松开或防御/受击自动解除）</span></div></div>
            <div class="ml-combo-row"><kbd>${kO}+${kK}+${kJ}</kbd><div class="ml-cr-main"><strong>爆发冲刺重击</strong><span class="ml-cr-meta">耗 35 Token / 8 SP · 瞬切绕背强击飞（绕开正面防御）</span></div></div>
            <div class="ml-combo-row"><kbd>${kO}+${kK}+${kI}</kbd><div class="ml-cr-main"><strong>爆气瞬闪裂空连弹</strong><span class="ml-cr-meta">耗 45 Token / 10 SP · 瞬移斜上方侧翼连发 3 枚不可弹反强追踪气弹</span></div></div>
            <div class="ml-combo-row"><kbd>受大招瞬间${kU}</kbd><div class="ml-cr-main"><strong>受击瞬闪</strong><span class="ml-cr-meta">耗 45 Token / 10 SP · 必杀/终极命中瞬间防御，瞬移至对方侧后方反击位</span></div></div>
            <div class="ml-combo-row"><kbd>追击↑/↓/←→+${kJ}</kbd><div class="ml-cr-main"><strong>Z 瞬移追击派生</strong><span class="ml-cr-meta">↑抽飞撞楼 / ↓下砸造坑 / ←→横绕背踢</span></div></div>
          </div>
        `;
      }
    }

    const panelHtml = `
      <div class="page-overlay page-sub">
        <div class="sub-panel wide">
          <div class="sub-header">
            <button class="back-chip" id="ml-back">‹ 返回</button>
            <h2>招式图鉴</h2>
            <div class="ml-subtabs">
              <button class="ml-subtab ${this.movelistView === 'skills' ? 'active' : ''}" data-view="skills">技能详情</button>
              <button class="ml-subtab ${this.movelistView === 'combos' ? 'active' : ''}" data-view="combos">连招与体术</button>
            </div>
          </div>

          <div class="ml-tabs">
            ${tabs.map((t) => `<button class="ml-tab ${this.movelistChar === t.id ? 'active' : ''}" data-char="${t.id}">${t.label}</button>`).join('')}
          </div>
          <div class="ml-forms">${formHtml}</div>

          <div class="ml-basics">
            <span><kbd>${kJ}</kbd> 普攻5段 / 长按<kbd>${kJ}</kbd> 重击(可接任意段)</span>
            <span><kbd>${kK}</kbd> 冲刺 / 双击<kbd>${kK}</kbd> 扑抓蒸馏（最多吸取 ${DISTILL_TOKEN_LIMIT} Token） / 连段中<kbd>${kK}</kbd> 耗半格Token取消</span>
            <span><kbd>${kO}+${kK}</kbd> 高速3D移动</span>
            <span><kbd>${kU}</kbd> 防御(拍飞/极限反弹/被抓瞬甩)</span>
            <span><kbd>${kU}+${kI}</kbd> 识破弹反</span>
            <span><kbd>${kO}</kbd> 充Token(满后进入爆气)</span>
            <span><kbd>${kM}/${kN}</kbd> 升降</span>
            <span><kbd>${kP}</kbd> 变身升阶（二、三阶各 1 ${stockUnit}${this.movelistChar === 'deepseek' ? '' : '，四阶 2 算力，需半血或爆气'}）</span>
            ${this.movelistChar === 'claude' || this.movelistChar === 'deepseek'
              ? `<span>300 毫秒内双击 <kbd>${kP}</kbd> 跳阶（一阶到三阶 2 ${stockUnit}${this.movelistChar === 'claude' ? '，二阶到四阶 3 算力' : ''}）</span>`
              : ''}
          </div>

          <div class="ml-grid ${this.movelistView === 'combos' ? 'combos-mode' : 'details-mode'}">${contentHtml}</div>
        </div>
      </div>
    `;

    if (inBattle) {
      const wrap = this.root.querySelector('#pause-wrap');
      if (wrap) wrap.innerHTML = panelHtml;
    } else {
      this.root.innerHTML = panelHtml;
    }

    const scope = inBattle ? (this.root.querySelector('#pause-wrap') as HTMLElement) : this.root;
    scope.querySelector('#ml-back')?.addEventListener('click', () => {
      if (inBattle && this.returnToPause) {
        this.renderPauseOverlay();
      } else {
        this.goPage('home');
      }
    });
    scope.querySelectorAll('.ml-subtab').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.movelistView = (btn as HTMLElement).dataset.view as 'skills' | 'combos';
        this.renderMovelistPage(inBattle);
      });
    });
    scope.querySelectorAll('.ml-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.movelistChar = (btn as HTMLElement).dataset.char as FighterId;
        this.movelistForm = this.movelistChar === 'dragon' ? 'luna' : this.movelistChar === 'gemini' ? 'hydrogen' : this.movelistChar === 'deepseek' ? 'flash' : 'haiku';
        this.renderMovelistPage(inBattle);
      });
    });
    scope.querySelectorAll('.ml-form-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.movelistForm = (btn as HTMLElement).dataset.form as AnyFormId;
        this.renderMovelistPage(inBattle);
      });
    });
  }

  /** 6) 游戏设置页（分组 Tab：基础与皮肤 / 全屏与触控 / 按键自定义） */
  private renderSettingsPage(snap: HudSnapshot): void {
    const kb = snap.keyBindings;
    const keyRows = BINDABLE_ACTIONS.map((action) => {
      const listening = this.rebindAction === action;
      return `
        <div class="kb-row">
          <span class="kb-label">${ACTION_LABELS[action]}</span>
          <button class="kb-btn ${listening ? 'listening' : ''}" data-action="${action}">
            ${listening ? '请按新键...' : formatKeyCode(kb[action])}
          </button>
        </div>
      `;
    }).join('');

    const tab = this.settingsTab;
    let bodyHtml = '';

    if (tab === 'basic') {
      bodyHtml = `
        <div class="setting-row">
          <div>
            <div class="st-label">总声音开关</div>
            <div class="st-desc">一键静音或恢复全部战斗音效与背景音乐</div>
          </div>
          <button class="toggle-btn ${!snap.muted ? 'on' : ''}" id="set-mute">${!snap.muted ? '开启' : '静音'}</button>
        </div>

        <div class="setting-row">
          <div>
            <div class="st-label">战斗动态 BGM</div>
            <div class="st-desc">任意角色爆气时，背景音乐自动切换到加速曲目</div>
          </div>
          <button class="toggle-btn ${snap.audioSettings.bgmEnabled ? 'on' : ''}" id="set-bgm">${snap.audioSettings.bgmEnabled ? '开启' : '关闭'}</button>
        </div>

        <div class="setting-card">
          <div class="sc-head">
            <span class="st-label">音量调节（实时生效）</span>
          </div>
          <div class="slider-row">
            <span>BGM 音量：<b id="val-bgm-vol">${Math.round(snap.audioSettings.bgmVolume * 100)}%</b></span>
            <input type="range" id="range-bgm-vol" min="0" max="1" step="0.05" value="${snap.audioSettings.bgmVolume}" />
          </div>
          <div class="slider-row">
            <span>音效音量：<b id="val-sfx-vol">${Math.round(snap.audioSettings.sfxVolume * 100)}%</b></span>
            <input type="range" id="range-sfx-vol" min="0" max="1" step="0.05" value="${snap.audioSettings.sfxVolume}" />
          </div>
        </div>

        <div class="setting-row">
          <div>
            <div class="st-label">🍚 白米饭皮肤（DeepSeek）</div>
            <div class="st-desc">独立白米饭碗挂件、饭团算力图标、干饭弹字与语音字幕（不影响战斗数值）</div>
          </div>
          <button class="toggle-btn ${snap.ricePersonaEnabled ? 'on' : ''}" id="set-rice">${snap.ricePersonaEnabled ? '开启' : '关闭'}</button>
        </div>

        <div class="setting-row">
          <div>
            <div class="st-label">∞ 无限战斗时间</div>
            <div class="st-desc">开启后去掉 180 秒倒计时限制，仅通过 KO 决胜（自动保存）</div>
          </div>
          <button class="toggle-btn ${snap.unlimitedTime ? 'on' : ''}" id="set-unlimited-time">${snap.unlimitedTime ? '开启' : '关闭'}</button>
        </div>
      `;
    } else if (tab === 'display') {
      bodyHtml = `
        <div class="setting-row">
          <div>
            <div class="st-label">全屏与强制横屏</div>
            <div class="st-desc">手机竖屏打开会自动强制横屏；添加到主屏幕可享真·无地址栏全屏</div>
          </div>
          <button class="toggle-btn on" id="set-fullscreen">⛶ 进入全屏</button>
        </div>

        <div class="setting-row">
          <div>
            <div class="st-label">手机端虚拟摇杆与按键</div>
            <div class="st-desc">“自动”在触屏或窄屏设备显示；也可在桌面强开预览</div>
          </div>
          <div class="seg-btns">
            <button class="seg-btn ${snap.mobileControlsMode === 'auto' ? 'active' : ''}" data-mc="auto">自动</button>
            <button class="seg-btn ${snap.mobileControlsMode === 'on' ? 'active' : ''}" data-mc="on">显示</button>
            <button class="seg-btn ${snap.mobileControlsMode === 'off' ? 'active' : ''}" data-mc="off">隐藏</button>
          </div>
        </div>

        <div class="setting-row">
          <div>
            <div class="st-label">手机技能快捷栏</div>
            <div class="st-desc">关闭后仅保留 U/I/O/J/K/L 纯手搓按键，视野更清爽</div>
          </div>
          <button class="toggle-btn ${snap.showMobileSkillShortcuts ? 'on' : ''}" id="set-mc-skills">${snap.showMobileSkillShortcuts ? '显示' : '隐藏'}</button>
        </div>

        <div class="setting-row">
          <div>
            <div class="st-label">✋ 自定义按键位置</div>
            <div class="st-desc">打开全屏拖拽编辑器，自由移动摇杆、U/I/O/J/K/L、M/N 及技能栏（自动保存）</div>
          </div>
          <button class="toggle-btn on" id="set-touch-editor">打开编辑器</button>
        </div>

        <div class="setting-card">
          <div class="sc-head">
            <span class="st-label">手机触控参数（实时生效）</span>
            <button class="mini-reset" id="set-touch-reset">重置全部</button>
          </div>
          <div class="slider-row">
            <span>按键大小：<b id="val-touch-scale">${Math.round(snap.touchLayout.scale * 100)}%</b></span>
            <input type="range" id="range-touch-scale" min="0.75" max="1.35" step="0.05" value="${snap.touchLayout.scale}" />
          </div>
          <div class="slider-row">
            <span>透明度：<b id="val-touch-opacity">${Math.round(snap.touchLayout.opacity * 100)}%</b></span>
            <input type="range" id="range-touch-opacity" min="0.4" max="1.0" step="0.05" value="${snap.touchLayout.opacity}" />
          </div>
          <div class="slider-row">
            <span>按键间距：<b id="val-touch-gap">${Math.round(snap.touchLayout.gap ?? 8)}px</b></span>
            <input type="range" id="range-touch-gap" min="2" max="18" step="1" value="${snap.touchLayout.gap ?? 8}" />
          </div>
          <div class="slider-row">
            <span>摇杆死区：<b id="val-touch-dead">${Math.round((snap.touchLayout.deadzone ?? 0.14) * 100)}%</b></span>
            <input type="range" id="range-touch-dead" min="0.05" max="0.3" step="0.01" value="${snap.touchLayout.deadzone ?? 0.14}" />
          </div>
        </div>
      `;
    } else {
      bodyHtml = `
        <div class="setting-card">
          <div class="sc-head">
            <span class="st-label">自定义按键映射（同步 PC 键盘与手机按键标签，冲突自动互换）</span>
            <button class="mini-reset" id="set-kb-reset">恢复默认键位</button>
          </div>
          <div class="st-desc" id="kb-hint" aria-live="polite">WASD 和方向键固定用于移动，按 Esc 取消改键。</div>
          <div class="kb-grid">${keyRows}</div>
        </div>
      `;
    }

    this.root.innerHTML = `
      <div class="page-overlay page-sub">
        <div class="sub-panel wide">
          <div class="sub-header">
            <button class="back-chip" id="set-back">‹ 返回</button>
            <h2>游戏设置</h2>
          </div>

          <div class="set-tabs">
            <button class="set-tab ${tab === 'basic' ? 'active' : ''}" data-tab="basic">基础与皮肤</button>
            <button class="set-tab ${tab === 'display' ? 'active' : ''}" data-tab="display">全屏与触控</button>
            <button class="set-tab ${tab === 'keys' ? 'active' : ''}" data-tab="keys">按键自定义</button>
          </div>

          <div class="settings-list">${bodyHtml}</div>
        </div>
      </div>
    `;

    this.root.querySelector('#set-back')?.addEventListener('click', () => this.goPage('home'));
    this.root.querySelectorAll('.set-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.detachRebindKey();
        this.settingsTab = (btn as HTMLElement).dataset.tab as 'basic' | 'display' | 'keys';
        this.renderSettingsPage(this.latestSnap!);
      });
    });
    this.root.querySelector('#set-mute')?.addEventListener('click', () => this.actions.onToggleMute());
    this.root.querySelector('#set-bgm')?.addEventListener('click', () => {
      const cur = this.latestSnap ?? snap;
      this.actions.onSetAudioSettings({ bgmEnabled: !cur.audioSettings.bgmEnabled });
    });
    const bgmInput = this.root.querySelector('#range-bgm-vol') as HTMLInputElement | null;
    if (bgmInput) {
      bgmInput.addEventListener('input', () => {
        const val = parseFloat(bgmInput.value);
        const label = this.root.querySelector('#val-bgm-vol');
        if (label) label.textContent = `${Math.round(val * 100)}%`;
        this.actions.onSetAudioSettings({ bgmVolume: val });
      });
    }
    const sfxInput = this.root.querySelector('#range-sfx-vol') as HTMLInputElement | null;
    if (sfxInput) {
      sfxInput.addEventListener('input', () => {
        const val = parseFloat(sfxInput.value);
        const label = this.root.querySelector('#val-sfx-vol');
        if (label) label.textContent = `${Math.round(val * 100)}%`;
        this.actions.onSetAudioSettings({ sfxVolume: val });
      });
    }
    this.root.querySelector('#set-fullscreen')?.addEventListener('click', () => this.actions.onToggleFullscreen());
    this.root.querySelector('#set-touch-editor')?.addEventListener('click', () => {
      this.root.style.visibility = 'hidden';
      this.root.style.pointerEvents = 'none';
      this.actions.onOpenTouchEditor();
    });
    this.root.querySelector('#set-mc-skills')?.addEventListener('click', () => {
      const cur = this.latestSnap ?? snap;
      this.actions.onToggleMobileSkillShortcuts(!cur.showMobileSkillShortcuts);
    });
    this.root.querySelector('#set-rice')?.addEventListener('click', () => {
      const cur = this.latestSnap ?? snap;
      this.actions.onToggleRicePersona(!cur.ricePersonaEnabled);
    });
    this.root.querySelector('#set-unlimited-time')?.addEventListener('click', () => {
      const cur = this.latestSnap ?? snap;
      this.actions.onSetUnlimitedTime(!cur.unlimitedTime);
    });
    this.root.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.actions.onSetMobileControls((btn as HTMLElement).dataset.mc as MobileControlsMode);
      });
    });

    const scaleInput = this.root.querySelector('#range-touch-scale') as HTMLInputElement | null;
    if (scaleInput) {
      scaleInput.addEventListener('input', () => {
        const val = parseFloat(scaleInput.value);
        const label = this.root.querySelector('#val-touch-scale');
        if (label) label.textContent = `${Math.round(val * 100)}%`;
        this.actions.onSetTouchLayout({ scale: val });
      });
    }
    const opInput = this.root.querySelector('#range-touch-opacity') as HTMLInputElement | null;
    if (opInput) {
      opInput.addEventListener('input', () => {
        const val = parseFloat(opInput.value);
        const label = this.root.querySelector('#val-touch-opacity');
        if (label) label.textContent = `${Math.round(val * 100)}%`;
        this.actions.onSetTouchLayout({ opacity: val });
      });
    }
    const gapInput = this.root.querySelector('#range-touch-gap') as HTMLInputElement | null;
    if (gapInput) {
      gapInput.addEventListener('input', () => {
        const val = parseInt(gapInput.value, 10);
        const label = this.root.querySelector('#val-touch-gap');
        if (label) label.textContent = `${val}px`;
        this.actions.onSetTouchLayout({ gap: val });
      });
    }
    const deadInput = this.root.querySelector('#range-touch-dead') as HTMLInputElement | null;
    if (deadInput) {
      deadInput.addEventListener('input', () => {
        const val = parseFloat(deadInput.value);
        const label = this.root.querySelector('#val-touch-dead');
        if (label) label.textContent = `${Math.round(val * 100)}%`;
        this.actions.onSetTouchLayout({ deadzone: val });
      });
    }
    this.root.querySelector('#set-touch-reset')?.addEventListener('click', () => {
      this.actions.onResetTouchLayout();
      this.lastRenderedPage = '';
      if (this.latestSnap) this.render(this.latestSnap);
    });

    this.root.querySelector('#set-kb-reset')?.addEventListener('click', () => {
      this.detachRebindKey();
      this.actions.onResetKeyBindings();
      this.lastRenderedPage = '';
      if (this.latestSnap) this.render(this.latestSnap);
    });

    this.root.querySelectorAll('.kb-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = (btn as HTMLElement).dataset.action as BindableAction;
        this.detachRebindKey();
        this.rebindAction = action;
        this.actions.onSetSuspendKeys(true);
        this.renderSettingsPage(this.latestSnap!);

        this.rebindKeyHandler = (e: KeyboardEvent) => {
          e.preventDefault();
          e.stopPropagation();
          if (e.code === 'Escape') {
            this.detachRebindKey();
            if (this.latestSnap) this.renderSettingsPage(this.latestSnap);
            return;
          }
          if (MOVEMENT_KEYS.has(e.code)) {
            const hint = this.root.querySelector('#kb-hint');
            if (hint) hint.textContent = `${formatKeyCode(e.code)} 已用于移动，请按其他键或按 Esc 取消。`;
            return;
          }
          const targetAction = this.rebindAction;
          this.detachRebindKey();
          if (targetAction) {
            this.actions.onSetKeyBinding(targetAction, e.code);
          }
          this.lastRenderedPage = '';
          if (this.latestSnap) this.render(this.latestSnap);
        };
        window.addEventListener('keydown', this.rebindKeyHandler, true);
      });
    });
  }

  private updateSettingsButtons(snap: HudSnapshot): void {
    const muteBtn = this.root.querySelector('#set-mute');
    if (muteBtn) {
      muteBtn.textContent = !snap.muted ? '开启' : '静音';
      muteBtn.classList.toggle('on', !snap.muted);
    }
    const bgmBtn = this.root.querySelector('#set-bgm');
    if (bgmBtn) {
      bgmBtn.textContent = snap.audioSettings.bgmEnabled ? '开启' : '关闭';
      bgmBtn.classList.toggle('on', snap.audioSettings.bgmEnabled);
    }
    const riceBtn = this.root.querySelector('#set-rice');
    if (riceBtn) {
      riceBtn.textContent = snap.ricePersonaEnabled ? '开启' : '关闭';
      riceBtn.classList.toggle('on', snap.ricePersonaEnabled);
    }
    const mcSkillsBtn = this.root.querySelector('#set-mc-skills');
    if (mcSkillsBtn) {
      mcSkillsBtn.textContent = snap.showMobileSkillShortcuts ? '显示' : '隐藏';
      mcSkillsBtn.classList.toggle('on', snap.showMobileSkillShortcuts);
    }
    const utBtn = this.root.querySelector('#set-unlimited-time');
    if (utBtn) {
      utBtn.textContent = snap.unlimitedTime ? '开启' : '关闭';
      utBtn.classList.toggle('on', snap.unlimitedTime);
    }
    this.root.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.classList.toggle('active', (btn as HTMLElement).dataset.mc === snap.mobileControlsMode);
    });
    if (!this.rebindAction) {
      this.root.querySelectorAll('.kb-btn').forEach((btn) => {
        const act = (btn as HTMLElement).dataset.action as BindableAction;
        if (act) btn.textContent = formatKeyCode(snap.keyBindings[act]);
      });
    }
  }

  /** 本地历史战绩榜页面 */
  private renderRecordsPage(): void {
    const rec = loadCareerRecords();
    const winRate = rec.totalBattles > 0 ? Math.round((rec.totalWins / rec.totalBattles) * 100) : 0;
    const modeLabels: Array<{ id: GameMode; name: string }> = [
      { id: 'easy', name: '新兵 AI' },
      { id: 'pve', name: '标准 AI' },
      { id: 'hard', name: '宗师 AI' },
      { id: 'super_ai', name: '超级 AI' },
    ];
    const persMap: Record<string, string> = {
      balanced: '均衡',
      steady: '稳健',
      rushdown: '激进',
      distiller: '蒸馏',
    };
    const histHtml =
      rec.history.length > 0
        ? rec.history
            .map(
              (m) => `
              <div class="rec-row ${m.won ? 'win' : 'lose'}">
                <span class="rr-res">${m.won ? '胜' : '负'} · ${m.grade}</span>
                <span>${FIGHTER_PROFILES[m.playerId].name} vs ${FIGHTER_PROFILES[m.enemyId].name} <span class="rr-sub">${persMap[m.personality] ?? ''} · ${MAP_PROFILES[m.mapId].name}</span></span>
                <span>连击 ${m.maxCombo}</span>
                <span>伤 ${m.damageDealt}</span>
                <span class="rr-sub">${m.date}</span>
              </div>
            `
            )
            .join('')
        : '<div class="rec-empty">暂无正式对战记录，快去激战模式打一局吧！（练习模式不计入）</div>';

    this.root.innerHTML = `
      <div class="page-overlay page-sub">
        <div class="sub-panel wide">
          <div class="sub-header">
            <button class="back-chip" id="rec-back">‹ 返回</button>
            <h2>本地战绩榜</h2>
            <button class="mini-reset" id="rec-reset" style="margin-left:auto;">清空战绩</button>
          </div>

          <div class="rec-summary">
            <div class="rec-stat"><span>总胜率</span><b>${winRate}%</b></div>
            <div class="rec-stat"><span>胜 / 总场</span><b>${rec.totalWins}/${rec.totalBattles}</b></div>
            <div class="rec-stat"><span>最高连击</span><b>${rec.bestCombo}</b></div>
            <div class="rec-stat"><span>蒸馏退变</span><b>${rec.totalDistillReverts}</b></div>
            <div class="rec-stat"><span>甩抓 / 对拼胜</span><b>${rec.totalGrabTechs}/${rec.totalClashesWon}</b></div>
            <div class="rec-stat"><span>反弹 / 破防</span><b>${rec.totalReflects}/${rec.totalGuardBreaks}</b></div>
          </div>

          <div class="rec-modes">
            ${modeLabels
              .map((ml) => {
                const b = rec.byMode[ml.id] ?? { wins: 0, losses: 0 };
                return `<div class="rec-mode-card"><span>${ml.name}</span><b>${b.wins}胜 ${b.losses}负</b></div>`;
              })
              .join('')}
          </div>

          <div class="rec-history">${histHtml}</div>
        </div>
      </div>
    `;

    this.root.querySelector('#rec-back')?.addEventListener('click', () => this.goPage('home'));
    this.root.querySelector('#rec-reset')?.addEventListener('click', () => {
      resetCareerRecords();
      this.renderRecordsPage();
    });
  }

  private renderBattleShell(snap: HudSnapshot): void {
    const pProf = FIGHTER_PROFILES[snap.playerId];
    const eProf = FIGHTER_PROFILES[snap.enemyId];
    const renderFighterBlock = (prefix: 'p' | 'e', prof: typeof pProf, badgeText: string, cls: string) => `
      <div class="fighter-hud ${cls}" id="hud-${prefix}">
        <div class="name-row">
          <span class="fighter-name" id="${prefix}-name" style="color:${prof.accentColor}">${prof.name}</span>
          <span class="fighter-badge">${badgeText}</span>
          <span class="form-pill" id="${prefix}-form" style="display:none;"></span>
          <span class="sparking-pill ${prof.id}" id="${prefix}-spark" style="display:none;">爆气！</span>
        </div>
        <div class="hp-shell">
          <div class="hp-trail" id="${prefix}-hp-trail" style="width:100%"></div>
          <div class="hp-fill ${prof.id}" id="${prefix}-hp-fill" style="width:100%"></div>
          <div class="hp-gloss"></div>
          <div class="hp-num" id="${prefix}-hp-num">${prof.maxHp}</div>
        </div>
        <div class="ki-row">
          <div class="ki-segments">
            ${[0, 1, 2, 3, 4].map((i) => `<div class="ki-seg"><div class="ki-seg-fill" id="${prefix}-ki-${i}"></div></div>`).join('')}
          </div>
          <span class="ki-label" id="${prefix}-ki-label">TOKEN 1.0</span>
        </div>
        <div class="stock-row">
          <div class="stock-orbs" id="${prefix}-stock-orbs">
            ${[0, 1, 2, 3, 4].map((i) => `<span class="stock-orb" id="${prefix}-orb-${i}"></span>`).join('')}
          </div>
          <div class="stock-prog"><div class="stock-prog-fill" id="${prefix}-stock-prog"></div></div>
          <span class="temp-pill" id="${prefix}-temp" style="display:none;">TEMP 0%</span>
          <div class="status-badges" id="${prefix}-badges"></div>
        </div>
        <div class="buff-bars" id="${prefix}-buffs"></div>
      </div>
    `;

    this.root.innerHTML = `
      <div id="fx-blind-overlay" class="fx-screen-overlay blind" style="opacity:0;"></div>
      <div id="fx-timestop-overlay" class="fx-screen-overlay timestop" style="opacity:0;"></div>
      <div id="offscreen-arrow" class="offscreen-arrow" style="display:none;"></div>

      <div class="hud-top">
        ${renderFighterBlock('p', pProf, snap.mode === 'ai_vs_ai' ? `AI·1 ${snap.aiVsAiP1Tier === 'super_ai' ? '超级' : snap.aiVsAiP1Tier === 'hard' ? '宗师' : snap.aiVsAiP1Tier === 'easy' ? '新兵' : '标准'}` : '1P', 'player')}

        <div class="timer-box">
          <span class="timer-label">TIME</span>
          <span class="timer-val" id="hud-timer">${snap.unlimitedTime ? '∞' : snap.timer}</span>
          <span class="timer-sub" id="hud-destruct">💥 0%</span>
        </div>

        ${renderFighterBlock('e', eProf, snap.mode === 'training' ? '木桩' : snap.mode === 'ai_vs_ai' ? `AI·2 ${snap.aiVsAiP2Tier === 'super_ai' ? '超级' : snap.aiVsAiP2Tier === 'hard' ? '宗师' : snap.aiVsAiP2Tier === 'easy' ? '新兵' : '标准'}` : 'CPU', 'enemy')}
      </div>

      ${snap.mode === 'ai_vs_ai' ? `
        <div class="spectator-bar" id="spectator-bar">
          <span class="spec-tag">👁 观战视角</span>
          <button class="spec-btn spec-cam-btn ${snap.spectatorCamMode === 'broadcast' ? 'active' : ''}" data-cam="broadcast">导播</button>
          <button class="spec-btn spec-cam-btn ${snap.spectatorCamMode === 'follow_p1' ? 'active' : ''}" data-cam="follow_p1">1P</button>
          <button class="spec-btn spec-cam-btn ${snap.spectatorCamMode === 'follow_p2' ? 'active' : ''}" data-cam="follow_p2">2P</button>
          <button class="spec-btn spec-cam-btn ${snap.spectatorCamMode === 'overhead' ? 'active' : ''}" data-cam="overhead">俯瞰</button>
          <span class="spec-sep">|</span>
          <button class="spec-btn spec-spd-btn ${snap.spectatorSpeed === 0.5 ? 'active' : ''}" data-spd="0.5">0.5×</button>
          <button class="spec-btn spec-spd-btn ${snap.spectatorSpeed === 1 ? 'active' : ''}" data-spd="1">1×</button>
          <button class="spec-btn spec-spd-btn ${snap.spectatorSpeed === 1.5 ? 'active' : ''}" data-spd="1.5">1.5×</button>
        </div>
      ` : ''}

      ${snap.mode === 'training' ? `
        <div class="sandbox-bar" id="sandbox-wrap">
          <button class="sb-btn" id="sb-tok">∞算力</button>
          <button class="sb-btn" id="sb-sp">∞SP</button>
          <button class="sb-btn" id="sb-rst">重置建筑</button>
          <button class="sb-btn sb-ai-btn" data-ai="dummy">木桩</button>
          <button class="sb-btn sb-ai-btn" data-ai="blast">气弹</button>
          <button class="sb-btn sb-ai-btn" data-ai="guard">防御</button>
          <button class="sb-btn sb-ai-btn" data-ai="aggressive">激战</button>
        </div>
      ` : ''}

      <div class="combo-badge" id="p-combo" style="display:none;">
        <div class="combo-num">0</div>
        <div class="combo-sub">HITS</div>
      </div>
      <div class="combo-badge enemy" id="e-combo" style="display:none;">
        <div class="combo-num">0</div>
        <div class="combo-sub">HITS</div>
      </div>

      <div id="lock-search-hud" class="lock-search-hud" style="display:none;">
        <div class="ls-radar"></div>
        <div class="ls-bar"><div class="ls-fill"></div></div>
      </div>

      <div id="ki-popup-wrap"></div>
      <div id="subtitle-wrap"></div>
      <div id="banner-wrap"></div>
      <div id="clash-wrap"></div>
      <div id="ko-wrap"></div>
      <div id="pause-wrap"></div>

      <div class="skill-dock desktop-only" id="p-skill-dock" style="${snap.mode === 'ai_vs_ai' ? 'display:none;' : ''}"></div>

      <div class="hud-actions">
        <button class="mini-btn" id="btn-fs">⛶</button>
        <button class="mini-btn" id="btn-pause">⏸ 菜单</button>
      </div>
    `;

    this.root.querySelectorAll('.spec-cam-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.actions.onSetSpectatorCam((btn as HTMLElement).dataset.cam as SpectatorCamMode);
        this.root.querySelectorAll('.spec-cam-btn').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });
    this.root.querySelectorAll('.spec-spd-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.actions.onSetSpectatorSpeed(Number((btn as HTMLElement).dataset.spd));
        this.root.querySelectorAll('.spec-spd-btn').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    this.root.querySelector('#btn-fs')?.addEventListener('click', () => this.actions.onToggleFullscreen());
    this.root.querySelector('#sb-tok')?.addEventListener('click', () => {
      if (this.latestSnap) this.actions.onSetTrainingSandbox({ infiniteTokens: !this.latestSnap.trainingSandbox.infiniteTokens });
    });
    this.root.querySelector('#sb-sp')?.addEventListener('click', () => {
      if (this.latestSnap) this.actions.onSetTrainingSandbox({ infiniteSparking: !this.latestSnap.trainingSandbox.infiniteSparking });
    });
    this.root.querySelector('#sb-rst')?.addEventListener('click', () => this.actions.onResetBuildings());
    this.root.querySelectorAll('.sb-ai-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.actions.onSetTrainingSandbox({ aiPreset: (btn as HTMLElement).dataset.ai as TrainingAiPreset });
      });
    });
    this.root.querySelector('#btn-pause')?.addEventListener('click', () => {
      if (this.pausedOverlayOpen) {
        this.closePauseOverlay();
      } else {
        this.actions.onSetPaused(true);
        this.renderPauseOverlay();
      }
    });
  }

  private renderPauseOverlay(): void {
    this.pausedOverlayOpen = true;
    this.returnToPause = true;
    const wrap = this.root.querySelector('#pause-wrap');
    if (!wrap || !this.latestSnap) return;
    const snap = this.latestSnap;
    wrap.innerHTML = `
      <div class="page-overlay page-sub">
        <div class="sub-panel narrow">
          <div class="sub-header"><h2>战斗暂停</h2></div>
          <div class="pause-menu">
            <button class="arena-primary-btn" id="pz-resume">继续战斗</button>
            <button class="arena-ghost-btn" id="pz-movelist">查看招式图鉴</button>
            <button class="arena-ghost-btn" id="pz-touch">自定义按键位置</button>
            <button class="arena-ghost-btn" id="pz-mute">${snap.muted ? '取消静音' : '静音音效'}</button>
            <button class="arena-ghost-btn" id="pz-rice">${snap.ricePersonaEnabled ? '关闭白米饭皮肤' : '开启白米饭皮肤'}</button>
            <button class="arena-ghost-btn" id="pz-restart">重新开始本局</button>
            <button class="arena-ghost-btn danger" id="pz-menu">返回主菜单</button>
          </div>
        </div>
      </div>
    `;
    wrap.querySelector('#pz-resume')?.addEventListener('click', () => this.closePauseOverlay());
    wrap.querySelector('#pz-movelist')?.addEventListener('click', () => {
      const cur = this.latestSnap ?? snap;
      this.movelistChar = cur.playerId;
      this.movelistForm = cur.player.formId ?? (cur.playerId === 'dragon' ? 'luna' : cur.playerId === 'gemini' ? 'hydrogen' : cur.playerId === 'deepseek' ? 'flash' : 'haiku');
      this.renderMovelistPage(true);
    });
    wrap.querySelector('#pz-touch')?.addEventListener('click', () => {
      this.root.style.visibility = 'hidden';
      this.root.style.pointerEvents = 'none';
      this.actions.onOpenTouchEditor();
    });
    wrap.querySelector('#pz-mute')?.addEventListener('click', () => {
      this.actions.onToggleMute();
      this.renderPauseOverlay();
    });
    wrap.querySelector('#pz-rice')?.addEventListener('click', () => {
      const cur = this.latestSnap ?? snap;
      this.actions.onToggleRicePersona(!cur.ricePersonaEnabled);
      this.renderPauseOverlay();
    });
    wrap.querySelector('#pz-restart')?.addEventListener('click', () => {
      this.closePauseOverlay();
      this.actions.onStart();
    });
    wrap.querySelector('#pz-menu')?.addEventListener('click', () => {
      this.closePauseOverlay();
      this.actions.onReturnMenu();
    });
  }

  private closePauseOverlay(): void {
    this.pausedOverlayOpen = false;
    this.returnToPause = false;
    const wrap = this.root.querySelector('#pause-wrap');
    if (wrap) wrap.innerHTML = '';
    this.actions.onSetPaused(false);
  }

  private updateCombo(id: string, st: FighterHudState): void {
    const el = this.root.querySelector(`#${id}`) as HTMLElement | null;
    if (!el) return;
    const cs = this.comboAnimState[id] ?? (this.comboAnimState[id] = { lastCombo: 0, dispDmg: 0, targetDmg: 0 });
    if (st.combo >= 2) {
      el.style.display = 'flex';
      // 每次新增命中重触发 comboBounce 弹跳动画
      if (st.combo !== cs.lastCombo) {
        cs.lastCombo = st.combo;
        el.style.animation = 'none';
        void el.offsetWidth;
        el.style.animation = 'comboBounce 0.16s ease-out';
      }
      cs.targetDmg = st.comboDamage;
      if (cs.dispDmg < cs.targetDmg) {
        const diff = cs.targetDmg - cs.dispDmg;
        cs.dispDmg = Math.min(cs.targetDmg, cs.dispDmg + Math.max(8, Math.ceil(diff * 0.35)));
      } else {
        cs.dispDmg = cs.targetDmg;
      }
      el.querySelector('.combo-num')!.textContent = String(st.combo);
      el.querySelector('.combo-sub')!.textContent = `HITS · ${cs.dispDmg}`;
    } else {
      el.style.display = 'none';
      cs.lastCombo = 0;
      cs.dispDmg = 0;
      cs.targetDmg = 0;
    }
  }

  private updateFighterBar(prefix: 'p' | 'e', st: FighterHudState, riceEnabled: boolean): void {
    const hpPct = (st.hp / st.maxHp) * 100;
    const trailPct = (st.hpTrail / st.maxHp) * 100;
    const fill = this.root.querySelector(`#${prefix}-hp-fill`) as HTMLElement | null;
    const trail = this.root.querySelector(`#${prefix}-hp-trail`) as HTMLElement | null;
    const num = this.root.querySelector(`#${prefix}-hp-num`);
    if (fill) fill.style.width = `${hpPct}%`;
    if (trail) trail.style.width = `${trailPct}%`;
    if (num) num.textContent = String(st.hp);
    // 重击受创时给血条容器触发短促微颤
    if (st.hp + 28 < this.lastHpByPrefix[prefix]) {
      const bar = fill?.parentElement;
      if (bar) {
        bar.animate(
          [
            { transform: 'translate(0, 0)' },
            { transform: 'translate(-4px, 2px)' },
            { transform: 'translate(4px, -2px)' },
            { transform: 'translate(-2px, 1px)' },
            { transform: 'translate(0, 0)' },
          ],
          { duration: 150, easing: 'ease-out' }
        );
      }
    }
    this.lastHpByPrefix[prefix] = st.hp;

    const formEl = this.root.querySelector(`#${prefix}-form`) as HTMLElement | null;
    if (formEl) {
      if (st.formName) {
        formEl.style.display = 'inline-block';
        formEl.textContent = st.fableTimer > 0 ? `${st.formName} ${st.fableTimer.toFixed(1)}s` : st.formName;
        formEl.style.borderColor = st.formColor;
        formEl.style.color = st.formColor;
      } else {
        formEl.style.display = 'none';
      }
    }

    const spark = this.root.querySelector(`#${prefix}-spark`) as HTMLElement | null;
    if (spark) {
      spark.style.display = st.sparking ? 'inline-block' : 'none';
      spark.textContent = st.id === 'deepseek' && riceEnabled ? '干饭魂!' : '爆气！';
    }

    for (let i = 0; i < 5; i++) {
      const segFill = this.root.querySelector(`#${prefix}-ki-${i}`) as HTMLElement | null;
      if (!segFill) continue;
      if (st.sparking) {
        segFill.style.width = `${st.sparkingGauge}%`;
        segFill.classList.add('sparking');
      } else {
        segFill.classList.remove('sparking');
        const val = Math.max(0, Math.min(100, st.ki - i * 100));
        segFill.style.width = `${val}%`;
      }
    }

    const kiLabel = this.root.querySelector(`#${prefix}-ki-label`);
    if (kiLabel) {
      const tag = st.id === 'deepseek' && riceEnabled ? '饭力' : 'TOKEN';
      kiLabel.textContent = st.sparking ? `SP ${st.sparkingGauge}%` : `${tag} ${(st.ki / 100).toFixed(1)}`;
    }

    // 算力 / 饭团槽（DeepSeek 开启白米饭皮肤为饭团；其余 AI 角色为科技感算力芯片！）
    const useRiceOrb = st.id === 'deepseek' && riceEnabled;
    for (let i = 0; i < 5; i++) {
      const orb = this.root.querySelector(`#${prefix}-orb-${i}`);
      if (orb) {
        orb.classList.toggle('filled', i < st.blastStock);
        orb.classList.toggle('rice', useRiceOrb);
        orb.classList.toggle('token-chip', !useRiceOrb);
      }
    }
    const prog = this.root.querySelector(`#${prefix}-stock-prog`) as HTMLElement | null;
    if (prog) {
      prog.style.width = `${Math.max(0, Math.min(100, Math.round(st.blastStockProgress * 100)))}%`;
      prog.classList.toggle('draining', st.tokenDrainRate < 0);
    }

    const tempEl = this.root.querySelector(`#${prefix}-temp`) as HTMLElement | null;
    if (tempEl) {
      if (st.temperature >= 12 || st.overheated) {
        tempEl.style.display = 'inline-block';
        tempEl.textContent = st.overheated ? '过载!' : `T${st.temperature}%`;
        tempEl.classList.toggle('hot', st.temperature >= 75 || st.overheated);
      } else {
        tempEl.style.display = 'none';
      }
    }

    const buffsEl = this.root.querySelector(`#${prefix}-buffs`);
    if (buffsEl) {
      buffsEl.innerHTML = st.buffBars
        .map(
          (bb) => `<div class="buff-bar"><span class="bb-lbl">${bb.label}</span><div class="bb-track"><div class="bb-fill" style="width:${Math.max(0, Math.min(100, Math.round(bb.pct)))}%;background:${bb.color}"></div></div></div>`
        )
        .join('');
    }

    const badgesEl = this.root.querySelector(`#${prefix}-badges`);
    if (badgesEl) {
      badgesEl.innerHTML = st.statusBadges.map((b) => `<span class="status-tag">${b}</span>`).join('');
    }
  }

  private updateSkillBar(st: FighterHudState): void {
    const dock = this.root.querySelector('#p-skill-dock');
    if (!dock) return;
    dock.innerHTML = st.skillChips
      .map(
        (c) => `
        <div class="skill-chip ${c.ready ? 'ready' : 'locked'} ${c.highlight ? 'highlight' : ''}">
          <span class="skill-key">${c.key}</span>
          <span class="skill-name">${c.name}</span>
          <span class="skill-cost">${c.cost}</span>
        </div>
      `
      )
      .join('');
  }
}
