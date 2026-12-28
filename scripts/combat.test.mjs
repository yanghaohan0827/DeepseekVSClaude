import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'vite';
import { Bone, Group, Vector3 } from 'three';

// 通过项目已有的 Vite 加载游戏模块，不创建 WebGL 画布。
const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
const [fighters, types, bindings, { FighterAI }, { SparkingEngine }, { tryCastFormSkill }, { tryCastDeepSeekSkill }, motion, { makeStructure }, { wallContact }] = await Promise.all([
  vite.ssrLoadModule('/src/game/fighter.ts'),
  vite.ssrLoadModule('/src/game/types.ts'),
  vite.ssrLoadModule('/src/game/keyBindings.ts'),
  vite.ssrLoadModule('/src/game/ai.ts'),
  vite.ssrLoadModule('/src/game/engine.ts'),
  vite.ssrLoadModule('/src/game/formSkills.ts'),
  vite.ssrLoadModule('/src/game/deepseekSkills.ts'),
  vite.ssrLoadModule('/src/game/combatPose.ts'),
  vite.ssrLoadModule('/src/game/landscape.ts'),
  vite.ssrLoadModule('/src/game/wallContact.ts'),
]).finally(() => vite.close());

function fighter(id, form) {
  const f = new fighters.Fighter(types.FIGHTER_PROFILES[id], {});
  f.applyFormVisuals = f.applyDeepSeekFormVisuals = () => {};
  if (form) f.setForm(form);
  return f;
}

const forms = {
  claude: ['haiku', 'sonnet', 'opus', 'fable'],
  deepseek: ['flash', 'pro', 'r'],
  dragon: ['luna', 'terra', 'sol', 'astra'],
  gemini: ['hydrogen', 'helium', 'neon', 'carbon'],
};

test('普攻、不同起手的重击与突进使用伤害判定的时间轴', () => {
  const actor = fighter('dragon', 'luna');
  actor.rig.bones = { UpperArmR: new Bone(), UpperArmL: new Bone() };
  for (const duration of [.26, .32, .34, .36, .38, .40]) {
    actor.state = duration === .26 ? 'attack' : 'heavy_attack';
    actor.attackDuration = actor.stateTimer = duration;
    assert.equal(motion.attackPhase(actor), 0);
    actor.stateTimer = duration === .26 ? .16 : .28;
    assert.equal(motion.attackPhase(actor), .5);
    assert.equal(motion.poseStrike(actor, 0).contact, 1);
    actor.stateTimer = 0;
    assert.equal(motion.attackPhase(actor), 1);
    assert.equal(motion.poseStrike(actor, 0).advance, 0);
  }
  actor.state = 'rush_cinematic';
  actor.rushStrike = { index: 0, phase: .5, finisher: false };
  const { UpperArmR, UpperArmL } = actor.rig.bones;
  motion.poseStrike(actor, 0);
  assert.ok(UpperArmR.rotation.x < UpperArmL.rotation.x);
  actor.rushStrike.index++;
  motion.poseStrike(actor, 0);
  assert.ok(UpperArmL.rotation.x < UpperArmR.rotation.x);
});

test('骨骼混合保留上一帧显示姿态，不把动作偏移累加到原剪辑', () => {
  const bone = new Bone();
  const body = new Group();
  const actor = { state: 'idle', rig: { bones: { Hips: bone }, body } };
  const blender = new motion.PoseBlender();
  blender.sample(actor);
  bone.rotation.x = 1;
  bone.position.y = .8;
  blender.display(actor, 1/60, 0);
  blender.restore();
  assert.equal(bone.position.y, 0);
  assert.ok(Math.abs(bone.rotation.x) < 1e-6);
  blender.sample(actor);
  blender.display(actor, 1/60, 0);
  assert.ok(bone.rotation.x > 0 && bone.rotation.x < 1);
  blender.reset();
  assert.ok(Math.abs(bone.rotation.x) < 1e-6);
  assert.equal(bone.position.y, 0);
});

test('四个角色的单阶费用、四阶门槛和恰好够用的算力', () => {
  for (const [id, order] of Object.entries(forms)) {
    for (const [tier, form] of order.entries()) {
      const f = fighter(id, form);
      if (tier === order.length - 1) {
        assert.equal(f.canTransform('next').target, null);
        continue;
      }
      const cost = tier === 2 ? 2 : 1;
      f.blastStock = cost;
      if (tier === 2) {
        assert.equal(f.canTransform('next').ok, false);
        f.sparking = true;
        assert.equal(f.canTransform('next').ok, true);
        f.sparking = false;
      }
      f.hp = 400;
      f.updateTimers(1 / 60, false, false, 'next');
      assert.deepEqual(f.canTransform('next'), { ok: true, target: order[tier + 1], cost });
      f.blastStock = cost - 1;
      assert.equal(f.canTransform('next').ok, false);
    }
  }
});

test('跨帧跳阶只补差额，重复按键不重复支付或回气', () => {
  for (const [id, from, to, price] of [
    ['claude', 'haiku', 'opus', 2],
    ['claude', 'sonnet', 'fable', 3],
    ['deepseek', 'flash', 'r', 2],
  ]) {
    const f = fighter(id, from);
    f.hp = 400;
    f.blastStock = price;
    assert.deepEqual(f.canTransform('skip'), { ok: true, target: to, cost: price });
    const next = f.canTransform('next');
    f.spendBlastStock(next.cost);
    f.state = 'transform';
    f.pendingTransformTarget = next.target;
    f.trySkipPendingTransform();
    f.trySkipPendingTransform();
    assert.equal(f.blastStock, 0);
    assert.equal(f.applyPendingTransform(), true);
    assert.equal(f.applyPendingTransform(), false);
    assert.equal(f.ki, 140);
    f.state = 'idle';
    for (let i = 0; i < 179; i++) f.updateTimers(1 / 60);
    assert.equal(f.formId, to);
    assert.equal(f.blastStock, 0);
    f.updateTimers(0.05);
    assert.equal(f.formId, forms[id][0]);
  }
});

test('满算力扣费后不会自行返还', () => {
  const f = fighter('claude');
  f.addBlastStock(4);
  assert.equal(f.getHudState().blastStockProgress, 1);
  f.spendBlastStock(1);
  f.updateTimers(1 / 60);
  assert.equal(f.blastStock, 4);
});

test('四阶有效命中续时不超过 40 秒', () => {
  for (const id of ['dragon', 'gemini', 'claude']) {
    const f = fighter(id, forms[id][3]);
    f.blastStock = 4;
    f.registerHitDealt(0, 'skill');
    assert.equal(f.fableTimer, 25);
    for (let i = 0; i < 80; i++) {
      f.registerHitDealt(1, 'skill');
      f.updateTimers(0.5);
    }
    assert.equal(f.formId, forms[id][2]);
  }
});

test('被破防者的受击记录只累计实际扣血，破防与气竭重合时只计一次', () => {
  const f = fighter('claude');
  f.hp = 12;
  f.state = 'guard';
  f.ki = 1;
  f.takeDamage(100, 0.1, null, { guardCrush: true });
  assert.equal(f.guardBreaksTakenThisBattle, 1);
  assert.equal(f.damageTakenThisBattle, 11);
  f.takeDamage(100, 0.1, null, { guardable: false });
  assert.equal(f.damageTakenThisBattle, 12);
});

test('移动键不可重绑，战斗按键仍能互换', () => {
  const keys = { ...bindings.DEFAULT_KEY_BINDINGS };
  for (const code of bindings.MOVEMENT_KEYS) {
    assert.equal(bindings.assignKeyBinding(keys, 'transform', code), false);
  }
  assert.equal(bindings.assignKeyBinding(keys, 'transform', 'KeyJ'), true);
  assert.equal(keys.light, 'KeyL');
});

test('AI 警戒线同样适用于残血，低 Token 先聚气，资源够时可以升阶', () => {
  for (const mode of ['pve', 'hard', 'super_ai', 'training']) {
    for (const id of Object.keys(forms)) {
      const ai = new FighterAI();
      ai.rollFrame = () => true;
      const f = fighter(id);
      const foe = fighter(id === 'claude' ? 'deepseek' : 'claude');
      foe.pos.set(0, 0, 20);
      const decide = () => ai.computeInput(f, foe, 1 / 60, mode, 'aggressive');
      f.blastStock = 3;
      f.hp = 100;
      for (const tokens of [0, 99, 199]) {
        f.ki = tokens;
        const input = decide();
        assert.equal(input.transformAction, null);
        assert.equal(input.charge, true);
        assert.equal(input.skillSlotPressed, null);
        assert.equal(f.canTransform('next').ok, true); // 玩家的变身条件不受影响。
      }
      f.ki = 200;
      assert.equal(decide().transformAction, 'next');
      foe.pos.z = 4;
      assert.equal(decide().transformAction, null);
    }
  }
});

test('AI 按目标形态的维持费留足算力，第四阶也不透支', () => {
  for (const [id, order] of Object.entries(forms)) {
    const ai = new FighterAI();
    const foe = fighter(id === 'claude' ? 'deepseek' : 'claude');
    foe.pos.set(0, 0, 20);
    for (let i = 0; i < order.length - 1; i++) {
      const f = fighter(id, order[i]);
      const decide = () => ai.computeInput(f, foe, 1 / 60, 'super_ai');
      f.hp = 200;
      f.ki = 300;
      f.blastStock = f.nextTransformCost;
      const needed = Math.max(0, -f.getTokenDrainRate(order[i + 1])) * 8;
      if (needed > 0) {
        f.blastStockGauge = needed - 0.01;
        const input = decide();
        assert.equal(input.charge, true);
        assert.equal(input.transformAction, null);
      }
      f.blastStockGauge = needed + 0.01;
      assert.equal(decide().transformAction, 'next');
    }
  }
});

test('变身后的 AI 必杀和追击会预留 Token，爆气不受普通必杀费用限制', () => {
  for (const [id, order] of Object.entries(forms)) {
    const ai = new FighterAI();
    const f = fighter(id, order[1]);
    for (const slot of ['blast2_a', 'blast2_b']) {
      const cost = ai.getSkillInfo(f, slot).kiCost;
      f.ki = cost;
      assert.equal(ai.getSkillInfo(f, slot).ready, false);
      f.ki = cost + 110;
      assert.equal(ai.getSkillInfo(f, slot).ready, true);
      f.ki = 0;
      f.sparking = true;
      assert.equal(ai.getSkillInfo(f, slot).ready, true);
      f.sparking = false;
    }
    const foe = fighter(id === 'claude' ? 'deepseek' : 'claude');
    foe.pos.set(0, 0, 20);
    foe.state = 'knockback';
    f.vanishChaseWindow = 0.5;
    f.vanishChaseCount = 1;
    f.ki = 130;
    assert.equal(ai.computeInput(f, foe, 1 / 60, 'super_ai').attackPressed, false);
    f.ki = 240;
    assert.equal(ai.computeInput(f, foe, 1 / 60, 'super_ai').attackPressed, true);
  }
});

// 使用实际技能、战斗更新和场地物理，只替换声音、画面与地形采样。
function testWall(kind, width = 11, height = 32, id = 0) {
  const group = new Group();
  const shape = makeStructure(group, kind, width, height, id);
  const visualRadius = shape.radius * (kind === 'building' ? Math.SQRT2 : 1);
  return { group, kind, ...shape, pos: new Vector3(), state: 'intact', visualRadius };
}

test('所有战场实体的底座、立面、楼角和塔尖都在碰撞范围内', () => {
  for (const kind of ['building', 'prism', 'mountain', 'pillar']) {
    for (const [w,h,id] of [[6, 9, 0], [6.5, 24, 1], [9, 32, 8], [12, 44, 11]]) {
      const b = testWall(kind, w, h, id);
      const pos = new Vector3();
      for (const mesh of [b, ...b.group.children]) {
        const attr = mesh.geometry.attributes.position;
        for (let i = 0; i < attr.count; i++) {
          pos.fromBufferAttribute(attr, i);
          if (pos.y < 0) continue;
          assert.ok(wallContact(b, pos, .02, .01, .01), kind+' '+id+' '+pos.toArray());
        }
      }
    }
  }
});

test('贴墙推挤、瞬移至建筑中心和倒地后能脱离，破坏后可以通过', () => {
  const game = testArena();
  const f = fighter('dragon');
  const b = testWall('building');
  game.arena.destructibles.push(b);
  for (const state of ['idle', 'grabbed', 'knockdown', 'ko']) {
    for (const [x,z] of [[0,0], [6.4,6.4], [-6.4,6.4], [6.4,0]]) {
      f.state = state;
      f.pos.set(x, 0, z);
      game.resolveWalls(f);
      const clearance = ['knockdown','ko'].includes(state) ? 1.85 : 1.2;
      assert.ok(Math.hypot(Math.max(0,Math.abs(f.pos.x)-b.radius), Math.max(0,Math.abs(f.pos.z)-b.radius)) >= clearance-1e-5);
      const safe = f.pos.clone();
      game.resolveWalls(f);
      assert.ok(safe.equals(f.pos));
    }
  }
  for (const state of ['destroyed', 'falling']) {
    b.state = state;
    f.pos.set(0, 0, 0);
    game.resolveWalls(f);
    assert.equal(f.pos.length(), 0);
  }
});

test('贴墙抓取时两人一起退出墙面，换边顺序不影响抓取间距', () => {
  const g = testArena(), b = testWall('building');
  g.arena.destructibles.push(b);
  const a = fighter('dragon'), victim = fighter('gemini');
  a.state = 'grab_distill';
  victim.state = 'grabbed';
  for (const pair of [[a,victim], [victim,a]]) {
    a.pos.set(b.radius+1.4,0,0);
    victim.pos.set(b.radius+.22,.8,0);
    g.resolveWallPair(...pair);
    assert.ok(victim.pos.x >= b.radius+1.2-1e-6);
    assert.ok(Math.abs(a.pos.x-victim.pos.x-1.18) < 1e-6);
  }
});

test('低层挑檐有碰撞，退台和塔尖外的飞行空间可用', () => {
  const b = testWall('building');
  assert.ok(wallContact(b, new Vector3(6.2,3,0), .25));
  assert.equal(wallContact(b, new Vector3(6.2,30,0), .25), null);
  assert.ok(wallContact(b, new Vector3(0,35,0), .25));
  assert.equal(wallContact(b, new Vector3(0,40,0), .25), null);
});

function testArena() {
  const noop = () => {};
  return Object.assign(Object.create(SparkingEngine.prototype), {
    arena: { getGroundHeight: () => 0, destructibles: [], radius: 80 },
    effects: { spawnAfterimage: noop, setSpeedLines: noop, spawnHitSpark: noop, spawnShockwaveRing: noop, spawnLightPillar: noop },
    sound: { playWhoosh: noop, playDash: noop, playHit: noop, playExplosion: noop, playGuard: noop, playVanish: noop, playSparkingBurst: noop },
    callbacks: { onFlash: noop },
    hitstop: 0, fovPunch: 0, shakeIntensity: 0,
    isPlayer: () => false, showBanner: noop, emitHud: noop,
  });
}

test('连按 J 的五段普攻在 30 / 60 / 120 帧下逐段命中，第五段才击飞', () => {
  for (const [id, [form]] of Object.entries(forms)) {
    for (const fps of [30, 60, 120]) {
      const { game, self, foe } = meleeBattle(id, form);
      const dt = .8 / fps;
      game.startAttack(self, foe);
      let hits = 0;
      for (let i = 0; i < fps * 2 && self.state === 'attack'; i++) {
        const hp = foe.hp;
        // 故意在命中同一帧输入下一拳，检查连按不会跳过接触姿态。
        const press = !self.attackHasHit && self.stateTimer - dt < .16;
        game.updateFighter(self, foe, { attackPressed: press }, dt, true);
        game.resolveMeleeTrades(self, foe);
        game.resolveBodySeparation(self, foe);
        if (foe.hp < hp) {
          hits++;
          assert.equal(self.comboStep, hits);
          assert.equal(foe.state, hits < 5 ? 'hitstun' : 'knockback');
          assert.ok(motion.poseStrike(self, 0).contact > .95);
          assert.ok(self.pos.distanceTo(foe.pos) < 1.95);
        }
        foe.updateTimers(dt);
        game.applyPhysics(foe, dt);
      }
      assert.equal(hits, 5, `${id} @ ${fps}`);
      assert.equal(self.queuedLight, false);
    }
  }
});

function meleeBattle(id, form) {
  const game = testArena();
  const self = fighter(id, form);
  self.rig.bones = { Hips: new Bone(), Spine: new Bone(), Chest: new Bone(), UpLegR: new Bone() };
  const foe = fighter(id === 'deepseek' ? 'claude' : 'deepseek');
  Object.assign(game, { fighters: { [id]: self, [foe.profile.id]: foe }, playerId: id, enemyId: foe.profile.id });
  foe.yaw = Math.PI;
  foe.pos.z = 2.6;
  return { game, self, foe };
}

test('单按普攻不会自动续段，远距离挥空也不触发命中特效', () => {
  for (const distance of [2, 24]) {
    const { game, self, foe } = meleeBattle('dragon', 'luna');
    foe.pos.z = distance;
    game.startAttack(self, foe);
    for (let i = 0; i < 24 && self.state === 'attack'; i++) {
      game.updateFighter(self, foe, {}, 1/60, true);
      game.resolveMeleeTrades(self, foe);
      game.resolveBodySeparation(self, foe);
    }
    assert.equal(self.state, 'idle');
    assert.equal(self.comboStep, 1);
    assert.equal(game.hitstop > 0, distance === 2);
    assert.equal(foe.damageTakenThisBattle > 0, distance === 2);
  }
});

function rushBattle(id, form, slot = 'blast2_b') {
  const game = testArena();
  const self = fighter(id, form);
  const foe = fighter(id === 'deepseek' ? 'claude' : 'deepseek');
  self.ki = self.maxKi;
  self.sparking = slot === 'ultimate';
  // 留足高度，让向下终结击的额外落地伤害发生在测试窗口之外。
  self.pos.set(0, 16, 0);
  foe.pos.set(0, 19, 16);
  foe.yaw = Math.PI;
  const cast = self.isDeepSeek ? tryCastDeepSeekSkill : tryCastFormSkill;
  assert.ok(cast(self, foe, slot, game));
  assert.ok(self.activeRush);
  return { game, self, foe, rush: self.activeRush };
}

test('四角色突进在不同帧率下连续接敌、贴身命中，段数和伤害不变，终结后停止追击', () => {
  for (const move of [
    ['claude', 'haiku'], ['claude', 'sonnet', 'ultimate'], ['claude', 'opus'],
    ['deepseek', 'flash', 'ultimate'], ['deepseek', 'pro'], ['dragon', 'luna'], ['gemini', 'hydrogen'],
  ]) {
    for (const fps of [30, 60, 120]) {
      const { game, self, foe, rush } = rushBattle(...move);
      const dt = 0.8 / fps;
      let hits = 0;
      let finish;
      for (let frame = 0; frame < fps * 4 && self.state === 'rush_cinematic'; frame++) {
        const before = self.pos.clone();
        const hp = foe.hp;
        game.updateFighter(self, foe, {}, dt, true);
        assert.ok(self.pos.distanceTo(before) <= (hits ? 16 : rush.speed) * dt + 1e-6);
        if (hp > foe.hp) {
          assert.equal(self.rushStrike.index, hits++);
          assert.ok(Math.abs(self.rushStrike.phase - 0.5) < 1e-6);
          assert.ok(self.pos.distanceTo(foe.pos) < 1.4);
          if (hits === rush.totalHits) {
            assert.equal(foe.state, 'knockback');
            assert.ok(game.hitstop >= 0.09);
            finish = self.pos.clone();
          }
        }
        foe.updateTimers(dt);
        if (foe.freezeTimer <= 0) game.applyPhysics(foe, dt);
        game.resolveBodySeparation(self, foe);
        assert.ok(self.pos.distanceTo(foe.pos) >= 0.91);
      }
      assert.equal(hits, rush.totalHits);
      assert.ok(Math.abs(foe.damageTakenThisBattle - rush.totalDmg * foe.getEffectiveStats().damageTakenMul) < 1e-6);
      assert.equal(self.rushStrike, null);
      assert.ok(self.pos.distanceTo(finish) < 0.3);
    }
  }
});

test('突进被防时不扣后半段 Token，提前击倒时立即终止连击', () => {
  for (const guard of [true, false]) {
    const { game, self, foe, rush } = rushBattle('claude', 'haiku');
    const ki = self.ki;
    foe.pos.copy(self.pos).setZ(3);
    if (guard) {
      foe.state = 'guard';
      foe.ki = 200;
    } else {
      foe.hp = 1;
    }
    for (let i = 0; i < 12 && self.state === 'rush_cinematic'; i++) game.updateFighter(self, foe, {}, 1 / 60, true);
    assert.equal(self.ki, guard ? ki : ki - rush.pendingKiCost);
    assert.equal(foe.state, guard ? 'guard' : 'ko');
    assert.equal(foe.damageTakenThisBattle, guard ? 0 : 1);
    assert.equal(self.rushStrike, null);
  }
});

test('突进正面对撞进入对拼，连击中反制闪身可脱离且不再隔空受伤', () => {
  const clash = rushBattle('claude', 'haiku');
  clash.foe.setForm('pro');
  clash.foe.ki = clash.foe.maxKi;
  clash.foe.pos.copy(clash.self.pos).setZ(4);
  assert.ok(tryCastDeepSeekSkill(clash.foe, clash.self, 'blast2_b', clash.game));
  Object.assign(clash.game, {
    fighters: { claude: clash.self, deepseek: clash.foe }, playerId: 'claude', enemyId: 'deepseek',
  });
  assert.ok(clash.game.checkRushClash(clash.self, clash.foe));
  assert.equal(clash.game.phase, 'clash');
  assert.equal(clash.self.activeRush, null);
  assert.equal(clash.foe.activeRush, null);

  const { game, self, foe } = rushBattle('claude', 'haiku');
  foe.ki = 200;
  for (let i = 0; i < 45 && !foe.damageTakenThisBattle; i++) {
    game.updateFighter(self, foe, {}, 1 / 60, true);
    foe.updateTimers(1 / 60);
  }
  assert.equal(foe.state, 'hitstun');
  const hp = foe.hp;
  const pos = self.pos.clone();
  game.updateFighter(foe, self, { guardPressed: true }, 1 / 60, false);
  assert.equal(foe.state, 'idle');
  game.updateFighter(self, foe, {}, 1 / 60, true);
  assert.equal(self.rushStrike, null);
  assert.equal(self.pos.distanceTo(pos), 0);
  assert.equal(foe.hp, hp);
});
