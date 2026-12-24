import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MeshoptSimplifier } from 'meshoptimizer';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'public', 'models');
fs.mkdirSync(outDir, { recursive: true });

const MODELS = [
  {
    src: 'lJK-ZY0SU5wEAfLJDnPUF.stl',
    out: 'deepseek.glb',
    name: 'DeepSeek',
    targetHeight: 2.2,
    targetTris: 48000,
  },
  {
    src: 'xYy66dQfdeU8cp3VCcw-0.stl',
    out: 'claude.glb',
    name: 'Claude',
    targetHeight: 2.2,
    targetTris: 48000,
  },
];

function computeBounds(positions) {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  return { minX, minY, minZ, maxX, maxY, maxZ };
}

function loadAndWeldSTL(filePath, quant = 2000) {
  console.log(`  Reading ${path.basename(filePath)}...`);
  const buf = fs.readFileSync(filePath);
  const tris = buf.readUInt32LE(80);
  const expected = 84 + tris * 50;
  if (buf.length < expected) {
    throw new Error(`Invalid STL size: ${buf.length} < ${expected}`);
  }

  // First pass: exact bounding box for tight integer quantization
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let t = 0; t < tris; t++) {
    const base = 84 + t * 50 + 12;
    for (let v = 0; v < 3; v++) {
      const o = base + v * 12;
      const x = buf.readFloatLE(o);
      const y = buf.readFloatLE(o + 4);
      const z = buf.readFloatLE(o + 8);
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
  }
  const extent = Math.max(maxX - minX, maxY - minY, maxZ - minZ);
  const invStep = quant / extent;

  // Open-addressing hash table for super fast numeric key -> vertex index welding
  // Key fits into 36 bits (each coord in [0, 4095], quant <= 4000)
  const cap = 1 << 22; // 4,194,304 slots (plenty for 2M-tri watertight mesh ~1M verts)
  const mask = cap - 1;
  const keys = new Float64Array(cap);
  keys.fill(-1);
  const vals = new Int32Array(cap);

  const posList = new Float32Array(Math.ceil(tris * 1.5) * 3);
  let vertCount = 0;
  const indices = new Uint32Array(tris * 3);
  let idxCount = 0;

  const getOrAdd = (x, y, z) => {
    const ix = Math.min(4095, Math.max(0, Math.round((x - minX) * invStep)));
    const iy = Math.min(4095, Math.max(0, Math.round((y - minY) * invStep)));
    const iz = Math.min(4095, Math.max(0, Math.round((z - minZ) * invStep)));
    const key = ix * 16777216 + iy * 4096 + iz;
    let slot = (ix * 73856093 ^ iy * 19349663 ^ iz * 83492791) & mask;
    while (true) {
      const k = keys[slot];
      if (k === -1) {
        if (vertCount * 3 >= posList.length) {
          throw new Error('posList overflow; increase allocation');
        }
        keys[slot] = key;
        vals[slot] = vertCount;
        // Convert Z-up (front = -Y) to Y-up (front = +Z): Rx(-90°) => (x, z, -y)
        const vo = vertCount * 3;
        posList[vo] = x;
        posList[vo + 1] = z;
        posList[vo + 2] = -y;
        return vertCount++;
      }
      if (k === key) return vals[slot];
      slot = (slot + 1) & mask;
    }
  };

  for (let t = 0; t < tris; t++) {
    const base = 84 + t * 50 + 12;
    const i0 = getOrAdd(buf.readFloatLE(base), buf.readFloatLE(base + 4), buf.readFloatLE(base + 8));
    const i1 = getOrAdd(buf.readFloatLE(base + 12), buf.readFloatLE(base + 16), buf.readFloatLE(base + 20));
    const i2 = getOrAdd(buf.readFloatLE(base + 24), buf.readFloatLE(base + 28), buf.readFloatLE(base + 32));
    if (i0 === i1 || i1 === i2 || i2 === i0) continue;
    indices[idxCount++] = i0;
    indices[idxCount++] = i1;
    indices[idxCount++] = i2;
  }

  console.log(`  Welded ${tris} tris -> ${vertCount} verts, ${idxCount / 3} valid tris`);
  return {
    positions: posList.subarray(0, vertCount * 3),
    indices: indices.subarray(0, idxCount),
  };
}

function compactMesh(positions, indices) {
  const vertCount = positions.length / 3;
  const remap = new Int32Array(vertCount).fill(-1);
  let newVertCount = 0;
  for (let i = 0; i < indices.length; i++) {
    const v = indices[i];
    if (remap[v] === -1) remap[v] = newVertCount++;
  }
  const newPos = new Float32Array(newVertCount * 3);
  for (let v = 0; v < vertCount; v++) {
    const nv = remap[v];
    if (nv === -1) continue;
    newPos[nv * 3] = positions[v * 3];
    newPos[nv * 3 + 1] = positions[v * 3 + 1];
    newPos[nv * 3 + 2] = positions[v * 3 + 2];
  }
  const newIdx = new Uint32Array(indices.length);
  for (let i = 0; i < indices.length; i++) {
    newIdx[i] = remap[indices[i]];
  }
  return { positions: newPos, indices: newIdx };
}

function normalizeMesh(positions, targetHeight) {
  const b = computeBounds(positions);
  const cx = (b.minX + b.maxX) * 0.5;
  const cz = (b.minZ + b.maxZ) * 0.5;
  const height = b.maxY - b.minY;
  const scale = targetHeight / height;
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] = (positions[i] - cx) * scale;
    positions[i + 1] = (positions[i + 1] - b.minY) * scale;
    positions[i + 2] = (positions[i + 2] - cz) * scale;
  }
}

function computeSmoothNormalsAndAO(positions, indices) {
  const vertCount = positions.length / 3;
  const normals = new Float32Array(vertCount * 3);
  const sumPos = new Float32Array(vertCount * 3);
  const sumCnt = new Uint32Array(vertCount);

  // Face-area-weighted normals (cross product magnitude is 2x area)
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

    // Accumulate neighbor positions for fast curvature/cavity estimation
    sumPos[a * 3] += bx + cx; sumPos[a * 3 + 1] += by + cy; sumPos[a * 3 + 2] += bz + cz; sumCnt[a] += 2;
    sumPos[b * 3] += ax + cx; sumPos[b * 3 + 1] += ay + cy; sumPos[b * 3 + 2] += az + cz; sumCnt[b] += 2;
    sumPos[c * 3] += ax + bx; sumPos[c * 3 + 1] += ay + by; sumPos[c * 3 + 2] += az + bz; sumCnt[c] += 2;
  }

  for (let v = 0; v < vertCount; v++) {
    const o = v * 3;
    const len = Math.hypot(normals[o], normals[o + 1], normals[o + 2]) || 1;
    normals[o] /= len;
    normals[o + 1] /= len;
    normals[o + 2] /= len;
  }

  // Compute signed mean-curvature cavity proxy & smooth it twice
  let cav = new Float32Array(vertCount);
  for (let v = 0; v < vertCount; v++) {
    const cnt = sumCnt[v];
    if (!cnt) continue;
    const o = v * 3;
    const mx = sumPos[o] / cnt - positions[o];
    const my = sumPos[o + 1] / cnt - positions[o + 1];
    const mz = sumPos[o + 2] / cnt - positions[o + 2];
    // Positive dot means neighbors are in front of normal => concave crease!
    const d = mx * normals[o] + my * normals[o + 1] + mz * normals[o + 2];
    cav[v] = d;
  }

  // Normalize cavity into crisp anime AO [0.22, 1.0]
  const tmp = new Float32Array(vertCount);
  const wCnt = new Uint32Array(vertCount);
  for (let pass = 0; pass < 2; pass++) {
    tmp.fill(0);
    wCnt.fill(0);
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i], b = indices[i + 1], c = indices[i + 2];
      tmp[a] += cav[b] + cav[c]; wCnt[a] += 2;
      tmp[b] += cav[a] + cav[c]; wCnt[b] += 2;
      tmp[c] += cav[a] + cav[b]; wCnt[c] += 2;
    }
    for (let v = 0; v < vertCount; v++) {
      cav[v] = wCnt[v] ? 0.5 * cav[v] + 0.5 * (tmp[v] / wCnt[v]) : cav[v];
    }
  }

  // Also add vertical ambient lift (feet/underside slightly darker for anime depth)
  // Color format: R = fine crevice AO (high contrast for ink lines in shader), G = soft AO, B = cavity ridge
  const colors = new Float32Array(vertCount * 3);
  for (let v = 0; v < vertCount; v++) {
    const o = v * 3;
    const ny = normals[o + 1];
    const y = positions[o + 1];
    const c = cav[v]; // concave > 0, convex < 0
    // Fine crease darkening (scale tuned for 2.2m chibi mesh at ~48k tris)
    const crease = Math.max(0, Math.min(1, 1.0 - c * 42.0));
    const hemi = 0.72 + 0.28 * (ny * 0.5 + 0.5);
    const heightAO = Math.max(0.75, Math.min(1.0, 0.78 + y * 0.14));
    const softAO = Math.max(0.28, Math.min(1.0, crease * 0.72 + 0.28)) * hemi * heightAO;
    const ridge = Math.max(0, Math.min(1, -c * 32.0));
    // Pack into linear vertex color (still looks great grayscale in standard viewers)
    colors[o] = Math.max(0.08, Math.min(1, Math.pow(crease, 1.35) * (0.85 + 0.15 * hemi)));
    colors[o + 1] = softAO;
    colors[o + 2] = Math.max(0, Math.min(1, softAO * 0.85 + ridge * 0.25));
  }

  return { normals, colors };
}

function writeGLB(outPath, name, positions, normals, colors, indices) {
  const b = computeBounds(positions);
  const posBuf = Buffer.from(positions.buffer, positions.byteOffset, positions.byteLength);
  const normBuf = Buffer.from(normals.buffer, normals.byteOffset, normals.byteLength);
  const colBuf = Buffer.from(colors.buffer, colors.byteOffset, colors.byteLength);
  const idxBuf = Buffer.from(indices.buffer, indices.byteOffset, indices.byteLength);

  const align4 = (n) => (n + 3) & ~3;
  const offPos = 0;
  const offNorm = align4(offPos + posBuf.length);
  const offCol = align4(offNorm + normBuf.length);
  const offIdx = align4(offCol + colBuf.length);
  const binLength = align4(offIdx + idxBuf.length);
  const bin = Buffer.alloc(binLength);
  posBuf.copy(bin, offPos);
  normBuf.copy(bin, offNorm);
  colBuf.copy(bin, offCol);
  idxBuf.copy(bin, offIdx);

  const vertCount = positions.length / 3;
  const gltf = {
    asset: { version: '2.0', generator: 'sparking-ai-arena-converter' },
    scene: 0,
    scenes: [{ name: `${name}Scene`, nodes: [0] }],
    nodes: [{ name, mesh: 0 }],
    meshes: [
      {
        name,
        primitives: [
          {
            attributes: { POSITION: 0, NORMAL: 1, COLOR_0: 2 },
            indices: 3,
            mode: 4,
          },
        ],
      },
    ],
    buffers: [{ byteLength: binLength }],
    bufferViews: [
      { buffer: 0, byteOffset: offPos, byteLength: posBuf.length, target: 34962 },
      { buffer: 0, byteOffset: offNorm, byteLength: normBuf.length, target: 34962 },
      { buffer: 0, byteOffset: offCol, byteLength: colBuf.length, target: 34962 },
      { buffer: 0, byteOffset: offIdx, byteLength: idxBuf.length, target: 34963 },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126, // FLOAT
        count: vertCount,
        type: 'VEC3',
        min: [b.minX, b.minY, b.minZ],
        max: [b.maxX, b.maxY, b.maxZ],
      },
      {
        bufferView: 1,
        componentType: 5126,
        count: vertCount,
        type: 'VEC3',
      },
      {
        bufferView: 2,
        componentType: 5126,
        count: vertCount,
        type: 'VEC3',
      },
      {
        bufferView: 3,
        componentType: 5125, // UNSIGNED_INT
        count: indices.length,
        type: 'SCALAR',
      },
    ],
  };

  let jsonStr = JSON.stringify(gltf);
  const jsonPad = (4 - (Buffer.byteLength(jsonStr) % 4)) % 4;
  jsonStr += ' '.repeat(jsonPad);
  const jsonBuf = Buffer.from(jsonStr, 'utf8');

  const totalLength = 12 + 8 + jsonBuf.length + 8 + bin.length;
  const glb = Buffer.alloc(totalLength);
  glb.writeUInt32LE(0x46546c67, 0); // 'glTF'
  glb.writeUInt32LE(2, 4);
  glb.writeUInt32LE(totalLength, 8);
  glb.writeUInt32LE(jsonBuf.length, 12);
  glb.writeUInt32LE(0x4e4f534a, 16); // 'JSON'
  jsonBuf.copy(glb, 20);
  const binChunkStart = 20 + jsonBuf.length;
  glb.writeUInt32LE(bin.length, binChunkStart);
  glb.writeUInt32LE(0x004e4942, binChunkStart + 4); // 'BIN\0'
  bin.copy(glb, binChunkStart + 8);

  fs.writeFileSync(outPath, glb);
  console.log(`  Wrote ${path.basename(outPath)} (${(glb.length / 1024 / 1024).toFixed(2)} MB, ${vertCount} verts, ${indices.length / 3} tris)`);
}

async function main() {
  await MeshoptSimplifier.ready;
  for (const m of MODELS) {
    console.log(`\nProcessing ${m.name} (${m.src})...`);
    const t0 = Date.now();
    // Use 1600 quantization (~0.7mm) to pre-weld cleanly to ~400k-600k unique verts
    const welded = loadAndWeldSTL(path.join(rootDir, m.src), 1600);
    // Simplify with meshoptimizer in two gentle stages if huge, or directly to targetTris * 3 indices
    const targetIndices = m.targetTris * 3;
    const [simpIndices, err] = MeshoptSimplifier.simplify(
      welded.indices,
      welded.positions,
      3,
      targetIndices,
      0.02,
      ['LockBorder']
    );
    console.log(`  Simplified to ${simpIndices.length / 3} tris (error=${err.toFixed(5)})`);
    const compacted = compactMesh(welded.positions, simpIndices);
    normalizeMesh(compacted.positions, m.targetHeight);
    const { normals, colors } = computeSmoothNormalsAndAO(compacted.positions, compacted.indices);
    writeGLB(path.join(outDir, m.out), m.name, compacted.positions, normals, colors, compacted.indices);
    console.log(`  Done in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
