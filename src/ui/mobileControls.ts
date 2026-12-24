import type { SkillSlot } from '../game/data/movesetTypes';
import { formatKeyCode } from '../game/keyBindings';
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

/**
 * 手机端 / 触屏端多点触控虚拟控制器
 * - 每个摇杆/按键使用独立 pointerId 追踪，支持同时移动 + 蓄气 + 出拳/防御
 * - 提供可一键点击的 BT3 技能快捷槽（L+O / ↑L+O / L+I / ↑L+I / ↓L+I），解决手机端多指搓键痛点
 */
export class MobileControlsView {
  private root: HTMLElement;
  private actions: MobileControlActions;
  private mounted = false;
  private active = false;
  private stickPointerId: number | null = null;
  private stickOrigin = { x: 0, y: 0 };
  private attackDownAt = 0;
  private blastDownAt = 0;
  private transformDownAt = 0;
  private transformLongFired = false;
  private transformTimer: number | undefined;
  private lastSkillSignature = '';

  constructor(root: HTMLElement, actions: MobileControlActions) {
    this.root = root;
    this.actions = actions;
  }

  private shouldShow(snap: HudSnapshot): boolean {
    if (snap.phase !== 'fight' && snap.phase !== 'clash' && snap.phase !== 'intro') {
      return false;
    }
    if (snap.mobileControlsMode === 'on') return true;
    if (snap.mobileControlsMode === 'off') return false;
    const isTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    const isNarrow = window.innerWidth <= 960;
    return isTouch || isNarrow;
  }

  public sync(snap: HudSnapshot): void {
    const show = this.shouldShow(snap);
    if (!show) {
      if (this.active) {
        this.active = false;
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

    // 实时应用自定义触控大小与透明度
    const layer = this.root.querySelector('.mc-layer') as HTMLElement | null;
    if (layer) {
      layer.style.setProperty('--mc-scale', String(snap.touchLayout.scale));
      layer.style.setProperty('--mc-opacity', String(snap.touchLayout.opacity));
    }

    // 动态更新按钮上的按键文字（与自定义 8 键 上行 U/I/O、下行 J/K/L 实时同步！）
    const kb = snap.keyBindings;
    const setBtnLabel = (id: string, actionCode: string, sub: string) => {
      const el = this.root.querySelector(id);
      if (el) el.innerHTML = `${formatKeyCode(actionCode)}<small>${sub}</small>`;
    };
    setBtnLabel('#mc-btn-u', kb.guard, '防/反');
    setBtnLabel('#mc-btn-i', kb.ki, '气弹');
    setBtnLabel('#mc-btn-o', kb.charge, '聚气');
    setBtnLabel('#mc-btn-j', kb.light, '蓄力攻');
    setBtnLabel('#mc-btn-k', kb.dash, '冲刺');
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

    // 同步技能快捷按钮状态（仅变化时更新 DOM 避免打断点击）
    const skillChips = snap.player.skillChips.filter((c) => c.slot && c.slot !== 'transform');
    const sig = skillChips.map((c) => `${c.slot}:${c.ready ? 1 : 0}:${c.highlight ? 1 : 0}:${c.cost}`).join('|');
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
            <button class="mc-btn mc-l" id="mc-btn-o">O<small>聚气</small></button>
            <button class="mc-btn mc-j" id="mc-btn-j">J<small>蓄力攻</small></button>
            <button class="mc-btn mc-k" id="mc-btn-k">K<small>冲刺</small></button>
            <button class="mc-btn mc-t" id="mc-btn-l">L<small>变身</small></button>
          </div>
        </div>
      </div>
    `;

    this.lastSkillSignature = '';
    // 禁止整个触控层触发浏览器长按菜单/复制气泡
    const layer = this.root.querySelector('.mc-layer') as HTMLElement | null;
    if (layer) {
      layer.addEventListener('contextmenu', (e) => e.preventDefault());
      layer.addEventListener('selectstart', (e) => e.preventDefault());
      layer.addEventListener('touchstart', (e) => {
        if ((e.target as HTMLElement).closest('button, .mc-joystick')) e.preventDefault();
      }, { passive: false });
    }
    this.bindJoystick();
    this.bindButtons();
  }

  private bindJoystick(): void {
    const zone = this.root.querySelector('#mc-stick-zone') as HTMLElement | null;
    const stick = this.root.querySelector('#mc-stick') as HTMLElement | null;
    const knob = this.root.querySelector('#mc-knob') as HTMLElement | null;
    if (!stick || !knob) return;

    const maxR = 44;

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
      if (reposition && zone) {
        const isRot = document.documentElement.classList.contains('force-landscape');
        const zr = zone.getBoundingClientRect();
        const sr = stick.getBoundingClientRect();
        const baseCx = sr.left + sr.width / 2;
        const baseCy = sr.top + sr.height / 2;
        const rawDx = e.clientX - baseCx;
        const rawDy = e.clientY - baseCy;
        const lx = isRot ? rawDy : rawDx;
        const ly = isRot ? -rawDx : rawDy;
        const clampX = Math.max(-42, Math.min(zr.width * 0.48, lx));
        const clampY = Math.max(-zr.height * 0.46, Math.min(28, ly));
        stick.style.transform = `translate(${clampX}px, ${clampY}px)`;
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
      this.stickPointerId = null;
      stick.classList.remove('active');
      stick.style.transform = '';
      knob.style.transform = 'translate(0px, 0px)';
      this.actions.onMove(0, 0);
    };

    // 直接拖摇杆 或 点左半屏空白区域自动跟随浮现摇杆！
    stick.addEventListener('pointerdown', (e) => startStick(e, false));
    stick.addEventListener('pointermove', moveStick);
    stick.addEventListener('pointerup', endStick);
    stick.addEventListener('pointercancel', endStick);

    if (zone) {
      zone.addEventListener('pointerdown', (e) => startStick(e, true));
      zone.addEventListener('pointermove', moveStick);
      zone.addEventListener('pointerup', endStick);
      zone.addEventListener('pointercancel', endStick);
    }
  }

  private updateStick(clientX: number, clientY: number, knob: HTMLElement, maxR: number): void {
    const rawDx = clientX - this.stickOrigin.x;
    const rawDy = clientY - this.stickOrigin.y;
    // 若 #app 被 CSS 顺时针旋转 90deg 强制横屏，将物理触控偏移逆变换回横屏逻辑坐标
    const isRotated = document.documentElement.classList.contains('force-landscape');
    let dx = isRotated ? rawDy : rawDx;
    let dy = isRotated ? -rawDx : rawDy;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR) {
      dx = (dx / dist) * maxR;
      dy = (dy / dist) * maxR;
    }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    const nx = dx / maxR;
    const ny = -dy / maxR; // 向上推为前进 +1
    const dead = 0.14;
    this.actions.onMove(Math.abs(ny) < dead ? 0 : ny, Math.abs(nx) < dead ? 0 : nx);
  }

  private bindHold(id: string, onChange: (held: boolean) => void): void {
    const el = this.root.querySelector(id) as HTMLElement | null;
    if (!el) return;
    let activeId: number | null = null;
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
      activeId = null;
      el.classList.remove('pressed');
      onChange(false);
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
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
        jPtr = null;
        jBtn.classList.remove('pressed');
        const hold = this.attackDownAt ? performance.now() - this.attackDownAt : 0;
        this.attackDownAt = 0;
        this.actions.onRelease('attack', hold);
      };
      jBtn.addEventListener('pointerup', jUp);
      jBtn.addEventListener('pointercancel', jUp);
    }

    const iBtn = this.root.querySelector('#mc-btn-i') as HTMLElement | null;
    if (iBtn) {
      let iPtr: number | null = null;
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
        iPtr = null;
        iBtn.classList.remove('pressed');
        const hold = this.blastDownAt ? performance.now() - this.blastDownAt : 0;
        this.blastDownAt = 0;
        this.actions.onRelease('blast', hold);
      };
      iBtn.addEventListener('pointerup', iUp);
      iBtn.addEventListener('pointercancel', iUp);
    }

    const lBtn = this.root.querySelector('#mc-btn-l') as HTMLElement | null;
    if (lBtn) {
      let lPtr: number | null = null;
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
        lPtr = null;
        lBtn.classList.remove('pressed');
        if (this.transformTimer) window.clearTimeout(this.transformTimer);
        if (this.transformDownAt && !this.transformLongFired) {
          this.actions.onTransform('next');
        }
        this.transformDownAt = 0;
      };
      lBtn.addEventListener('pointerup', lUp);
      lBtn.addEventListener('pointercancel', lUp);
    }
  }
}
