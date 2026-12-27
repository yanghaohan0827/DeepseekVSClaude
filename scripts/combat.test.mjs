import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'vite';

// 通过项目已有的 Vite 加载游戏模块，不创建 WebGL 画布。
const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
const [fighters, types, bindings, { FighterAI }] = await Promise.all([
  vite.ssrLoadModule('/src/game/fighter.ts'),
  vite.ssrLoadModule('/src/game/types.ts'),
  vite.ssrLoadModule('/src/game/keyBindings.ts'),
  vite.ssrLoadModule('/src/game/ai.ts'),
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
