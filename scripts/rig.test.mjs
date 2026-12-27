import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// 只读项目导出的 GLB 2.0（单蒙皮、单图元、非交错属性），不启动浏览器或 WebGL。
function readRig(id) {
  const data = readFileSync(new URL(`../public/models/${id}.glb`, import.meta.url));
  assert.equal(data.toString('ascii', 0, 4), 'glTF');
  assert.equal(data.readUInt32LE(4), 2);
  assert.equal(data.readUInt32LE(8), data.length);
  assert.equal(data.toString('ascii', 16, 20), 'JSON');
  const end = 20 + data.readUInt32LE(12);
  const gltf = JSON.parse(data.toString('utf8', 20, end));
  assert.equal(data.readUInt32LE(end + 4), 0x004e4942); // BIN
  const bin = data.subarray(end + 8);
  assert.equal(bin.length, data.readUInt32LE(end));
  const node = gltf.nodes.find(n => n.skin !== undefined);
  const { primitives } = gltf.meshes[node.mesh];
  assert.equal(primitives.length, 1);
  const { attributes, indices, mode = 4 } = primitives[0];
  assert.equal(mode, 4); // TRIANGLES

  function read(index, type, components) {
    const a = gltf.accessors[index];
    const view = gltf.bufferViews[a.bufferView];
    assert.equal(a.type, type);
    assert.ok(components.includes(a.componentType));
    const ArrayType = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }[a.componentType];
    const width = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type];
    const stride = width * ArrayType.BYTES_PER_ELEMENT;
    assert.equal(view.byteStride ?? stride, stride);
    const offset = a.byteOffset ?? 0;
    assert.ok(offset + a.count * stride <= view.byteLength);
    const start = (view.byteOffset ?? 0) + offset;
    assert.ok(start + a.count * stride <= bin.length);
    return new ArrayType(bin.buffer, bin.byteOffset + start, a.count * width);
  }

  const pos = read(attributes.POSITION, 'VEC3', [5126]);
  const normal = read(attributes.NORMAL, 'VEC3', [5126]);
  const uv = read(attributes.TEXCOORD_0, 'VEC2', [5126]);
  const joints = read(attributes.JOINTS_0, 'VEC4', [5121, 5123]);
  const weights = read(attributes.WEIGHTS_0, 'VEC4', [5126]);
  const faces = read(indices, 'SCALAR', [5121, 5123, 5125]);
  const skin = gltf.skins[node.skin];
  const names = skin.joints.map(i => gltf.nodes[i].name);
  const inverseBind = read(skin.inverseBindMatrices, 'MAT4', [5126]);
  assert.equal(inverseBind.length, names.length * 16);
  const count = pos.length / 3;
  assert.ok(count > 0 && faces.length > 0 && faces.length % 3 === 0);
  assert.equal(normal.length, pos.length);
  assert.equal(uv.length, count * 2);
  assert.equal(joints.length, count * 4);
  assert.equal(weights.length, count * 4);
  for (const attr of [pos, normal, uv, inverseBind]) assert.ok(attr.every(Number.isFinite));
  return { pos, joints, weights, names, faces, count };
}

const EPS = 1e-5;
// 四套模型的静止高度均为 2.2。腰下的袖口和裙摆应各自独立，避开腋下正常过渡区。
const WAIST = 0.95;

for (const id of ['dragon', 'claude', 'deepseek', 'gemini']) {
  test(`${id} 的蒙皮完整，UV 接缝同步，袖口与裙摆分离`, () => {
    const { pos, joints, weights, names, faces, count } = readRig(id);
    const first = new Map();
    const region = new Int8Array(count); // 正 X 为角色左臂，负 X 为右臂，0 为身体
    const skirt = names.indexOf('Skirt');
    assert.ok(skirt >= 0);
    const arm = names.map(name => /^(Shoulder|UpperArm|ForeArm|Hand|Cuff)[LR]$/.test(name));
    const rows = new Float32Array(count * names.length);
    for (let i = 0; i < count; i++) {
      // 按骨骼编号比较实际影响，忽略四个槽位的排列和零权重填充。
      const row = i * names.length;
      let sum = 0;
      let armWeight = 0;
      const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2];
      for (let k = i * 4; k < i * 4 + 4; k++) {
        const bone = joints[k], w = weights[k];
        assert.ok(bone < names.length && w >= 0 && w <= 1, `顶点 ${i} 的骨骼或权重越界`);
        rows[row + bone] += w;
        sum += w;
        if (arm[bone] && y < WAIST && w > EPS) {
          assert.ok(names[bone].endsWith(x > 0 ? 'L' : 'R'), `顶点 ${i} 被另一侧手臂牵引`);
          armWeight += w;
        }
      }
      assert.ok(Math.abs(sum - 1) < EPS, `顶点 ${i} 的权重之和为 ${sum}`);
      const key = `${x},${y},${z}`;
      const other = first.get(key);
      if (other === undefined) {
        first.set(key, row);
      } else {
        for (let j = 0; j < names.length; j++) {
          assert.ok(Math.abs(rows[row + j] - rows[other + j]) < EPS, `${key} 在 ${names[j]} 处开裂`);
        }
      }
      if (armWeight > 0) {
        assert.ok(armWeight > 0.75 && rows[row + skirt] < EPS, `顶点 ${i} 混合了袖口与身体权重`);
        region[i] = Math.sign(x);
      }
    }

    // 只要腰下存在从袖口通向裙摆的网格路径，路径上就必然有一条跨区的边。
    const seen = new Set();
    for (let t = 0; t < faces.length; t += 3) {
      for (let k = 0; k < 3; k++) {
        const a = faces[t + k], b = faces[t + (k + 1) % 3];
        assert.ok(a < count && b < count && a !== b, `三角形 ${t / 3} 的索引无效`);
        if (pos[a * 3 + 1] >= WAIST || pos[b * 3 + 1] >= WAIST) continue;
        assert.equal(region[a], region[b], `边 ${a}–${b} 将袖口粘到了其他部位`);
        if (region[a]) seen.add(region[a]);
        if (rows[a * names.length + skirt] > 0.5) seen.add('skirt');
      }
    }
    assert.deepEqual(seen, new Set([-1, 1, 'skirt']), '应同时覆盖左右袖口和裙摆');
  });
}
