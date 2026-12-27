"""Separate fused cuffs and rebind the three generated A-pose rigs.
From the repo root run python scripts/separate_sleeves.py after re-exporting
the GLBs. Uses numpy and scipy offline, with no extra work in the browser.
These arm landmarks and buffer layouts apply to the bundled 2.2-unit rigs.
"""
import json
import struct
from pathlib import Path

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components, maximum_flow, breadth_first_order


def read_model(path):
    data = path.read_bytes()
    size = struct.unpack_from('<I', data, 12)[0]
    meta = json.loads(data[20:20+size])
    raw = data[28+size:]
    primitive = meta['meshes'][0]['primitives'][0]
    assert primitive['attributes'] == dict(POSITION=0, NORMAL=1, TEXCOORD_0=2, JOINTS_0=3, WEIGHTS_0=4)
    assert primitive['indices'] == 5 and len(meta['buffers']) == 1

    def attribute(i):
        a = meta['accessors'][i]
        b = meta['bufferViews'][a['bufferView']]
        assert not b.get('byteStride') and not a.get('byteOffset')
        dims = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]
        dtype = {5126: '<f4', 5121: 'u1', 5125: '<u4'}[a['componentType']]
        return np.frombuffer(raw, dtype, count=a['count']*dims,
                             offset=b.get('byteOffset', 0)).reshape(-1, dims)
    return meta, raw, [attribute(i) for i in range(6)]


def arm_region(name, pos, faces):
    # Work on the dual graph. Weld texture seams for connectivity only.
    p, weld = np.unique(pos, axis=0, return_inverse=True)
    tri = weld[faces]
    edges = np.stack((tri, np.roll(tri, -1, axis=1)), axis=-1).reshape(-1, 2)
    key = np.sort(edges, axis=1) @ [len(p), 1]
    order = key.argsort()
    a = np.where(np.diff(key[order]) == 0)[0]
    e1, e2 = order[a], order[a+1]
    i, j = e1//3, e2//3
    mid = p[tri].mean(axis=1)
    x, y, z = mid.T
    x = np.abs(x)
    # Use the open space at the outside of each arm as a seed. Exclude
    # the hair, tails and hem. Leave the exact contact boundary free.
    if name == 'dragon':
        arm = ((x > .366) & (y > .635) | (x > .267) & (y > .866)) & (z > -.091)
        body = (y < .36) | (z < -.145) | ((x < .27) & (y < .76))
    elif name == 'deepseek':
        lower = (x > .393) & (y > .69) | (x > .31) & (y > .84) | (x > .26) & (y > .92)
        upper = (x > .238) & (x < .30) & (y > .96) & (z > -.03)
        arm = lower & (z > -.032) & (y < .96) | upper
        body = (y < .65) | (z < -.13) | ((x < .285) & (y < .78))
    else:
        arm = ((x > .39) & (y > .80) | (x > .295) & (y > .95)) & (z > -.09)
        body = (y < .745) | (z < -.14) | ((x < .28) & (y < .91))
    body |= (x < .149) | (y > 1.19) | (z > .16)
    arm &= ~body & (y < 1.071) & (z < .11)
    n = len(tri)
    # Find shortest loops through the bridges between sleeve and skirt.
    u, v = p[edges[e1]].transpose(1, 0, 2)
    cost = (np.linalg.norm(u-v, axis=1)*10000).astype(int)+1
    r = np.r_[i, j, np.full(arm.sum(), n), np.where(body)[0]]
    c = np.r_[j, i, np.where(arm)[0], np.full(body.sum(), n+1)]
    val = np.r_[cost, cost, np.full(arm.sum()+body.sum(), 1000000)]
    graph = coo_matrix((val, (r, c)), shape=(n+2,n+2)).tocsr()
    flow = maximum_flow(graph, n, n+1).flow
    residual = graph-flow
    residual.eliminate_zeros()
    result = np.zeros(n+2, bool)
    result[breadth_first_order(residual, n, directed=True, return_predecessors=False)] = True
    mask = result[:n]
    return mask, edges[e1[mask[i] != mask[j]]], p, weld


def separate(model, attrs):
    pos, normal, uv, joints, weights, indices = attrs
    faces = indices.reshape(-1, 3).copy()
    arm, cut, p, weld = arm_region(model, pos, faces)
    # Keep the shoulder attached. Only the lower bridges need cutting.
    cut = cut[(p[cut, 1] < .90).all(axis=1)]
    if len(cut):
        graph = coo_matrix((np.ones(len(cut)), cut.T), shape=(len(p), len(p)))
        _, component = connected_components(graph, directed=False)
        boundary = np.unique(cut)
        # Duplicate the UV copies as well, so adjacent islands stay watertight.
        src = np.flatnonzero(np.isin(weld, boundary))
        remap = np.arange(len(pos))
        remap[src] = np.arange(len(src))+len(pos)
        faces[arm] = remap[faces[arm]]
        pos, normal, uv, joints, weights = [np.concatenate([x, x[src]]) for x in attrs[:5]]
        offset = np.sign(pos[src, 0]) * .004
        pos[src, 0] -= offset
        pos[remap[src], 0] += offset

        # Close each side using the original edge winding and sample the
        # neighbouring texels instead of stretching the atlas across a cap.
        new = []
        expanded = np.r_[weld, weld[src]]
        for side in (False, True):
            tri = faces[arm == side]
            edges = np.stack((tri, np.roll(tri, -1, axis=1)), axis=-1).reshape(-1, 2)
            ids = expanded[edges]
            key = np.sort(ids, axis=1) @ [len(p), 1]
            seam = np.isin(key, np.sort(cut, axis=1) @ [len(p), 1])
            for a, b in edges[seam]:
                group = component[expanded[a]]
                center = p[component == group].mean(axis=0)
                center[0] += np.sign(center[0]) * (.016 if side else -.014)
                new.append((b, a, len(pos)+len(new), center, side))
        fan = np.array([t[:3] for t in new], dtype=faces.dtype)
        center = np.array([t[3] for t in new], dtype=pos.dtype)
        pos = np.vstack((pos, center))
        a, b = fan[:, 0], fan[:, 1]
        normals = np.cross(pos[b]-pos[a], center-pos[a])
        normals /= np.maximum(1e-8, np.linalg.norm(normals, axis=1, keepdims=True))
        normal = np.vstack((normal, normals))
        uv = np.vstack((uv, uv[a]))
        joints = np.vstack((joints, joints[a]))
        weights = np.vstack((weights, weights[a]))
        faces = np.vstack((faces, fan))
        arm = np.r_[arm, [t[4] for t in new]]
    return [pos, normal, uv, joints, weights, faces.reshape(-1, 1)], arm


def smoothstep(t):
    t = np.clip(t, 0, 1)
    return t*t*(3-2*t)


def add_cuffs(meta, raw, attrs):
    # Articulate the hanging fabric independently of the palm.
    skin = meta['skins'][0]
    assert skin['inverseBindMatrices'] == len(attrs)
    view = meta['bufferViews'][meta['accessors'][len(attrs)]['bufferView']]
    inverse = np.frombuffer(raw, '<f4', count=len(skin['joints'])*16,
                            offset=view['byteOffset']).reshape(-1, 16)
    for side, sign in [('L', 1), ('R', -1)]:
        index = next(i for i, node in enumerate(skin['joints'])
                     if meta['nodes'][node]['name'] == 'ForeArm'+side)
        shift = [.017*sign, -.107, 0]
        cuff = len(meta['nodes'])
        meta['nodes'][skin['joints'][index]]['children'].append(cuff)
        meta['nodes'].append({'name': 'Cuff'+side, 'translation': shift})
        skin['joints'].append(cuff)
        bind = inverse[index].copy()
        bind[12:15] -= shift
        inverse = np.vstack((inverse, bind))
    attrs.append(inverse)


def rebind(meta, attrs, arm):
    pos, _, _, joints, weights, indices = attrs[:6]
    bones = [meta['nodes'][i]['name'] for i in meta['skins'][0]['joints']]
    p, weld, count = np.unique(pos, axis=0, return_inverse=True, return_counts=True)
    tri = weld[indices.reshape(-1, 3)]
    # Average weights at UV splits without replacing normals or UVs.
    w = np.zeros((len(p), len(bones)))
    np.add.at(w, (weld[:, None], joints), weights)
    w /= count[:, None]
    x, y, z = p.T
    sleeve = np.zeros(len(p), bool)
    sleeve[tri[arm]] = True
    # Redistribute stray arm weights to hair, skirt or torso.
    for i, name in enumerate(bones):
        if name.startswith(('Shoulder', 'UpperArm', 'ForeArm', 'Hand')):
            target = np.where(y < .85, bones.index('Skirt'),
                              np.where((z < -.09) | (y > 1.18), bones.index('HairBack'), bones.index('Chest')))
            w[np.arange(len(p)), target] += w[:, i]
            w[:, i] = 0
    # Project along the rest arm, limiting the free-hanging cuff to the
    # forearm. The wrist must only control the end of the hand.
    w[sleeve] = 0
    for side, sign in [('L', 1), ('R', -1)]:
        group = sleeve & (x*sign > 0)
        lower = bones.index('ForeArm'+side)
        hand = bones.index('Hand'+side)
        def joint(i):
            return np.array(meta['nodes'][meta['skins'][0]['joints'][i]]['translation'])
        elbow = sum(joint(bones.index(k)) for k in
                    ['Hips', 'Spine', 'Chest', 'Shoulder'+side, 'UpperArm'+side, 'ForeArm'+side])
        axis = joint(hand)
        along = ((p[group]-elbow) @ axis) / (axis @ axis)
        bent = smoothstep((along+.34)/.70)
        wrist = smoothstep((along-.62)/.52) * smoothstep((y[group]-elbow[1]+.30)/.13)
        w[group, bones.index('UpperArm'+side)] = 1-bent
        w[group, lower] = bent*(1-wrist)
        w[group, hand] = bent*wrist
        if 'Cuff'+side in bones:
            cuff = smoothstep((.812-y[group])/.15) * smoothstep(
                (.438-np.abs(x[group]))/.074 + np.maximum(0, .705-y[group])/.050)
            w[group] *= 1-cuff[:, None]
            w[group, bones.index('Cuff'+side)] = cuff
    # Diffuse on connected surfaces, never across the new gap.
    adj = coo_matrix((np.ones(tri.size), (tri.ravel(), np.roll(tri, -1, axis=1).ravel())),
                     shape=(len(p), len(p))).tocsr()
    adj = adj.maximum(adj.T)
    adj.data[:] = 1
    adj = adj.multiply(1 / np.maximum(1, adj.sum(axis=1).A)).tocsr()
    for _ in range(9):
        w = .38*w + .62*(adj @ w)
    best = np.argsort(-w, axis=1)[:, :4]
    values = np.take_along_axis(w, best, axis=1)
    values /= values.sum(axis=1, keepdims=True)
    assert np.isfinite(values).all()
    attrs[3] = best[weld].astype(joints.dtype)
    attrs[4] = values[weld].astype(weights.dtype)


def write_model(path, meta, data, attrs):
    updated = {}
    for i, array in enumerate(attrs):
        acc = meta['accessors'][i]
        acc['count'] = len(array)
        if 'min' in acc:
            acc['min'] = array.min(axis=0).tolist()
            acc['max'] = array.max(axis=0).tolist()
        updated[acc['bufferView']] = array.tobytes()
    binary = bytearray()
    for i, view in enumerate(meta['bufferViews']):
        offset = view.get('byteOffset', 0)
        block = updated.get(i, data[offset:offset+view['byteLength']])
        view.update(byteOffset=len(binary), byteLength=len(block))
        binary.extend(block)
        binary.extend(bytes(-len(binary) % 4))
    meta['buffers'][0]['byteLength'] = len(binary)
    header = json.dumps(meta, separators=(',', ':')).encode()
    header += b' '*(-len(header) % 4)
    path.write_bytes(struct.pack('<4sIII4s', b'glTF', 2, 28+len(header)+len(binary), len(header), b'JSON')
                     + header + struct.pack('<I4s', len(binary), b'BIN\0') + binary)


if __name__ == '__main__':
    for model in ['dragon', 'deepseek', 'claude']:
        path = Path('public/models') / (model+'.glb')
        meta, raw, attrs = read_model(path)
        extras = meta['asset'].setdefault('extras', {})
        if extras.get('separateSleeves'):
            continue
        attrs, arm = separate(model, attrs)
        if model == 'dragon':
            add_cuffs(meta, raw, attrs)
        rebind(meta, attrs, arm)
        extras['separateSleeves'] = True
        write_model(path, meta, raw, attrs)
        print(model, len(attrs[0]), 'vertices')
