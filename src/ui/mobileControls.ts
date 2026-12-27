import type { SkillSlot } from '../game/data/movesetTypes';
import {
  formatKeyCode,
  type KeyBindings,
  type TouchButtonId,
  type TouchButtonPos,
  type TouchLayout,
} from '../game/keyBindings';
import type { HudSnapshot } from '../game/types';

export interface MobileControlActions {
  onMove: (forward: number, right: number) => void;
  onUp: (up: number) => void;
  onHold: (btn: 'dash' | 'charge' | 'guard', held: boolean) => void;
  onPress: (btn: 'attack' | 'blast' | 'perception') => void;
  onRelease: (btn: 'attack' | 'blast', holdMs: number) => void;
  onSkill: (slot: SkillSlot) => void;
  onTransform: (mode: 'next' | 'skip' | 'revert' | 'revert_all') => void;
}

const DEFAULT_EDITOR_POSITIONS: Record<TouchButtonId, TouchButtonPos> = {
  stick: { xPct: 14, yPct: 74 },
  up: { xPct: 8, yPct: 48 },
  down: { xPct: 18, yPct: 48 },
  skills: { xPct: 74, yPct: 50 },
  u: { xPct: 72, yPct: 68 },
  i: { xPct: 82, yPct: 68 },
  o: { xPct: 92, yPct: 68 },
  j: { xPct: 72, yPct: 84 },
  k: { xPct: 82, yPct: 84 },
  l: { xPct: 92, yPct: 84 },
};

/**
 * 手机端 / 触屏端多点触控虚拟控制器 + 全屏拖拽按键定位编辑器
 * - 每个摇杆/按键使用独立 pointerId 追踪，支持同时移动 + 蓄气 + 出拳/防御
 * - 支持自定义每个按键独立屏幕位置（百分比存储跨机型自适应，完美兼容 force-landscape 90° 旋转！）
 */
export class MobileControlsView {
  private root: HTMLElement;
  private actions: MobileControlActions;
  private mounted = false;
  private active = false;
  private editing = false;
  private stickPointerId: number | null = null;
  private stickOrigin = { x: 0, y: 0 };
  private attackDownAt = 0;
  private blastDownAt = 0;
  private transformDownAt = 0;
  private transformLongFired = false;
  private transformTimer: number | undefined;
  private lastSkillSignature = '';
  private currentDeadzone = 0.14;
  private currentScale = 1;
  private cleanupListeners: Array<() => void> = [];
  private buttonResetters: Array<() => void> = [];
  private stickResetter: (() => void) | null = null;

  constructor(root: HTMLElement, actions: MobileControlActions) {
    this.root = root;
    this.actions = actions;
  }

  private shouldShow(snap: HudSnapshot): boolean {
    if (this.editing || snap.mode === 'ai_vs_ai' || snap.paused) return false;
    if (snap.phase !== 'fight' && snap.phase !== 'clash' && snap.phase !== 'intro') {
      return false;
    }
    if (snap.mobileControlsMode === 'on') return true;
    if (snap.mobileControlsMode === 'off') return false;
    const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    const isNarrow = window.innerWidth <= 960;
    return isTouch || isNarrow;
  }

  /** 打开全屏可视化按键位置拖拽编辑器（兼容鼠标与触控、竖屏强制横屏 90° 坐标逆变换！） */
  public openEditor(
    layout: TouchLayout,
    kb: KeyBindings,
    onSave: (patch: Partial<TouchLayout>) => void,
    onClose: () => void
  ): void {
    this.editing = true;
    this.mounted = false;
    this.active = false;
    document.documentElement.classList.remove('touch-controls-active');
    const draftPos: Partial<Record<TouchButtonId, TouchButtonPos>> = { ...(layout.positions ?? {}) };

    const getPos = (id: TouchButtonId): TouchButtonPos => draftPos[id] ?? { ...DEFAULT_EDITOR_POSITIONS[id] };
    const items: Array<{ id: TouchButtonId; label: string; cls: string }> = [
      { id: 'stick', label: '摇杆', cls: 'ed-stick' },
      { id: 'up', label: `${formatKeyCode(kb.up)}▲`, cls: 'ed-mini' },
      { id: 'down', label: `${formatKeyCode(kb.down)}▼`, cls: 'ed-mini' },
      { id: 'skills', label: '快捷技能栏', cls: 'ed-skills' },
      { id: 'u', label: `${formatKeyCode(kb.guard)}\n防/反`, cls: 'ed-btn' },
      { id: 'i', label: `${formatKeyCode(kb.ki)}\n气弹`, cls: 'ed-btn' },
      { id: 'o', label: `${formatKeyCode(kb.charge)}\n充T`, cls: 'ed-btn' },
      { id: 'j', label: `${formatKeyCode(kb.light)}\n普攻`, cls: 'ed-btn ed-j' },
      { id: 'k', label: `${formatKeyCode(kb.dash)}\n冲刺`, cls: 'ed-btn ed-k' },
      { id: 'l', label: `${formatKeyCode(kb.transform)}\n变身`, cls: 'ed-btn ed-l' },
    ];

    this.root.innerHTML = `
      <div class="mc-editor" id="mc-editor">
        <div class="mc-ed-toolbar">
          <span class="mc-ed-title">✋ 拖动任意按键调整位置</span>
          <button class="mc-ed-btn" id="mc-ed-reset">恢复默认</button>
          <button class="mc-ed-btn primary" id="mc-ed-save">✓ 保存并退出</button>
        </div>
        ${items
          .map((it) => {
            const p = getPos(it.id);
            return `<div class="mc-ed-item ${it.cls}" data-id="${it.id}" style="left:${p.xPct}%;top:${p.yPct}%;">${it.label.replace('\n', '<br>')}</div>`;
          })
          .join('')}
      </div>
    `;

    const editor = this.root.querySelector('#mc-editor') as HTMLElement;
    const applyItemScale = () => {
      editor.style.setProperty('--ed-scale', String(layout.scale));
      editor.style.setProperty('--ed-opacity', String(layout.opacity));
    };
    applyItemScale();

    editor.querySelectorAll('.mc-ed-item').forEach((node) => {
      const el = node as HTMLElement;
      const id = el.dataset.id as TouchButtonId;
      let ptrId: number | null = null;
      let startClientX = 0;
      let startClientY = 0;
      let startPct = { xPct: 50, yPct: 50 };

      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (ptrId !== null) return;
        ptrId = e.pointerId;
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        el.classList.add('dragging');
        startClientX = e.clientX;
        startClientY = e.clientY;
        startPct = { ...getPos(id) };
      });

      el.addEventListener('pointermove', (e) => {
        if (e.pointerId !== ptrId) return;
        e.preventDefault();
        const isRot = document.documentElement.classList.contains('force-landscape');
        const rawDx = e.clientX - startClientX;
        const rawDy = e.clientY - startClientY;
        const dx = isRot ? rawDy : rawDx;
        const dy = isRot ? -rawDx : rawDy;
        const cw = Math.max(1, editor.clientWidth);
        const ch = Math.max(1, editor.clientHeight);
        const nx = Math.max(5, Math.min(95, startPct.xPct + (dx / cw) * 100));
        const ny = Math.max(10, Math.min(93, startPct.yPct + (dy / ch) * 100));
        draftPos[id] = { xPct: Number(nx.toFixed(1)), yPct: Number(ny.toFixed(1)) };
        el.style.left = `${draftPos[id]!.xPct}%`;
        el.style.top = `${draftPos[id]!.yPct}%`;
      });

      const end = (e: PointerEvent) => {
        if (e.pointerId !== ptrId) return;
        ptrId = null;
        el.classList.remove('dragging');
      };
      el.addEventListener('pointerup', end);
      el.addEventListener('pointercancel', end);
    });

    editor.querySelector('#mc-ed-reset')?.addEventListener('click', () => {
      for (const k of Object.keys(draftPos) as TouchButtonId[]) {
        delete draftPos[k];
      }
      editor.querySelectorAll('.mc-ed-item').forEach((node) => {
        const el = node as HTMLElement;
        const id = el.dataset.id as TouchButtonId;
        const p = DEFAULT_EDITOR_POSITIONS[id];
        el.style.left = `${p.xPct}%`;
        el.style.top = `${p.yPct}%`;
      });
    });

    editor.querySelector('#mc-ed-save')?.addEventListener('click', () => {
      onSave({ positions: { ...draftPos } });
      this.editing = false;
      this.root.innerHTML = '';
      onClose();
    });
  }

  public sync(snap: HudSnapshot): void {
    if (this.editing) return;
    const show = this.shouldShow(snap);
    document.documentElement.classList.toggle('touch-controls-active', show);
    if (!show) {
      if (this.active) {
        this.active = false;
        this.teardown();
        this.root.innerHTML = '';
        this.mounted = false;
        this.actions.onMove(0, 0);
        this.actions.onUp(0);
        this.actions.onHold('dash', false);
        this.actions.onHold('charge', false);
        this.actions.onHold('guard', false);
      }
      return;
    }

    if (!this.mounted) {
      this.mount();
      this.mounted = true;
      this.active = true;
    }

    // 实时应用自定义触控大小、透明度、间距与摇杆死区
    const tl = snap.touchLayout;
    this.currentDeadzone = tl.deadzone ?? 0.14;
    this.currentScale = tl.scale || 1;
    const layer = this.root.querySelector('.mc-layer') as HTMLElement | null;
    if (layer) {
      layer.style.setProperty('--mc-scale', String(tl.scale));
      layer.style.setProperty('--mc-opacity', String(tl.opacity));
      layer.style.setProperty('--mc-gap', `${tl.gap ?? 8}px`);
    }

    // 应用独立自定义按键位置（保证 .mc-left/.mc-right 无 transform，custom-pos 1:1 精确对齐全屏百分比！）
    const applyPos = (selector: string, id: TouchButtonId, isScaledBtn = true) => {
      const el = this.root.querySelector(selector) as HTMLElement | null;
      if (!el) return;
      // 浮动摇杆被手指按住拖动重定位期间，不清空其 transform，防止每帧弹回原位！
      if (id === 'stick' && this.stickPointerId !== null && !tl.positions?.stick) {
        return;
      }
      const custom = tl.positions?.[id];
      if (custom) {
        el.classList.add('custom-pos');
        el.style.left = `${custom.xPct}%`;
        el.style.top = `${custom.yPct}%`;
        el.style.right = 'auto';
        el.style.bottom = 'auto';
        el.style.transform = isScaledBtn
          ? `translate(-50%, -50%) scale(${tl.scale})`
          : 'translate(-50%, -50%)';
      } else {
        el.classList.remove('custom-pos');
        el.style.left = '';
        el.style.top = '';
        el.style.right = '';
        el.style.bottom = '';
        el.style.transform = '';
      }
    };
    applyPos('#mc-stick', 'stick', true);
    applyPos('#mc-up', 'up', true);
    applyPos('#mc-down', 'down', true);
    applyPos('#mc-skills', 'skills', true);
    applyPos('#mc-btn-u', 'u', true);
    applyPos('#mc-btn-i', 'i', true);
    applyPos('#mc-btn-o', 'o', true);
    applyPos('#mc-btn-j', 'j', true);
    applyPos('#mc-btn-k', 'k', true);
    applyPos('#mc-btn-l', 'l', true);

    // 动态更新按钮上的按键文字（与自定义 8 键 上行 U/I/O、下行 J/K/L 实时同步！）
    const kb = snap.keyBindings;
    const setBtnLabel = (id: string, actionCode: string, sub: string) => {
      const el = this.root.querySelector(id);
      if (el) el.innerHTML = `${formatKeyCode(actionCode)}<small>${sub}</small>`;
    };
    setBtnLabel('#mc-btn-u', kb.guard, '防/反');
    setBtnLabel('#mc-btn-i', kb.ki, '气弹');
    setBtnLabel('#mc-btn-o', kb.charge, '充T');
    setBtnLabel('#mc-btn-j', kb.light, '普/重攻');
    setBtnLabel('#mc-btn-k', kb.dash, '冲/抓');
    setBtnLabel('#mc-btn-l', kb.transform, '变身');
    const upEl = this.root.querySelector('#mc-up');
    if (upEl) upEl.textContent = `${formatKeyCode(kb.up)}▲`;
    const downEl = this.root.querySelector('#mc-down');
    if (downEl) downEl.textContent = `${formatKeyCode(kb.down)}▼`;

    // 同步手机端快捷技能栏显隐开关（支持设置页一键隐藏以保持纯净视野）
    const stripEl = this.root.querySelector('#mc-skills') as HTMLElement | null;
    if (stripEl) {
      stripEl.style.display = snap.showMobileSkillShortcuts ? 'flex' : 'none';
    }

    // 同步技能快捷按钮状态（纳入技能名称与键位签名，避免 Opus→Fable 等变身后描述不刷新！）
    const skillChips = snap.player.skillChips.filter((c) => c.slot && c.slot !== 'transform');
    const sig = skillChips.map((c) => `${c.slot}:${c.name}:${c.key}:${c.ready ? 1 : 0}:${c.highlight ? 1 : 0}:${c.cost}`).join('|');
    if (sig !== this.lastSkillSignature && stripEl) {
      this.lastSkillSignature = sig;
      stripEl.innerHTML = skillChips
        .map(
          (c) => `
          <button class="mc-skill ${c.ready ? 'ready' : ''} ${c.highlight ? 'ult' : ''}" data-slot="${c.slot}">
            <span class="mc-skill-key">${c.key}</span>
            <span class="mc-skill-name">${c.name.split('·').pop()}</span>
          </button>
        `
        )
        .join('');
      stripEl.querySelectorAll('.mc-skill').forEach((btn) => {
        btn.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const slot = (btn as HTMLElement).dataset.slot as SkillSlot;
          this.actions.onSkill(slot);
        });
      });
    }

    // 同步变身按钮高亮
    const txChip = snap.player.skillChips.find((c) => c.slot === 'transform');
    const txBtn = this.root.querySelector('#mc-btn-l') as HTMLElement | null;
    if (txBtn && txChip) {
      txBtn.classList.toggle('ready', txChip.ready);
    }

    // 强制横屏模式下不再弹出竖屏提示
    const rotHint = this.root.querySelector('#mc-rotate-hint') as HTMLElement | null;
    if (rotHint) {
      const forced = document.documentElement.classList.contains('force-landscape');
      rotHint.style.display = !forced && window.innerHeight > window.innerWidth * 1.15 ? 'block' : 'none';
    }
  }

  private mount(): void {
    this.root.innerHTML = `
      <div class="mc-layer">
        <div id="mc-rotate-hint" class="mc-rotate-hint" style="display:none;">建议横屏游玩，视野与搓招更舒适 ⟳</div>

        <div class="mc-stick-zone" id="mc-stick-zone"></div>
        <div class="mc-left">
          <div class="mc-move-extras">
            <button class="mc-mini" id="mc-up">M▲</button>
            <button class="mc-mini" id="mc-down">N▼</button>
          </div>
          <div class="mc-joystick" id="mc-stick">
            <div class="mc-stick-ring"></div>
            <div class="mc-stick-knob" id="mc-knob"></div>
          </div>
        </div>

        <div class="mc-right">
          <div class="mc-skills" id="mc-skills"></div>
          <div class="mc-pad">
            <button class="mc-btn mc-o" id="mc-btn-u">U<small>防/反</small></button>
            <button class="mc-btn mc-i" id="mc-btn-i">I<small>气弹</small></button>
            <button class="mc-btn mc-l" id="mc-btn-o">O<small>充T</small></button>
            <button class="mc-btn mc-j" id="mc-btn-j">J<small>普/重攻</small></button>
            <button class="mc-btn mc-k" id="mc-btn-k">K<small>冲/抓</small></button>
            <button class="mc-btn mc-t" id="mc-btn-l">L<small>变身</small></button>
          </div>
        </div>
      </div>
    `;

    this.lastSkillSignature = '';
    this.teardown();
    const layer = this.root.querySelector('.mc-layer') as HTMLElement | null;
    if (layer) {
      layer.addEventListener('contextmenu', (e) => e.preventDefault());
      layer.addEventListener('selectstart', (e) => e.preventDefault());
      layer.addEventListener(
        'touchstart',
        (e) => {
          // 补齐 .mc-stick-zone，避免手指落在摇杆外圈热区时被浏览器接管为滚动/返回手势发出 pointercancel！
          if ((e.target as HTMLElement).closest('button, .mc-joystick, .mc-stick-zone')) e.preventDefault();
        },
        { passive: false }
      );
    }
    this.bindJoystick();
    this.bindButtons();
    this.bindSafetyGuards();
  }

  private teardown(): void {
    if (this.transformTimer) {
      window.clearTimeout(this.transformTimer);
      this.transformTimer = undefined;
    }
    for (const fn of this.cleanupListeners) fn();
    this.cleanupListeners = [];
    this.buttonResetters = [];
    this.stickResetter = null;
    this.stickPointerId = null;
    this.attackDownAt = 0;
    this.blastDownAt = 0;
    this.transformDownAt = 0;
    this.transformLongFired = false;
  }

  private resetAllControls(): void {
    this.stickResetter?.();
    for (const r of this.buttonResetters) r();
  }

  private bindSafetyGuards(): void {
    const onGlobalEnd = (e: PointerEvent) => {
      if (this.stickPointerId !== null && e.pointerId === this.stickPointerId) {
        this.stickResetter?.();
      }
    };
    const onReset = () => this.resetAllControls();
    const onVis = () => {
      if (document.hidden) this.resetAllControls();
    };
    window.addEventListener('pointerup', onGlobalEnd);
    window.addEventListener('pointercancel', onGlobalEnd);
    window.addEventListener('blur', onReset);
    window.addEventListener('resize', onReset);
    window.addEventListener('orientationchange', onReset);
    document.addEventListener('fullscreenchange', onReset);
    document.addEventListener('visibilitychange', onVis);
    this.cleanupListeners.push(() => {
      window.removeEventListener('pointerup', onGlobalEnd);
      window.removeEventListener('pointercancel', onGlobalEnd);
      window.removeEventListener('blur', onReset);
      window.removeEventListener('resize', onReset);
      window.removeEventListener('orientationchange', onReset);
      document.removeEventListener('fullscreenchange', onReset);
      document.removeEventListener('visibilitychange', onVis);
    });
  }

  private bindJoystick(): void {
    const zone = this.root.querySelector('#mc-stick-zone') as HTMLElement | null;
    const stick = this.root.querySelector('#mc-stick') as HTMLElement | null;
    const knob = this.root.querySelector('#mc-knob') as HTMLElement | null;
    if (!stick || !knob) return;

    const maxR = 44;

    const resetStick = () => {
      this.stickPointerId = null;
      stick.classList.remove('active');
      if (!stick.classList.contains('custom-pos')) stick.style.transform = '';
      knob.style.transform = 'translate(0px, 0px)';
      this.actions.onMove(0, 0);
    };
    this.stickResetter = resetStick;

    const startStick = (e: PointerEvent, reposition: boolean) => {
      e.preventDefault();
      if (this.stickPointerId !== null) return;
      this.stickPointerId = e.pointerId;
      const captureEl = reposition && zone ? zone : stick;
      try {
        captureEl.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      if (reposition && zone && !stick.classList.contains('custom-pos')) {
        const isRot = document.documentElement.classList.contains('force-landscape');
        const sr = stick.getBoundingClientRect();
        const baseCx = sr.left + sr.width / 2;
        const baseCy = sr.top + sr.height / 2;
        const rawDx = e.clientX - baseCx;
        const rawDy = e.clientY - baseCy;
        const lx = isRot ? rawDy : rawDx;
        const ly = isRot ? -rawDx : rawDy;
        const zw = zone.clientWidth;
        const zh = zone.clientHeight;
        const clampX = Math.max(-42, Math.min(zw * 0.48, lx));
        const clampY = Math.max(-zh * 0.46, Math.min(28, ly));
        stick.style.transform = `translate(${clampX}px, ${clampY}px) scale(${this.currentScale})`;
        this.stickOrigin = { x: e.clientX, y: e.clientY };
      } else {
        const rect = stick.getBoundingClientRect();
        this.stickOrigin = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      }
      stick.classList.add('active');
      this.updateStick(e.clientX, e.clientY, knob, maxR);
    };

    const moveStick = (e: PointerEvent) => {
      if (e.pointerId !== this.stickPointerId) return;
      e.preventDefault();
      this.updateStick(e.clientX, e.clientY, knob, maxR);
    };

    const endStick = (e: PointerEvent) => {
      if (e.pointerId !== this.stickPointerId) return;
      resetStick();
    };

    stick.addEventListener('pointerdown', (e) => startStick(e, false));
    stick.addEventListener('pointermove', moveStick);
    stick.addEventListener('pointerup', endStick);
    stick.addEventListener('pointercancel', endStick);
    stick.addEventListener('lostpointercapture', endStick);

    if (zone) {
      zone.addEventListener('pointerdown', (e) => startStick(e, true));
      zone.addEventListener('pointermove', moveStick);
      zone.addEventListener('pointerup', endStick);
      zone.addEventListener('pointercancel', endStick);
      zone.addEventListener('lostpointercapture', endStick);
    }
  }

  private updateStick(clientX: number, clientY: number, knob: HTMLElement, maxR: number): void {
    const rawDx = clientX - this.stickOrigin.x;
    const rawDy = clientY - this.stickOrigin.y;
    const isRotated = document.documentElement.classList.contains('force-landscape');
    const sc = Math.max(0.5, this.currentScale || 1);
    let dx = (isRotated ? rawDy : rawDx) / sc;
    let dy = (isRotated ? -rawDx : rawDy) / sc;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR) {
      dx = (dx / dist) * maxR;
      dy = (dy / dist) * maxR;
    }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    const nx = dx / maxR;
    const ny = -dy / maxR;
    const dead = this.currentDeadzone;
    this.actions.onMove(Math.abs(ny) < dead ? 0 : ny, Math.abs(nx) < dead ? 0 : nx);
  }

  private bindHold(id: string, onChange: (held: boolean) => void): void {
    const el = this.root.querySelector(id) as HTMLElement | null;
    if (!el) return;
    let activeId: number | null = null;
    const reset = () => {
      if (activeId === null) return;
      activeId = null;
      el.classList.remove('pressed');
      onChange(false);
    };
    this.buttonResetters.push(reset);
    const down = (e: PointerEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (activeId !== null) return;
      activeId = e.pointerId;
      el.classList.add('pressed');
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      onChange(true);
    };
    const up = (e: PointerEvent) => {
      if (activeId !== null && e.pointerId !== activeId) return;
      e.preventDefault();
      reset();
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('lostpointercapture', up);
  }

  private bindButtons(): void {
    this.bindHold('#mc-up', (h) => this.actions.onUp(h ? 1 : 0));
    this.bindHold('#mc-down', (h) => this.actions.onUp(h ? -1 : 0));
    this.bindHold('#mc-btn-k', (h) => this.actions.onHold('dash', h));
    this.bindHold('#mc-btn-o', (h) => this.actions.onHold('charge', h));
    this.bindHold('#mc-btn-u', (h) => this.actions.onHold('guard', h));

    const jBtn = this.root.querySelector('#mc-btn-j') as HTMLElement | null;
    if (jBtn) {
      let jPtr: number | null = null;
      const resetJ = () => {
        if (jPtr === null) return;
        jPtr = null;
        jBtn.classList.remove('pressed');
        const hold = this.attackDownAt ? performance.now() - this.attackDownAt : 0;
        this.attackDownAt = 0;
        this.actions.onRelease('attack', hold);
      };
      this.buttonResetters.push(resetJ);
      jBtn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (jPtr !== null) return;
        jPtr = e.pointerId;
        jBtn.classList.add('pressed');
        try {
          jBtn.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        this.attackDownAt = performance.now();
        this.actions.onPress('attack');
      });
      const jUp = (e: PointerEvent) => {
        if (jPtr !== null && e.pointerId !== jPtr) return;
        resetJ();
      };
      jBtn.addEventListener('pointerup', jUp);
      jBtn.addEventListener('pointercancel', jUp);
      jBtn.addEventListener('lostpointercapture', jUp);
    }

    const iBtn = this.root.querySelector('#mc-btn-i') as HTMLElement | null;
    if (iBtn) {
      let iPtr: number | null = null;
      const resetI = () => {
        if (iPtr === null) return;
        iPtr = null;
        iBtn.classList.remove('pressed');
        const hold = this.blastDownAt ? performance.now() - this.blastDownAt : 0;
        this.blastDownAt = 0;
        this.actions.onRelease('blast', hold);
      };
      this.buttonResetters.push(resetI);
      iBtn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (iPtr !== null) return;
        iPtr = e.pointerId;
        iBtn.classList.add('pressed');
        try {
          iBtn.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        this.blastDownAt = performance.now();
        this.actions.onPress('blast');
      });
      const iUp = (e: PointerEvent) => {
        if (iPtr !== null && e.pointerId !== iPtr) return;
        resetI();
      };
      iBtn.addEventListener('pointerup', iUp);
      iBtn.addEventListener('pointercancel', iUp);
      iBtn.addEventListener('lostpointercapture', iUp);
    }

    const lBtn = this.root.querySelector('#mc-btn-l') as HTMLElement | null;
    if (lBtn) {
      let lPtr: number | null = null;
      const resetL = () => {
        if (lPtr === null) return;
        lPtr = null;
        lBtn.classList.remove('pressed');
        if (this.transformTimer) window.clearTimeout(this.transformTimer);
        if (this.transformDownAt && !this.transformLongFired) {
          this.actions.onTransform('next');
        }
        this.transformDownAt = 0;
      };
      this.buttonResetters.push(resetL);
      lBtn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (lPtr !== null) return;
        lPtr = e.pointerId;
        lBtn.classList.add('pressed');
        try {
          lBtn.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        this.transformDownAt = performance.now();
        this.transformLongFired = false;
        this.transformTimer = window.setTimeout(() => {
          this.transformLongFired = true;
          this.actions.onTransform('revert_all');
        }, 550);
      });
      const lUp = (e: PointerEvent) => {
        if (lPtr !== null && e.pointerId !== lPtr) return;
        resetL();
      };
      lBtn.addEventListener('pointerup', lUp);
      lBtn.addEventListener('pointercancel', lUp);
      lBtn.addEventListener('lostpointercapture', lUp);
    }
  }
}
