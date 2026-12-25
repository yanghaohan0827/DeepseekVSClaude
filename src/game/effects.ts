import * as THREE from 'three';
import { createBeamMaterial } from './shaders';
import type { FighterId } from './types';

export interface Projectile {
  mesh: THREE.Group;
  owner: FighterId;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  speed: number;
  life: number;
  damage: number;
  radius: number;
  color: string;
  homingDegPerSec: number;
  pierce: boolean;
  causesHitstun: boolean;
  perceptionDeflectable: boolean;
  isEnergyBall: boolean;
  clashPower: number;
  guardable: boolean;
  chipRatio: number;
  isSkill: boolean;
  blastLevel: number; // 对消等级：1普通气弹 2蓄力强弹 3技能气弹 5巨型能量球
  deflected?: boolean;
  reflectCount?: number;
  aiSeen?: boolean;
}

interface BurstEffect {
  mesh: THREE.Object3D;
  life: number;
  maxLife: number;
  type: 'ring' | 'spark' | 'afterimage' | 'rock' | 'flash' | 'dome' | 'pillar' | 'glass' | 'distill';
  vel?: THREE.Vector3;
  growSpeed?: number;
  rotSpeed?: THREE.Vector3;
  material?: THREE.Material;
  startPos?: THREE.Vector3;
  endPos?: THREE.Vector3;
  arcOffset?: THREE.Vector3;
}

export interface ActiveBeam {
  owner: FighterId;
  group: THREE.Group;
  coreMat: THREE.ShaderMaterial;
  outerMat: THREE.ShaderMaterial;
  headMesh: THREE.Mesh;
  origin: THREE.Vector3;
  dir: THREE.Vector3;
  length: number;
  maxLength: number;
  width: number;
  life: number;
  damagePerSec: number;
  isUlt: boolean;
  hitCooldown: number;
  color: string;
  clashPower: number;
  mashEfficiency: number;
  isSubBeam: boolean;
  finisherFired: boolean;
}

/**
 * 3D 战斗特效 + 2D Canvas 速度线叠加引擎
 */
export class EffectsManager {
  public readonly group = new THREE.Group();
  public projectiles: Projectile[] = [];
  public beams: ActiveBeam[] = [];
  private bursts: BurstEffect[] = [];

  private fxCanvas: HTMLCanvasElement;
  private fxCtx: CanvasRenderingContext2D;
  private speedLinesAlpha = 0;
  private speedLineColor = '#ffffff';
  private glassCrackTimer = 0;
  private glassCrackMax = 0.65;
  private glassCrackSeed = 1;
  private glassCrackColor = '#d8f6ff';
  private clashOrb: THREE.Group | null = null;

  constructor(fxCanvas: HTMLCanvasElement) {
    this.fxCanvas = fxCanvas;
    this.fxCtx = fxCanvas.getContext('2d')!;
  }

  public resize(width: number, height: number): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.fxCanvas.width = Math.floor(width * dpr);
    this.fxCanvas.height = Math.floor(height * dpr);
    this.fxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  public clearAll(): void {
    for (const p of this.projectiles) this.group.remove(p.mesh);
    this.projectiles = [];
    for (const b of this.beams) this.group.remove(b.group);
    this.beams = [];
    for (const fx of this.bursts) this.group.remove(fx.mesh);
    this.bursts = [];
    if (this.clashOrb) {
      this.group.remove(this.clashOrb);
      this.clashOrb = null;
    }
    this.speedLinesAlpha = 0;
    this.glassCrackTimer = 0;
  }

  public setSpeedLines(intensity: number, color = '#ffffff'): void {
    this.speedLinesAlpha = Math.max(this.speedLinesAlpha, intensity);
    this.speedLineColor = color;
  }

  public spawnKiBlast(
    owner: FighterId,
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    colorHex: string,
    coreHex: string,
    damage = 24,
    opts?: {
      speed?: number;
      radius?: number;
      life?: number;
      homingDegPerSec?: number;
      pierce?: boolean;
      causesHitstun?: boolean;
      perceptionDeflectable?: boolean;
      isEnergyBall?: boolean;
      clashPower?: number;
      guardable?: boolean;
      chipRatio?: number;
      isSkill?: boolean;
    }
  ): Projectile {
    const rad = opts?.radius ?? 0.65;
    const speed = opts?.speed ?? 42;
    const isBall = opts?.isEnergyBall ?? false;
    const g = new THREE.Group();
    const core = new THREE.Mesh(
      new THREE.SphereGeometry(isBall ? rad * 0.62 : Math.max(0.24, rad * 0.45), isBall ? 24 : 12, isBall ? 18 : 10),
      new THREE.MeshBasicMaterial({ color: coreHex })
    );
    const outer = new THREE.Mesh(
      new THREE.SphereGeometry(isBall ? rad : Math.max(0.42, rad * 0.72), isBall ? 24 : 12, isBall ? 18 : 10),
      new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: isBall ? 0.55 : 0.65,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    g.add(core, outer);
    if (isBall) {
      for (let i = 0; i < 3; i++) {
        const orbit = new THREE.Mesh(
          new THREE.TorusGeometry(rad * (1.12 + i * 0.14), 0.08, 8, 40),
          new THREE.MeshBasicMaterial({
            color: i % 2 === 0 ? coreHex : colorHex,
            transparent: true,
            opacity: 0.85,
            blending: THREE.AdditiveBlending,
            depthWrite: false,
          })
        );
        orbit.rotation.set(i * 0.8, i * 1.1, 0);
        g.add(orbit);
      }
    } else if (opts?.isSkill) {
      // 不可弹反技能气弹专属辨识外观：高亮脉冲外环 + 锥形拖尾（一眼区分普通可反弹气弹！）
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(rad * 1.05, Math.max(0.06, rad * 0.11), 8, 24),
        new THREE.MeshBasicMaterial({
          color: '#ffdf6b',
          transparent: true,
          opacity: 0.9,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      ring.name = 'skillRing';
      g.add(ring);
      const tailGeo = new THREE.ConeGeometry(Math.max(0.2, rad * 0.52), Math.max(1.8, rad * 3.0), 10);
      tailGeo.rotateX(-Math.PI / 2); // 尖端朝 -Z（尾迹），底端贴气弹中心
      tailGeo.translate(0, 0, -Math.max(0.9, rad * 1.5));
      const tail = new THREE.Mesh(
        tailGeo,
        new THREE.MeshBasicMaterial({
          color: colorHex,
          transparent: true,
          opacity: 0.52,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      tail.name = 'skillTail';
      g.add(tail);
    }
    g.position.copy(origin);
    this.group.add(g);

    const proj: Projectile = {
      mesh: g,
      owner,
      pos: origin.clone(),
      vel: dir.clone().normalize().multiplyScalar(speed),
      speed,
      life: opts?.life ?? 2.4,
      damage,
      radius: rad,
      color: colorHex,
      homingDegPerSec: opts?.homingDegPerSec ?? 0,
      pierce: opts?.pierce ?? false,
      causesHitstun: opts?.causesHitstun ?? false,
      perceptionDeflectable: opts?.perceptionDeflectable ?? true,
      isEnergyBall: isBall,
      clashPower: opts?.clashPower ?? 1.0,
      guardable: opts?.guardable ?? true,
      chipRatio: opts?.chipRatio ?? 0.25,
      isSkill: opts?.isSkill ?? false,
      blastLevel: isBall ? 5 : opts?.isSkill ? 3 : opts?.causesHitstun ? 2 : 1,
    };
    this.projectiles.push(proj);
    return proj;
  }

  public spawnDomeBurst(pos: THREE.Vector3, maxRadius: number, colorHex: string, life = 0.45): void {
    const geo = new THREE.SphereGeometry(1, 20, 14);
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(pos);
    this.group.add(mesh);
    this.bursts.push({
      mesh,
      life,
      maxLife: life,
      type: 'dome',
      growSpeed: maxRadius / Math.max(0.05, life),
      material: mat,
    });
  }

  public spawnLightPillar(pos: THREE.Vector3, radius: number, colorHex: string, coreHex: string, life = 0.55): void {
    const g = new THREE.Group();
    const h = 42;
    const outerMat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const coreMat = new THREE.MeshBasicMaterial({
      color: coreHex,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const outer = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius * 1.1, h, 18, 1, true), outerMat);
    outer.position.y = h * 0.5;
    const core = new THREE.Mesh(new THREE.CylinderGeometry(radius * 0.45, radius * 0.5, h, 12, 1, true), coreMat);
    core.position.y = h * 0.5;
    g.add(outer, core);
    g.position.set(pos.x, 0, pos.z);
    this.group.add(g);
    this.bursts.push({ mesh: g, life, maxLife: life, type: 'pillar', material: outerMat });
  }

  /** 破防专用：3D 冰晶玻璃碎片炸裂 + 2D 全屏蛛网裂纹闪影 */
  public spawnGlassShatter(pos: THREE.Vector3, colorHex = '#d8f6ff'): void {
    // 1) 2D 屏幕玻璃裂纹闪影
    this.glassCrackTimer = this.glassCrackMax;
    this.glassCrackSeed = Math.floor(Math.random() * 10000);
    this.glassCrackColor = colorHex;

    // 2) 3D 护盾碎裂闪环 + 28 块尖锐菱形半透明玻璃片
    this.spawnShockwaveRing(pos, '#ffffff', 0.4, 34, 0.32, true);
    this.spawnShockwaveRing(pos, colorHex, 0.7, 28, 0.42, true);

    const shardCount = 28;
    for (let i = 0; i < shardCount; i++) {
      const geo = new THREE.OctahedronGeometry(0.24 + Math.random() * 0.28, 0);
      geo.scale(0.18 + Math.random() * 0.28, 1.15 + Math.random() * 0.9, 0.55 + Math.random() * 0.5);
      const mat = new THREE.MeshBasicMaterial({
        color: i % 3 === 0 ? '#ffffff' : i % 3 === 1 ? colorHex : '#88e6ff',
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(pos).add(
        new THREE.Vector3((Math.random() - 0.5) * 0.9, (Math.random() - 0.5) * 1.1, (Math.random() - 0.5) * 0.9)
      );
      const dir = new THREE.Vector3(
        Math.random() - 0.5,
        (Math.random() - 0.25) * 1.1,
        Math.random() - 0.5
      ).normalize();
      mesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
      this.group.add(mesh);

      const life = 0.55 + Math.random() * 0.35;
      this.bursts.push({
        mesh,
        life,
        maxLife: life,
        type: 'glass',
        vel: dir.multiplyScalar(9 + Math.random() * 14),
        rotSpeed: new THREE.Vector3(
          (Math.random() - 0.5) * 18,
          (Math.random() - 0.5) * 18,
          (Math.random() - 0.5) * 18
        ),
        material: mat,
      });
    }
  }

  /** 气功弹拍飞 / 极限反弹专用闪光特效 */
  public spawnDeflectSpark(pos: THREE.Vector3, colorHex: string, perfect: boolean): void {
    this.spawnShockwaveRing(pos, perfect ? '#ffffff' : colorHex, 0.35, perfect ? 32 : 20, perfect ? 0.32 : 0.22, true);
    this.spawnHitSpark(pos, perfect ? '#fff7c4' : colorHex, perfect);
    if (perfect) {
      this.setSpeedLines(0.75, '#ffffff');
    }
  }

  /** 蒸馏吸取流光粒子：从被抓者胸口沿螺旋弧线抽向抓取者掌心/胸口 */
  public spawnDistillStream(from: THREE.Vector3, to: THREE.Vector3, colorHex: string, coreHex: string): void {
    const count = 2;
    for (let i = 0; i < count; i++) {
      const geo = new THREE.SphereGeometry(i === 0 ? 0.14 : 0.09, 8, 8);
      const mat = new THREE.MeshBasicMaterial({
        color: i === 0 ? colorHex : coreHex,
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      const jitter = new THREE.Vector3(
        (Math.random() - 0.5) * 0.6,
        (Math.random() - 0.5) * 0.5,
        (Math.random() - 0.5) * 0.6
      );
      const startPos = from.clone().add(jitter);
      const endPos = to.clone();
      const arcOffset = new THREE.Vector3(
        (Math.random() - 0.5) * 1.4,
        0.35 + Math.random() * 0.85,
        (Math.random() - 0.5) * 1.4
      );
      mesh.position.copy(startPos);
      this.group.add(mesh);
      const life = 0.24 + Math.random() * 0.1;
      this.bursts.push({
        mesh,
        life,
        maxLife: life,
        type: 'distill',
        material: mat,
        startPos,
        endPos,
        arcOffset,
      });
    }
  }

  public spawnShockwaveRing(pos: THREE.Vector3, colorHex: string, initialRadius = 0.6, growSpeed = 22, life = 0.35, vertical = false): void {
    const geo = new THREE.RingGeometry(initialRadius, initialRadius + 0.38, 36);
    if (!vertical) geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(pos);
    this.group.add(mesh);
    this.bursts.push({ mesh, life, maxLife: life, type: 'ring', growSpeed, material: mat });
  }

  public spawnHitSpark(pos: THREE.Vector3, colorHex: string, heavy = false): void {
    const count = heavy ? 12 : 7;
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? '#fffbe0' : colorHex,
        transparent: true,
        opacity: 1,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const len = heavy ? 1.8 : 1.05;
      const geo = new THREE.ConeGeometry(heavy ? 0.14 : 0.08, len, 5);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(pos);
      const dir = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      this.group.add(mesh);
      this.bursts.push({
        mesh,
        life: heavy ? 0.34 : 0.2,
        maxLife: heavy ? 0.34 : 0.2,
        type: 'spark',
        vel: dir.multiplyScalar(heavy ? 18 + Math.random() * 12 : 10 + Math.random() * 8),
        material: mat,
      });
    }

    // 十字闪星
    const flashMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const flash = new THREE.Mesh(new THREE.OctahedronGeometry(heavy ? 1.1 : 0.55, 0), flashMat);
    flash.position.copy(pos);
    this.group.add(flash);
    this.bursts.push({ mesh: flash, life: 0.14, maxLife: 0.14, type: 'flash', growSpeed: heavy ? 16 : 9, material: flashMat });
  }

  public spawnAfterimage(
    geometry: THREE.BufferGeometry,
    pos: THREE.Vector3,
    rotY: number,
    colorHex: string,
    life = 0.28
  ): void {
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.58,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geometry, mat);
    mesh.position.copy(pos);
    mesh.rotation.y = rotY;
    this.group.add(mesh);
    this.bursts.push({ mesh, life, maxLife: life, type: 'afterimage', material: mat });
  }

  public spawnChargeRock(origin: THREE.Vector3): void {
    const geo = new THREE.DodecahedronGeometry(0.14 + Math.random() * 0.18, 0);
    const mat = new THREE.MeshToonMaterial({ color: 0xa28364 });
    const mesh = new THREE.Mesh(geo, mat);
    const angle = Math.random() * Math.PI * 2;
    const dist = 0.9 + Math.random() * 2.2;
    mesh.position.set(origin.x + Math.cos(angle) * dist, Math.max(0.1, origin.y - 0.1), origin.z + Math.sin(angle) * dist);
    this.group.add(mesh);
    this.bursts.push({
      mesh,
      life: 0.65 + Math.random() * 0.35,
      maxLife: 0.9,
      type: 'rock',
      vel: new THREE.Vector3((Math.random() - 0.5) * 1.4, 4.5 + Math.random() * 5.0, (Math.random() - 0.5) * 1.4),
      rotSpeed: new THREE.Vector3(Math.random() * 6, Math.random() * 6, Math.random() * 6),
    });
  }

  public spawnBeam(
    owner: FighterId,
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    coreHex: string,
    outerHex: string,
    isUlt: boolean,
    opts?: {
      width?: number;
      damagePerSec?: number;
      clashPower?: number;
      mashEfficiency?: number;
      isSubBeam?: boolean;
      life?: number;
    }
  ): ActiveBeam {
    const g = new THREE.Group();
    const width = opts?.width ?? (isUlt ? 1.85 : 1.05);
    const coreMat = createBeamMaterial('#ffffff', coreHex);
    const outerMat = createBeamMaterial(coreHex, outerHex);

    // 柱体沿 +Y 朝向，单位长度方便缩放
    const outerGeo = new THREE.CylinderGeometry(width, width * 0.9, 1, 20, 1, true);
    outerGeo.translate(0, 0.5, 0);
    const coreGeo = new THREE.CylinderGeometry(width * 0.58, width * 0.52, 1, 16, 1, true);
    coreGeo.translate(0, 0.5, 0);

    const outerMesh = new THREE.Mesh(outerGeo, outerMat);
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    g.add(outerMesh, coreMesh);

    const headMesh = new THREE.Mesh(
      new THREE.SphereGeometry(width * 1.35, 16, 12),
      new THREE.MeshBasicMaterial({
        color: '#ffffff',
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    g.add(headMesh);

    // 发射口光环
    const muzzleRing = new THREE.Mesh(
      new THREE.RingGeometry(width * 0.9, width * 1.9, 28),
      new THREE.MeshBasicMaterial({
        color: outerHex,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
    muzzleRing.rotation.x = Math.PI / 2;
    g.add(muzzleRing);

    this.group.add(g);

    const beam: ActiveBeam = {
      owner,
      group: g,
      coreMat,
      outerMat,
      headMesh,
      origin: origin.clone(),
      dir: dir.clone().normalize(),
      length: 2.0,
      maxLength: 56,
      width,
      life: opts?.life ?? (isUlt ? 2.15 : 1.45),
      damagePerSec: opts?.damagePerSec ?? (isUlt ? 185 : 135),
      isUlt,
      hitCooldown: 0,
      color: outerHex,
      clashPower: opts?.clashPower ?? 1.0,
      mashEfficiency: opts?.mashEfficiency ?? 1.0,
      isSubBeam: opts?.isSubBeam ?? false,
      finisherFired: false,
    };
    this.updateBeamTransform(beam);
    this.beams.push(beam);
    return beam;
  }

  public updateBeamTransform(beam: ActiveBeam): void {
    beam.group.position.copy(beam.origin);
    beam.group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), beam.dir);
    beam.group.scale.set(1, beam.length, 1);
    // 反向缩放头部球避免被拉成椭圆
    beam.headMesh.scale.set(1, 1 / Math.max(beam.length, 1), 1);
    beam.headMesh.position.set(0, 1, 0);
  }

  public updateClashOrb(active: boolean, pos: THREE.Vector3, playerColor: string, enemyColor: string, elapsed: number): void {
    if (!active) {
      if (this.clashOrb) {
        this.group.remove(this.clashOrb);
        this.clashOrb = null;
      }
      return;
    }
    if (!this.clashOrb) {
      const g = new THREE.Group();
      const core = new THREE.Mesh(
        new THREE.SphereGeometry(2.0, 24, 18),
        new THREE.MeshBasicMaterial({ color: '#ffffff' })
      );
      const aura1 = new THREE.Mesh(
        new THREE.SphereGeometry(2.9, 20, 16),
        new THREE.MeshBasicMaterial({
          color: playerColor,
          transparent: true,
          opacity: 0.52,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      const aura2 = new THREE.Mesh(
        new THREE.SphereGeometry(3.4, 20, 16),
        new THREE.MeshBasicMaterial({
          color: enemyColor,
          transparent: true,
          opacity: 0.42,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      g.add(core, aura1, aura2);
      this.clashOrb = g;
      this.group.add(g);
    }
    this.clashOrb.position.copy(pos);
    const pulse = 1.0 + Math.sin(elapsed * 42) * 0.18;
    this.clashOrb.scale.setScalar(pulse);
    this.clashOrb.rotation.y += 0.25;
  }

  public removeBeam(beam: ActiveBeam): void {
    this.group.remove(beam.group);
    this.beams = this.beams.filter((b) => b !== beam);
  }

  public removeProjectile(index: number): void {
    const p = this.projectiles[index];
    this.group.remove(p.mesh);
    this.projectiles.splice(index, 1);
  }

  public update(dt: number, elapsed: number): void {
    // 更新射弹
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.life -= dt;
      p.pos.addScaledVector(p.vel, dt);
      p.mesh.position.copy(p.pos);
      if (p.isSkill && !p.isEnergyBall && p.vel.lengthSq() > 0.1) {
        p.mesh.lookAt(p.pos.x + p.vel.x, p.pos.y + p.vel.y, p.pos.z + p.vel.z);
        const ring = p.mesh.getObjectByName('skillRing');
        if (ring) ring.rotation.z += dt * 9.5;
      }
      if (p.life <= 0) {
        this.removeProjectile(i);
      }
    }

    // 更新光束 shader 时间与剩余时长（到期强制清理，绝不异常留存！）
    for (let i = this.beams.length - 1; i >= 0; i--) {
      const b = this.beams[i];
      b.coreMat.uniforms.uTime.value = elapsed;
      b.outerMat.uniforms.uTime.value = elapsed;
      b.hitCooldown = Math.max(0, b.hitCooldown - dt);
      b.life -= dt;
      if (b.life <= 0) {
        this.removeBeam(b);
      }
    }

    // 更新瞬时爆发特效
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const fx = this.bursts[i];
      fx.life -= dt;
      if (fx.life <= 0) {
        this.group.remove(fx.mesh);
        this.bursts.splice(i, 1);
        continue;
      }
      const t = fx.life / fx.maxLife;
      if (fx.type === 'ring' || fx.type === 'flash') {
        const s = 1 + (fx.growSpeed || 12) * (fx.maxLife - fx.life);
        fx.mesh.scale.setScalar(fx.type === 'ring' ? s * 0.45 + 0.6 : s * 0.28 + 0.4);
        if (fx.material && 'opacity' in fx.material) {
          (fx.material as THREE.MeshBasicMaterial).opacity = t * 0.92;
        }
      } else if (fx.type === 'spark') {
        if (fx.vel) fx.mesh.position.addScaledVector(fx.vel, dt);
        fx.mesh.scale.set(1, t, 1);
        if (fx.material && 'opacity' in fx.material) {
          (fx.material as THREE.MeshBasicMaterial).opacity = t;
        }
      } else if (fx.type === 'afterimage') {
        if (fx.material && 'opacity' in fx.material) {
          (fx.material as THREE.MeshBasicMaterial).opacity = t * 0.52;
        }
      } else if (fx.type === 'dome') {
        const s = 0.5 + (fx.growSpeed || 14) * (fx.maxLife - fx.life);
        fx.mesh.scale.setScalar(s);
        if (fx.material && 'opacity' in fx.material) {
          (fx.material as THREE.MeshBasicMaterial).opacity = t * 0.65;
        }
      } else if (fx.type === 'pillar') {
        fx.mesh.scale.set(0.65 + 0.45 * Math.sin(t * Math.PI), 1, 0.65 + 0.45 * Math.sin(t * Math.PI));
        if (fx.material && 'opacity' in fx.material) {
          (fx.material as THREE.MeshBasicMaterial).opacity = t * 0.85;
        }
      } else if (fx.type === 'rock') {
        if (fx.vel) fx.mesh.position.addScaledVector(fx.vel, dt);
        if (fx.rotSpeed) {
          fx.mesh.rotation.x += fx.rotSpeed.x * dt;
          fx.mesh.rotation.y += fx.rotSpeed.y * dt;
        }
      } else if (fx.type === 'glass') {
        if (fx.vel) {
          fx.vel.y -= 18 * dt;
          fx.mesh.position.addScaledVector(fx.vel, dt);
        }
        if (fx.rotSpeed) {
          fx.mesh.rotation.x += fx.rotSpeed.x * dt;
          fx.mesh.rotation.y += fx.rotSpeed.y * dt;
          fx.mesh.rotation.z += fx.rotSpeed.z * dt;
        }
        if (fx.material && 'opacity' in fx.material) {
          (fx.material as THREE.MeshBasicMaterial).opacity = t * 0.95;
        }
      } else if (fx.type === 'distill' && fx.startPos && fx.endPos && fx.arcOffset) {
        const p = 1 - t;
        const arc = Math.sin(p * Math.PI);
        fx.mesh.position.lerpVectors(fx.startPos, fx.endPos, p);
        fx.mesh.position.addScaledVector(fx.arcOffset, arc);
        fx.mesh.scale.setScalar(0.6 + arc * 0.9);
        if (fx.material && 'opacity' in fx.material) {
          (fx.material as THREE.MeshBasicMaterial).opacity = Math.min(1, t * 1.4);
        }
      }
    }

    // 绘制 2D 动漫速度线与破防玻璃裂纹
    this.renderSpeedLines(dt);
  }

  private speedLineSeed = 0;

  private renderSpeedLines(dt: number): void {
    const w = this.fxCanvas.clientWidth;
    const h = this.fxCanvas.clientHeight;
    this.fxCtx.clearRect(0, 0, w, h);

    const ctx = this.fxCtx;
    if (this.speedLinesAlpha > 0.02) {
      const cx = w * 0.5;
      const cy = h * 0.5;
      const maxR = Math.hypot(cx, cy) * 1.1;
      const count = 42;
      // 仅按 ~18Hz 慢步进种子，消除每帧乱跳高频闪噪！
      this.speedLineSeed += dt * 18;
      const basePhase = Math.floor(this.speedLineSeed) * 0.618;

      ctx.save();
      ctx.globalAlpha = Math.min(0.85, this.speedLinesAlpha);
      ctx.strokeStyle = this.speedLineColor;
      for (let i = 0; i < count; i++) {
        const hash = Math.sin((i + 1) * 12.9898 + basePhase * 78.233) * 43758.5453;
        const frac = hash - Math.floor(hash);
        const hash2 = Math.sin((i + 7) * 93.989 + basePhase * 19.13) * 21343.13;
        const frac2 = hash2 - Math.floor(hash2);
        const ang = (i / count) * Math.PI * 2 + (frac - 0.5) * 0.14;
        const inner = maxR * (0.5 + frac2 * 0.24);
        const outer = maxR * (0.98 + frac * 0.22);
        ctx.lineWidth = 1.2 + frac2 * 3.4;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(ang) * inner, cy + Math.sin(ang) * inner);
        ctx.lineTo(cx + Math.cos(ang) * outer, cy + Math.sin(ang) * outer);
        ctx.stroke();
      }
      ctx.restore();
      this.speedLinesAlpha = Math.max(0, this.speedLinesAlpha - dt * 2.8);
    } else {
      this.speedLinesAlpha = 0;
    }

    // 绘制破防放射性蛛网玻璃裂纹
    if (this.glassCrackTimer > 0) {
      const t = this.glassCrackTimer / this.glassCrackMax;
      const cx = w * 0.5;
      const cy = h * 0.48;
      const maxR = Math.hypot(cx, cy) * 0.92;
      let s = this.glassCrackSeed;
      const rand = () => {
        s = (s * 16807) % 2147483647;
        return (s - 1) / 2147483646;
      };

      ctx.save();
      ctx.globalAlpha = Math.min(0.95, t * 1.35);
      // 柔和裂纹闪白边
      ctx.shadowColor = this.glassCrackColor;
      ctx.shadowBlur = 12;
      ctx.strokeStyle = '#ffffff';
      ctx.lineCap = 'round';

      const rays = 14;
      const rings = 3;
      const rayPoints: Array<Array<{ x: number; y: number }>> = [];
      for (let i = 0; i < rays; i++) {
        const baseAng = (i / rays) * Math.PI * 2 + (rand() - 0.5) * 0.25;
        const pts: Array<{ x: number; y: number }> = [{ x: cx, y: cy }];
        ctx.lineWidth = i % 2 === 0 ? 3.2 : 1.8;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        for (let seg = 1; seg <= 4; seg++) {
          const r = maxR * (seg / 4) * (0.72 + rand() * 0.35);
          const a = baseAng + (rand() - 0.5) * 0.16;
          const px = cx + Math.cos(a) * r;
          const py = cy + Math.sin(a) * r;
          pts.push({ x: px, y: py });
          ctx.lineTo(px, py);
        }
        rayPoints.push(pts);
        ctx.stroke();
      }

      // 横向连接形成蛛网碎裂环
      ctx.lineWidth = 1.6;
      for (let ring = 1; ring <= rings; ring++) {
        ctx.beginPath();
        for (let i = 0; i < rays; i++) {
          const p1 = rayPoints[i][ring];
          const p2 = rayPoints[(i + 1) % rays][ring];
          ctx.moveTo(p1.x, p1.y);
          ctx.lineTo(p2.x, p2.y);
        }
        ctx.stroke();
      }
      ctx.restore();
      this.glassCrackTimer = Math.max(0, this.glassCrackTimer - dt);
    }
  }
}
