export type BindableAction =
  | 'light'
  | 'dash'
  | 'guard'
  | 'ki'
  | 'charge'
  | 'up'
  | 'down'
  | 'transform';

export type KeyBindings = Record<BindableAction, string>;

export type TouchButtonId =
  | 'stick'
  | 'up'
  | 'down'
  | 'skills'
  | 'u'
  | 'i'
  | 'o'
  | 'j'
  | 'k'
  | 'l';

export interface TouchButtonPos {
  xPct: number; // 0..100（相对横屏逻辑容器宽度的中心百分比）
  yPct: number; // 0..100（相对横屏逻辑容器高度的中心百分比）
}

export interface TouchLayout {
  scale: number; // 0.75 .. 1.35
  opacity: number; // 0.4 .. 1.0
  gap: number; // 2 .. 18 px（右侧按键间距）
  deadzone: number; // 0.05 .. 0.30（摇杆死区）
  positions: Partial<Record<TouchButtonId, TouchButtonPos>>;
}

export const ACTION_LABELS: Record<BindableAction, string> = {
  light: '攻击（长按蓄力破防）',
  dash: '小冲刺（充T+冲刺=超高速）',
  guard: '防御（摇杆拍飞 / 极限反弹）',
  ki: '气功弹（长按大气功弹）',
  charge: '充 Token / 必杀组合修饰',
  up: '垂直上升',
  down: '垂直下降',
  transform: '变身升阶',
};

export const BINDABLE_ACTIONS: BindableAction[] = [
  'light',
  'dash',
  'guard',
  'ki',
  'charge',
  'up',
  'down',
  'transform',
];

/** 对齐键盘自然手指排布 3×2：上行 U/I/O，下行 J/K/L（L=变身升阶），升降 M/N */
export const DEFAULT_KEY_BINDINGS: KeyBindings = {
  light: 'KeyJ',
  dash: 'KeyK',
  guard: 'KeyU',
  ki: 'KeyI',
  charge: 'KeyO',
  up: 'KeyM',
  down: 'KeyN',
  transform: 'KeyL',
};

export const DEFAULT_TOUCH_LAYOUT: TouchLayout = {
  scale: 1.0,
  opacity: 0.85,
  gap: 8,
  deadzone: 0.14,
  positions: {},
};

// 升级 key 版本为 v3，避免旧缓存的 KeyP 覆盖新的默认变身键 KeyL
const STORAGE_KEYS_KEY = 'sparking_ai_key_bindings_v3';
const STORAGE_TOUCH_KEY = 'sparking_ai_touch_layout_v2';

// 移动由引擎固定读取，不能同时绑定战斗动作。
export const MOVEMENT_KEYS: ReadonlySet<string> = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight',
]);

export function assignKeyBinding(bindings: KeyBindings, action: BindableAction, code: string): boolean {
  if (!code || code === 'Escape' || MOVEMENT_KEYS.has(code)) return false;
  const occupied = BINDABLE_ACTIONS.find((other) => other !== action && bindings[other] === code);
  if (occupied) bindings[occupied] = bindings[action];
  bindings[action] = code;
  return true;
}

export function loadKeyBindings(): KeyBindings {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS_KEY);
    if (!raw) return { ...DEFAULT_KEY_BINDINGS };
    const parsed = JSON.parse(raw) as Partial<Record<string, string>>;
    const result = { ...DEFAULT_KEY_BINDINGS };
    // 旧存档可能占用了移动键，逐个恢复有效绑定并沿用互换逻辑，避免回退时重键。
    for (const act of BINDABLE_ACTIONS) {
      const code = parsed[act];
      if (typeof code === 'string') assignKeyBinding(result, act, code);
    }
    return result;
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
    const raw = localStorage.getItem(STORAGE_TOUCH_KEY) ?? localStorage.getItem('sparking_ai_touch_layout_v1');
    if (!raw) return { ...DEFAULT_TOUCH_LAYOUT, positions: {} };
    const parsed = JSON.parse(raw) as Partial<TouchLayout>;
    const positions: Partial<Record<TouchButtonId, TouchButtonPos>> = {};
    if (parsed.positions && typeof parsed.positions === 'object') {
      for (const [k, v] of Object.entries(parsed.positions)) {
        if (v && typeof v.xPct === 'number' && typeof v.yPct === 'number') {
          positions[k as TouchButtonId] = {
            xPct: Math.max(4, Math.min(96, v.xPct)),
            yPct: Math.max(6, Math.min(94, v.yPct)),
          };
        }
      }
    }
    return {
      scale: Math.max(0.75, Math.min(1.35, Number(parsed.scale ?? 1.0))),
      opacity: Math.max(0.4, Math.min(1.0, Number(parsed.opacity ?? 0.85))),
      gap: Math.max(2, Math.min(18, Number(parsed.gap ?? 8))),
      deadzone: Math.max(0.05, Math.min(0.3, Number(parsed.deadzone ?? 0.14))),
      positions,
    };
  } catch {
    return { ...DEFAULT_TOUCH_LAYOUT, positions: {} };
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

/** 动态生成 技能槽按键文案，始终与当前自定义键位同步 */
export function formatSlotKey(
  slot: 'blast1_a' | 'blast1_b' | 'blast2_a' | 'blast2_b' | 'ultimate' | 'transform',
  kb: KeyBindings
): string {
  const c = formatKeyCode(kb.charge);
  const g = formatKeyCode(kb.guard);
  const k = formatKeyCode(kb.ki);
  const t = formatKeyCode(kb.transform);
  switch (slot) {
    case 'blast1_a':
      return `${c}+${g}`;
    case 'blast1_b':
      return `↑+${c}+${g}`;
    case 'blast2_a':
      return `${c}+${k}`;
    case 'blast2_b':
      return `↑+${c}+${k}`;
    case 'ultimate':
      return `↓+${c}+${k}`;
    case 'transform':
      return `${t} / ↓+${c}+${g}`;
  }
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
