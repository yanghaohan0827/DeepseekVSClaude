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
  visualRadius: number; // 视觉外包络半径（仅用于镜头防遮挡/防穿墙，不动物理碰撞）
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
  fadeMats?: Array<{ mat: THREE.Material & { opacity: number; transparent: boolean; depthWrite: boolean }; baseOpacity: number }>;
  curOpacity?: number;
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
  isLineOfSightBlocked(a: THREE.Vector3, b: THREE.Vector3): boolean;
  updateCameraOcclusion(camPos: THREE.Vector3, targets: THREE.Vector3[], dt: number): void;
  removePickup(id: number): void;
  resetDestructibles(): void;
  dispose(): void;
}

/** 确定性 2D 平滑价值噪声 & FBM（无需外部图片，毫秒级生成丰富自然肌理！） */
function hash2D(ix: number, iy: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) | 0;
  n = Math.imul(n, 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function tileableNoise(x: number, y: number, period: number, seed: number): number {
  const fx = x - Math.floor(x);
  const fy = y - Math.floor(y);
  const ix = ((Math.floor(x) % period) + period) % period;
  const iy = ((Math.floor(y) % period) + period) % period;
  const ix1 = (ix + 1) % period;
  const iy1 = (iy + 1) % period;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2D(ix, iy, seed);
  const b = hash2D(ix1, iy, seed);
  const c = hash2D(ix, iy1, seed);
  const d = hash2D(ix1, iy1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbmTile(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += tileableNoise(u * p, v * p, p, seed + i * 31) * amp;
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / norm;
}

function seededRand(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) | 0;
    return (s >>> 0) / 4294967296;
  };
}

function makeFloorTexture(mapId: MapId): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = seededRand(mapId === 'cybercity' ? 2077 : mapId === 'sanctuary' ? 777 : 101);

  if (mapId === 'cybercity') {
    // 1) 细颗粒湿润沥青底材 + 金属拼接地砖肌理
    const img = ctx.createImageData(size, size);
    const d = img.data;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const n1 = fbmTile(u, v, 8, 4, 17);
        const grain = (hash2D(x, y, 5) - 0.5) * 18;
        const puddle = Math.max(0, fbmTile(u, v, 6, 3, 99) - 0.6) * 2.2;
        const base = 22 + n1 * 20 + grain * 0.6 - puddle * 10;
        const idx = (y * size + x) * 4;
        d[idx] = Math.max(10, Math.min(72, base + 2));
        d[idx + 1] = Math.max(16, Math.min(92, base + 12 + puddle * 12));
        d[idx + 2] = Math.max(28, Math.min(130, base + 30 + puddle * 22));
        d[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    // 2) 金属广场板块接缝 + 微弱芯片电路纹
    ctx.strokeStyle = 'rgba(10, 18, 34, 0.55)';
    ctx.lineWidth = 3;
    for (let i = 0; i <= size; i += 64) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, size); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(size, i); ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(72, 168, 255, 0.16)';
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 65; i++) {
      const sx = Math.floor(rand() * 16) * 64;
      const sy = Math.floor(rand() * 16) * 64;
      const len = (1 + Math.floor(rand() * 3)) * 64;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      if (rand() < 0.5) ctx.lineTo(sx + len, sy);
      else ctx.lineTo(sx, sy + len);
      ctx.stroke();
      ctx.fillStyle = rand() < 0.5 ? 'rgba(82,232,255,0.45)' : 'rgba(165,120,255,0.45)';
      ctx.fillRect(sx - 3, sy - 3, 6, 6);
    }

    // 3) 十字主干道 + 双向车道虚线 + 斑马线
    ctx.fillStyle = 'rgba(18, 24, 36, 0.72)';
    ctx.fillRect(468, 0, 88, size);
    ctx.fillRect(0, 468, size, 88);
    ctx.strokeStyle = 'rgba(255, 208, 95, 0.62)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(509, 0); ctx.lineTo(509, 390); ctx.moveTo(515, 0); ctx.lineTo(515, 390);
    ctx.moveTo(509, 634); ctx.lineTo(509, size); ctx.moveTo(515, 634); ctx.lineTo(515, size);
    ctx.moveTo(0, 509); ctx.lineTo(390, 509); ctx.moveTo(0, 515); ctx.lineTo(390, 515);
    ctx.moveTo(634, 509); ctx.lineTo(size, 509); ctx.moveTo(634, 515); ctx.lineTo(size, 515);
    ctx.stroke();
    // 斑马线
    ctx.fillStyle = 'rgba(225, 240, 255, 0.45)';
    for (let k = -36; k <= 36; k += 12) {
      ctx.fillRect(512 + k - 3, 392, 6, 22);
      ctx.fillRect(512 + k - 3, 610, 6, 22);
      ctx.fillRect(392, 512 + k - 3, 22, 6);
      ctx.fillRect(610, 512 + k - 3, 22, 6);
    }

    // 4) 中央全息能量双环 + 外圈刻度
    ctx.strokeStyle = 'rgba(82, 232, 255, 0.65)';
    ctx.lineWidth = 6;
    ctx.beginPath(); ctx.arc(512, 512, 165, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(130, 110, 255, 0.5)';
    ctx.lineWidth = 8;
    ctx.beginPath(); ctx.arc(512, 512, 428, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(82, 232, 255, 0.42)';
    ctx.lineWidth = 3;
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      const r0 = i % 4 === 0 ? 172 : 176;
      const r1 = i % 4 === 0 ? 196 : 186;
      ctx.beginPath();
      ctx.moveTo(512 + Math.cos(a) * r0, 512 + Math.sin(a) * r0);
      ctx.lineTo(512 + Math.cos(a) * r1, 512 + Math.sin(a) * r1);
      ctx.stroke();
    }
  } else if (mapId === 'sanctuary') {
    // 1) 细腻白金大理石 veining 天然石脉底材
    const img = ctx.createImageData(size, size);
    const d = img.data;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const dx = u - 0.5, dy = v - 0.5;
        const rad = Math.hypot(dx, dy) * 2;
        const warp = fbmTile(u, v, 6, 4, 43);
        const vein = Math.pow(1 - Math.abs(Math.sin((u * 9 + v * 7 + warp * 2.4) * Math.PI)), 6);
        const grain = fbmTile(u, v, 16, 3, 73);
        const edgeDark = THREE.MathUtils.smoothstep(rad, 0.45, 1.0);
        const r = 236 - vein * 42 - grain * 18 - edgeDark * 112;
        const g = 228 - vein * 48 - grain * 18 - edgeDark * 118;
        const b = 248 - vein * 22 - grain * 12 - edgeDark * 68;
        const idx = (y * size + x) * 4;
        d[idx] = Math.max(40, Math.min(255, r));
        d[idx + 1] = Math.max(36, Math.min(255, g));
        d[idx + 2] = Math.max(68, Math.min(255, b));
        d[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    // 2) 辐射状扇形石砖接缝
    ctx.strokeStyle = 'rgba(105, 82, 160, 0.28)';
    ctx.lineWidth = 2.5;
    for (const rr of [92, 165, 240, 325, 420]) {
      ctx.beginPath(); ctx.arc(512, 512, rr, 0, Math.PI * 2); ctx.stroke();
    }
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(512 + Math.cos(a) * 92, 512 + Math.sin(a) * 92);
      ctx.lineTo(512 + Math.cos(a) * 465, 512 + Math.sin(a) * 465);
      ctx.stroke();
    }

    // 3) 镶金星象圣纹环 + 几何菱花
    ctx.strokeStyle = 'rgba(225, 178, 72, 0.78)';
    ctx.lineWidth = 7;
    ctx.beginPath(); ctx.arc(512, 512, 240, 0, Math.PI * 2); ctx.stroke();
    ctx.lineWidth = 5;
    ctx.beginPath(); ctx.arc(512, 512, 420, 0, Math.PI * 2); ctx.stroke();
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let i = 0; i <= 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const rr = i % 2 === 0 ? 236 : 168;
      if (i === 0) ctx.moveTo(512 + Math.cos(a) * rr, 512 + Math.sin(a) * rr);
      else ctx.lineTo(512 + Math.cos(a) * rr, 512 + Math.sin(a) * rr);
    }
    ctx.stroke();
    ctx.fillStyle = 'rgba(255, 224, 130, 0.55)';
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const px = 512 + Math.cos(a) * 325;
      const py = 512 + Math.sin(a) * 325;
      ctx.save(); ctx.translate(px, py); ctx.rotate(a + Math.PI / 4);
      ctx.fillRect(-7, -7, 14, 14);
      ctx.restore();
    }
  } else {
    // 遗迹荒原：多倍频黄土砂岩 + 苔草斑块 + 干涸地裂纹 + 风化古石环！
    const img = ctx.createImageData(size, size);
    const d = img.data;
    for (let y = 0; y < size; y++) {
      const v = y / size;
      for (let x = 0; x < size; x++) {
        const u = x / size;
        const dx = u - 0.5, dy = v - 0.5;
        const rad = Math.hypot(dx, dy) * 2;
        const sand = fbmTile(u, v, 8, 4, 11);
        const strata = Math.sin((u * 3.5 + v * 4.5 + sand * 1.4) * Math.PI * 2) * 0.5 + 0.5;
        const moss = Math.max(0, fbmTile(u, v, 6, 3, 57) - 0.58) * 2.2 * THREE.MathUtils.smoothstep(rad, 0.25, 0.85);
        const grit = (hash2D(x, y, 29) - 0.5) * 20;
        const rimDark = THREE.MathUtils.smoothstep(rad, 0.65, 1.0) * 62;
        let r = 198 + sand * 34 + strata * 16 + grit - rimDark;
        let g = 166 + sand * 26 + strata * 11 + grit * 0.85 - rimDark * 0.9;
        let b = 122 + sand * 18 + strata * 6 + grit * 0.65 - rimDark * 0.78;
        // 混入荒原风化草苔色斑
        r = r * (1 - moss * 0.45) + 104 * (moss * 0.45);
        g = g * (1 - moss * 0.45) + 122 * (moss * 0.45);
        b = b * (1 - moss * 0.45) + 74 * (moss * 0.45);
        const idx = (y * size + x) * 4;
        d[idx] = Math.max(36, Math.min(248, r));
        d[idx + 1] = Math.max(28, Math.min(232, g));
        d[idx + 2] = Math.max(22, Math.min(198, b));
        d[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    // 干涸岩板裂缝
    ctx.strokeStyle = 'rgba(72, 46, 26, 0.42)';
    for (let i = 0; i < 42; i++) {
      let cx = rand() * size;
      let cy = rand() * size;
      let ang = rand() * Math.PI * 2;
      ctx.lineWidth = 1.4 + rand() * 2.2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      for (let s = 0; s < 7; s++) {
        ang += (rand() - 0.5) * 0.9;
        cx += Math.cos(ang) * (16 + rand() * 24);
        cy += Math.sin(ang) * (16 + rand() * 24);
        ctx.lineTo(cx, cy);
      }
      ctx.stroke();
    }

    // 散落小鹅卵石斑点
    for (let i = 0; i < 260; i++) {
      const sx = rand() * size, sy = rand() * size;
      const rr = 1.5 + rand() * 4.2;
      ctx.fillStyle = rand() < 0.5 ? 'rgba(92, 66, 42, 0.35)' : 'rgba(240, 220, 185, 0.32)';
      ctx.beginPath(); ctx.ellipse(sx, sy, rr, rr * 0.65, rand() * Math.PI, 0, Math.PI * 2); ctx.fill();
    }

    // 风化遗迹双石环 + 刻度
    ctx.strokeStyle = 'rgba(245, 225, 175, 0.48)';
    ctx.lineWidth = 9;
    ctx.setLineDash([42, 16]);
    ctx.beginPath(); ctx.arc(512, 512, 178, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = 'rgba(235, 185, 95, 0.55)';
    ctx.lineWidth = 12;
    ctx.setLineDash([64, 20]);
    ctx.beginPath(); ctx.arc(512, 512, 428, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** 沉积岩 / 山峰 / 石柱 / 碎石专用高清层理贴图 */
function makeRockTexture(seed: number, warmTint = true): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const n = fbmTile(u, v, 6, 4, seed);
      const band = Math.sin((v * 14 + n * 1.9) * Math.PI * 2) * 0.5 + 0.5;
      const ridge = fbmTile(u, v, 12, 3, seed + 17);
      const topDust = THREE.MathUtils.smoothstep(1 - v, 0.65, 1.0) * 32;
      const crevice = band < 0.2 ? (0.2 - band) * 140 : 0;
      const idx = (y * size + x) * 4;
      if (warmTint) {
        d[idx] = Math.max(30, Math.min(235, 134 + n * 48 + band * 28 + ridge * 16 + topDust - crevice));
        d[idx + 1] = Math.max(24, Math.min(210, 98 + n * 38 + band * 22 + ridge * 12 + topDust * 0.9 - crevice));
        d[idx + 2] = Math.max(18, Math.min(180, 72 + n * 28 + band * 14 + ridge * 8 + topDust * 0.7 - crevice));
      } else {
        d[idx] = Math.max(24, Math.min(220, 90 + n * 40 + band * 22 - crevice));
        d[idx + 1] = Math.max(30, Math.min(225, 100 + n * 42 + band * 26 - crevice));
        d[idx + 2] = Math.max(42, Math.min(240, 128 + n * 46 + band * 30 - crevice));
      }
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // 垂直风化裂纹
  const rand = seededRand(seed + 99);
  ctx.strokeStyle = 'rgba(38, 26, 18, 0.45)';
  for (let i = 0; i < 20; i++) {
    let px = rand() * size;
    let py = rand() * size * 0.4;
    ctx.lineWidth = 1.5 + rand() * 2;
    ctx.beginPath(); ctx.moveTo(px, py);
    for (let s = 0; s < 6; s++) {
      px += (rand() - 0.5) * 18;
      py += 26 + rand() * 34;
      ctx.lineTo(px, py);
    }
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

/** 圣殿白金大理石 + 镶金浮雕与能量导管纹理 */
function makeMarblePrismTexture(accentHex: string, seed: number): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const warp = fbmTile(u, v, 5, 4, seed);
      const vein = Math.pow(1 - Math.abs(Math.sin((u * 5 + v * 6 + warp * 2.1) * Math.PI)), 7);
      const idx = (y * size + x) * 4;
      d[idx] = Math.max(80, Math.min(255, 212 - vein * 70 + warp * 20));
      d[idx + 1] = Math.max(76, Math.min(255, 200 - vein * 78 + warp * 18));
      d[idx + 2] = Math.max(115, Math.min(255, 240 - vein * 34 + warp * 14));
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // 水平镶金浮雕腰线
  for (const hy of [68, 196, 332, 444]) {
    ctx.fillStyle = 'rgba(224, 178, 72, 0.85)';
    ctx.fillRect(0, hy, size, 12);
    ctx.fillStyle = 'rgba(72, 50, 130, 0.5)';
    ctx.fillRect(0, hy + 12, size, 5);
  }
  // 竖向能量导管与星芒雕文
  ctx.fillStyle = accentHex;
  ctx.globalAlpha = 0.72;
  for (const vx of [62, 190, 318, 446]) {
    ctx.fillRect(vx, 0, 6, size);
  }
  ctx.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

/** 透明放射裂纹弹坑贴图（替代黑圆片！） */
function makeCraterTexture(mapId: MapId): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const rand = seededRand(mapId === 'cybercity' ? 303 : mapId === 'sanctuary' ? 404 : 505);
  const grad = ctx.createRadialGradient(256, 256, 12, 256, 256, 236);
  if (mapId === 'cybercity') {
    grad.addColorStop(0, 'rgba(6, 10, 22, 0.96)');
    grad.addColorStop(0.42, 'rgba(18, 28, 52, 0.8)');
    grad.addColorStop(0.68, 'rgba(65, 195, 255, 0.25)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  } else if (mapId === 'sanctuary') {
    grad.addColorStop(0, 'rgba(28, 20, 52, 0.92)');
    grad.addColorStop(0.45, 'rgba(72, 54, 128, 0.65)');
    grad.addColorStop(0.72, 'rgba(255, 218, 118, 0.28)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  } else {
    grad.addColorStop(0, 'rgba(32, 20, 12, 0.95)');
    grad.addColorStop(0.45, 'rgba(66, 44, 28, 0.78)');
    grad.addColorStop(0.72, 'rgba(116, 84, 52, 0.28)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  // 放射状不规则地裂纹
  ctx.strokeStyle = mapId === 'cybercity' ? 'rgba(95, 235, 255, 0.72)' : mapId === 'sanctuary' ? 'rgba(255, 224, 130, 0.68)' : 'rgba(28, 16, 8, 0.85)';
  for (let i = 0; i < 16; i++) {
    let a = (i / 16) * Math.PI * 2 + (rand() - 0.5) * 0.25;
    let r = 24;
    ctx.lineWidth = 4.2 - (i % 3) * 0.8;
    ctx.beginPath();
    ctx.moveTo(256 + Math.cos(a) * r, 256 + Math.sin(a) * r);
    for (let s = 0; s < 5; s++) {
      r += 28 + rand() * 20;
      a += (rand() - 0.5) * 0.28;
      ctx.lineTo(256 + Math.cos(a) * r, 256 + Math.sin(a) * r);
    }
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** 赛博建筑金属幕墙 + 玻璃反射 + 暖/冷灯光窗户 + 机械层 */
function makeBuildingWindowTexture(accentHex: string, variant = 0): THREE.CanvasTexture {
  const w = 512;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const rand = seededRand(variant === 0 ? 808 : 909);

  // 玻璃幕墙垂直反光渐变
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, variant === 0 ? '#274068' : '#2a2c54');
  bg.addColorStop(0.5, variant === 0 ? '#182844' : '#1b203e');
  bg.addColorStop(1, '#0e172a');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // 斜向玻璃反光带
  ctx.fillStyle = 'rgba(130, 210, 255, 0.08)';
  ctx.beginPath(); ctx.moveTo(0, 120); ctx.lineTo(w, 340); ctx.lineTo(w, 460); ctx.lineTo(0, 240); ctx.fill();
  ctx.beginPath(); ctx.moveTo(0, 560); ctx.lineTo(w, 720); ctx.lineTo(w, 780); ctx.lineTo(0, 620); ctx.fill();

  const cols = variant === 0 ? 8 : 10;
  const rows = 26;
  const cw = w / cols;
  const rh = h / rows;
  for (let row = 0; row < rows; row++) {
    const isMechFloor = row === 0 || row === 10 || row === 19;
    const isLobby = row >= rows - 2;
    if (isMechFloor) {
      ctx.fillStyle = '#0f1628';
      ctx.fillRect(0, row * rh, w, rh);
      ctx.fillStyle = accentHex;
      ctx.globalAlpha = 0.65;
      ctx.fillRect(0, row * rh + rh * 0.45, w, 4);
      ctx.globalAlpha = 1;
      continue;
    }
    for (let col = 0; col < cols; col++) {
      const x = col * cw + 6;
      const y = row * rh + 6;
      const ww = cw - 12;
      const wh = rh - 10;
      if (isLobby) {
        ctx.fillStyle = rand() < 0.7 ? accentHex : '#ffe8a8';
        ctx.globalAlpha = 0.78;
        ctx.fillRect(x, y, ww, wh);
        ctx.globalAlpha = 1;
        continue;
      }
      const lit = rand() > 0.34;
      if (lit) {
        const tone = rand();
        const wg = ctx.createLinearGradient(x, y, x, y + wh);
        if (tone > 0.86) {
          wg.addColorStop(0, accentHex); wg.addColorStop(1, '#2a68a8');
        } else if (tone > 0.62) {
          wg.addColorStop(0, '#ffe6b0'); wg.addColorStop(1, '#c9944e');
        } else {
          wg.addColorStop(0, '#a8e4ff'); wg.addColorStop(1, '#4b92cf');
        }
        ctx.fillStyle = wg;
        ctx.fillRect(x, y, ww, wh);
        // 窗帘/分隔柱剪影
        if (rand() < 0.4) {
          ctx.fillStyle = 'rgba(10, 18, 36, 0.38)';
          ctx.fillRect(x, y, ww * (0.25 + rand() * 0.35), wh);
        }
      } else {
        ctx.fillStyle = '#0c1424';
        ctx.fillRect(x, y, ww, wh);
      }
    }
    // 水平金属梁
    ctx.fillStyle = 'rgba(65, 92, 138, 0.55)';
    ctx.fillRect(0, row * rh, w, 3);
  }
  // 竖向钢结构筋
  ctx.fillStyle = 'rgba(55, 78, 120, 0.5)';
  for (let col = 0; col <= cols; col++) {
    ctx.fillRect(col * cw - 2, 0, 4, h);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

/** 程序化粗糙度贴图（RoughnessMap）：湿滑沥青斑块/风化岩石/大理石光泽！ */
function makeRoughnessTexture(mapId: MapId): THREE.CanvasTexture {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const n = fbmTile(u, v, 8, 3, mapId === 'cybercity' ? 21 : 41);
      let val = 215;
      if (mapId === 'cybercity') {
        const puddle = n > 0.58 ? (n - 0.58) * 2.5 : 0;
        val = Math.max(42, Math.min(220, 185 - puddle * 140));
      } else if (mapId === 'sanctuary') {
        val = Math.max(55, Math.min(165, 75 + n * 85));
      } else {
        val = Math.max(190, Math.min(252, 200 + n * 52));
      }
      const idx = (y * size + x) * 4;
      d[idx] = d[idx + 1] = d[idx + 2] = val;
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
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
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const n = (fbmTile(x / 256, y / 256, 8, 3, 63) - 0.5) * 165 * contrast + (hash2D(x, y, 7) - 0.5) * 55 + 128;
      const v = Math.max(0, Math.min(255, n));
      const idx = (y * 256 + x) * 4;
      d[idx] = d[idx + 1] = d[idx + 2] = v;
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  ctx.strokeStyle = 'rgba(60,60,60,0.34)';
  ctx.lineWidth = 2;
  for (let p = 0; p < 256; p += 64) {
    ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, 256); ctx.moveTo(0, p); ctx.lineTo(256, p); ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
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
  const floorRough = makeRoughnessTexture(mapId);
  const floorBump = makeSurfaceBumpTexture(10, mapId === 'wasteland' ? 1.35 : 0.85);
  const buildingBump = makeSurfaceBumpTexture(3, 1.0);
  const rockTexA = makeRockTexture(11, mapId !== 'cybercity');
  const rockTexB = makeRockTexture(47, mapId !== 'cybercity');
  const cityTexA = mapId === 'cybercity' ? makeBuildingWindowTexture(profile.accent, 0) : null;
  const cityTexB = mapId === 'cybercity' ? makeBuildingWindowTexture('#b488ff', 1) : null;
  const prismTexA = mapId === 'sanctuary' ? makeMarblePrismTexture('#85e4ff', 33) : null;
  const prismTexB = mapId === 'sanctuary' ? makeMarblePrismTexture('#ffd86e', 77) : null;
  const craterTex = makeCraterTexture(mapId);
  const allTextures: THREE.Texture[] = [floorTex, floorRough, floorBump, buildingBump, rockTexA, rockTexB, craterTex];
  if (cityTexA) allTextures.push(cityTexA);
  if (cityTexB) allTextures.push(cityTexB);
  if (prismTexA) allTextures.push(prismTexA);
  if (prismTexB) allTextures.push(prismTexB);

  const segs = 68;
  const mainGeo = new THREE.PlaneGeometry(radius * 2, radius * 2, segs, segs);
  mainGeo.rotateX(-Math.PI / 2);
  const posAttr = mainGeo.attributes.position as THREE.BufferAttribute;
  const colArr = new Float32Array(posAttr.count * 3);
  const lowCol = new THREE.Color(mapId === 'cybercity' ? '#d8e6ff' : mapId === 'sanctuary' ? '#f4efff' : '#f7ead6');
  const highCol = new THREE.Color(mapId === 'cybercity' ? '#88b4ff' : mapId === 'sanctuary' ? '#ffffff' : '#b8c494');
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

  const mainMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: floorTex,
    roughnessMap: floorRough,
    bumpMap: floorBump,
    bumpScale: mapId === 'wasteland' ? 0.55 : mapId === 'sanctuary' ? 0.24 : 0.22,
    roughness: mapId === 'cybercity' ? 0.82 : mapId === 'sanctuary' ? 0.65 : 0.96,
    metalness: mapId === 'cybercity' ? 0.36 : mapId === 'sanctuary' ? 0.14 : 0.04,
    vertexColors: true,
  });
  const mainPlatform = new THREE.Mesh(mainGeo, mainMat);
  mainPlatform.receiveShadow = true;
  group.add(mainPlatform);

  // 地形点缀地貌（带纹理的碎石堆 / 带灯臂发光路灯 / 镶金底座水晶簇！）
  const propCount = 34;
  for (let i = 0; i < propCount; i++) {
    const a = (i / propCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.2;
    const d = 18 + Math.random() * (radius - 26);
    const px = Math.cos(a) * d;
    const pz = Math.sin(a) * d;
    const py = getGroundHeight(px, pz);
    if (mapId === 'cybercity') {
      const lamp = new THREE.Group();
      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.14, 0.22, 4.4, 8),
        new THREE.MeshStandardMaterial({ color: '#2b3e5c', metalness: 0.72, roughness: 0.3 })
      );
      pole.position.y = 2.2;
      const arm = new THREE.Mesh(
        new THREE.BoxGeometry(1.3, 0.18, 0.2),
        new THREE.MeshStandardMaterial({ color: '#2b3e5c', metalness: 0.7, roughness: 0.3 })
      );
      arm.position.set(0.55, 4.25, 0);
      const glow = new THREE.Mesh(
        new THREE.BoxGeometry(0.75, 0.22, 0.42),
        new THREE.MeshBasicMaterial({ color: i % 2 === 0 ? '#4be8ff' : '#b284ff' })
      );
      glow.position.set(0.95, 4.1, 0);
      lamp.add(pole, arm, glow);
      lamp.position.set(px, py, pz);
      lamp.rotation.y = a + Math.PI;
      group.add(lamp);
    } else if (mapId === 'sanctuary') {
      const cg = new THREE.Group();
      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(0.95, 1.25, 0.55, 6),
        new THREE.MeshStandardMaterial({ color: '#e6c878', roughness: 0.35, metalness: 0.68 })
      );
      base.position.y = 0.25;
      const cry = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.9 + Math.random() * 0.9, 0),
        new THREE.MeshStandardMaterial({
          color: i % 2 === 0 ? '#c4b4ff' : '#85e4ff',
          map: (i % 2 === 0 ? prismTexA : prismTexB) ?? undefined,
          roughness: 0.18,
          metalness: 0.45,
          emissive: i % 2 === 0 ? '#322078' : '#0d4e78',
          emissiveIntensity: 0.35,
        })
      );
      cry.scale.set(0.72, 1.85, 0.72);
      cry.position.y = 1.65;
      cry.rotation.z = (Math.random() - 0.5) * 0.3;
      cg.add(base, cry);
      cg.position.set(px, py, pz);
      group.add(cg);
    } else {
      const boulder = new THREE.Mesh(
        new THREE.DodecahedronGeometry(1.1 + Math.random() * 1.8, 1),
        new THREE.MeshStandardMaterial({
          color: i % 2 === 0 ? '#d8c2a6' : '#baa082',
          map: i % 2 === 0 ? rockTexA : rockTexB,
          bumpMap: buildingBump,
          bumpScale: 0.48,
          roughness: 0.92,
        })
      );
      boulder.scale.set(1.4, 0.68, 1.12);
      boulder.position.set(px, py + 0.35, pz);
      boulder.rotation.set(Math.random() * 0.6, Math.random() * Math.PI, Math.random() * 0.6);
      group.add(boulder);
    }
  }

  // 底部岩锥/基座（带完整层理/大理石/金属纹理！）
  const underGeo = new THREE.ConeGeometry(radius * 0.88, 36, 24);
  underGeo.rotateX(Math.PI);
  const underMat = new THREE.MeshStandardMaterial({
    color: mapId === 'cybercity' ? 0x6280ad : mapId === 'sanctuary' ? 0xc2b2f0 : 0xd0b090,
    map: mapId === 'sanctuary' ? prismTexA ?? rockTexA : mapId === 'cybercity' ? cityTexA ?? rockTexB : rockTexB,
    bumpMap: buildingBump,
    bumpScale: 0.4,
    roughness: mapId === 'cybercity' ? 0.45 : 0.88,
    metalness: mapId === 'cybercity' ? 0.5 : 0.08,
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

  // 远景云环（已移除地图发光界环外悬空的 24 座山体/大楼/棱柱装饰群，避免界外穿帮！）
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
        r: 50 + (i % 3) * 9,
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
        baseColorHex = '#ffffff';
        mat = new THREE.MeshStandardMaterial({
          color: baseColorHex,
          map: (idx % 2 === 0 ? cityTexA : cityTexB) ?? undefined,
          bumpMap: buildingBump,
          bumpScale: 0.16,
          roughness: 0.34,
          metalness: 0.48,
          emissive: idx % 2 === 0 ? '#0d315c' : '#1b1642',
          emissiveIntensity: 0.42,
        });
      } else if (sp.kind === 'prism') {
        geo = new THREE.CylinderGeometry(sp.w * 0.35, sp.w * 0.62, sp.h, 6);
        geo.translate(0, sp.h * 0.5, 0);
        baseColorHex = '#ffffff';
        mat = new THREE.MeshStandardMaterial({
          color: baseColorHex,
          map: (idx % 2 === 0 ? prismTexA : prismTexB) ?? undefined,
          bumpMap: buildingBump,
          bumpScale: 0.18,
          roughness: 0.25,
          metalness: 0.52,
          emissive: idx % 2 === 0 ? '#24185e' : '#0a3a5e',
          emissiveIntensity: 0.32,
        });
      } else if (sp.kind === 'mountain') {
        geo = new THREE.ConeGeometry(sp.w * 0.88, sp.h, 9);
        geo.translate(0, sp.h * 0.5, 0);
        baseColorHex = idx % 2 === 0 ? '#e6cdb0' : '#cfb090';
        mat = new THREE.MeshStandardMaterial({
          color: baseColorHex,
          map: idx % 2 === 0 ? rockTexA : rockTexB,
          bumpMap: buildingBump,
          bumpScale: 0.65,
          roughness: 0.94,
          metalness: 0.02,
        });
      } else {
        geo = new THREE.CylinderGeometry(sp.w * 0.46, sp.w * 0.56, sp.h, 9);
        geo.translate(0, sp.h * 0.5, 0);
        baseColorHex = idx % 2 === 0 ? '#e8d0b2' : '#cfb292';
        mat = new THREE.MeshStandardMaterial({
          color: baseColorHex,
          map: idx % 2 === 0 ? rockTexA : rockTexB,
          bumpMap: buildingBump,
          bumpScale: 0.55,
          roughness: 0.92,
          metalness: 0.02,
        });
      }

      const bodyMesh = new THREE.Mesh(geo, mat);
      bodyMesh.castShadow = true;
      bodyMesh.receiveShadow = true;
      g.add(bodyMesh);

      // 细节装饰：屋顶天台/天线、圣殿金座与晶体尖顶、荒原岩帽层！
      if (sp.kind === 'building') {
        const cap = new THREE.Mesh(
          new THREE.BoxGeometry(sp.w * 1.06, 0.75, sp.w * 1.06),
          new THREE.MeshBasicMaterial({ color: idx % 2 === 0 ? '#4ae6ff' : '#b488ff' })
        );
        cap.position.y = sp.h;
        const spire = new THREE.Mesh(
          new THREE.CylinderGeometry(0.12, 0.3, 4.5, 6),
          new THREE.MeshStandardMaterial({ color: '#6b85ab', metalness: 0.7, roughness: 0.3 })
        );
        spire.position.y = sp.h + 2.25;
        g.add(cap, spire);
      } else if (sp.kind === 'prism') {
        const plinth = new THREE.Mesh(
          new THREE.CylinderGeometry(sp.w * 0.72, sp.w * 0.85, 1.4, 6),
          new THREE.MeshStandardMaterial({ color: '#e6c878', roughness: 0.32, metalness: 0.72 })
        );
        plinth.position.y = 0.7;
        const halo = new THREE.Mesh(
          new THREE.TorusGeometry(sp.w * 0.68, 0.18, 8, 28),
          new THREE.MeshBasicMaterial({ color: '#ffe89c', transparent: true, opacity: 0.82 })
        );
        halo.rotation.x = Math.PI / 2;
        halo.position.y = sp.h * 0.72;
        const tip = new THREE.Mesh(
          new THREE.OctahedronGeometry(sp.w * 0.32, 0),
          new THREE.MeshBasicMaterial({ color: idx % 2 === 0 ? '#85e4ff' : '#ffe89c' })
        );
        tip.scale.set(1, 1.8, 1);
        tip.position.y = sp.h + 1.5;
        g.add(plinth, halo, tip);
      } else if (sp.kind === 'pillar') {
        const capRock = new THREE.Mesh(
          new THREE.CylinderGeometry(sp.w * 0.56, sp.w * 0.44, 1.8, 8),
          new THREE.MeshStandardMaterial({
            color: '#e6d2b8',
            map: rockTexA,
            bumpMap: buildingBump,
            bumpScale: 0.45,
            roughness: 0.94,
          })
        );
        capRock.position.y = sp.h - 0.5;
        g.add(capRock);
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
      const fadeMats: NonNullable<Destructible['fadeMats']> = [];
      g.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          for (const rawMat of mats) {
            const fm = rawMat as THREE.Material & { opacity?: number; transparent?: boolean; depthWrite?: boolean };
            if (typeof fm.opacity === 'number' && typeof fm.transparent === 'boolean' && typeof fm.depthWrite === 'boolean') {
              fadeMats.push({
                mat: fm as THREE.Material & { opacity: number; transparent: boolean; depthWrite: boolean },
                baseOpacity: fm.opacity,
              });
            }
          }
        }
      });
      const visualRadius =
        sp.kind === 'mountain'
          ? sp.w * 0.90
          : sp.kind === 'prism'
            ? sp.w * 0.82
            : sp.kind === 'building'
              ? sp.w * 0.74
              : sp.w * 0.60;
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
        visualRadius,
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
        fadeMats,
        curOpacity: 1.0,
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
    const geo = new THREE.CircleGeometry(craterR * 1.35, 24);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      map: craterTex,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, getGroundHeight(x, z) + 0.08, z);
    m.rotation.y = Math.random() * Math.PI * 2;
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

    /** 镜头防穿模：仅防止镜头本体钻进建筑墙体内部或地下（挡视野的楼交给 updateCameraOcclusion 半透明淡出！） */
    clampCameraFromObstacles(_lookPos: THREE.Vector3, desiredCam: THREE.Vector3): THREE.Vector3 {
      const out = desiredCam.clone();
      for (const b of destructibles) {
        if (b.state === 'falling' || b.state === 'destroyed') continue;
        if (out.y > b.pos.y + b.height + 1.8 || out.y < b.pos.y - 1.0) continue;
        const dx = out.x - b.pos.x;
        const dz = out.z - b.pos.z;
        const dist = Math.hypot(dx, dz);
        const minR = Math.max(b.radius, b.visualRadius * 0.72) + 1.15;
        if (dist < minR) {
          if (dist < 0.01) {
            out.x = b.pos.x + minR;
          } else {
            out.x = b.pos.x + (dx / dist) * minR;
            out.z = b.pos.z + (dz / dist) * minR;
          }
        }
      }
      const gY = getGroundHeight(out.x, out.z);
      if (out.y < gY + 1.4) out.y = gY + 1.4;
      return out;
    },

    /** 精确检测两点间 3D 线段是否被未倒塌建筑遮挡（对齐 BT3 BtlChars_UpdateSightFlag / flag 0xBA） */
    isLineOfSightBlocked(a: THREE.Vector3, b: THREE.Vector3): boolean {
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const lenSq = dx * dx + dz * dz;
      if (lenSq < 0.01) return false;
      for (const bl of destructibles) {
        if (bl.state === 'falling' || bl.state === 'destroyed') continue;
        const t = Math.max(0, Math.min(1, ((bl.pos.x - a.x) * dx + (bl.pos.z - a.z) * dz) / lenSq));
        if (t <= 0.04 || t >= 0.96) continue;
        const cx = a.x + dx * t;
        const cy = a.y + (b.y - a.y) * t;
        const cz = a.z + dz * t;
        if (cy <= bl.pos.y + bl.height + 0.6 && cy >= bl.pos.y - 0.5) {
          if (Math.hypot(cx - bl.pos.x, cz - bl.pos.z) <= bl.radius + 0.35) {
            return true;
          }
        }
      }
      return false;
    },

    /** 仅当建筑/山体挡在摄像机与角色之间（或紧贴镜头前方）时平滑淡出成半透明，绝不遮挡视野！ */
    updateCameraOcclusion(camPos: THREE.Vector3, targets: THREE.Vector3[], dt: number): void {
      const step = Math.min(1, dt * 14);
      const checkPts: THREE.Vector3[] = [];
      for (const tgt of targets) {
        checkPts.push(tgt);
        checkPts.push(new THREE.Vector3(tgt.x, tgt.y + 1.25, tgt.z));
      }
      if (targets.length >= 2) {
        checkPts.push(targets[0].clone().lerp(targets[1], 0.5));
      }
      for (const bl of destructibles) {
        if (!bl.fadeMats || bl.fadeMats.length === 0) continue;
        let occludes = false;
        if (bl.state !== 'destroyed') {
          const occR = Math.max(bl.radius, bl.visualRadius) + 1.55;
          const topY = bl.pos.y + bl.height + 2.5;
          const botY = bl.pos.y - 1.5;
          const camToBl = Math.hypot(bl.pos.x - camPos.x, bl.pos.z - camPos.z);
          for (const tgt of checkPts) {
            const dx = tgt.x - camPos.x;
            const dz = tgt.z - camPos.z;
            const lenSq = dx * dx + dz * dz;
            if (lenSq < 0.1) continue;
            const camToTgt = Math.sqrt(lenSq);
            // 严格保证位于人物后方的建筑绝不淡出
            if (camToBl >= camToTgt + occR * 0.35) continue;
            // 镜头紧贴建筑边缘且朝向目标时直接判为遮挡
            if (camToBl <= occR + 1.6 && camToBl < camToTgt && camPos.y >= botY && camPos.y <= topY) {
              occludes = true;
              break;
            }
            const rawT = ((bl.pos.x - camPos.x) * dx + (bl.pos.z - camPos.z) * dz) / lenSq;
            if (rawT <= -0.08 || rawT >= 0.98) continue;
            const t = Math.max(0, Math.min(1, rawT));
            const cx = camPos.x + dx * t;
            const cy = camPos.y + (tgt.y - camPos.y) * t;
            const cz = camPos.z + dz * t;
            if (cy <= topY && cy >= botY) {
              if (Math.hypot(cx - bl.pos.x, cz - bl.pos.z) <= occR) {
                occludes = true;
                break;
              }
            }
          }
        }
        const targetOp = occludes ? 0.14 : 1.0;
        const curOp = bl.curOpacity ?? 1.0;
        const nextOp = Math.abs(curOp - targetOp) < 0.01 ? targetOp : curOp + (targetOp - curOp) * step;
        if (nextOp !== curOp) {
          bl.curOpacity = nextOp;
          const isTrans = nextOp < 0.985;
          for (const fm of bl.fadeMats) {
            const wantTrans = isTrans || fm.baseOpacity < 0.99;
            if (fm.mat.transparent !== wantTrans) {
              fm.mat.transparent = wantTrans;
              fm.mat.needsUpdate = true;
            }
            fm.mat.depthWrite = !isTrans;
            fm.mat.opacity = fm.baseOpacity * nextOp;
          }
        }
      }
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
      for (const tex of allTextures) tex.dispose();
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
