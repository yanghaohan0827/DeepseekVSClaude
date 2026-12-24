import type { SkillSlot } from '../game/data/movesetTypes';
import { formatKeyCode } from '../game/keyBindings';
import type { HudSnapshot } from '../game/types';

export interface MobileControlActions {
  onMove: (forward: number, right: number) => void;
  onUp: (up: number) => void;
  onHold: (btn: 'dash' | 'charge' | 'guard', held: boolean) => void;
  onPress: (btn: 'attack' | 'heavy' | 'blast' | 'perception') => void;
  onRelease: (btn: 'heavy' | 'blast', holdMs: number) => void;
  onSkill: (slot: SkillSlot) => void;
  onTransform: (mode: 'next' | 'skip' | 'revert') => void;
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
  private heavyDownAt = 0;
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

    // 动态更新按钮上的按键文字（与自定义键位同步！）
    const kb = snap.keyBindings;
    const setBtnLabel = (id: string, actionCode: string, sub: string) => {
      const el = this.root.querySelector(id);
      if (el) el.innerHTML = `${formatKeyCode(actionCode)}<small>${sub}</small>`;
    };
    setBtnLabel('#mc-btn-j', kb.light, '轻攻');
    setBtnLabel('#mc-btn-k', kb.heavy, '重击');
    setBtnLabel('#mc-btn-i', kb.ki, '气弹');
    setBtnLabel('#mc-btn-o', kb.guard, '防/反');
    setBtnLabel('#mc-btn-l', kb.charge, '蓄气');
    setBtnLabel('#mc-btn-t', kb.transform, '变身');

    // 同步技能快捷按钮状态（仅变化时更新 DOM 避免打断点击）
    const skillChips = snap.player.skillChips.filter((c) => c.slot && c.slot !== 'transform');
    const sig = skillChips.map((c) => `${c.slot}:${c.ready ? 1 : 0}:${c.highlight ? 1 : 0}:${c.cost}`).join('|');
    if (sig !== this.lastSkillSignature) {
      this.lastSkillSignature = sig;
      const strip = this.root.querySelector('#mc-skills');
      if (strip) {
        strip.innerHTML = skillChips
          .map(
            (c) => `
            <button class="mc-skill ${c.ready ? 'ready' : ''} ${c.highlight ? 'ult' : ''}" data-slot="${c.slot}">
              <span class="mc-skill-key">${c.key}</span>
              <span class="mc-skill-name">${c.name.split('·').pop()}</span>
            </button>
          `
          )
          .join('');
        strip.querySelectorAll('.mc-skill').forEach((btn) => {
          btn.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const slot = (btn as HTMLElement).dataset.slot as SkillSlot;
            this.actions.onSkill(slot);
          });
        });
      }
    }

    // 同步变身按钮高亮
    const txChip = snap.player.skillChips.find((c) => c.slot === 'transform');
    const txBtn = this.root.querySelector('#mc-btn-t') as HTMLElement | null;
    if (txBtn && txChip) {
      txBtn.classList.toggle('ready', txChip.ready);
    }

    // 竖屏柔和提示
    const rotHint = this.root.querySelector('#mc-rotate-hint') as HTMLElement | null;
    if (rotHint) {
      rotHint.style.display = window.innerHeight > window.innerWidth * 1.15 ? 'block' : 'none';
    }
  }

  private mount(): void {
    this.root.innerHTML = `
      <div class="mc-layer">
        <div id="mc-rotate-hint" class="mc-rotate-hint" style="display:none;">建议横屏游玩，视野与搓招更舒适 ⟳</div>

        <div class="mc-left">
          <div class="mc-move-extras">
            <button class="mc-mini" id="mc-up">▲</button>
            <button class="mc-mini" id="mc-down">▼</button>
            <button class="mc-mini dash" id="mc-dash">冲</button>
          </div>
          <div class="mc-joystick" id="mc-stick">
            <div class="mc-stick-ring"></div>
            <div class="mc-stick-knob" id="mc-knob"></div>
          </div>
        </div>

        <div class="mc-right">
          <div class="mc-skills" id="mc-skills"></div>
          <div class="mc-pad">
            <button class="mc-btn mc-l" id="mc-btn-l">L<small>蓄气</small></button>
            <button class="mc-btn mc-t" id="mc-btn-t">T<small>变身</small></button>
            <button class="mc-btn mc-o" id="mc-btn-o">O<small>防/反</small></button>
            <button class="mc-btn mc-k" id="mc-btn-k">K<small>重击</small></button>
            <button class="mc-btn mc-j" id="mc-btn-j">J<small>轻攻</small></button>
            <button class="mc-btn mc-i" id="mc-btn-i">I<small>气弹</small></button>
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
    const stick = this.root.querySelector('#mc-stick') as HTMLElement | null;
    const knob = this.root.querySelector('#mc-knob') as HTMLElement | null;
    if (!stick || !knob) return;

    const maxR = 44;

    stick.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (this.stickPointerId !== null) return;
      this.stickPointerId = e.pointerId;
      stick.setPointerCapture(e.pointerId);
      const rect = stick.getBoundingClientRect();
      this.stickOrigin = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      this.updateStick(e.clientX, e.clientY, knob, maxR);
    });

    stick.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.stickPointerId) return;
      e.preventDefault();
      this.updateStick(e.clientX, e.clientY, knob, maxR);
    });

    const endStick = (e: PointerEvent) => {
      if (e.pointerId !== this.stickPointerId) return;
      this.stickPointerId = null;
      knob.style.transform = 'translate(0px, 0px)';
      this.actions.onMove(0, 0);
    };
    stick.addEventListener('pointerup', endStick);
    stick.addEventListener('pointercancel', endStick);
  }

  private updateStick(clientX: number, clientY: number, knob: HTMLElement, maxR: number): void {
    let dx = clientX - this.stickOrigin.x;
    let dy = clientY - this.stickOrigin.y;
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
    const down = (e: PointerEvent) => {
      e.preventDefault();
      el.classList.add('pressed');
      el.setPointerCapture(e.pointerId);
      onChange(true);
    };
    const up = (e: PointerEvent) => {
      e.preventDefault();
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
    this.bindHold('#mc-dash', (h) => this.actions.onHold('dash', h));
    this.bindHold('#mc-btn-l', (h) => this.actions.onHold('charge', h));
    this.bindHold('#mc-btn-o', (h) => this.actions.onHold('guard', h));

    const jBtn = this.root.querySelector('#mc-btn-j') as HTMLElement | null;
    if (jBtn) {
      jBtn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        jBtn.classList.add('pressed');
        this.actions.onPress('attack');
      });
      const jUp = () => jBtn.classList.remove('pressed');
      jBtn.addEventListener('pointerup', jUp);
      jBtn.addEventListener('pointercancel', jUp);
    }

    const kBtn = this.root.querySelector('#mc-btn-k') as HTMLElement | null;
    if (kBtn) {
      kBtn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        kBtn.classList.add('pressed');
        kBtn.setPointerCapture(e.pointerId);
        this.heavyDownAt = performance.now();
        this.actions.onPress('heavy');
      });
      const kUp = () => {
        kBtn.classList.remove('pressed');
        const hold = this.heavyDownAt ? performance.now() - this.heavyDownAt : 0;
        this.heavyDownAt = 0;
        this.actions.onRelease('heavy', hold);
      };
      kBtn.addEventListener('pointerup', kUp);
      kBtn.addEventListener('pointercancel', kUp);
    }

    const iBtn = this.root.querySelector('#mc-btn-i') as HTMLElement | null;
    if (iBtn) {
      iBtn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        iBtn.classList.add('pressed');
        iBtn.setPointerCapture(e.pointerId);
        this.blastDownAt = performance.now();
        this.actions.onPress('blast');
      });
      const iUp = () => {
        iBtn.classList.remove('pressed');
        const hold = this.blastDownAt ? performance.now() - this.blastDownAt : 0;
        this.blastDownAt = 0;
        this.actions.onRelease('blast', hold);
      };
      iBtn.addEventListener('pointerup', iUp);
      iBtn.addEventListener('pointercancel', iUp);
    }

    const tBtn = this.root.querySelector('#mc-btn-t') as HTMLElement | null;
    if (tBtn) {
      tBtn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        tBtn.classList.add('pressed');
        tBtn.setPointerCapture(e.pointerId);
        this.transformDownAt = performance.now();
        this.transformLongFired = false;
        this.transformTimer = window.setTimeout(() => {
          this.transformLongFired = true;
          this.actions.onTransform('revert');
        }, 700);
      });
      const tUp = () => {
        tBtn.classList.remove('pressed');
        if (this.transformTimer) window.clearTimeout(this.transformTimer);
        if (this.transformDownAt && !this.transformLongFired) {
          this.actions.onTransform('next');
        }
        this.transformDownAt = 0;
      };
      tBtn.addEventListener('pointerup', tUp);
      tBtn.addEventListener('pointercancel', tUp);
    }
  }
}
