import './style.css';
import { SparkingEngine } from './game/engine';
import { HudView } from './ui/hud';
import { MobileControlsView } from './ui/mobileControls';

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
  onPreviewForm: (id, form) => engine.setPreviewForm(id, form),
  onStart: () => engine.startBattle(),
  onReturnMenu: () => engine.returnToMenu(),
  onToggleMute: () => engine.toggleMute(),
  onToggleRicePersona: (enabled) => engine.setRicePersona(enabled),
  onSetMobileControls: (mode) => engine.setMobileControlsMode(mode),
  onSetPaused: (paused) => engine.setPaused(paused),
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
  hud.showLoading(0, `模型加载失败：${err instanceof Error ? err.message : String(err)}`);
});
