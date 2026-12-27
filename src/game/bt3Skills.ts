import { GPT_FORMS, isGptForm } from './data/gptMoveset';
import { castGptSpecial } from './gptSkills';
import { GEMINI_FORMS, isGeminiForm } from './data/geminiMoveset';
import { castGeminiSpecial } from './geminiSkills';
import * as THREE from 'three';
import CLAUDE_MOVESET from './data/claudeMoveset';
import type { FormId, SkillDef, SkillSlot } from './data/movesetTypes';
import type { ActiveBeam, EffectsManager } from './effects';
import type { Fighter } from './fighter';
import type { SoundEngine } from './audio';

export interface SkillRuntimeHost {
  effects: EffectsManager;
  sound: SoundEngine;
  isPlayer: (f: Fighter) => boolean;
  setBeamRef: (isPlayer: boolean, beam: ActiveBeam | null) => void;
  showBanner: (text: string, sub: string, color: string, duration?: number) => void;
  showSubtitle?: (speaker: string, text: string, color: string, duration?: number) => void;
  showKiPopup?: (amount: number) => void;
  flash: (color: string, opacity: number) => void;
  shake: (amount: number) => void;
  setHitstop: (sec: number) => void;
  schedule: (delay: number, ownerId: Fighter['profile']['id'], fn: () => void) => void;
  tryDodgeOrCounter: (attacker: Fighter, defender: Fighter, category: 'melee' | 'rush_super' | 'ki_blast' | 'beam' | 'energy_ball' | 'barrage' | 'aoe_burst', isUltimate?: boolean) => boolean;
}

/** 消耗并检查技能是否可释放 */
export function tryCastFormSkill(
  self: Fighter,
  foe: Fighter,
  slot: SkillSlot,
  host: SkillRuntimeHost
): boolean {
  const skill = self.getSkillBySlot(slot);
  if (!skill) return false;

  // 防御中允许发动的技能（如 opus 强音冲击）
  if (self.state === 'guard' && !skill.requirement.usableInGuard) return false;

  // 前置校验（全面去除技能 CD，只要有足够资源即可释放！）
  if (skill.requirement.sparkingOnly && !self.sparking) {
    if (host.isPlayer(self)) {
      host.showBanner('需要 SPARKING!', '满气长按 [O] 爆气后按 ↓+O+I', '#ffd466', 0.9);
    }
    return false;
  }
  if (skill.requirement.notWhileSparking && self.sparking) return false;

  // 扣费（BT3 对齐：非终极 Rush 技起手仅扣一半 Ki/Sparking，命中进入乱舞演出时才扣另一半！）
  const isTwoStageRush =
    skill.slot !== 'ultimate' && skill.type === 'rush_super';
  let rushPendingKi = 0;
  let rushPendingSpark = 0;
  const stockUnit = self.tokenUnit;
  if (skill.slot === 'ultimate') {
    self.sparking = false;
    self.sparkingGauge = 0;
    self.ki = skill.cost.kiAfterUse ?? 100;
    if (self.addTemperature(34) && host.isPlayer(self)) {
      host.showBanner('高温过载!', 'Temp 100% · 攻击 +15% / 承伤 +10%', '#ff6454', 1.1);
    }
  } else if (skill.cost.blastStock) {
    if (self.blastStock < skill.cost.blastStock) {
      if (host.isPlayer(self)) {
        host.showBanner(`${stockUnit}不足`, `${skill.nameZh} 需要 ${skill.cost.blastStock} ${stockUnit}`, '#80c8ff', 0.85);
      }
      return false;
    }
    self.spendBlastStock(skill.cost.blastStock);
  } else if (skill.cost.ki) {
    if (self.sparking && skill.cost.sparkingGaugeIfSparking) {
      const fullSp = skill.cost.sparkingGaugeIfSparking;
      const upFront = isTwoStageRush ? fullSp * 0.5 : fullSp;
      rushPendingSpark = isTwoStageRush ? fullSp - upFront : 0;
      self.sparkingGauge = Math.max(0, self.sparkingGauge - upFront);
      if (self.sparkingGauge <= 0) self.sparking = false;
    } else if (self.ki >= skill.cost.ki) {
      const upFront = isTwoStageRush ? Math.round(skill.cost.ki * 0.5) : skill.cost.ki;
      rushPendingKi = isTwoStageRush ? skill.cost.ki - upFront : 0;
      self.addKi(-upFront);
    } else {
      if (host.isPlayer(self)) {
        host.showBanner('Token不足', `${skill.nameZh} 需要 ${Math.round(skill.cost.ki / 100)} 格 Token`, '#ffbe55', 0.85);
      }
      return false;
    }
    if (self.addTemperature(22) && host.isPlayer(self)) {
      host.showBanner('高温过载!', 'Temp 100% · 攻击 +15% / 承伤 +10%', '#ff6454', 1.1);
    }
  }

  if (host.isPlayer(self)) host.sound.stopCharge();
  self.faceTowards(foe.pos, 1);
  self.vel.multiplyScalar(0.15);

  const colors = self.getThemeColors();
  const startupSec = skill.frames.startup / 60;
  const recoverySec = skill.frames.recovery / 60;

  if (skill.invulnFrames) {
    self.invulnTimer = Math.max(self.invulnTimer, (skill.invulnFrames[1] - skill.invulnFrames[0]) / 60);
  }
  if (skill.superArmorFrames) {
    self.superArmorTimer = Math.max(self.superArmorTimer, (skill.superArmorFrames[1] - skill.superArmorFrames[0]) / 60);
  }

  host.showBanner(
    skill.presentation.titleCard ?? skill.nameZh,
    `${self.profile.name} · ${skill.nameEn}`,
    colors.outer,
    skill.slot === 'ultimate' ? 1.5 : 1.05
  );

  if (self.isGpt || self.isGemini) {
    self.gptCastSlot = slot;
    if (skill.type === 'beam') fireBeamSkill(self, foe, skill, host);
    else if (skill.type === 'rush_super') fireRushSkill(self, foe, skill, host, rushPendingKi, rushPendingSpark);
    else if (self.isGemini) castGeminiSpecial(self, foe, skill, host);
    else castGptSpecial(self, foe, skill, host);
    return true;
  }

  // 按技能 ID / 类型精确执行
  switch (skill.id) {
    // ────────── HAIKU ──────────
    case 'HAIKU_B1_AFTERIMAGE': {
      self.state = 'skill_cast';
      self.stateTimer = startupSec + recoverySec;
      // 统一 0 阶 1 算力残影闪避规格：3 次 / 7.5s（与 DeepSeek Flash 完全对称）
      self.autoDodgeCharges = 3;
      self.autoDodgeTimer = 7.5;
      host.sound.playVanish();
      host.effects.spawnShockwaveRing(self.chestPos, '#ffbe8a', 0.5, 22, 0.35, true);
      host.effects.spawnAfterimage(self.rig.ghostGeometry, self.pos, self.yaw, '#ff9a52', 0.4);
      break;
    }

    case 'HAIKU_B1_FLASH': {
      self.state = 'skill_cast';
      self.stateTimer = startupSec + recoverySec;
      host.sound.playSuperCharge();
      host.schedule(startupSec, self.profile.id, () => {
        if (self.hp <= 0 || foe.hp <= 0 || self.state !== 'skill_cast') return;
        host.flash('#ffffff', 0.85);
        host.effects.spawnDomeBurst(self.chestPos, 12, '#ffffff', 0.4);
        host.sound.playExplosion();
        const dist = self.pos.distanceTo(foe.pos);
        const dirToFoe = foe.pos.clone().sub(self.pos).normalize();
        const facingDot = self.forward.dot(dirToFoe);
        if (dist <= 25 && facingDot > 0.35 && foe.invulnTimer <= 0) {
          foe.blindTimer = 2.5;
          if (!foe.isBusyLocked()) {
            foe.state = 'blind';
            foe.stateTimer = 0.65;
          }
          host.showBanner('致盲!', `${foe.profile.name} 视线被白闪吞没！`, '#ffffff', 1.1);
        }
      });
      break;
    }

    case 'HAIKU_B2_RAY':
    case 'SONNET_B2_LANCE':
    case 'OPUS_B2_CANNON':
    case 'FABLE_B2_PRISM': {
      fireBeamSkill(self, foe, skill, host);
      break;
    }

    case 'HAIKU_B2_RUSH':
    case 'SONNET_ULT_COUPLET':
    case 'OPUS_B2_HAMMER': {
      fireRushSkill(self, foe, skill, host, rushPendingKi, rushPendingSpark);
      break;
    }

    case 'HAIKU_ULT_COMETS': {
      self.state = 'ult_charge';
      self.stateTimer = startupSec + 1.4;
      self.pos.y = Math.min(18, self.pos.y + 4.5);
      host.sound.playSuperCharge();
      host.flash('#ffd8a8', 0.5);
      // 三波 5 - 7 - 5 追踪彗星
      const waves = [
        { delay: 0.42, count: 5, dmg: 12, color: '#ffb7d5', label: '五' },
        { delay: 0.92, count: 7, dmg: 14, color: '#ff8a3d', label: '七' },
        { delay: 1.45, count: 5, dmg: 22.4, color: '#ffffff', label: '五' },
      ];
      for (const w of waves) {
        host.schedule(w.delay, self.profile.id, () => {
          if (self.hp <= 0 || foe.hp <= 0) return;
          host.showBanner(w.label, '季语·十七流星', w.color, 0.55);
          host.sound.playKiBlast();
          for (let i = 0; i < w.count; i++) {
            const ang = ((i - (w.count - 1) * 0.5) / Math.max(1, w.count)) * 1.1;
            const dir = foe.chestPos.clone().sub(self.chestPos).normalize();
            dir.x += Math.sin(ang) * 0.22;
            dir.y += 0.14 + (i % 2) * 0.06;
            dir.normalize();
            const origin = self.chestPos.clone().add(new THREE.Vector3(Math.sin(ang) * 1.4, 1.0, Math.cos(ang) * 0.5));
            host.effects.spawnKiBlast(self.profile.id, origin, dir, w.color, '#ffffff', w.dmg, {
              speed: 58,
              radius: 0.92,
              life: 3.2,
              homingDegPerSec: 135,
              causesHitstun: true,
              perceptionDeflectable: false,
              chipRatio: 0.3,
              isSkill: true,
            });
          }
        });
      }
      break;
    }

    // ────────── SONNET ──────────
    case 'SONNET_B1_SENSE': {
      self.state = 'skill_cast';
      self.stateTimer = startupSec + 0.22;
      self.counterType = 'sonnet_sense';
      self.counterTimer = 1.6;
      host.sound.playUI();
      host.effects.spawnShockwaveRing(self.chestPos, '#ffc93c', 0.4, 18, 0.4, true);
      break;
    }

    case 'SONNET_B1_VOLTA': {
      self.state = 'skill_cast';
      self.stateTimer = startupSec + recoverySec;
      host.sound.playSparkingBurst();
      host.schedule(startupSec, self.profile.id, () => {
        if (self.hp <= 0 || foe.hp <= 0 || self.state !== 'skill_cast') return;
        self.ki = self.maxKi;
        self.sparking = true;
        self.sparkingGauge = 100;
        host.flash('#fff6d2', 0.65);
        host.shake(0.8);
        host.effects.spawnDomeBurst(self.pos, 6, '#ffc93c', 0.45);
        host.effects.spawnShockwaveRing(self.pos, '#fff6d2', 0.8, 38, 0.5);
        if (self.pos.distanceTo(foe.pos) <= 5.5) {
          const push = foe.pos.clone().sub(self.pos).setY(0).normalize().multiplyScalar(20).add(new THREE.Vector3(0, 5, 0));
          const res = foe.takeDamage(10, 0.4, push, { isHeavyOrSkill: true, isSkill: true });
          self.registerHitDealt(res.dealt, 'skill');
        }
      });
      break;
    }

    case 'SONNET_B2_VOLLEY': {
      self.state = 'skill_cast';
      self.stateTimer = startupSec + 0.95;
      host.sound.playSuperCharge();
      for (let i = 0; i < 12; i++) {
        host.schedule(startupSec + i * 0.06, self.profile.id, () => {
          if (self.hp <= 0 || foe.hp <= 0) return;
          const isA = i % 2 === 0;
          const right = new THREE.Vector3(Math.cos(self.yaw), 0, -Math.sin(self.yaw));
          const origin = self.chestPos.clone().addScaledVector(right, isA ? 0.9 : -0.9).addScaledVector(self.forward, 0.9);
          const dir = foe.chestPos.clone().sub(origin).normalize().addScaledVector(right, isA ? 0.16 : -0.16).normalize();
          host.effects.spawnKiBlast(self.profile.id, origin, dir, isA ? '#ffc93c' : '#fff6d2', '#ffffff', 10, {
            speed: 62,
            radius: 0.72,
            life: 2.8,
            homingDegPerSec: 125,
            causesHitstun: false,
            perceptionDeflectable: false,
            chipRatio: 0.25,
            isSkill: true,
          });
          host.sound.playKiBlast();
        });
      }
      // 终结「对句」大弹
      host.schedule(startupSec + 0.78, self.profile.id, () => {
        const dir = foe.chestPos.clone().sub(self.chestPos).normalize();
        host.effects.spawnKiBlast(self.profile.id, self.chestPos.clone().addScaledVector(dir, 1.3), dir, '#ffc93c', '#ffffff', 34, {
          speed: 66,
          radius: 1.25,
          life: 3.0,
          homingDegPerSec: 150,
          causesHitstun: true,
          perceptionDeflectable: false,
          chipRatio: 0.3,
          isSkill: true,
        });
        host.sound.playHit(true);
      });
      break;
    }

    // ────────── OPUS ──────────
    case 'OPUS_B1_ARMOR': {
      self.state = 'skill_cast';
      self.stateTimer = startupSec + recoverySec;
      self.armorBuffTimer = 10.0;
      host.sound.playSparkingBurst();
      host.shake(0.55);
      host.effects.spawnShockwaveRing(self.pos, '#d8361f', 0.8, 30, 0.45);
      host.effects.spawnDomeBurst(self.chestPos, 4.2, '#ffbe3b', 0.35);
      break;
    }

    case 'OPUS_B1_WAVE': {
      self.state = 'skill_cast';
      self.stateTimer = startupSec + recoverySec;
      self.invulnTimer = Math.max(self.invulnTimer, 0.4);
      host.schedule(startupSec, self.profile.id, () => {
        if (self.hp <= 0 || foe.hp <= 0 || self.state !== 'skill_cast') return;
        host.sound.playExplosion();
        host.shake(0.68);
        host.flash('#ff8a62', 0.38);
        host.effects.spawnDomeBurst(self.chestPos, 7.5, '#d8361f', 0.42);
        host.effects.spawnShockwaveRing(self.pos, '#ffbe3b', 0.8, 36, 0.4);
        if (self.pos.distanceTo(foe.pos) <= 7.5) {
          const push = foe.pos.clone().sub(self.pos).setY(0).normalize().multiplyScalar(28).add(new THREE.Vector3(0, 6, 0));
          const res = foe.takeDamage(45 * self.getProration(true), 0.55, push, { guardable: false, isHeavyOrSkill: true, isSkill: true });
          self.registerHitDealt(res.dealt, 'skill');
        }
      });
      break;
    }

    case 'OPUS_ULT_CORE': {
      self.state = 'ult_charge';
      self.stateTimer = 1.15;
      self.pos.y = Math.min(18, self.pos.y + 3.0);
      host.sound.playSuperCharge();
      host.flash('#ffbe3b', 0.45);
      host.effects.spawnDomeBurst(self.pos.clone().add(new THREE.Vector3(0, 5.5, 0)), 4.2, '#ffbe3b', 0.9);
      host.schedule(0.95, self.profile.id, () => {
        if (self.hp <= 0 || foe.hp <= 0 || self.state !== 'ult_charge') return;
        const origin = self.pos.clone().add(new THREE.Vector3(0, 5.2, 0));
        const dir = foe.chestPos.clone().sub(origin).normalize();
        host.effects.spawnKiBlast(self.profile.id, origin, dir, '#d8361f', '#fff3c4', 475 * self.getProration(true), {
          speed: 29,
          radius: 4.5,
          life: 5.5,
          homingDegPerSec: 32,
          pierce: true,
          causesHitstun: true,
          perceptionDeflectable: false,
          isEnergyBall: true,
          clashPower: 1.2,
          chipRatio: 0.4,
          isSkill: true,
        });
        host.sound.playExplosion();
        host.shake(0.85);
        host.effects.setSpeedLines(1.0, '#ffbe3b');
      });
      break;
    }

    // ────────── FABLE ──────────
    case 'FABLE_B1_TIMESTOP': {
      self.state = 'skill_cast';
      self.stateTimer = startupSec + recoverySec;
      host.schedule(startupSec, self.profile.id, () => {
        if (self.hp <= 0 || foe.hp <= 0 || self.state !== 'skill_cast') return;
        host.sound.playSparkingBurst();
        host.flash('#e0d8ff', 0.55);
        host.effects.spawnShockwaveRing(self.pos, '#b9a8ff', 0.8, 45, 0.6);
        if (self.pos.distanceTo(foe.pos) <= 18 && foe.invulnTimer <= 0) {
          foe.timeStopTimer = 1.8;
          foe.timeStopDamageTaken = 0;
          foe.state = 'time_stopped';
          foe.stateTimer = 1.8;
          foe.vel.set(0, 0, 0);
          host.showBanner('时间停止!', '从前有座山 · 1.8s', '#b9a8ff', 1.3);
        }
      });
      break;
    }

    case 'FABLE_B1_RETCON': {
      self.state = 'skill_cast';
      self.stateTimer = startupSec + 0.35;
      self.counterType = 'fable_retcon';
      self.counterTimer = 0.8;
      host.sound.playUI();
      host.effects.spawnShockwaveRing(self.chestPos, '#9ff3ff', 0.5, 20, 0.35, true);
      break;
    }

    case 'FABLE_B2_CAGE': {
      self.state = 'skill_cast';
      self.stateTimer = startupSec + recoverySec;
      const center = foe.pos.clone();
      host.sound.playSuperCharge();
      // 7 星预警环
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        const p = center.clone().add(new THREE.Vector3(Math.cos(a) * 5.2, 0.3, Math.sin(a) * 5.2));
        host.effects.spawnShockwaveRing(p, '#b9a8ff', 0.3, 6, 0.65);
      }
      host.effects.spawnShockwaveRing(center, '#9ff3ff', 5.2, 1.5, 0.65);

      // 0.6s 后向内坍缩 8 段浮空
      host.schedule(0.6, self.profile.id, () => {
        if (self.hp <= 0 || foe.hp <= 0) return;
        host.sound.playExplosion();
        host.effects.spawnDomeBurst(center.clone().add(new THREE.Vector3(0, 1.2, 0)), 6.0, '#b9a8ff', 0.45);
        host.effects.spawnLightPillar(center, 2.8, '#b9a8ff', '#ffffff', 0.5);
        if (foe.pos.distanceTo(center) <= 6.2) {
          if (!host.tryDodgeOrCounter(self, foe, 'aoe_burst')) {
            const dmg = 180 * self.getProration(true);
            const launch = new THREE.Vector3(0, 14, 0);
            const res = foe.takeDamage(dmg, 0.85, launch, { chipRatio: 0.3, isHeavyOrSkill: true, isSkill: true });
            self.registerHitDealt(res.dealt, 'skill');
            host.shake(0.55);
          }
        }
      });
      break;
    }

    case 'FABLE_ULT_ENDING': {
      self.state = 'ult_charge';
      self.stateTimer = 2.6;
      self.pos.y = Math.min(18, self.pos.y + 6.0);
      host.sound.playSparkingBurst();
      host.flash('#d8ccff', 0.6);

      // 24 道书页光柱轰炸
      for (let i = 0; i < 24; i++) {
        host.schedule(0.45 + i * 0.065, self.profile.id, () => {
          if (self.hp <= 0 || foe.hp <= 0) return;
          const track = i % 5 < 3;
          const basePos = track ? foe.pos.clone() : new THREE.Vector3((Math.random() - 0.5) * 26, 0, (Math.random() - 0.5) * 26);
          const offset = new THREE.Vector3((Math.random() - 0.5) * 4.5, 0, (Math.random() - 0.5) * 4.5);
          const p = basePos.add(offset);
          host.effects.spawnLightPillar(p, 1.15, i % 2 === 0 ? '#b9a8ff' : '#9ff3ff', '#ffffff', 0.38);
          if (i % 3 === 0) host.sound.playKiBlast();
          if (Math.hypot(foe.pos.x - p.x, foe.pos.z - p.z) <= 2.4) {
            const res = foe.takeDamage(8 * self.getProration(true), 0.16, null, { chipRatio: 0.25, isHeavyOrSkill: true, isSkill: true });
            self.registerHitDealt(res.dealt, 'skill');
          }
        });
      }

      // 1.4s 在对手脚下生成终幕预警圈，2.5s 不可防终幕光柱 180 伤！
      let finalCenter = foe.pos.clone();
      host.schedule(1.4, self.profile.id, () => {
        if (self.hp <= 0 || foe.hp <= 0) return;
        finalCenter = foe.pos.clone();
        host.effects.spawnShockwaveRing(finalCenter, '#ff77bb', 5.8, 0.5, 1.15);
        host.showBanner('终幕预警!', '走出光圈躲避不可防终结！', '#b9a8ff', 1.0);
      });
      host.schedule(2.5, self.profile.id, () => {
        if (self.hp <= 0 || foe.hp <= 0) return;
        host.effects.spawnLightPillar(finalCenter, 6.0, '#b9a8ff', '#ffffff', 0.85);
        host.effects.spawnDomeBurst(finalCenter, 9.5, '#9ff3ff', 0.6);
        host.sound.playExplosion();
        host.flash('#ffffff', 0.72);
        host.shake(1.0);
        host.showBanner('— Fin —', '群星写就的结局', '#d8ccff', 1.3);
        if (Math.hypot(foe.pos.x - finalCenter.x, foe.pos.z - finalCenter.z) <= 6.0) {
          if (!host.tryDodgeOrCounter(self, foe, 'aoe_burst', true)) {
            const knock = foe.pos.clone().sub(self.pos).setY(0).normalize().multiplyScalar(32).add(new THREE.Vector3(0, 10, 0));
            const res = foe.takeDamage(180 * self.getProration(true), 1.1, knock, { guardable: false, isHeavyOrSkill: true, isSkill: true });
            self.registerHitDealt(res.dealt, 'skill');
          }
        }
      });
      break;
    }
  }

  return true;
}

function fireBeamSkill(self: Fighter, foe: Fighter, skill: SkillDef, host: SkillRuntimeHost): void {
  const colors = self.getThemeColors();
  const startupSec = skill.frames.startup / 60;
  const isPlayer = host.isPlayer(self);
  const isUlt = skill.slot === 'ultimate';
  self.state = isUlt ? 'ult_charge' : 'super_charge';
  self.stateTimer = startupSec;
  self.pendingBeamIsUlt = isUlt;
  host.sound.playSuperCharge();
  host.effects.spawnShockwaveRing(self.chestPos, colors.outer, 0.5, 22, 0.4, true);

  host.schedule(startupSec, self.profile.id, () => {
    if (self.hp <= 0 || foe.hp <= 0) return;
    if (self.state !== 'super_charge' && self.state !== 'ult_charge') return;
    self.state = isUlt ? 'ult_fire' : 'super_fire';
    const fireDur = (self.isGpt || self.isGemini) ? skill.frames.active / 60 : skill.id === 'HAIKU_B2_RAY' ? 1.1 : skill.id === 'OPUS_B2_CANNON' ? 1.65 : 1.35;
    self.stateTimer = fireDur;
    const dir = foe.chestPos.clone().sub(self.chestPos).normalize();
    const origin = self.chestPos.clone().addScaledVector(dir, 1.3);
    const totalDmg = (skill.hit?.totalDamage ?? 180) * self.getProration(true);
    const width = self.isGpt
      ? (isUlt ? 2.1 : 0.72 + self.getFormTier() * 0.18)
      : self.isGemini
        ? (isUlt ? 2.02 : 0.68 + self.getFormTier() * 0.16)
        : skill.id === 'HAIKU_B2_RAY' ? 1.12 : skill.id === 'OPUS_B2_CANNON' ? 1.95 : 1.32;
    // 发射前先清理可能残留的旧光束引用，防止异常重叠留存
    if (self.activeBeamRef) {
      host.effects.removeBeam(self.activeBeamRef as ActiveBeam);
      self.activeBeamRef = null;
      host.setBeamRef(isPlayer, null);
    }
    const beam = host.effects.spawnBeam(self.profile.id, origin, dir, colors.core, colors.outer, isUlt, {
      width,
      damagePerSec: totalDmg / Math.max(0.6, fireDur * 0.75),
      clashPower: skill.beamClash.clashPower ?? 1.0,
      mashEfficiency: skill.beamClash.mashEfficiency ?? 1.0,
      life: fireDur,
    });
    self.activeBeamRef = beam;
    host.setBeamRef(isPlayer, beam);
    host.sound.startBeam();
    host.effects.spawnShockwaveRing(origin, colors.outer, 0.9, 32, 0.45, true);
    host.effects.setSpeedLines(0.95, colors.core);
    host.flash(colors.core, 0.4);
    host.shake(skill.id === 'OPUS_B2_CANNON' ? 0.7 : 0.45);

    // FABLE 寓意折光：额外发射左右两道折射副束（拼波期间照常命中对手！）
    if (skill.id === 'FABLE_B2_PRISM') {
      const right = new THREE.Vector3(-dir.z, 0, dir.x).normalize();
      for (const sgn of [-1, 1]) {
        host.schedule(0.28, self.profile.id, () => {
          if (self.hp <= 0 || foe.hp <= 0) return;
          const sideOrigin = self.chestPos.clone().addScaledVector(right, sgn * 4.5).addScaledVector(dir, 3.0);
          const sideDir = foe.chestPos.clone().sub(sideOrigin).normalize();
          host.effects.spawnKiBlast(self.profile.id, sideOrigin, sideDir, '#9ff3ff', '#ffffff', 30 * self.getProration(true), {
            speed: 62,
            radius: 0.9,
            life: 1.8,
            homingDegPerSec: 65,
            pierce: true,
            causesHitstun: true,
            perceptionDeflectable: false,
            isSkill: true,
          });
        });
      }
    }
  });
}

function fireRushSkill(
  self: Fighter,
  foe: Fighter,
  skill: SkillDef,
  host: SkillRuntimeHost,
  pendingKiCost = 0,
  pendingSparkCost = 0
): void {
  const colors = self.getThemeColors();
  const startupSec = skill.frames.startup / 60;
  const guardCrush = skill.hit?.tags.includes('guard_crush') ?? false;
  const totalHits = (self.isGpt || self.isGemini) ? skill.hit!.hits : skill.id === 'OPUS_B2_HAMMER' ? 6 : skill.id === 'SONNET_ULT_COUPLET' ? 10 : 8;
  const totalDmg = (skill.hit?.totalDamage ?? 165) * self.getProration(true);

  // BT3 BtlAct_SuperRushDashHandler：起手前摇给对手施加短暂冻帧特写，飞行期非全程无敌（可被反制或对拼！）
  if (foe.state !== 'ko' && foe.state !== 'transform') {
    foe.freezeTimer = Math.max(foe.freezeTimer, 0.18);
  }
  self.state = 'rush_cinematic';
  self.stateTimer = 1.45;
  self.activeRush = {
    skillId: skill.id,
    elapsed: 0,
    maxDuration: Math.max(1.18, startupSec + 0.96),
    speed: self.isGpt
      ? 62 + self.getFormTier() * 2
      : self.isGemini
        ? 60 + self.getFormTier() * 1.8
        : skill.id === 'SONNET_ULT_COUPLET' ? 68 : skill.id === 'HAIKU_B2_RUSH' ? 64 : 60,
    hitRadius: 3.8,
    isUlt: skill.slot === 'ultimate',
    guardCrush,
    totalHits,
    totalDmg,
    isDeepSeek: false,
    colorCore: colors.core,
    colorOuter: colors.outer,
    recoverySec: skill.frames.recovery / 60,
    vanishChaseAfter: false, // BT3 乱舞演出结束后不白送追击窗
    isSonnetUlt: skill.id === 'SONNET_ULT_COUPLET',
    isOpusHammer: skill.id === 'OPUS_B2_HAMMER',
    pendingKiCost,
    pendingSparkCost,
  };
  self.faceTowards(foe.pos, 1);
  host.sound.playVanish();
  host.effects.setSpeedLines(0.95, colors.core);
}

/** 触发变身演出（54f 无敌 + 第 40f 冲击波 + 支持逐阶降阶或一键解除变身！） */
export function startTransformation(
  self: Fighter,
  foe: Fighter,
  mode: 'next' | 'skip' | 'revert' | 'revert_all',
  host: SkillRuntimeHost
): boolean {
  const check = self.canTransform(mode);
  if (!check.ok || !check.target) {
    if (host.isPlayer(self) && check.reason && mode !== 'revert' && mode !== 'revert_all') {
      host.showBanner('无法变身', check.reason, '#ffd466', 0.9);
    }
    return false;
  }

  const targetForm = check.target;
  const isRevert = mode === 'revert' || mode === 'revert_all';
  if (!isRevert && check.cost > 0) {
    self.spendBlastStock(check.cost);
  }

  if (host.isPlayer(self)) host.sound.stopCharge();
  const dur = isRevert ? 0.5 : 0.9; // 30f 降阶 / 54f 升阶
  self.state = 'transform';
  self.stateTimer = dur;
  self.invulnTimer = dur;
  self.vel.set(0, 0, 0);
  // BT3 BtlAct_TransformA：变身演出期间冻结对手（不可白打或白蓄气！）
  if (foe.state !== 'ko' && foe.state !== 'transform') {
    foe.freezeTimer = Math.max(foe.freezeTimer, dur);
  }
  self.pendingTransformTarget = targetForm;
  self.pendingTransformIsRevert = isRevert;
  self.transformShockwaveDone = false;

  const formDef = isGptForm(targetForm)
    ? GPT_FORMS[targetForm]
    : isGeminiForm(targetForm)
      ? GEMINI_FORMS[targetForm]
      : CLAUDE_MOVESET.forms[targetForm as FormId];
  host.sound.playSuperCharge();
  host.showBanner(
    isRevert ? (mode === 'revert_all' ? `解除变身 → ${formDef.nameZh}` : `降阶 → ${formDef.nameZh}`) : `TRANSFORM! ${formDef.id.toUpperCase()}`,
    isRevert ? (formDef.tier ? '降阶 · 降低算力消耗' : '恢复常态 · 算力停止消耗') : `${formDef.nameZh} · ${formDef.archetype}`,
    formDef.visual.aura.outer,
    1.4
  );

  // 第 22f 切换外观（取消主动退变白嫖大量 Token，对齐 BT3）
  host.schedule(isRevert ? 0.25 : 0.36, self.profile.id, () => {
    if (self.state !== 'transform' || !self.pendingTransformTarget) return;
    self.setForm(self.pendingTransformTarget);
    if (isRevert) {
      self.transformCooldown = 2.0;
    } else {
      self.addKi(40);
    }
    host.flash(formDef.visual.aura.core, 0.55);
    host.sound.playSparkingBurst();
  });

  // 第 40f 震飞冲击波（BT3 BtlActChange_PushBack：纯推开 + 清弹，无不可防伤害！）
  if (!isRevert) {
    host.schedule(0.66, self.profile.id, () => {
      if (self.state !== 'transform') return;
      const radius = formDef.tier === 3 ? 8 : formDef.tier === 2 ? 7 : 6;
      host.effects.spawnDomeBurst(self.chestPos, radius, formDef.visual.aura.outer, 0.45);
      host.effects.spawnShockwaveRing(self.pos, formDef.visual.aura.core, 0.8, 38, 0.48);
      host.shake(0.75);

      // 清除范围内对手飞行物
      for (let i = host.effects.projectiles.length - 1; i >= 0; i--) {
        const p = host.effects.projectiles[i];
        if (p.owner !== self.profile.id && p.pos.distanceTo(self.chestPos) <= radius + 2) {
          host.effects.removeProjectile(i);
        }
      }

      if (self.pos.distanceTo(foe.pos) <= radius && foe.state !== 'ko') {
        const push = foe.pos.clone().sub(self.pos).setY(0);
        if (push.lengthSq() < 0.01) push.set(0, 0, 1);
        push.normalize().multiplyScalar(22).add(new THREE.Vector3(0, 5.5, 0));
        foe.vel.copy(push);
      }
    });
  }

  return true;
}
