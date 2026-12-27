import './style.css';
import { SparkingEngine } from './game/engine';
import { enterMobileFullscreen, toggleFullscreen } from './game/keyBindings';
import { HudView } from './ui/hud';
import { MobileControlsView } from './ui/mobileControls';

// 彻底禁用手机长按复制气泡、系统上下文菜单、选中与拖拽
const blockDefault = (e: Event) => {
  const t = e.target as HTMLElement | null;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
  e.preventDefault();
};
document.addEventListener('contextmenu', blockDefault, { passive: false });
document.addEventListener('selectstart', blockDefault, { passive: false });
document.addEventListener('dragstart', blockDefault, { passive: false });
document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });

// 手机端首次点击时自动尝试进入全屏 + 锁定横屏（符合浏览器安全策略的最大化全屏）
const isTouchDevice = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
function syncForceLandscape(): void {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const shortSide = Math.min(w, h);
  const shouldRotate = isTouchDevice && shortSide <= 540 && h > w && w < 600;
  document.documentElement.classList.toggle('force-landscape', shouldRotate);
}
syncForceLandscape();
window.addEventListener('resize', syncForceLandscape);
window.addEventListener('orientationchange', () => {
  syncForceLandscape();
  window.setTimeout(() => {
    syncForceLandscape();
    window.dispatchEvent(new Event('resize'));
  }, 150);
});
document.addEventListener('fullscreenchange', () => {
  syncForceLandscape();
  window.setTimeout(() => {
    syncForceLandscape();
    window.dispatchEvent(new Event('resize'));
  }, 120);
});

if (isTouchDevice) {
  const autoFs = () => {
    enterMobileFullscreen(true);
  };
  document.addEventListener('pointerup', autoFs, { once: true });

  // 竖屏 CSS force-landscape 旋转 90° 后，部分移动端浏览器无法自动把物理横划映射为面板竖滚。
  // 此处仅在 force-landscape 激活时提供零抖动的旋转滚动兜底（放过滑块/按钮/触控摇杆！）。
  let scrollEl: HTMLElement | null = null;
  let lastClientX = 0;
  let lastClientY = 0;
  document.addEventListener(
    'touchstart',
    (e) => {
      if (!document.documentElement.classList.contains('force-landscape')) return;
      const target = e.target as HTMLElement | null;
      if (!target || target.closest('input, textarea, select, .mc-layer, .mc-editor')) return;
      const candidate = target.closest('.settings-list, .ml-grid, .ml-basics, .mode-cards, .rec-history, .pause-menu') as HTMLElement | null;
      if (candidate && candidate.scrollHeight > candidate.clientHeight + 2) {
        scrollEl = candidate;
        lastClientX = e.touches[0].clientX;
        lastClientY = e.touches[0].clientY;
      } else {
        scrollEl = null;
      }
    },
    { passive: true }
  );
  document.addEventListener(
    'touchmove',
    (e) => {
      if (!scrollEl || !document.documentElement.classList.contains('force-landscape')) return;
      const curX = e.touches[0].clientX;
      const curY = e.touches[0].clientY;
      // 旋转 90° 顺时针后：逻辑向下滑 = 物理向左滑（curX 减小）！
      const logicalDeltaY = -(curX - lastClientX);
      const logicalDeltaX = curY - lastClientY;
      if (Math.abs(logicalDeltaY) >= Math.abs(logicalDeltaX) * 0.7 && Math.abs(logicalDeltaY) > 0.5) {
        scrollEl.scrollTop -= logicalDeltaY;
        lastClientX = curX;
        lastClientY = curY;
      }
    },
    { passive: true }
  );
  document.addEventListener(
    'touchend',
    () => {
      scrollEl = null;
    },
    { passive: true }
  );
}

const gameCanvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const roomFrame = document.getElementById('room-bg-frame') as HTMLIFrameElement | null;
const fxCanvas = document.getElementById('fx-canvas') as HTMLCanvasElement;
const flashEl = document.getElementById('screen-flash') as HTMLDivElement;
const uiRoot = document.getElementById('ui-root') as HTMLDivElement;
const mobileRoot = document.getElementById('mobile-root') as HTMLDivElement;

let roomMounted = false;
let roomReady = false;
let roomShowcase = false;
let lastSentWake: boolean | null = null;
let curPhase: string = 'menu';
let curMenuPage: string = typeof location !== 'undefined' && location.hash === '#home' ? 'home' : 'title';

function syncRoomBackdrop(): void {
  const wantRoom = curPhase === 'menu' && curMenuPage !== 'select';
  if (wantRoom && !roomMounted && roomFrame) {
    roomMounted = true;
    roomFrame.src = './room.html?embed=1';
  }
  const showRoom = wantRoom && roomReady;
  if (!wantRoom && roomShowcase) {
    roomShowcase = false;
  }
  roomFrame?.classList.toggle('active', showRoom);
  roomFrame?.classList.toggle('interactive', showRoom && (curMenuPage === 'home' || roomShowcase));
  uiRoot.classList.toggle('room-bg-active', showRoom);
  uiRoot.classList.toggle('room-showcase-hidden', showRoom && roomShowcase);
  if (engine) {
    engine.setMenuRenderSuspended(showRoom);
  }
  if (roomReady && roomFrame?.contentWindow && lastSentWake !== showRoom) {
    lastSentWake = showRoom;
    roomFrame.contentWindow.postMessage({ type: showRoom ? 'room:wake' : 'room:sleep' }, '*');
  }
}

window.addEventListener('message', (ev) => {
  if (!roomFrame?.contentWindow || ev.source !== roomFrame.contentWindow) return;
  const data = ev.data;
  if (!data || typeof data !== 'object' || typeof data.type !== 'string') return;
  if (data.type === 'room:ready') {
    roomReady = true;
    if (typeof data.day === 'boolean') hud.setRoomDay(data.day);
    lastSentWake = null;
    syncRoomBackdrop();
  } else if (data.type === 'room:state') {
    if (typeof data.day === 'boolean') hud.setRoomDay(data.day);
  } else if (data.type === 'room:exit-showcase') {
    roomShowcase = false;
    syncRoomBackdrop();
  }
});

let flashTimeout: number | undefined;
function triggerFlash(color: string, opacity: number): void {
  flashEl.style.background = color;
  flashEl.style.opacity = String(opacity);
  if (flashTimeout) window.clearTimeout(flashTimeout);
  flashTimeout = window.setTimeout(() => {
    flashEl.style.opacity = '0';
  }, 90);
}

let engine: SparkingEngine;

const hud = new HudView(uiRoot, {
  onSelectPlayer: (id) => engine.selectPlayer(id),
  onSelectEnemy: (id) => engine.selectEnemy(id),
  onSelectMode: (mode) => engine.selectMode(mode),
  onSetAiVsAiTier: (t, slot) => engine.setAiVsAiTier(t, slot),
  onSetAiVsAiPersonality: (p, slot) => engine.setAiVsAiPersonality(p, slot),
  onSetSpectatorCam: (c) => engine.setSpectatorCamMode(c),
  onSetSpectatorSpeed: (s) => engine.setSpectatorSpeed(s),
  onSelectMap: (mapId) => engine.selectMap(mapId),
  onPreviewForm: (id, form) => engine.setPreviewForm(id, form),
  onStart: () => engine.startBattle(),
  onReturnMenu: () => engine.returnToMenu(),
  onToggleMute: () => engine.toggleMute(),
  onToggleRicePersona: (enabled) => engine.setRicePersona(enabled),
  onSetMobileControls: (mode) => engine.setMobileControlsMode(mode),
  onSetPaused: (paused) => engine.setPaused(paused),
  onSetKeyBinding: (action, code) => engine.setKeyBinding(action, code),
  onResetKeyBindings: () => engine.resetKeyBindings(),
  onSetTouchLayout: (patch) => engine.setTouchLayout(patch),
  onResetTouchLayout: () => engine.resetTouchLayout(),
  onSetSuspendKeys: (s) => engine.setSuspendKeys(s),
  onToggleFullscreen: () => {
    toggleFullscreen();
  },
  onSetTrainingSandbox: (patch) => engine.setTrainingSandbox(patch),
  onResetBuildings: () => engine.resetArenaBuildings(),
  onToggleMobileSkillShortcuts: (show) => engine.setShowMobileSkillShortcuts(show),
  onSetUnlimitedTime: (enabled) => engine.setUnlimitedTime(enabled),
  onSetAiPersonality: (p) => engine.setAiPersonality(p),
  onSetAudioSettings: (patch) => engine.setAudioSettings(patch),
  onReplayKo: () => engine.replayKoMoment(),
  onMenuPageChange: (page) => {
    curMenuPage = page;
    engine.setMenuView(page);
    syncRoomBackdrop();
  },
  onToggleRoomWeather: () => {
    if (roomReady && roomFrame?.contentWindow) {
      roomFrame.contentWindow.postMessage({ type: 'room:weather' }, '*');
    }
  },
  onEnterRoomShowcase: () => {
    if (!roomReady || !roomFrame?.contentWindow) return;
    roomShowcase = true;
    syncRoomBackdrop();
    roomFrame.contentWindow.postMessage({ type: 'room:showcase', active: true }, '*');
  },
  onOpenTouchEditor: () => {
    const cfg = engine.getTouchEditorConfig();
    mobile.openEditor(
      cfg.touchLayout,
      cfg.keyBindings,
      (patch) => engine.setTouchLayout(patch),
      () => hud.closeTouchEditor()
    );
  },
});

const mobile = new MobileControlsView(mobileRoot, {
  onMove: (f, r) => engine.setVirtualMove(f, r),
  onUp: (u) => engine.setVirtualUp(u),
  onHold: (b, h) => engine.setVirtualHold(b, h),
  onPress: (b) => engine.triggerVirtualPress(b),
  onRelease: (b, ms) => engine.triggerVirtualRelease(b, ms),
  onSkill: (slot) => engine.triggerVirtualSkill(slot),
  onTransform: (mode) => engine.triggerVirtualTransform(mode),
});

let fatalShown = false;
function showFatal(msg: string): void {
  if (fatalShown) return;
  fatalShown = true;
  hud.showLoading(0, `加载异常：${msg}（点此刷新重试）`, true);
}

window.addEventListener('error', (e) => {
  showFatal(e.message || '未知脚本错误');
});
window.addEventListener('unhandledrejection', (e) => {
  showFatal(e.reason instanceof Error ? e.reason.message : String(e.reason));
});

engine = new SparkingEngine(gameCanvas, fxCanvas, {
  onHudUpdate: (snap) => {
    if (curPhase !== snap.phase) {
      curPhase = snap.phase;
      syncRoomBackdrop();
    }
    hud.render(snap);
    mobile.sync(snap);
  },
  onLoadProgress: (pct, label) => hud.showLoading(pct, label),
  onFlash: triggerFlash,
  onMenuBubbles: (bubbles) => hud.updateMenuBubbles(bubbles),
});

engine
  .init()
  .then(() => {
    syncRoomBackdrop();
  })
  .catch((err) => {
    console.error('Failed to initialize game:', err);
    showFatal(err instanceof Error ? err.message : String(err));
  });
