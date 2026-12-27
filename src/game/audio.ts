import { loadAudioSettings, saveAudioSettings } from './records';
import type { AudioSettings } from './types';

/**
 * 程序化 Web Audio 战斗音效 + 双轨动态 BGM 引擎
 * 零外部音频文件依赖，打造爽快 3D 动漫格斗音效质感：
 * 瞬移“咻”、重击爆响、气弹、蓄气嗡鸣、爆气 Sparking、光束炮、对波轰鸣、蒸馏、KO、
 * 以及常态/Sparking! 自动切换的合成器摇滚格斗 BGM 与独立音量控制。
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private sfxGain: GainNode | null = null;
  private bgmGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private chargeOsc: OscillatorNode | null = null;
  private chargeGain: GainNode | null = null;
  private beamOsc: OscillatorNode | null = null;
  private beamGain: GainNode | null = null;
  private ambientOsc: OscillatorNode | null = null;
  private ambientGain: GainNode | null = null;
  private heartbeatCooldown = 0;
  private bgmTimer = 0;
  private bgmStep = 0;
  private hitToggle = 0;
  public audioSettings: AudioSettings = loadAudioSettings();
  public muted = false;

  public unlock(): void {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.sfxGain = this.ctx.createGain();
      this.bgmGain = this.ctx.createGain();
      this.sfxGain.connect(this.ctx.destination);
      this.bgmGain.connect(this.ctx.destination);
      this.syncGainNodes();
      this.createNoiseBuffer();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  private get outNode(): AudioNode {
    return this.sfxGain ?? this.ctx!.destination;
  }

  private syncGainNodes(): void {
    if (!this.ctx || !this.sfxGain || !this.bgmGain) return;
    const now = this.ctx.currentTime;
    this.sfxGain.gain.setTargetAtTime(this.muted ? 0 : this.audioSettings.sfxVolume, now, 0.03);
    this.bgmGain.gain.setTargetAtTime(
      this.muted || !this.audioSettings.bgmEnabled ? 0 : this.audioSettings.bgmVolume * 0.42,
      now,
      0.05
    );
  }

  public setAudioSettings(patch: Partial<AudioSettings>): AudioSettings {
    this.audioSettings = {
      bgmEnabled: patch.bgmEnabled ?? this.audioSettings.bgmEnabled,
      bgmVolume: patch.bgmVolume !== undefined ? Math.min(1, Math.max(0, patch.bgmVolume)) : this.audioSettings.bgmVolume,
      sfxVolume: patch.sfxVolume !== undefined ? Math.min(1, Math.max(0, patch.sfxVolume)) : this.audioSettings.sfxVolume,
    };
    saveAudioSettings(this.audioSettings);
    this.syncGainNodes();
    return { ...this.audioSettings };
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    if (this.muted) {
      this.stopCharge();
      this.stopBeam();
      this.stopAmbient();
    }
    this.syncGainNodes();
    return this.muted;
  }

  /** 动态双轨合成器格斗 BGM（常态 142 BPM / Sparking! 爆气 164 BPM 无缝切换） */
  public updateBgm(dt: number, active: boolean, sparking: boolean): void {
    if (!active || this.muted || !this.audioSettings.bgmEnabled || this.audioSettings.bgmVolume <= 0.01) {
      this.bgmTimer = 0;
      return;
    }
    const ctx = this.ready();
    if (!ctx || !this.bgmGain) return;

    const bpm = sparking ? 164 : 142;
    const stepSec = 60 / bpm / 2; // 八分音符步进
    this.bgmTimer -= dt;
    if (this.bgmTimer > 0) return;
    this.bgmTimer = Math.max(0.06, stepSec);

    const step = this.bgmStep % 16;
    this.bgmStep += 1;
    const now = ctx.currentTime;

    // 贝斯音阶（A minor / F / G / E 张力进行，Sparking 升调至 B minor！）
    const rootShift = sparking ? 2 : 0;
    const hz = (midi: number) => 440 * Math.pow(2, (midi + rootShift - 69) / 12);
    const barIdx = Math.floor((this.bgmStep - 1) / 16) % 4;
    const bassRoots = [45, 41, 43, 40]; // A2, F2, G2, E2
    const rootMidi = bassRoots[barIdx];

    // 1) 贝斯脉冲（Sparking 全八分疾走！）
    if (sparking || step % 2 === 0 || step === 15) {
      const bOsc = ctx.createOscillator();
      const bFilt = ctx.createBiquadFilter();
      const bG = ctx.createGain();
      bOsc.type = 'sawtooth';
      bOsc.frequency.setValueAtTime(hz(rootMidi + (step % 4 === 3 ? 12 : 0)), now);
      bFilt.type = 'lowpass';
      bFilt.frequency.setValueAtTime(sparking ? 880 : 540, now);
      bG.gain.setValueAtTime(sparking ? 0.22 : 0.18, now);
      bG.gain.exponentialRampToValueAtTime(0.001, now + stepSec * 0.88);
      bOsc.connect(bFilt).connect(bG).connect(this.bgmGain);
      bOsc.start(now);
      bOsc.stop(now + stepSec);
    }

    // 2) 动感鼓组（底鼓 Kick + 军鼓/踩镲）
    if (step % 4 === 0 || (sparking && (step === 6 || step === 14))) {
      const kOsc = ctx.createOscillator();
      const kG = ctx.createGain();
      kOsc.type = 'sine';
      kOsc.frequency.setValueAtTime(140, now);
      kOsc.frequency.exponentialRampToValueAtTime(42, now + 0.09);
      kG.gain.setValueAtTime(sparking ? 0.34 : 0.26, now);
      kG.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      kOsc.connect(kG).connect(this.bgmGain);
      kOsc.start(now);
      kOsc.stop(now + 0.12);
    }
    if (this.noiseBuffer && (step === 4 || step === 12 || step % 2 === 1)) {
      const isSnare = step === 4 || step === 12;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const f = ctx.createBiquadFilter();
      f.type = isSnare ? 'bandpass' : 'highpass';
      f.frequency.setValueAtTime(isSnare ? 1900 : 6200, now);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(isSnare ? 0.14 : sparking ? 0.065 : 0.04, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + (isSnare ? 0.1 : 0.035));
      src.connect(f).connect(ng).connect(this.bgmGain);
      src.start(now);
      src.stop(now + (isSnare ? 0.11 : 0.04));
    }

    // 3) 旋律琶音主音
    const riff = sparking
      ? [0, 3, 7, 10, 12, 10, 7, 12, 15, 12, 10, 7, 10, 12, 15, 19]
      : [0, -1, 7, 3, 0, -1, 10, 7, 5, -1, 7, 3, 0, 3, 7, 10];
    const semi = riff[step];
    if (semi >= 0) {
      const lOsc = ctx.createOscillator();
      const lFilt = ctx.createBiquadFilter();
      const lG = ctx.createGain();
      lOsc.type = sparking ? 'square' : 'triangle';
      lOsc.frequency.setValueAtTime(hz(rootMidi + 24 + semi), now);
      lFilt.type = 'lowpass';
      lFilt.frequency.setValueAtTime(sparking ? 2600 : 1850, now);
      lG.gain.setValueAtTime(sparking ? 0.09 : 0.08, now);
      lG.gain.exponentialRampToValueAtTime(0.001, now + stepSec * 0.92);
      lOsc.connect(lFilt).connect(lG).connect(this.bgmGain);
      lOsc.start(now);
      lOsc.stop(now + stepSec);
    }
  }

  private createNoiseBuffer(): void {
    if (!this.ctx) return;
    const len = this.ctx.sampleRate * 1.5;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buf;
  }

  private ready(): AudioContext | null {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return null;
    return this.ctx;
  }

  /** 连接轻量立体声像与距离衰减节点（对齐 BT3 BtlCharSnd_CalcVolPan） */
  private makeSpatialOut(ctx: AudioContext, pan = 0, distScale = 1): AudioNode {
    const g = ctx.createGain();
    g.gain.value = Math.max(0.18, Math.min(1.0, distScale));
    if (typeof ctx.createStereoPanner === 'function' && Math.abs(pan) > 0.01) {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-0.9, Math.min(0.9, pan));
      g.connect(p).connect(this.outNode);
    } else {
      g.connect(this.outNode);
    }
    return g;
  }

  public playWhoosh(heavy = false, pan = 0, distScale = 1): void {
    const ctx = this.ready();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const dest = this.makeSpatialOut(ctx, pan, distScale);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(heavy ? 620 : 1280, now);
    filter.frequency.exponentialRampToValueAtTime(heavy ? 240 : 480, now + (heavy ? 0.14 : 0.075));
    filter.Q.value = heavy ? 1.2 : 1.8;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.001, now);
    ng.gain.linearRampToValueAtTime(heavy ? 0.14 : 0.08, now + 0.018);
    ng.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.15 : 0.08));
    src.connect(filter).connect(ng).connect(dest);
    src.start(now);
    src.stop(now + (heavy ? 0.16 : 0.09));
  }

  public playHit(heavy = false, pan = 0, distScale = 1): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    const dest = this.makeSpatialOut(ctx, pan, distScale);
    // 奇偶交替微调音高防止连击听觉疲劳（对齐 BT3 BtlChar_FrameMod(2)）
    this.hitToggle = 1 - this.hitToggle;
    const pitchMul = (this.hitToggle ? 1.07 : 0.94) * (0.96 + Math.random() * 0.08);

    // Punch sub thump
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = heavy ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime((heavy ? 185 : 240) * pitchMul, now);
    osc.frequency.exponentialRampToValueAtTime((heavy ? 36 : 58) * pitchMul, now + (heavy ? 0.24 : 0.1));
    g.gain.setValueAtTime(heavy ? 0.34 : 0.2, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.26 : 0.12));
    osc.connect(g).connect(dest);
    osc.start(now);
    osc.stop(now + (heavy ? 0.28 : 0.13));

    // Crisp noise slap
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime((heavy ? 950 : 1850) * pitchMul, now);
      filter.Q.value = heavy ? 0.8 : 1.5;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(heavy ? 0.3 : 0.16, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.18 : 0.07));
      src.connect(filter).connect(ng).connect(dest);
      src.start(now);
      src.stop(now + (heavy ? 0.2 : 0.08));
    }
  }

  public playGuard(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.exponentialRampToValueAtTime(160, now + 0.09);
    g.gain.setValueAtTime(0.12, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    osc.connect(g).connect(this.outNode);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  /** 气功弹拍飞 / 极限原路反弹清越音效 */
  public playDeflect(perfect = false): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = perfect ? 'sine' : 'triangle';
    osc.frequency.setValueAtTime(perfect ? 1320 : 840, now);
    osc.frequency.exponentialRampToValueAtTime(perfect ? 2280 : 1280, now + (perfect ? 0.14 : 0.08));
    g.gain.setValueAtTime(perfect ? 0.24 : 0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + (perfect ? 0.28 : 0.14));
    osc.connect(g).connect(this.outNode);
    osc.start(now);
    osc.stop(now + (perfect ? 0.3 : 0.15));

    if (perfect) {
      const sub = ctx.createOscillator();
      const sg = ctx.createGain();
      sub.type = 'triangle';
      sub.frequency.setValueAtTime(1960, now);
      sub.frequency.exponentialRampToValueAtTime(980, now + 0.22);
      sg.gain.setValueAtTime(0.16, now);
      sg.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      sub.connect(sg).connect(this.outNode);
      sub.start(now);
      sub.stop(now + 0.25);
    }
  }

  /** 破防清脆玻璃碎裂音效 */
  public playGlassShatter(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;

    // 1) 高频爆裂白噪声（碎裂瞬间）
    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(3200, now);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.36, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      src.connect(hp).connect(ng).connect(this.outNode);
      src.start(now);
      src.stop(now + 0.3);
    }

    // 2) 多路不规则晶体玻璃片叮当散落泛音
    const freqs = [2450, 3120, 3890, 4680, 5420, 6190];
    freqs.forEach((f, idx) => {
      const t0 = now + idx * 0.022 + Math.random() * 0.02;
      const dur = 0.16 + Math.random() * 0.2;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f + (Math.random() - 0.5) * 320, t0);
      osc.frequency.exponentialRampToValueAtTime(f * 0.82, t0 + dur);
      g.gain.setValueAtTime(0.11, t0);
      g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
      osc.connect(g).connect(this.outNode);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
    });

    // 3) 沉重破防低频冲击
    const thump = ctx.createOscillator();
    const tg = ctx.createGain();
    thump.type = 'sawtooth';
    thump.frequency.setValueAtTime(160, now);
    thump.frequency.exponentialRampToValueAtTime(32, now + 0.22);
    tg.gain.setValueAtTime(0.28, now);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    thump.connect(tg).connect(this.outNode);
    thump.start(now);
    thump.stop(now + 0.26);
  }

  /** 高速瞬移 "咻!" */
  public playVanish(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1800, now);
    osc.frequency.exponentialRampToValueAtTime(190, now + 0.14);
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(g).connect(this.outNode);
    osc.start(now);
    osc.stop(now + 0.17);

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'highpass';
      filter.frequency.setValueAtTime(2200, now);
      filter.frequency.exponentialRampToValueAtTime(500, now + 0.13);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.18, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      src.connect(filter).connect(ng).connect(this.outNode);
      src.start(now);
      src.stop(now + 0.15);
    }
  }

  public playDash(): void {
    const ctx = this.ready();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(320, now);
    filter.frequency.exponentialRampToValueAtTime(1400, now + 0.12);
    filter.frequency.exponentialRampToValueAtTime(420, now + 0.28);
    filter.Q.value = 1.1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    src.connect(filter).connect(g).connect(this.outNode);
    src.start(now);
    src.stop(now + 0.32);
  }

  /** 角色差异化气弹音效：Claude 清脆星鸣 / DeepSeek 水声脉冲 / GPT 紫炎低沉 */
  public playBlastForFighter(fighterId: string): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    if (fighterId === 'deepseek') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1180, now);
      osc.frequency.exponentialRampToValueAtTime(340, now + 0.12);
      g.gain.setValueAtTime(0.11, now);
    } else if (fighterId === 'dragon') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(640, now);
      osc.frequency.exponentialRampToValueAtTime(140, now + 0.14);
      g.gain.setValueAtTime(0.14, now);
    } else if (fighterId === 'gemini') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1320, now);
      osc.frequency.exponentialRampToValueAtTime(520, now + 0.1);
      g.gain.setValueAtTime(0.11, now);
    } else {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(1020, now);
      osc.frequency.exponentialRampToValueAtTime(280, now + 0.11);
      g.gain.setValueAtTime(0.1, now);
    }
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    osc.connect(g).connect(this.outNode);
    osc.start(now);
    osc.stop(now + 0.16);
  }

  /** 建筑倒塌厚重滚石低频轰鸣 */
  public playCollapse(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(92, now);
    osc.frequency.exponentialRampToValueAtTime(24, now + 0.72);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(240, now);
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.78);
    osc.connect(lp).connect(g).connect(this.outNode);
    osc.start(now);
    osc.stop(now + 0.8);

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.setValueAtTime(620, now);
      f.frequency.exponentialRampToValueAtTime(110, now + 0.75);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.22, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.8);
      src.connect(f).connect(ng).connect(this.outNode);
      src.start(now);
      src.stop(now + 0.82);
    }
  }

  /** 动态战斗氛围音（Sparking 嗡鸣 + 最后 30s 脉冲心跳） */
  public updateAmbient(dt: number, sparkingActive: boolean, lowTime: boolean): void {
    const ctx = this.ready();
    if (!ctx) return;
    if (sparkingActive) {
      if (!this.ambientOsc) {
        const osc = ctx.createOscillator();
        const lp = ctx.createBiquadFilter();
        const g = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.value = 62;
        lp.type = 'lowpass';
        lp.frequency.value = 180;
        g.gain.setValueAtTime(0.0001, ctx.currentTime);
        g.gain.linearRampToValueAtTime(0.045, ctx.currentTime + 0.25);
        osc.connect(lp).connect(g).connect(this.outNode);
        osc.start();
        this.ambientOsc = osc;
        this.ambientGain = g;
      }
    } else if (this.ambientOsc) {
      this.stopAmbient();
    }

    if (lowTime) {
      this.heartbeatCooldown -= dt;
      if (this.heartbeatCooldown <= 0) {
        this.heartbeatCooldown = 0.85;
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(112, now);
        osc.frequency.exponentialRampToValueAtTime(48, now + 0.14);
        g.gain.setValueAtTime(0.09, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
        osc.connect(g).connect(this.outNode);
        osc.start(now);
        osc.stop(now + 0.17);
      }
    } else {
      this.heartbeatCooldown = 0;
    }
  }

  public stopAmbient(): void {
    if (!this.ambientOsc || !this.ambientGain || !this.ctx) return;
    const osc = this.ambientOsc;
    const g = this.ambientGain;
    this.ambientOsc = null;
    this.ambientGain = null;
    g.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.08);
    try {
      osc.stop(this.ctx.currentTime + 0.25);
    } catch {
      // ignore
    }
  }

  public playKiBlast(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(980, now);
    osc.frequency.exponentialRampToValueAtTime(260, now + 0.11);
    g.gain.setValueAtTime(0.11, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    osc.connect(g).connect(this.outNode);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  public playSuperCharge(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc2.type = 'sine';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(620, now + 0.55);
    osc2.frequency.setValueAtTime(280, now);
    osc2.frequency.exponentialRampToValueAtTime(1240, now + 0.55);
    g.gain.setValueAtTime(0.02, now);
    g.gain.linearRampToValueAtTime(0.17, now + 0.42);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.62);
    osc.connect(g);
    osc2.connect(g);
    g.connect(this.outNode);
    osc.start(now);
    osc2.start(now);
    osc.stop(now + 0.65);
    osc2.stop(now + 0.65);
  }

  public playSparkingBurst(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(90, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.18);
    osc.frequency.exponentialRampToValueAtTime(110, now + 0.65);
    g.gain.setValueAtTime(0.28, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.7);
    osc.connect(g).connect(this.outNode);
    osc.start(now);
    osc.stop(now + 0.72);

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2400, now);
      filter.frequency.exponentialRampToValueAtTime(280, now + 0.6);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.26, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.65);
      src.connect(filter).connect(ng).connect(this.outNode);
      src.start(now);
      src.stop(now + 0.68);
    }
  }

  public startCharge(): void {
    const ctx = this.ready();
    if (!ctx || this.chargeOsc) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(105, now);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(600, now);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.09, now + 0.12);
    osc.connect(filter).connect(g).connect(this.outNode);
    osc.start(now);
    this.chargeOsc = osc;
    this.chargeGain = g;
  }

  public updateChargePitch(kiNorm: number): void {
    if (!this.chargeOsc || !this.ctx) return;
    this.chargeOsc.frequency.setTargetAtTime(105 + kiNorm * 195, this.ctx.currentTime, 0.05);
  }

  public stopCharge(): void {
    if (!this.chargeOsc || !this.chargeGain || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.chargeOsc;
    const g = this.chargeGain;
    this.chargeOsc = null;
    this.chargeGain = null;
    g.gain.setTargetAtTime(0.0001, now, 0.04);
    try {
      osc.stop(now + 0.15);
    } catch {
      // ignore
    }
  }

  public startBeam(): void {
    const ctx = this.ready();
    if (!ctx || this.beamOsc) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(128, now);
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(560, now);
    filter.Q.value = 0.7;
    g.gain.setValueAtTime(0.01, now);
    g.gain.linearRampToValueAtTime(0.22, now + 0.08);
    osc.connect(filter).connect(g).connect(this.outNode);
    osc.start(now);
    this.beamOsc = osc;
    this.beamGain = g;

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.22, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.85);
      src.connect(ng).connect(this.outNode);
      src.start(now);
      src.stop(now + 0.88);
    }
  }

  public stopBeam(): void {
    if (!this.beamOsc || !this.beamGain || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.beamOsc;
    const g = this.beamGain;
    this.beamOsc = null;
    this.beamGain = null;
    g.gain.setTargetAtTime(0.0001, now, 0.06);
    try {
      osc.stop(now + 0.22);
    } catch {
      // ignore
    }
  }

  public playExplosion(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(120, now);
    osc.frequency.exponentialRampToValueAtTime(24, now + 0.55);
    g.gain.setValueAtTime(0.4, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
    osc.connect(g).connect(this.outNode);
    osc.start(now);
    osc.stop(now + 0.62);

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1800, now);
      filter.frequency.exponentialRampToValueAtTime(160, now + 0.65);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.32, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.7);
      src.connect(filter).connect(ng).connect(this.outNode);
      src.start(now);
      src.stop(now + 0.72);
    }
  }

  public playGrabCatch(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.14);
    g.gain.setValueAtTime(0.28, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(620, now);
    osc.connect(filter).connect(g).connect(this.outNode);
    osc.start(now);
    osc.stop(now + 0.17);

    const click = ctx.createOscillator();
    const cg = ctx.createGain();
    click.type = 'square';
    click.frequency.setValueAtTime(520, now);
    click.frequency.exponentialRampToValueAtTime(240, now + 0.05);
    cg.gain.setValueAtTime(0.14, now);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    click.connect(cg).connect(this.outNode);
    click.start(now);
    click.stop(now + 0.07);
  }

  public playDistillTick(progress: number): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    const baseFreq = 320 + Math.max(0, Math.min(1, progress)) * 520;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.42, now + 0.09);
    g.gain.setValueAtTime(0.11, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    osc.connect(g).connect(this.outNode);
    osc.start(now);
    osc.stop(now + 0.12);
  }

  public playGrabSlam(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.exponentialRampToValueAtTime(30, now + 0.34);
    g.gain.setValueAtTime(0.45, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    osc.connect(g).connect(this.outNode);
    osc.start(now);
    osc.stop(now + 0.4);

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1400, now);
      filter.frequency.exponentialRampToValueAtTime(140, now + 0.36);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.32, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
      src.connect(filter).connect(ng).connect(this.outNode);
      src.start(now);
      src.stop(now + 0.42);
    }
  }

  public playUI(): void {
    const ctx = this.ready();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.exponentialRampToValueAtTime(990, now + 0.06);
    g.gain.setValueAtTime(0.1, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    osc.connect(g).connect(this.outNode);
    osc.start(now);
    osc.stop(now + 0.09);
  }
}
