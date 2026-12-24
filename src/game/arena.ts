import * as THREE from 'three';
import { createSkyDomeMaterial } from './shaders';

export interface ArenaHandles {
  group: THREE.Group;
  skyMat: THREE.ShaderMaterial;
  radius: number;
  update(dt: number, elapsed: number, darken: number, tintHex: string): void;
}

/**
 * 打造《龙珠 Z：电光火石 3》经典浮空荒原武道台：
 * - 中央石质大擂台（带同心能量纹路与星芒/波纹刻线）
 * - 环形外围浮空岩柱（参考那美克星/荒原岩石柱群，有层次感）
 * - 飘浮云环与上升能量光屑
 */
export function buildArena(): ArenaHandles {
  const group = new THREE.Group();
  const radius = 34;

  // 天空穹顶
  const skyGeo = new THREE.SphereGeometry(260, 32, 24);
  const skyMat = createSkyDomeMaterial();
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  group.add(skyMesh);

  // 程序化擂台石板纹理（Canvas 生成，免外部图片）
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(256, 256, 20, 256, 256, 256);
  grad.addColorStop(0, '#ead8b8');
  grad.addColorStop(0.55, '#cbb18a');
  grad.addColorStop(0.88, '#9f8261');
  grad.addColorStop(1, '#6f543d');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  // 网格石砖线
  ctx.strokeStyle = 'rgba(72, 48, 30, 0.34)';
  ctx.lineWidth = 3;
  for (let i = 0; i <= 512; i += 64) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(512, i);
    ctx.stroke();
  }

  // 同心武道纹章
  ctx.strokeStyle = 'rgba(255, 246, 215, 0.55)';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(256, 256, 108, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255, 210, 110, 0.72)';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(256, 256, 224, 0, Math.PI * 2);
  ctx.stroke();
  // 中央十字与斜线
  ctx.strokeStyle = 'rgba(92, 62, 38, 0.25)';
  ctx.lineWidth = 5;
  for (let a = 0; a < 8; a++) {
    const ang = (a * Math.PI) / 4;
    ctx.beginPath();
    ctx.moveTo(256 + Math.cos(ang) * 32, 256 + Math.sin(ang) * 32);
    ctx.lineTo(256 + Math.cos(ang) * 220, 256 + Math.sin(ang) * 220);
    ctx.stroke();
  }

  const floorTex = new THREE.CanvasTexture(canvas);
  floorTex.colorSpace = THREE.SRGBColorSpace;
  floorTex.anisotropy = 4;

  // 中央主擂台
  const mainGeo = new THREE.CylinderGeometry(radius, radius * 0.92, 4.5, 48);
  const mainMat = new THREE.MeshToonMaterial({
    color: 0xffffff,
    map: floorTex,
  });
  const mainPlatform = new THREE.Mesh(mainGeo, mainMat);
  mainPlatform.position.y = -2.25;
  mainPlatform.receiveShadow = true;
  group.add(mainPlatform);

  // 擂台底部浮空岩锥
  const underGeo = new THREE.ConeGeometry(radius * 0.86, 22, 16);
  underGeo.rotateX(Math.PI);
  const underMat = new THREE.MeshToonMaterial({ color: 0x725947 });
  const underMesh = new THREE.Mesh(underGeo, underMat);
  underMesh.position.y = -15.2;
  group.add(underMesh);

  // 擂台边缘发光能量环
  const rimGeo = new THREE.TorusGeometry(radius + 0.1, 0.28, 10, 96);
  rimGeo.rotateX(Math.PI / 2);
  const rimMat = new THREE.MeshBasicMaterial({
    color: 0xffd27a,
    transparent: true,
    opacity: 0.72,
  });
  const rimRing = new THREE.Mesh(rimGeo, rimMat);
  rimRing.position.y = 0.08;
  group.add(rimRing);

  // 环绕浮空岩柱与尖峰（《电光火石3》经典战斗背景）
  const floatingPillars: { mesh: THREE.Object3D; baseY: number; speed: number; phase: number }[] = [];
  const rockMat = new THREE.MeshToonMaterial({ color: 0x9b795c });
  const rockDarkMat = new THREE.MeshToonMaterial({ color: 0x6f5340 });
  const pillarCount = 16;
  for (let i = 0; i < pillarCount; i++) {
    const angle = (i / pillarCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.18;
    const dist = radius + 12 + (i % 3) * 14 + Math.random() * 6;
    const h = 10 + Math.random() * 28;
    const r = 2.6 + Math.random() * 4.5;
    const pg = new THREE.Group();
    const topGeo = new THREE.CylinderGeometry(r * 0.82, r, h, 7);
    const topMesh = new THREE.Mesh(topGeo, i % 2 === 0 ? rockMat : rockDarkMat);
    pg.add(topMesh);

    // 岩柱顶部小型草皮/亮石盖
    const capGeo = new THREE.CylinderGeometry(r * 0.84, r * 0.86, 0.9, 7);
    const capMat = new THREE.MeshToonMaterial({ color: i % 3 === 0 ? 0x6da15c : 0xcfb28d });
    const cap = new THREE.Mesh(capGeo, capMat);
    cap.position.y = h * 0.5 + 0.35;
    pg.add(cap);

    const baseY = -6 + (Math.random() - 0.4) * 18;
    pg.position.set(Math.cos(angle) * dist, baseY, Math.sin(angle) * dist);
    pg.rotation.set((Math.random() - 0.5) * 0.12, Math.random() * Math.PI, (Math.random() - 0.5) * 0.12);
    group.add(pg);
    floatingPillars.push({
      mesh: pg,
      baseY,
      speed: 0.45 + Math.random() * 0.55,
      phase: Math.random() * Math.PI * 2,
    });
  }

  // 远景半透明云环
  const cloudRing = new THREE.Group();
  const cloudMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.24,
  });
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    const dist = 80 + Math.random() * 45;
    const puff = new THREE.Mesh(new THREE.SphereGeometry(7 + Math.random() * 8, 8, 6), cloudMat);
    puff.scale.set(2.4, 0.48, 1.3);
    puff.position.set(Math.cos(a) * dist, -12 + Math.random() * 24, Math.sin(a) * dist);
    puff.rotation.y = -a;
    cloudRing.add(puff);
  }
  group.add(cloudRing);

  // 上升的金色/蔚蓝大气能量微粒
  const moteCount = 120;
  const motePos = new Float32Array(moteCount * 3);
  for (let i = 0; i < moteCount; i++) {
    const a = Math.random() * Math.PI * 2;
    const d = Math.random() * (radius + 18);
    motePos[i * 3] = Math.cos(a) * d;
    motePos[i * 3 + 1] = Math.random() * 26;
    motePos[i * 3 + 2] = Math.sin(a) * d;
  }
  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
  const moteMat = new THREE.PointsMaterial({
    color: 0xffeeb8,
    size: 0.35,
    transparent: true,
    opacity: 0.65,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const motes = new THREE.Points(moteGeo, moteMat);
  group.add(motes);

  // 远景能量地平线光环（双角色象征色）
  const haloGeo = new THREE.RingGeometry(radius + 26, radius + 29, 64);
  haloGeo.rotateX(-Math.PI / 2);
  const haloMat = new THREE.MeshBasicMaterial({
    color: 0x7acbff,
    transparent: true,
    opacity: 0.2,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const halo = new THREE.Mesh(haloGeo, haloMat);
  halo.position.y = -8;
  group.add(halo);

  const tintColor = new THREE.Color('#ff7a2b');

  return {
    group,
    skyMat,
    radius,
    update(dt: number, elapsed: number, darken: number, tintHex: string) {
      skyMat.uniforms.uTime.value = elapsed;
      skyMat.uniforms.uDarken.value = THREE.MathUtils.lerp(skyMat.uniforms.uDarken.value, darken, Math.min(1, dt * 6));
      tintColor.set(tintHex);
      skyMat.uniforms.uTint.value.lerp(tintColor, Math.min(1, dt * 5));

      rimRing.rotation.z = elapsed * 0.25;
      rimMat.color.copy(tintColor).lerp(new THREE.Color('#ffd27a'), 1 - darken * 0.7);
      cloudRing.rotation.y = elapsed * 0.015;

      for (const p of floatingPillars) {
        p.mesh.position.y = p.baseY + Math.sin(elapsed * p.speed + p.phase) * 0.85;
      }

      const pos = moteGeo.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < moteCount; i++) {
        let y = pos.getY(i) + dt * (1.2 + (i % 5) * 0.28 + darken * 5.0);
        if (y > 28) y = 0;
        pos.setY(i, y);
      }
      pos.needsUpdate = true;
    },
  };
}
