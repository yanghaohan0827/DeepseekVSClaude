export type BindableAction =
  | 'light'
  | 'heavy'
  | 'ki'
  | 'charge'
  | 'guard'
  | 'dash'
  | 'transform'
  | 'up'
  | 'down';

export type KeyBindings = Record<BindableAction, string>;

export interface TouchLayout {
  scale: number; // 0.75 .. 1.35
  opacity: number; // 0.4 .. 1.0
}

export const ACTION_LABELS: Record<BindableAction, string> = {
  light: '轻攻击 / 连击',
  heavy: '重击 / 破防',
  ki: '气功弹 / 必杀触发',
  charge: '蓄气 / 组合修饰',
  guard: '防御 / Z反击',
  dash: '龙冲 / 追击',
  transform: '快捷变身',
  up: '垂直上升',
  down: '垂直下降',
};

export const BINDABLE_ACTIONS: BindableAction[] = [
  'light',
  'heavy',
  'ki',
  'charge',
  'guard',
  'dash',
  'transform',
  'up',
  'down',
];

export const DEFAULT_KEY_BINDINGS: KeyBindings = {
  light: 'KeyJ',
  heavy: 'KeyK',
  ki: 'KeyI',
  charge: 'KeyL',
  guard: 'KeyO',
  dash: 'ShiftLeft',
  transform: 'KeyT',
  up: 'Space',
  down: 'KeyC',
};

export const DEFAULT_TOUCH_LAYOUT: TouchLayout = {
  scale: 1.0,
  opacity: 0.85,
};

const STORAGE_KEYS_KEY = 'sparking_ai_key_bindings_v1';
const STORAGE_TOUCH_KEY = 'sparking_ai_touch_layout_v1';

export function loadKeyBindings(): KeyBindings {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS_KEY);
    if (!raw) return { ...DEFAULT_KEY_BINDINGS };
    const parsed = JSON.parse(raw) as Partial<KeyBindings>;
    return { ...DEFAULT_KEY_BINDINGS, ...parsed };
  } catch {
    return { ...DEFAULT_KEY_BINDINGS };
  }
}

export function saveKeyBindings(kb: KeyBindings): void {
  try {
    localStorage.setItem(STORAGE_KEYS_KEY, JSON.stringify(kb));
  } catch {
    // 忽略无痕模式存储失败
  }
}

export function loadTouchLayout(): TouchLayout {
  try {
    const raw = localStorage.getItem(STORAGE_TOUCH_KEY);
    if (!raw) return { ...DEFAULT_TOUCH_LAYOUT };
    const parsed = JSON.parse(raw) as Partial<TouchLayout>;
    return {
      scale: Math.max(0.75, Math.min(1.35, Number(parsed.scale ?? 1.0))),
      opacity: Math.max(0.4, Math.min(1.0, Number(parsed.opacity ?? 0.85))),
    };
  } catch {
    return { ...DEFAULT_TOUCH_LAYOUT };
  }
}

export function saveTouchLayout(layout: TouchLayout): void {
  try {
    localStorage.setItem(STORAGE_TOUCH_KEY, JSON.stringify(layout));
  } catch {
    // ignore
  }
}

export function formatKeyCode(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code === 'ShiftLeft' || code === 'ShiftRight') return 'Shift';
  if (code === 'ControlLeft' || code === 'ControlRight') return 'Ctrl';
  if (code === 'AltLeft' || code === 'AltRight') return 'Alt';
  if (code === 'ArrowUp') return '↑';
  if (code === 'ArrowDown') return '↓';
  if (code === 'ArrowLeft') return '←';
  if (code === 'ArrowRight') return '→';
  if (code === 'Space') return 'Space';
  return code;
}

/** 尝试进入全屏并锁定横屏（手机浏览器兼容版） */
export async function enterMobileFullscreen(lockLandscape = true): Promise<boolean> {
  const el = document.documentElement as HTMLElement & {
    webkitRequestFullscreen?: () => Promise<void>;
    msRequestFullscreen?: () => Promise<void>;
  };
  try {
    if (!document.fullscreenElement) {
      if (el.requestFullscreen) {
        await el.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions);
      } else if (el.webkitRequestFullscreen) {
        await el.webkitRequestFullscreen();
      } else if (el.msRequestFullscreen) {
        await el.msRequestFullscreen();
      }
    }
    if (lockLandscape) {
      const ori = screen.orientation as ScreenOrientation & { lock?: (mode: string) => Promise<void> };
      if (ori && typeof ori.lock === 'function') {
        await ori.lock('landscape').catch(() => {});
      }
    }
    return true;
  } catch {
    return false;
  }
}

export async function toggleFullscreen(): Promise<void> {
  const doc = document as Document & {
    webkitFullscreenElement?: Element | null;
    webkitExitFullscreen?: () => Promise<void>;
  };
  if (document.fullscreenElement || doc.webkitFullscreenElement) {
    try {
      if (document.exitFullscreen) await document.exitFullscreen();
      else if (doc.webkitExitFullscreen) await doc.webkitExitFullscreen();
    } catch {
      // ignore
    }
    return;
  }
  await enterMobileFullscreen(true);
}
