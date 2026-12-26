import type { FormDef, GptFormId, SkillDef, SkillSlot, SkillType, DerivationTrigger, StatusTag } from './movesetTypes';

export const GPT_ORDER: GptFormId[] = ['luna', 'terra', 'sol', 'astra'];
export const isGptForm = (id: string | null): id is GptFormId => GPT_ORDER.some(f => f === id);

const stages = {
  luna: {
    name: '弦月', role: '游击起手', color: '#98adff', core: '#e7f5ff',
    hits: ['探月掌', '回弦肘', '月牙踢', '翻腕挑掌', '满月双推'],
    skills: ['月相替身', '月壳', '弦月光束', '掠影连踢', '月落千羽'],
    ultimate: 'barrage', finisher: '张翼撒出两扇月羽，从两侧向对手合拢。',
  },
  terra: {
    name: '地脉', role: '稳守反攻', color: '#2ad6ab', core: '#cdffde',
    hits: ['沉肩撞', '架山肘', '踏岩膝', '断层掌', '开山锤'],
    skills: ['地脉残像', '岩心铠', '地平线', '断层冲拳', '群山拔地'],
    ultimate: 'aoe_burst', finisher: '锁定对手此刻的位置。石环收束后，半径 9 米内的地脉爆发，将对手挑空。',
  },
  sol: {
    name: '耀日', role: '破阵追击', color: '#ff9841', core: '#fff4bc',
    hits: ['引火拳', '流焰摆拳', '升阳踢', '耀斑肘', '日冕飞膝'],
    skills: ['日珥幻步', '熔核铠', '日冕贯穿', '逐日破阵', '坠日熔星'],
    ultimate: 'energy_ball', finisher: '双手托起一颗巨型日核，向前掷出。可与对方的光束或巨球对拼。',
  },
  astra: {
    name: '星海', role: '全域压制', color: '#be8aff', core: '#fff2ff',
    hits: ['折光刺', '双星切', '彗尾踢', '北辰挑击', '星轨合掌'],
    skills: ['星轨分身', '星穹铠', '极轴星束', '穿星十连', '万星归一'],
    ultimate: 'beam', finisher: '展开星翼，双掌合拢射出持续星束。半血或爆气时可从 Sol 进入 Astra，持续 25 秒，命中续时，单次上限 40 秒。',
  },
} as const;

const inputs: Record<SkillSlot, SkillDef['input']['tokens']> = {
  blast1_a: ['O', 'U'], blast1_b: ['Up', 'O', 'U'], blast2_a: ['O', 'I'],
  blast2_b: ['Up', 'O', 'I'], ultimate: ['Down', 'O', 'I'],
};

function skillsFor(id: GptFormId, tier: number): SkillDef[] {
  const stage = stages[id];
  const skills: SkillDef[] = [];
  function add(slot: SkillSlot, type: SkillType, nameEn: string, damage: number, hits: number,
               startup: number, active: number, recovery: number, note: string, pose: string) {
    const ultimate = slot === 'ultimate';
    const stock = slot === 'blast1_a' ? 1 : slot === 'blast1_b' ? 2 : 0;
    const cost = slot === 'blast2_a' ? 200 : 300;
    const clash = type === 'beam' || type === 'energy_ball';
    const tags: StatusTag[] = [];
    if (type === 'rush_super' && tier >= 2) tags.push('guard_crush');
    if (type === 'barrage' || type === 'energy_ball') tags.push('homing');
    skills.push({
      id: 'GPT_' + id.toUpperCase() + '_' + slot.toUpperCase(), slot, type,
      nameZh: stage.skills[skills.length], nameEn, input: { tokens: inputs[slot] },
      requirement: { forms: [id], sparkingOnly: ultimate, usableInGuard: slot === 'blast1_b' },
      cost: ultimate ? { consumesSparking: true, kiAfterUse: 100 } : stock ? { blastStock: stock }
        : { ki: cost, sparkingGaugeIfSparking: cost / 10 },
      frames: { startup, active, recovery },
      hit: damage ? { totalDamage: damage, hits, guardable: true, chipRatio: 0.25, hitstunMs: 450, tags } : null,
      beamClash: { enabled: clash, clashPower: ultimate ? 1.38 + tier * 0.08 : 1 + tier * 0.09, mashEfficiency: 1 + tier * 0.04 },
      presentation: { animClips: [ultimate ? 'ult_charge' : 'super_charge'], camera: [], boneNotes: [pose], vfx: [], sfx: [] },
      designNote: note,
    });
  }
  add('blast1_a', 'buff', 'Parallax', 0, 0, 0, 8, 8,
    '获得 ' + (2 + Math.floor(tier / 2)) + ' 次自动闪避，持续 ' + (6 + tier) + ' 秒。每次闪避仍需 Token。', '侧身拢翼，留下残像。');
  add('blast1_b', 'buff', 'Mantle', 0, 0, 0, 10, 10,
    '可在防御中发动。获得 ' + (1.5 + tier * 0.5) + ' 秒霸体并回充 ' + (40 + tier * 20) + ' Token，仍会受伤。', '交叉双臂护胸，向外震开光环。');
  add('blast2_a', 'beam', 'Axis', 136 + tier * 21, 1, 21 - tier, 60 + tier * 5, 0,
    '中远距离直线压制，起手可被打断。', '左手稳住右腕，压低重心前推。');
  add('blast2_b', 'rush_super', 'Slingshot', 177 + tier * 24, 7 + tier, 0, 71, 17,
    '起手预付一半，命中后补扣。' + (tier >= 2 ? '可破防。' : '对手能格挡突进。'), '振翼加速，左右交击后双掌击飞。');
  add('ultimate', stage.ultimate, ['Moonfall', 'Orogeny', 'Sunfall', 'Singularity'][tier],
    [264, 310, 345, 375][tier], tier === 0 ? 12 : 1, [24, 39, 36, 34][tier],
    [22, 1, 1, 105][tier], tier === 3 ? 0 : 24, stage.finisher, stage.finisher);
  return skills;
}

const branches: [DerivationTrigger, string, number, 'up' | 'down' | 'back'][] = [
  ['K_tap', '短掌', 35, 'back'], ['K_hold', '蓄势碎击', 72, 'back'],
  ['Up_K', '挑空', 40, 'up'], ['Down_K', '坠击', 42, 'down'],
  ['J1_K', '截击', 34, 'back'], ['J2_K', '抬升', 39, 'up'], ['J3_K', '下劈', 43, 'down'],
  ['J4_K', '背袭', 47, 'back'], ['J5_K', '送星', 50, 'back'],
  ['Dash_J', '掠袭', 32, 'back'], ['Dash_K', '破阵', 58, 'back'],
];

function makeForm(id: GptFormId, tier: number): FormDef {
  const stage = stages[id];
  const { color, core } = stage;
  const speed = 1 + tier * 0.055;
  const reach = 1 + tier * 0.045;
  return {
    id, tier, nameZh: stage.name, nameEn: id.toUpperCase(), archetype: stage.role,
    stats: {
      attackMul: 1.02, damageTakenMul: 1, moveSpeed: 16, dashSpeed: 40, kiChargeMul: 1.04,
      attackSpeedMul: speed, reachMul: reach, hitstunDealtMul: 1, knockbackTakenMul: 1 - tier * 0.04,
      comboMaxHits: 5, sparkingComboCap: 15, blastStockRegenMul: 1, kiDrainPerSec: 0, sparkingDrainMul: 1,
    },
    passive: {
      nameZh: '三击共振', nameEn: 'Resonance', params: { refund: 18 + tier * 8 },
      description: '同一连段内每命中三次近战，恢复 ' + (18 + tier * 8) + ' Token。' +
        (tier >= 1 ? '重击起手获得霸体。' : '') + (tier >= 2 ? '突进必杀可以破防。' : '') +
        (tier === 3 ? '每次共振额外积累 0.12 格基础算力。半血或爆气时可从 Sol 升阶。持续 25 秒，有效命中续 0.5 秒，单次最多 40 秒，到期退回 Sol 并结束爆气。' : ''),
    },
    maintenance: id === 'astra'
      ? { kiDrainPerSec: 0, timeLimitMs: 25000, timeExtendPerHitMs: 500, timeLimitMaxMs: 40000 }
      : { kiDrainPerSec: 0 },
    visual: {
      celUniforms: { uPrimaryColor: color, uAccentColor: color, uSecondaryColor: core, uShadowTint: '#aba0d9' },
      outline: { color: '#302451', glowColor: color, thicknessMul: 1 },
      aura: { core, outer: color, scale: 1 + tier * 0.06, noiseSpeed: 1, baseOpacity: 0.2, hueCycle: false },
      emblem: { builder: id, color, accent: core, rotationSpeed: 0.22 + tier * 0.1 },
      groundRingColor: color, particles: { kind: 'star', color, count: 8, note: '' },
      afterimage: { onMoveHz: 6, color, fadeMs: 260 },
      pose: { bodyScale: 1, hoverOffset: [0.04, 0, 0.09, 0.16][tier], idleBobAmp: 0.05 + tier * 0.015, animTimeScale: speed },
      post: { bloomBoost: 0, chromaticAberration: 0, fovOffset: 0, desaturateWorld: 0 },
      sfx: { voicePitch: 1, ambienceLoop: '' },
    },
    basics: {
      combo: stage.hits.map((nameZh, i) => ({
        index: i + 1, nameZh, animClip: (['attack_1', 'attack_2', 'attack_3', 'attack_4', 'attack_1'] as const)[i],
        damage: [15, 17, 20, 23, 33][i] + tier * (i === 4 ? 5 : 3),
        frames: { startup: Math.round(15.6 / speed) - 10, active: 8, recovery: 2 },
        hitstunMs: i === 4 ? 460 : 295, pushback: i === 4 ? 38 : 0, reach: Number((4.2 * reach).toFixed(2)),
        tags: i === 4 ? ['launch'] : [], note: ['试探距离，命中再续。', '可转挑空。', '连续命中触发共振。', '可派生绕背重击。', '击飞拉开距离，不能追击。'][i],
      })),
      derivations: branches.map(([trigger, label, damage, direction]) => ({
        trigger, nameZh: stage.name + '·' + label, damage: damage + tier * 6,
        minDamage: trigger === 'K_hold' ? 37 + tier * 4 : undefined,
        animClip: 'attack_4', frames: { startup: 9, active: 8, recovery: 6 }, hitstunMs: 560,
        knockback: { distance: direction === 'back' ? 52 : 9, direction, triggersVanishChase: true },
        tags: tier >= 1 ? ['super_armor'] : [],
        note: direction === 'up' ? '挑起后追击。' : direction === 'down' ? '将空中的对手打向地面。' : '命中后按普攻瞬移追击。',
      })),
      kiBlasts: (['tap', 'charged', 'moving'] as const).map(mode => ({
        mode, nameZh: stage.name + (mode === 'charged' ? '重弹' : mode === 'moving' ? '游射' : '星弹'),
        damagePerShot: (mode === 'charged' ? 40 : 12) + tier * 3, shotsPerInput: 1, maxBurst: 5,
        speed: 47 + tier * 3, homingDegPerSec: 35 + tier * 4, kiCostPerShot: 10,
        pierce: false, causesHitstun: mode === 'charged', note: mode === 'charged' ? '蓄满击飞。' : '牵制对手移动。',
      })),
      vanishChase: { inputWindowMs: 1050, maxChases: 3, kiCostPerChase: [100, 125, 150], damagePerChase: 32, dragonHomingKiCost: 30, defenderCounterWindowMs: 120, sparking: { extraChases: 0, kiCost: 0, sparkingGaugeCost: 8 }, note: '' },
      defense: { guardChip: { melee: 0.1, kiBlast: 0.25, beam: 0.35 },
        zCounter: { windowMs: 120, kiCost: 45, chainDecayMs: 0, minWindowMs: 60, maxExchanges: 4 },
        perception: { startupMs: 0, activeMs: 500, whiffRecoveryMs: 180, kiCost: 20, deflects: ['melee', 'ki_blast', 'barrage'], onMeleeCounterStunMs: 300 } },
    },
    skills: skillsFor(id, tier),
  };
}

export const GPT_FORMS = Object.fromEntries(GPT_ORDER.map((id, tier) => [id, makeForm(id, tier)])) as Record<GptFormId, FormDef>;

