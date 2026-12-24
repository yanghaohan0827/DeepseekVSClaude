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
export function tryCastClaudeSkill(
  self: Fighter,
  foe: Fighter,
  slot: SkillSlot,
  host: SkillRuntimeHost
): boolean {
  const skill = self.getSkillBySlot(slot);
  if (!skill) return false;

  // 防御中允许发动的技能（如 opus 强音冲击）
  if (self.state === 'guard' && !skill.requirement.usableInGuard) return false;

  // 前置校验
  const cd = self.skillCooldowns[skill.id] ?? 0;
  if (cd > 0) return false;
  if (skill.requirement.sparkingOnly && !self.sparking) {
    if (host.isPlayer(self)) {
      host.showBanner('需要 SPARKING!', '满气长按 [L] 爆气后按 ↓+L+I', '#ffd466', 0.9);
    }
    return false;
  }
  if (skill.requirement.notWhileSparking && self.sparking) return false;

  // 扣费
  if (skill.slot === 'ultimate') {
    self.sparking = false;
    self.sparkingGauge = 0;
    self.ki = skill.cost.kiAfterUse ?? 100;
  } else if (skill.cost.blastStock) {
    if (self.blastStock < skill.cost.blastStock) {
      if (host.isPlayer(self)) {
        host.showBanner('气珠不足', `${skill.nameZh} 需要 ${skill.cost.blastStock} 颗气珠`, '#80c8ff', 0.85);
      }
      return false;
    }
    self.spendBlastStock(skill.cost.blastStock);
  } else if (skill.cost.ki) {
    if (self.sparking && skill.cost.sparkingGaugeIfSparking) {
      self.sparkingGauge = Math.max(0, self.sparkingGauge - skill.cost.sparkingGaugeIfSparking);
      if (self.sparkingGauge <= 0) self.sparking = false;
    } else if (self.ki >= skill.cost.ki) {
      self.addKi(-skill.cost.ki);
    } else {
      if (host.isPlayer(self)) {
        host.showBanner('气力不足', `${skill.nameZh} 需要 ${Math.round(skill.cost.ki / 100)} 格气`, '#ffbe55', 0.85);
      }
      return false;
    }
  }

  if (skill.requirement.internalCooldownMs) {
    self.skillCooldowns[skill.id] = skill.requirement.internalCooldownMs / 1000;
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

  // 按技能 ID / 类型精确执行
  switch (skill.id) {
    // ────────── HAIKU ──────────
    case 'HAIKU_B1_AFTERIMAGE': {
      self.state = 'skill_cast';
      self.stateTimer = startupSec + recoverySec;
      self.autoDodgeCharges = 5;
      self.autoDodgeTimer = 10.0;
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
      fireRushSkill(self, foe, skill, host);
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
          host.showBanner(w.label, '季语·十七流星', w.color, 0.55);
          host.sound.playKiBlast();
          for (let i = 0; i < w.count; i++) {
            const ang = ((i - (w.count - 1) * 0.5) / Math.max(1, w.count)) * 1.4;
            const dir = foe.chestPos.clone().sub(self.chestPos).normalize();
            dir.x += Math.sin(ang) * 0.45;
            dir.y += 0.25 + (i % 2) * 0.12;
            dir.normalize();
            const origin = self.chestPos.clone().add(new THREE.Vector3(Math.sin(ang) * 1.6, 1.2, Math.cos(ang) * 0.6));
            host.effects.spawnKiBlast(self.profile.id, origin, dir, w.color, '#ffffff', w.dmg, {
              speed: 44,
              radius: 0.72,
              life: 3.0,
              homingDegPerSec: 140,
              causesHitstun: true,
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
          const isA = i % 2 === 0;
          const right = new THREE.Vector3(Math.cos(self.yaw), 0, -Math.sin(self.yaw));
          const origin = self.chestPos.clone().addScaledVector(right, isA ? 0.9 : -0.9).addScaledVector(self.forward, 0.9);
          const dir = foe.chestPos.clone().sub(origin).normalize().addScaledVector(right, isA ? 0.35 : -0.35).normalize();
          host.effects.spawnKiBlast(self.profile.id, origin, dir, isA ? '#ffc93c' : '#fff6d2', '#ffffff', 10, {
            speed: 52,
            radius: 0.55,
            life: 2.5,
            homingDegPerSec: 120,
            causesHitstun: false,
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
          speed: 58,
          radius: 1.15,
          life: 2.8,
          homingDegPerSec: 95,
          causesHitstun: true,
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
        const origin = self.pos.clone().add(new THREE.Vector3(0, 5.2, 0));
        const dir = foe.chestPos.clone().sub(origin).normalize();
        host.effects.spawnKiBlast(self.profile.id, origin, dir, '#d8361f', '#fff3c4', 420 * self.getProration(true), {
          speed: 22,
          radius: 4.5,
          life: 5.0,
          homingDegPerSec: 25,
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
        finalCenter = foe.pos.clone();
        host.effects.spawnShockwaveRing(finalCenter, '#ff77bb', 5.8, 0.5, 1.15);
        host.showBanner('终幕预警!', '走出光圈躲避不可防终结！', '#b9a8ff', 1.0);
      });
      host.schedule(2.5, self.profile.id, () => {
        host.effects.spawnLightPillar(finalCenter, 6.0, '#b9a8ff', '#ffffff', 0.85);
        host.effects.spawnDomeBurst(finalCenter, 9.5, '#9ff3ff', 0.6);
        host.sound.playExplosion();
        host.flash('#ffffff', 0.72);
        host.shake(1.0);
        host.showBanner('— Fin —', '群星写就的结局', '#d8ccff', 1.3);
        if (Math.hypot(foe.pos.x - finalCenter.x, foe.pos.z - finalCenter.z) <= 6.0) {
          const knock = foe.pos.clone().sub(self.pos).setY(0).normalize().multiplyScalar(32).add(new THREE.Vector3(0, 10, 0));
          const res = foe.takeDamage(180 * self.getProration(true), 1.1, knock, { guardable: false, isHeavyOrSkill: true, isSkill: true });
          self.registerHitDealt(res.dealt, 'skill');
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
    if (self.state !== 'super_charge' && self.state !== 'ult_charge') return;
    self.state = isUlt ? 'ult_fire' : 'super_fire';
    const fireDur = skill.id === 'HAIKU_B2_RAY' ? 1.1 : skill.id === 'OPUS_B2_CANNON' ? 1.65 : 1.35;
    self.stateTimer = fireDur;
    const dir = foe.chestPos.clone().sub(self.chestPos).normalize();
    const origin = self.chestPos.clone().addScaledVector(dir, 1.3);
    const totalDmg = (skill.hit?.totalDamage ?? 180) * self.getProration(true);
    const width = skill.id === 'HAIKU_B2_RAY' ? 0.58 : skill.id === 'OPUS_B2_CANNON' ? 1.65 : 1.05;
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
          const sideOrigin = self.chestPos.clone().addScaledVector(right, sgn * 4.5).addScaledVector(dir, 3.0);
          const sideDir = foe.chestPos.clone().sub(sideOrigin).normalize();
          host.effects.spawnKiBlast(self.profile.id, sideOrigin, sideDir, '#9ff3ff', '#ffffff', 30 * self.getProration(true), {
            speed: 62,
            radius: 0.9,
            life: 1.8,
            homingDegPerSec: 120,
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

function fireRushSkill(self: Fighter, foe: Fighter, skill: SkillDef, host: SkillRuntimeHost): void {
  const colors = self.getThemeColors();
  const startupSec = skill.frames.startup / 60;
  const maxDist = skill.id === 'SONNET_ULT_COUPLET' ? 18 : skill.id === 'HAIKU_B2_RUSH' ? 14 : 12;
  const guardCrush = skill.hit?.tags.includes('guard_crush') ?? false;

  self.state = 'rush_cinematic';
  self.stateTimer = startupSec + 0.35;
  host.sound.playVanish();
  host.effects.setSpeedLines(0.95, colors.core);

  // 高速突进逼近目标
  const toFoe = foe.pos.clone().sub(self.pos);
  const dist = toFoe.length();
  const stepDir = dist > 0.01 ? toFoe.clone().normalize() : self.forward.clone();
  const dashDist = Math.min(Math.max(0, dist - 2.0), maxDist);
  self.vel.copy(stepDir.multiplyScalar(dashDist / Math.max(0.12, startupSec + 0.08)));

  host.schedule(startupSec + 0.08, self.profile.id, () => {
    self.vel.set(0, 0, 0);
    if (self.pos.distanceTo(foe.pos) > 4.8) {
      // 未命中，进入后摇
      self.state = 'skill_cast';
      self.stateTimer = skill.frames.recovery / 60;
      return;
    }

    if (host.tryDodgeOrCounter(self, foe, 'rush_super', skill.slot === 'ultimate')) {
      self.state = 'idle';
      return;
    }

    // 首击防住且非破防 -> 中断
    if (foe.state === 'guard' && !guardCrush) {
      host.sound.playGuard();
      host.effects.spawnShockwaveRing(foe.chestPos, '#fff5cc', 0.5, 18, 0.25, true);
      self.state = 'skill_cast';
      self.stateTimer = skill.frames.recovery / 60;
      return;
    }

    // 终章重锤破防分支：防御时打破防御 40 伤但不进演出
    if (foe.state === 'guard' && guardCrush) {
      const res = foe.takeDamage(40, 0.8, null, { guardCrush: true, isHeavyOrSkill: true, isSkill: true });
      self.registerHitDealt(res.dealt, 'skill');
      host.sound.playHit(true);
      host.shake(0.55);
      host.showBanner('GUARD CRUSH!', '防御击碎！', '#ffbe3b', 0.9);
      self.state = 'skill_cast';
      self.stateTimer = 0.35;
      return;
    }

    // 命中！展开多段演出连打！
    const totalHits = skill.id === 'OPUS_B2_HAMMER' ? 6 : skill.id === 'SONNET_ULT_COUPLET' ? 10 : 8;
    const totalDmg = (skill.hit?.totalDamage ?? 165) * self.getProration(true);
    const perHit = (totalDmg * 0.65) / (totalHits - 1);
    const finalDmg = totalDmg * 0.35;
    const rushDur = totalHits * 0.11 + 0.35;
    self.state = 'rush_cinematic';
    self.stateTimer = rushDur;
    self.invulnTimer = Math.max(self.invulnTimer, rushDur);

    for (let h = 0; h < totalHits - 1; h++) {
      host.schedule(h * 0.11, self.profile.id, () => {
        if (foe.state === 'ko') return;
        const ang = (h * 1.45) % (Math.PI * 2);
        self.pos.copy(foe.pos).add(new THREE.Vector3(Math.cos(ang) * 2.1, 0, Math.sin(ang) * 2.1));
        self.faceTowards(foe.pos, 1);
        const res = foe.takeDamage(perHit, 0.35, null, { guardable: false, isHeavyOrSkill: true, isSkill: true });
        self.registerHitDealt(res.dealt, 'skill');
        host.sound.playHit(h % 3 === 2);
        host.effects.spawnHitSpark(foe.chestPos, colors.outer, h % 3 === 2);
        host.effects.spawnAfterimage(self.rig.ghostGeometry, self.pos, self.yaw, colors.core, 0.25);
        host.shake(0.28);
      });
    }

    // 终结击飞！
    host.schedule((totalHits - 1) * 0.11 + 0.08, self.profile.id, () => {
      if (foe.state === 'ko') return;
      const knockDir = foe.pos.clone().sub(self.pos).setY(0).normalize();
      if (knockDir.lengthSq() < 0.01) knockDir.set(0, 0, 1);
      const knockVel =
        skill.id === 'SONNET_ULT_COUPLET'
          ? new THREE.Vector3(knockDir.x * 16, -24, knockDir.z * 16)
          : knockDir.multiplyScalar(32).add(new THREE.Vector3(0, 8, 0));

      const res = foe.takeDamage(finalDmg, 0.95, knockVel, { guardable: false, isHeavyOrSkill: true, isSkill: true });
      self.registerHitDealt(res.dealt, 'skill');
      host.sound.playExplosion();
      host.effects.spawnHitSpark(foe.chestPos, colors.core, true);
      host.effects.spawnShockwaveRing(foe.chestPos, colors.outer, 0.8, 32, 0.45, true);
      if (skill.id === 'SONNET_ULT_COUPLET') {
        host.effects.spawnLightPillar(foe.pos, 2.4, '#ffc93c', '#ffffff', 0.6);
      }
      host.flash('#ffffff', 0.45);
      host.shake(0.85);
      host.setHitstop(0.085);

      if (skill.hit?.knockback?.triggersVanishChase) {
        self.vanishChaseWindow = (self.getFormDef()?.basics.vanishChase.inputWindowMs ?? 500) / 1000;
        self.vanishChaseCount = 0;
      }
    });
  });
}

/** 触发变身演出（54f 无敌 + 第 40f 冲击波 + 形态视觉/属性/技能切换） */
export function startTransformation(
  self: Fighter,
  foe: Fighter,
  mode: 'next' | 'skip' | 'revert',
  host: SkillRuntimeHost
): boolean {
  const check = self.canTransform(mode);
  if (!check.ok || !check.target) {
    if (host.isPlayer(self) && check.reason && mode !== 'revert') {
      host.showBanner('无法变身', check.reason, '#ffd466', 0.9);
    }
    return false;
  }

  const targetForm = check.target as FormId;
  const isRevert = mode === 'revert';
  if (!isRevert && check.cost > 0) {
    self.spendBlastStock(check.cost);
  }

  if (host.isPlayer(self)) host.sound.stopCharge();
  self.state = 'transform';
  self.stateTimer = isRevert ? 0.5 : 0.9; // 30f 降阶 / 54f 升阶
  self.invulnTimer = isRevert ? 0.5 : 0.9;
  self.vel.set(0, 0, 0);
  self.pendingTransformTarget = targetForm;
  self.pendingTransformIsRevert = isRevert;
  self.transformShockwaveDone = false;

  const formDef = CLAUDE_MOVESET.forms[targetForm];
  host.sound.playSuperCharge();
  host.showBanner(
    isRevert ? `解除形态 → ${formDef.nameZh}` : `TRANSFORM! ${formDef.id.toUpperCase()}`,
    isRevert ? '气力回复 +50' : `${formDef.nameZh} · ${formDef.archetype}`,
    formDef.visual.aura.outer,
    1.4
  );

  // 第 22f 切换外观（视觉渐变爆发）
  host.schedule(isRevert ? 0.25 : 0.36, self.profile.id, () => {
    if (self.state !== 'transform' || !self.pendingTransformTarget) return;
    self.setForm(self.pendingTransformTarget);
    if (isRevert) {
      self.addKi(50);
      self.transformCooldown = 8.0;
    } else {
      self.addKi(100);
    }
    host.flash(formDef.visual.aura.core, 0.55);
    host.sound.playSparkingBurst();
  });

  // 第 40f 震飞冲击波（仅升阶，清除周边飞行物！）
  if (!isRevert) {
    host.schedule(0.66, self.profile.id, () => {
      if (self.state !== 'transform') return;
      const radius = targetForm === 'fable' ? 8 : targetForm === 'opus' ? 7 : 6;
      const dmg = targetForm === 'sonnet' ? 20 : 25;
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

      if (self.pos.distanceTo(foe.pos) <= radius) {
        const push = foe.pos.clone().sub(self.pos).setY(0).normalize().multiplyScalar(20).add(new THREE.Vector3(0, 6, 0));
        const res = foe.takeDamage(dmg, 0.55, push, { guardable: false, isHeavyOrSkill: true, isSkill: true });
        self.registerHitDealt(res.dealt, 'skill');
      }
    });
  }

  return true;
}
