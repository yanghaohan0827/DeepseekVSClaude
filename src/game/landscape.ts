import * as T from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { MapId } from './types';
import type { Destructible } from './arena';
import type { Section } from './wallContact';

const TAU = Math.PI * 2;

// 按材质合并零件，每栋只需主体、装饰、灯光三批，保留单独的破坏及遮挡淡出。
class Parts {
  private parts: T.BufferGeometry[] = [];

  add(shape: T.BufferGeometry, color: number, x: number, y: number, z: number, yaw = 0) {
    const g = shape.index ? shape.toNonIndexed() : shape;
    if (yaw) g.rotateY(yaw);
    g.translate(x, y, z);
    const attr = new T.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 3), 3);
    const tint = new T.Color(color);
    for (let i = 0; i < attr.count; i++) attr.setXYZ(i, tint.r, tint.g, tint.b);
    g.setAttribute('color', attr);
    this.parts.push(g);
  }

  box(color: number, x: number, y: number, z: number, w: number, h: number, d: number, yaw = 0) {
    this.add(new T.BoxGeometry(w, h, d), color, x, y, z, yaw);
  }

  drum(color: number, y: number, h: number, r: number, top = r, sides = 12, x = 0, z = 0) {
    this.add(new T.CylinderGeometry(top, r, h, sides), color, x, y + h / 2, z);
  }

  finish() {
    return mergeGeometries(this.parts);
  }

  install(group: T.Group, glow = false) {
    if (!this.parts.length) return;
    const material = glow
      ? new T.MeshBasicMaterial({ vertexColors: true, toneMapped: false })
      : new T.MeshStandardMaterial({ vertexColors: true, roughness: .72 });
    group.add(new T.Mesh(this.finish(), material));
  }
}

// 沿顶点不规则的同一条轮廓生成各层砂岩，山顶、悬崖和岩脚连为一体。
function mesa(parts: Parts, slices: Section[], seed: number, x = 0, z = 0, sides = 13) {
  const colors = [0x994530,0xca6544,0xf89961,0xb24b2f,0xe87847,0xc35533,0xffb879,0xb55c3a,0xea8750,0xffcd8a];
  const height = slices.at(-1)!.top;
  const rim = Array.from({ length: sides }, (_, i) => {
    const angle = TAU*i/sides;
    const ridge = Math.sin(3*angle+seed) * Math.cos(5*angle-seed);
    const r = .86 + .14*ridge;
    return { x: Math.cos(angle)*r, z: Math.sin(angle)*r, ridge };
  });
  const point = (i: number, y: number, width: number) => {
    const v = rim[i%sides];
    const t = Math.max(0, y/height);
    const chip = 1 - .18*t*(.5+.5*Math.sin(seed+i%sides+y*.36));
    const drop = .055*t*(1+v.ridge) * height;
    return [v.x*width*chip, y-drop, v.z*width*chip];
  };
  slices.forEach(({ bottom, top, lower, upper }, k) => {
    const pos: number[] = [], uv: number[] = [];
    for (let i = 0; i < sides; i++) {
      const a = point(i,bottom,lower), b = point(i,top,upper);
      const c = point(i+1,bottom,lower), d = point(i+1,top,upper);
      pos.push(...a,...b,...c, ...c,...b,...d);
      const u = i/sides, v = (i+1)/sides;
      uv.push(u,0,u,1,v,0, v,0,u,1,v,1);
      if (k === slices.length - 1) {
        pos.push(0,top,0, ...d, ...b);
        uv.push(.5,.5,1,0,0,1);
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    g.computeVertexNormals();
    parts.add(g, colors[k % colors.length], x, 0, z);
  });
}

export function makeStructure(group: T.Group, kind: Destructible['kind'], w: number, h: number, id: number) {
  const body = new Parts(), trim = new Parts(), glow = new Parts();
  const sections: Section[] = [];
  const layer = (bottom: number, top: number, lower: number, upper = lower) =>
    sections.push({ bottom, top, lower, upper });
  // 埋入地形，防止斜坡下方出现悬空缝隙。
  const base = -4;
  if (kind === 'building') {
    const neon = [0x52faff, 0xff69be, 0x96adff, 0xffb568][id % 4];
    const steel = id % 2 ? 0x7f78ae : 0x6389ae;
    const split = h * (.56 + (id % 3) * .1);
    trim.box(0x263556, 0, (base+3)/2, 0, w, 3-base, w);
    layer(base, 3.5, .59*w);
    // 玻璃门厅、挑檐和嵌灯
    for (let i = 0; i < 4; i++) {
      const yaw = i * TAU / 4, s = Math.sin(yaw), c = Math.cos(yaw);
      trim.box(0x28558a, s*w*.51, 1.4, c*w*.51, w*.76, 2.8, .08, yaw);
      for (let j = -2; j <= 2; j++) {
        glow.box(j % 2 ? neon : 0xacfaff, s*w*.52 + c*j*w*.16, 1.35, c*w*.52 - s*j*w*.16, .07, 2.55, .08, yaw);
      }
    }
    trim.box(steel, 0, 3, 0, w*1.18, .52, w*1.18);
    glow.box(neon, 0, 3.32, 0, w*1.15, .13, w*1.15);
    for (const [lo, hi, span] of [[3.35, split, w], [split, h, w*(id % 2 ? .69 : .82)]]) {
      const mid = (hi+lo)/2, tall = hi-lo;
      layer(lo, hi+.25, Math.max(span*.56, span*.48+.32));
      const facade = new T.BoxGeometry(span, tall, span);
      const uv = facade.attributes.uv;
      const floors = Math.max(2, Math.round(tall/2.6));
      for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i)*floors/12);
      body.add(facade, 0xffffff, 0, mid, 0);
      for (const sign of [-1,1]) {
        trim.box(steel, sign*span*.5, mid, -.15*span, .43, tall, span*.13);
        trim.box(steel, .15*span, mid, sign*span*.5, span*.13, tall, .43);
      }
      for (const a of [-1, 1]) for (const b of [-1, 1]) {
        trim.box(steel, a*span*.48, mid, b*span*.48, .55, tall, .55);
        glow.box(neon, a*span*.5, mid, b*(span*.48+.29), .12, tall, .06);
      }

      for (let k = 1; k < floors; k++) {
        trim.box(0x39496a, 0, lo+tall*k/floors, 0, span*1.035, .16, span*1.035);
      }
      trim.box(steel, 0, hi, 0, span*1.11, .42, span*1.11);
      glow.box(neon, 0, hi-.32, 0, span*1.09, .19, span*1.09);
    }
    trim.box(0x333758, 0, h+.85, 0, w*.48, 1.6, w*.48);
    layer(h, h+1.7, w*.25);
    if (id % 3 !== 1) {
      trim.drum(steel, h+1.6, 4, .23, .07, 6);
      glow.drum(0xff546d, h+5.5, .32, .14);
      layer(h+1.6, h+5.82, .24);
    }
  } else if (kind === 'prism') {
    const gold = 0xf6ba56, ivory = 0xfff4e2, ink = 0x494484;
    const crystal = id % 2 ? 0x76efff : 0xe39aff;
    const foot = w*.36, capital = h-w*.45;
    for (const [lo, hi, r, rt, color] of [
      [base,.34,.87,.84,0xada4d3], [.34,.65,.84,.75,gold], [.65,foot-.28,.75,.58,ivory],
      [foot-.28,foot,.6,.6,gold], [capital,h-.66,.48,.65,ivory], [h-.66,h-.32,.68,.68,gold],
      [h-.32,h,.65,.61,ink],
    ]) {
      trim.drum(color, lo, hi-lo, r*w, rt*w);
      layer(lo, hi, r*w, rt*w);
    }
    body.drum(0xffffff, foot, capital-foot, w*.435, w*.37);
    layer(foot, capital, w*.51, w*.455);
    for (let i = 0; i < 8; i++) {
      const a = i*TAU/8, x = Math.sin(a), z = Math.cos(a);
      const col = new T.CylinderGeometry(w*.06, w*.065, capital-foot, 8);
      col.rotateX(-Math.atan(.06*w/(capital-foot)));
      trim.add(col, ivory, x*.41*w, (capital+foot)/2, z*.41*w, a);
      trim.drum(gold, capital-.68, .68, w*.075, w*.11, 8, x*.38*w, z*.38*w);
    }
    layer(capital-.68, capital, w*.5);
    glow.drum(0xffecac, foot, .1, w*.53);
    layer(foot, foot+.1, w*.53);
    glow.drum(0xffeda8, .34, .075, w*.84);
    layer(.34,.415,w*.84);
    trim.drum(gold, capital-.23, .23, w*.5);
    for (let j = 0; j < 8; j++) {
      const a = TAU*j/8;
      trim.drum(gold, h-.08, w*.39, w*.076, 0, 6, Math.sin(a)*w*.51, Math.cos(a)*w*.51);
    }
    layer(h,h+w*.39,w*.59,w*.51);
    const tip = new T.OctahedronGeometry(w*.34).scale(1, 2.2, 1);
    trim.add(tip, crystal, 0, h+w*.66, 0, .35);
    const ring = new T.TorusGeometry(w*.52, .105, 6, 36).rotateX(Math.PI/2);
    glow.add(ring, 0xffe4a5, 0, h+w*.56, 0);
    layer(h, h+w*.66, .05, w*.35);
    layer(h+w*.66, h+w*1.41, w*.35, 0);
    layer(h+w*.56-.11, h+w*.56+.11, w*.55);
  } else {
    const r = w * (kind === 'mountain' ? .88 : .67);
    let y = base, width = r;
    const neck = .54 + (id % 4)*.095;
    const shelf = .23 + .09 * (id % 5);
    for (const [level, scale] of [[.08,.99],[shelf-.05,.93],[shelf,.91],[shelf+.04,neck],
      [shelf+.17,neck-.02],[.81,neck-.12],[.85,neck-.06],[.88,neck-.09],[.97,neck-.1],[1,neck-.14]]) {
      layer(y, h*level, width, r*scale);
      y = h*level;
      width = r*scale;
    }
    mesa(body, sections, id, 0, 0, 19);
    // 岩层边缘高低错落，向外突出的岩檐需覆盖下沉的顶点。
    for (const s of sections) {
      if (s.upper > s.lower) {
        s.bottom *= .89;
        s.lower = s.upper;
      }
    }
    // 风化裂隙边的副峰，横向不超出主峰底盘。
    for (let j = 0; j < 3; j++) {
      const a = id * 1.3 + j*2.05;
      const h2 = h * (.17 + .13*((id+j)%4));
      const foot = r*.32;
      mesa(body, [
        { bottom:base, top:h2*.65, lower:foot, upper:foot*.84 },
        { bottom:h2*.65, top:h2*.86, lower:foot*.84, upper:foot*.68 },
        { bottom:h2*.86, top:h2, lower:foot*.68, upper:foot*.56 },
      ], id+j, r*.67*Math.cos(a), r*.67*Math.sin(a), 8);
      layer(base,h2,r);
    }
  }
  trim.install(group);
  glow.install(group, true);
  const radius = Math.max(...sections.map(s => Math.max(s.lower, s.upper)));
  const height = Math.max(...sections.map(s => s.top));
  return { geometry: body.finish(), sections, radius, height };
}

// 远景全部位于可达边界之外，近景只放低矮草叶和贴地碎砾。
export function buildLandscape(group: T.Group, map: MapId, radius: number,
  ground: (x: number, z: number) => number, random: () => number) {
  const solid = new Parts(), lights = new Parts();
  if (map === 'cybercity') {
    // 双层高架，交错楼群
    for (const [distance, y] of [[radius+33, 7], [radius+50, 17]]) {
      solid.add(new T.TorusGeometry(distance, 1.5, 6, 96).rotateX(Math.PI/2), 0x2a3259, 0,y,0);
      lights.add(new T.TorusGeometry(distance-1.5, .22, 5, 96).rotateX(Math.PI/2), 0x6cebff, 0,y,0);
      for (let j = 0; j < 32; j++) {
        const a = TAU*j/32;
        solid.drum(0x263562, -30, y+30, 1.4, 1.4, 6, distance*Math.sin(a), distance*Math.cos(a));
      }
    }
    for (let i = 0; i < 96; i++) {
      const angle = i*TAU/96, d = radius + 36 + random()*105;
      const x = Math.cos(angle)*d, z = Math.sin(angle)*d;
      const w = 7+random()*12, h = 18 + random()**2 * 83;
      const color = [0x4aeaff,0xe479ff,0x97abff,0xff8673][i%4];
      solid.box(i%2 ? 0x192244 : 0x303562, x, h/2-14, z, w, h+28, w);
      solid.box(0x313762, x, h+2, z, w*.7, 5, w*.7);
      lights.box(color, x, h-.5, z, w+.2, .55, w+.2);
      if (i%3) {
        for (let j = h-5; j>0; j-=3+random()*5) {
          lights.box(i%2 ? 0x629add : 0xb28ec7, x, j, z, w+.12, .42, w+.12);
        }
      } else {
        lights.box(color, x+w*.5, h/2, z+w*.5, .58, h, .58);
        solid.drum(0x34295e, h+4, 12, .55, .18, 6, x, z);
        lights.box(0xff5688, x, h+16, z, .8,.8,.8);
      }
    }
  } else if (map === 'sanctuary') {
    const marble = 0xeceaff, gold = 0xffcf76;
    // 环形拱廊，每隔四跨留出通向云海的开口
    const n = 36, d = radius+35, half = d*Math.sin(Math.PI/n);
    for (let i = 0; i < n; i++) {
      const a = TAU*i/n, x = d*Math.sin(a), z = d*Math.cos(a);
      const h = 18 + 4*Math.cos(a*4);
      solid.drum(marble, -35, h+35, 3.6, 2.35, 10, x, z);
      solid.drum(gold, h-1.6, 1.6, 2.5, 3.5, 10, x, z);
      solid.drum(marble, h, half+4, 3.3, 1.1, 8, x, z);
      lights.add(new T.OctahedronGeometry(1.7).scale(1,2,1), 0xffe9a5, x,h+half+5,z);
      if (i%4 === 3) continue;
      const yaw = a+Math.PI/n, h2 = 18 + 4*Math.cos((a+TAU/n)*4);
      const arch = new T.TorusGeometry(half, 1.65, 6, 16, Math.PI);
      arch.rotateZ(Math.atan((h-h2)/(2*half)));
      solid.add(arch, marble, Math.sin(yaw)*d, (h+h2)/2, Math.cos(yaw)*d, yaw);
      lights.add(new T.TorusGeometry(half-1.8, .23, 5, 20, Math.PI), 0xffe0a1,
        Math.sin(yaw)*d, (h+h2)/2, Math.cos(yaw)*d, yaw);
    }
    for (let i = 0; i < 14; i++) {
      const a = TAU*i/14+.13, y = 15+random()*62, x = 175*Math.sin(a), z = 175*Math.cos(a);
      solid.drum(0x7660b0,y-23,23,.1,16,8,x,z);
      solid.drum(marble,y,2,16,16,8,x,z);
      for (let j = -1; j <= 1; j++) {
        const h = j ? 14 : 33;
        solid.drum(marble,y+2,h,3,2.5,8,x+j*8,z);
        solid.drum(gold,y+h+2,10,3,0,8,x+j*8,z);
      }
    }
  } else {
    for (let i = 0; i < 47; i++) {
      const a = TAU*i/47, d = radius + 58 + random()*80;
      const h = 16 + random()**2 * 54, r = 18+random()*22;
      mesa(solid, [
        { bottom:-50, top:h*.38, lower:r, upper:r*.88 },
        { bottom:h*.38, top:h*.84, lower:r*.88, upper:r*.7 },
        { bottom:h*.84, top:h, lower:r*.7, upper:r*.74 },
      ], i, Math.cos(a)*d, Math.sin(a)*d, 10);
    }
    // 石拱遗址
    for (let i = 0; i < 8; i++) {
      const a = TAU*i/8+.21, d = radius+29;
      const x = d*Math.sin(a), z = d*Math.cos(a), h = 14+random()*18;
      for (const side of [-1,1]) {
        const px = x+side*12*Math.cos(a), pz = z-side*12*Math.sin(a);
        solid.drum(0xc07c56,-12,h+12,6,3.5,7,px,pz);
        solid.drum(0xf4ad6e,h-2,2,4,5,7,px,pz);
      }
      solid.box(0xe59763,x,h+1.5,z,35,3,8,a);
      solid.box(0xffbf7d,x,h+3.5,z,37,1,9,a);
    }
    for (let i = 0; i < 230; i++) {
      const a = random()*TAU, d = 10+random()*(radius-14);
      const x = d*Math.sin(a), z = d*Math.cos(a), y = ground(x,z);
      const r = .07+random()*.27;
      solid.add(new T.DodecahedronGeometry(r).scale(1.6,.6,1), i%2 ? 0xe3965f : 0xac6140, x,y,z,a);
      for (let j = -1; j <= 1; j++) {
        const blade = new T.ConeGeometry(.085, .4+random()*.38, 3).rotateZ(j*.58);
        solid.add(blade, j ? 0xb69d4b : 0xf0c959, x+j*.13,y+.16,z+.26);
      }
    }
  }
  solid.install(group);
  lights.install(group,true);
}
