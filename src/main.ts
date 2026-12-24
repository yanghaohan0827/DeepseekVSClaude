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
  const shouldRotate = isTouchDevice && window.innerHeight > window.innerWidth;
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
}

const gameCanvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const fxCanvas = document.getElementById('fx-canvas') as HTMLCanvasElement;
const flashEl = document.getElementById('screen-flash') as HTMLDivElement;
const uiRoot = document.getElementById('ui-root') as HTMLDivElement;
const mobileRoot = document.getElementById('mobile-root') as HTMLDivElement;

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
  onSelectMode: (mode) => engine.selectMode(mode),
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
  onSetAiPersonality: (p) => engine.setAiPersonality(p),
  onSetAudioSettings: (patch) => engine.setAudioSettings(patch),
  onReplayKo: () => engine.replayKoMoment(),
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
    hud.render(snap);
    mobile.sync(snap);
  },
  onLoadProgress: (pct, label) => hud.showLoading(pct, label),
  onFlash: triggerFlash,
});

engine.init().catch((err) => {
  console.error('Failed to initialize game:', err);
  showFatal(err instanceof Error ? err.message : String(err));
});
