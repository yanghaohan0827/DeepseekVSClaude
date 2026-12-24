import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { DeepSeekFormId } from './data/deepseekData';
import type { FormId } from './data/movesetTypes';
import type { AnyFormId, FighterProfile } from './types';
import {
  createAuraShellMaterial,
  createCelMaterial,
  createOutlineMaterial,
  createTexturedCelMaterial,
} from './shaders';

export interface RiceBowlRig {
  group: THREE.Group;
  bowlMat: THREE.MeshStandardMaterial;
  rimMat: THREE.MeshBasicMaterial;
  accentMat: THREE.MeshBasicMaterial;
  riceMat: THREE.MeshStandardMaterial;
  chopstickMat: THREE.MeshStandardMaterial;
  steamPoints: THREE.Points;
  steamMat: THREE.PointsMaterial;
  steamBaseOffsets: Float32Array;
}

export interface StatusVfxRig {
  group: THREE.Group;
  chargeRing: THREE.Mesh;
  chargeRingMat: THREE.MeshBasicMaterial;
  breakRing: THREE.Mesh;
  armorHex: THREE.Mesh;
  tidalDome: THREE.Mesh;
  dodgeOrbs: THREE.Mesh[];
  counterSigil: THREE.Group;
  overclockRings: THREE.Group;
}

export type RigBoneName =
  | 'Hips'
  | 'Spine'
  | 'Chest'
  | 'Neck'
  | 'Head'
  | 'UpperArmL'
  | 'ForeArmL'
  | 'UpperArmR'
  | 'ForeArmR'
  | 'HandR'
  | 'UpLegL'
  | 'LegL'
  | 'UpLegR'
  | 'LegR';

export interface LoadedFighterRig {
  root: THREE.Group; // 整体位置与朝向
  body: THREE.Group; // 轻量位移/侧倾/震颤增强（主动作由骨骼动画驱动）
  mesh: THREE.SkinnedMesh | THREE.Mesh;
  mixer: THREE.AnimationMixer | null;
  actions: Record<string, THREE.AnimationAction>;
  bones: Partial<Record<RigBoneName, THREE.Object3D>>;
  celMat: THREE.ShaderMaterial;
  outlineMat: THREE.ShaderMaterial;
  baseOutlineThickness: number;
  auraMat: THREE.ShaderMaterial;
  auraMesh: THREE.Mesh;
  groundRing: THREE.Mesh;
  contactShadow: THREE.Mesh; // 贴地软阴影圈（消除角色浮空感）
  emblemGroup: THREE.Group; // 当前激活的背后能量光环
  formEmblems?: Partial<Record<AnyFormId, THREE.Group>>; // CLAUDE 四形态 / DEEPSEEK 三形态专属背环
  riceBowlRig?: RiceBowlRig; // DeepSeek 独立可拆卸白米饭碗挂件
  statusVfx: StatusVfxRig; // 常驻 3D Buff / Counter / 蓄力进度 / 碎盾标记
  ghostGeometry: THREE.BufferGeometry; // 供残影复用
}

const loader = new GLTFLoader();

const ONE_SHOT_CLIPS = new Set([
  'attack_1',
  'attack_2',
  'attack_3',
  'attack_4',
  'blast',
  'hitstun',
  'ko',
]);

function createDragonEmblem(color: string, accent: string): THREE.Group {
  const g = new THREE.Group();
  const mat1 = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.78,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mat2 = new THREE.MeshBasicMaterial({
    color: accent,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  // 六芒星魔法阵外环 + 交错菱光
  const outer = new THREE.Mesh(new THREE.RingGeometry(0.68, 0.75, 48), mat1);
  const inner = new THREE.Mesh(new THREE.RingGeometry(0.44, 0.49, 6), mat2);
  const inner2 = new THREE.Mesh(new THREE.RingGeometry(0.44, 0.49, 6), mat2);
  inner2.rotation.z = Math.PI / 6;
  const halo = new THREE.Mesh(new THREE.TorusGeometry(0.84, 0.025, 8, 48), mat2);
  halo.rotation.set(0.45, -0.35, 0);
  g.add(outer, inner, inner2, halo);
  g.position.set(0, 1.26, -0.58);
  return g;
}

/** 高精度绘制 Claude 放射星标 Canvas 贴图（coral/amber 圆头不对称 12 芒特征） */
function makeClaudeStarTexture(tintHex: string, coreHex: string, rayCount: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const cx = 256;
  const cy = 256;

  // 柔和放射底晕
  const glow = ctx.createRadialGradient(cx, cy, 12, cx, cy, 220);
  glow.addColorStop(0, coreHex);
  glow.addColorStop(0.42, tintHex);
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(cx, cy, 220, 0, Math.PI * 2);
  ctx.fill();

  // 标志性圆头放射条纹（带微自然长度差）
  ctx.save();
  ctx.translate(cx, cy);
  ctx.lineCap = 'round';
  for (let i = 0; i < rayCount; i++) {
    const a = (i / rayCount) * Math.PI * 2 + (i % 3) * 0.04;
    const len = i % 2 === 0 ? 182 : 148;
    const w = i % 2 === 0 ? 30 : 24;
    ctx.save();
    ctx.rotate(a);
    ctx.strokeStyle = i % 2 === 0 ? coreHex : tintHex;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(len, 0);
    ctx.stroke();
    ctx.restore();
  }
  // 中心圆融核心
  ctx.fillStyle = coreHex;
  ctx.beginPath();
  ctx.arc(0, 0, 42, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 高精度绘制 DeepSeek 游弋蓝鲸轮廓徽记 Canvas 贴图 */
function makeDeepSeekWhaleTexture(bodyHex: string, glowHex: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  const cx = 256;
  const cy = 266;

  // 外围声纳柔光
  const bg = ctx.createRadialGradient(cx, cy, 18, cx, cy, 215);
  bg.addColorStop(0, glowHex);
  bg.addColorStop(0.5, 'rgba(40, 140, 255, 0.35)');
  bg.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.arc(cx, cy, 215, 0, Math.PI * 2);
  ctx.fill();

  // 圆润鲸鱼剪影（头部向左下，尾部向右上方翘起）
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = bodyHex;
  ctx.shadowColor = glowHex;
  ctx.shadowBlur = 18;
  ctx.beginPath();
  ctx.moveTo(-148, 22);
  ctx.bezierCurveTo(-150, -78, -50, -118, 42, -74);
  ctx.bezierCurveTo(86, -52, 108, -10, 134, -22);
  // 上翘鲸尾双叶
  ctx.bezierCurveTo(148, -68, 178, -92, 198, -66);
  ctx.bezierCurveTo(176, -34, 162, -16, 158, -4);
  ctx.bezierCurveTo(186, 14, 196, 48, 172, 62);
  ctx.bezierCurveTo(146, 52, 134, 24, 118, 20);
  // 圆润肚腹曲线
  ctx.bezierCurveTo(72, 92, -46, 114, -124, 66);
  ctx.bezierCurveTo(-142, 54, -148, 38, -148, 22);
  ctx.closePath();
  ctx.fill();

  // 腹侧亮白鳍弧与萌眼高光
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#e8f9ff';
  ctx.beginPath();
  ctx.arc(-84, 6, 14, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(232, 249, 255, 0.8)';
  ctx.lineWidth = 10;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(-18, 18, 72, 0.35, 1.55);
  ctx.stroke();

  // 头顶喷泉水珠星点
  ctx.fillStyle = glowHex;
  for (const [px, py, pr] of [[-48, -112, 11], [-22, -138, 15], [10, -122, 9]]) {
    ctx.beginPath();
    ctx.arc(px, py, pr, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createClaudeFormEmblems(): Record<FormId, THREE.Group> {
  const mkMat = (color: string, opacity: number) =>
    new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

  // 1) haiku: 简约暖橙色单环圆圈
  const haiku = new THREE.Group();
  haiku.add(new THREE.Mesh(new THREE.RingGeometry(0.60, 0.68, 48), mkMat('#ff7a2b', 0.86)));
  haiku.add(new THREE.Mesh(new THREE.RingGeometry(0.73, 0.755, 48), mkMat('#ffd480', 0.55)));
  haiku.position.set(0, 1.28, -0.58);

  // 2) sonnet: 橙圈内逐渐生长出 Claude 标志放射星芒（6 瓣雏形）
  const sonnet = new THREE.Group();
  sonnet.add(new THREE.Mesh(new THREE.RingGeometry(0.68, 0.76, 48), mkMat('#ff9933', 0.88)));
  const sStarMat = new THREE.MeshBasicMaterial({
    map: makeClaudeStarTexture('#ff8b2e', '#fff2c2', 6),
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  sonnet.add(new THREE.Mesh(new THREE.PlaneGeometry(1.16, 1.16), sStarMat));
  sonnet.position.set(0, 1.30, -0.60);

  // 3) opus: 完整 Claude 12 芒标志徽章！
  const opus = new THREE.Group();
  const oStarMat = new THREE.MeshBasicMaterial({
    map: makeClaudeStarTexture('#e85f28', '#ffcf70', 12),
    transparent: true,
    opacity: 0.98,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  opus.add(new THREE.Mesh(new THREE.PlaneGeometry(1.58, 1.58), oStarMat));
  opus.add(new THREE.Mesh(new THREE.RingGeometry(0.78, 0.87, 48), mkMat('#ff6a26', 0.88)));
  opus.position.set(0, 1.32, -0.62);

  // 4) fable: 完整 Claude 12 芒星标 + 双层星轨细环 + 8 枚漂浮星尘菱晶华丽修饰！
  const fable = new THREE.Group();
  const fStarMat = new THREE.MeshBasicMaterial({
    map: makeClaudeStarTexture('#b88bff', '#fff1d2', 12),
    transparent: true,
    opacity: 0.98,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  fable.add(new THREE.Mesh(new THREE.PlaneGeometry(1.66, 1.66), fStarMat));
  fable.add(new THREE.Mesh(new THREE.RingGeometry(0.84, 0.92, 48), mkMat('#ffd480', 0.92)));
  const orbit1 = new THREE.Mesh(new THREE.TorusGeometry(1.06, 0.022, 8, 56), mkMat('#c5a3ff', 0.92));
  orbit1.rotation.set(0.58, 0.35, 0.1);
  const orbit2 = new THREE.Mesh(new THREE.TorusGeometry(1.14, 0.018, 8, 56), mkMat('#9ff3ff', 0.88));
  orbit2.rotation.set(-0.52, -0.4, 0.25);
  fable.add(orbit1, orbit2);
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const gem = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.08, 0),
      mkMat(i % 2 === 0 ? '#ffe6a6' : '#9ff3ff', 0.95)
    );
    gem.position.set(Math.cos(a) * 1.06, Math.sin(a) * 1.06, 0.05);
    fable.add(gem);
  }
  fable.position.set(0, 1.36, -0.66);

  return { haiku, sonnet, opus, fable };
}

function createDeepSeekFormEmblems(): Record<DeepSeekFormId, THREE.Group> {
  const mkMat = (color: string, opacity: number) =>
    new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

  // 1) flash: 简约冰蓝色单环圆圈
  const flash = new THREE.Group();
  flash.add(new THREE.Mesh(new THREE.RingGeometry(0.60, 0.68, 48), mkMat('#5cd8ff', 0.88)));
  flash.add(new THREE.Mesh(new THREE.RingGeometry(0.73, 0.755, 48), mkMat('#ccf7ff', 0.55)));
  flash.position.set(0, 1.28, -0.58);

  // 2) pro: 原版 DeepSeek 蓝鲸轮廓标志 + 潮汐声纳外环！
  const pro = new THREE.Group();
  const pWhaleMat = new THREE.MeshBasicMaterial({
    map: makeDeepSeekWhaleTexture('#2c82f2', '#90ecff'),
    transparent: true,
    opacity: 0.98,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  pro.add(new THREE.Mesh(new THREE.PlaneGeometry(1.52, 1.52), pWhaleMat));
  pro.add(new THREE.Mesh(new THREE.RingGeometry(0.76, 0.84, 48), mkMat('#38a8ff', 0.86)));
  pro.position.set(0, 1.30, -0.60);

  // 3) r: 原版鲸鱼标志 + 黑金紫曜三层思考链轨道环 + 6 枚算力菱晶华丽修饰版！
  const r = new THREE.Group();
  const rWhaleMat = new THREE.MeshBasicMaterial({
    map: makeDeepSeekWhaleTexture('#7b62ff', '#ffe6a6'),
    transparent: true,
    opacity: 0.98,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  r.add(new THREE.Mesh(new THREE.PlaneGeometry(1.62, 1.62), rWhaleMat));
  r.add(new THREE.Mesh(new THREE.RingGeometry(0.80, 0.88, 48), mkMat('#ffe6a6', 0.94)));
  r.add(new THREE.Mesh(new THREE.RingGeometry(0.98, 1.04, 6), mkMat('#b994ff', 0.82)));
  const rOrbit1 = new THREE.Mesh(new THREE.TorusGeometry(1.08, 0.024, 8, 56), mkMat('#ffe6a6', 0.92));
  rOrbit1.rotation.set(0.55, 0.42, 0.15);
  const rOrbit2 = new THREE.Mesh(new THREE.TorusGeometry(1.16, 0.02, 8, 56), mkMat('#b994ff', 0.88));
  rOrbit2.rotation.set(-0.55, 0.38, -0.2);
  r.add(rOrbit1, rOrbit2);
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    const gem = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.085, 0),
      mkMat(i % 2 === 0 ? '#ffe6a6' : '#8be8ff', 0.96)
    );
    gem.position.set(Math.cos(a) * 1.08, Math.sin(a) * 1.08, 0.05);
    r.add(gem);
  }
  r.position.set(0, 1.35, -0.66);

  return { flash, pro, r };
}

/** 常驻 3D 增幅/反制/蓄力进度/碎盾状态可视化挂件（零碰撞，直观呈现所有 Buff！） */
function createStatusVfxRig(): StatusVfxRig {
  const group = new THREE.Group();

  // 1) 3D 蓄力进度环（长按 J）
  const chargeRingMat = new THREE.MeshBasicMaterial({
    color: '#67e7ff',
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const chargeRing = new THREE.Mesh(new THREE.RingGeometry(1.0, 1.18, 48), chargeRingMat);
  chargeRing.rotation.x = -Math.PI / 2;
  chargeRing.position.y = 0.25;
  chargeRing.visible = false;
  group.add(chargeRing);

  // 2) 碎盾裂纹标记环（GUARD BREAK! +20% 增伤期）
  const breakRing = new THREE.Mesh(
    new THREE.RingGeometry(1.1, 1.32, 6),
    new THREE.MeshBasicMaterial({
      color: '#ff6454',
      transparent: true,
      opacity: 0.85,
      wireframe: false,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  breakRing.position.y = 1.15;
  breakRing.visible = false;
  group.add(breakRing);

  // 3) 巨著霸体六边金盾环
  const armorHex = new THREE.Mesh(
    new THREE.TorusGeometry(1.38, 0.08, 6, 6),
    new THREE.MeshBasicMaterial({
      color: '#ffbe3b',
      transparent: true,
      opacity: 0.86,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  armorHex.position.y = 1.15;
  armorHex.visible = false;
  group.add(armorHex);

  // 4) 潮汐壁垒声纳护盾球
  const tidalDome = new THREE.Mesh(
    new THREE.SphereGeometry(1.62, 18, 14),
    new THREE.MeshBasicMaterial({
      color: '#46c6ff',
      transparent: true,
      opacity: 0.22,
      wireframe: false,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  tidalDome.position.y = 1.15;
  tidalDome.visible = false;
  group.add(tidalDome);

  // 5) 残影自动闪避羽点（最多 5 颗）
  const dodgeOrbs: THREE.Mesh[] = [];
  for (let i = 0; i < 5; i++) {
    const orb = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.14, 0),
      new THREE.MeshBasicMaterial({
        color: '#ffe8a3',
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    orb.visible = false;
    group.add(orb);
    dodgeOrbs.push(orb);
  }

  // 6) 反制架势紫/金法阵（韵律感知 / 故事改写 / 因果回响）
  const counterSigil = new THREE.Group();
  const sigilRing = new THREE.Mesh(
    new THREE.RingGeometry(1.05, 1.16, 4),
    new THREE.MeshBasicMaterial({
      color: '#c88aff',
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const sigilInner = new THREE.Mesh(
    new THREE.RingGeometry(0.75, 0.84, 4),
    new THREE.MeshBasicMaterial({
      color: '#ffe6a6',
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  sigilInner.rotation.z = Math.PI / 4;
  counterSigil.add(sigilRing, sigilInner);
  counterSigil.position.set(0, 1.15, 0.35);
  counterSigil.visible = false;
  group.add(counterSigil);

  // 7) 思考链超频 / 高温过载双螺旋数据流光环
  const overclockRings = new THREE.Group();
  const oc1 = new THREE.Mesh(
    new THREE.TorusGeometry(1.26, 0.032, 6, 36),
    new THREE.MeshBasicMaterial({
      color: '#b994ff',
      transparent: true,
      opacity: 0.82,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  oc1.rotation.set(0.72, 0.2, 0);
  const oc2 = new THREE.Mesh(
    new THREE.TorusGeometry(1.38, 0.028, 6, 36),
    new THREE.MeshBasicMaterial({
      color: '#ffe6a6',
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  oc2.rotation.set(-0.68, -0.3, 0);
  overclockRings.add(oc1, oc2);
  overclockRings.position.y = 1.18;
  overclockRings.visible = false;
  group.add(overclockRings);

  return {
    group,
    chargeRing,
    chargeRingMat,
    breakRing,
    armorHex,
    tidalDome,
    dodgeOrbs,
    counterSigil,
    overclockRings,
  };
}

/** 独立可拆卸白米饭碗挂件（不改本体 SkinnedMesh / 无碰撞 / 可随 ricePersona 一键关闭） */
function createRiceBowlRig(): RiceBowlRig {
  const group = new THREE.Group();

  // 旋转体瓷碗（外径 ~0.16m，缩放适当以便 3D 远近景都可爱清晰）
  const pts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.068, 0.0),
    new THREE.Vector2(0.062, 0.018),
    new THREE.Vector2(0.115, 0.042),
    new THREE.Vector2(0.152, 0.11),
    new THREE.Vector2(0.162, 0.145),
    new THREE.Vector2(0.150, 0.145),
    new THREE.Vector2(0.136, 0.105),
    new THREE.Vector2(0.088, 0.045),
    new THREE.Vector2(0.0, 0.036),
  ];
  const bowlGeo = new THREE.LatheGeometry(pts, 24);
  const bowlMat = new THREE.MeshStandardMaterial({
    color: '#f5fdff',
    roughness: 0.25,
    metalness: 0.08,
  });
  const bowl = new THREE.Mesh(bowlGeo, bowlMat);
  group.add(bowl);

  // 碗沿色圈
  const rimMat = new THREE.MeshBasicMaterial({ color: '#67e7ff' });
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.156, 0.011, 8, 28), rimMat);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.142;
  group.add(rim);

  // 碗身纹饰腰线
  const accentMat = new THREE.MeshBasicMaterial({ color: '#2ca7f0' });
  const stripe = new THREE.Mesh(new THREE.TorusGeometry(0.132, 0.008, 6, 28), accentMat);
  stripe.rotation.x = Math.PI / 2;
  stripe.position.y = 0.086;
  group.add(stripe);

  // 冒尖白米饭堆
  const riceMat = new THREE.MeshStandardMaterial({
    color: '#fff7e8',
    roughness: 0.72,
    metalness: 0.0,
    emissive: '#fff4da',
    emissiveIntensity: 0.14,
  });
  const riceGeo = new THREE.SphereGeometry(0.138, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.58);
  const rice = new THREE.Mesh(riceGeo, riceMat);
  rice.scale.set(1, 0.76, 1);
  rice.position.y = 0.125;
  group.add(rice);

  // 一双漆筷
  const chopstickMat = new THREE.MeshStandardMaterial({ color: '#1b3a66', roughness: 0.35 });
  for (const offset of [-0.014, 0.016]) {
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.009, 0.34, 6), chopstickMat);
    stick.position.set(0.06 + offset, 0.21, 0.02);
    stick.rotation.set(0.18, 0.12, -0.58 + offset * 2.5);
    group.add(stick);
  }

  // 热汽粒子（22 粒，按形态调整 visible 高度与颜色）
  const count = 22;
  const positions = new Float32Array(count * 3);
  const baseOffsets = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 * 2.3;
    const r = 0.02 + (i % 5) * 0.024;
    baseOffsets[i * 3 + 0] = Math.cos(a) * r;
    baseOffsets[i * 3 + 1] = (i / count) * 0.32;
    baseOffsets[i * 3 + 2] = Math.sin(a) * r;
    positions[i * 3 + 0] = baseOffsets[i * 3 + 0];
    positions[i * 3 + 1] = 0.21 + baseOffsets[i * 3 + 1];
    positions[i * 3 + 2] = baseOffsets[i * 3 + 2];
  }
  const steamGeo = new THREE.BufferGeometry();
  steamGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const steamMat = new THREE.PointsMaterial({
    color: '#ecfdff',
    size: 0.055,
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const steamPoints = new THREE.Points(steamGeo, steamMat);
  group.add(steamPoints);

  group.position.set(0.32, 0.96, 0.38);
  group.visible = false;

  return {
    group,
    bowlMat,
    rimMat,
    accentMat,
    riceMat,
    chopstickMat,
    steamPoints,
    steamMat,
    steamBaseOffsets: baseOffsets,
  };
}

export async function loadFighterRig(
  profile: FighterProfile,
  onProgress?: (loaded: number, total: number) => void
): Promise<LoadedFighterRig> {
  const gltf = await new Promise<Awaited<ReturnType<GLTFLoader['loadAsync']>>>((resolve, reject) => {
    loader.load(
      profile.modelUrl,
      (res) => resolve(res),
      (evt) => {
        if (onProgress) onProgress(evt.loaded, evt.total || 0);
      },
      (err) => reject(err)
    );
  });
  let foundSkinned: THREE.SkinnedMesh | null = null;
  let foundMesh: THREE.Mesh | null = null;
  const boneNames = new Set<string>([
    'Hips',
    'Spine',
    'Chest',
    'Neck',
    'Head',
    'UpperArmL',
    'ForeArmL',
    'UpperArmR',
    'ForeArmR',
    'HandR',
    'UpLegL',
    'LegL',
    'UpLegR',
    'LegR',
  ]);
  const bones: Partial<Record<RigBoneName, THREE.Object3D>> = {};
  gltf.scene.traverse((obj) => {
    if (obj.name && boneNames.has(obj.name)) {
      bones[obj.name as RigBoneName] = obj;
    }
    if ((obj as THREE.SkinnedMesh).isSkinnedMesh && !foundSkinned) {
      foundSkinned = obj as THREE.SkinnedMesh;
    } else if ((obj as THREE.Mesh).isMesh && !foundMesh) {
      foundMesh = obj as THREE.Mesh;
    }
  });

  const skinned = foundSkinned as THREE.SkinnedMesh | null;
  const activeMesh = skinned ?? (foundMesh as THREE.Mesh | null);
  if (!activeMesh) {
    throw new Error(`No mesh found in ${profile.modelUrl}`);
  }

  const geometry = activeMesh.geometry;
  // 保留 convert-stl.mjs 中预计算的高质量面积加权平滑法线与折痕 AO 顶点色
  if (!geometry.getAttribute('normal')) {
    geometry.computeVertexNormals();
  }

  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  // 赛璐珞主材质：若模型自带彩色 PBR 贴图则使用带贴图赛璐珞材质，否则使用分区程序化赛璐珞材质
  const origMat = Array.isArray(activeMesh.material) ? activeMesh.material[0] : activeMesh.material;
  const baseColorMap = (origMat as THREE.MeshStandardMaterial | undefined)?.map ?? null;
  const celMat = baseColorMap
    ? createTexturedCelMaterial(profile, baseColorMap)
    : createCelMaterial(profile);
  const baseOutlineThickness = baseColorMap ? 0.008 : 0.01;
  const outlineMat = createOutlineMaterial(profile, baseOutlineThickness);

  let mesh: THREE.SkinnedMesh | THREE.Mesh;
  if (skinned) {
    mesh = skinned;
    skinned.material = celMat;
    skinned.castShadow = true;
    skinned.receiveShadow = true;
    skinned.frustumCulled = false;

    // 背面描边壳：共享同一个 skeleton 与 bindMatrix，完美跟随骨骼动画！
    const outlineMesh = new THREE.SkinnedMesh(geometry, outlineMat);
    outlineMesh.bind(skinned.skeleton, skinned.bindMatrix);
    outlineMesh.frustumCulled = false;
    outlineMesh.castShadow = false;
    outlineMesh.receiveShadow = false;
    (skinned.parent ?? gltf.scene).add(outlineMesh);

    body.add(gltf.scene);
  } else {
    mesh = new THREE.Mesh(geometry.clone(), celMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    body.add(mesh);

    const outlineMesh = new THREE.Mesh(mesh.geometry, outlineMat);
    body.add(outlineMesh);
  }

  // 初始化骨骼动画混合器与全部动作剪辑
  let mixer: THREE.AnimationMixer | null = null;
  const actions: Record<string, THREE.AnimationAction> = {};
  if (gltf.animations.length > 0 && skinned) {
    mixer = new THREE.AnimationMixer(gltf.scene);
    for (const clip of gltf.animations) {
      const action = mixer.clipAction(clip);
      if (ONE_SHOT_CLIPS.has(clip.name)) {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
      } else {
        action.setLoop(THREE.LoopRepeat, Infinity);
      }
      actions[clip.name] = action;
    }
    if (actions.idle) {
      actions.idle.play();
      mixer.update(0);
    }
  }

  // 燃烧能量气焰外壳（锥形火焰笼罩角色）
  const auraGeo = new THREE.CylinderGeometry(1.18, 0.92, 3.1, 24, 16, true);
  auraGeo.translate(0, 1.35, 0);
  const auraMat = createAuraShellMaterial(profile);
  const auraMesh = new THREE.Mesh(auraGeo, auraMat);
  body.add(auraMesh);

  // 脚下聚气光环
  const ringGeo = new THREE.RingGeometry(0.65, 1.45, 48);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: profile.auraOuterColor,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const groundRing = new THREE.Mesh(ringGeo, ringMat);
  groundRing.position.y = 0.08;
  root.add(groundRing);

  // 程序化贴地接触软阴影（随高度自动变小变淡，立体接地感拉满！）
  const sc = document.createElement('canvas');
  sc.width = 128;
  sc.height = 128;
  const sctx = sc.getContext('2d')!;
  const sg = sctx.createRadialGradient(64, 64, 8, 64, 64, 60);
  sg.addColorStop(0, 'rgba(6, 10, 18, 0.72)');
  sg.addColorStop(0.55, 'rgba(6, 10, 18, 0.34)');
  sg.addColorStop(1, 'rgba(6, 10, 18, 0)');
  sctx.fillStyle = sg;
  sctx.fillRect(0, 0, 128, 128);
  const shadowTex = new THREE.CanvasTexture(sc);
  const shadowGeo = new THREE.PlaneGeometry(2.55, 2.55);
  shadowGeo.rotateX(-Math.PI / 2);
  const contactShadow = new THREE.Mesh(
    shadowGeo,
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    })
  );
  contactShadow.position.y = 0.07;
  root.add(contactShadow);

  // 背后专属能量徽环（爆气或必杀时强烈显形！）
  let formEmblems: Partial<Record<AnyFormId, THREE.Group>> | undefined;
  let emblemGroup: THREE.Group;
  let riceBowlRig: RiceBowlRig | undefined;
  if (profile.id === 'claude') {
    formEmblems = createClaudeFormEmblems();
    for (const grp of Object.values(formEmblems)) {
      if (!grp) continue;
      grp.scale.setScalar(0.01);
      grp.visible = false;
      body.add(grp);
    }
    emblemGroup = formEmblems.haiku!;
  } else if (profile.id === 'deepseek') {
    formEmblems = createDeepSeekFormEmblems();
    for (const grp of Object.values(formEmblems)) {
      if (!grp) continue;
      grp.scale.setScalar(0.01);
      grp.visible = false;
      body.add(grp);
    }
    emblemGroup = formEmblems.flash!;
    riceBowlRig = createRiceBowlRig();
    body.add(riceBowlRig.group);
  } else {
    emblemGroup = createDragonEmblem(profile.auraOuterColor, profile.accentColor);
    emblemGroup.scale.setScalar(0.01);
    body.add(emblemGroup);
  }

  const statusVfx = createStatusVfxRig();
  root.add(statusVfx.group);

  return {
    root,
    body,
    mesh,
    mixer,
    actions,
    bones,
    celMat,
    outlineMat,
    baseOutlineThickness,
    auraMat,
    auraMesh,
    groundRing,
    contactShadow,
    emblemGroup,
    formEmblems,
    riceBowlRig,
    statusVfx,
    ghostGeometry: geometry,
  };
}
