import type { Vector3 } from 'three';
import type { Destructible } from './arena';

// 同一建筑的截面同心。方形记录半边长，圆形记录外接半径。
export interface Section {
  bottom: number;
  top: number;
  lower: number;
  upper: number;
}

function extentAt(s: Section, y: number) {
  const t = Math.max(0, Math.min(1, (y - s.bottom) / (s.top - s.bottom)));
  return s.lower + (s.upper - s.lower) * t;
}

/** 角色脚到头的整个高度区间都要与墙体分离。返回最短推出方向与距离。 */
export function wallContact(b: Destructible, p: Vector3, padding: number, below = 0, above = 0) {
  if (b.state === 'destroyed' || b.state === 'falling') return null;
  const low = p.y - b.pos.y - below, high = p.y - b.pos.y + above;
  const dx = p.x - b.pos.x, dz = p.z - b.pos.z;
  if (low > b.height || Math.abs(dx) > b.visualRadius + padding || Math.abs(dz) > b.visualRadius + padding) return null;
  let size = 0;
  for (const s of b.sections) {
    if (s.bottom > high || s.top < low) continue;
    size = Math.max(size, extentAt(s, s.upper > s.lower ? high : low));
  }
  if (!size) return null;

  let x = dx, z = dz;
  if (b.kind === 'building') {
    // 圆与矩形的最近点。若瞬移到内部，选最近的面，中心重合也能脱离。
    const ax = Math.abs(dx), az = Math.abs(dz);
    if (ax <= size && az <= size) {
      return ax >= az
        ? { nx: dx < 0 ? -1 : 1, nz: 0, depth: size - ax + padding }
        : { nx: 0, nz: dz < 0 ? -1 : 1, depth: size - az + padding };
    }
    x -= Math.max(-size, Math.min(size, dx));
    z -= Math.max(-size, Math.min(size, dz));
  } else {
    padding += size;
  }
  const d = Math.hypot(x, z);
  if (d >= padding - 1e-6) return null;
  return d > 0 ? { nx: x / d, nz: z / d, depth: padding - d } : { nx: 1, nz: 0, depth: padding };
}
