import * as THREE from 'three';
import type { SkillRuntimeHost } from './formSkills';
import type { Fighter } from './fighter';
import type { SkillDef } from './data/movesetTypes';

/** 共用战斗引擎的收费、光束和突进流程。这里处理星铠、残像与三种非光束奥义。 */
export function castGptSpecial(self: Fighter, foe: Fighter, skill: SkillDef, host: SkillRuntimeHost): void {
  const tier = self.getFormTier();
  const colors = self.getThemeColors();
  if (skill.type === 'buff') {
    self.state = 'skill_cast';
    self.stateTimer = (skill.frames.active + skill.frames.recovery) / 60;
    if (skill.slot === 'blast1_a') {
      self.autoDodgeCharges = 2 + Math.floor(tier / 2);
      self.autoDodgeTimer = 6 + tier;
      host.sound.playVanish();
      host.effects.spawnAfterimage(self.rig.ghostGeometry, self.pos, self.yaw, colors.outer, 0.38);
    } else {
      self.armorBuffTimer = 1.5 + tier * 0.5;
      self.addKi(40 + tier * 20);
      host.sound.playSparkingBurst();
    }
    host.effects.spawnShockwaveRing(self.chestPos, colors.outer, 0.45, 18, 0.4, true);
    return;
  }

  const windup = skill.frames.startup / 60;
  const damage = skill.hit!.totalDamage * self.getProration(true);
  const center = foe.pos.clone();
  const owner = self.profile.id;
  self.state = 'ult_charge';
  self.stateTimer = windup + 0.05;
  host.sound.playSuperCharge();
  if (skill.type === 'aoe_burst') {
    host.effects.spawnShockwaveRing(center, colors.outer, 9, 0, windup);
  } else {
    host.effects.spawnShockwaveRing(self.chestPos, colors.core, 0.4, 14, windup, true);
  }
  host.schedule(windup, owner, () => {
    if (self.state !== 'ult_charge' || self.hp <= 0 || foe.hp <= 0) return;
    self.state = 'ult_fire';
    self.stateTimer = (skill.frames.active + skill.frames.recovery) / 60;
    host.flash(colors.core, 0.32);
    host.shake(0.48);
    if (skill.type === 'aoe_burst') {
      host.effects.spawnLightPillar(center, 9, colors.outer, colors.core, 0.64);
      host.effects.spawnDomeBurst(center, 9, colors.outer, 0.42);
      host.sound.playExplosion();
      if (foe.pos.distanceTo(center) > 9 || host.tryDodgeOrCounter(self, foe, 'aoe_burst', true)) return;
      const impulse = foe.pos.clone().sub(self.pos).setY(0).normalize().multiplyScalar(16);
      impulse.y = 28;
      const result = foe.takeDamage(damage, 0.88, impulse, {
        guardable: true, chipRatio: 0.25, isHeavyOrSkill: true, isSkill: true,
      });
      if (result.dealt > 0 && !result.guarded) self.registerHitDealt(result.dealt, 'skill');
      return;
    }

    if (skill.type === 'energy_ball') {
      const origin = self.chestPos.clone().add(new THREE.Vector3(0, 3, 0));
      const dir = foe.chestPos.clone().sub(origin).normalize();
      host.sound.playKiBlast();
      host.effects.spawnKiBlast(owner, origin, dir, colors.outer, colors.core, damage, {
        speed: 37, radius: 3.25, life: 4, homingDegPerSec: 48, isSkill: true, isEnergyBall: true,
        clashPower: skill.beamClash.clashPower, perceptionDeflectable: false, causesHitstun: true, chipRatio: 0.25,
      });
      return;
    }

    const right = new THREE.Vector3(Math.cos(self.yaw), 0, -Math.sin(self.yaw));
    for (let pair = 0; pair < 6; pair++) {
      host.schedule(pair * 0.065, owner, () => {
        if (self.state !== 'ult_fire' || self.hp <= 0 || foe.hp <= 0) return;
        host.sound.playKiBlast();
        const arc = pair * Math.PI / 12;
        for (const sign of [-1, 1]) {
          const origin = self.chestPos.clone().addScaledVector(right, sign * (0.6 + 2.8 * Math.cos(arc)));
          origin.y += 2.8 * Math.sin(arc);
          const dir = foe.chestPos.clone().sub(origin).normalize();
          host.effects.spawnKiBlast(owner, origin, dir, colors.outer, colors.core, damage / 12, {
            speed: 64, radius: 0.68, life: 2.7, homingDegPerSec: 105, isSkill: true,
            perceptionDeflectable: false, causesHitstun: true, chipRatio: 0.25,
          });
        }
      });
    }
  });
}

