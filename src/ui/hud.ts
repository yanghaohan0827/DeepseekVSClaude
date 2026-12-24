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
  formatKeyCode,
  formatSlotKey,
  type BindableAction,
  type TouchLayout,
} from '../game/keyBindings';
import { loadCareerRecords, resetCareerRecords } from '../game/records';
import {
  AI_PERSONALITIES,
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
  onSetAiVsAiTier: (tier: AiTier) => void;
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
  onSetAiPersonality: (p: AiPersonality) => void;
  onSetAudioSettings: (patch: Partial<AudioSettings>) => void;
  onReplayKo: () => void;
  onOpenTouchEditor: () => void;
}

const CLAUDE_FORM_ORDER: FormId[] = ['haiku', 'sonnet', 'opus', 'fable'];

export class HudView {
  private root: HTMLElement;
  private actions: HudActions;
  private lastPhase = '';
  private menuPage: MenuPage = 'title';
  private lastRenderedPage = '';
  private lastBannerKey = -1;
  private lastSubtitleKey = -1;
  private lastKiPopupKey = -1;
  private movelistChar: FighterId = 'deepseek';
  private movelistForm: AnyFormId = 'flash';
  private settingsTab: 'basic' | 'display' | 'keys' = 'basic';
  private spectatePickSlot: 'p1' | 'p2' = 'p1';
  private selectReturnPage: 'home' | 'mode' = 'mode';
  private returnToPause = false;
  private pausedOverlayOpen = false;
  private titleKeyHandler: ((e: KeyboardEvent) => void) | null = null;
  private rebindAction: BindableAction | null = null;
  private rebindKeyHandler: ((e: KeyboardEvent) => void) | null = null;
  private latestSnap: HudSnapshot | null = null;

  constructor(root: HTMLElement, actions: HudActions) {
    this.root = root;
    this.actions = actions;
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
        ${canRetry ? '<button class="bt3-primary-btn" id="btn-retry-load" style="margin-top:8px;">刷新重试</button>' : ''}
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
    if (this.latestSnap) this.render(this.latestSnap);
  }

  public render(snap: HudSnapshot): void {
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
    if (timerEl) timerEl.textContent = String(snap.timer).padStart(3, '0');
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

    // 对波 / 冲撞高速连打狂点条
    const clashWrap = this.root.querySelector('#clash-wrap') as HTMLElement | null;
    if (clashWrap) {
      if (snap.clashActive) {
        const pct = Math.round(snap.clashProgress * 100);
        const label = snap.clashKind === 'rush' ? 'SPEED CLASH' : 'BEAM CLASH';
        clashWrap.innerHTML = `
          <div class="clash-overlay">
            <div class="clash-title">⚡ ${label} (${snap.clashMashCount})</div>
            <div class="clash-bar-shell" style="background:linear-gradient(90deg, ${snap.enemy.primaryColor}, #102040);">
              <div class="clash-bar-player" style="width:${pct}%;background:linear-gradient(90deg, ${snap.player.primaryColor}, #fff5a8);"></div>
              <div class="clash-divider" style="left:${pct}%;"></div>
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
                ${snap.hasKoReplay ? '<button class="bt3-ghost-btn" id="btn-replay-ko">▶ 重播 KO 慢放</button>' : ''}
                <button class="bt3-primary-btn" id="btn-rematch">再来一局</button>
                <button class="bt3-ghost-btn" id="btn-menu-ko">返回主菜单</button>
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

  /** 1) 主标题页（极简大气，绝不堆砌功能！） */
  private renderTitlePage(): void {
    this.root.innerHTML = `
      <div class="page-overlay page-title" id="title-tap">
        <div class="title-hero">
          <div class="title-kicker">3D ARENA FIGHTER · AI BRAWL</div>
          <h1 class="game-title">AI 大乱斗</h1>
          <div class="title-sub-line">3D 模型自由格斗竞技场</div>
        </div>
        <div class="press-start-wrap">
          <button class="press-start-btn" id="btn-enter-menu">点击进入 · PRESS ANY KEY</button>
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

  /** 2) 主菜单页（斜切竖排导航，右侧留给 3D 舞台） */
  private renderHomePage(snap: HudSnapshot): void {
    this.root.innerHTML = `
      <div class="page-overlay page-home">
        <div class="home-left">
          <div class="home-brand">
            <div class="title-kicker">AI BRAWL ARENA</div>
            <div class="home-logo">AI 大乱斗</div>
          </div>

          <nav class="bt3-menu-list">
            <button class="bt3-menu-item primary" id="nav-duel">
              <span class="mi-idx">01</span>
              <span class="mi-text"><strong>激战模式</strong><small>AI 对战 · 选择难度</small></span>
              <span class="mi-arrow">›</span>
            </button>
            <button class="bt3-menu-item" id="nav-training">
              <span class="mi-idx">02</span>
              <span class="mi-text"><strong>自由练习</strong><small>木桩测试 · 自动回珠</small></span>
              <span class="mi-arrow">›</span>
            </button>
            <button class="bt3-menu-item" id="nav-spectate">
              <span class="mi-idx">03</span>
              <span class="mi-text"><strong>观战模式</strong><small>AI vs AI · 导播切镜</small></span>
              <span class="mi-arrow">›</span>
            </button>
            <button class="bt3-menu-item" id="nav-movelist">
              <span class="mi-idx">04</span>
              <span class="mi-text"><strong>招式图鉴</strong><small>连段派生 · 技能表</small></span>
              <span class="mi-arrow">›</span>
            </button>
            <button class="bt3-menu-item" id="nav-records">
              <span class="mi-idx">05</span>
              <span class="mi-text"><strong>战绩榜单</strong><small>胜率统计 · 历史战绩</small></span>
              <span class="mi-arrow">›</span>
            </button>
            <button class="bt3-menu-item" id="nav-settings">
              <span class="mi-idx">06</span>
              <span class="mi-text"><strong>游戏设置</strong><small>BGM/音效 · 鲸鱼娘 · 触控</small></span>
              <span class="mi-arrow">›</span>
            </button>
          </nav>

          <button class="back-chip" id="nav-back-title">‹ 返回标题</button>
        </div>

        <div class="home-badge-corner">
          ${snap.ricePersonaEnabled ? '<span class="corner-pill rice">🍚 干饭魂皮肤已开启</span>' : ''}
          <span class="corner-pill">${snap.muted ? '🔇 静音' : '🔊 音效开'}</span>
        </div>
      </div>
    `;
    this.root.querySelector('#nav-duel')?.addEventListener('click', () => {
      if (snap.mode === 'training') this.actions.onSelectMode('pve');
      this.goPage('mode');
    });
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
      this.movelistForm = snap.playerId === 'deepseek' ? 'flash' : 'haiku';
      this.goPage('movelist');
    });
    this.root.querySelector('#nav-records')?.addEventListener('click', () => this.goPage('records'));
    this.root.querySelector('#nav-settings')?.addEventListener('click', () => this.goPage('settings'));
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
              <div class="mc-desc">高频连段、双角色智能变身、会受身与弹反，刺激但可战胜</div>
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
            <button class="bt3-primary-btn" id="mode-next">下一步：选择角色 ›</button>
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

  /** 4) 角色选择页（左右精简，中央 3D 展示无遮挡，支持实时形态预览！） */
  private renderSelectPage(snap: HudSnapshot): void {
    const ids: FighterId[] = ['deepseek', 'claude'];
    const pProf = FIGHTER_PROFILES[snap.playerId];
    const eProf = FIGHTER_PROFILES[snap.enemyId];
    const modeLabel =
      snap.mode === 'training'
        ? '自由练习'
        : snap.mode === 'ai_vs_ai'
          ? '👁 AI vs AI 观战'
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
          (f) => `<button class="form-tab ${cur === f ? 'active' : ''}" data-char="deepseek" data-form="${f}">${f.toUpperCase()}</button>`
        ).join('');
      }
      if (id === 'claude') {
        const cur = snap.previewForms.claude ?? 'haiku';
        return CLAUDE_FORM_ORDER.map(
          (f) => `<button class="form-tab ${cur === f ? 'active' : ''}" data-char="claude" data-form="${f}">${f.toUpperCase()}</button>`
        ).join('');
      }
      return '<span class="form-static">基础形态</span>';
    };

    const rosterHtml =
      ids
        .map((id) => {
          const p = FIGHTER_PROFILES[id];
          const is1P = snap.playerId === id;
          const isCpu = snap.enemyId === id;
          return `
            <button class="roster-pill ${id} ${is1P ? 'is-p1' : ''} ${isCpu ? 'is-cpu' : ''}" id="pick-${id}">
              <span class="rp-dot" style="background:${p.primaryColor}"></span>
              <span class="rp-name">${p.name}</span>
              <span class="rp-badge">${is1P ? '1P' : isCpu ? (snap.mode === 'ai_vs_ai' ? '2P' : 'CPU') : ''}</span>
            </button>
          `;
        })
        .join('') +
      `
        <button class="roster-pill dragon locked" disabled title="GPT 暂未开放">
          <span class="rp-dot" style="background:linear-gradient(135deg,#a86cff,#e0b3ff)"></span>
          <span class="rp-name">GPT</span>
          <span class="rp-badge">SOON</span>
        </button>
        <button class="roster-pill gemini locked" disabled title="Gemini 敬请期待">
          <span class="rp-dot" style="background:linear-gradient(135deg,#4285f4,#9b72cb,#d96570)"></span>
          <span class="rp-name">GEMINI</span>
          <span class="rp-badge">SOON</span>
        </button>
      `;

    this.root.innerHTML = `
      <div class="page-overlay page-select">
        <div class="sel-topbar">
          <button class="back-chip" id="sel-back">‹ 返回</button>
          <div class="sel-mode-tag">${modeLabel}</div>
          <button class="back-chip" id="sel-movelist">出招表</button>
        </div>

        <div class="sel-sides">
          <div class="sel-card left ${snap.playerId} ${snap.mode === 'ai_vs_ai' && this.spectatePickSlot === 'p1' ? 'pick-active' : ''}" id="sel-p1-card">
            <div class="sc-tag">${snap.mode === 'ai_vs_ai' ? '1P · AI（点击切换选择）' : '1P · PLAYER'}</div>
            <div class="sc-name">${pProf.name}</div>
            <div class="sc-title">${pProf.title}</div>
            <div class="sc-forms">${formTabs(snap.playerId)}</div>
          </div>

          <div class="sel-card right ${snap.enemyId} ${snap.mode === 'ai_vs_ai' && this.spectatePickSlot === 'p2' ? 'pick-active' : ''}" id="sel-cpu-card">
            <div class="sc-tag">${snap.mode === 'training' ? '木桩 · DUMMY' : snap.mode === 'ai_vs_ai' ? '2P · AI（点击切换选择）' : '2P · CPU'}</div>
            <div class="sc-name">${eProf.name}</div>
            <div class="sc-title">${eProf.title}</div>
            ${snap.mode === 'ai_vs_ai' ? `<div class="sc-forms">${formTabs(snap.enemyId)}</div>` : ''}
          </div>
        </div>

        <div class="sel-bottom">
          ${
            snap.mode !== 'training'
              ? `<div class="sel-ai-bar">
                  ${
                    snap.mode === 'ai_vs_ai'
                      ? `<div class="personality-row">
                          <span class="pers-label">AI强度</span>
                          ${(['easy', 'pve', 'hard', 'super_ai'] as AiTier[])
                            .map((t) => {
                              const lbl = t === 'easy' ? '新兵' : t === 'pve' ? '标准' : t === 'hard' ? '宗师' : '🔥 超级AI';
                              return `<button class="tier-pill ${snap.aiVsAiTier === t ? 'active' : ''}" data-tier="${t}">${lbl}</button>`;
                            })
                            .join('')}
                        </div>`
                      : ''
                  }
                  <div class="personality-row">
                    <span class="pers-label">AI风格</span>
                    ${AI_PERSONALITIES.map(
                      (ap) =>
                        `<button class="pers-pill ${snap.aiPersonality === ap.id ? 'active' : ''}" data-pers="${ap.id}" title="${ap.desc}">${ap.label}</button>`
                    ).join('')}
                  </div>
                </div>`
              : ''
          }
          <div class="map-row">
            ${(['wasteland', 'cybercity', 'sanctuary'] as MapId[])
              .map((mid) => {
                const mp = MAP_PROFILES[mid];
                return `<button class="map-pill ${snap.mapId === mid ? 'active' : ''}" data-map="${mid}" style="--mp-col:${mp.accent}">
                  <strong>${mp.name}</strong><small>${mp.subtitle}</small>
                </button>`;
              })
              .join('')}
          </div>
          <div class="roster-row">${rosterHtml}</div>
          <button class="bt3-primary-btn start-big" id="btn-start">${snap.mode === 'ai_vs_ai' ? '👁 开始观战' : '▶ 确认出战'}</button>
        </div>
      </div>
    `;

    this.root.querySelector('#sel-back')?.addEventListener('click', () => {
      this.goPage(this.selectReturnPage);
    });
    this.root.querySelector('#sel-movelist')?.addEventListener('click', () => {
      const cur = this.latestSnap ?? snap;
      this.movelistChar = cur.playerId;
      this.movelistForm = cur.playerId === 'deepseek' ? (cur.previewForms.deepseek ?? 'flash') : (cur.previewForms.claude ?? 'haiku');
      this.goPage('movelist');
    });
    this.root.querySelector('#sel-p1-card')?.addEventListener('click', () => {
      const cur = this.latestSnap ?? snap;
      if (cur.mode === 'ai_vs_ai') {
        this.spectatePickSlot = 'p1';
        this.lastRenderedPage = '';
        this.render(cur);
      }
    });
    this.root.querySelector('#sel-cpu-card')?.addEventListener('click', () => {
      const cur = this.latestSnap ?? snap;
      if (cur.mode === 'ai_vs_ai') {
        this.spectatePickSlot = 'p2';
        this.lastRenderedPage = '';
        this.render(cur);
      }
    });
    this.root.querySelectorAll('.tier-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        const t = (btn as HTMLElement).dataset.tier as AiTier;
        if (!t) return;
        this.actions.onSetAiVsAiTier(t);
        this.root.querySelectorAll('.tier-pill').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });
    for (const id of ids) {
      this.root.querySelector(`#pick-${id}`)?.addEventListener('click', () => {
        const cur = this.latestSnap ?? snap;
        if (cur.mode === 'ai_vs_ai' && this.spectatePickSlot === 'p2') {
          this.actions.onSelectEnemy(id);
        } else {
          this.actions.onSelectPlayer(id);
        }
        this.lastRenderedPage = '';
      });
    }
    this.root.querySelectorAll('.form-tab').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const el = btn as HTMLElement;
        const cid = el.dataset.char as FighterId;
        const fid = el.dataset.form as AnyFormId;
        if (!cid || !fid) return;
        this.actions.onPreviewForm(cid, fid);
        this.root.querySelectorAll(`.form-tab[data-char="${cid}"]`).forEach((b) => b.classList.toggle('active', b === btn));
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
    this.root.querySelectorAll('.pers-pill[data-pers]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pid = (btn as HTMLElement).dataset.pers as AiPersonality;
        if (!pid) return;
        this.actions.onSetAiPersonality(pid);
        this.root.querySelectorAll('.pers-pill[data-pers]').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });
    this.root.querySelector('#btn-start')?.addEventListener('click', () => this.actions.onStart());
  }

  private updateSelectHighlight(snap: HudSnapshot): void {
    const ids: FighterId[] = ['deepseek', 'claude'];
    for (const id of ids) {
      const el = this.root.querySelector(`#pick-${id}`);
      if (!el) continue;
      el.classList.toggle('is-p1', snap.playerId === id);
      el.classList.toggle('is-cpu', snap.enemyId === id);
      el.querySelector('.rp-badge')!.textContent =
        snap.playerId === id ? '1P' : snap.enemyId === id ? (snap.mode === 'ai_vs_ai' ? '2P' : 'CPU') : '';
    }
    this.root.querySelectorAll('.tier-pill').forEach((b) => {
      b.classList.toggle('active', (b as HTMLElement).dataset.tier === snap.aiVsAiTier);
    });
    this.root.querySelectorAll('.pers-pill[data-pers]').forEach((b) => {
      b.classList.toggle('active', (b as HTMLElement).dataset.pers === snap.aiPersonality);
    });
    this.root.querySelectorAll('.map-pill').forEach((b) => {
      b.classList.toggle('active', (b as HTMLElement).dataset.map === snap.mapId);
    });
    this.root.querySelectorAll('.form-tab').forEach((b) => {
      const el = b as HTMLElement;
      const cid = el.dataset.char as FighterId;
      el.classList.toggle('active', el.dataset.form === snap.previewForms[cid]);
    });
  }

  /** 5) 招式图鉴页（可从主菜单或战斗暂停随时打开） */
  private renderMovelistPage(inBattle: boolean): void {
    const tabs: Array<{ id: FighterId; label: string }> = [
      { id: 'deepseek', label: 'DEEPSEEK（三阶）' },
      { id: 'claude', label: 'CLAUDE（四阶）' },
    ];
    let formHtml = '';
    let skillsHtml = '';

    const kb = this.latestSnap?.keyBindings ?? DEFAULT_KEY_BINDINGS;
    const dsSlotToSkill: Record<typeof DEEPSEEK_SLOT_ORDER[number], 'blast1_a' | 'blast1_b' | 'blast2_a' | 'blast2_b' | 'ultimate'> = {
      blast1_primary: 'blast1_a',
      blast1_up: 'blast1_b',
      blast2_primary: 'blast2_a',
      blast2_up: 'blast2_b',
      ultimate: 'ultimate',
    };

    if (this.movelistChar === 'deepseek') {
      const fid = (this.movelistForm === 'pro' || this.movelistForm === 'r' ? this.movelistForm : 'flash') as DeepSeekFormId;
      formHtml = DEEPSEEK_FORM_ORDER.map(
        (f) => `<button class="ml-form-btn ${fid === f ? 'active' : ''}" data-form="${f}">${f.toUpperCase()} · ${getDeepSeekForm(f).nameZh}</button>`
      ).join('');
      const df = getDeepSeekForm(fid);
      skillsHtml = DEEPSEEK_SLOT_ORDER.map((slot) => {
        const s = df.skills[slot];
        const costText = s.isUltimate
          ? `Sparking + ${s.cost.kiBars}格Token`
          : s.cost.blastStocks > 0
          ? `${s.cost.blastStocks}${this.latestSnap?.ricePersonaEnabled ? '饭团' : '算力'}`
          : `${s.cost.kiBars}格Token`;
        return `
          <div class="ml-skill-card ${s.isUltimate ? 'ult' : ''}">
            <div class="ml-sk-top"><kbd>${formatSlotKey(dsSlotToSkill[slot], kb)}</kbd><span class="ml-sk-cost">${costText}</span></div>
            <div class="ml-sk-name">${s.nameZh} <small>${s.nameEn}</small></div>
            <div class="ml-sk-meta">类型：${s.type} · 伤害：${s.damage.total} · ${s.guard.tag === 'unblockable' ? '不可防御' : '可防御'}${s.clash.enabled ? ' · 可拼波' : ''}</div>
          </div>
        `;
      }).join('');
    } else {
      const fid = (['haiku', 'sonnet', 'opus', 'fable'].includes(this.movelistForm) ? this.movelistForm : 'haiku') as FormId;
      formHtml = CLAUDE_FORM_ORDER.map(
        (f) => `<button class="ml-form-btn ${fid === f ? 'active' : ''}" data-form="${f}">${f.toUpperCase()} · ${CLAUDE_MOVESET.forms[f].nameZh}</button>`
      ).join('');
      const cf = CLAUDE_MOVESET.forms[fid];
      skillsHtml = cf.skills
        .map((s) => {
          const costText = s.slot === 'ultimate' ? 'Sparking' : s.cost.blastStock ? `${s.cost.blastStock}算力` : `${Math.round((s.cost.ki ?? 0) / 100)}格Token`;
          return `
            <div class="ml-skill-card ${s.slot === 'ultimate' ? 'ult' : ''}">
              <div class="ml-sk-top"><kbd>${formatSlotKey(s.slot, kb)}</kbd><span class="ml-sk-cost">${costText}</span></div>
              <div class="ml-sk-name">${s.nameZh} <small>${s.nameEn}</small></div>
              <div class="ml-sk-meta">类型：${s.type}${s.hit ? ` · 伤害：${s.hit.totalDamage}` : ''}${s.beamClash?.enabled ? ' · 可拼波' : ''}</div>
            </div>
          `;
        })
        .join('');
    }

    const kJ = formatKeyCode(kb.light);
    const kK = formatKeyCode(kb.dash);
    const kI = formatKeyCode(kb.ki);
    const kU = formatKeyCode(kb.guard);
    const kO = formatKeyCode(kb.charge);
    const kM = formatKeyCode(kb.up);
    const kN = formatKeyCode(kb.down);
    const kP = formatKeyCode(kb.transform);

    const panelHtml = `
      <div class="page-overlay page-sub">
        <div class="sub-panel wide">
          <div class="sub-header">
            <button class="back-chip" id="ml-back">‹ 返回</button>
            <h2>招式图鉴</h2>
          </div>

          <div class="ml-tabs">
            ${tabs.map((t) => `<button class="ml-tab ${this.movelistChar === t.id ? 'active' : ''}" data-char="${t.id}">${t.label}</button>`).join('')}
          </div>
          <div class="ml-forms">${formHtml}</div>

          <div class="ml-basics">
            <span><kbd>${kJ}</kbd> 普攻5段(末段打飞不可追击) / 长按<kbd>${kJ}</kbd> 重击(可防/击飞可追击；每段普攻长按可接重击)</span>
            <span><kbd>${kK}</kbd> 小冲刺 / 双击<kbd>${kK}</kbd> 扑抓蒸馏 / 连段中<kbd>${kK}</kbd> 耗半格Token冲刺取消</span>
            <span><kbd>${kO}+${kK}</kbd> 超高速3D移动</span>
            <span><kbd>${kI}</kbd> 气弹 / 长按大气功弹</span>
            <span><kbd>${kU}</kbd> 防御(拍飞/极限反弹气弹/被抓瞬间甩开)</span>
            <span><kbd>${kU}+${kI}</kbd> 识破弹反</span>
            <span><kbd>${kO}</kbd> 充Token(满槽进Sparking)</span>
            <span>追击派生：↑<kbd>${kJ}</kbd>抽飞 / ↓<kbd>${kJ}</kbd>下砸 / ←→<kbd>${kJ}</kbd>横踢</span>
            <span><kbd>${kM}/${kN}</kbd> 上升/下降</span>
            <span><kbd>${kP}</kbd> 变身(<kbd>↓+${kP}</kbd> 降阶 / 长按${kP} 解除)</span>
          </div>

          <div class="ml-grid">${skillsHtml}</div>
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
    scope.querySelectorAll('.ml-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.movelistChar = (btn as HTMLElement).dataset.char as FighterId;
        this.movelistForm = this.movelistChar === 'deepseek' ? 'flash' : 'haiku';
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
            <div class="st-desc">常态合成器燃曲，任意角色 Sparking! 自动切换加速高潮轨</div>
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
            <div class="st-label">🍚 白米饭鲸鱼娘皮肤（DeepSeek）</div>
            <div class="st-desc">独立白米饭碗挂件、饭团算力图标、干饭弹字与语音字幕（不影响战斗数值）</div>
          </div>
          <button class="toggle-btn ${snap.ricePersonaEnabled ? 'on' : ''}" id="set-rice">${snap.ricePersonaEnabled ? '开启' : '关闭'}</button>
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
          <span class="sparking-pill ${prof.id}" id="${prefix}-spark" style="display:none;">SPARKING!</span>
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
        ${renderFighterBlock('p', pProf, snap.mode === 'ai_vs_ai' ? 'AI·1' : '1P', 'player')}

        <div class="timer-box">
          <span class="timer-label">TIME</span>
          <span class="timer-val" id="hud-timer">${snap.timer}</span>
          <span class="timer-sub" id="hud-destruct">💥 0%</span>
        </div>

        ${renderFighterBlock('e', eProf, snap.mode === 'training' ? '木桩' : snap.mode === 'ai_vs_ai' ? 'AI·2' : 'CPU', 'enemy')}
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
      });
    });
    this.root.querySelectorAll('.spec-spd-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.actions.onSetSpectatorSpeed(Number((btn as HTMLElement).dataset.spd));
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
            <button class="bt3-primary-btn" id="pz-resume">继续战斗</button>
            <button class="bt3-ghost-btn" id="pz-movelist">查看招式图鉴</button>
            <button class="bt3-ghost-btn" id="pz-touch">自定义按键位置</button>
            <button class="bt3-ghost-btn" id="pz-mute">${snap.muted ? '取消静音' : '静音音效'}</button>
            <button class="bt3-ghost-btn" id="pz-rice">${snap.ricePersonaEnabled ? '关闭白米饭皮肤' : '开启白米饭皮肤'}</button>
            <button class="bt3-ghost-btn" id="pz-restart">重新开始本局</button>
            <button class="bt3-ghost-btn danger" id="pz-menu">返回主菜单</button>
          </div>
        </div>
      </div>
    `;
    wrap.querySelector('#pz-resume')?.addEventListener('click', () => this.closePauseOverlay());
    wrap.querySelector('#pz-movelist')?.addEventListener('click', () => {
      const cur = this.latestSnap ?? snap;
      this.movelistChar = cur.playerId;
      this.movelistForm = cur.player.formId ?? (cur.playerId === 'deepseek' ? 'flash' : 'haiku');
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
    if (st.combo >= 2) {
      el.style.display = 'flex';
      el.querySelector('.combo-num')!.textContent = String(st.combo);
      el.querySelector('.combo-sub')!.textContent = `HITS · ${st.comboDamage}`;
    } else {
      el.style.display = 'none';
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
      spark.textContent = st.id === 'deepseek' && riceEnabled ? '干饭魂!' : 'SPARKING!';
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
