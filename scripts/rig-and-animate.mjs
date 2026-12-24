import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const modelsDir = path.join(rootDir, 'public', 'models');
const staticCacheDir = path.join(modelsDir, '.static');

// 欧拉角 (XYZ) 转四元数 [x, y, z, w]
function eulerToQuat(rx, ry, rz) {
  const c1 = Math.cos(rx * 0.5);
  const c2 = Math.cos(ry * 0.5);
  const c3 = Math.cos(rz * 0.5);
  const s1 = Math.sin(rx * 0.5);
  const s2 = Math.sin(ry * 0.5);
  const s3 = Math.sin(rz * 0.5);
  return [
    s1 * c2 * c3 + c1 * s2 * s3,
    c1 * s2 * c3 - s1 * c2 * s3,
    c1 * c2 * s3 + s1 * s2 * c3,
    c1 * c2 * c3 - s1 * s2 * s3,
  ];
}

// 点到线段最短距离
function pointToSegmentDist(px, py, pz, ax, ay, az, bx, by, bz) {
  const vx = bx - ax;
  const vy = by - ay;
  const vz = bz - az;
  const lenSq = vx * vx + vy * vy + vz * vz;
  let t = 0;
  if (lenSq > 1e-8) {
    t = ((px - ax) * vx + (py - ay) * vy + (pz - az) * vz) / lenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
  }
  const dx = px - (ax + t * vx);
  const dy = py - (ay + t * vy);
  const dz = pz - (az + t * vz);
  return Math.hypot(dx, dy, dz);
}

// 从 GLB 读取静态几何体属性
function readGLBGeometry(filePath) {
  const buf = fs.readFileSync(filePath);
  const magic = buf.readUInt32LE(0);
  if (magic !== 0x46546c67) throw new Error(`Invalid GLB magic in ${filePath}`);
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const binStart = 20 + jsonLen + 8;
  const prim = gltf.meshes[0].primitives[0];

  const readAttr = (accIdx, TypedArray) => {
    const acc = gltf.accessors[accIdx];
    const bv = gltf.bufferViews[acc.bufferView];
    const start = binStart + (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const bytes = TypedArray.BYTES_PER_ELEMENT * acc.count * (
      acc.type === 'SCALAR' ? 1 : acc.type === 'VEC2' ? 2 : acc.type === 'VEC3' ? 3 : 4
    );
    const slice = buf.subarray(start, start + bytes);
    return new TypedArray(slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength));
  };

  const positions = readAttr(prim.attributes.POSITION, Float32Array);
  const normals = readAttr(prim.attributes.NORMAL, Float32Array);
  const colors = readAttr(prim.attributes.COLOR_0, Float32Array);
  const indices = gltf.accessors[prim.indices].componentType === 5125
    ? readAttr(prim.indices, Uint32Array)
    : Uint32Array.from(readAttr(prim.indices, Uint16Array));

  return {
    name: gltf.meshes[0].name || 'Character',
    positions,
    normals,
    colors,
    indices,
  };
}

// 定义角色专属骨架（全部绑定姿态局部旋转为单位四元数，IBM 即纯平移）
function buildSkeleton(id) {
  const isDeepSeek = id === 'deepseek';
  // 居中偏移量（让角色双脚/中轴精确站在 X=0, Z=0）
  const centerShift = isDeepSeek ? [0.076, 0.0, -0.06] : [0.0, 0.0, -0.05];

  const handX = isDeepSeek ? 0.42 : 0.455;
  const handY = isDeepSeek ? 0.77 : 0.805;
  const foreX = isDeepSeek ? 0.32 : 0.34;
  const foreY = isDeepSeek ? 0.93 : 0.94;
  const armX = isDeepSeek ? 0.19 : 0.19;
  const armY = isDeepSeek ? 1.09 : 1.09;

  const joints = [
    { name: 'Root', parent: -1, pos: [0, 0, 0] },           // 0
    { name: 'Hips', parent: 0, pos: [0, 0.68, 0] },         // 1
    { name: 'Spine', parent: 1, pos: [0, 0.82, 0] },        // 2
    { name: 'Chest', parent: 2, pos: [0, 0.99, 0] },        // 3
    { name: 'Neck', parent: 3, pos: [0, 1.21, 0] },         // 4
    { name: 'Head', parent: 4, pos: [0, 1.32, 0] },         // 5
    { name: 'HairBack', parent: 5, pos: [0, 1.46, -0.22] }, // 6

    { name: 'ShoulderL', parent: 3, pos: [0.11, 1.12, 0] },   // 7
    { name: 'UpperArmL', parent: 7, pos: [armX, armY, 0] },   // 8
    { name: 'ForeArmL', parent: 8, pos: [foreX, foreY, 0] },  // 9
    { name: 'HandL', parent: 9, pos: [handX, handY, 0] },     // 10

    { name: 'ShoulderR', parent: 3, pos: [-0.11, 1.12, 0] },   // 11
    { name: 'UpperArmR', parent: 11, pos: [-armX, armY, 0] },  // 12
    { name: 'ForeArmR', parent: 12, pos: [-foreX, foreY, 0] }, // 13
    { name: 'HandR', parent: 13, pos: [-handX, handY, 0] },    // 14

    { name: 'UpLegL', parent: 1, pos: [0.105, 0.60, 0.02] }, // 15
    { name: 'LegL', parent: 15, pos: [0.105, 0.34, 0.02] },  // 16
    { name: 'FootL', parent: 16, pos: [0.105, 0.11, 0.03] }, // 17

    { name: 'UpLegR', parent: 1, pos: [-0.105, 0.60, 0.02] }, // 18
    { name: 'LegR', parent: 18, pos: [-0.105, 0.34, 0.02] },  // 19
    { name: 'FootR', parent: 19, pos: [-0.105, 0.11, 0.03] }, // 20

    { name: 'Skirt', parent: 1, pos: [0, 0.66, 0] },          // 21
  ];

  if (isDeepSeek) {
    joints.push(
      { name: 'TailBase', parent: 1, pos: [0.24, 0.42, -0.22] }, // 22
      { name: 'TailMid', parent: 22, pos: [0.46, 0.45, -0.32] }, // 23
      { name: 'TailTip', parent: 23, pos: [0.62, 0.43, -0.32] }, // 24
    );
  } else {
    joints.push(
      { name: 'HairL', parent: 5, pos: [0.36, 1.38, -0.10] },  // 22
      { name: 'HairR', parent: 5, pos: [-0.36, 1.38, -0.10] }, // 23
    );
  }

  // 计算局部平移 offset（相对父骨骼）与逆绑定矩阵（列主序 mat4）
  const localPositions = joints.map((j) => {
    if (j.parent === -1) return [...j.pos];
    const p = joints[j.parent].pos;
    return [j.pos[0] - p[0], j.pos[1] - p[1], j.pos[2] - p[2]];
  });

  const inverseBindMatrices = new Float32Array(joints.length * 16);
  for (let i = 0; i < joints.length; i++) {
    const o = i * 16;
    const [x, y, z] = joints[i].pos;
    inverseBindMatrices[o + 0] = 1;
    inverseBindMatrices[o + 5] = 1;
    inverseBindMatrices[o + 10] = 1;
    inverseBindMatrices[o + 15] = 1;
    inverseBindMatrices[o + 12] = -x;
    inverseBindMatrices[o + 13] = -y;
    inverseBindMatrices[o + 14] = -z;
  }

  const byName = Object.fromEntries(joints.map((j, i) => [j.name, i]));
  return { joints, localPositions, inverseBindMatrices, byName, centerShift, isDeepSeek };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

// 为每个顶点计算高质量解剖学蒙皮权重 + 网格拓扑 Laplacian 平滑
function computeSkinWeights(positions, indices, skel) {
  const vertCount = positions.length / 3;
  const numJoints = skel.joints.length;
  const B = skel.byName;

  // 密集权重缓存（平滑后截取 Top-4）
  let weights = new Float32Array(vertCount * numJoints);

  const addW = (v, jIdx, w) => {
    if (jIdx === undefined || w <= 0) return;
    weights[v * numJoints + jIdx] += w;
  };

  const normalizeRow = (arr, v) => {
    const o = v * numJoints;
    let sum = 0;
    for (let j = 0; j < numJoints; j++) sum += arr[o + j];
    if (sum > 1e-8) {
      const inv = 1 / sum;
      for (let j = 0; j < numJoints; j++) arr[o + j] *= inv;
    } else {
      arr[o + B.Hips] = 1.0;
    }
  };

  const J = skel.joints;

  for (let v = 0; v < vertCount; v++) {
    const x = positions[v * 3];
    const y = positions[v * 3 + 1];
    const z = positions[v * 3 + 2];
    const absX = Math.abs(x);
    const rXZ = Math.hypot(x, z);

    // 1) DeepSeek 鲸鱼尾巴专属区（右后侧明显外延）
    if (skel.isDeepSeek && x > 0.14 && y > 0.24 && y < 0.66 && z < -0.09) {
      const tailMask =
        smoothstep(0.14, 0.25, x) *
        smoothstep(-0.09, -0.18, z) *
        (1 - smoothstep(0.56, 0.66, y));
      if (tailMask > 0.02) {
        const wTip = smoothstep(0.45, 0.57, x);
        const wMid = smoothstep(0.27, 0.39, x) * (1 - wTip * 0.78);
        const wBase = Math.max(0.05, 1 - wMid - wTip);
        addW(v, B.TailBase, tailMask * wBase * 1.4);
        addW(v, B.TailMid, tailMask * wMid * 1.4);
        addW(v, B.TailTip, tailMask * wTip * 1.5);
        addW(v, B.Skirt, (1 - tailMask) * 0.65);
        addW(v, B.Hips, (1 - tailMask) * 0.35);
        normalizeRow(weights, v);
        continue;
      }
    }

    // 2) 头部 & 大发顶（y >= 1.32）
    if (y >= 1.28) {
      const headBlend = smoothstep(1.22, 1.36, y);
      // 后长发飘摆
      const backHairMask =
        smoothstep(-0.14, -0.26, z) *
        (1 - smoothstep(1.52, 1.72, y));
      // Claude 双侧长发飘摆
      let sideHairL = 0;
      let sideHairR = 0;
      if (!skel.isDeepSeek && y < 1.56 && z < 0.06) {
        sideHairL = smoothstep(0.28, 0.42, x) * (1 - smoothstep(1.42, 1.56, y));
        sideHairR = smoothstep(0.28, 0.42, -x) * (1 - smoothstep(1.42, 1.56, y));
      }
      const hairW = Math.min(0.85, backHairMask * 0.82);
      const neckW = (1 - headBlend) * 0.75;
      addW(v, B.Neck, neckW);
      addW(v, B.Head, headBlend * (1 - hairW * 0.78 - Math.max(sideHairL, sideHairR) * 0.75));
      addW(v, B.HairBack, backHairMask * 0.92);
      if (sideHairL > 0.01) addW(v, B.HairL, sideHairL * 0.95);
      if (sideHairR > 0.01) addW(v, B.HairR, sideHairR * 0.95);
      normalizeRow(weights, v);
      continue;
    }

    // 3) 后背垂落长发（与手臂、胸部彻底分开，避免挥拳拉扯头发）
    const isBackHair = z < -0.15 && y >= 0.88 && y < 1.28;
    if (isBackHair) {
      const backW = smoothstep(-0.15, -0.26, z);
      const topMix = smoothstep(0.95, 1.25, y);
      addW(v, B.HairBack, backW * (0.65 + 0.35 * topMix));
      addW(v, B.Chest, (1 - backW) * 0.55 + backW * (1 - topMix) * 0.35);
      addW(v, B.Neck, (1 - backW) * 0.25);
      if (!skel.isDeepSeek) {
        const sL = smoothstep(0.28, 0.44, x);
        const sR = smoothstep(0.28, 0.44, -x);
        if (sL > 0.01) addW(v, B.HairL, sL * 0.85);
        if (sR > 0.01) addW(v, B.HairR, sR * 0.85);
      }
      normalizeRow(weights, v);
      continue;
    }

    // 4) 手臂区域（左 +X / 右 -X）
    if (y >= 0.68 && y <= 1.22 && absX > 0.16 && z > -0.15) {
      const isLeft = x >= 0;
      const shIdx = isLeft ? B.ShoulderL : B.ShoulderR;
      const uaIdx = isLeft ? B.UpperArmL : B.UpperArmR;
      const faIdx = isLeft ? B.ForeArmL : B.ForeArmR;
      const hIdx = isLeft ? B.HandL : B.HandR;

      const dUA = pointToSegmentDist(
        x, y, z,
        J[uaIdx].pos[0], J[uaIdx].pos[1], J[uaIdx].pos[2],
        J[faIdx].pos[0], J[faIdx].pos[1], J[faIdx].pos[2],
      );
      const dFA = pointToSegmentDist(
        x, y, z,
        J[faIdx].pos[0], J[faIdx].pos[1], J[faIdx].pos[2],
        J[hIdx].pos[0], J[hIdx].pos[1], J[hIdx].pos[2],
      );
      const dH = Math.hypot(x - J[hIdx].pos[0], y - J[hIdx].pos[1], z - J[hIdx].pos[2]);

      const armMask = smoothstep(0.16, 0.25, absX) * smoothstep(0.68, 0.74, y);
      // 距离高斯基权重（柔顺但分明）
      const wUA = Math.exp(-dUA * dUA * 48);
      const wFA = Math.exp(-dFA * dFA * 52);
      const wH = Math.exp(-dH * dH * 65) * smoothstep(skel.isDeepSeek ? 0.34 : 0.37, skel.isDeepSeek ? 0.43 : 0.46, absX);

      // 外侧手臂末端明确归给 ForeArm/Hand
      const tipBoost = smoothstep(0.32, 0.43, absX);
      addW(v, hIdx, armMask * (wH * 1.45 + tipBoost * 0.45));
      addW(v, faIdx, armMask * (wFA * 1.3 + smoothstep(0.24, 0.36, absX) * (1 - tipBoost * 0.7)));
      addW(v, uaIdx, armMask * (wUA * 1.2 + (1 - smoothstep(0.22, 0.35, absX)) * 0.65));
      addW(v, shIdx, (1 - armMask * 0.6) * 0.55 * smoothstep(0.96, 1.12, y));
      // 与躯干过渡
      const torsoMix = 1 - armMask;
      addW(v, B.Chest, torsoMix * smoothstep(0.88, 1.04, y));
      addW(v, B.Spine, torsoMix * (1 - smoothstep(0.88, 1.04, y)));
      normalizeRow(weights, v);
      continue;
    }

    // 5) 下半身：双腿 vs 宽蓬蓬裙摆
    if (y < 0.68) {
      // 双腿核心区：脚部 (y<0.24) 全归脚/小腿；裙摆下沿宽外圈 (rXZ > 0.21) 归裙摆
      const isLegCore = y < 0.24 || rXZ < 0.205;
      const legBlend = isLegCore ? 1.0 : 1 - smoothstep(0.205, 0.285, rXZ);
      const skirtBlend = 1 - legBlend;

      if (legBlend > 0.01) {
        const isLeft = x >= 0;
        const ulIdx = isLeft ? B.UpLegL : B.UpLegR;
        const lIdx = isLeft ? B.LegL : B.LegR;
        const fIdx = isLeft ? B.FootL : B.FootR;

        // 严格区分左右脚，仅在裆部中间 (|x|<0.025, y>0.46) 稍微混入 Hips
        const wFoot = 1 - smoothstep(0.14, 0.26, y);
        const wLeg = smoothstep(0.14, 0.26, y) * (1 - smoothstep(0.41, 0.53, y));
        const wUp = smoothstep(0.41, 0.53, y);
        const hipBridge = smoothstep(0.48, 0.66, y) * (1 - smoothstep(0.03, 0.10, absX));

        addW(v, fIdx, legBlend * wFoot);
        addW(v, lIdx, legBlend * wLeg);
        addW(v, ulIdx, legBlend * wUp * (1 - hipBridge * 0.55));
        addW(v, B.Hips, legBlend * hipBridge * 0.65);
      }
      if (skirtBlend > 0.01) {
        const hipsSkirt = smoothstep(0.56, 0.68, y);
        addW(v, B.Skirt, skirtBlend * (1 - hipsSkirt * 0.45));
        addW(v, B.Hips, skirtBlend * hipsSkirt * 0.45);
      }
      normalizeRow(weights, v);
      continue;
    }

    // 6) 躯干中轴（Hips -> Spine -> Chest -> Neck）
    const wNeck = smoothstep(1.13, 1.24, y);
    const wChest = smoothstep(0.91, 1.04, y) * (1 - wNeck * 0.85);
    const wSpine = smoothstep(0.74, 0.86, y) * (1 - smoothstep(0.98, 1.12, y));
    const wHips = 1 - smoothstep(0.68, 0.84, y);
    addW(v, B.Hips, wHips + 0.05);
    addW(v, B.Spine, wSpine + 0.05);
    addW(v, B.Chest, wChest + 0.05);
    addW(v, B.Neck, wNeck);
    normalizeRow(weights, v);
  }

  // 构建邻接表进行拓扑 Laplacian 权重平滑（6轮），让关节弯曲顺滑无折裂！
  const adj = Array.from({ length: vertCount }, () => []);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i];
    const b = indices[i + 1];
    const c = indices[i + 2];
    adj[a].push(b, c);
    adj[b].push(a, c);
    adj[c].push(a, b);
  }
  // 简易去重，降低开销
  for (let v = 0; v < vertCount; v++) {
    const row = adj[v];
    if (row.length > 16) adj[v] = [...new Set(row)];
  }

  // 注意：避免左右脚通过近邻互相粘连，仅在同侧或躯干上平滑
  let curW = weights;
  let nextW = new Float32Array(vertCount * numJoints);
  const legMask = new Uint8Array(numJoints);
  for (const name of ['UpLegL', 'LegL', 'FootL']) legMask[B[name]] = 1; // L
  for (const name of ['UpLegR', 'LegR', 'FootR']) legMask[B[name]] = 2; // R

  for (let pass = 0; pass < 6; pass++) {
    for (let v = 0; v < vertCount; v++) {
      const nb = adj[v];
      const o = v * numJoints;
      if (!nb.length) {
        for (let j = 0; j < numJoints; j++) nextW[o + j] = curW[o + j];
        continue;
      }
      const vx = positions[v * 3];
      const vy = positions[v * 3 + 1];
      const isLowFoot = vy < 0.25;
      let cnt = 0;
      for (let j = 0; j < numJoints; j++) nextW[o + j] = 0;
      for (let k = 0; k < nb.length; k++) {
        const u = nb[k];
        // 脚部绝不跨左右轴平滑
        if (isLowFoot && vx * positions[u * 3] < 0) continue;
        const uo = u * numJoints;
        for (let j = 0; j < numJoints; j++) {
          nextW[o + j] += curW[uo + j];
        }
        cnt++;
      }
      if (cnt > 0) {
        const inv = 1 / cnt;
        for (let j = 0; j < numJoints; j++) {
          const avg = nextW[o + j] * inv;
          // 保持原有权重 52% + 邻域平均 48%，防止过度糊化
          nextW[o + j] = curW[o + j] * 0.52 + avg * 0.48;
        }
        // 强制清理对侧腿部的微量泄露
        const keepSide = vx >= 0 ? 1 : 2;
        if (vy < 0.46) {
          for (let j = 0; j < numJoints; j++) {
            if (legMask[j] && legMask[j] !== keepSide) nextW[o + j] = 0;
          }
        }
        normalizeRow(nextW, v);
      } else {
        for (let j = 0; j < numJoints; j++) nextW[o + j] = curW[o + j];
      }
    }
    const tmp = curW;
    curW = nextW;
    nextW = tmp;
  }
  weights = curW;

  // 截取 Top-4 权重，写入标准 glTF JOINTS_0 (Uint8) & WEIGHTS_0 (Float32)
  const joints0 = new Uint8Array(vertCount * 4);
  const weights0 = new Float32Array(vertCount * 4);
  const usage = new Uint32Array(numJoints);

  for (let v = 0; v < vertCount; v++) {
    const o = v * numJoints;
    // 选择最大的 4 个权重
    const topIdx = [0, 0, 0, 0];
    const topVal = [0, 0, 0, 0];
    for (let j = 0; j < numJoints; j++) {
      const val = weights[o + j];
      if (val <= topVal[3]) continue;
      let p = 3;
      while (p > 0 && val > topVal[p - 1]) {
        topVal[p] = topVal[p - 1];
        topIdx[p] = topIdx[p - 1];
        p--;
      }
      topVal[p] = val;
      topIdx[p] = j;
    }
    let sum = topVal[0] + topVal[1] + topVal[2] + topVal[3];
    if (sum < 1e-8) {
      topIdx[0] = B.Hips;
      topVal[0] = 1;
      sum = 1;
    }
    const inv = 1 / sum;
    for (let k = 0; k < 4; k++) {
      const w = topVal[k] * inv;
      joints0[v * 4 + k] = topIdx[k];
      weights0[v * 4 + k] = w;
      if (w > 0.1) usage[topIdx[k]]++;
    }
  }

  return { joints0, weights0, usage };
}

/**
 * 构建全套《龙珠 Z：电光火石 3》风格关键帧骨骼动画！
 *
 * 右手定则速查（角色正面朝 +Z，头顶 +Y，左侧 +X）：
 * - rx > 0：前倾/弯腰/低头；手臂/腿从 -Y 往后摆
 * - rx < 0：后仰/抬头；手臂/腿从 -Y 往前抬（出拳/踢腿/举掌！）
 * - ry > 0：向左转（+Z -> +X）；右肩向前送
 * - ry < 0：向右转（+Z -> -X）；左肩向前送
 * - rz > 0：左臂外展抬起（+X 上抬）；右臂向内收
 * - rz < 0：右臂外展抬起（-X 上抬）；左臂向内收
 */
function buildAnimations(skel) {
  const B = skel.byName;
  const isDS = skel.isDeepSeek;

  const baseHips = skel.localPositions[B.Hips];
  const clips = [];

  // 辅助：创建一段关键帧动画
  // frames: [{ t, hipsPos?: [dx,dy,dz], rot: { BoneName: [rx,ry,rz] } }]
  const makeClip = (name, frames) => {
    const times = new Float32Array(frames.map((f) => f.t));
    // 收集所有出现过的骨骼名
    const boneNames = new Set();
    let hasHipsPos = false;
    for (const f of frames) {
      if (f.hipsPos) hasHipsPos = true;
      if (f.rot) for (const k of Object.keys(f.rot)) boneNames.add(k);
    }

    const channels = [];
    if (hasHipsPos) {
      const vals = new Float32Array(frames.length * 3);
      for (let i = 0; i < frames.length; i++) {
        const dp = frames[i].hipsPos || [0, 0, 0];
        vals[i * 3 + 0] = baseHips[0] + dp[0];
        vals[i * 3 + 1] = baseHips[1] + dp[1];
        vals[i * 3 + 2] = baseHips[2] + dp[2];
      }
      channels.push({ node: B.Hips, path: 'translation', times, values: vals, type: 'VEC3' });
    }

    for (const bn of boneNames) {
      const idx = B[bn];
      if (idx === undefined) continue;
      const vals = new Float32Array(frames.length * 4);
      let prevQ = null;
      for (let i = 0; i < frames.length; i++) {
        const r = (frames[i].rot && frames[i].rot[bn]) || [0, 0, 0];
        let q = eulerToQuat(r[0], r[1], r[2]);
        // 四元数半球连续化，防止 SLERP 走长弧抽搐！
        if (prevQ) {
          const dot = q[0] * prevQ[0] + q[1] * prevQ[1] + q[2] * prevQ[2] + q[3] * prevQ[3];
          if (dot < 0) q = [-q[0], -q[1], -q[2], -q[3]];
        }
        prevQ = q;
        vals[i * 4 + 0] = q[0];
        vals[i * 4 + 1] = q[1];
        vals[i * 4 + 2] = q[2];
        vals[i * 4 + 3] = q[3];
      }
      channels.push({ node: idx, path: 'rotation', times, values: vals, type: 'VEC4' });
    }

    clips.push({ name, channels });
  };

  // 角色专属飘动辅助（尾 / 侧发）
  const extraIdle = (s) => isDS
    ? { TailBase: [0.06, Math.sin(s) * 0.24, 0], TailMid: [0.04, Math.sin(s - 0.8) * 0.34, 0], TailTip: [0, Math.sin(s - 1.5) * 0.42, 0] }
    : { HairL: [0.08, 0, Math.sin(s) * 0.08 + 0.05], HairR: [0.08, 0, -Math.sin(s) * 0.08 - 0.05] };

  // 1) idle — 战斗护架呼吸待机（1.6s 循环）
  {
    const frames = [];
    const N = 9;
    const dur = 1.6;
    for (let i = 0; i < N; i++) {
      const p = (i / (N - 1)) * Math.PI * 2;
      const b = Math.sin(p);
      frames.push({
        t: (i / (N - 1)) * dur,
        hipsPos: [0, b * 0.038, 0],
        rot: {
          Hips: [0.05, 0.22, 0],
          Spine: [0.04 + b * 0.03, -0.06, 0],
          Chest: [0.04 + b * 0.04, -0.08, 0],
          Head: [-0.08 - b * 0.04, -0.1, 0],
          HairBack: [0.14 + Math.sin(p - 0.6) * 0.1, 0, 0],
          Skirt: [0.08 + b * 0.05, 0, 0],
          // 经典龙珠格斗护架：双拳微抬护身！
          UpperArmL: [-0.55 - b * 0.05, 0.2, 0.22],
          ForeArmL: [-0.85, 0, -0.25],
          HandL: [-0.15, 0, 0],
          UpperArmR: [-0.72 + b * 0.05, -0.25, -0.18],
          ForeArmR: [-0.95, 0, 0.28],
          HandR: [-0.15, 0, 0],
          // 双腿前后错开微曲
          UpLegL: [-0.22 - b * 0.04, 0, 0.08],
          LegL: [0.34 + b * 0.05, 0, 0],
          FootL: [-0.12, 0, 0],
          UpLegR: [0.14 + b * 0.04, 0, -0.08],
          LegR: [0.22 + b * 0.04, 0, 0],
          FootR: [-0.15, 0, 0],
          ...extraIdle(p),
        },
      });
    }
    makeClip('idle', frames);
  }

  // 2) move — 飞行推进（0.8s 循环）
  {
    const frames = [];
    const N = 7;
    const dur = 0.8;
    for (let i = 0; i < N; i++) {
      const p = (i / (N - 1)) * Math.PI * 2;
      const b = Math.sin(p);
      frames.push({
        t: (i / (N - 1)) * dur,
        hipsPos: [0, 0.04 + b * 0.03, 0],
        rot: {
          Hips: [0.28, 0, 0],
          Spine: [0.1, 0, 0],
          Chest: [0.08, 0, 0],
          Head: [-0.36, 0, 0],
          HairBack: [0.36 + b * 0.1, 0, 0],
          Skirt: [0.24 + b * 0.08, 0, 0],
          UpperArmL: [0.35, 0, 0.35 + b * 0.06],
          ForeArmL: [-0.3, 0, 0],
          UpperArmR: [0.35, 0, -0.35 - b * 0.06],
          ForeArmR: [-0.3, 0, 0],
          UpLegL: [-0.38, 0, 0.06],
          LegL: [0.68 + b * 0.08, 0, 0],
          FootL: [0.28, 0, 0],
          UpLegR: [0.24, 0, -0.06],
          LegR: [0.28 - b * 0.06, 0, 0],
          FootR: [0.35, 0, 0],
          ...(isDS
            ? { TailBase: [0.32, Math.sin(p) * 0.28, 0], TailMid: [0.18, Math.sin(p - 0.7) * 0.4, 0], TailTip: [0.1, Math.sin(p - 1.3) * 0.45, 0] }
            : { HairL: [0.35, 0, 0.22 + b * 0.07], HairR: [0.35, 0, -0.22 - b * 0.07] }),
        },
      });
    }
    makeClip('move', frames);
  }

  // 3) dash — 爆气极速突进（0.5s 循环）
  {
    const frames = [];
    const N = 5;
    const dur = 0.5;
    for (let i = 0; i < N; i++) {
      const p = (i / (N - 1)) * Math.PI * 2;
      const b = Math.sin(p);
      frames.push({
        t: (i / (N - 1)) * dur,
        hipsPos: [0, 0.05 + b * 0.025, 0],
        rot: {
          Hips: [0.58, 0, 0],
          Spine: [0.12, 0, 0],
          Chest: [0.08, 0, 0],
          Head: [-0.66, 0, 0],
          HairBack: [0.65 + b * 0.14, 0, 0],
          Skirt: [0.42 + b * 0.12, 0, 0],
          UpperArmL: [0.85, 0, 0.42],
          ForeArmL: [-0.15, 0, 0],
          UpperArmR: [0.85, 0, -0.42],
          ForeArmR: [-0.15, 0, 0],
          UpLegL: [0.22, 0, 0.04],
          LegL: [0.52 + b * 0.06, 0, 0],
          FootL: [0.45, 0, 0],
          UpLegR: [0.34, 0, -0.04],
          LegR: [0.24, 0, 0],
          FootR: [0.48, 0, 0],
          ...(isDS
            ? { TailBase: [0.52, b * 0.22, 0], TailMid: [0.25, Math.sin(p - 0.6) * 0.36, 0], TailTip: [0.15, Math.sin(p - 1.2) * 0.45, 0] }
            : { HairL: [0.58, 0, 0.34 + b * 0.1], HairR: [0.58, 0, -0.34 - b * 0.1] }),
        },
      });
    }
    makeClip('dash', frames);
  }

  // 4) charge — 爆气蓄能（0.4s 高频震颤循环）
  {
    const frames = [];
    const N = 5;
    const dur = 0.4;
    for (let i = 0; i < N; i++) {
      const p = (i / (N - 1)) * Math.PI * 2;
      const v = Math.sin(p);
      frames.push({
        t: (i / (N - 1)) * dur,
        hipsPos: [0, -0.08 + v * 0.015, 0],
        rot: {
          Hips: [0.06, 0, 0],
          Spine: [-0.08, 0, 0],
          Chest: [-0.16 + v * 0.03, 0, 0],
          Head: [-0.22 + v * 0.04, 0, 0],
          HairBack: [0.52 + v * 0.16, 0, 0],
          Skirt: [0.38 + v * 0.14, 0, 0],
          // 双拳猛收腰侧咆哮！
          UpperArmL: [-0.25, 0, 0.55 + v * 0.06],
          ForeArmL: [-1.15, 0, -0.35],
          HandL: [-0.2, 0, 0],
          UpperArmR: [-0.25, 0, -0.55 - v * 0.06],
          ForeArmR: [-1.15, 0, 0.35],
          HandR: [-0.2, 0, 0],
          // 扎实马步
          UpLegL: [-0.36, 0, 0.24],
          LegL: [0.62, 0, 0],
          FootL: [-0.26, 0, 0],
          UpLegR: [-0.36, 0, -0.24],
          LegR: [0.62, 0, 0],
          FootR: [-0.26, 0, 0],
          ...(isDS
            ? { TailBase: [0.22, 0.35 + v * 0.25, 0], TailMid: [-0.25, v * 0.35, 0], TailTip: [-0.2, -v * 0.4, 0] }
            : { HairL: [0.38, 0, 0.48 + v * 0.12], HairR: [0.38, 0, -0.48 - v * 0.12] }),
        },
      });
    }
    makeClip('charge', frames);
  }

  // 5) attack_1 — 迅捷左直拳（0.28s）
  makeClip('attack_1', [
    {
      t: 0.0,
      hipsPos: [0, -0.02, -0.04],
      rot: {
        Hips: [0.08, 0.42, 0], Chest: [0.05, 0.25, 0], Head: [-0.08, -0.52, 0],
        UpperArmL: [0.22, 0, 0.32], ForeArmL: [-0.95, 0, 0],
        UpperArmR: [-0.75, 0, -0.18], ForeArmR: [-1.1, 0, 0.28],
        UpLegL: [0.18, 0, 0.12], LegL: [0.32, 0, 0], UpLegR: [-0.28, 0, -0.1], LegR: [0.38, 0, 0],
        Skirt: [0.18, 0.12, 0], HairBack: [0.22, 0, 0],
        ...(isDS ? { TailBase: [0.12, -0.25, 0], TailMid: [0.05, -0.35, 0] } : {}),
      },
    },
    {
      t: 0.10,
      hipsPos: [0, -0.04, 0.12],
      rot: {
        Hips: [0.18, -0.58, 0], Spine: [0.08, -0.22, 0], Chest: [0.08, -0.24, 0], Head: [-0.2, 0.85, 0],
        // 左拳笔直轰出！
        ShoulderL: [-0.15, -0.25, 0], UpperArmL: [-1.42, 0, 0.12], ForeArmL: [-0.08, 0, 0], HandL: [0, 0, 0],
        UpperArmR: [0.38, 0, -0.36], ForeArmR: [-0.95, 0, 0.15],
        UpLegL: [-0.45, 0, 0.14], LegL: [0.52, 0, 0], UpLegR: [0.38, 0, -0.12], LegR: [0.22, 0, 0],
        Skirt: [0.28, -0.25, 0], HairBack: [0.42, 0.35, 0],
        ...(isDS ? { TailBase: [0.2, 0.45, 0], TailMid: [0.12, 0.55, 0], TailTip: [0.08, 0.4, 0] } : { HairL: [0.3, 0, 0.35], HairR: [0.2, 0, -0.25] }),
      },
    },
    {
      t: 0.28,
      hipsPos: [0, 0, 0],
      rot: {
        Hips: [0.06, -0.15, 0], Chest: [0.04, -0.08, 0], Head: [-0.08, 0.18, 0],
        UpperArmL: [-0.65, 0, 0.22], ForeArmL: [-0.75, 0, -0.18],
        UpperArmR: [-0.65, 0, -0.2], ForeArmR: [-0.85, 0, 0.22],
        UpLegL: [-0.2, 0, 0.08], LegL: [0.3, 0, 0], UpLegR: [0.12, 0, -0.08], LegR: [0.22, 0, 0],
      },
    },
  ]);

  // 6) attack_2 — 右钩拳猛扫（0.28s）
  makeClip('attack_2', [
    {
      t: 0.0,
      hipsPos: [0, -0.03, -0.02],
      rot: {
        Hips: [0.08, -0.48, 0], Chest: [0.05, -0.26, 0], Head: [-0.08, 0.58, 0],
        UpperArmR: [-0.65, 0, -1.05], ForeArmR: [-0.75, 0, 0.2],
        UpperArmL: [-0.55, 0, 0.25], ForeArmL: [-1.05, 0, -0.2],
        UpLegL: [-0.22, 0, 0.12], LegL: [0.34, 0, 0], UpLegR: [0.16, 0, -0.12], LegR: [0.28, 0, 0],
        Skirt: [0.18, -0.2, 0],
        ...(isDS ? { TailBase: [0.15, 0.35, 0], TailMid: [0.1, 0.45, 0] } : {}),
      },
    },
    {
      t: 0.10,
      hipsPos: [0, -0.04, 0.14],
      rot: {
        Hips: [0.16, 0.62, 0], Spine: [0.08, 0.26, 0], Chest: [0.06, 0.28, 0], Head: [-0.18, -0.92, 0],
        // 右拳大幅度横扫勾拳！
        ShoulderR: [-0.12, 0.28, 0], UpperArmR: [-1.32, 0.55, -0.35], ForeArmR: [-0.45, 0, 0.65],
        UpperArmL: [0.35, 0, 0.38], ForeArmL: [-0.85, 0, -0.12],
        UpLegR: [-0.48, 0, -0.14], LegR: [0.5, 0, 0], UpLegL: [0.34, 0, 0.12], LegL: [0.24, 0, 0],
        Skirt: [0.32, 0.28, 0], HairBack: [0.38, -0.35, 0],
        ...(isDS ? { TailBase: [0.22, -0.5, 0], TailMid: [0.1, -0.62, 0], TailTip: [0, -0.45, 0] } : { HairL: [0.28, 0, 0.28], HairR: [0.32, 0, -0.38] }),
      },
    },
    {
      t: 0.28,
      hipsPos: [0, 0, 0],
      rot: {
        Hips: [0.06, 0.15, 0], Chest: [0.04, 0.08, 0], Head: [-0.08, -0.18, 0],
        UpperArmL: [-0.55, 0, 0.22], ForeArmL: [-0.85, 0, -0.22],
        UpperArmR: [-0.65, 0, -0.22], ForeArmR: [-0.75, 0, 0.22],
      },
    },
  ]);

  // 7) attack_3 — 凌空回旋高踢（0.32s）
  makeClip('attack_3', [
    {
      t: 0.0,
      hipsPos: [0, 0.02, 0],
      rot: {
        Hips: [-0.14, 0.45, 0.2], Chest: [0.06, 0.2, 0], Head: [0.06, -0.45, 0],
        UpperArmL: [-0.35, 0, 0.68], UpperArmR: [-0.35, 0, -0.68],
        UpLegR: [-0.85, 0, -0.25], LegR: [1.15, 0, 0],
        UpLegL: [0.22, 0, 0.1], LegL: [0.32, 0, 0],
        Skirt: [0.32, 0.15, 0.15],
      },
    },
    {
      t: 0.12,
      hipsPos: [0, 0.08, 0.1],
      rot: {
        // 全身侧倾，右腿凌空高扫！
        Hips: [-0.36, 0.72, 0.48], Spine: [0.08, -0.18, -0.14], Chest: [0.06, -0.22, -0.12], Head: [0.22, -0.35, -0.2],
        UpperArmL: [0.22, 0, 0.95], ForeArmL: [-0.35, 0, 0],
        UpperArmR: [-0.45, 0, -0.78], ForeArmR: [-0.55, 0, 0],
        UpLegR: [-1.42, 0, -0.52], LegR: [0.08, 0, 0], FootR: [0.42, 0, 0],
        UpLegL: [0.28, 0, 0.12], LegL: [0.55, 0, 0],
        Skirt: [0.52, 0.25, 0.24], HairBack: [0.48, -0.35, -0.18],
        ...(isDS ? { TailBase: [0.3, -0.55, -0.25], TailMid: [0.2, -0.68, 0] } : { HairL: [0.42, 0, 0.45], HairR: [0.42, 0, -0.45] }),
      },
    },
    {
      t: 0.32,
      hipsPos: [0, 0, 0],
      rot: {
        Hips: [0.06, 0.15, 0], UpperArmL: [-0.55, 0, 0.22], UpperArmR: [-0.65, 0, -0.22],
        UpLegR: [0.12, 0, -0.08], LegR: [0.2, 0, 0],
      },
    },
  ]);

  // 8) attack_4 — 击飞双拳重锤砸击（0.34s）
  makeClip('attack_4', [
    {
      t: 0.0,
      hipsPos: [0, 0.1, -0.06],
      rot: {
        // 双拳高举头顶蓄力！
        Hips: [-0.26, 0, 0], Spine: [-0.14, 0, 0], Chest: [-0.18, 0, 0], Head: [0.22, 0, 0],
        UpperArmL: [-2.55, 0, 0.22], ForeArmL: [-0.35, 0, -0.2],
        UpperArmR: [-2.55, 0, -0.22], ForeArmR: [-0.35, 0, 0.2],
        UpLegL: [0.26, 0, 0.1], LegL: [0.65, 0, 0], UpLegR: [0.26, 0, -0.1], LegR: [0.65, 0, 0],
        Skirt: [0.28, 0, 0], HairBack: [0.25, 0, 0],
        ...(isDS ? { TailBase: [-0.35, 0, 0], TailMid: [-0.3, 0, 0] } : {}),
      },
    },
    {
      t: 0.13,
      hipsPos: [0, -0.14, 0.18],
      rot: {
        // 全力前劈轰砸击飞！
        Hips: [0.48, 0, 0], Spine: [0.16, 0, 0], Chest: [0.16, 0, 0], Head: [-0.52, 0, 0],
        UpperArmL: [-1.18, 0, 0.14], ForeArmL: [-0.2, 0, -0.25],
        UpperArmR: [-1.18, 0, -0.14], ForeArmR: [-0.2, 0, 0.25],
        UpLegL: [-0.46, 0, 0.16], LegL: [0.58, 0, 0], UpLegR: [0.18, 0, -0.16], LegR: [0.45, 0, 0],
        Skirt: [0.48, 0, 0], HairBack: [0.68, 0, 0],
        ...(isDS ? { TailBase: [0.45, 0.35, 0], TailMid: [0.35, 0.45, 0], TailTip: [0.2, 0.3, 0] } : { HairL: [0.55, 0, 0.45], HairR: [0.55, 0, -0.45] }),
      },
    },
    {
      t: 0.34,
      hipsPos: [0, 0, 0],
      rot: {
        Hips: [0.06, 0.12, 0], UpperArmL: [-0.55, 0, 0.22], UpperArmR: [-0.65, 0, -0.22],
      },
    },
  ]);

  // 9) blast — 单掌气弹速射（0.24s）
  makeClip('blast', [
    {
      t: 0.0,
      hipsPos: [0, -0.02, -0.04],
      rot: {
        Hips: [0.06, -0.28, 0], Chest: [0.05, -0.18, 0], Head: [-0.08, 0.42, 0],
        UpperArmL: [-1.42, 0, 0.06], ForeArmL: [-0.08, 0, 0], HandL: [-0.45, 0, 0],
        UpperArmR: [-0.55, 0, -0.35], ForeArmR: [-1.05, 0, 0.2],
        UpLegL: [-0.3, 0, 0.1], LegL: [0.38, 0, 0], UpLegR: [0.22, 0, -0.1], LegR: [0.24, 0, 0],
      },
    },
    {
      t: 0.08,
      hipsPos: [0, -0.02, -0.1],
      rot: {
        Hips: [-0.08, -0.32, 0], Chest: [-0.08, -0.2, 0], Head: [0.06, 0.48, 0],
        UpperArmL: [-1.52, 0, 0.12], ForeArmL: [-0.06, 0, 0], HandL: [-0.58, 0, 0],
        UpperArmR: [-0.35, 0, -0.45], ForeArmR: [-0.95, 0, 0.2],
        HairBack: [0.35, 0, 0], Skirt: [0.25, 0, 0],
        ...(isDS ? { TailBase: [0.25, 0.35, 0] } : {}),
      },
    },
    {
      t: 0.24,
      hipsPos: [0, 0, 0],
      rot: {
        Hips: [0.05, -0.12, 0], UpperArmL: [-0.6, 0, 0.22], ForeArmL: [-0.8, 0, -0.2],
        UpperArmR: [-0.65, 0, -0.2], ForeArmR: [-0.9, 0, 0.24],
      },
    },
  ]);

  // 10) super_charge — 经典龟派气功式侧身腰际聚能（0.65s 循环）
  {
    const frames = [];
    const N = 7;
    const dur = 0.65;
    for (let i = 0; i < N; i++) {
      const p = (i / (N - 1)) * Math.PI * 2;
      const v = Math.sin(p * 2);
      frames.push({
        t: (i / (N - 1)) * dur,
        hipsPos: [0, -0.12 + v * 0.015, -0.05],
        rot: {
          Hips: [0.16, 0.72, 0], Spine: [0.08, 0.25, 0], Chest: [0.08, 0.28, 0], Head: [-0.14, -1.08, 0],
          HairBack: [0.46 + v * 0.14, 0, 0], Skirt: [0.36 + v * 0.1, 0, 0],
          // 双手聚于右腰侧！
          UpperArmR: [0.25, 0.2, -0.42 + v * 0.04], ForeArmR: [-1.18, 0.4, 0.35], HandR: [-0.25, 0, 0],
          UpperArmL: [-0.62, 0.55, -0.45 + v * 0.04], ForeArmL: [-0.92, -0.25, -0.58], HandL: [-0.25, 0, 0],
          UpLegL: [-0.42, 0, 0.24], LegL: [0.68, 0, 0], FootL: [-0.26, 0, 0],
          UpLegR: [-0.34, 0, -0.28], LegR: [0.62, 0, 0], FootR: [-0.28, 0, 0],
          ...(isDS
            ? { TailBase: [0.32, 0.45 + v * 0.22, 0], TailMid: [-0.15, 0.4 + v * 0.3, 0], TailTip: [-0.1, v * 0.35, 0] }
            : { HairL: [0.4, 0, 0.42 + v * 0.08], HairR: [0.4, 0, -0.42 - v * 0.08] }),
        },
      });
    }
    makeClip('super_charge', frames);
  }

  // 11) super_fire — 双掌全力前推释放光束（0.45s 循环）
  {
    const frames = [];
    const N = 5;
    const dur = 0.45;
    for (let i = 0; i < N; i++) {
      const p = (i / (N - 1)) * Math.PI * 2;
      const v = Math.sin(p * 2);
      frames.push({
        t: (i / (N - 1)) * dur,
        hipsPos: [0, -0.06, -0.08 + v * 0.025],
        rot: {
          Hips: [0.22 + v * 0.03, 0, 0], Spine: [0.1, 0, 0], Chest: [0.1, 0, 0], Head: [-0.32, 0, 0],
          HairBack: [0.68 + v * 0.16, 0, 0], Skirt: [0.52 + v * 0.14, 0, 0],
          // 双掌向前并拢平推轰击！
          ShoulderL: [-0.12, -0.22, 0], UpperArmL: [-1.46 + v * 0.04, 0.18, -0.24], ForeArmL: [-0.12, 0, -0.1], HandL: [-0.55, 0, 0],
          ShoulderR: [-0.12, 0.22, 0], UpperArmR: [-1.46 - v * 0.04, -0.18, 0.24], ForeArmR: [-0.12, 0, 0.1], HandR: [-0.55, 0, 0],
          UpLegL: [-0.45, 0, 0.18], LegL: [0.52, 0, 0], FootL: [-0.12, 0, 0],
          UpLegR: [0.28, 0, -0.18], LegR: [0.35, 0, 0], FootR: [-0.12, 0, 0],
          ...(isDS
            ? { TailBase: [0.42, v * 0.3, 0], TailMid: [0.22, -v * 0.42, 0], TailTip: [0.1, v * 0.48, 0] }
            : { HairL: [0.62, 0, 0.52 + v * 0.1], HairR: [0.62, 0, -0.52 - v * 0.1] }),
        },
      });
    }
    makeClip('super_fire', frames);
  }

  // 12) ult_charge — 究极奥义高举双臂汇聚能量核（0.6s 循环）
  {
    const frames = [];
    const N = 7;
    const dur = 0.6;
    for (let i = 0; i < N; i++) {
      const p = (i / (N - 1)) * Math.PI * 2;
      const v = Math.sin(p * 2);
      frames.push({
        t: (i / (N - 1)) * dur,
        hipsPos: [0, 0.08 + v * 0.025, 0],
        rot: {
          Hips: [-0.14, 0, 0], Spine: [-0.12, 0, 0], Chest: [-0.16, 0, 0], Head: [-0.28, 0, 0],
          HairBack: [0.65 + v * 0.16, 0, 0], Skirt: [0.45 + v * 0.14, 0, 0],
          // 双臂高举向天聚起元气弹/星芒核！
          UpperArmL: [-2.68 + v * 0.06, 0, 0.38], ForeArmL: [-0.2, 0, 0], HandL: [-0.35, 0, 0],
          UpperArmR: [-2.68 - v * 0.06, 0, -0.38], ForeArmR: [-0.2, 0, 0], HandR: [-0.35, 0, 0],
          UpLegL: [-0.22, 0, 0.18], LegL: [0.42, 0, 0], UpLegR: [-0.22, 0, -0.18], LegR: [0.42, 0, 0],
          ...(isDS
            ? { TailBase: [-0.25, v * 0.36, 0], TailMid: [-0.35, -v * 0.45, 0], TailTip: [-0.2, v * 0.5, 0] }
            : { HairL: [0.55, 0, 0.58 + v * 0.12], HairR: [0.55, 0, -0.58 - v * 0.12] }),
        },
      });
    }
    makeClip('ult_charge', frames);
  }

  // 13) ult_fire & clash 复用强力爆发姿态
  makeClip('ult_fire', [
    {
      t: 0.0,
      hipsPos: [0, -0.06, -0.1],
      rot: {
        Hips: [0.3, 0, 0], Spine: [0.14, 0, 0], Chest: [0.14, 0, 0], Head: [-0.42, 0, 0],
        HairBack: [0.85, 0, 0], Skirt: [0.65, 0, 0],
        UpperArmL: [-1.52, 0.15, -0.2], ForeArmL: [-0.08, 0, -0.08], HandL: [-0.6, 0, 0],
        UpperArmR: [-1.52, -0.15, 0.2], ForeArmR: [-0.08, 0, 0.08], HandR: [-0.6, 0, 0],
        UpLegL: [-0.52, 0, 0.2], LegL: [0.55, 0, 0], UpLegR: [0.32, 0, -0.2], LegR: [0.35, 0, 0],
        ...(isDS ? { TailBase: [0.5, 0.4, 0], TailMid: [0.3, -0.5, 0], TailTip: [0.2, 0.55, 0] } : { HairL: [0.75, 0, 0.62], HairR: [0.75, 0, -0.62] }),
      },
    },
    {
      t: 0.18,
      hipsPos: [0, -0.05, -0.14],
      rot: {
        Hips: [0.24, 0, 0], Spine: [0.1, 0, 0], Chest: [0.12, 0, 0], Head: [-0.36, 0, 0],
        HairBack: [0.72, 0, 0], Skirt: [0.55, 0, 0],
        UpperArmL: [-1.42, 0.18, -0.24], ForeArmL: [-0.14, 0, -0.12], HandL: [-0.55, 0, 0],
        UpperArmR: [-1.42, -0.18, 0.24], ForeArmR: [-0.14, 0, 0.12], HandR: [-0.55, 0, 0],
        UpLegL: [-0.48, 0, 0.2], LegL: [0.52, 0, 0], UpLegR: [0.28, 0, -0.2], LegR: [0.32, 0, 0],
        ...(isDS ? { TailBase: [0.42, -0.4, 0], TailMid: [0.22, 0.5, 0], TailTip: [0.1, -0.55, 0] } : { HairL: [0.65, 0, 0.52], HairR: [0.65, 0, -0.52] }),
      },
    },
    {
      t: 0.36,
      hipsPos: [0, -0.06, -0.1],
      rot: {
        Hips: [0.3, 0, 0], Spine: [0.14, 0, 0], Chest: [0.14, 0, 0], Head: [-0.42, 0, 0],
        HairBack: [0.85, 0, 0], Skirt: [0.65, 0, 0],
        UpperArmL: [-1.52, 0.15, -0.2], ForeArmL: [-0.08, 0, -0.08], HandL: [-0.6, 0, 0],
        UpperArmR: [-1.52, -0.15, 0.2], ForeArmR: [-0.08, 0, 0.08], HandR: [-0.6, 0, 0],
        UpLegL: [-0.52, 0, 0.2], LegL: [0.55, 0, 0], UpLegR: [0.32, 0, -0.2], LegR: [0.35, 0, 0],
        ...(isDS ? { TailBase: [0.5, 0.4, 0], TailMid: [0.3, -0.5, 0], TailTip: [0.2, 0.55, 0] } : { HairL: [0.75, 0, 0.62], HairR: [0.75, 0, -0.62] }),
      },
    },
  ]);

  // 14) clash — 拼波死斗角力
  makeClip('clash', [
    {
      t: 0.0,
      hipsPos: [0, -0.09, -0.06],
      rot: {
        Hips: [0.32, 0, 0], Chest: [0.12, 0, 0], Head: [-0.36, 0, 0],
        UpperArmL: [-1.5, 0.2, -0.22], ForeArmL: [-0.15, 0, -0.1], HandL: [-0.58, 0, 0],
        UpperArmR: [-1.5, -0.2, 0.22], ForeArmR: [-0.15, 0, 0.1], HandR: [-0.58, 0, 0],
        UpLegL: [-0.5, 0, 0.22], LegL: [0.64, 0, 0], UpLegR: [0.34, 0, -0.22], LegR: [0.42, 0, 0],
        HairBack: [0.75, 0, 0], Skirt: [0.5, 0, 0],
        ...(isDS ? { TailBase: [0.45, 0.35, 0], TailMid: [0.25, -0.45, 0] } : {}),
      },
    },
    {
      t: 0.12,
      hipsPos: [0, -0.1, -0.1],
      rot: {
        Hips: [0.28, 0, 0], Chest: [0.1, 0, 0], Head: [-0.32, 0, 0],
        UpperArmL: [-1.42, 0.2, -0.26], ForeArmL: [-0.22, 0, -0.12], HandL: [-0.52, 0, 0],
        UpperArmR: [-1.42, -0.2, 0.26], ForeArmR: [-0.22, 0, 0.12], HandR: [-0.52, 0, 0],
        UpLegL: [-0.46, 0, 0.22], LegL: [0.68, 0, 0], UpLegR: [0.32, 0, -0.22], LegR: [0.46, 0, 0],
        HairBack: [0.85, 0, 0], Skirt: [0.58, 0, 0],
        ...(isDS ? { TailBase: [0.45, -0.35, 0], TailMid: [0.25, 0.45, 0] } : {}),
      },
    },
    {
      t: 0.24,
      hipsPos: [0, -0.09, -0.06],
      rot: {
        Hips: [0.32, 0, 0], Chest: [0.12, 0, 0], Head: [-0.36, 0, 0],
        UpperArmL: [-1.5, 0.2, -0.22], ForeArmL: [-0.15, 0, -0.1], HandL: [-0.58, 0, 0],
        UpperArmR: [-1.5, -0.2, 0.22], ForeArmR: [-0.15, 0, 0.1], HandR: [-0.58, 0, 0],
        UpLegL: [-0.5, 0, 0.22], LegL: [0.64, 0, 0], UpLegR: [0.34, 0, -0.22], LegR: [0.42, 0, 0],
        HairBack: [0.75, 0, 0], Skirt: [0.5, 0, 0],
        ...(isDS ? { TailBase: [0.45, 0.35, 0], TailMid: [0.25, -0.45, 0] } : {}),
      },
    },
  ]);

  // 15) guard — 交叉格挡防御（0.6s）
  makeClip('guard', [
    {
      t: 0.0,
      hipsPos: [0, -0.11, -0.04],
      rot: {
        Hips: [0.12, 0.15, 0], Spine: [0.1, 0, 0], Chest: [0.12, 0, 0], Head: [-0.08, -0.15, 0],
        // 双臂紧紧交叉挡于面门胸前！
        UpperArmL: [-1.25, 0.38, -0.52], ForeArmL: [-1.05, 0, -0.42],
        UpperArmR: [-1.18, -0.38, 0.52], ForeArmR: [-1.12, 0, 0.42],
        UpLegL: [-0.42, 0, 0.18], LegL: [0.68, 0, 0], FootL: [-0.26, 0, 0],
        UpLegR: [-0.24, 0, -0.18], LegR: [0.52, 0, 0], FootR: [-0.26, 0, 0],
        Skirt: [0.2, 0, 0], HairBack: [0.18, 0, 0],
      },
    },
    {
      t: 0.6,
      hipsPos: [0, -0.12, -0.04],
      rot: {
        Hips: [0.13, 0.15, 0], Spine: [0.1, 0, 0], Chest: [0.13, 0, 0], Head: [-0.08, -0.15, 0],
        UpperArmL: [-1.25, 0.38, -0.52], ForeArmL: [-1.05, 0, -0.42],
        UpperArmR: [-1.18, -0.38, 0.52], ForeArmR: [-1.12, 0, 0.42],
        UpLegL: [-0.42, 0, 0.18], LegL: [0.68, 0, 0], FootL: [-0.26, 0, 0],
        UpLegR: [-0.24, 0, -0.18], LegR: [0.52, 0, 0], FootR: [-0.26, 0, 0],
        Skirt: [0.2, 0, 0], HairBack: [0.18, 0, 0],
      },
    },
  ]);

  // 16) hitstun — 受击仰折（0.3s）
  makeClip('hitstun', [
    {
      t: 0.0,
      hipsPos: [0, -0.04, -0.06],
      rot: {
        Hips: [-0.22, -0.12, 0.08], Spine: [-0.18, 0, 0], Chest: [-0.24, -0.1, 0], Head: [-0.36, 0.2, 0.12],
        UpperArmL: [-0.25, 0, 0.72], ForeArmL: [-0.4, 0, 0],
        UpperArmR: [-0.2, 0, -0.68], ForeArmR: [-0.45, 0, 0],
        UpLegL: [-0.18, 0, 0.1], LegL: [0.45, 0, 0],
        UpLegR: [0.15, 0, -0.1], LegR: [0.35, 0, 0],
        HairBack: [-0.25, 0, 0], Skirt: [-0.18, 0, 0],
      },
    },
    {
      t: 0.12,
      hipsPos: [0, -0.06, -0.14],
      rot: {
        Hips: [-0.36, -0.18, 0.14], Spine: [-0.26, 0, 0], Chest: [-0.28, -0.12, 0], Head: [-0.48, 0.28, 0.16],
        UpperArmL: [-0.15, 0, 0.95], ForeArmL: [-0.28, 0, 0],
        UpperArmR: [-0.12, 0, -0.92], ForeArmR: [-0.28, 0, 0],
        UpLegL: [-0.32, 0, 0.12], LegL: [0.65, 0, 0],
        UpLegR: [0.22, 0, -0.12], LegR: [0.48, 0, 0],
        HairBack: [-0.35, 0, 0], Skirt: [-0.28, 0, 0],
      },
    },
    {
      t: 0.3,
      hipsPos: [0, 0, 0],
      rot: {
        Hips: [-0.12, 0, 0], Chest: [-0.1, 0, 0], Head: [-0.14, 0, 0],
        UpperArmL: [-0.42, 0, 0.32], UpperArmR: [-0.42, 0, -0.32],
      },
    },
  ]);

  // 17) knockback — 击飞失衡大字翻滚（0.5s 循环）
  {
    const frames = [];
    const N = 5;
    const dur = 0.5;
    for (let i = 0; i < N; i++) {
      const p = (i / (N - 1)) * Math.PI * 2;
      frames.push({
        t: (i / (N - 1)) * dur,
        hipsPos: [0, 0, 0],
        rot: {
          Hips: [-0.45 + Math.sin(p) * 0.16, 0, Math.sin(p) * 0.18],
          Chest: [-0.24, 0, 0], Head: [-0.42, Math.sin(p) * 0.25, 0],
          UpperArmL: [-0.65, 0, 1.15 + Math.sin(p) * 0.2], ForeArmL: [-0.35, 0, 0],
          UpperArmR: [-0.65, 0, -1.15 - Math.sin(p) * 0.2], ForeArmR: [-0.35, 0, 0],
          UpLegL: [-0.42 + Math.sin(p) * 0.2, 0, 0.24], LegL: [0.65, 0, 0],
          UpLegR: [-0.12 - Math.sin(p) * 0.2, 0, -0.24], LegR: [0.85, 0, 0],
          HairBack: [-0.35, 0, 0], Skirt: [-0.25, 0, 0],
          ...(isDS ? { TailBase: [-0.3, Math.sin(p) * 0.5, 0] } : {}),
        },
      });
    }
    makeClip('knockback', frames);
  }

  // 18) ko — 倒地瘫软（0.7s 定格）
  makeClip('ko', [
    {
      t: 0.0,
      hipsPos: [0, -0.1, 0],
      rot: {
        Hips: [-0.55, 0, 0], Chest: [-0.25, 0, 0], Head: [-0.35, 0.2, 0],
        UpperArmL: [0, 0, 0.8], UpperArmR: [0, 0, -0.8],
        UpLegL: [-0.2, 0, 0.16], LegL: [0.5, 0, 0], UpLegR: [-0.1, 0, -0.16], LegR: [0.35, 0, 0],
      },
    },
    {
      t: 0.45,
      hipsPos: [0, -0.35, 0],
      rot: {
        Hips: [-1.42, 0, 0.12], Chest: [-0.08, 0, 0], Head: [0.1, 0.35, 0],
        UpperArmL: [0.1, 0, 1.05], ForeArmL: [-0.35, 0, 0],
        UpperArmR: [0.1, 0, -1.0], ForeArmR: [-0.28, 0, 0],
        UpLegL: [0.05, 0, 0.18], LegL: [0.22, 0, 0], UpLegR: [0.05, 0, -0.14], LegR: [0.14, 0, 0],
        HairBack: [0.2, 0, 0], Skirt: [0.15, 0, 0],
      },
    },
    {
      t: 0.7,
      hipsPos: [0, -0.36, 0],
      rot: {
        Hips: [-1.48, 0, 0.12], Chest: [-0.05, 0, 0], Head: [0.12, 0.38, 0],
        UpperArmL: [0.1, 0, 1.08], ForeArmL: [-0.35, 0, 0],
        UpperArmR: [0.1, 0, -1.02], ForeArmR: [-0.28, 0, 0],
        UpLegL: [0.05, 0, 0.18], LegL: [0.22, 0, 0], UpLegR: [0.05, 0, -0.14], LegR: [0.14, 0, 0],
      },
    },
  ]);

  // 19) win — 专属胜利庆祝动作（1.8s 循环）
  {
    const frames = [];
    const N = 9;
    const dur = 1.8;
    for (let i = 0; i < N; i++) {
      const p = (i / (N - 1)) * Math.PI * 2;
      const b = Math.sin(p);
      if (isDS) {
        // DeepSeek：双臂开心高挥 + 鲸尾欢快猛摆！
        frames.push({
          t: (i / (N - 1)) * dur,
          hipsPos: [0, Math.abs(b) * 0.12, 0],
          rot: {
            Hips: [-0.04, Math.sin(p) * 0.18, 0],
            Chest: [-0.08, 0, Math.sin(p) * 0.08],
            Head: [-0.14, -Math.sin(p) * 0.12, Math.sin(p) * 0.1],
            UpperArmL: [-2.45 + b * 0.18, 0, 0.52 + Math.sin(p) * 0.18],
            ForeArmL: [-0.25, 0, 0],
            UpperArmR: [-2.25 - b * 0.18, 0, -0.52 - Math.sin(p) * 0.18],
            ForeArmR: [-0.35, 0, 0],
            UpLegL: [-0.18, 0, 0.1], LegL: [0.28 + Math.max(0, b) * 0.25, 0, 0],
            UpLegR: [-0.12, 0, -0.1], LegR: [0.22 + Math.max(0, -b) * 0.25, 0, 0],
            Skirt: [0.22 + Math.abs(b) * 0.12, 0, 0],
            TailBase: [0.1, Math.sin(p * 2) * 0.45, 0],
            TailMid: [0.08, Math.sin(p * 2 - 0.6) * 0.58, 0],
            TailTip: [0, Math.sin(p * 2 - 1.2) * 0.68, 0],
          },
        });
      } else {
        // Claude：优雅单手叉腰 + 右手高举挥星芒！
        frames.push({
          t: (i / (N - 1)) * dur,
          hipsPos: [0, b * 0.05, 0],
          rot: {
            Hips: [-0.02, -0.22, Math.sin(p) * 0.06],
            Chest: [-0.06, 0.14, 0],
            Head: [-0.08, 0.18, -0.06 + Math.sin(p) * 0.06],
            UpperArmL: [-0.25, 0, 0.55], ForeArmL: [-1.18, 0, -0.58], // 叉腰
            UpperArmR: [-2.35 + b * 0.1, 0, -0.45 + Math.sin(p) * 0.22], // 高举挥手
            ForeArmR: [-0.25, 0, Math.sin(p * 2) * 0.22],
            UpLegL: [-0.08, 0, 0.12], LegL: [0.12, 0, 0],
            UpLegR: [-0.16, 0, -0.08], LegR: [0.24, 0, 0],
            Skirt: [0.16 + b * 0.06, 0, 0],
            HairBack: [0.18 + b * 0.08, 0, 0],
            HairL: [0.15, 0, 0.14 + b * 0.06],
            HairR: [0.15, 0, -0.14 - b * 0.06],
          },
        });
      }
    }
    makeClip('win', frames);
  }

  return clips;
}

// 写出完整的带 skins + animations 的标准 glTF 2.0 GLB 文件
function writeSkinnedGLB(outPath, name, geo, skinData, skel, clips) {
  const align4 = (n) => (n + 3) & ~3;
  const chunks = [];
  const bufferViews = [];
  const accessors = [];
  let offset = 0;

  const pushBuffer = (typedArr, target) => {
    const raw = Buffer.from(typedArr.buffer, typedArr.byteOffset, typedArr.byteLength);
    const pad = (4 - (raw.length % 4)) % 4;
    const byteOffset = offset;
    chunks.push(raw);
    if (pad) chunks.push(Buffer.alloc(pad));
    offset += raw.length + pad;
    const bvIdx = bufferViews.length;
    const bv = { buffer: 0, byteOffset, byteLength: raw.length };
    if (target !== undefined) bv.target = target;
    bufferViews.push(bv);
    return bvIdx;
  };

  const pushAccessor = (bvIdx, componentType, count, type, minMax) => {
    const accIdx = accessors.length;
    const acc = { bufferView: bvIdx, componentType, count, type };
    if (minMax) {
      acc.min = minMax.min;
      acc.max = minMax.max;
    }
    accessors.push(acc);
    return accIdx;
  };

  // 计算居中后顶点边界
  const pos = geo.positions;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    if (pos[i] < minX) minX = pos[i]; if (pos[i] > maxX) maxX = pos[i];
    if (pos[i + 1] < minY) minY = pos[i + 1]; if (pos[i + 1] > maxY) maxY = pos[i + 1];
    if (pos[i + 2] < minZ) minZ = pos[i + 2]; if (pos[i + 2] > maxZ) maxZ = pos[i + 2];
  }

  const vertCount = pos.length / 3;
  const accPos = pushAccessor(pushBuffer(pos, 34962), 5126, vertCount, 'VEC3', {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
  });
  const accNorm = pushAccessor(pushBuffer(geo.normals, 34962), 5126, vertCount, 'VEC3');
  const accCol = pushAccessor(pushBuffer(geo.colors, 34962), 5126, vertCount, 'VEC3');
  const accJoints = pushAccessor(pushBuffer(skinData.joints0, 34962), 5121, vertCount, 'VEC4');
  const accWeights = pushAccessor(pushBuffer(skinData.weights0, 34962), 5126, vertCount, 'VEC4');
  const accIdx = pushAccessor(pushBuffer(geo.indices, 34963), 5125, geo.indices.length, 'SCALAR');
  const accIBM = pushAccessor(pushBuffer(skel.inverseBindMatrices), 5126, skel.joints.length, 'MAT4');

  // 节点构造：0 = 蒙皮网格节点，1..J = 骨骼节点
  const meshNodeIdx = 0;
  const jointNodeIndices = skel.joints.map((_, i) => 1 + i);

  const nodes = [
    { name: `${name}Mesh`, mesh: 0, skin: 0 },
  ];

  // 为每根骨头建立 children 列表
  const childMap = Array.from({ length: skel.joints.length }, () => []);
  skel.joints.forEach((j, i) => {
    if (j.parent >= 0) childMap[j.parent].push(1 + i);
  });

  skel.joints.forEach((j, i) => {
    const node = {
      name: j.name,
      translation: skel.localPositions[i],
    };
    if (childMap[i].length > 0) node.children = childMap[i];
    nodes.push(node);
  });

  // 序列化动画剪辑
  const animations = clips.map((clip) => {
    const samplers = [];
    const channels = [];
    const timeCache = new Map();
    for (const ch of clip.channels) {
      const tKey = `${ch.times.length}:${ch.times[0]}:${ch.times[ch.times.length - 1]}`;
      let accT = timeCache.get(tKey);
      if (accT === undefined) {
        accT = pushAccessor(pushBuffer(ch.times), 5126, ch.times.length, 'SCALAR', {
          min: [ch.times[0]],
          max: [ch.times[ch.times.length - 1]],
        });
        timeCache.set(tKey, accT);
      }
      const accV = pushAccessor(pushBuffer(ch.values), 5126, ch.times.length, ch.type);
      const sIdx = samplers.length;
      samplers.push({ input: accT, output: accV, interpolation: 'LINEAR' });
      channels.push({ sampler: sIdx, target: { node: 1 + ch.node, path: ch.path } });
    }
    return { name: clip.name, samplers, channels };
  });

  const binLength = align4(offset);
  const bin = Buffer.concat(chunks, binLength);

  const gltf = {
    asset: { version: '2.0', generator: 'sparking-ai-arena-auto-rigger' },
    scene: 0,
    scenes: [{ name: `${name}Scene`, nodes: [meshNodeIdx, 1] }],
    nodes,
    skins: [
      {
        name: `${name}Skeleton`,
        skeleton: 1,
        inverseBindMatrices: accIBM,
        joints: jointNodeIndices,
      },
    ],
    meshes: [
      {
        name,
        primitives: [
          {
            attributes: {
              POSITION: accPos,
              NORMAL: accNorm,
              COLOR_0: accCol,
              JOINTS_0: accJoints,
              WEIGHTS_0: accWeights,
            },
            indices: accIdx,
            mode: 4,
          },
        ],
      },
    ],
    animations,
    buffers: [{ byteLength: binLength }],
    bufferViews,
    accessors,
  };

  let jsonStr = JSON.stringify(gltf);
  const jsonPad = (4 - (Buffer.byteLength(jsonStr) % 4)) % 4;
  jsonStr += ' '.repeat(jsonPad);
  const jsonBuf = Buffer.from(jsonStr, 'utf8');

  const totalLength = 12 + 8 + jsonBuf.length + 8 + bin.length;
  const glb = Buffer.alloc(totalLength);
  glb.writeUInt32LE(0x46546c67, 0);
  glb.writeUInt32LE(2, 4);
  glb.writeUInt32LE(totalLength, 8);
  glb.writeUInt32LE(jsonBuf.length, 12);
  glb.writeUInt32LE(0x4e4f534a, 16);
  jsonBuf.copy(glb, 20);
  const binChunkStart = 20 + jsonBuf.length;
  glb.writeUInt32LE(bin.length, binChunkStart);
  glb.writeUInt32LE(0x004e4942, binChunkStart + 4);
  bin.copy(glb, binChunkStart + 8);

  fs.writeFileSync(outPath, glb);
  return glb.length;
}

function processCharacter(id, displayName) {
  fs.mkdirSync(staticCacheDir, { recursive: true });
  const targetPath = path.join(modelsDir, `${id}.glb`);
  const backupPath = path.join(staticCacheDir, `${id}.static.glb`);

  // 首次运行自动保存纯静态源模型备份，确保后续可幂等反复运行调优！
  if (!fs.existsSync(backupPath)) {
    fs.copyFileSync(targetPath, backupPath);
  }

  console.log(`\nRigging & Animating ${displayName} (${id})...`);
  const geo = readGLBGeometry(backupPath);
  const skel = buildSkeleton(id);

  // 将模型网格精确居中到骨架原点 (X=0, Z=0)
  const [sx, sy, sz] = skel.centerShift;
  for (let i = 0; i < geo.positions.length; i += 3) {
    geo.positions[i] += sx;
    geo.positions[i + 1] += sy;
    geo.positions[i + 2] += sz;
  }

  const skinData = computeSkinWeights(geo.positions, geo.indices, skel);
  const clips = buildAnimations(skel);
  const byteSize = writeSkinnedGLB(targetPath, displayName, geo, skinData, skel, clips);

  console.log(`  Output: ${path.relative(rootDir, targetPath)} (${(byteSize / 1024 / 1024).toFixed(2)} MB)`);
  console.log(`  Bones: ${skel.joints.length}, Animations: ${clips.length} (${clips.map((c) => c.name).join(', ')})`);
  console.log('  Bone vertex coverage (>10% weight):');
  for (let i = 0; i < skel.joints.length; i++) {
    if (i === 0) continue;
    const cnt = skinData.usage[i];
    if (cnt === 0 && !skel.joints[i].name.startsWith('Shoulder')) {
      console.warn(`    [WARN] ${skel.joints[i].name}: 0 vertices`);
    } else {
      console.log(`    ${skel.joints[i].name.padEnd(11)} : ${String(cnt).padStart(5)} verts`);
    }
  }
}

processCharacter('claude', 'Claude');
processCharacter('deepseek', 'DeepSeek');
console.log('\nDone! Both models now have full glTF 2.0 skeletons, skin weights, and 19 animation clips.');
