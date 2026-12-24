import * as THREE from 'three';
import {
  DEEPSEEK_CONFIG,
  getDeepSeekForm,
  getDeepSeekSkill,
  pickRiceLine,
  type DeepSeekFormId,
  type DeepSeekSkillJson,
} from './data/deepseekData';
import type { SkillSlot } from './data/movesetTypes';
import type { Fighter } from './fighter';
import type { SkillRuntimeHost } from './bt3Skills';

/** 执行 DeepSeek 三阶（Flash / Pro / R）全部 15 个专属技能 */
export function tryCastDeepSeekSkill(
  self: Fighter,
  foe: Fighter,
  slot: SkillSlot,
  host: SkillRuntimeHost
): boolean {
  const formId = self.deepSeekFormId;
  const skill = getDeepSeekSkill(formId, slot);
  if (!skill) return false;

  const cd = self.skillCooldowns[skill.id] ?? 0;
  if (cd > 0) return false;

  // Sparking 前置检查
  if (skill.sparkingRequired && !self.sparking) {
    if (host.isPlayer(self)) {
      host.showBanner('需要 SPARKING!', '满气长按 [L] 爆气后按 ↓+L+I', '#67e7ff', 0.95);
    }
    return false;
  }

  // 资源检查
  const stockUnit = self.ricePersonaEnabled ? '饭团' : '气珠';
  if (skill.cost.blastStocks > 0 && self.blastStock < skill.cost.blastStocks) {
    if (host.isPlayer(self)) {
      host.showBanner(`${stockUnit}不足`, `${skill.nameZh} 需要 ${skill.cost.blastStocks} 颗${stockUnit}`, '#67e7ff', 0.9);
    }
    return false;
  }
  if (skill.instantSparking && self.ki < skill.instantSparking.minKiBeforeCast) {
    if (host.isPlayer(self)) {
      host.showBanner('气力不足', `${skill.nameZh} 需要至少 1 格气`, '#67e7ff', 0.9);
    }
    return false;
  }
  if (skill.cost.kiPoints > 0 && self.ki < skill.cost.kiPoints) {
    if (host.isPlayer(self)) {
      host.showBanner('气力不足', `${skill.nameZh} 需要 ${skill.cost.kiBars} 格气`, '#67e7ff', 0.9);
    }
    return false;
  }

  // 扣费
  if (skill.cost.blastStocks > 0) self.spendBlastStock(skill.cost.blastStocks);
  if (skill.cost.kiPoints > 0) self.addKi(-skill.cost.kiPoints);
  if (skill.cost.endsSparkingOnCast) {
    self.sparking = false;
    self.sparkingGauge = 0;
  }
  if (skill.cooldownMs > 0) {
    self.skillCooldowns[skill.id] = skill.cooldownMs / 1000;
  }

  if (host.isPlayer(self)) host.sound.stopCharge();
  self.faceTowards(foe.pos, 1);
  self.vel.multiplyScalar(0.18);

  const pal = getDeepSeekForm(formId).visuals.palette;
  const startupSec = skill.frames.startup / 60;
  const recoverySec = skill.frames.recovery / 60;
  const isUlt = skill.isUltimate;

  // 语音字幕（白米饭鲸鱼娘人格层开启时展示）
  if (self.ricePersonaEnabled && host.showSubtitle) {
    const line = pickRiceLine(`skill.${skill.id}`);
    if (line) host.showSubtitle('DEEPSEEK', line, pal.sonarRingPrimary, isUlt ? 2.4 : 1.7);
  }

  const ultPrefix = self.ricePersonaEnabled && isUlt ? `${DEEPSEEK_CONFIG.ricePersona.uiSkin.ultimateBannerZh} · ` : '';
  host.showBanner(
    `${ultPrefix}${skill.nameZh}`,
    `DEEPSEEK ${formId.toUpperCase()} · ${skill.nameEn}`,
    pal.auraEdge,
    isUlt ? 1.5 : 1.05
  );

  // 按类型与 ID 执行精确演出与判定
  switch (skill.id) {
    // ────────── FLASH ──────────
    case 'flash_afterimage_protocol': {
      self.state = 'skill_cast';
      self.stateTimer = startupSec + recoverySec;
      self.autoDodgeCharges = skill.counter?.charges ?? 2;
      self.autoDodgeTimer = (skill.counter?.durationMs ?? 5500) / 1000;
      host.sound.playVanish();
      host.effects.spawnShockwaveRing(self.chestPos, pal.sonarRingPrimary, 0.5, 20, 0.35, true);
      host.effects.spawnAfterimage(self.rig.ghostGeometry, self.pos, self.yaw, pal.afterimageStart, 0.42);
      break;
    }

    case 'flash_whalesong_blackout': {
      self.state = 'skill_cast';
      self.stateTimer = startupSec + recoverySec;
      host.sound.playSuperCharge();
      host.schedule(startupSec, self.profile.id, () => {
        host.flash('#dcf8ff', 0.8);
        host.effects.spawnDomeBurst(self.chestPos, skill.aoe?.radiusM ?? 7, '#a8efff', 0.42);
        host.effects.spawnShockwaveRing(self.chestPos, pal.sonarRingPrimary, 0.6, 28, 0.38, true);
        host.sound.playExplosion();
        if (self.pos.distanceTo(foe.pos) <= (skill.aoe?.radiusM ?? 7) + 2.5 && foe.invulnTimer <= 0) {
          foe.blindTimer = 2.4;
          if (!foe.isBusyLocked()) {
            foe.state = 'blind';
            foe.stateTimer = 0.6;
          }
          host.showBanner('声纳致盲!', `${foe.profile.name} 被高频鲸歌震眩！`, pal.sonarRingPrimary, 1.0);
        }
      });
      break;
    }

    case 'flash_whale_sonar_lance':
    case 'pro_tidal_requiem_cannon':
    case 'pro_tidal_sovereign_genesis': {
      fireDeepSeekBeam(self, foe, skill, host);
      break;
    }

    case 'flash_echolocation_swarm': {
      self.state = 'skill_cast';
      self.stateTimer = startupSec + 0.72;
      host.sound.playSuperCharge();
      const count = skill.projectiles?.[0]?.count ?? 8;
      const perDmg = skill.damage.total / count;
      for (let i = 0; i < count; i++) {
        host.schedule(startupSec + i * 0.055, self.profile.id, () => {
          const right = new THREE.Vector3(Math.cos(self.yaw), 0, -Math.sin(self.yaw));
          const spread = (i - (count - 1) * 0.5) * 0.32;
          const origin = self.chestPos
            .clone()
            .addScaledVector(right, spread * 1.6)
            .add(new THREE.Vector3(0, 0.55 + (i % 3) * 0.35, 0));
          const dir = foe.chestPos.clone().sub(origin).normalize();
          dir.addScaledVector(right, spread * 0.35).normalize();
          host.effects.spawnKiBlast(self.profile.id, origin, dir, pal.sonarRingPrimary, '#ffffff', perDmg, {
            speed: 44,
            radius: 0.58,
            life: 2.8,
            homingDegPerSec: 155,
            causesHitstun: true,
            chipRatio: skill.damage.chipRatio,
            isSkill: true,
          });
          host.sound.playKiBlast();
        });
      }
      break;
    }

    case 'flash_thousand_chain_whale_song':
    case 'pro_tidal_tail_rampage': {
      fireDeepSeekRush(self, foe, skill, host);
      break;
    }

    // ────────── PRO ──────────
    case 'pro_instant_sparking': {
      self.state = 'skill_cast';
      self.stateTimer = startupSec + recoverySec;
      if (self.ricePersonaEnabled) self.riceBowlShowTimer = 1.6;
      host.sound.playSparkingBurst();
      host.schedule(startupSec, self.profile.id, () => {
        self.ki = skill.instantSparking?.setKiTo ?? self.maxKi;
        self.sparking = true;
        self.sparkingGauge = 100;
        host.flash('#c8f4ff', 0.72);
        host.shake(0.85);
        host.effects.spawnDomeBurst(self.pos, 6.5, pal.sonarRingPrimary, 0.48);
        host.effects.spawnShockwaveRing(self.pos, '#ffffff', 0.8, 38, 0.5);
        if (self.ricePersonaEnabled && host.showSubtitle) {
          host.showSubtitle('DEEPSEEK', pickRiceLine('sparking_instant') || '加饭！满上！', pal.sonarRingPrimary, 1.8);
        }
        if (self.pos.distanceTo(foe.pos) <= 5.8) {
          const push = foe.pos.clone().sub(self.pos).setY(0).normalize().multiplyScalar(18).add(new THREE.Vector3(0, 5, 0));
          const res = foe.takeDamage(12, 0.4, push, { guardable: false, isHeavyOrSkill: true, isSkill: true });
          self.registerHitDealt(res.dealt, 'skill');
        }
      });
      break;
    }

    case 'pro_tidal_aegis': {
      self.state = 'skill_cast';
      self.stateTimer = startupSec + recoverySec;
      self.tidalBarrierCharges = skill.counter?.hitCharges ?? 3;
      self.tidalBarrierTimer = (skill.counter?.durationMs ?? 5500) / 1000;
      host.sound.playUI();
      host.effects.spawnDomeBurst(self.chestPos, 2.8, pal.sonarRingPrimary, 0.4);
      host.effects.spawnShockwaveRing(self.chestPos, '#ffffff', 0.5, 22, 0.35, true);
      break;
    }

    // ────────── R ──────────
    case 'r_cot_overclock': {
      self.state = 'skill_cast';
      self.stateTimer = startupSec + recoverySec;
      if (self.ricePersonaEnabled) self.riceBowlShowTimer = 1.4;
      host.sound.playSparkingBurst();
      host.schedule(startupSec, self.profile.id, () => {
        self.cotOverclockTimer = 12.0;
        host.flash('#e6dcff', 0.55);
        host.shake(0.5);
        host.effects.spawnShockwaveRing(self.pos, '#ffe6a6', 0.8, 34, 0.48);
        host.effects.spawnShockwaveRing(self.chestPos, '#b994ff', 0.6, 26, 0.4, true);
      });
      break;
    }

    case 'r_causal_echo': {
      self.state = 'skill_cast';
      self.stateTimer = startupSec + 0.25;
      self.causalCounterTimer = (skill.counter?.windowMs ?? 1500) / 1000;
      host.sound.playUI();
      host.effects.spawnShockwaveRing(self.chestPos, '#b994ff', 0.5, 22, 0.38, true);
      break;
    }

    case 'r_abyssal_singularity': {
      self.state = 'super_charge';
      self.stateTimer = startupSec + 0.6;
      host.sound.playSuperCharge();
      host.schedule(startupSec * 0.4, self.profile.id, () => {
        host.effects.spawnShockwaveRing(self.chestPos, '#b994ff', 0.6, 28, 0.45, true);
      });
      host.schedule(startupSec, self.profile.id, () => {
        self.state = 'super_fire';
        self.stateTimer = 0.55;
        const dir = foe.chestPos.clone().sub(self.chestPos).normalize();
        const origin = self.chestPos.clone().addScaledVector(dir, 2.2);
        host.sound.playExplosion();
        host.shake(0.75);
        host.effects.spawnKiBlast(self.profile.id, origin, dir, '#7c5cff', '#140b2e', skill.damage.total, {
          speed: 22,
          radius: 2.35,
          life: 3.4,
          homingDegPerSec: 45,
          pierce: false,
          causesHitstun: true,
          isEnergyBall: true,
          clashPower: 1.5,
          guardable: true,
          chipRatio: skill.damage.chipRatio,
          isSkill: true,
        });
      });
      break;
    }

    case 'r_requiem_array': {
      self.state = 'skill_cast';
      self.stateTimer = startupSec + 0.85;
      host.sound.playSuperCharge();
      const targetPos = foe.pos.clone();
      const nodeCount = skill.aoe?.nodeCount ?? 5;
      const ringR = skill.aoe?.nodeRingRadiusM ?? 3.8;
      // 布置 5 个声纳阵节点光柱，短暂蓄力后连锁引爆！
      for (let i = 0; i < nodeCount; i++) {
        const a = (i / nodeCount) * Math.PI * 2;
        const np = targetPos.clone().add(new THREE.Vector3(Math.cos(a) * ringR, 0, Math.sin(a) * ringR));
        host.effects.spawnLightPillar(np, 0.55, '#b994ff', '#ffe6a6', 0.95);
        host.effects.spawnShockwaveRing(np, '#ffe6a6', 0.3, 12, 0.45);
      }
      host.schedule(0.55, self.profile.id, () => {
        host.flash('#d8ccff', 0.6);
        host.shake(0.85);
        host.sound.playExplosion();
        const blastR = skill.aoe?.radiusM ?? 6.8;
        host.effects.spawnDomeBurst(targetPos.clone().add(new THREE.Vector3(0, 1, 0)), blastR, '#7c5cff', 0.55);
        host.effects.spawnLightPillar(targetPos, 3.2, '#b994ff', '#ffe6a6', 0.65);
        if (foe.pos.distanceTo(targetPos) <= blastR + 1.5) {
          if (!host.tryDodgeOrCounter(self, foe, 'aoe_burst', false)) {
            const push = foe.pos.clone().sub(targetPos).setY(0).normalize().multiplyScalar(22).add(new THREE.Vector3(0, 10, 0));
            const res = foe.takeDamage(skill.damage.total * self.getProration(true), 0.72, push, {
              guardable: false,
              isHeavyOrSkill: true,
              isSkill: true,
            });
            self.registerHitDealt(res.dealt, 'skill');
            host.setHitstop(0.08);
          }
        }
      });
      break;
    }

    case 'r_omniscience_abyssal_silence': {
      // 全知·深渊寂灭（9m 倒扣黑金巨碗思考域穹顶 + 660 固定终极伤害！）
      self.state = 'ult_charge';
      self.stateTimer = startupSec + 1.55;
      self.invulnTimer = Math.max(self.invulnTimer, 2.0);
      if (self.ricePersonaEnabled) self.riceBowlShowTimer = 2.0;
      host.sound.playSuperCharge();
      host.flash('#1e1440', 0.7);
      const center = foe.pos.clone().add(new THREE.Vector3(0, 1.0, 0));
      const radius = skill.aoe?.radiusM ?? 9.0;

      // 展开倒扣黑金巨碗领域
      host.schedule(0.28, self.profile.id, () => {
        host.effects.spawnDomeBurst(center, radius, '#3a2278', 1.45);
        host.effects.spawnShockwaveRing(center, '#ffe6a6', 1.2, 42, 0.75);
        host.shake(0.5);
      });
      // 终结黑金爆裂（12 段音效感 + 固定大伤害）
      host.schedule(0.95, self.profile.id, () => {
        self.state = 'ult_fire';
        self.stateTimer = 0.65;
        host.flash('#fff5df', 0.85);
        host.shake(1.3);
        host.sound.playExplosion();
        host.effects.spawnLightPillar(center, 4.8, '#ffe6a6', '#4f38a8', 0.9);
        host.effects.spawnShockwaveRing(center, '#ffe6a6', 1.5, 58, 0.65);
        host.effects.spawnShockwaveRing(center, '#b994ff', 1.5, 48, 0.55, true);

        if (foe.pos.distanceTo(center) <= radius + 2.8) {
          const push = foe.pos.clone().sub(self.pos).setY(0).normalize().multiplyScalar(32).add(new THREE.Vector3(0, 14, 0));
          const res = foe.takeDamage(skill.damage.total * self.getEffectiveStats().attackMul, 1.05, push, {
            guardable: false,
            isHeavyOrSkill: true,
            isSkill: true,
          });
          self.registerHitDealt(res.dealt, 'skill');
          host.setHitstop(0.12);
          host.effects.spawnHitSpark(foe.chestPos, '#ffe6a6', true);
        }
      });
      break;
    }

    default:
      break;
  }

  return true;
}

function fireDeepSeekBeam(self: Fighter, foe: Fighter, skill: DeepSeekSkillJson, host: SkillRuntimeHost): void {
  const isUlt = skill.isUltimate;
  const pal = getDeepSeekForm(self.deepSeekFormId).visuals.palette;
  const startupSec = Math.max(0.24, Math.min(0.85, skill.frames.startup / 60));
  const activeSec = isUlt ? 1.5 : 1.05;

  self.state = isUlt ? 'ult_charge' : 'super_charge';
  self.stateTimer = startupSec;
  self.pendingBeamIsUlt = isUlt;
  host.sound.playSuperCharge();
  host.effects.setSpeedLines(0.55, pal.sonarRingPrimary);

  host.schedule(startupSec, self.profile.id, () => {
    if (self.state === 'ko' || self.state === 'hitstun' || self.state === 'knockback') return;
    self.state = isUlt ? 'ult_fire' : 'super_fire';
    self.stateTimer = activeSec;
    self.faceTowards(foe.pos, 1);

    const origin = self.chestPos.clone().addScaledVector(self.forward, 1.3);
    const dir = foe.chestPos.clone().sub(origin).normalize();
    const width = isUlt ? 2.8 : self.deepSeekFormId === 'pro' ? 1.7 : 1.15;
    const beam = host.effects.spawnBeam(
      self.profile.id,
      origin,
      dir,
      pal.auraCore,
      pal.auraEdge,
      isUlt,
      {
        width,
        life: activeSec,
        damagePerSec: skill.damage.total / activeSec,
        clashPower: isUlt ? 1.8 : self.deepSeekFormId === 'pro' ? 1.25 : 1.0,
        mashEfficiency: 1.0,
      }
    );
    self.activeBeamRef = beam;
    host.setBeamRef(host.isPlayer(self), beam);
    host.sound.playSparkingBurst();
    host.sound.startBeam();
    host.effects.setSpeedLines(isUlt ? 1.0 : 0.72, pal.sonarRingPrimary);
    host.shake(isUlt ? 0.95 : 0.52);
    host.flash(pal.auraCore, isUlt ? 0.55 : 0.25);
  });
}

function fireDeepSeekRush(self: Fighter, foe: Fighter, skill: DeepSeekSkillJson, host: SkillRuntimeHost): void {
  const isUlt = skill.isUltimate;
  const pal = getDeepSeekForm(self.deepSeekFormId).visuals.palette;
  const hits = skill.rush?.hitCount ?? (isUlt ? 10 : 7);
  const travelTime = 0.22;
  const totalTime = travelTime + hits * 0.085 + 0.35;

  self.state = 'rush_cinematic';
  self.stateTimer = totalTime;
  self.invulnTimer = Math.max(self.invulnTimer, totalTime * 0.85);
  host.sound.playDash();
  host.effects.setSpeedLines(isUlt ? 1.0 : 0.78, pal.sonarRingPrimary);

  // 高速冲刺贴近对手
  const dir = foe.pos.clone().sub(self.pos).setY(0).normalize();
  self.vel.copy(dir.multiplyScalar(48));

  host.schedule(travelTime, self.profile.id, () => {
    if (self.state === 'ko') return;
    if (self.pos.distanceTo(foe.pos) > 8.5) {
      // 未撞到对手则提前收招
      self.state = 'idle';
      self.stateTimer = 0;
      return;
    }
    if (host.tryDodgeOrCounter(self, foe, 'rush_super', isUlt)) {
      self.state = 'idle';
      self.stateTimer = 0;
      return;
    }

    const perDmg = (skill.damage.total * 0.72) / Math.max(1, hits - 1);
    const finDmg = skill.damage.total * 0.28;

    for (let i = 0; i < hits; i++) {
      host.schedule(i * 0.082, self.profile.id, () => {
        if (self.state !== 'rush_cinematic') return;
        const isLast = i === hits - 1;
        const ang = (i / Math.max(1, hits)) * Math.PI * 2;
        const offset = new THREE.Vector3(Math.cos(ang) * 1.9, (i % 2) * 0.35, Math.sin(ang) * 1.9);
        self.pos.copy(foe.pos).add(offset);
        self.faceTowards(foe.pos, 1);
        host.effects.spawnAfterimage(self.rig.ghostGeometry, self.pos, self.yaw, pal.afterimageStart, 0.28);
        host.effects.spawnHitSpark(foe.chestPos, isLast ? '#ffffff' : pal.sonarRingPrimary, isLast);
        host.sound.playHit(isLast);
        host.shake(isLast ? 0.95 : 0.28);

        if (isLast) {
          const knock = foe.pos.clone().sub(self.pos).setY(0).normalize().multiplyScalar(32).add(new THREE.Vector3(0, 12, 0));
          const res = foe.takeDamage(finDmg * self.getProration(true), 0.85, knock, {
            guardable: false,
            isHeavyOrSkill: true,
            isSkill: true,
          });
          self.registerHitDealt(res.dealt, 'skill');
          host.effects.spawnShockwaveRing(foe.chestPos, pal.sonarRingPrimary, 0.8, 34, 0.45, true);
          host.flash('#ffffff', 0.48);
          host.setHitstop(0.09);
        } else {
          const res = foe.takeDamage(perDmg * self.getProration(true), 0.38, null, {
            guardable: false,
            isHeavyOrSkill: true,
            isSkill: true,
          });
          self.registerHitDealt(res.dealt, 'skill');
        }
      });
    }
  });
}

/** DeepSeek 逐级变身 / 降阶演出：Flash(常态) -> Pro(1珠) -> R(2珠) */
export function startDeepSeekTransformation(
  self: Fighter,
  foe: Fighter,
  mode: 'next' | 'skip' | 'revert',
  host: SkillRuntimeHost
): boolean {
  const check = self.canTransform(mode);
  if (!check.ok || !check.target) {
    if (host.isPlayer(self) && check.reason && mode !== 'revert') {
      host.showBanner('无法升阶', check.reason, '#67e7ff', 0.9);
    }
    return false;
  }

  const targetForm = check.target as DeepSeekFormId;
  const isRevert = mode === 'revert';
  if (!isRevert && check.cost > 0) {
    self.spendBlastStock(check.cost);
  }

  if (host.isPlayer(self)) host.sound.stopCharge();
  self.state = 'transform';
  self.stateTimer = isRevert ? 0.5 : 0.85;
  self.invulnTimer = isRevert ? 0.5 : 0.85;
  self.vel.set(0, 0, 0);
  self.pendingTransformTarget = targetForm;
  self.pendingTransformIsRevert = isRevert;

  const df = getDeepSeekForm(targetForm);
  const pal = df.visuals.palette;
  host.sound.playSuperCharge();
  host.showBanner(
    isRevert ? `降阶 → ${df.nameZh}` : `TRANSFORM! ${df.nameZh}`,
    isRevert ? '气力回复 +40' : `${df.tierLabelZh} · ${df.roleZh}`,
    pal.sonarRingPrimary,
    1.35
  );

  if (!isRevert && self.ricePersonaEnabled && host.showSubtitle) {
    host.showSubtitle('DEEPSEEK', targetForm === 'r' ? '深度思考链已闭合——准备迎接深渊。' : '潮汐重构完成，饭量也要升级了。', pal.sonarRingPrimary, 2.0);
  }

  host.schedule(isRevert ? 0.24 : 0.34, self.profile.id, () => {
    if (self.state !== 'transform' || !self.pendingTransformTarget) return;
    self.setForm(self.pendingTransformTarget);
    if (isRevert) {
      self.addKi(40);
      self.transformCooldown = 6.0;
    } else {
      self.addKi(80);
    }
    host.flash(pal.auraCore, 0.55);
    host.sound.playSparkingBurst();
  });

  if (!isRevert) {
    host.schedule(0.62, self.profile.id, () => {
      if (self.state !== 'transform') return;
      const radius = targetForm === 'r' ? 8.5 : 6.5;
      const dmg = targetForm === 'r' ? 28 : 18;
      host.effects.spawnDomeBurst(self.chestPos, radius, pal.auraEdge, 0.45);
      host.effects.spawnShockwaveRing(self.pos, pal.sonarRingPrimary, 0.8, 38, 0.48);
      host.shake(0.72);
      for (let i = host.effects.projectiles.length - 1; i >= 0; i--) {
        const p = host.effects.projectiles[i];
        if (p.owner !== self.profile.id && p.pos.distanceTo(self.chestPos) <= radius + 2) {
          host.effects.removeProjectile(i);
        }
      }
      if (self.pos.distanceTo(foe.pos) <= radius) {
        const push = foe.pos.clone().sub(self.pos).setY(0).normalize().multiplyScalar(20).add(new THREE.Vector3(0, 6, 0));
        const res = foe.takeDamage(dmg, 0.5, push, { guardable: false, isHeavyOrSkill: true, isSkill: true });
        self.registerHitDealt(res.dealt, 'skill');
      }
    });
  }

  return true;
}
