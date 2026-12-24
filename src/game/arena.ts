import * as THREE from 'three';
import { createSkyDomeMaterial } from './shaders';
import { MAP_PROFILES, type MapId } from './types';

export type BuildingMaterial = 'glass' | 'concrete' | 'rock' | 'alloy';

export interface Destructible {
  id: number;
  kind: 'building' | 'mountain' | 'pillar' | 'prism';
  material: BuildingMaterial;
  group: THREE.Group;
  bodyMesh: THREE.Mesh;
  bodyMat: THREE.MeshToonMaterial | THREE.MeshStandardMaterial;
  baseColor: THREE.Color;
  crackedMesh: THREE.Mesh | null;
  pos: THREE.Vector3; // 底部中心
  radius: number; // 水平碰撞半径
  height: number; // 高度
  hp: number;
  maxHp: number;
  state: 'intact' | 'cracked' | 'falling' | 'destroyed';
  fallAxis: THREE.Vector3;
  fallAngle: number;
  fallSpeed: number;
  shakeTimer: number;
  hitFlash: number;
  canDropPickup: boolean;
}

export interface DebrisChunk {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  rotSpeed: THREE.Vector3;
  life: number;
  maxLife: number;
  radius: number;
}

export interface DustPuff {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  growSpeed: number;
  mat: THREE.MeshBasicMaterial;
}

export interface ArenaPickup {
  id: number;
  kind: 'token' | 'ki' | 'rice';
  group: THREE.Group;
  pos: THREE.Vector3;
  life: number;
  phase: number;
}

export interface ArenaHandles {
  group: THREE.Group;
  skyMat: THREE.ShaderMaterial;
  mapId: MapId;
  radius: number;
  destructibles: Destructible[];
  pickups: ArenaPickup[];
  totalBuildings: number;
  destroyedCount: number;
  destructionPct: number;
  getGroundHeight(x: number, z: number): number;
  update(dt: number, elapsed: number, darken: number, tintHex: string): void;
  damageDestructible(
    b: Destructible,
    amount: number,
    hitDir: THREE.Vector3,
    isHeavyBreak: boolean
  ): { broken: boolean; dropped: ArenaPickup | null };
  damageInRadius(
    center: THREE.Vector3,
    radius: number,
    amount: number,
    isHeavyBreak: boolean
  ): number;
  spawnCrater(x: number, z: number, radius: number): void;
  clampCameraFromObstacles(lookPos: THREE.Vector3, camPos: THREE.Vector3): THREE.Vector3;
  removePickup(id: number): void;
  resetDestructibles(): void;
  dispose(): void;
}

function makeFloorTexture(mapId: MapId): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;

  if (mapId === 'cybercity') {
    ctx.fillStyle = '#182235';
    ctx.fillRect(0, 0, 1024, 1024);
    // 城市道路网格与赛博发光灯带
    ctx.strokeStyle = 'rgba(72, 168, 255, 0.22)';
    ctx.lineWidth = 4;
    for (let i = 0; i <= 1024; i += 64) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 1024);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(1024, i);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(82, 232, 255, 0.55)';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(512, 512, 210, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(130, 110, 255, 0.45)';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(512, 512, 430, 0, Math.PI * 2);
    ctx.stroke();
    // 十字主干道
    ctx.strokeStyle = 'rgba(255, 224, 130, 0.28)';
    ctx.lineWidth = 22;
    ctx.beginPath();
    ctx.moveTo(512, 0);
    ctx.lineTo(512, 1024);
    ctx.moveTo(0, 512);
    ctx.lineTo(1024, 512);
    ctx.stroke();
  } else if (mapId === 'sanctuary') {
    const grad = ctx.createRadialGradient(512, 512, 40, 512, 512, 512);
    grad.addColorStop(0, '#f4f0ff');
    grad.addColorStop(0.55, '#cfc6eb');
    grad.addColorStop(1, '#7968ab');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1024, 1024);
    // 圣殿星象魔法阵
    ctx.strokeStyle = 'rgba(255, 232, 150, 0.72)';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(512, 512, 240, 0, Math.PI * 2);
    ctx.arc(512, 512, 420, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(110, 82, 220, 0.42)';
    ctx.lineWidth = 5;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(512 + Math.cos(a) * 60, 512 + Math.sin(a) * 60);
      ctx.lineTo(512 + Math.cos(a) * 440, 512 + Math.sin(a) * 440);
      ctx.stroke();
    }
  } else {
    // 遗迹荒原
    const grad = ctx.createRadialGradient(512, 512, 30, 512, 512, 512);
    grad.addColorStop(0, '#ebd9b8');
    grad.addColorStop(0.52, '#cbb088');
    grad.addColorStop(0.86, '#9c7f5f');
    grad.addColorStop(1, '#6b5038');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1024, 1024);
    ctx.strokeStyle = 'rgba(72, 48, 30, 0.25)';
    ctx.lineWidth = 4;
    for (let i = 0; i <= 1024; i += 64) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 1024);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(1024, i);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(255, 244, 210, 0.5)';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(512, 512, 210, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 205, 110, 0.68)';
    ctx.lineWidth = 12;
    ctx.beginPath();
    ctx.arc(512, 512, 430, 0, Math.PI * 2);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** 程序化细颗粒凹凸贴图（BumpMap），消除塑料平坦色块感 */
function makeSurfaceBumpTexture(repeat = 8, contrast = 1.0): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(256, 256);
  const d = img.data;
  for (let i = 0; i < 256 * 256; i++) {
    const n = (Math.random() - 0.5) * 140 * contrast + 128;
    const v = Math.max(0, Math.min(255, n));
    d[i * 4 + 0] = v;
    d[i * 4 + 1] = v;
    d[i * 4 + 2] = v;
    d[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  // 叠加柔和石缝/建筑板缝线条
  ctx.strokeStyle = 'rgba(70,70,70,0.28)';
  ctx.lineWidth = 2;
  for (let p = 0; p < 256; p += 64) {
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, 256);
    ctx.moveTo(0, p);
    ctx.lineTo(256, p);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  return tex;
}

function makeBuildingWindowTexture(accentHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#1b2a44';
  ctx.fillRect(0, 0, 256, 512);
  for (let y = 14; y < 500; y += 26) {
    for (let x = 14; x < 244; x += 28) {
      const lit = Math.random() > 0.28;
      ctx.fillStyle = lit
        ? Math.random() > 0.82
          ? accentHex
          : '#7ac7f8'
        : '#0d1526';
      ctx.fillRect(x, y, 18, 16);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/**
 * 构建 3 张可破坏大地图（半径 88m ~ 94m，高度上限 48m）：
 * - 含独立耐久/材质分级建筑与山峰，不会一碰就碎
 * - 倒塌倾覆 + 重力弹跳碎片 + 地面弹坑 + 废墟掉落 Token/气力/饭团
 * - 建筑摧毁率 >40%/75% 时动态天空风暴变化
 */
export function buildArena(mapId: MapId = 'wasteland'): ArenaHandles {
  const profile = MAP_PROFILES[mapId];
  const group = new THREE.Group();
  const radius = profile.radius;

  // 天空穹顶（扩展到 420m 适应大地图）
  const skyGeo = new THREE.SphereGeometry(420, 32, 24);
  const skyMat = createSkyDomeMaterial();
  if (skyMat.uniforms.uTopColor?.value?.set) skyMat.uniforms.uTopColor.value.set(profile.skyTop);
  if (skyMat.uniforms.uHorizonColor?.value?.set) skyMat.uniforms.uHorizonColor.value.set(profile.skyHorizon);
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  group.add(skyMesh);

  // 主战场大平台 + 真实立体起伏地形（高分段顶点着色 + 高度查询函数供物理真接地！）
  const getGroundHeight = (x: number, z: number): number => {
    const r = Math.hypot(x, z);
    if (r < 14) return 0; // 中央决斗区保持平整好立回
    if (mapId === 'cybercity') {
      // 十字立体高架主干道 + 外围街区基座台（平滑斜坡过渡，与 68x68 网格高度完全一致！）
      const roadW = 1 - THREE.MathUtils.smoothstep(Math.min(Math.abs(x), Math.abs(z)), 8.0, 12.5);
      const roadR = THREE.MathUtils.smoothstep(r, 18, 25) * (1 - THREE.MathUtils.smoothstep(r, radius - 8, radius - 2));
      const outer = THREE.MathUtils.smoothstep(r, 42, 50) * (1 - THREE.MathUtils.smoothstep(r, radius - 8, radius - 2));
      return Math.max(roadW * roadR * 1.8, outer * 2.8);
    }
    if (mapId === 'sanctuary') {
      // 三层同心阶梯祭坛（平滑斜坡过渡！）
      const t1 = THREE.MathUtils.clamp((r - 22) / 10, 0, 1);
      const t2 = THREE.MathUtils.clamp((r - 48) / 12, 0, 1);
      return t1 * 2.4 + t2 * 3.0;
    }
    // 遗迹荒原：自然丘陵起伏 + 环形岩脊
    const ringBlend = THREE.MathUtils.smoothstep(r, 14, 34);
    const wave =
      Math.sin(x * 0.065) * Math.cos(z * 0.055) * 3.8 +
      Math.sin((x + z) * 0.042) * 2.4 +
      Math.cos(r * 0.09) * 1.4;
    const ridge = THREE.MathUtils.smoothstep(r, 56, 78) * 4.5;
    return Math.max(0, (wave + 2.2) * 0.55 * ringBlend + ridge);
  };

  const floorTex = makeFloorTexture(mapId);
  const segs = 68;
  const mainGeo = new THREE.PlaneGeometry(radius * 2, radius * 2, segs, segs);
  mainGeo.rotateX(-Math.PI / 2);
  const posAttr = mainGeo.attributes.position as THREE.BufferAttribute;
  const colArr = new Float32Array(posAttr.count * 3);
  const lowCol = new THREE.Color(mapId === 'cybercity' ? '#1c2840' : mapId === 'sanctuary' ? '#c8c0ea' : '#c6a57c');
  const highCol = new THREE.Color(mapId === 'cybercity' ? '#36588c' : mapId === 'sanctuary' ? '#f4f0ff' : '#859c62');
  const tmpCol = new THREE.Color();

  for (let i = 0; i < posAttr.count; i++) {
    let x = posAttr.getX(i);
    let z = posAttr.getZ(i);
    const r = Math.hypot(x, z);
    if (r > radius) {
      const s = radius / r;
      x *= s;
      z *= s;
      posAttr.setX(i, x);
      posAttr.setZ(i, z);
    }
    const y = getGroundHeight(x, z);
    posAttr.setY(i, y);
    const t = THREE.MathUtils.clamp(y / 6.5, 0, 1);
    tmpCol.copy(lowCol).lerp(highCol, t);
    colArr[i * 3 + 0] = tmpCol.r;
    colArr[i * 3 + 1] = tmpCol.g;
    colArr[i * 3 + 2] = tmpCol.b;
  }
  mainGeo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
  mainGeo.computeVertexNormals();

  const floorBump = makeSurfaceBumpTexture(10, mapId === 'wasteland' ? 1.15 : 0.75);
  const buildingBump = makeSurfaceBumpTexture(3, 0.9);
  const mainMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: floorTex,
    bumpMap: floorBump,
    bumpScale: mapId === 'wasteland' ? 0.42 : mapId === 'sanctuary' ? 0.2 : 0.16,
    roughness: mapId === 'cybercity' ? 0.62 : 0.88,
    metalness: mapId === 'cybercity' ? 0.25 : 0.04,
    vertexColors: true,
  });
  const mainPlatform = new THREE.Mesh(mainGeo, mainMat);
  mainPlatform.receiveShadow = true;
  group.add(mainPlatform);

  // 地形点缀地貌（非碰撞低矮碎石堆 / 台阶护栏 / 发光街灯 / 遗迹拱门，告别超平坦！）
  const propCount = 34;
  for (let i = 0; i < propCount; i++) {
    const a = (i / propCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.2;
    const d = 18 + Math.random() * (radius - 26);
    const px = Math.cos(a) * d;
    const pz = Math.sin(a) * d;
    const py = getGroundHeight(px, pz);
    if (mapId === 'cybercity') {
      const post = new THREE.Mesh(
        new THREE.BoxGeometry(0.45, 3.6, 0.45),
        new THREE.MeshBasicMaterial({ color: i % 2 === 0 ? '#4be8ff' : '#9f78ff', transparent: true, opacity: 0.78 })
      );
      post.position.set(px, py + 1.8, pz);
      group.add(post);
    } else if (mapId === 'sanctuary') {
      const cry = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.85 + Math.random() * 1.1, 0),
        new THREE.MeshToonMaterial({ color: i % 2 === 0 ? '#c4b4ff' : '#85e4ff' })
      );
      cry.scale.set(0.7, 1.8, 0.7);
      cry.position.set(px, py + 0.9, pz);
      cry.rotation.z = (Math.random() - 0.5) * 0.4;
      group.add(cry);
    } else {
      const boulder = new THREE.Mesh(
        new THREE.DodecahedronGeometry(1.1 + Math.random() * 1.8, 0),
        new THREE.MeshToonMaterial({ color: i % 2 === 0 ? '#9f7f5e' : '#7b6047' })
      );
      boulder.scale.set(1.4, 0.65, 1.1);
      boulder.position.set(px, py + 0.35, pz);
      boulder.rotation.set(Math.random(), Math.random(), Math.random());
      group.add(boulder);
    }
  }

  // 底部岩锥/基座
  const underGeo = new THREE.ConeGeometry(radius * 0.88, 36, 20);
  underGeo.rotateX(Math.PI);
  const underMat = new THREE.MeshToonMaterial({
    color: mapId === 'cybercity' ? 0x18233a : mapId === 'sanctuary' ? 0x524685 : 0x6f5542,
  });
  const underMesh = new THREE.Mesh(underGeo, underMat);
  underMesh.position.y = -21;
  group.add(underMesh);

  // 边缘发光能量界环
  const rimGeo = new THREE.TorusGeometry(radius + 0.15, 0.42, 10, 128);
  rimGeo.rotateX(Math.PI / 2);
  const rimMat = new THREE.MeshBasicMaterial({
    color: profile.accent,
    transparent: true,
    opacity: 0.72,
  });
  const rimRing = new THREE.Mesh(rimGeo, rimMat);
  rimRing.position.y = 0.14;
  group.add(rimRing);

  // 远景外圈不可破坏宏伟装饰群（山脉/天际线/浮空岛）
  const floatingDecor: { mesh: THREE.Object3D; baseY: number; speed: number; phase: number }[] = [];
  const bgCount = 24;
  for (let i = 0; i < bgCount; i++) {
    const angle = (i / bgCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.15;
    const dist = radius + 34 + (i % 3) * 28 + Math.random() * 14;
    const pg = new THREE.Group();
    if (mapId === 'cybercity') {
      const w = 10 + Math.random() * 14;
      const h = 42 + Math.random() * 75;
      const b = new THREE.Mesh(
        new THREE.BoxGeometry(w, h, w),
        new THREE.MeshBasicMaterial({ color: i % 2 === 0 ? 0x13223e : 0x1b2e52, transparent: true, opacity: 0.85 })
      );
      b.position.y = h * 0.25 - 12;
      pg.add(b);
      const topBar = new THREE.Mesh(
        new THREE.BoxGeometry(w * 0.9, 0.8, w * 0.9),
        new THREE.MeshBasicMaterial({ color: i % 2 === 0 ? 0x35e6ff : 0x9970ff })
      );
      topBar.position.y = b.position.y + h * 0.5 + 0.4;
      pg.add(topBar);
    } else if (mapId === 'sanctuary') {
      const h = 28 + Math.random() * 52;
      const r = 6 + Math.random() * 8;
      const c = new THREE.Mesh(
        new THREE.OctahedronGeometry(r, 0),
        new THREE.MeshToonMaterial({ color: i % 2 === 0 ? 0x7264ba : 0xa694e8 })
      );
      c.scale.set(0.75, h / (r * 2.2), 0.75);
      pg.add(c);
    } else {
      const h = 26 + Math.random() * 56;
      const r = 8 + Math.random() * 12;
      const m = new THREE.Mesh(
        new THREE.ConeGeometry(r, h, 7),
        new THREE.MeshToonMaterial({ color: i % 2 === 0 ? 0x8f7156 : 0x6c513e })
      );
      pg.add(m);
    }
    const baseY = mapId === 'cybercity' ? 0 : 4 + (Math.random() - 0.35) * 18;
    pg.position.set(Math.cos(angle) * dist, baseY, Math.sin(angle) * dist);
    group.add(pg);
    if (mapId !== 'cybercity') {
      floatingDecor.push({
        mesh: pg,
        baseY,
        speed: 0.28 + Math.random() * 0.35,
        phase: Math.random() * Math.PI * 2,
      });
    }
  }

  // 远景云环
  const cloudRing = new THREE.Group();
  const cloudMat = new THREE.MeshBasicMaterial({
    color: mapId === 'cybercity' ? 0x6ad6ff : 0xffffff,
    transparent: true,
    opacity: mapId === 'cybercity' ? 0.14 : 0.24,
  });
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * Math.PI * 2;
    const dist = radius + 72 + Math.random() * 55;
    const puff = new THREE.Mesh(new THREE.SphereGeometry(12 + Math.random() * 12, 8, 6), cloudMat);
    puff.scale.set(2.8, 0.45, 1.4);
    puff.position.set(Math.cos(a) * dist, 12 + Math.random() * 34, Math.sin(a) * dist);
    puff.rotation.y = -a;
    cloudRing.add(puff);
  }
  group.add(cloudRing);

  // 上升大气能量/数据碎屑粒子
  const moteCount = 160;
  const motePos = new Float32Array(moteCount * 3);
  for (let i = 0; i < moteCount; i++) {
    const a = Math.random() * Math.PI * 2;
    const d = Math.random() * (radius + 20);
    motePos[i * 3] = Math.cos(a) * d;
    motePos[i * 3 + 1] = Math.random() * 46;
    motePos[i * 3 + 2] = Math.sin(a) * d;
  }
  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
  const moteMat = new THREE.PointsMaterial({
    color: mapId === 'cybercity' ? 0x67e7ff : mapId === 'sanctuary' ? 0xe6d4ff : 0xffeeb8,
    size: 0.45,
    transparent: true,
    opacity: 0.62,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const motes = new THREE.Points(moteGeo, moteMat);
  group.add(motes);

  // ====== 可破坏建筑与山体（绝不一碰就碎！分材质与耐久） ======
  const destructibles: Destructible[] = [];
  const debrisChunks: DebrisChunk[] = [];
  const dustPuffs: DustPuff[] = [];
  const craters: THREE.Mesh[] = [];
  const pickups: ArenaPickup[] = [];
  let nextPickupId = 1;
  const debrisGroup = new THREE.Group();
  const dustGroup = new THREE.Group();
  const craterGroup = new THREE.Group();
  const pickupGroup = new THREE.Group();
  const buildingGroup = new THREE.Group();
  group.add(buildingGroup, debrisGroup, dustGroup, craterGroup, pickupGroup);

  const cityTex = mapId === 'cybercity' ? makeBuildingWindowTexture(profile.accent) : null;

  const populateDestructibles = () => {
    while (buildingGroup.children.length > 0) buildingGroup.remove(buildingGroup.children[0]);
    while (debrisGroup.children.length > 0) debrisGroup.remove(debrisGroup.children[0]);
    while (dustGroup.children.length > 0) dustGroup.remove(dustGroup.children[0]);
    while (craterGroup.children.length > 0) craterGroup.remove(craterGroup.children[0]);
    while (pickupGroup.children.length > 0) pickupGroup.remove(pickupGroup.children[0]);
    destructibles.length = 0;
    debrisChunks.length = 0;
    dustPuffs.length = 0;
    craters.length = 0;
    pickups.length = 0;

    // 环形分布 18 个高价值可破坏建筑/山体（中央 22m 留空给开局决斗！）
    const specs: Array<{ r: number; angle: number; w: number; h: number; kind: Destructible['kind']; mat: BuildingMaterial; hp: number }> = [];
    const innerRing = 6;
    for (let i = 0; i < innerRing; i++) {
      const a = (i / innerRing) * Math.PI * 2 + 0.35;
      specs.push({
        r: 28 + (i % 2) * 8,
        angle: a,
        w: mapId === 'cybercity' ? 6.5 : 6.0,
        h: mapId === 'cybercity' ? 24 + (i % 3) * 8 : mapId === 'sanctuary' ? 18 + (i % 2) * 8 : 14 + (i % 3) * 5,
        kind: mapId === 'cybercity' ? 'building' : mapId === 'sanctuary' ? 'prism' : 'pillar',
        mat: mapId === 'cybercity' ? 'glass' : mapId === 'sanctuary' ? 'alloy' : 'rock',
        hp: mapId === 'cybercity' ? 220 : mapId === 'sanctuary' ? 280 : 240,
      });
    }
    const outerRing = 12;
    for (let i = 0; i < outerRing; i++) {
      const a = (i / outerRing) * Math.PI * 2 + 0.12;
      specs.push({
        r: 52 + (i % 3) * 10,
        angle: a,
        w: mapId === 'cybercity' ? 8.5 + (i % 2) * 2.5 : 9.0 + (i % 2) * 3.0,
        h: mapId === 'cybercity' ? 32 + (i % 4) * 10 : mapId === 'sanctuary' ? 26 + (i % 3) * 9 : 22 + (i % 3) * 10,
        kind: mapId === 'cybercity' ? 'building' : mapId === 'sanctuary' ? 'prism' : 'mountain',
        mat: mapId === 'cybercity' ? 'concrete' : mapId === 'sanctuary' ? 'alloy' : 'rock',
        hp: mapId === 'cybercity' ? 320 : mapId === 'sanctuary' ? 360 : 340,
      });
    }

    specs.forEach((sp, idx) => {
      const g = new THREE.Group();
      const x = Math.cos(sp.angle) * sp.r;
      const z = Math.sin(sp.angle) * sp.r;
      const gy = getGroundHeight(x, z);
      g.position.set(x, gy, z);

      let geo: THREE.BufferGeometry;
      let mat: THREE.MeshToonMaterial | THREE.MeshStandardMaterial;
      let baseColorHex: string;

      if (sp.kind === 'building') {
        geo = new THREE.BoxGeometry(sp.w, sp.h, sp.w);
        geo.translate(0, sp.h * 0.5, 0);
        baseColorHex = idx % 2 === 0 ? '#5c82b8' : '#7b91b8';
        mat = new THREE.MeshStandardMaterial({
          color: baseColorHex,
          map: cityTex ?? undefined,
          bumpMap: buildingBump,
          bumpScale: 0.14,
          roughness: 0.35,
          metalness: 0.45,
          emissive: idx % 3 === 0 ? '#0d315c' : '#081833',
          emissiveIntensity: 0.45,
        });
      } else if (sp.kind === 'prism') {
        geo = new THREE.CylinderGeometry(sp.w * 0.35, sp.w * 0.62, sp.h, 6);
        geo.translate(0, sp.h * 0.5, 0);
        baseColorHex = idx % 2 === 0 ? '#c3b2ff' : '#85e4ff';
        mat = new THREE.MeshStandardMaterial({
          color: baseColorHex,
          bumpMap: buildingBump,
          bumpScale: 0.1,
          roughness: 0.22,
          metalness: 0.55,
          emissive: idx % 2 === 0 ? '#322078' : '#0d4e78',
          emissiveIntensity: 0.4,
        });
      } else if (sp.kind === 'mountain') {
        geo = new THREE.ConeGeometry(sp.w * 0.88, sp.h, 7);
        geo.translate(0, sp.h * 0.5, 0);
        baseColorHex = idx % 2 === 0 ? '#9c7858' : '#7b5d46';
        mat = new THREE.MeshStandardMaterial({
          color: baseColorHex,
          bumpMap: buildingBump,
          bumpScale: 0.55,
          roughness: 0.92,
          metalness: 0.02,
        });
      } else {
        geo = new THREE.CylinderGeometry(sp.w * 0.46, sp.w * 0.56, sp.h, 7);
        geo.translate(0, sp.h * 0.5, 0);
        baseColorHex = idx % 2 === 0 ? '#b28e6a' : '#8c6d51';
        mat = new THREE.MeshStandardMaterial({
          color: baseColorHex,
          bumpMap: buildingBump,
          bumpScale: 0.45,
          roughness: 0.9,
          metalness: 0.02,
        });
      }

      const bodyMesh = new THREE.Mesh(geo, mat);
      bodyMesh.castShadow = true;
      bodyMesh.receiveShadow = true;
      g.add(bodyMesh);

      // 屋顶发光天线/饰环（辨识度更高）
      if (sp.kind === 'building') {
        const cap = new THREE.Mesh(
          new THREE.BoxGeometry(sp.w * 1.04, 0.7, sp.w * 1.04),
          new THREE.MeshBasicMaterial({ color: idx % 2 === 0 ? '#4ae6ff' : '#b488ff' })
        );
        cap.position.y = sp.h;
        g.add(cap);
      } else if (sp.kind === 'prism') {
        const halo = new THREE.Mesh(
          new THREE.TorusGeometry(sp.w * 0.68, 0.16, 6, 24),
          new THREE.MeshBasicMaterial({ color: '#ffe89c', transparent: true, opacity: 0.78 })
        );
        halo.rotation.x = Math.PI / 2;
        halo.position.y = sp.h * 0.72;
        g.add(halo);
      }

      // 裂纹线框覆盖（受损 <55% 时显形！）
      const crackMat = new THREE.MeshBasicMaterial({
        color: '#ffdf8a',
        wireframe: true,
        transparent: true,
        opacity: 0.52,
      });
      const crackedMesh = new THREE.Mesh(geo.clone(), crackMat);
      crackedMesh.scale.set(1.03, 1.005, 1.03);
      crackedMesh.visible = false;
      g.add(crackedMesh);

      buildingGroup.add(g);
      destructibles.push({
        id: idx + 1,
        kind: sp.kind,
        material: sp.mat,
        group: g,
        bodyMesh,
        bodyMat: mat,
        baseColor: new THREE.Color(baseColorHex),
        crackedMesh,
        pos: new THREE.Vector3(x, gy, z),
        radius: sp.w * 0.55,
        height: sp.h,
        hp: sp.hp,
        maxHp: sp.hp,
        state: 'intact',
        fallAxis: new THREE.Vector3(1, 0, 0),
        fallAngle: 0,
        fallSpeed: 0,
        shakeTimer: 0,
        hitFlash: 0,
        canDropPickup: idx % 2 === 0,
      });
    });
  };

  populateDestructibles();

  // 共享粒子几何体（避免手机端连续拆楼反复 new/GC 导致掉帧！）
  const sharedDustGeo = new THREE.SphereGeometry(1, 9, 7);
  const sharedOctaGeo = new THREE.OctahedronGeometry(1, 0);
  const sharedDodecaGeo = new THREE.DodecahedronGeometry(1, 0);

  /** 建筑倒塌 / 砸地粉尘烟幕爆发 */
  const dustColorHex = mapId === 'cybercity' ? '#7b8eb8' : mapId === 'sanctuary' ? '#dfd4ff' : '#cbb492';
  const spawnDustCloud = (center: THREE.Vector3, count: number, radiusScale = 1.0) => {
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: dustColorHex,
        transparent: true,
        opacity: 0.52,
        depthWrite: false,
      });
      const r0 = (1.8 + Math.random() * 1.9) * radiusScale;
      const mesh = new THREE.Mesh(sharedDustGeo, mat);
      mesh.scale.setScalar(r0);
      const a = Math.random() * Math.PI * 2;
      const off = Math.random() * 4.2 * radiusScale;
      mesh.position.set(
        center.x + Math.cos(a) * off,
        center.y + 0.8 + Math.random() * 3.5,
        center.z + Math.sin(a) * off
      );
      dustGroup.add(mesh);
      const life = 1.45 + Math.random() * 1.15;
      dustPuffs.push({
        mesh,
        vel: new THREE.Vector3(
          Math.cos(a) * (2.5 + Math.random() * 5.2),
          2.2 + Math.random() * 3.8,
          Math.sin(a) * (2.5 + Math.random() * 5.2)
        ),
        life,
        maxLife: life,
        growSpeed: 0.65 + Math.random() * 0.75,
        mat,
      });
    }
  };

  const spawnDebrisBurst = (b: Destructible, dir: THREE.Vector3, count: number, scale = 1.0) => {
    const col = b.baseColor.clone();
    for (let i = 0; i < count; i++) {
      const sz = (0.7 + Math.random() * 1.35) * scale;
      const geo = b.material === 'glass' || b.material === 'alloy' ? sharedOctaGeo : sharedDodecaGeo;
      const mat = new THREE.MeshToonMaterial({ color: i % 3 === 0 ? col.clone().offsetHSL(0, 0, 0.14) : col });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.scale.setScalar(sz);
      const h = Math.random() * Math.max(4, b.height * 0.78);
      mesh.position.set(
        b.pos.x + (Math.random() - 0.5) * b.radius * 1.4,
        Math.max(0.8, h),
        b.pos.z + (Math.random() - 0.5) * b.radius * 1.4
      );
      debrisGroup.add(mesh);

      const push = dir.clone().normalize().multiplyScalar(6 + Math.random() * 16);
      debrisChunks.push({
        mesh,
        vel: new THREE.Vector3(
          push.x + (Math.random() - 0.5) * 18,
          6 + Math.random() * 18,
          push.z + (Math.random() - 0.5) * 18
        ),
        rotSpeed: new THREE.Vector3(
          (Math.random() - 0.5) * 9,
          (Math.random() - 0.5) * 9,
          (Math.random() - 0.5) * 9
        ),
        life: 2.2 + Math.random() * 1.8,
        maxLife: 3.4,
        radius: sz * 0.7,
      });
    }
  };

  const spawnCrater = (x: number, z: number, craterR: number) => {
    const geo = new THREE.CircleGeometry(craterR, 20);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: mapId === 'cybercity' ? '#0b1020' : '#2f241c',
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, getGroundHeight(x, z) + 0.08, z);
    craterGroup.add(m);
    craters.push(m);
    if (craters.length > 26) {
      const old = craters.shift()!;
      craterGroup.remove(old);
    }
  };

  const spawnPickup = (pos: THREE.Vector3): ArenaPickup => {
    const r = Math.random();
    const kind: ArenaPickup['kind'] = r < 0.4 ? 'token' : r < 0.75 ? 'ki' : 'rice';
    const g = new THREE.Group();
    if (kind === 'token') {
      const gem = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.95, 0),
        new THREE.MeshBasicMaterial({ color: '#ffd95b' })
      );
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(1.3, 0.1, 8, 24),
        new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.8 })
      );
      g.add(gem, ring);
    } else if (kind === 'rice') {
      const bowl = new THREE.Mesh(
        new THREE.SphereGeometry(0.85, 14, 10),
        new THREE.MeshBasicMaterial({ color: '#fff7e8' })
      );
      const halo = new THREE.Mesh(
        new THREE.TorusGeometry(1.25, 0.11, 8, 24),
        new THREE.MeshBasicMaterial({ color: '#67e7ff', transparent: true, opacity: 0.85 })
      );
      halo.rotation.x = Math.PI / 2;
      g.add(bowl, halo);
    } else {
      const orb = new THREE.Mesh(
        new THREE.SphereGeometry(0.82, 14, 10),
        new THREE.MeshBasicMaterial({ color: '#58e2ff' })
      );
      g.add(orb);
    }
    const pPos = new THREE.Vector3(pos.x, getGroundHeight(pos.x, pos.z) + 3.2, pos.z);
    g.position.copy(pPos);
    pickupGroup.add(g);
    const p: ArenaPickup = {
      id: nextPickupId++,
      kind,
      group: g,
      pos: pPos,
      life: 16.0,
      phase: Math.random() * Math.PI * 2,
    };
    pickups.push(p);
    return p;
  };

  const damageDestructible = (
    b: Destructible,
    amount: number,
    hitDir: THREE.Vector3,
    isHeavyBreak: boolean
  ): { broken: boolean; dropped: ArenaPickup | null } => {
    if (b.state === 'falling' || b.state === 'destroyed') {
      return { broken: false, dropped: null };
    }
    // 普通小刮擦打不倒高耐久建筑；强击/爆气/密集小弹/大招才有效造成重创
    const effectiveDmg = isHeavyBreak ? amount : Math.min(amount, 26);
    b.hp = Math.max(0, b.hp - effectiveDmg);
    b.shakeTimer = isHeavyBreak ? 0.32 : 0.14;
    // 取消建筑受击闪白！只用震颤 + 碎屑 + 裂纹呈现真实质感

    if (b.hp > 0 && b.hp <= b.maxHp * 0.58 && b.state === 'intact') {
      b.state = 'cracked';
      if (b.crackedMesh) b.crackedMesh.visible = true;
      spawnDebrisBurst(b, hitDir, 6, 0.7);
    } else if (b.hp > 0 && isHeavyBreak) {
      spawnDebrisBurst(b, hitDir, 3, 0.55);
    }

    if (b.hp <= 0) {
      b.state = 'falling';
      // 计算垂直于攻击方向的倒塌转轴，让建筑顺着受击方向轰然倾倒！
      const flat = hitDir.clone().setY(0);
      if (flat.lengthSq() < 0.01) flat.set(1, 0, 0);
      else flat.normalize();
      b.fallAxis.set(-flat.z, 0, flat.x).normalize();
      b.fallAngle = 0;
      b.fallSpeed = 0.65;
      spawnDebrisBurst(b, flat, 16, 1.05);
      spawnDustCloud(b.pos, 10, 1.15);
      spawnCrater(b.pos.x, b.pos.z, b.radius * 1.65);

      const dropped = b.canDropPickup ? spawnPickup(b.pos) : null;
      return { broken: true, dropped };
    }

    return { broken: false, dropped: null };
  };

  const tintColor = new THREE.Color(profile.accent);
  const stormColor = new THREE.Color(profile.stormTint);

  const handle: ArenaHandles = {
    group,
    skyMat,
    mapId,
    radius,
    destructibles,
    pickups,
    totalBuildings: destructibles.length,
    destroyedCount: 0,
    destructionPct: 0,
    getGroundHeight,

    update(dt: number, elapsed: number, darken: number, tintHex: string) {
      // 统计摧毁率并联动动态天气（>40% / >75% 天空压暗风暴！）
      let destroyed = 0;
      for (const b of destructibles) {
        if (b.state === 'falling' || b.state === 'destroyed') destroyed += 1;

        if (b.shakeTimer > 0 && (b.state === 'intact' || b.state === 'cracked')) {
          b.shakeTimer -= dt;
          const amp = b.shakeTimer * 0.65;
          b.group.position.set(
            b.pos.x + (Math.random() - 0.5) * amp,
            b.pos.y,
            b.pos.z + (Math.random() - 0.5) * amp
          );
        } else if (b.state === 'intact' || b.state === 'cracked') {
          b.group.position.copy(b.pos);
        }

        if (b.state === 'falling') {
          b.fallSpeed += dt * 3.1;
          b.fallAngle += b.fallSpeed * dt;
          b.group.quaternion.setFromAxisAngle(b.fallAxis, Math.min(Math.PI * 0.48, b.fallAngle));
          b.group.position.y -= dt * 3.2;
          if (b.fallAngle >= Math.PI * 0.48) {
            b.state = 'destroyed';
            // 留存废墟底座，降低高度
            b.group.scale.set(1.06, 0.16, 1.06);
            b.group.position.set(b.pos.x, 0, b.pos.z);
            b.group.quaternion.identity();
            if (b.crackedMesh) b.crackedMesh.visible = true;
            spawnDebrisBurst(b, new THREE.Vector3(0, 1, 0), 10, 0.85);
            spawnDustCloud(b.pos, 12, 1.35);
          }
        }
      }

      handle.destroyedCount = destroyed;
      handle.destructionPct = destructibles.length > 0 ? destroyed / destructibles.length : 0;

      // 动态天气：随建筑摧毁率递增变暗泛风暴紫红
      const stormDarken = handle.destructionPct >= 0.75 ? 0.62 : handle.destructionPct >= 0.4 ? 0.34 : 0;
      const finalDarken = Math.min(0.92, Math.max(darken, stormDarken));
      skyMat.uniforms.uTime.value = elapsed;
      skyMat.uniforms.uDarken.value = THREE.MathUtils.lerp(skyMat.uniforms.uDarken.value, finalDarken, Math.min(1, dt * 4));
      tintColor.set(handle.destructionPct >= 0.4 ? stormColor.getStyle() : tintHex);
      if (darken > stormDarken) tintColor.set(tintHex);
      skyMat.uniforms.uTint.value.lerp(tintColor, Math.min(1, dt * 4));

      rimRing.rotation.z = elapsed * 0.22;
      rimMat.color.copy(tintColor).lerp(new THREE.Color(profile.accent), 1 - finalDarken * 0.65);
      cloudRing.rotation.y = elapsed * (0.012 + handle.destructionPct * 0.045);

      for (const p of floatingDecor) {
        p.mesh.position.y = p.baseY + Math.sin(elapsed * p.speed + p.phase) * 1.1;
      }

      // 更新物理碎片（重力 + 地面弹跳 + 摩擦 + 翻滚）
      for (let i = debrisChunks.length - 1; i >= 0; i--) {
        const c = debrisChunks[i];
        c.life -= dt;
        if (c.life <= 0) {
          debrisGroup.remove(c.mesh);
          debrisChunks.splice(i, 1);
          continue;
        }
        c.vel.y -= 28 * dt;
        c.mesh.position.addScaledVector(c.vel, dt);
        const cgY = getGroundHeight(c.mesh.position.x, c.mesh.position.z) + c.radius;
        if (c.mesh.position.y < cgY) {
          c.mesh.position.y = cgY;
          if (Math.abs(c.vel.y) > 2.5) {
            c.vel.y = -c.vel.y * 0.36;
          } else {
            c.vel.y = 0;
          }
          c.vel.x *= 0.84;
          c.vel.z *= 0.84;
          c.rotSpeed.multiplyScalar(0.84);
        }
        c.mesh.rotation.x += c.rotSpeed.x * dt;
        c.mesh.rotation.y += c.rotSpeed.y * dt;
        c.mesh.rotation.z += c.rotSpeed.z * dt;
        if (c.life < 0.7) {
          c.mesh.scale.setScalar(Math.max(0.05, c.life / 0.7));
        }
      }

      // 更新建筑倒塌粉尘烟幕球（柔和膨胀上升淡出）
      for (let i = dustPuffs.length - 1; i >= 0; i--) {
        const dp = dustPuffs[i];
        dp.life -= dt;
        if (dp.life <= 0) {
          dustGroup.remove(dp.mesh);
          dp.mat.dispose();
          dustPuffs.splice(i, 1);
          continue;
        }
        const t = dp.life / dp.maxLife;
        dp.mesh.position.addScaledVector(dp.vel, dt);
        dp.vel.multiplyScalar(Math.max(0, 1 - dt * 1.6));
        dp.mesh.scale.addScalar(dp.growSpeed * dt);
        dp.mat.opacity = t * 0.46;
      }

      // 更新掉落物（悬停自转）
      for (let i = pickups.length - 1; i >= 0; i--) {
        const pk = pickups[i];
        pk.life -= dt;
        if (pk.life <= 0) {
          pickupGroup.remove(pk.group);
          pickups.splice(i, 1);
          continue;
        }
        pk.group.position.y = pk.pos.y + Math.sin(elapsed * 3.5 + pk.phase) * 0.45;
        pk.group.rotation.y = elapsed * 2.2 + pk.phase;
      }

      // 大气/数据碎屑粒子
      const pos = moteGeo.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < moteCount; i++) {
        let y = pos.getY(i) + dt * (1.4 + (i % 5) * 0.35 + finalDarken * 6.5);
        if (y > 46) y = 0;
        pos.setY(i, y);
      }
      pos.needsUpdate = true;
    },

    damageDestructible,

    damageInRadius(center: THREE.Vector3, r: number, amount: number, isHeavyBreak: boolean): number {
      let brokenCount = 0;
      for (const b of destructibles) {
        if (b.state === 'falling' || b.state === 'destroyed') continue;
        const hDist = Math.hypot(b.pos.x - center.x, b.pos.z - center.z);
        if (hDist <= r + b.radius && center.y <= b.height + r * 0.8) {
          const dir = new THREE.Vector3(b.pos.x - center.x, 0, b.pos.z - center.z);
          if (damageDestructible(b, amount, dir, isHeavyBreak).broken) brokenCount += 1;
        }
      }
      return brokenCount;
    },

    spawnCrater,

    /** 镜头避障：防止玩家背靠高楼/山体时镜头扎进墙体挡住画面，同时防穿地下 */
    clampCameraFromObstacles(lookPos: THREE.Vector3, desiredCam: THREE.Vector3): THREE.Vector3 {
      const out = desiredCam.clone();
      const seg = out.clone().sub(lookPos);
      const segLen = seg.length();
      if (segLen < 0.1) return out;
      const segDir = seg.clone().divideScalar(segLen);
      let minT = segLen;

      for (const b of destructibles) {
        if (b.state === 'falling' || b.state === 'destroyed') continue;
        // 检查视线水平方向是否穿过建筑圆柱
        const ox = lookPos.x - b.pos.x;
        const oz = lookPos.z - b.pos.z;
        const dx = segDir.x;
        const dz = segDir.z;
        const a = dx * dx + dz * dz;
        if (a < 1e-4) continue;
        const bCoeff = 2 * (ox * dx + oz * dz);
        const rPad = b.radius + 1.15;
        const c = ox * ox + oz * oz - rPad * rPad;
        const disc = bCoeff * bCoeff - 4 * a * c;
        if (disc < 0) continue;
        const tHit = (-bCoeff - Math.sqrt(disc)) / (2 * a);
        if (tHit > 1.2 && tHit < minT) {
          const hitY = lookPos.y + segDir.y * tHit;
          if (hitY <= b.height + 1.2 && hitY >= b.pos.y - 1.0) {
            minT = Math.max(2.8, tHit - 0.55);
          }
        }
      }

      if (minT < segLen) {
        out.copy(lookPos).addScaledVector(segDir, minT);
      }
      const gY = getGroundHeight(out.x, out.z);
      if (out.y < gY + 1.4) out.y = gY + 1.4;
      return out;
    },

    removePickup(id: number) {
      const idx = pickups.findIndex((p) => p.id === id);
      if (idx >= 0) {
        pickupGroup.remove(pickups[idx].group);
        pickups.splice(idx, 1);
      }
    },

    resetDestructibles() {
      populateDestructibles();
      handle.totalBuildings = destructibles.length;
      handle.destroyedCount = 0;
      handle.destructionPct = 0;
    },

    dispose() {
      const disposed = new Set<THREE.BufferGeometry>();
      group.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          if (!disposed.has(m.geometry)) {
            disposed.add(m.geometry);
            m.geometry.dispose();
          }
          if (Array.isArray(m.material)) m.material.forEach((mm) => mm.dispose());
          else m.material.dispose();
        }
      });
    },
  };

  return handle;
}
