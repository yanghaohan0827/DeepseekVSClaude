import type {
  DerivationTrigger,
  FormDef,
  GeminiFormId,
  SkillDef,
  SkillSlot,
  SkillType,
  StatusTag,
} from './movesetTypes';

export const GEMINI_ORDER: GeminiFormId[] = ['hydrogen', 'helium', 'neon', 'carbon'];
export const isGeminiForm = (id: string | null): id is GeminiFormId =>
  GEMINI_ORDER.some((f) => f === id);

const stages = {
  hydrogen: {
    name: '氢·轻跃',
    role: '灵动起手',
    color: '#6f8dff',
    core: '#e8f4ff',
    secondary: '#d4e2ff',
    moveSpeed: 15.8,
    dashSpeed: 39.0,
    kiChargeMul: 1.02,
    speed: 0.98,
    reach: 0.98,
    attackMul: 0.95,
    b2aCost: 200,
    b2bCost: 300,
    hits: ['星爪轻刺', '折光斜掠', '猫尾扫击', '旋身挑爪', '双星推掌'],
    skills: ['氢跃·量子猫步', '氢盾·星尘折射', '星芒棱镜束', '星猫掠影连爪', '微星齐射·氢爆雨'],
    ultimate: 'barrage' as SkillType,
    finisher: '凝聚 12 枚氢星折射弹，从左右星环齐射合拢追踪对手。',
  },
  helium: {
    name: '氦·蜂群',
    role: '省气并行',
    color: '#3ce0ff',
    core: '#e0ffff',
    secondary: '#b8f7ff',
    moveSpeed: 16.3,
    dashSpeed: 40.0,
    kiChargeMul: 1.04,
    speed: 1.05,
    reach: 1.02,
    attackMul: 0.95,
    b2aCost: 180,
    b2bCost: 270,
    hits: ['超流快刺', '双影连掠', '回旋氦踢', '分身挑击', '并联星爆'],
    skills: ['蜂群·并行分身', '超流·氦气稳态', '并行折射星束', '蜂群幻影乱舞', '蜂群矩阵·氦星暴'],
    ultimate: 'barrage' as SkillType,
    finisher: '呼应省气并行：展开双层星环，先后齐射 16 枚高追尾蜂群星弹覆盖全场。',
  },
  neon: {
    name: '氖·霓虹',
    role: '主力破防',
    color: '#ff66d9',
    core: '#fff0c4',
    secondary: '#ffd2f6',
    moveSpeed: 15.9,
    dashSpeed: 39.5,
    kiChargeMul: 1.0,
    speed: 1.08,
    reach: 1.06,
    attackMul: 0.97,
    b2aCost: 200,
    b2bCost: 300,
    hits: ['霓虹刺爪', '异瞳双切', '粉金旋踢', '星轨上挑', '霓虹合掌'],
    skills: ['霓虹·折光幻身', '霓虹·辉光星铠', '霓虹双色射线', '霓虹破阵十连', '双子星核·霓虹坠'],
    ultimate: 'energy_ball' as SkillType,
    finisher: '托起一颗粉红×金黄双色霓虹巨星核向前掷出，可与对方光束或巨球拼波。',
  },
  carbon: {
    name: '碳·星穹',
    role: '终极觉醒',
    color: '#b370ff',
    core: '#fff7d6',
    secondary: '#f0dbff',
    moveSpeed: 16.2,
    dashSpeed: 40.5,
    kiChargeMul: 1.02,
    speed: 1.13,
    reach: 1.1,
    attackMul: 0.99,
    b2aCost: 250,
    b2bCost: 350,
    hits: ['晶格突刺', '钻石交叉斩', '极光彗星踢', '星穹贯挑', '终焉合击'],
    skills: ['晶格·零误差预判', '金刚·碳晶穹盾', '碳晶·棱镜极光炮', '终极推演·十二星斩', '碳晶·极光终焉'],
    ultimate: 'beam' as SkillType,
    finisher: '展开钻石星穹双冠，双掌推出极宽幅棱镜极光束。半血或爆气可从 Neon 升阶，限时 25 秒、命中续时，单次上限 40 秒。',
  },
} as const;

const inputs: Record<SkillSlot, SkillDef['input']['tokens']> = {
  blast1_a: ['O', 'U'],
  blast1_b: ['Up', 'O', 'U'],
  blast2_a: ['O', 'I'],
  blast2_b: ['Up', 'O', 'I'],
  ultimate: ['Down', 'O', 'I'],
};

function skillsFor(id: GeminiFormId, tier: number): SkillDef[] {
  const stage = stages[id];
  const skills: SkillDef[] = [];
  function add(
    slot: SkillSlot,
    type: SkillType,
    nameEn: string,
    damage: number,
    hits: number,
    startup: number,
    active: number,
    recovery: number,
    note: string,
    pose: string,
  ) {
    const ultimate = slot === 'ultimate';
    const stock = slot === 'blast1_a' ? 1 : slot === 'blast1_b' ? 2 : 0;
    const cost = slot === 'blast2_a' ? stage.b2aCost : stage.b2bCost;
    const clash = type === 'beam' || type === 'energy_ball';
    const tags: StatusTag[] = [];
    if (type === 'rush_super' && tier >= 2) tags.push('guard_crush');
    if (type === 'barrage' || type === 'energy_ball') tags.push('homing');
    skills.push({
      id: `GEMINI_${id.toUpperCase()}_${slot.toUpperCase()}`,
      slot,
      type,
      nameZh: stage.skills[skills.length],
      nameEn,
      input: { tokens: inputs[slot] },
      requirement: { forms: [id], sparkingOnly: ultimate, usableInGuard: slot === 'blast1_b' },
      cost: ultimate
        ? { consumesSparking: true, kiAfterUse: 100 }
        : stock
          ? { blastStock: stock }
          : { ki: cost, sparkingGaugeIfSparking: cost / 10 },
      frames: { startup, active, recovery },
      hit: damage
        ? { totalDamage: damage, hits, guardable: true, chipRatio: 0.25, hitstunMs: 460, tags }
        : null,
      beamClash: {
        enabled: clash,
        clashPower: ultimate ? 1.35 + tier * 0.07 : 0.98 + tier * 0.08,
        mashEfficiency: 1 + tier * 0.03,
      },
      presentation: {
        animClips: [ultimate ? 'ult_charge' : 'super_charge'],
        camera: [],
        boneNotes: [pose],
        vfx: [],
        sfx: [],
      },
      designNote: note,
    });
  }

  const dodgeCount = 2 + Math.floor(tier / 2);
  add(
    'blast1_a',
    'buff',
    ['Quantum Step', 'Swarm Split', 'Prism Mirage', 'Lattice Predict'][tier],
    0,
    0,
    0,
    8,
    8,
    `获得 ${dodgeCount} 次自动残影闪避，持续 ${5.5 + tier} 秒。每次闪避仍需 Token。`,
    '侧身轻跃翘尾，留下星光残像。',
  );
  add(
    'blast1_b',
    'buff',
    ['Stardust Ward', 'Superfluid Shield', 'Neon Mantle', 'Diamond Dome'][tier],
    0,
    0,
    0,
    10,
    10,
    `可在防御中发动。获得 ${1.4 + tier * 0.4} 秒霸体并回充 ${38 + tier * 16} Token，仍会受伤。`,
    '双臂交叉护胸，震开蓝紫粉星环。',
  );
  add(
    'blast2_a',
    'beam',
    ['Prism Ray', 'Parallel Ray', 'Twin-Hue Beam', 'Aurora Cannon'][tier],
    [122, 134, 154, 184][tier],
    1,
    22 - tier,
    58 + tier * 4,
    0,
    tier === 1 ? '省气并行光束（仅需 180 Token），适合连段收尾。' : '中远距离星芒棱镜光束压制，起手可被打断。',
    '双手聚星至胸前，猫尾高扬前推光束。',
  );
  add(
    'blast2_b',
    'rush_super',
    ['Cat Blitz', 'Swarm Flurry', 'Neon Break', 'Final Deduction'][tier],
    [158, 174, 200, 234][tier],
    [7, 9, 10, 12][tier],
    0,
    72,
    16,
    `起手预付一半，命中后补扣。${tier === 1 ? 'Helium 形态享 9 折省气折扣（270 Token）。' : ''}${tier >= 2 ? '可破防。' : '对手可格挡突进。'}`,
    '高速猫步突袭，左右星爪交错连斩后双掌击飞。',
  );
  add(
    'ultimate',
    stage.ultimate,
    ['Hydrogen Shower', 'Helium Swarm', 'Neon Twin Core', 'Carbon Aurora'][tier],
    [242, 272, 314, 348][tier],
    tier === 0 ? 12 : tier === 1 ? 16 : 1,
    [24, 26, 34, 32][tier],
    [24, 28, 1, 112][tier],
    tier === 3 ? 0 : 24,
    stage.finisher,
    stage.finisher,
  );
  return skills;
}

const branches: [DerivationTrigger, string, number, 'up' | 'down' | 'back'][] = [
  ['K_tap', '折射掌', 33, 'back'],
  ['K_hold', '蓄势星碎', 71, 'back'],
  ['Up_K', '猫跃挑空', 38, 'up'],
  ['Down_K', '流星坠击', 40, 'down'],
  ['J1_K', '截星', 32, 'back'],
  ['J2_K', '折光挑', 37, 'up'],
  ['J3_K', '星尾劈', 41, 'down'],
  ['J4_K', '瞬影背袭', 45, 'back'],
  ['J5_K', '双星送击', 49, 'back'],
  ['Dash_J', '跃袭爪', 30, 'back'],
  ['Dash_K', '破阵闪', 57, 'back'],
];

function makeForm(id: GeminiFormId, tier: number): FormDef {
  const stage = stages[id];
  const { color, core, secondary } = stage;
  return {
    id,
    tier,
    nameZh: stage.name,
    nameEn: id.toUpperCase(),
    archetype: stage.role,
    stats: {
      attackMul: stage.attackMul,
      damageTakenMul: 1.02,
      moveSpeed: stage.moveSpeed,
      dashSpeed: stage.dashSpeed,
      kiChargeMul: stage.kiChargeMul,
      attackSpeedMul: stage.speed,
      reachMul: stage.reach,
      hitstunDealtMul: 1,
      knockbackTakenMul: 1 - tier * 0.04,
      comboMaxHits: 5,
      sparkingComboCap: 15,
      blastStockRegenMul: 1,
      kiDrainPerSec: 0,
      sparkingDrainMul: 1,
    },
    passive: {
      nameZh: '元素共鸣',
      nameEn: 'Elemental Resonance',
      params: { refund: 15 + tier * 6 },
      description:
        `同一连段内每命中三次近战，恢复 ${15 + tier * 6} Token。` +
        (tier === 1 ? ' Helium 专属：必杀享 9 折省气折扣。' : '') +
        (tier >= 2 ? ' 重击起手获得霸体，突进必杀可破防。' : '') +
        (tier === 3
          ? ' 每次共鸣额外积累 0.10 格算力。半血或爆气时可从 Neon 升阶，持续 25 秒，命中续 0.5 秒，上限 40 秒，到期退回 Neon。'
          : ''),
    },
    maintenance:
      id === 'carbon'
        ? { kiDrainPerSec: 0, timeLimitMs: 25000, timeExtendPerHitMs: 500, timeLimitMaxMs: 40000 }
        : { kiDrainPerSec: 0 },
    visual: {
      celUniforms: {
        uPrimaryColor: color,
        uAccentColor: color,
        uSecondaryColor: secondary,
        uShadowTint: '#7a70b8',
      },
      outline: { color: '#251e45', glowColor: color, thicknessMul: 1 },
      aura: {
        core,
        outer: color,
        scale: 1 + tier * 0.07,
        noiseSpeed: 1 + tier * 0.12,
        baseOpacity: tier === 3 ? 0.28 : 0.21,
        hueCycle: id === 'carbon',
      },
      emblem: { builder: id, color, accent: core, rotationSpeed: 0.26 + tier * 0.12 },
      groundRingColor: color,
      particles: { kind: 'star', color, color2: core, count: 8 + tier * 2, note: '' },
      afterimage: { onMoveHz: id === 'helium' ? 8 : 6, color, fadeMs: 250 },
      pose: {
        bodyScale: 1,
        hoverOffset: [0.03, 0.05, 0.1, 0.16][tier],
        idleBobAmp: 0.05 + tier * 0.014,
        animTimeScale: stage.speed,
      },
      post: {
        bloomBoost: id === 'carbon' ? 0.18 : 0,
        chromaticAberration: 0,
        fovOffset: 0,
        desaturateWorld: 0,
      },
      sfx: { voicePitch: 1.04, ambienceLoop: '' },
    },
    basics: {
      combo: stage.hits.map((nameZh, i) => ({
        index: i + 1,
        nameZh,
        animClip: (['attack_1', 'attack_2', 'attack_3', 'attack_4', 'attack_1'] as const)[i],
        damage: [14, 16, 18, 21, 30][i] + Math.round(tier * (i === 4 ? 4 : 2.5)),
        frames: { startup: Math.max(4, Math.round(16.2 / stage.speed) - 9), active: 8, recovery: 2 },
        hitstunMs: i === 4 ? 465 : 295,
        pushback: i === 4 ? 38 : 0,
        reach: Number((4.1 * stage.reach).toFixed(2)),
        tags: i === 4 ? ['launch'] : [],
        note: ['轻快起手。', '可接挑空追击。', '命中三次触发元素共鸣。', '可派生瞬影背袭。', '双星击飞拉开距离。'][i],
      })),
      derivations: branches.map(([trigger, label, damage, direction]) => ({
        trigger,
        nameZh: `${stage.name.split('·')[0]}·${label}`,
        damage: damage + tier * 5,
        minDamage: trigger === 'K_hold' ? 35 + tier * 3 : undefined,
        animClip: 'attack_4',
        frames: { startup: 9, active: 8, recovery: 6 },
        hitstunMs: 560,
        knockback: { distance: direction === 'back' ? 52 : 9, direction, triggersVanishChase: true },
        tags: tier >= 2 ? ['super_armor'] : [],
        note: direction === 'up' ? '挑空后可追击。' : direction === 'down' ? '将空中对手打向地面。' : '命中后按普攻瞬移追击。',
      })),
      kiBlasts: (['tap', 'charged', 'moving'] as const).map((mode) => ({
        mode,
        nameZh: `${stage.name.split('·')[0]}${mode === 'charged' ? '重星弹' : mode === 'moving' ? '折星弹' : '星弹'}`,
        damagePerShot: (mode === 'charged' ? 36 : 11) + tier * 2,
        shotsPerInput: 1,
        maxBurst: 5,
        speed: 46 + tier * 2.5,
        homingDegPerSec: 32 + tier * 4,
        kiCostPerShot: 10,
        pierce: false,
        causesHitstun: mode === 'charged',
        note: mode === 'charged' ? '蓄满击飞。' : '灵动星芒牵制。',
      })),
      vanishChase: {
        inputWindowMs: 1050,
        maxChases: 3,
        kiCostPerChase: [100, 125, 150],
        damagePerChase: 32,
        dragonHomingKiCost: 30,
        defenderCounterWindowMs: 120,
        sparking: { extraChases: 0, kiCost: 0, sparkingGaugeCost: 8 },
        note: '',
      },
      defense: {
        guardChip: { melee: 0.1, kiBlast: 0.25, beam: 0.35 },
        zCounter: { windowMs: 120, kiCost: 45, chainDecayMs: 0, minWindowMs: 60, maxExchanges: 4 },
        perception: {
          startupMs: 0,
          activeMs: 500,
          whiffRecoveryMs: 180,
          kiCost: 20,
          deflects: ['melee', 'ki_blast', 'barrage'],
          onMeleeCounterStunMs: 300,
        },
      },
    },
    skills: skillsFor(id, tier),
  };
}

export const GEMINI_FORMS = Object.fromEntries(
  GEMINI_ORDER.map((id, tier) => [id, makeForm(id, tier)]),
) as Record<GeminiFormId, FormDef>;
