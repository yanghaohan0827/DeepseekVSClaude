import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MeshoptSimplifier } from 'meshoptimizer';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const srcPath = process.argv[2] ? path.resolve(process.argv[2]) : path.join(rootDir, '猫猫.glb');
const hdOutPath = path.join(rootDir, 'public', 'models', '.hd', 'gemini.glb');
const outPath = path.join(rootDir, 'public', 'models', 'gemini.glb');

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Three.js 'XYZ' 内旋欧拉角转四元数（与 Three.js Quaternion.setFromEuler('XYZ') 完全一致） */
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
    const data = Buffer.from(buf.subarray(start, start + bv.byteLength));
    return { mimeType: img.mimeType || 'image/png', data };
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
  for (let i = 0; i < indices.length; i++) {
    newIdx[i] = remap[indices[i]];
  }
  return { positions: newPos, normals: newNorm, uvs: newUV, indices: newIdx };
}

/** 归一化到 targetHeight=2.2，计算脚底质心时严格排除后方猫尾！ */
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
    const nx = positions[i] * scale;
    const ny = (positions[i + 1] - minY) * scale;
    const nz = positions[i + 2] * scale;
    if (ny < 0.12 && nz > -0.20 && Math.abs(nx) < 0.30) {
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
    normals[o] /= len;
    normals[o + 1] /= len;
    normals[o + 2] /= len;
  }
  return normals;
}

/** 按实测 3D 网格解剖坐标建立 25 根精准对齐骨骼 */
function buildGeminiSkeleton() {
  const joints = [
    { name: 'Root', parent: -1, pos: [0, 0, 0] },                 // 0
    { name: 'Hips', parent: 0, pos: [0, 0.72, 0] },               // 1
    { name: 'Spine', parent: 1, pos: [0, 0.96, 0] },              // 2
    { name: 'Chest', parent: 2, pos: [0, 1.16, 0] },              // 3
    { name: 'Neck', parent: 3, pos: [0, 1.38, 0] },               // 4
    { name: 'Head', parent: 4, pos: [0, 1.49, 0] },               // 5
    { name: 'HairBack', parent: 5, pos: [0, 1.50, -0.24] },       // 6

    // 真实手臂位于 y=0.86..1.22，近水平向两侧微微下垂，贴合猫猫.glb 实测轨迹
    { name: 'ShoulderL', parent: 3, pos: [0.13, 1.19, -0.02] },   // 7
    { name: 'UpperArmL', parent: 7, pos: [0.20, 1.14, -0.01] },   // 8
    { name: 'ForeArmL', parent: 8, pos: [0.35, 1.02, -0.01] },    // 9
    { name: 'HandL', parent: 9, pos: [0.48, 0.95, -0.01] },       // 10

    { name: 'ShoulderR', parent: 3, pos: [-0.13, 1.19, -0.02] },  // 11
    { name: 'UpperArmR', parent: 11, pos: [-0.20, 1.14, -0.01] }, // 12
    { name: 'ForeArmR', parent: 12, pos: [-0.35, 1.02, -0.01] },  // 13
    { name: 'HandR', parent: 13, pos: [-0.48, 0.95, -0.01] },     // 14

    { name: 'UpLegL', parent: 1, pos: [0.11, 0.56, -0.02] },      // 15
    { name: 'LegL', parent: 15, pos: [0.11, 0.31, -0.02] },       // 16
    { name: 'FootL', parent: 16, pos: [0.11, 0.10, 0.0] },        // 17

    { name: 'UpLegR', parent: 1, pos: [-0.11, 0.56, -0.02] },     // 18
    { name: 'LegR', parent: 18, pos: [-0.11, 0.31, -0.02] },      // 19
    { name: 'FootR', parent: 19, pos: [-0.11, 0.10, 0.0] },       // 20

    { name: 'Skirt', parent: 1, pos: [0, 0.74, 0] },              // 21

    // 真实猫尾位于后方独立壳 comp 0: x[-0.56..0.06], y[0.02..1.07], z[-1.23..-0.12]
    { name: 'TailBase', parent: 1, pos: [-0.08, 0.56, -0.40] },   // 22
    { name: 'TailMid', parent: 22, pos: [-0.24, 0.34, -0.78] },   // 23
    { name: 'TailTip', parent: 23, pos: [-0.45, 0.16, -1.10] },   // 24
  ];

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
  return { joints, localPositions, inverseBindMatrices, byName };
}

/**
 * 基于空间焊接拓扑 + 独立连通壳刚性归属 + 指尖拓扑 BFS 隔离的零粘连权重计算
 */
function computeGeminiSkinWeights(positions, indices, skel) {
  const vertCount = positions.length / 3;
  const numJoints = skel.joints.length;
  const B = skel.byName;
  const J = skel.joints;

  // 1) 空间坐标焊接，消除 UV 接缝断边
  const posMap = new Map();
  const src = new Int32Array(vertCount);
  for (let i = 0; i < vertCount; i++) {
    const k =
      Math.round(positions[i * 3] * 1e4) + ',' +
      Math.round(positions[i * 3 + 1] * 1e4) + ',' +
      Math.round(positions[i * 3 + 2] * 1e4);
    const prev = posMap.get(k);
    if (prev !== undefined) src[i] = prev;
    else {
      posMap.set(k, i);
      src[i] = i;
    }
  }

  // 2) 建立焊接后的拓扑邻接表
  const adj = Array.from({ length: vertCount }, () => []);
  for (let i = 0; i < indices.length; i += 3) {
    const a = src[indices[i]], b = src[indices[i + 1]], c = src[indices[i + 2]];
    if (a !== b) { adj[a].push(b); adj[b].push(a); }
    if (b !== c) { adj[b].push(c); adj[c].push(b); }
    if (c !== a) { adj[c].push(a); adj[a].push(c); }
  }
  for (let v = 0; v < vertCount; v++) {
    if (adj[v].length > 16) adj[v] = [...new Set(adj[v])];
  }

  // 3) 识别全部连通分量
  const compId = new Int32Array(vertCount).fill(-1);
  const comps = [];
  for (let i = 0; i < vertCount; i++) {
    const si = src[i];
    if (compId[si] !== -1) continue;
    const id = comps.length;
    const q = [si];
    compId[si] = id;
    let cnt = 0;
    let sx = 0, sy = 0, sz = 0;
    let mnX = 9e9, mxX = -9e9, mnY = 9e9, mxY = -9e9, mnZ = 9e9, mxZ = -9e9;
    while (q.length) {
      const u = q.pop();
      const ux = positions[u * 3], uy = positions[u * 3 + 1], uz = positions[u * 3 + 2];
      cnt++; sx += ux; sy += uy; sz += uz;
      if (ux < mnX) mnX = ux; if (ux > mxX) mxX = ux;
      if (uy < mnY) mnY = uy; if (uy > mxY) mxY = uy;
      if (uz < mnZ) mnZ = uz; if (uz > mxZ) mxZ = uz;
      for (const v of adj[u]) {
        if (compId[v] === -1) { compId[v] = id; q.push(v); }
      }
    }
    comps.push({
      id,
      cnt,
      cx: sx / cnt,
      cy: sy / cnt,
      cz: sz / cnt,
      mnX, mxX, mnY, mxY, mnZ, mxZ,
    });
  }

  // 找出主体壳（顶点数最多）与独立猫尾壳（先定 mainCompId，再找 tailCompId，避免 comp 0 被跳过！）
  let mainCompId = 0;
  for (const c of comps) {
    if (c.cnt > comps[mainCompId].cnt) mainCompId = c.id;
  }
  let tailCompId = -1;
  for (const c of comps) {
    if (c.id !== mainCompId && c.cnt > 200 && c.cz < -0.45 && c.cy < 0.75) {
      if (tailCompId === -1 || c.cnt > comps[tailCompId].cnt) tailCompId = c.id;
    }
  }

  // 4) 主壳内从左右指尖出发做贴合 A-Pose 斜线的严格拓扑 BFS，精准分离左右手臂顶点（绝不波及裙摆/飘带/后发！）
  const armMinY = (absX) =>
    absX >= 0.41 ? 0.83 : 1.01 - smoothstep(0.18, 0.41, absX) * 0.145;
  const armSide = new Int8Array(vertCount); // +1 = 左臂(+X), -1 = 右臂(-X), 0 = 非手臂
  for (const side of [1, -1]) {
    const q = [];
    for (let i = 0; i < vertCount; i++) {
      const si = src[i];
      if (si !== i || compId[si] !== mainCompId || armSide[si] !== 0) continue;
      const x = positions[si * 3], y = positions[si * 3 + 1], z = positions[si * 3 + 2];
      if (x * side > 0.43 && y >= 0.83 && y <= 1.10 && z > -0.14 && z < 0.12) {
        armSide[si] = side;
        q.push(si);
      }
    }
    while (q.length) {
      const u = q.pop();
      for (const v of adj[u]) {
        if (armSide[v] !== 0 || compId[v] !== mainCompId) continue;
        const vx = positions[v * 3], vy = positions[v * 3 + 1], vz = positions[v * 3 + 2];
        // 贴合 A-Pose 手臂斜线下限，防止广袖下缘误抓腰侧裙摆
        if (vx * side > 0.175 && vy >= armMinY(Math.abs(vx)) && vy < 1.23 && vz > -0.155 && vz < 0.125) {
          armSide[v] = side;
          q.push(v);
        }
      }
    }
  }

  // 4.5) 手掌/手指孤立顶点形态学闭运算兜底（2 轮），彻底消灭肉色长针
  for (let pass = 0; pass < 2; pass++) {
    const toMark = [];
    for (let i = 0; i < vertCount; i++) {
      const si = src[i];
      if (si !== i || compId[si] !== mainCompId || armSide[si] !== 0) continue;
      const x = positions[si * 3], y = positions[si * 3 + 1], z = positions[si * 3 + 2];
      const absX = Math.abs(x);
      const nb = adj[si];
      if (!nb.length) continue;
      let cntL = 0, cntR = 0;
      for (const u of nb) {
        if (armSide[u] > 0) cntL++;
        else if (armSide[u] < 0) cntR++;
      }
      const inOuterHand = absX > 0.38 && y >= 0.82 && y <= 1.12 && z > -0.14 && z < 0.12;
      if (inOuterHand && (cntL > 0 || cntR > 0)) {
        toMark.push([si, cntL >= cntR ? 1 : -1]);
      } else if (cntL / nb.length > 0.6) {
        toMark.push([si, 1]);
      } else if (cntR / nb.length > 0.6) {
        toMark.push([si, -1]);
      }
    }
    for (const [si, side] of toMark) armSide[si] = side;
  }
  // 极少数 |x|>0.41 手指尖兜底
  for (let i = 0; i < vertCount; i++) {
    const si = src[i];
    if (si !== i || compId[si] !== mainCompId || armSide[si] !== 0) continue;
    const x = positions[si * 3], y = positions[si * 3 + 1], z = positions[si * 3 + 2];
    if (Math.abs(x) > 0.41 && y >= 0.81 && y <= 1.12 && z > -0.14 && z < 0.12) {
      armSide[si] = x > 0 ? 1 : -1;
    }
  }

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

  let armLCount = 0, armRCount = 0;
  for (let v = 0; v < vertCount; v++) {
    const sv = src[v];
    const cid = compId[sv];
    const x = positions[v * 3];
    const y = positions[v * 3 + 1];
    const z = positions[v * 3 + 2];
    const absX = Math.abs(x);

    // A) 独立猫尾壳（comp 0）：按 z 坐标沿尾平滑过渡，绝不串到双腿或裙摆
    if (cid === tailCompId) {
      const wTip = smoothstep(-0.88, -1.08, z);
      const wMid = smoothstep(-0.56, -0.78, z) * (1 - wTip * 0.78);
      const wBase = Math.max(0.12, 1 - wMid - wTip);
      addW(v, B.TailBase, wBase);
      addW(v, B.TailMid, wMid);
      addW(v, B.TailTip, wTip);
      normalizeRow(weights, v);
      continue;
    }

    // B) 其余所有独立小壳（发饰/眼睛/星饰/金链/吊坠/袖环/蝴蝶结）：整块归属单一正确骨骼，零撕裂！
    if (cid !== mainCompId) {
      const c = comps[cid];
      const { cx, cy, cz } = c;
      if (cy >= 1.46) {
        addW(v, B.Head, 1.0);
      } else if (cy >= 1.32) {
        addW(v, cy >= 1.38 ? B.Neck : B.Chest, 1.0);
      } else if (cy >= 1.15 && cy < 1.30 && Math.abs(cx) >= 0.22 && cz < 0.04) {
        // 两侧上臂袖环装饰
        addW(v, cx >= 0 ? B.UpperArmL : B.UpperArmR, 1.0);
      } else if (cy >= 0.90 && cy < 1.32 && Math.abs(cx) < 0.22) {
        // 胸口/腰部正中星徽与绑带
        addW(v, cy >= 1.06 ? B.Chest : B.Spine, 1.0);
      } else if (cy >= 0.22 && cy < 0.96 && (cz >= 0.08 || Math.abs(cx) > 0.36)) {
        // 腰侧金链、裙摆大四角星、燕尾飘带末端星吊坠：100% 绑定 Skirt，彻底脱离手臂！
        addW(v, B.Skirt, 1.0);
      } else if (cy < 0.45 && Math.abs(cx) <= 0.28 && cz > -0.25) {
        // 袜子蝴蝶结、小腿星形挂坠
        if (cy < 0.22) addW(v, cx >= 0 ? B.FootL : B.FootR, 1.0);
        else addW(v, cx >= 0 ? B.LegL : B.LegR, 1.0);
      } else if (cy >= 0.85) {
        addW(v, B.Spine, 1.0);
      } else if (cy >= 0.56) {
        addW(v, B.Skirt, 1.0);
      } else {
        addW(v, B.Hips, 1.0);
      }
      normalizeRow(weights, v);
      continue;
    }

    // C) 主壳内精准分离的左右手臂顶点（唯一允许获得手臂权重的区域！）
    const side = armSide[sv];
    if (side !== 0) {
      if (side > 0) armLCount++; else armRCount++;
      const isLeft = side > 0;
      const uaIdx = isLeft ? B.UpperArmL : B.UpperArmR;
      const faIdx = isLeft ? B.ForeArmL : B.ForeArmR;
      const hIdx = isLeft ? B.HandL : B.HandR;

      const dUA = pointToSegmentDist(x, y, z, J[uaIdx].pos[0], J[uaIdx].pos[1], J[uaIdx].pos[2], J[faIdx].pos[0], J[faIdx].pos[1], J[faIdx].pos[2]);
      const dFA = pointToSegmentDist(x, y, z, J[faIdx].pos[0], J[faIdx].pos[1], J[faIdx].pos[2], J[hIdx].pos[0], J[hIdx].pos[1], J[hIdx].pos[2]);
      const dH = Math.hypot(x - J[hIdx].pos[0], y - J[hIdx].pos[1], z - J[hIdx].pos[2]);

      const wHand = Math.exp(-dH * dH * 140) * smoothstep(0.39, 0.46, absX);
      const wFore = Math.exp(-dFA * dFA * 95) * (1 - wHand * 0.72);
      const wUpper = Math.exp(-dUA * dUA * 85) * (1 - smoothstep(0.34, 0.42, absX));
      const rootMix = 1 - smoothstep(0.16, 0.24, absX);

      addW(v, hIdx, wHand * 1.4);
      addW(v, faIdx, wFore * 1.25);
      addW(v, uaIdx, wUpper * 1.35 + (1 - wHand - wFore) * 0.2);
      addW(v, B.Chest, rootMix * 0.45);
      normalizeRow(weights, v);
      continue;
    }

    // D) 主壳非手臂区域：严格 0 手臂权重！
    // D1) 头部与猫耳（y >= 1.44）
    if (y >= 1.44) {
      const headBlend = smoothstep(1.40, 1.50, y);
      const backHairMask = smoothstep(-0.18, -0.32, z) * (1 - smoothstep(1.56, 1.78, y));
      const hairW = Math.min(0.80, backHairMask * 0.85);
      addW(v, B.Neck, (1 - headBlend) * 0.65);
      addW(v, B.Head, headBlend * (1 - hairW * 0.65));
      addW(v, B.HairBack, backHairMask * 0.85);
      normalizeRow(weights, v);
      continue;
    }

    // D2) 脖颈过渡（y in [1.34, 1.44)）
    if (y >= 1.34) {
      const neckHead = smoothstep(1.38, 1.44, y);
      const backHairMask = smoothstep(-0.18, -0.30, z);
      addW(v, B.Chest, (1 - neckHead) * 0.35 * (1 - backHairMask));
      addW(v, B.Neck, (1 - neckHead * 0.4) * (1 - backHairMask * 0.7));
      addW(v, B.Head, neckHead * 0.55 * (1 - backHairMask * 0.7));
      addW(v, B.HairBack, backHairMask * 0.85);
      normalizeRow(weights, v);
      continue;
    }

    // D3) 后背垂落长卷发（z < -0.18 && y in [0.68, 1.34)）
    if (z < -0.18 && y >= 0.68) {
      const backW = smoothstep(-0.18, -0.28, z);
      const topMix = smoothstep(0.80, 1.24, y);
      addW(v, B.HairBack, backW * (0.55 + 0.45 * topMix));
      addW(v, B.Chest, (1 - backW) * 0.6 + backW * (1 - topMix) * 0.25);
      addW(v, B.Spine, (1 - backW) * 0.3 + backW * (1 - topMix) * 0.18);
      normalizeRow(weights, v);
      continue;
    }

    // D4) 双腿 vs 裙摆 vs 燕尾飘带（y < 0.88）
    if (y < 0.88) {
      // 双腿仅限中央下段 (y < 0.56, |x| < 0.26, z > -0.25)
      if (y < 0.56 && absX < 0.26 && z > -0.25) {
        const legCore = y < 0.30 || absX < 0.20 ? 1.0 : 1 - smoothstep(0.20, 0.26, absX);
        const isLeft = x >= 0;
        const ulIdx = isLeft ? B.UpLegL : B.UpLegR;
        const lIdx = isLeft ? B.LegL : B.LegR;
        const fIdx = isLeft ? B.FootL : B.FootR;

        const wFoot = 1 - smoothstep(0.13, 0.22, y);
        const wLeg = smoothstep(0.13, 0.22, y) * (1 - smoothstep(0.35, 0.46, y));
        const wUp = smoothstep(0.35, 0.46, y);
        const hipBridge = smoothstep(0.48, 0.56, y) * (1 - smoothstep(0.03, 0.10, absX));

        addW(v, fIdx, legCore * wFoot);
        addW(v, lIdx, legCore * wLeg);
        addW(v, ulIdx, legCore * wUp * (1 - hipBridge * 0.55));
        addW(v, B.Hips, legCore * hipBridge * 0.65);
        addW(v, B.Skirt, 1 - legCore);
        normalizeRow(weights, v);
        continue;
      }

      // 其余 y < 0.88（裙摆主体、外侧燕尾飘带、腰下装饰）：全部绑给 Skirt / Hips / 轻微 Spine 过渡
      const waistMix = smoothstep(0.76, 0.88, y) * (1 - smoothstep(0.18, 0.28, absX));
      addW(v, B.Skirt, 1 - waistMix * 0.65);
      addW(v, B.Hips, waistMix * 0.35);
      addW(v, B.Spine, waistMix * 0.30);
      normalizeRow(weights, v);
      continue;
    }

    // D5) 躯干中轴（y in [0.88, 1.34)）
    const wNeck = smoothstep(1.24, 1.34, y);
    const wChest = smoothstep(1.04, 1.18, y) * (1 - wNeck * 0.85);
    const wSpine = smoothstep(0.88, 1.00, y) * (1 - smoothstep(1.12, 1.24, y));
    const wHips = 1 - smoothstep(0.84, 0.96, y);
    addW(v, B.Hips, wHips + 0.04);
    addW(v, B.Spine, wSpine + 0.06);
    addW(v, B.Chest, wChest + 0.06);
    addW(v, B.Neck, wNeck);
    normalizeRow(weights, v);
  }

  console.log(`  Topology arm separation: ArmL=${armLCount} verts, ArmR=${armRCount} verts, tailComp=${tailCompId} (${tailCompId >= 0 ? comps[tailCompId].cnt : 0} unique verts), totalComps=${comps.length}`);

  // 5) 拓扑 Laplacian 平滑（5 轮），严禁跨 armSide / 跨连通壳 / 跨左右腿渗透！
  let curW = weights;
  let nextW = new Float32Array(vertCount * numJoints);
  const legMask = new Uint8Array(numJoints);
  for (const name of ['UpLegL', 'LegL', 'FootL']) legMask[B[name]] = 1;
  for (const name of ['UpLegR', 'LegR', 'FootR']) legMask[B[name]] = 2;

  for (let pass = 0; pass < 5; pass++) {
    for (let v = 0; v < vertCount; v++) {
      const sv = src[v];
      const o = v * numJoints;
      const cid = compId[sv];
      // 非主非尾的独立小壳保持刚性不模糊
      if (cid !== mainCompId && cid !== tailCompId) {
        for (let j = 0; j < numJoints; j++) nextW[o + j] = curW[o + j];
        continue;
      }
      const nb = adj[sv];
      if (!nb.length) {
        for (let j = 0; j < numJoints; j++) nextW[o + j] = curW[o + j];
        continue;
      }
      const vx = positions[v * 3];
      const vy = positions[v * 3 + 1];
      const myArm = armSide[sv];
      const isLowFoot = vy < 0.28;
      let cnt = 0;
      for (let j = 0; j < numJoints; j++) nextW[o + j] = 0;
      for (let k = 0; k < nb.length; k++) {
        const u = nb[k];
        if (compId[u] !== cid) continue;
        // 严禁手臂与非手臂之间互相渗透！
        if (cid === mainCompId && armSide[u] !== myArm) continue;
        if (cid === mainCompId && isLowFoot && vx * positions[u * 3] < 0) continue;
        const uo = u * numJoints;
        for (let j = 0; j < numJoints; j++) nextW[o + j] += curW[uo + j];
        cnt++;
      }
      if (cnt > 0) {
        const inv = 1 / cnt;
        for (let j = 0; j < numJoints; j++) {
          nextW[o + j] = curW[o + j] * 0.56 + (nextW[o + j] * inv) * 0.44;
        }
        if (cid === mainCompId && vy < 0.46) {
          const keepSide = vx >= 0 ? 1 : 2;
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

  // 6) UV 缝重合顶点权重完全焊接统一，杜绝任何黑缝裂纹
  const groups = new Map();
  for (let v = 0; v < vertCount; v++) {
    const key = src[v];
    let list = groups.get(key);
    if (!list) { list = []; groups.set(key, list); }
    list.push(v);
  }
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const avg = new Float32Array(numJoints);
    for (const vi of list) {
      const o = vi * numJoints;
      for (let j = 0; j < numJoints; j++) avg[j] += curW[o + j];
    }
    for (const vi of list) {
      const o = vi * numJoints;
      for (let j = 0; j < numJoints; j++) curW[o + j] = avg[j] / list.length;
    }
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
  // 7) 精准剪断非肩关节跨界粘连桥接三角形（消除袖底与裙摆/前胸/后发的紫白蝙蝠翼拉丝）
  const cleaned = [];
  let prunedBridges = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    const armCnt =
      (armSide[src[a]] !== 0 ? 1 : 0) +
      (armSide[src[b]] !== 0 ? 1 : 0) +
      (armSide[src[c]] !== 0 ? 1 : 0);
    if (armCnt === 1 || armCnt === 2) {
      const avgAbsX = (Math.abs(positions[a * 3]) + Math.abs(positions[b * 3]) + Math.abs(positions[c * 3])) / 3;
      const minY = Math.min(positions[a * 3 + 1], positions[b * 3 + 1], positions[c * 3 + 1]);
      const minZ = Math.min(positions[a * 3 + 2], positions[b * 3 + 2], positions[c * 3 + 2]);
      const keepShoulder = avgAbsX <= 0.245 && minY >= 0.96 && minZ > -0.13;
      if (!keepShoulder) {
        prunedBridges++;
        continue;
      }
    }
    cleaned.push(a, b, c);
  }
  const cleanedIndices = new Uint32Array(cleaned);
  let missedOuter = 0;
  for (let v = 0; v < vertCount; v++) {
    const x = positions[v * 3], y = positions[v * 3 + 1], z = positions[v * 3 + 2];
    if (Math.abs(x) > 0.41 && y >= 0.82 && y <= 1.12 && z > -0.13 && z < 0.12) {
      let aw = 0;
      for (let k = 0; k < 4; k++) {
        const jName = skel.joints[joints0[v * 4 + k]].name;
        if (/^(UpperArm|ForeArm|Hand)/.test(jName)) aw += weights0[v * 4 + k];
      }
      if (aw < 0.5) missedOuter++;
    }
  }
  console.log(`  Pruned sticky arm-bridge tris: ${prunedBridges}`);
  console.log(`  Missed outer hand verts check (|x|>0.41, y 0.82..1.12, z>-0.13, armW<0.5): ${missedOuter}`);
  return { joints0, weights0, usage, cleanedIndices };
}

/**
 * 19 组严格匹配 Gemini A-Pose 臂轴向的灵动猫娘格斗动画（右手定则验证！）
 * - 左臂 (+X): rz < 0 落肩向下, ry < 0 向前摆(+Z), ForeArmL ry < 0 向前屈肘（绝不用大 rx 拧袖子！）
 * - 右臂 (-X): rz > 0 落肩向下, ry > 0 向前摆(+Z), ForeArmR ry > 0 向前屈肘
 * - 躯干/头: rx > 0 低头前倾
 * - 双腿 (-Y): UpLeg rx < 0 向前抬腿, Leg rx > 0 向后屈膝
 */
function buildGeminiAnimations(skel) {
  const B = skel.byName;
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

  const catTail = (p, amp = 0.24, lift = 0.08) => ({
    TailBase: [lift, Math.sin(p) * amp, 0],
    TailMid: [lift * 0.45, Math.sin(p - 0.7) * amp * 1.25, 0],
    TailTip: [0, Math.sin(p - 1.4) * amp * 1.45, 0],
  });

  // 1) idle — 轻盈舒展 A-Pose 战斗呼吸待机（双臂自然下放微前护身，不穿模不拧袖）
  {
    const frames = [];
    const N = 9, dur = 1.6;
    for (let i = 0; i < N; i++) {
      const p = (i / (N - 1)) * Math.PI * 2;
      const b = Math.sin(p);
      frames.push({
        t: (i / (N - 1)) * dur,
        hipsPos: [0, b * 0.025, 0],
        rot: {
          Hips: [0.02, 0.12, 0], Spine: [0.02 + b * 0.02, -0.04, 0], Chest: [0.02 + b * 0.02, -0.04, 0],
          Head: [-0.03 - b * 0.02, -0.06, b * 0.025],
          HairBack: [0.05 + Math.sin(p - 0.6) * 0.04, 0, 0],
          Skirt: [0.03 + b * 0.02, 0, 0],
          UpperArmL: [0, -0.22, -0.26 + b * 0.04], ForeArmL: [0, -0.34, 0],
          UpperArmR: [0, 0.28, 0.24 - b * 0.04], ForeArmR: [0, 0.38, 0],
          UpLegL: [-0.10, 0, 0.06], LegL: [0.16, 0, 0], FootL: [-0.06, 0, 0],
          UpLegR: [0.08, 0, -0.06], LegR: [0.12, 0, 0], FootR: [-0.06, 0, 0],
          ...catTail(p, 0.24, 0.08),
        },
      });
    }
    makeClip('idle', frames);
  }

  // 2) move — 灵动轻盈前飞
  {
    const frames = [];
    const N = 7, dur = 0.7;
    for (let i = 0; i < N; i++) {
      const p = (i / (N - 1)) * Math.PI * 2;
      const b = Math.sin(p);
      frames.push({
        t: (i / (N - 1)) * dur,
        hipsPos: [0, 0.03 + Math.abs(b) * 0.03, 0],
        rot: {
          Hips: [0.22, 0, 0], Spine: [0.08, 0, 0], Chest: [0.06, 0, 0], Head: [-0.26, 0, 0],
          HairBack: [0.22 + b * 0.06, 0, 0], Skirt: [0.16 + b * 0.05, 0, 0],
          UpperArmL: [0, 0.36, -0.52 + b * 0.06], ForeArmL: [0, -0.25, 0],
          UpperArmR: [0, -0.36, 0.52 - b * 0.06], ForeArmR: [0, 0.25, 0],
          UpLegL: [-0.26, 0, 0.06], LegL: [0.46 + b * 0.06, 0, 0], FootL: [0.18, 0, 0],
          UpLegR: [0.18, 0, -0.06], LegR: [0.22 - b * 0.05, 0, 0], FootR: [0.22, 0, 0],
          ...catTail(p * 1.2, 0.28, 0.20),
        },
      });
    }
    makeClip('move', frames);
  }

  // 3) dash — 量子猫步高速冲刺
  {
    const frames = [];
    const N = 5, dur = 0.42;
    for (let i = 0; i < N; i++) {
      const p = (i / (N - 1)) * Math.PI * 2;
      const b = Math.sin(p);
      frames.push({
        t: (i / (N - 1)) * dur,
        hipsPos: [0, 0.04 + b * 0.025, 0],
        rot: {
          Hips: [0.42, 0, 0], Spine: [0.10, 0, 0], Chest: [0.06, 0, 0], Head: [-0.48, 0, 0],
          HairBack: [0.38 + b * 0.08, 0, 0], Skirt: [0.28 + b * 0.08, 0, 0],
          UpperArmL: [0, 0.62, -0.45], ForeArmL: [0, -0.18, 0],
          UpperArmR: [0, -0.62, 0.45], ForeArmR: [0, 0.18, 0],
          UpLegL: [0.16, 0, 0.04], LegL: [0.42 + b * 0.05, 0, 0], FootL: [0.28, 0, 0],
          UpLegR: [0.26, 0, -0.04], LegR: [0.20, 0, 0], FootR: [0.30, 0, 0],
          ...catTail(p * 1.5, 0.22, 0.36),
        },
      });
    }
    makeClip('dash', frames);
  }

  // 4) charge — 星芒聚气蓄能（双手收于腰侧、微屈膝、猫尾高扬）
  {
    const frames = [];
    const N = 5, dur = 0.42;
    for (let i = 0; i < N; i++) {
      const p = (i / (N - 1)) * Math.PI * 2;
      const v = Math.sin(p);
      frames.push({
        t: (i / (N - 1)) * dur,
        hipsPos: [0, -0.05 + v * 0.015, 0],
        rot: {
          Hips: [0.05, 0, 0], Spine: [-0.06, 0, 0], Chest: [-0.10 + v * 0.02, 0, 0], Head: [-0.12 + v * 0.03, 0, 0],
          HairBack: [0.32 + v * 0.09, 0, 0], Skirt: [0.22 + v * 0.08, 0, 0],
          UpperArmL: [0, -0.15, -0.35 + v * 0.06], ForeArmL: [0, -0.78, 0],
          UpperArmR: [0, 0.15, 0.35 - v * 0.06], ForeArmR: [0, 0.78, 0],
          UpLegL: [-0.24, 0, 0.16], LegL: [0.42, 0, 0], FootL: [-0.18, 0, 0],
          UpLegR: [-0.24, 0, -0.16], LegR: [0.42, 0, 0], FootR: [-0.18, 0, 0],
          TailBase: [0.40 + v * 0.08, v * 0.18, 0],
          TailMid: [0.18, -v * 0.28, 0],
          TailTip: [0.10, v * 0.36, 0],
        },
      });
    }
    makeClip('charge', frames);
  }

  // 5) attack_1 — 迅捷左爪前冲直拳
  makeClip('attack_1', [
    {
      t: 0.0, hipsPos: [0, -0.02, -0.02],
      rot: {
        Hips: [0.05, 0.28, 0], Chest: [0.04, 0.18, 0], Head: [-0.05, -0.34, 0],
        UpperArmL: [0, 0.28, -0.38], ForeArmL: [0, -0.58, 0],
        UpperArmR: [0, 0.42, 0.36], ForeArmR: [0, 0.65, 0],
        TailBase: [0.15, -0.22, 0],
      },
    },
    {
      t: 0.10, hipsPos: [0, -0.03, 0.10],
      rot: {
        Hips: [0.12, -0.44, 0], Spine: [0.06, -0.18, 0], Chest: [0.06, -0.20, 0], Head: [-0.10, 0.56, 0],
        UpperArmL: [0, -1.08, -0.12], ForeArmL: [0, -0.12, 0],
        UpperArmR: [0, -0.38, 0.48], ForeArmR: [0, 0.45, 0],
        UpLegL: [-0.30, 0, 0.10], LegL: [0.38, 0, 0], UpLegR: [0.24, 0, -0.08], LegR: [0.16, 0, 0],
        Skirt: [0.18, -0.18, 0], HairBack: [0.26, 0.22, 0],
        TailBase: [0.26, 0.36, 0], TailMid: [0.12, 0.42, 0],
      },
    },
    {
      t: 0.26, hipsPos: [0, 0, 0],
      rot: {
        Hips: [0.03, -0.10, 0], Chest: [0.02, -0.06, 0], Head: [-0.04, 0.12, 0],
        UpperArmL: [0, -0.28, -0.42], ForeArmL: [0, -0.42, 0],
        UpperArmR: [0, 0.32, 0.42], ForeArmR: [0, 0.50, 0],
      },
    },
  ]);

  // 6) attack_2 — 右爪横向勾挥
  makeClip('attack_2', [
    {
      t: 0.0, hipsPos: [0, -0.02, -0.02],
      rot: {
        Hips: [0.05, -0.32, 0], Chest: [0.04, -0.20, 0], Head: [-0.05, 0.38, 0],
        UpperArmR: [0, -0.26, 0.24], ForeArmR: [0, 0.58, 0],
        UpperArmL: [0, -0.36, -0.38], ForeArmL: [0, -0.60, 0],
        TailBase: [0.15, 0.25, 0],
      },
    },
    {
      t: 0.10, hipsPos: [0, -0.03, 0.11],
      rot: {
        Hips: [0.10, 0.46, 0], Spine: [0.06, 0.20, 0], Chest: [0.05, 0.22, 0], Head: [-0.10, -0.60, 0],
        UpperArmR: [0, 1.12, 0.14], ForeArmR: [0, 0.22, 0],
        UpperArmL: [0, 0.38, -0.48], ForeArmL: [0, -0.45, 0],
        UpLegR: [-0.32, 0, -0.10], LegR: [0.36, 0, 0], UpLegL: [0.22, 0, 0.08], LegL: [0.18, 0, 0],
        Skirt: [0.20, 0.20, 0], HairBack: [0.24, -0.22, 0],
        TailBase: [0.24, -0.38, 0], TailMid: [0.10, -0.45, 0],
      },
    },
    {
      t: 0.26, hipsPos: [0, 0, 0],
      rot: {
        Hips: [0.03, 0.10, 0], Chest: [0.02, 0.06, 0], Head: [-0.04, -0.12, 0],
        UpperArmL: [0, -0.26, -0.44], ForeArmL: [0, -0.44, 0],
        UpperArmR: [0, 0.32, 0.42], ForeArmR: [0, 0.48, 0],
      },
    },
  ]);

  // 7) attack_3 — 灵动前踢/回旋踢
  makeClip('attack_3', [
    {
      t: 0.0, hipsPos: [0, 0.02, 0],
      rot: {
        Hips: [-0.10, 0.30, 0.12], Chest: [0.04, 0.12, 0],
        UpperArmL: [0, 0.12, -0.26], UpperArmR: [0, -0.12, 0.26],
        UpLegR: [-0.62, 0, -0.12], LegR: [0.78, 0, 0],
      },
    },
    {
      t: 0.12, hipsPos: [0, 0.07, 0.08],
      rot: {
        Hips: [-0.24, 0.48, 0.26], Spine: [0.06, -0.12, -0.10], Head: [0.14, -0.24, -0.12],
        UpperArmL: [0, 0.30, -0.12], ForeArmL: [0, -0.28, 0],
        UpperArmR: [0, -0.15, 0.22], ForeArmR: [0, 0.32, 0],
        UpLegR: [-1.18, 0, -0.26], LegR: [0.10, 0, 0],
        UpLegL: [0.22, 0, 0.08], LegL: [0.36, 0, 0],
        Skirt: [0.32, 0.18, 0.14], HairBack: [0.30, -0.22, -0.10],
        TailBase: [0.32, -0.42, -0.16], TailMid: [0.18, -0.50, 0],
      },
    },
    {
      t: 0.30, hipsPos: [0, 0, 0],
      rot: {
        Hips: [0.03, 0.10, 0],
        UpperArmL: [0, -0.26, -0.44], UpperArmR: [0, 0.32, 0.42],
        UpLegR: [0.08, 0, -0.06], LegR: [0.14, 0, 0],
      },
    },
  ]);

  // 8) attack_4 — 双星合掌重击（双手高举再向前齐推砸下）
  makeClip('attack_4', [
    {
      t: 0.0, hipsPos: [0, 0.06, -0.04],
      rot: {
        Hips: [-0.16, 0, 0], Spine: [-0.10, 0, 0], Chest: [-0.12, 0, 0], Head: [0.14, 0, 0],
        UpperArmL: [0, -0.35, 0.62], ForeArmL: [0, -0.30, 0],
        UpperArmR: [0, 0.35, -0.62], ForeArmR: [0, 0.30, 0],
        UpLegL: [0.18, 0, 0.08], LegL: [0.40, 0, 0], UpLegR: [0.18, 0, -0.08], LegR: [0.40, 0, 0],
      },
    },
    {
      t: 0.13, hipsPos: [0, -0.08, 0.12],
      rot: {
        Hips: [0.30, 0, 0], Spine: [0.10, 0, 0], Chest: [0.10, 0, 0], Head: [-0.32, 0, 0],
        UpperArmL: [0, -1.16, -0.18], ForeArmL: [0, -0.18, 0],
        UpperArmR: [0, 1.16, 0.18], ForeArmR: [0, 0.18, 0],
        UpLegL: [-0.32, 0, 0.12], LegL: [0.42, 0, 0], UpLegR: [0.14, 0, -0.12], LegR: [0.30, 0, 0],
        Skirt: [0.28, 0, 0], HairBack: [0.36, 0, 0],
        TailBase: [0.36, 0.28, 0], TailMid: [0.22, 0.35, 0],
      },
    },
    {
      t: 0.32, hipsPos: [0, 0, 0],
      rot: {
        Hips: [0.03, 0.10, 0],
        UpperArmL: [0, -0.26, -0.44], ForeArmL: [0, -0.44, 0],
        UpperArmR: [0, 0.32, 0.42], ForeArmR: [0, 0.48, 0],
      },
    },
  ]);

  // 9) blast — 单掌折射星弹速射
  makeClip('blast', [
    {
      t: 0.0, hipsPos: [0, -0.02, -0.02],
      rot: {
        Hips: [0.04, -0.22, 0], Chest: [0.03, -0.14, 0], Head: [-0.04, 0.30, 0],
        UpperArmL: [0, -1.12, -0.08], ForeArmL: [0, -0.08, 0],
        UpperArmR: [0, 0.30, 0.48], ForeArmR: [0, 0.56, 0],
      },
    },
    {
      t: 0.08, hipsPos: [0, -0.02, -0.08],
      rot: {
        Hips: [-0.05, -0.26, 0], Chest: [-0.04, -0.16, 0], Head: [0.04, 0.36, 0],
        UpperArmL: [0, -1.24, -0.04], ForeArmL: [0, -0.06, 0],
        UpperArmR: [0, 0.22, 0.52], ForeArmR: [0, 0.52, 0],
        HairBack: [0.22, 0, 0], TailBase: [0.28, 0.26, 0],
      },
    },
    {
      t: 0.24, hipsPos: [0, 0, 0],
      rot: {
        Hips: [0.03, -0.08, 0],
        UpperArmL: [0, -0.26, -0.44], ForeArmL: [0, -0.44, 0],
        UpperArmR: [0, 0.32, 0.42], ForeArmR: [0, 0.48, 0],
      },
    },
  ]);

  // 10) super_charge — 双手侧腰聚能
  {
    const frames = [];
    const N = 7, dur = 0.65;
    for (let i = 0; i < N; i++) {
      const p = (i / (N - 1)) * Math.PI * 2;
      const v = Math.sin(p * 2);
      frames.push({
        t: (i / (N - 1)) * dur,
        hipsPos: [0, -0.06 + v * 0.015, -0.04],
        rot: {
          Hips: [0.10, 0.52, 0], Spine: [0.06, 0.20, 0], Chest: [0.05, 0.22, 0], Head: [-0.10, -0.78, 0],
          HairBack: [0.28 + v * 0.09, 0, 0], Skirt: [0.20 + v * 0.06, 0, 0],
          UpperArmL: [0, -0.82, -0.34 + v * 0.04], ForeArmL: [0, -0.45, 0],
          UpperArmR: [0, -0.20, 0.44 - v * 0.04], ForeArmR: [0, 0.85, 0],
          UpLegL: [-0.26, 0, 0.16], LegL: [0.46, 0, 0], FootL: [-0.18, 0, 0],
          UpLegR: [-0.20, 0, -0.18], LegR: [0.42, 0, 0], FootR: [-0.20, 0, 0],
          TailBase: [0.34, 0.30 + v * 0.18, 0], TailMid: [0.12, 0.28 + v * 0.22, 0],
        },
      });
    }
    makeClip('super_charge', frames);
  }

  // 11) super_fire — 双掌前推发射棱镜光束
  {
    const frames = [];
    const N = 5, dur = 0.45;
    for (let i = 0; i < N; i++) {
      const p = (i / (N - 1)) * Math.PI * 2;
      const v = Math.sin(p * 2);
      frames.push({
        t: (i / (N - 1)) * dur,
        hipsPos: [0, -0.04, -0.06 + v * 0.02],
        rot: {
          Hips: [0.16 + v * 0.02, 0, 0], Spine: [0.08, 0, 0], Chest: [0.08, 0, 0], Head: [-0.22, 0, 0],
          HairBack: [0.42 + v * 0.10, 0, 0], Skirt: [0.30 + v * 0.08, 0, 0],
          UpperArmL: [0, -1.24 + v * 0.04, -0.06], ForeArmL: [0, -0.14, 0],
          UpperArmR: [0, 1.24 - v * 0.04, 0.06], ForeArmR: [0, 0.14, 0],
          UpLegL: [-0.30, 0, 0.14], LegL: [0.38, 0, 0], UpLegR: [0.20, 0, -0.14], LegR: [0.26, 0, 0],
          TailBase: [0.40, v * 0.24, 0], TailMid: [0.18, -v * 0.30, 0],
        },
      });
    }
    makeClip('super_fire', frames);
  }

  // 12) ult_charge — 高举双臂召唤星穹
  {
    const frames = [];
    const N = 7, dur = 0.6;
    for (let i = 0; i < N; i++) {
      const p = (i / (N - 1)) * Math.PI * 2;
      const v = Math.sin(p * 2);
      frames.push({
        t: (i / (N - 1)) * dur,
        hipsPos: [0, 0.06 + v * 0.02, 0],
        rot: {
          Hips: [-0.10, 0, 0], Spine: [-0.08, 0, 0], Chest: [-0.10, 0, 0], Head: [-0.18, 0, 0],
          HairBack: [0.38 + v * 0.10, 0, 0], Skirt: [0.26 + v * 0.08, 0, 0],
          UpperArmL: [0, -0.22, 0.68 + v * 0.06], ForeArmL: [0, -0.22, 0],
          UpperArmR: [0, 0.22, -0.68 - v * 0.06], ForeArmR: [0, 0.22, 0],
          UpLegL: [-0.16, 0, 0.12], LegL: [0.28, 0, 0], UpLegR: [-0.16, 0, -0.12], LegR: [0.28, 0, 0],
          TailBase: [0.36, v * 0.28, 0], TailMid: [0.12, -v * 0.36, 0],
        },
      });
    }
    makeClip('ult_charge', frames);
  }

  // 13) ult_fire — 全力双掌齐推释放极光
  makeClip('ult_fire', [
    {
      t: 0.0, hipsPos: [0, -0.04, -0.08],
      rot: {
        Hips: [0.20, 0, 0], Spine: [0.10, 0, 0], Chest: [0.10, 0, 0], Head: [-0.28, 0, 0],
        HairBack: [0.48, 0, 0], Skirt: [0.34, 0, 0],
        UpperArmL: [0, -1.28, -0.04], ForeArmL: [0, -0.10, 0],
        UpperArmR: [0, 1.28, 0.04], ForeArmR: [0, 0.10, 0],
        UpLegL: [-0.34, 0, 0.14], LegL: [0.38, 0, 0], UpLegR: [0.22, 0, -0.14], LegR: [0.26, 0, 0],
        TailBase: [0.42, 0.28, 0], TailMid: [0.20, -0.34, 0],
      },
    },
    {
      t: 0.18, hipsPos: [0, -0.03, -0.10],
      rot: {
        Hips: [0.16, 0, 0], Spine: [0.08, 0, 0], Chest: [0.08, 0, 0], Head: [-0.24, 0, 0],
        HairBack: [0.40, 0, 0], Skirt: [0.28, 0, 0],
        UpperArmL: [0, -1.22, -0.06], ForeArmL: [0, -0.14, 0],
        UpperArmR: [0, 1.22, 0.06], ForeArmR: [0, 0.14, 0],
        UpLegL: [-0.30, 0, 0.14], LegL: [0.34, 0, 0], UpLegR: [0.18, 0, -0.14], LegR: [0.22, 0, 0],
        TailBase: [0.38, -0.28, 0], TailMid: [0.18, 0.34, 0],
      },
    },
    {
      t: 0.36, hipsPos: [0, -0.04, -0.08],
      rot: {
        Hips: [0.20, 0, 0], Spine: [0.10, 0, 0], Chest: [0.10, 0, 0], Head: [-0.28, 0, 0],
        HairBack: [0.48, 0, 0], Skirt: [0.34, 0, 0],
        UpperArmL: [0, -1.28, -0.04], ForeArmL: [0, -0.10, 0],
        UpperArmR: [0, 1.28, 0.04], ForeArmR: [0, 0.10, 0],
        UpLegL: [-0.34, 0, 0.14], LegL: [0.38, 0, 0], UpLegR: [0.22, 0, -0.14], LegR: [0.26, 0, 0],
        TailBase: [0.42, 0.28, 0], TailMid: [0.20, -0.34, 0],
      },
    },
  ]);

  // 14) clash — 拼波顶推
  makeClip('clash', [
    {
      t: 0.0, hipsPos: [0, -0.06, -0.04],
      rot: {
        Hips: [0.22, 0, 0], Chest: [0.08, 0, 0], Head: [-0.26, 0, 0],
        UpperArmL: [0, -1.26, -0.06], ForeArmL: [0, -0.12, 0],
        UpperArmR: [0, 1.26, 0.06], ForeArmR: [0, 0.12, 0],
        UpLegL: [-0.34, 0, 0.14], LegL: [0.46, 0, 0], UpLegR: [0.22, 0, -0.14], LegR: [0.32, 0, 0],
        TailBase: [0.38, 0.26, 0],
      },
    },
    {
      t: 0.12, hipsPos: [0, -0.07, -0.08],
      rot: {
        Hips: [0.18, 0, 0], Chest: [0.06, 0, 0], Head: [-0.22, 0, 0],
        UpperArmL: [0, -1.18, -0.08], ForeArmL: [0, -0.18, 0],
        UpperArmR: [0, 1.18, 0.08], ForeArmR: [0, 0.18, 0],
        UpLegL: [-0.30, 0, 0.14], LegL: [0.50, 0, 0], UpLegR: [0.20, 0, -0.14], LegR: [0.36, 0, 0],
        TailBase: [0.38, -0.26, 0],
      },
    },
    {
      t: 0.24, hipsPos: [0, -0.06, -0.04],
      rot: {
        Hips: [0.22, 0, 0], Chest: [0.08, 0, 0], Head: [-0.26, 0, 0],
        UpperArmL: [0, -1.26, -0.06], ForeArmL: [0, -0.12, 0],
        UpperArmR: [0, 1.26, 0.06], ForeArmR: [0, 0.12, 0],
        UpLegL: [-0.34, 0, 0.14], LegL: [0.46, 0, 0], UpLegR: [0.22, 0, -0.14], LegR: [0.32, 0, 0],
        TailBase: [0.38, 0.26, 0],
      },
    },
  ]);

  // 15) guard — 双臂护胸格挡
  makeClip('guard', [
    {
      t: 0.0, hipsPos: [0, -0.06, -0.02],
      rot: {
        Hips: [0.08, 0.10, 0], Spine: [0.06, 0, 0], Chest: [0.08, 0, 0], Head: [-0.06, -0.10, 0],
        UpperArmL: [0, -0.82, -0.28], ForeArmL: [0, -0.88, 0],
        UpperArmR: [0, 0.82, 0.28], ForeArmR: [0, 0.88, 0],
        UpLegL: [-0.26, 0, 0.12], LegL: [0.44, 0, 0], FootL: [-0.16, 0, 0],
        UpLegR: [-0.18, 0, -0.12], LegR: [0.36, 0, 0], FootR: [-0.16, 0, 0],
      },
    },
    {
      t: 0.6, hipsPos: [0, -0.07, -0.02],
      rot: {
        Hips: [0.09, 0.10, 0], Spine: [0.06, 0, 0], Chest: [0.09, 0, 0], Head: [-0.06, -0.10, 0],
        UpperArmL: [0, -0.82, -0.28], ForeArmL: [0, -0.88, 0],
        UpperArmR: [0, 0.82, 0.28], ForeArmR: [0, 0.88, 0],
        UpLegL: [-0.26, 0, 0.12], LegL: [0.44, 0, 0], FootL: [-0.16, 0, 0],
        UpLegR: [-0.18, 0, -0.12], LegR: [0.36, 0, 0], FootR: [-0.16, 0, 0],
      },
    },
  ]);

  // 16) hitstun — 受击后仰
  makeClip('hitstun', [
    {
      t: 0.0, hipsPos: [0, -0.03, -0.05],
      rot: {
        Hips: [-0.16, -0.08, 0.06], Spine: [-0.12, 0, 0], Chest: [-0.16, -0.06, 0], Head: [-0.24, 0.14, 0.08],
        UpperArmL: [0, 0.25, -0.22], ForeArmL: [0, -0.35, 0],
        UpperArmR: [0, -0.25, 0.22], ForeArmR: [0, 0.35, 0],
      },
    },
    {
      t: 0.12, hipsPos: [0, -0.04, -0.10],
      rot: {
        Hips: [-0.26, -0.12, 0.10], Spine: [-0.18, 0, 0], Chest: [-0.20, -0.08, 0], Head: [-0.32, 0.18, 0.12],
        UpperArmL: [0, 0.38, -0.12], ForeArmL: [0, -0.24, 0],
        UpperArmR: [0, -0.38, 0.12], ForeArmR: [0, 0.24, 0],
      },
    },
    {
      t: 0.3, hipsPos: [0, 0, 0],
      rot: {
        Hips: [-0.08, 0, 0], Chest: [-0.06, 0, 0], Head: [-0.08, 0, 0],
        UpperArmL: [0, -0.22, -0.44], UpperArmR: [0, 0.22, 0.44],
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
          Hips: [-0.36 + Math.sin(p) * 0.12, 0, Math.sin(p) * 0.14],
          Chest: [-0.18, 0, 0], Head: [-0.30, Math.sin(p) * 0.18, 0],
          UpperArmL: [0, 0.25, 0.28], ForeArmL: [0, -0.30, 0],
          UpperArmR: [0, -0.25, -0.28], ForeArmR: [0, 0.30, 0],
          UpLegL: [-0.30 + Math.sin(p) * 0.16, 0, 0.18], LegL: [0.50, 0, 0],
          UpLegR: [-0.08 - Math.sin(p) * 0.16, 0, -0.18], LegR: [0.62, 0, 0],
          TailBase: [-0.20, Math.sin(p) * 0.35, 0],
        },
      });
    }
    makeClip('knockback', frames);
  }

  // 18) ko
  makeClip('ko', [
    {
      t: 0.0, hipsPos: [0, -0.08, 0],
      rot: {
        Hips: [-0.46, 0, 0], Chest: [-0.20, 0, 0], Head: [-0.28, 0.16, 0],
        UpperArmL: [0, 0.15, -0.25], UpperArmR: [0, -0.15, 0.25],
      },
    },
    {
      t: 0.45, hipsPos: [0, -0.34, 0],
      rot: {
        Hips: [-1.42, 0, 0.10], Chest: [-0.06, 0, 0], Head: [0.08, 0.28, 0],
        UpperArmL: [0, 0.10, -0.18], UpperArmR: [0, -0.10, 0.18],
      },
    },
    {
      t: 0.7, hipsPos: [0, -0.35, 0],
      rot: {
        Hips: [-1.46, 0, 0.10], Chest: [-0.04, 0, 0], Head: [0.10, 0.30, 0],
        UpperArmL: [0, 0.10, -0.16], UpperArmR: [0, -0.10, 0.16],
      },
    },
  ]);

  // 19) win — 欢快猫跃挥手庆祝
  {
    const frames = [];
    const N = 9, dur = 1.6;
    for (let i = 0; i < N; i++) {
      const p = (i / (N - 1)) * Math.PI * 2;
      const b = Math.sin(p);
      frames.push({
        t: (i / (N - 1)) * dur,
        hipsPos: [0, 0.04 + Math.abs(b) * 0.10, 0],
        rot: {
          Hips: [-0.03, Math.sin(p) * 0.12, 0],
          Chest: [-0.05, 0, Math.sin(p) * 0.05],
          Head: [-0.06, -Math.sin(p) * 0.08, Math.sin(p) * 0.06],
          UpperArmL: [0, -0.22, 0.56 + b * 0.14], ForeArmL: [0, -0.24, 0],
          UpperArmR: [0, 0.22, -0.52 - b * 0.14], ForeArmR: [0, 0.26, 0],
          UpLegL: [-0.12, 0, 0.08], LegL: [0.22 + Math.max(0, b) * 0.20, 0, 0],
          UpLegR: [-0.10, 0, -0.08], LegR: [0.18 + Math.max(0, -b) * 0.20, 0, 0],
          Skirt: [0.14 + Math.abs(b) * 0.08, 0, 0],
          TailBase: [0.34, Math.sin(p * 2) * 0.36, 0],
          TailMid: [0.18, Math.sin(p * 2 - 0.6) * 0.44, 0],
          TailTip: [0.06, Math.sin(p * 2 - 1.2) * 0.52, 0],
        },
      });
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

  const gltfImages = srcMeta.images.map((img) => {
    const bvIdx = pushRawBuffer(img.data);
    return { mimeType: img.mimeType, bufferView: bvIdx };
  });

  const meshNodeIdx = 0;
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
    asset: { version: '2.0', generator: 'sparking-ai-arena-gemini-rigger-v2' },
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

  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, glb);
  return glb.length;
}

function resizeImageWindows(inPath, outPath, maxDim = 2048, quality = 86) {
  const ps = `
Add-Type -AssemblyName System.Drawing
$img = [System.Drawing.Image]::FromFile('${inPath.replace(/'/g, "''")}')
$w = [Math]::Min($img.Width, ${maxDim})
$h = [Math]::Min($img.Height, ${maxDim})
$bmp = New-Object System.Drawing.Bitmap($w, $h)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
$g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
$g.DrawImage($img, 0, 0, $w, $h)
$enc = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
$ep = New-Object System.Drawing.Imaging.EncoderParameters(1)
$ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]${quality})
$bmp.Save('${outPath.replace(/'/g, "''")}', $enc, $ep)
$g.Dispose(); $bmp.Dispose(); $img.Dispose()
`;
  execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { stdio: 'inherit' });
}

function buildOptimizedBaseColorMeta(src, maxDim = 2048, quality = 86) {
  const mat = JSON.parse(JSON.stringify(src.materials[0] || {}));
  const keepTexIdx = mat?.pbrMetallicRoughness?.baseColorTexture?.index;
  if (keepTexIdx === undefined) return src;
  const keepTex = src.textures[keepTexIdx];
  const keepImgIdx = keepTex.source;
  const origImg = src.images[keepImgIdx];
  const tmpDir = path.join(rootDir, 'public', 'models', '.tmp_opt');
  fs.mkdirSync(tmpDir, { recursive: true });
  const ext = origImg.mimeType === 'image/png' ? 'png' : 'jpg';
  const rawIn = path.join(tmpDir, `gemini_base.${ext}`);
  const rawOut = path.join(tmpDir, 'gemini_base_opt.jpg');
  let newData = origImg.data;
  try {
    fs.writeFileSync(rawIn, origImg.data);
    resizeImageWindows(rawIn, rawOut, maxDim, quality);
    newData = fs.readFileSync(rawOut);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  console.log(`  Optimized baseColor: ${maxDim}x${maxDim} q${quality} (${(origImg.data.length / 1024).toFixed(0)}KB -> ${(newData.length / 1024).toFixed(0)}KB)`);
  mat.pbrMetallicRoughness.baseColorTexture = { index: 0 };
  delete mat.pbrMetallicRoughness.metallicRoughnessTexture;
  delete mat.normalTexture;
  delete mat.occlusionTexture;
  delete mat.emissiveTexture;
  return {
    images: [{ mimeType: 'image/jpeg', data: newData }],
    materials: [mat],
    textures: [{ ...(keepTex.sampler !== undefined ? { sampler: keepTex.sampler } : {}), source: 0 }],
    samplers: src.samplers,
  };
}

async function main() {
  const t0 = Date.now();
  await MeshoptSimplifier.ready;
  console.log(`Reading ${path.basename(srcPath)}...`);
  const src = readSourceGLB(srcPath);
  const srcTris = Math.round(src.indices.length / 3);
  console.log(
    `  Source: ${(src.positions.length / 3).toLocaleString()} verts, ${srcTris.toLocaleString()} tris, ${src.images.length} embedded textures (${(src.images.reduce((s, x) => s + x.data.length, 0) / 1024 / 1024).toFixed(2)} MB)`,
  );

  let workingIndices = src.indices;
  if (srcTris > 60000) {
    const targetIndices = 55000 * 3;
    const [simpIndices, err] = MeshoptSimplifier.simplify(
      src.indices,
      src.positions,
      3,
      targetIndices,
      0.015,
      ['LockBorder'],
    );
    workingIndices = simpIndices;
    console.log(`  Simplified to ${(simpIndices.length / 3).toLocaleString()} tris (error=${err.toFixed(5)})`);
  }

  const geo = compactMeshWithUV(src.positions, src.normals, src.uvs, workingIndices);
  normalizeToFootOrigin(geo.positions, 2.2);
  geo.normals = computeSmoothNormals(geo.positions, geo.indices);
  console.log(`  Compacted & normalized: ${(geo.positions.length / 3).toLocaleString()} verts, ${(geo.indices.length / 3).toLocaleString()} tris`);

  const skel = buildGeminiSkeleton();
  const skinData = computeGeminiSkinWeights(geo.positions, geo.indices, skel);
  geo.indices = skinData.cleanedIndices;
  const clips = buildGeminiAnimations(skel);

  // 先备份完整 4K 三贴图版本至 public/models/.hd/gemini.glb
  const hdBytes = writeTexturedSkinnedGLB(hdOutPath, 'Gemini', geo, skinData, skel, clips, src);
  console.log(`  HD backup: ${path.relative(rootDir, hdOutPath)} (${(hdBytes / 1024 / 1024).toFixed(2)} MB)`);

  // 再输出游戏运行时优化版（仅保留 2048x2048 JPEG q86 baseColorTexture）
  const optMeta = buildOptimizedBaseColorMeta(src, 2048, 86);
  const byteSize = writeTexturedSkinnedGLB(outPath, 'Gemini', geo, skinData, skel, clips, optMeta);
  console.log(`\nOutput: ${path.relative(rootDir, outPath)} (${(byteSize / 1024 / 1024).toFixed(2)} MB)`);
  console.log(`Bones: ${skel.joints.length}, Animations: ${clips.length}`);
  console.log('Bone vertex coverage (>10% weight):');
  for (let i = 1; i < skel.joints.length; i++) {
    console.log(`  ${skel.joints[i].name.padEnd(11)} : ${String(skinData.usage[i]).padStart(5)} verts`);
  }
  console.log(`Done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
