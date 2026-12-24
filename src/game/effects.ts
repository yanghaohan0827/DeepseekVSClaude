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
}

interface BurstEffect {
  mesh: THREE.Object3D;
  life: number;
  maxLife: number;
  type: 'ring' | 'spark' | 'afterimage' | 'rock' | 'flash' | 'dome' | 'pillar';
  vel?: THREE.Vector3;
  growSpeed?: number;
  rotSpeed?: THREE.Vector3;
  material?: THREE.Material;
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
      if (p.life <= 0) {
        this.removeProjectile(i);
      }
    }

    // 更新光束 shader 时间
    for (const b of this.beams) {
      b.coreMat.uniforms.uTime.value = elapsed;
      b.outerMat.uniforms.uTime.value = elapsed;
      b.hitCooldown = Math.max(0, b.hitCooldown - dt);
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
      }
    }

    // 绘制 2D 动漫速度线
    this.renderSpeedLines(dt);
  }

  private renderSpeedLines(dt: number): void {
    const w = this.fxCanvas.clientWidth;
    const h = this.fxCanvas.clientHeight;
    this.fxCtx.clearRect(0, 0, w, h);

    if (this.speedLinesAlpha <= 0.02) {
      this.speedLinesAlpha = 0;
      return;
    }

    const ctx = this.fxCtx;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const maxR = Math.hypot(cx, cy) * 1.1;
    const count = 44;

    ctx.save();
    ctx.globalAlpha = Math.min(0.85, this.speedLinesAlpha);
    ctx.strokeStyle = this.speedLineColor;
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const inner = maxR * (0.48 + Math.random() * 0.28);
      const outer = maxR * (0.95 + Math.random() * 0.25);
      ctx.lineWidth = 1.2 + Math.random() * 3.8;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * inner, cy + Math.sin(ang) * inner);
      ctx.lineTo(cx + Math.cos(ang) * outer, cy + Math.sin(ang) * outer);
      ctx.stroke();
    }
    ctx.restore();

    this.speedLinesAlpha = Math.max(0, this.speedLinesAlpha - dt * 2.8);
  }
}
