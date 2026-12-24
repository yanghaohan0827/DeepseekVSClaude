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

export interface LoadedFighterRig {
  root: THREE.Group; // 整体位置与朝向
  body: THREE.Group; // 轻量位移/侧倾/震颤增强（主动作由骨骼动画驱动）
  mesh: THREE.SkinnedMesh | THREE.Mesh;
  mixer: THREE.AnimationMixer | null;
  actions: Record<string, THREE.AnimationAction>;
  celMat: THREE.ShaderMaterial;
  outlineMat: THREE.ShaderMaterial;
  baseOutlineThickness: number;
  auraMat: THREE.ShaderMaterial;
  auraMesh: THREE.Mesh;
  groundRing: THREE.Mesh;
  emblemGroup: THREE.Group; // 当前激活的背后能量光环
  formEmblems?: Partial<Record<AnyFormId, THREE.Group>>; // CLAUDE 四形态 / DEEPSEEK 三形态专属背环
  riceBowlRig?: RiceBowlRig; // DeepSeek 独立可拆卸白米饭碗挂件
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

  // 1) haiku: 三段 5:7:5 弧 + 四芒星
  const haiku = new THREE.Group();
  const hMain = mkMat('#ff6f24', 0.78);
  const hAcc = mkMat('#ffd466', 0.92);
  const arcLens = [(5 / 17) * Math.PI * 1.7, (7 / 17) * Math.PI * 1.7, (5 / 17) * Math.PI * 1.7];
  let startA = 0;
  for (const len of arcLens) {
    haiku.add(new THREE.Mesh(new THREE.RingGeometry(0.56, 0.63, 24, 1, startA, len), hMain));
    startA += len + 0.28;
  }
  for (let i = 0; i < 4; i++) {
    const bar = new THREE.Mesh(new THREE.PlaneGeometry(0.075, 1.15), hAcc);
    bar.rotation.z = (i * Math.PI) / 4;
    haiku.add(bar);
  }
  haiku.position.set(0, 1.28, -0.58);

  // 2) sonnet: 14 道光芒日轮
  const sonnet = new THREE.Group();
  const sMain = mkMat('#ffc93c', 0.85);
  const sAcc = mkMat('#fff6d2', 0.94);
  for (let i = 0; i < 14; i++) {
    const ray = new THREE.Mesh(new THREE.PlaneGeometry(0.06, i % 2 === 0 ? 1.55 : 1.18), i % 2 === 0 ? sAcc : sMain);
    ray.rotation.z = (i * Math.PI) / 7;
    sonnet.add(ray);
  }
  sonnet.add(new THREE.Mesh(new THREE.RingGeometry(0.52, 0.60, 40), sMain));
  sonnet.add(new THREE.Mesh(new THREE.RingGeometry(0.74, 0.79, 40), sAcc));
  sonnet.position.set(0, 1.30, -0.58);

  // 3) opus: 双反向环 + 8 块环绕书板 + 王冠尖刺
  const opus = new THREE.Group();
  const oMain = mkMat('#d8361f', 0.88);
  const oAcc = mkMat('#ffbe3b', 0.95);
  opus.add(new THREE.Mesh(new THREE.RingGeometry(0.55, 0.65, 48), oMain));
  opus.add(new THREE.Mesh(new THREE.RingGeometry(0.84, 0.92, 48), oAcc));
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const tablet = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.24), i % 2 === 0 ? oAcc : oMain);
    tablet.position.set(Math.cos(a) * 0.78, Math.sin(a) * 0.78, 0);
    tablet.rotation.z = a;
    opus.add(tablet);
  }
  for (let i = 0; i < 5; i++) {
    const a = Math.PI * 0.22 + (i - 2) * 0.24;
    const spike = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.36, 4), oAcc);
    spike.position.set(Math.cos(a + Math.PI * 0.28) * 0.96, Math.sin(a + Math.PI * 0.28) * 0.96, 0);
    spike.rotation.z = a - Math.PI * 0.22;
    opus.add(spike);
  }
  opus.position.set(0, 1.32, -0.62);

  // 4) fable: 展开的书 + 6 张环绕书页 + 星座连线环
  const fable = new THREE.Group();
  const fMain = mkMat('#b9a8ff', 0.85);
  const fAcc = mkMat('#9ff3ff', 0.95);
  const leftPage = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.56), fAcc);
  leftPage.position.set(-0.22, 0, 0);
  leftPage.rotation.y = 0.28;
  const rightPage = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.56), fAcc);
  rightPage.position.set(0.22, 0, 0);
  rightPage.rotation.y = -0.28;
  fable.add(leftPage, rightPage);
  fable.add(new THREE.Mesh(new THREE.RingGeometry(0.76, 0.80, 6), fMain));
  fable.add(new THREE.Mesh(new THREE.TorusGeometry(0.92, 0.02, 8, 48), fAcc));
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    const page = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.20), i % 2 === 0 ? fMain : fAcc);
    page.position.set(Math.cos(a) * 0.82, Math.sin(a) * 0.82, 0.04);
    page.rotation.z = a + 0.3;
    fable.add(page);
  }
  fable.position.set(0, 1.36, -0.64);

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

  // 1) Flash: 1 层高速冰青声纳环
  const flash = new THREE.Group();
  const fMain = mkMat('#67e7ff', 0.85);
  const fAcc = mkMat('#ffffff', 0.9);
  flash.add(new THREE.Mesh(new THREE.RingGeometry(0.56, 0.62, 40), fMain));
  flash.add(new THREE.Mesh(new THREE.RingGeometry(0.68, 0.71, 24, 1, 0, Math.PI * 0.6), fAcc));
  flash.add(new THREE.Mesh(new THREE.RingGeometry(0.68, 0.71, 24, 1, Math.PI, Math.PI * 0.6), fAcc));
  flash.position.set(0, 1.28, -0.58);

  // 2) Pro: 2 层钴蓝潮汐轨道环
  const pro = new THREE.Group();
  const pMain = mkMat('#2f84e8', 0.85);
  const pAcc = mkMat('#8be8ff', 0.92);
  pro.add(new THREE.Mesh(new THREE.RingGeometry(0.50, 0.57, 48), pAcc));
  pro.add(new THREE.Mesh(new THREE.RingGeometry(0.76, 0.84, 48), pMain));
  const pOrbit = new THREE.Mesh(new THREE.TorusGeometry(0.92, 0.028, 8, 48), pAcc);
  pOrbit.rotation.set(0.62, 0.35, 0);
  pro.add(pOrbit);
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const fin = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.28, 3), pAcc);
    fin.position.set(Math.cos(a) * 0.95, Math.sin(a) * 0.95, 0);
    fin.rotation.z = a - Math.PI / 2;
    pro.add(fin);
  }
  pro.position.set(0, 1.30, -0.60);

  // 3) R: 3 层黑紫金缮思考链星环 + 6 枚算力菱晶
  const r = new THREE.Group();
  const rGold = mkMat('#ffe6a6', 0.95);
  const rViolet = mkMat('#b994ff', 0.88);
  const rAbyss = mkMat('#4f38a8', 0.82);
  r.add(new THREE.Mesh(new THREE.RingGeometry(0.46, 0.53, 48), rGold));
  r.add(new THREE.Mesh(new THREE.RingGeometry(0.74, 0.81, 6), rViolet));
  r.add(new THREE.Mesh(new THREE.RingGeometry(0.96, 1.03, 48), rAbyss));
  const rOrbit1 = new THREE.Mesh(new THREE.TorusGeometry(0.92, 0.024, 8, 48), rGold);
  rOrbit1.rotation.set(0.55, 0.42, 0.15);
  const rOrbit2 = new THREE.Mesh(new THREE.TorusGeometry(1.06, 0.02, 8, 48), rViolet);
  rOrbit2.rotation.set(-0.55, 0.38, -0.2);
  r.add(rOrbit1, rOrbit2);
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.075, 0), i % 2 === 0 ? rGold : rViolet);
    gem.position.set(Math.cos(a) * 0.99, Math.sin(a) * 0.99, 0.04);
    r.add(gem);
  }
  r.position.set(0, 1.34, -0.64);

  return { flash, pro, r };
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
  gltf.scene.traverse((obj) => {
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

  return {
    root,
    body,
    mesh,
    mixer,
    actions,
    celMat,
    outlineMat,
    baseOutlineThickness,
    auraMat,
    auraMesh,
    groundRing,
    emblemGroup,
    formEmblems,
    riceBowlRig,
    ghostGeometry: geometry,
  };
}
