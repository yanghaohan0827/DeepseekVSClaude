import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MeshoptSimplifier } from 'meshoptimizer';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'public', 'models');

const TARGETS = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    src: path.join(rootDir, '20261224011204_364229a2.glb'),
    out: path.join(outDir, 'deepseek.glb'),
    targetTris: 55000,
  },
  {
    id: 'claude',
    name: 'Claude',
    src: path.join(rootDir, '20261224011723_d5073697.glb'),
    out: path.join(outDir, 'claude.glb'),
    targetTris: 55000,
  },
];

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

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
  return Math.hypot(px - (ax + t * vx), py - (ay + t * vy), pz - (az + t * vz));
}

function readSourceGLB(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error(`Invalid GLB: ${filePath}`);
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const binStart = 20 + jsonLen + 8;
  const prim = gltf.meshes[0].primitives[0];

  const readAttr = (accIdx, TypedArray) => {
    const acc = gltf.accessors[accIdx];
    const bv = gltf.bufferViews[acc.bufferView];
    const start = binStart + (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const comps = acc.type === 'SCALAR' ? 1 : acc.type === 'VEC2' ? 2 : acc.type === 'VEC3' ? 3 : 4;
    const bytes = TypedArray.BYTES_PER_ELEMENT * acc.count * comps;
    const slice = buf.subarray(start, start + bytes);
    return new TypedArray(slice.buffer.slice(slice.byteOffset, slice.byteOffset + slice.byteLength));
  };

  const positions = readAttr(prim.attributes.POSITION, Float32Array);
  const normals = prim.attributes.NORMAL !== undefined ? readAttr(prim.attributes.NORMAL, Float32Array) : null;
  const uvs = prim.attributes.TEXCOORD_0 !== undefined ? readAttr(prim.attributes.TEXCOORD_0, Float32Array) : null;
  const indices = gltf.accessors[prim.indices].componentType === 5125
    ? readAttr(prim.indices, Uint32Array)
    : Uint32Array.from(readAttr(prim.indices, Uint16Array));

  const images = (gltf.images || []).map((img) => {
    const bv = gltf.bufferViews[img.bufferView];
    const start = binStart + (bv.byteOffset || 0);
    return { mimeType: img.mimeType || 'image/jpeg', data: Buffer.from(buf.subarray(start, start + bv.byteLength)) };
  });

  return {
    positions,
    normals,
    uvs,
    indices,
    images,
    materials: gltf.materials || [],
    textures: gltf.textures || [],
    samplers: gltf.samplers || [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }],
  };
}

function compactMeshWithUV(positions, normals, uvs, indices) {
  const vertCount = positions.length / 3;
  const remap = new Int32Array(vertCount).fill(-1);
  let newVertCount = 0;
  for (let i = 0; i < indices.length; i++) {
    const v = indices[i];
    if (remap[v] === -1) remap[v] = newVertCount++;
  }
  const newPos = new Float32Array(newVertCount * 3);
  const newNorm = normals ? new Float32Array(newVertCount * 3) : null;
  const newUV = uvs ? new Float32Array(newVertCount * 2) : null;

  for (let v = 0; v < vertCount; v++) {
    const nv = remap[v];
    if (nv === -1) continue;
    newPos[nv * 3] = positions[v * 3];
    newPos[nv * 3 + 1] = positions[v * 3 + 1];
    newPos[nv * 3 + 2] = positions[v * 3 + 2];
    if (newNorm) {
      newNorm[nv * 3] = normals[v * 3];
      newNorm[nv * 3 + 1] = normals[v * 3 + 1];
      newNorm[nv * 3 + 2] = normals[v * 3 + 2];
    }
    if (newUV) {
      newUV[nv * 2] = uvs[v * 2];
      newUV[nv * 2 + 1] = uvs[v * 2 + 1];
    }
  }
  const newIdx = new Uint32Array(indices.length);
  for (let i = 0; i < indices.length; i++) newIdx[i] = remap[indices[i]];
  return { positions: newPos, normals: newNorm, uvs: newUV, indices: newIdx };
}

function normalizeToFootOrigin(positions, targetHeight = 2.2) {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const scale = targetHeight / (maxY - minY);
  let footX = 0, footZ = 0, footCnt = 0;
  for (let i = 0; i < positions.length; i += 3) {
    const ny = (positions[i + 1] - minY) * scale;
    if (ny < 0.12) {
      footX += positions[i];
      footZ += positions[i + 2];
      footCnt++;
    }
  }
  const cx = footCnt > 0 ? footX / footCnt : (minX + maxX) * 0.5;
  const cz = footCnt > 0 ? footZ / footCnt : (minZ + maxZ) * 0.5;

  for (let i = 0; i < positions.length; i += 3) {
    positions[i] = (positions[i] - cx) * scale;
    positions[i + 1] = (positions[i + 1] - minY) * scale;
    positions[i + 2] = (positions[i + 2] - cz) * scale;
  }
}

function computeSmoothNormals(positions, indices) {
  const vertCount = positions.length / 3;
  const normals = new Float32Array(vertCount * 3);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    const ax = positions[a * 3], ay = positions[a * 3 + 1], az = positions[a * 3 + 2];
    const bx = positions[b * 3], by = positions[b * 3 + 1], bz = positions[b * 3 + 2];
    const cx = positions[c * 3], cy = positions[c * 3 + 1], cz = positions[c * 3 + 2];
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    normals[a * 3] += nx; normals[a * 3 + 1] += ny; normals[a * 3 + 2] += nz;
    normals[b * 3] += nx; normals[b * 3 + 1] += ny; normals[b * 3 + 2] += nz;
    normals[c * 3] += nx; normals[c * 3 + 1] += ny; normals[c * 3 + 2] += nz;
  }
  for (let v = 0; v < vertCount; v++) {
    const o = v * 3;
    const len = Math.hypot(normals[o], normals[o + 1], normals[o + 2]) || 1;
    normals[o] /= len; normals[o + 1] /= len; normals[o + 2] /= len;
  }
  return normals;
}

function buildSkeleton(id) {
  const isDeepSeek = id === 'deepseek';
  const handX = isDeepSeek ? 0.43 : 0.46;
  const handY = isDeepSeek ? 0.77 : 0.80;
  const foreX = isDeepSeek ? 0.32 : 0.34;
  const foreY = isDeepSeek ? 0.93 : 0.94;
  const armX = 0.19;
  const armY = 1.09;

  const joints = [
    { name: 'Root', parent: -1, pos: [0, 0, 0] },
    { name: 'Hips', parent: 0, pos: [0, 0.68, 0] },
    { name: 'Spine', parent: 1, pos: [0, 0.82, 0] },
    { name: 'Chest', parent: 2, pos: [0, 0.99, 0] },
    { name: 'Neck', parent: 3, pos: [0, 1.21, 0] },
    { name: 'Head', parent: 4, pos: [0, 1.32, 0] },
    { name: 'HairBack', parent: 5, pos: [0, 1.46, -0.22] },

    { name: 'ShoulderL', parent: 3, pos: [0.11, 1.12, 0] },
    { name: 'UpperArmL', parent: 7, pos: [armX, armY, 0] },
    { name: 'ForeArmL', parent: 8, pos: [foreX, foreY, 0] },
    { name: 'HandL', parent: 9, pos: [handX, handY, 0] },

    { name: 'ShoulderR', parent: 3, pos: [-0.11, 1.12, 0] },
    { name: 'UpperArmR', parent: 11, pos: [-armX, armY, 0] },
    { name: 'ForeArmR', parent: 12, pos: [-foreX, foreY, 0] },
    { name: 'HandR', parent: 13, pos: [-handX, handY, 0] },

    { name: 'UpLegL', parent: 1, pos: [0.105, 0.60, 0.01] },
    { name: 'LegL', parent: 15, pos: [0.105, 0.34, 0.01] },
    { name: 'FootL', parent: 16, pos: [0.105, 0.11, 0.02] },

    { name: 'UpLegR', parent: 1, pos: [-0.105, 0.60, 0.01] },
    { name: 'LegR', parent: 18, pos: [-0.105, 0.34, 0.01] },
    { name: 'FootR', parent: 19, pos: [-0.105, 0.11, 0.02] },

    { name: 'Skirt', parent: 1, pos: [0, 0.66, 0] },
  ];

  if (isDeepSeek) {
    joints.push(
      { name: 'TailBase', parent: 1, pos: [0.24, 0.42, -0.22] },
      { name: 'TailMid', parent: 22, pos: [0.46, 0.45, -0.32] },
      { name: 'TailTip', parent: 23, pos: [0.64, 0.43, -0.32] },
    );
  } else {
    joints.push(
      { name: 'HairL', parent: 5, pos: [0.36, 1.38, -0.10] },
      { name: 'HairR', parent: 5, pos: [-0.36, 1.38, -0.10] },
    );
  }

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
  return { joints, localPositions, inverseBindMatrices, byName, isDeepSeek };
}

function computeSkinWeights(positions, indices, skel) {
  const vertCount = positions.length / 3;
  const numJoints = skel.joints.length;
  const B = skel.byName;
  const J = skel.joints;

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

  for (let v = 0; v < vertCount; v++) {
    const x = positions[v * 3];
    const y = positions[v * 3 + 1];
    const z = positions[v * 3 + 2];
    const absX = Math.abs(x);
    const rXZ = Math.hypot(x, z);

    // 1) DeepSeek 鲸鱼尾巴
    if (skel.isDeepSeek && x > 0.16 && y > 0.22 && y < 0.66 && z < -0.06) {
      const tailMask = smoothstep(0.16, 0.28, x) * smoothstep(-0.06, -0.16, z) * (1 - smoothstep(0.56, 0.66, y));
      if (tailMask > 0.02) {
        const wTip = smoothstep(0.46, 0.58, x);
        const wMid = smoothstep(0.28, 0.40, x) * (1 - wTip * 0.78);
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

    // 2) 头部 & 大发顶
    if (y >= 1.28) {
      const headBlend = smoothstep(1.22, 1.36, y);
      const backHairMask = smoothstep(-0.14, -0.26, z) * (1 - smoothstep(1.52, 1.72, y));
      let sideHairL = 0, sideHairR = 0;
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

    // 3) 后背垂落长发
    if (z < -0.15 && y >= 0.88 && y < 1.28) {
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

    // 4) 手臂区域
    if (y >= 0.68 && y <= 1.22 && absX > 0.16 && z > -0.15) {
      const isLeft = x >= 0;
      const shIdx = isLeft ? B.ShoulderL : B.ShoulderR;
      const uaIdx = isLeft ? B.UpperArmL : B.UpperArmR;
      const faIdx = isLeft ? B.ForeArmL : B.ForeArmR;
      const hIdx = isLeft ? B.HandL : B.HandR;

      const dUA = pointToSegmentDist(x, y, z, J[uaIdx].pos[0], J[uaIdx].pos[1], J[uaIdx].pos[2], J[faIdx].pos[0], J[faIdx].pos[1], J[faIdx].pos[2]);
      const dFA = pointToSegmentDist(x, y, z, J[faIdx].pos[0], J[faIdx].pos[1], J[faIdx].pos[2], J[hIdx].pos[0], J[hIdx].pos[1], J[hIdx].pos[2]);
      const dH = Math.hypot(x - J[hIdx].pos[0], y - J[hIdx].pos[1], z - J[hIdx].pos[2]);

      const armMask = smoothstep(0.16, 0.25, absX) * smoothstep(0.68, 0.74, y);
      const wUA = Math.exp(-dUA * dUA * 48);
      const wFA = Math.exp(-dFA * dFA * 52);
      const wH = Math.exp(-dH * dH * 65) * smoothstep(skel.isDeepSeek ? 0.34 : 0.37, skel.isDeepSeek ? 0.43 : 0.46, absX);
      const tipBoost = smoothstep(0.32, 0.43, absX);

      addW(v, hIdx, armMask * (wH * 1.45 + tipBoost * 0.45));
      addW(v, faIdx, armMask * (wFA * 1.3 + smoothstep(0.24, 0.36, absX) * (1 - tipBoost * 0.7)));
      addW(v, uaIdx, armMask * (wUA * 1.2 + (1 - smoothstep(0.22, 0.35, absX)) * 0.65));
      addW(v, shIdx, (1 - armMask * 0.6) * 0.55 * smoothstep(0.96, 1.12, y));
      const torsoMix = 1 - armMask;
      addW(v, B.Chest, torsoMix * smoothstep(0.88, 1.04, y));
      addW(v, B.Spine, torsoMix * (1 - smoothstep(0.88, 1.04, y)));
      normalizeRow(weights, v);
      continue;
    }

    // 5) 下半身：双腿 vs 蓬蓬裙摆
    if (y < 0.68) {
      const isLegCore = y < 0.24 || rXZ < 0.205;
      const legBlend = isLegCore ? 1.0 : 1 - smoothstep(0.205, 0.285, rXZ);
      const skirtBlend = 1 - legBlend;

      if (legBlend > 0.01) {
        const isLeft = x >= 0;
        const ulIdx = isLeft ? B.UpLegL : B.UpLegR;
        const lIdx = isLeft ? B.LegL : B.LegR;
        const fIdx = isLeft ? B.FootL : B.FootR;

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

    // 6) 躯干中轴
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

  // Laplacian 权重平滑
  const adj = Array.from({ length: vertCount }, () => []);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    adj[a].push(b, c); adj[b].push(a, c); adj[c].push(a, b);
  }
  for (let v = 0; v < vertCount; v++) {
    if (adj[v].length > 16) adj[v] = [...new Set(adj[v])];
  }

  let curW = weights;
  let nextW = new Float32Array(vertCount * numJoints);
  const legMask = new Uint8Array(numJoints);
  for (const name of ['UpLegL', 'LegL', 'FootL']) legMask[B[name]] = 1;
  for (const name of ['UpLegR', 'LegR', 'FootR']) legMask[B[name]] = 2;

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
        if (isLowFoot && vx * positions[u * 3] < 0) continue;
        const uo = u * numJoints;
        for (let j = 0; j < numJoints; j++) nextW[o + j] += curW[uo + j];
        cnt++;
      }
      if (cnt > 0) {
        const inv = 1 / cnt;
        for (let j = 0; j < numJoints; j++) {
          nextW[o + j] = curW[o + j] * 0.52 + (nextW[o + j] * inv) * 0.48;
        }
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
    const tmp = curW; curW = nextW; nextW = tmp;
  }
  weights = curW;

  const joints0 = new Uint8Array(vertCount * 4);
  const weights0 = new Float32Array(vertCount * 4);
  const usage = new Uint32Array(numJoints);

  for (let v = 0; v < vertCount; v++) {
    const o = v * numJoints;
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
    if (sum < 1e-8) { topIdx[0] = B.Hips; topVal[0] = 1; sum = 1; }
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

function buildAnimations(skel) {
  const B = skel.byName;
  const isDS = skel.isDeepSeek;
  const baseHips = skel.localPositions[B.Hips];
  const clips = [];

  const makeClip = (name, frames) => {
    const times = new Float32Array(frames.map((f) => f.t));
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

  const extraIdle = (s) => isDS
    ? { TailBase: [0.06, Math.sin(s) * 0.24, 0], TailMid: [0.04, Math.sin(s - 0.8) * 0.34, 0], TailTip: [0, Math.sin(s - 1.5) * 0.42, 0] }
    : { HairL: [0.08, 0, Math.sin(s) * 0.08 + 0.05], HairR: [0.08, 0, -Math.sin(s) * 0.08 - 0.05] };

  // 1) idle
  {
    const frames = [];
    const N = 9, dur = 1.6;
    for (let i = 0; i < N; i++) {
      const p = (i / (N - 1)) * Math.PI * 2;
      const b = Math.sin(p);
      frames.push({
        t: (i / (N - 1)) * dur,
        hipsPos: [0, b * 0.038, 0],
        rot: {
          Hips: [0.05, 0.22, 0], Spine: [0.04 + b * 0.03, -0.06, 0], Chest: [0.04 + b * 0.04, -0.08, 0],
          Head: [-0.08 - b * 0.04, -0.1, 0], HairBack: [0.14 + Math.sin(p - 0.6) * 0.1, 0, 0],
          Skirt: [0.08 + b * 0.05, 0, 0],
          UpperArmL: [-0.55 - b * 0.05, 0.2, 0.22], ForeArmL: [-0.85, 0, -0.25], HandL: [-0.15, 0, 0],
          UpperArmR: [-0.72 + b * 0.05, -0.25, -0.18], ForeArmR: [-0.95, 0, 0.28], HandR: [-0.15, 0, 0],
          UpLegL: [-0.22 - b * 0.04, 0, 0.08], LegL: [0.34 + b * 0.05, 0, 0], FootL: [-0.12, 0, 0],
          UpLegR: [0.14 + b * 0.04, 0, -0.08], LegR: [0.22 + b * 0.04, 0, 0], FootR: [-0.15, 0, 0],
          ...extraIdle(p),
        },
      });
    }
    makeClip('idle', frames);
  }

  // 2) move
  {
    const frames = [];
    const N = 7, dur = 0.8;
    for (let i = 0; i < N; i++) {
      const p = (i / (N - 1)) * Math.PI * 2;
      const b = Math.sin(p);
      frames.push({
        t: (i / (N - 1)) * dur,
        hipsPos: [0, 0.04 + b * 0.03, 0],
        rot: {
          Hips: [0.28, 0, 0], Spine: [0.1, 0, 0], Chest: [0.08, 0, 0], Head: [-0.36, 0, 0],
          HairBack: [0.36 + b * 0.1, 0, 0], Skirt: [0.24 + b * 0.08, 0, 0],
          UpperArmL: [0.35, 0, 0.35 + b * 0.06], ForeArmL: [-0.3, 0, 0],
          UpperArmR: [0.35, 0, -0.35 - b * 0.06], ForeArmR: [-0.3, 0, 0],
          UpLegL: [-0.38, 0, 0.06], LegL: [0.68 + b * 0.08, 0, 0], FootL: [0.28, 0, 0],
          UpLegR: [0.24, 0, -0.06], LegR: [0.28 - b * 0.06, 0, 0], FootR: [0.35, 0, 0],
          ...(isDS
            ? { TailBase: [0.32, Math.sin(p) * 0.28, 0], TailMid: [0.18, Math.sin(p - 0.7) * 0.4, 0], TailTip: [0.1, Math.sin(p - 1.3) * 0.45, 0] }
            : { HairL: [0.35, 0, 0.22 + b * 0.07], HairR: [0.35, 0, -0.22 - b * 0.07] }),
        },
      });
    }
    makeClip('move', frames);
  }

  // 3) dash
  {
    const frames = [];
    const N = 5, dur = 0.5;
    for (let i = 0; i < N; i++) {
      const p = (i / (N - 1)) * Math.PI * 2;
      const b = Math.sin(p);
      frames.push({
        t: (i / (N - 1)) * dur,
        hipsPos: [0, 0.05 + b * 0.025, 0],
        rot: {
          Hips: [0.58, 0, 0], Spine: [0.12, 0, 0], Chest: [0.08, 0, 0], Head: [-0.66, 0, 0],
          HairBack: [0.65 + b * 0.14, 0, 0], Skirt: [0.42 + b * 0.12, 0, 0],
          UpperArmL: [0.85, 0, 0.42], ForeArmL: [-0.15, 0, 0],
          UpperArmR: [0.85, 0, -0.42], ForeArmR: [-0.15, 0, 0],
          UpLegL: [0.22, 0, 0.04], LegL: [0.52 + b * 0.06, 0, 0], FootL: [0.45, 0, 0],
          UpLegR: [0.34, 0, -0.04], LegR: [0.24, 0, 0], FootR: [0.48, 0, 0],
          ...(isDS
            ? { TailBase: [0.52, b * 0.22, 0], TailMid: [0.25, Math.sin(p - 0.6) * 0.36, 0], TailTip: [0.15, Math.sin(p - 1.2) * 0.45, 0] }
            : { HairL: [0.58, 0, 0.34 + b * 0.1], HairR: [0.58, 0, -0.34 - b * 0.1] }),
        },
      });
    }
    makeClip('dash', frames);
  }

  // 4) charge
  {
    const frames = [];
    const N = 5, dur = 0.4;
    for (let i = 0; i < N; i++) {
      const p = (i / (N - 1)) * Math.PI * 2;
      const v = Math.sin(p);
      frames.push({
        t: (i / (N - 1)) * dur,
        hipsPos: [0, -0.08 + v * 0.015, 0],
        rot: {
          Hips: [0.06, 0, 0], Spine: [-0.08, 0, 0], Chest: [-0.16 + v * 0.03, 0, 0], Head: [-0.22 + v * 0.04, 0, 0],
          HairBack: [0.52 + v * 0.16, 0, 0], Skirt: [0.38 + v * 0.14, 0, 0],
          UpperArmL: [-0.25, 0, 0.55 + v * 0.06], ForeArmL: [-1.15, 0, -0.35], HandL: [-0.2, 0, 0],
          UpperArmR: [-0.25, 0, -0.55 - v * 0.06], ForeArmR: [-1.15, 0, 0.35], HandR: [-0.2, 0, 0],
          UpLegL: [-0.36, 0, 0.24], LegL: [0.62, 0, 0], FootL: [-0.26, 0, 0],
          UpLegR: [-0.36, 0, -0.24], LegR: [0.62, 0, 0], FootR: [-0.26, 0, 0],
          ...(isDS
            ? { TailBase: [0.22, 0.35 + v * 0.25, 0], TailMid: [-0.25, v * 0.35, 0], TailTip: [-0.2, -v * 0.4, 0] }
            : { HairL: [0.38, 0, 0.48 + v * 0.12], HairR: [0.38, 0, -0.48 - v * 0.12] }),
        },
      });
    }
    makeClip('charge', frames);
  }

  // 5) attack_1
  makeClip('attack_1', [
    {
      t: 0.0, hipsPos: [0, -0.02, -0.04],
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
      t: 0.10, hipsPos: [0, -0.04, 0.12],
      rot: {
        Hips: [0.18, -0.58, 0], Spine: [0.08, -0.22, 0], Chest: [0.08, -0.24, 0], Head: [-0.2, 0.85, 0],
        ShoulderL: [-0.15, -0.25, 0], UpperArmL: [-1.42, 0, 0.12], ForeArmL: [-0.08, 0, 0], HandL: [0, 0, 0],
        UpperArmR: [0.38, 0, -0.36], ForeArmR: [-0.95, 0, 0.15],
        UpLegL: [-0.45, 0, 0.14], LegL: [0.52, 0, 0], UpLegR: [0.38, 0, -0.12], LegR: [0.22, 0, 0],
        Skirt: [0.28, -0.25, 0], HairBack: [0.42, 0.35, 0],
        ...(isDS ? { TailBase: [0.2, 0.45, 0], TailMid: [0.12, 0.55, 0], TailTip: [0.08, 0.4, 0] } : { HairL: [0.3, 0, 0.35], HairR: [0.2, 0, -0.25] }),
      },
    },
    {
      t: 0.28, hipsPos: [0, 0, 0],
      rot: {
        Hips: [0.06, -0.15, 0], Chest: [0.04, -0.08, 0], Head: [-0.08, 0.18, 0],
        UpperArmL: [-0.65, 0, 0.22], ForeArmL: [-0.75, 0, -0.18],
        UpperArmR: [-0.65, 0, -0.2], ForeArmR: [-0.85, 0, 0.22],
        UpLegL: [-0.2, 0, 0.08], LegL: [0.3, 0, 0], UpLegR: [0.12, 0, -0.08], LegR: [0.22, 0, 0],
      },
    },
  ]);

  // 6) attack_2
  makeClip('attack_2', [
    {
      t: 0.0, hipsPos: [0, -0.03, -0.02],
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
      t: 0.10, hipsPos: [0, -0.04, 0.14],
      rot: {
        Hips: [0.16, 0.62, 0], Spine: [0.08, 0.26, 0], Chest: [0.06, 0.28, 0], Head: [-0.18, -0.92, 0],
        ShoulderR: [-0.12, 0.28, 0], UpperArmR: [-1.32, 0.55, -0.35], ForeArmR: [-0.45, 0, 0.65],
        UpperArmL: [0.35, 0, 0.38], ForeArmL: [-0.85, 0, -0.12],
        UpLegR: [-0.48, 0, -0.14], LegR: [0.5, 0, 0], UpLegL: [0.34, 0, 0.12], LegL: [0.24, 0, 0],
        Skirt: [0.32, 0.28, 0], HairBack: [0.38, -0.35, 0],
        ...(isDS ? { TailBase: [0.22, -0.5, 0], TailMid: [0.1, -0.62, 0], TailTip: [0, -0.45, 0] } : { HairL: [0.28, 0, 0.28], HairR: [0.32, 0, -0.38] }),
      },
    },
    {
      t: 0.28, hipsPos: [0, 0, 0],
      rot: {
        Hips: [0.06, 0.15, 0], Chest: [0.04, 0.08, 0], Head: [-0.08, -0.18, 0],
        UpperArmL: [-0.55, 0, 0.22], ForeArmL: [-0.85, 0, -0.22],
        UpperArmR: [-0.65, 0, -0.22], ForeArmR: [-0.75, 0, 0.22],
      },
    },
  ]);

  // 7) attack_3
  makeClip('attack_3', [
    {
      t: 0.0, hipsPos: [0, 0.02, 0],
      rot: {
        Hips: [-0.14, 0.45, 0.2], Chest: [0.06, 0.2, 0], Head: [0.06, -0.45, 0],
        UpperArmL: [-0.35, 0, 0.68], UpperArmR: [-0.35, 0, -0.68],
        UpLegR: [-0.85, 0, -0.25], LegR: [1.15, 0, 0],
        UpLegL: [0.22, 0, 0.1], LegL: [0.32, 0, 0],
        Skirt: [0.32, 0.15, 0.15],
      },
    },
    {
      t: 0.12, hipsPos: [0, 0.08, 0.1],
      rot: {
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
      t: 0.32, hipsPos: [0, 0, 0],
      rot: {
        Hips: [0.06, 0.15, 0], UpperArmL: [-0.55, 0, 0.22], UpperArmR: [-0.65, 0, -0.22],
        UpLegR: [0.12, 0, -0.08], LegR: [0.2, 0, 0],
      },
    },
  ]);

  // 8) attack_4
  makeClip('attack_4', [
    {
      t: 0.0, hipsPos: [0, 0.1, -0.06],
      rot: {
        Hips: [-0.26, 0, 0], Spine: [-0.14, 0, 0], Chest: [-0.18, 0, 0], Head: [0.22, 0, 0],
        UpperArmL: [-2.55, 0, 0.22], ForeArmL: [-0.35, 0, -0.2],
        UpperArmR: [-2.55, 0, -0.22], ForeArmR: [-0.35, 0, 0.2],
        UpLegL: [0.26, 0, 0.1], LegL: [0.65, 0, 0], UpLegR: [0.26, 0, -0.1], LegR: [0.65, 0, 0],
        Skirt: [0.28, 0, 0], HairBack: [0.25, 0, 0],
        ...(isDS ? { TailBase: [-0.35, 0, 0], TailMid: [-0.3, 0, 0] } : {}),
      },
    },
    {
      t: 0.13, hipsPos: [0, -0.14, 0.18],
      rot: {
        Hips: [0.48, 0, 0], Spine: [0.16, 0, 0], Chest: [0.16, 0, 0], Head: [-0.52, 0, 0],
        UpperArmL: [-1.18, 0, 0.14], ForeArmL: [-0.2, 0, -0.25],
        UpperArmR: [-1.18, 0, -0.14], ForeArmR: [-0.2, 0, 0.25],
        UpLegL: [-0.46, 0, 0.16], LegL: [0.58, 0, 0], UpLegR: [0.18, 0, -0.16], LegR: [0.45, 0, 0],
        Skirt: [0.48, 0, 0], HairBack: [0.68, 0, 0],
        ...(isDS ? { TailBase: [0.45, 0.35, 0], TailMid: [0.35, 0.45, 0], TailTip: [0.2, 0.3, 0] } : { HairL: [0.55, 0, 0.45], HairR: [0.55, 0, -0.45] }),
      },
    },
    {
      t: 0.34, hipsPos: [0, 0, 0],
      rot: {
        Hips: [0.06, 0.12, 0], UpperArmL: [-0.55, 0, 0.22], UpperArmR: [-0.65, 0, -0.22],
      },
    },
  ]);

  // 9) blast
  makeClip('blast', [
    {
      t: 0.0, hipsPos: [0, -0.02, -0.04],
      rot: {
        Hips: [0.06, -0.28, 0], Chest: [0.05, -0.18, 0], Head: [-0.08, 0.42, 0],
        UpperArmL: [-1.42, 0, 0.06], ForeArmL: [-0.08, 0, 0], HandL: [-0.45, 0, 0],
        UpperArmR: [-0.55, 0, -0.35], ForeArmR: [-1.05, 0, 0.2],
        UpLegL: [-0.3, 0, 0.1], LegL: [0.38, 0, 0], UpLegR: [0.22, 0, -0.1], LegR: [0.24, 0, 0],
      },
    },
    {
      t: 0.08, hipsPos: [0, -0.02, -0.1],
      rot: {
        Hips: [-0.08, -0.32, 0], Chest: [-0.08, -0.2, 0], Head: [0.06, 0.48, 0],
        UpperArmL: [-1.52, 0, 0.12], ForeArmL: [-0.06, 0, 0], HandL: [-0.58, 0, 0],
        UpperArmR: [-0.35, 0, -0.45], ForeArmR: [-0.95, 0, 0.2],
        HairBack: [0.35, 0, 0], Skirt: [0.25, 0, 0],
        ...(isDS ? { TailBase: [0.25, 0.35, 0] } : {}),
      },
    },
    {
      t: 0.24, hipsPos: [0, 0, 0],
      rot: {
        Hips: [0.05, -0.12, 0], UpperArmL: [-0.6, 0, 0.22], ForeArmL: [-0.8, 0, -0.2],
        UpperArmR: [-0.65, 0, -0.2], ForeArmR: [-0.9, 0, 0.24],
      },
    },
  ]);

  // 10) super_charge
  {
    const frames = [];
    const N = 7, dur = 0.65;
    for (let i = 0; i < N; i++) {
      const p = (i / (N - 1)) * Math.PI * 2;
      const v = Math.sin(p * 2);
      frames.push({
        t: (i / (N - 1)) * dur,
        hipsPos: [0, -0.12 + v * 0.015, -0.05],
        rot: {
          Hips: [0.16, 0.72, 0], Spine: [0.08, 0.25, 0], Chest: [0.08, 0.28, 0], Head: [-0.14, -1.08, 0],
          HairBack: [0.46 + v * 0.14, 0, 0], Skirt: [0.36 + v * 0.1, 0, 0],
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

  // 11) super_fire
  {
    const frames = [];
    const N = 5, dur = 0.45;
    for (let i = 0; i < N; i++) {
      const p = (i / (N - 1)) * Math.PI * 2;
      const v = Math.sin(p * 2);
      frames.push({
        t: (i / (N - 1)) * dur,
        hipsPos: [0, -0.06, -0.08 + v * 0.025],
        rot: {
          Hips: [0.22 + v * 0.03, 0, 0], Spine: [0.1, 0, 0], Chest: [0.1, 0, 0], Head: [-0.32, 0, 0],
          HairBack: [0.68 + v * 0.16, 0, 0], Skirt: [0.52 + v * 0.14, 0, 0],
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

  // 12) ult_charge
  {
    const frames = [];
    const N = 7, dur = 0.6;
    for (let i = 0; i < N; i++) {
      const p = (i / (N - 1)) * Math.PI * 2;
      const v = Math.sin(p * 2);
      frames.push({
        t: (i / (N - 1)) * dur,
        hipsPos: [0, 0.08 + v * 0.025, 0],
        rot: {
          Hips: [-0.14, 0, 0], Spine: [-0.12, 0, 0], Chest: [-0.16, 0, 0], Head: [-0.28, 0, 0],
          HairBack: [0.65 + v * 0.16, 0, 0], Skirt: [0.45 + v * 0.14, 0, 0],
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

  // 13) ult_fire
  makeClip('ult_fire', [
    {
      t: 0.0, hipsPos: [0, -0.06, -0.1],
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
      t: 0.18, hipsPos: [0, -0.05, -0.14],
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
      t: 0.36, hipsPos: [0, -0.06, -0.1],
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

  // 14) clash
  makeClip('clash', [
    {
      t: 0.0, hipsPos: [0, -0.09, -0.06],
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
      t: 0.12, hipsPos: [0, -0.1, -0.1],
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
      t: 0.24, hipsPos: [0, -0.09, -0.06],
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

  // 15) guard
  makeClip('guard', [
    {
      t: 0.0, hipsPos: [0, -0.11, -0.04],
      rot: {
        Hips: [0.12, 0.15, 0], Spine: [0.1, 0, 0], Chest: [0.12, 0, 0], Head: [-0.08, -0.15, 0],
        UpperArmL: [-1.25, 0.38, -0.52], ForeArmL: [-1.05, 0, -0.42],
        UpperArmR: [-1.18, -0.38, 0.52], ForeArmR: [-1.12, 0, 0.42],
        UpLegL: [-0.42, 0, 0.18], LegL: [0.68, 0, 0], FootL: [-0.26, 0, 0],
        UpLegR: [-0.24, 0, -0.18], LegR: [0.52, 0, 0], FootR: [-0.26, 0, 0],
        Skirt: [0.2, 0, 0], HairBack: [0.18, 0, 0],
      },
    },
    {
      t: 0.6, hipsPos: [0, -0.12, -0.04],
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

  // 16) hitstun
  makeClip('hitstun', [
    {
      t: 0.0, hipsPos: [0, -0.04, -0.06],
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
      t: 0.12, hipsPos: [0, -0.06, -0.14],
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
      t: 0.3, hipsPos: [0, 0, 0],
      rot: {
        Hips: [-0.12, 0, 0], Chest: [-0.1, 0, 0], Head: [-0.14, 0, 0],
        UpperArmL: [-0.42, 0, 0.32], UpperArmR: [-0.42, 0, -0.32],
      },
    },
  ]);

  // 17) knockback
  {
    const frames = [];
    const N = 5, dur = 0.5;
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

  // 18) ko
  makeClip('ko', [
    {
      t: 0.0, hipsPos: [0, -0.1, 0],
      rot: {
        Hips: [-0.55, 0, 0], Chest: [-0.25, 0, 0], Head: [-0.35, 0.2, 0],
        UpperArmL: [0, 0, 0.8], UpperArmR: [0, 0, -0.8],
        UpLegL: [-0.2, 0, 0.16], LegL: [0.5, 0, 0], UpLegR: [-0.1, 0, -0.16], LegR: [0.35, 0, 0],
      },
    },
    {
      t: 0.45, hipsPos: [0, -0.35, 0],
      rot: {
        Hips: [-1.42, 0, 0.12], Chest: [-0.08, 0, 0], Head: [0.1, 0.35, 0],
        UpperArmL: [0.1, 0, 1.05], ForeArmL: [-0.35, 0, 0],
        UpperArmR: [0.1, 0, -1.0], ForeArmR: [-0.28, 0, 0],
        UpLegL: [0.05, 0, 0.18], LegL: [0.22, 0, 0], UpLegR: [0.05, 0, -0.14], LegR: [0.14, 0, 0],
        HairBack: [0.2, 0, 0], Skirt: [0.15, 0, 0],
      },
    },
    {
      t: 0.7, hipsPos: [0, -0.36, 0],
      rot: {
        Hips: [-1.48, 0, 0.12], Chest: [-0.05, 0, 0], Head: [0.12, 0.38, 0],
        UpperArmL: [0.1, 0, 1.08], ForeArmL: [-0.35, 0, 0],
        UpperArmR: [0.1, 0, -1.02], ForeArmR: [-0.28, 0, 0],
        UpLegL: [0.05, 0, 0.18], LegL: [0.22, 0, 0], UpLegR: [0.05, 0, -0.14], LegR: [0.14, 0, 0],
      },
    },
  ]);

  // 19) win
  {
    const frames = [];
    const N = 9, dur = 1.8;
    for (let i = 0; i < N; i++) {
      const p = (i / (N - 1)) * Math.PI * 2;
      const b = Math.sin(p);
      if (isDS) {
        frames.push({
          t: (i / (N - 1)) * dur,
          hipsPos: [0, Math.abs(b) * 0.12, 0],
          rot: {
            Hips: [-0.04, Math.sin(p) * 0.18, 0], Chest: [-0.08, 0, Math.sin(p) * 0.08],
            Head: [-0.14, -Math.sin(p) * 0.12, Math.sin(p) * 0.1],
            UpperArmL: [-2.45 + b * 0.18, 0, 0.52 + Math.sin(p) * 0.18], ForeArmL: [-0.25, 0, 0],
            UpperArmR: [-2.25 - b * 0.18, 0, -0.52 - Math.sin(p) * 0.18], ForeArmR: [-0.35, 0, 0],
            UpLegL: [-0.18, 0, 0.1], LegL: [0.28 + Math.max(0, b) * 0.25, 0, 0],
            UpLegR: [-0.12, 0, -0.1], LegR: [0.22 + Math.max(0, -b) * 0.25, 0, 0],
            Skirt: [0.22 + Math.abs(b) * 0.12, 0, 0],
            TailBase: [0.1, Math.sin(p * 2) * 0.45, 0],
            TailMid: [0.08, Math.sin(p * 2 - 0.6) * 0.58, 0],
            TailTip: [0, Math.sin(p * 2 - 1.2) * 0.68, 0],
          },
        });
      } else {
        frames.push({
          t: (i / (N - 1)) * dur,
          hipsPos: [0, b * 0.05, 0],
          rot: {
            Hips: [-0.02, -0.22, Math.sin(p) * 0.06], Chest: [-0.06, 0.14, 0],
            Head: [-0.08, 0.18, -0.06 + Math.sin(p) * 0.06],
            UpperArmL: [-0.25, 0, 0.55], ForeArmL: [-1.18, 0, -0.58],
            UpperArmR: [-2.35 + b * 0.1, 0, -0.45 + Math.sin(p) * 0.22], ForeArmR: [-0.25, 0, Math.sin(p * 2) * 0.22],
            UpLegL: [-0.08, 0, 0.12], LegL: [0.12, 0, 0],
            UpLegR: [-0.16, 0, -0.08], LegR: [0.24, 0, 0],
            Skirt: [0.16 + b * 0.06, 0, 0], HairBack: [0.18 + b * 0.08, 0, 0],
            HairL: [0.15, 0, 0.14 + b * 0.06], HairR: [0.15, 0, -0.14 - b * 0.06],
          },
        });
      }
    }
    makeClip('win', frames);
  }

  return clips;
}

function writeTexturedSkinnedGLB(targetPath, name, geo, skinData, skel, clips, srcMeta) {
  const align4 = (n) => (n + 3) & ~3;
  const chunks = [];
  const bufferViews = [];
  const accessors = [];
  let offset = 0;

  const pushRawBuffer = (rawBuf, target) => {
    const pad = (4 - (rawBuf.length % 4)) % 4;
    const byteOffset = offset;
    chunks.push(rawBuf);
    if (pad) chunks.push(Buffer.alloc(pad));
    offset += rawBuf.length + pad;
    const bvIdx = bufferViews.length;
    const bv = { buffer: 0, byteOffset, byteLength: rawBuf.length };
    if (target !== undefined) bv.target = target;
    bufferViews.push(bv);
    return bvIdx;
  };

  const pushTyped = (typedArr, target) =>
    pushRawBuffer(Buffer.from(typedArr.buffer, typedArr.byteOffset, typedArr.byteLength), target);

  const pushAccessor = (bvIdx, componentType, count, type, minMax) => {
    const accIdx = accessors.length;
    const acc = { bufferView: bvIdx, componentType, count, type };
    if (minMax) { acc.min = minMax.min; acc.max = minMax.max; }
    accessors.push(acc);
    return accIdx;
  };

  const pos = geo.positions;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    if (pos[i] < minX) minX = pos[i]; if (pos[i] > maxX) maxX = pos[i];
    if (pos[i + 1] < minY) minY = pos[i + 1]; if (pos[i + 1] > maxY) maxY = pos[i + 1];
    if (pos[i + 2] < minZ) minZ = pos[i + 2]; if (pos[i + 2] > maxZ) maxZ = pos[i + 2];
  }

  const vertCount = pos.length / 3;
  const accPos = pushAccessor(pushTyped(pos, 34962), 5126, vertCount, 'VEC3', {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
  });
  const accNorm = pushAccessor(pushTyped(geo.normals, 34962), 5126, vertCount, 'VEC3');
  const accUV = pushAccessor(pushTyped(geo.uvs, 34962), 5126, vertCount, 'VEC2');
  const accJoints = pushAccessor(pushTyped(skinData.joints0, 34962), 5121, vertCount, 'VEC4');
  const accWeights = pushAccessor(pushTyped(skinData.weights0, 34962), 5126, vertCount, 'VEC4');
  const accIdx = pushAccessor(pushTyped(geo.indices, 34963), 5125, geo.indices.length, 'SCALAR');
  const accIBM = pushAccessor(pushTyped(skel.inverseBindMatrices), 5126, skel.joints.length, 'MAT4');

  const gltfImages = srcMeta.images.map((img) => ({
    mimeType: img.mimeType,
    bufferView: pushRawBuffer(img.data),
  }));

  const jointNodeIndices = skel.joints.map((_, i) => 1 + i);
  const nodes = [{ name: `${name}Mesh`, mesh: 0, skin: 0 }];
  const childMap = Array.from({ length: skel.joints.length }, () => []);
  skel.joints.forEach((j, i) => {
    if (j.parent >= 0) childMap[j.parent].push(1 + i);
  });
  skel.joints.forEach((j, i) => {
    const node = { name: j.name, translation: skel.localPositions[i] };
    if (childMap[i].length > 0) node.children = childMap[i];
    nodes.push(node);
  });

  const animations = clips.map((clip) => {
    const samplers = [];
    const channels = [];
    const timeCache = new Map();
    for (const ch of clip.channels) {
      const tKey = `${ch.times.length}:${ch.times[0]}:${ch.times[ch.times.length - 1]}`;
      let accT = timeCache.get(tKey);
      if (accT === undefined) {
        accT = pushAccessor(pushTyped(ch.times), 5126, ch.times.length, 'SCALAR', {
          min: [ch.times[0]],
          max: [ch.times[ch.times.length - 1]],
        });
        timeCache.set(tKey, accT);
      }
      const accV = pushAccessor(pushTyped(ch.values), 5126, ch.times.length, ch.type);
      const sIdx = samplers.length;
      samplers.push({ input: accT, output: accV, interpolation: 'LINEAR' });
      channels.push({ sampler: sIdx, target: { node: 1 + ch.node, path: ch.path } });
    }
    return { name: clip.name, samplers, channels };
  });

  const binLength = align4(offset);
  const bin = Buffer.concat(chunks, binLength);

  const gltf = {
    asset: { version: '2.0', generator: 'sparking-ai-arena-textured-rigger' },
    scene: 0,
    scenes: [{ name: `${name}Scene`, nodes: [0, 1] }],
    nodes,
    skins: [{ name: `${name}Skeleton`, skeleton: 1, inverseBindMatrices: accIBM, joints: jointNodeIndices }],
    meshes: [
      {
        name,
        primitives: [
          {
            attributes: {
              POSITION: accPos,
              NORMAL: accNorm,
              TEXCOORD_0: accUV,
              JOINTS_0: accJoints,
              WEIGHTS_0: accWeights,
            },
            indices: accIdx,
            mode: 4,
            material: 0,
          },
        ],
      },
    ],
    materials: srcMeta.materials,
    textures: srcMeta.textures,
    samplers: srcMeta.samplers,
    images: gltfImages,
    animations,
    buffers: [{ byteLength: binLength }],
    bufferViews,
    accessors,
  };

  let jsonStr = JSON.stringify(gltf);
  jsonStr += ' '.repeat((4 - (Buffer.byteLength(jsonStr) % 4)) % 4);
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

  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, glb);
  return glb.length;
}

async function main() {
  await MeshoptSimplifier.ready;
  for (const cfg of TARGETS) {
    const t0 = Date.now();
    console.log(`\nProcessing ${cfg.name} (${path.basename(cfg.src)})...`);
    const src = readSourceGLB(cfg.src);
    console.log(
      `  Source: ${(src.positions.length / 3).toLocaleString()} verts, ${(src.indices.length / 3).toLocaleString()} tris, ${src.images.length} textures (${(src.images.reduce((s, x) => s + x.data.length, 0) / 1024 / 1024).toFixed(2)} MB)`,
    );

    const [simpIndices, err] = MeshoptSimplifier.simplify(
      src.indices,
      src.positions,
      3,
      cfg.targetTris * 3,
      0.015,
      ['LockBorder'],
    );
    console.log(`  Simplified to ${(simpIndices.length / 3).toLocaleString()} tris (error=${err.toFixed(5)})`);

    const geo = compactMeshWithUV(src.positions, src.normals, src.uvs, simpIndices);
    normalizeToFootOrigin(geo.positions, 2.2);
    geo.normals = computeSmoothNormals(geo.positions, geo.indices);

    const skel = buildSkeleton(cfg.id);
    const skinData = computeSkinWeights(geo.positions, geo.indices, skel);
    const clips = buildAnimations(skel);
    const bytes = writeTexturedSkinnedGLB(cfg.out, cfg.name, geo, skinData, skel, clips, src);

    console.log(`  Output: ${path.relative(rootDir, cfg.out)} (${(bytes / 1024 / 1024).toFixed(2)} MB, ${skel.joints.length} bones, ${clips.length} clips, ${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    for (let i = 1; i < skel.joints.length; i++) {
      if (skinData.usage[i] === 0 && !skel.joints[i].name.startsWith('Shoulder')) {
        console.warn(`    [WARN] ${skel.joints[i].name}: 0 verts`);
      }
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
