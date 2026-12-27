import * as THREE from 'three';
import type { SkillRuntimeHost } from './formSkills';
import type { Fighter } from './fighter';
import type { SkillDef } from './data/movesetTypes';

/** GEMINI 专属辅助技与非光束奥义（量子猫步/蜂群分身、星盾、氢/氦星雨齐射、霓虹粉金双色巨星核） */
export function castGeminiSpecial(
  self: Fighter,
  foe: Fighter,
  skill: SkillDef,
  host: SkillRuntimeHost,
): void {
  const tier = self.getFormTier();
  const colors = self.getThemeColors();
  const owner = self.profile.id;

  if (skill.type === 'buff') {
    self.state = 'skill_cast';
    self.stateTimer = (skill.frames.active + skill.frames.recovery) / 60;
    if (skill.slot === 'blast1_a') {
      self.autoDodgeCharges = 2 + Math.floor(tier / 2);
      self.autoDodgeTimer = 5.5 + tier;
      host.sound.playVanish();
      const ghosts = tier === 1 ? 3 : 2;
      for (let i = 0; i < ghosts; i++) {
        host.schedule(i * 0.045, owner, () => {
          const offset = new THREE.Vector3((i - (ghosts - 1) / 2) * 0.65, 0, -0.2);
          host.effects.spawnAfterimage(
            self.rig.ghostGeometry,
            self.pos.clone().add(offset),
            self.yaw,
            i % 2 === 0 ? colors.outer : colors.core,
            0.36,
          );
        });
      }
    } else {
      self.armorBuffTimer = 1.4 + tier * 0.4;
      self.addKi(38 + tier * 16);
      host.sound.playSparkingBurst();
    }
    host.effects.spawnShockwaveRing(self.chestPos, colors.outer, 0.42, 19, 0.42, true);
    host.effects.spawnShockwaveRing(self.chestPos, '#ff74c6', 0.25, 13, 0.32, true);
    return;
  }

  const windup = skill.frames.startup / 60;
  const damage = skill.hit!.totalDamage * self.getProration(true);
  self.state = 'ult_charge';
  self.stateTimer = windup + 0.05;
  host.sound.playSuperCharge();
  host.effects.spawnShockwaveRing(self.chestPos, colors.core, 0.35, 15, windup, true);
  host.effects.spawnShockwaveRing(self.chestPos, '#ff74c6', 0.22, 11, windup * 0.85, true);

  host.schedule(windup, owner, () => {
    if (self.state !== 'ult_charge' || self.hp <= 0 || foe.hp <= 0) return;
    self.state = 'ult_fire';
    self.stateTimer = (skill.frames.active + skill.frames.recovery) / 60;
    host.flash(colors.core, 0.32);
    host.shake(0.46);

    if (skill.type === 'energy_ball') {
      // 霓虹形态奥义：粉红 × 金黄双色星核巨球（呼应异色瞳，可拼波！）
      const origin = self.chestPos.clone().add(new THREE.Vector3(0, 3.0, 0));
      const dir = foe.chestPos.clone().sub(origin).normalize();
      host.sound.playKiBlast();
      host.effects.spawnKiBlast(owner, origin, dir, '#ff66d9', '#ffe878', damage, {
        speed: 35,
        radius: 3.05,
        life: 4.0,
        homingDegPerSec: 44,
        isSkill: true,
        isEnergyBall: true,
        clashPower: skill.beamClash.clashPower,
        perceptionDeflectable: false,
        causesHitstun: true,
        chipRatio: 0.25,
      });
      return;
    }

    // 氢爆雨（12 枚）/ 氦星暴（16 枚双波蜂群齐射）
    const right = new THREE.Vector3(Math.cos(self.yaw), 0, -Math.sin(self.yaw));
    const totalPairs = Math.max(1, Math.round((skill.hit?.hits ?? 12) / 2));
    const palette = tier === 1 ? ['#3ce0ff', '#e0ffff', '#7b9dff'] : ['#6f8dff', '#ff74c6', '#ffe47a'];
    for (let pair = 0; pair < totalPairs; pair++) {
      host.schedule(pair * 0.055, owner, () => {
        if (self.state !== 'ult_fire' || self.hp <= 0 || foe.hp <= 0) return;
        host.sound.playKiBlast();
        const arc = (pair / totalPairs) * Math.PI * 0.92;
        const spread = tier === 1 && pair % 2 === 1 ? 3.5 : 2.6;
        for (const sign of [-1, 1]) {
          const origin = self.chestPos
            .clone()
            .addScaledVector(right, sign * (0.75 + spread * Math.cos(arc * 0.8)));
          origin.y += 1.0 + 2.3 * Math.sin(arc);
          const dir = foe.chestPos.clone().sub(origin).normalize();
          const c = palette[(pair + (sign > 0 ? 1 : 0)) % palette.length];
          host.effects.spawnKiBlast(owner, origin, dir, c, colors.core, damage / (totalPairs * 2), {
            speed: tier === 1 ? 62 : 60,
            radius: tier === 1 ? 0.56 : 0.62,
            life: 2.8,
            homingDegPerSec: tier === 1 ? 94 : 86,
            isSkill: true,
            perceptionDeflectable: false,
            causesHitstun: true,
            chipRatio: 0.25,
          });
        }
      });
    }
  });
}
