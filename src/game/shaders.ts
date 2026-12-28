import * as THREE from 'three';
import type { FighterProfile } from './types';

/**
 * 创建角色专属赛璐珞（Cel-Shading）动漫着色器
 * 严格按照 Claude / DeepSeek 三视图设定图进行分区上色：
 * 结合预烘焙的顶点 AO / 折痕墨线（COLOR_0.r / g / b），以及统一 Linear 色彩空间 + Tone Mapping 输出。
 */
export function createCelMaterial(profile: FighterProfile): THREE.ShaderMaterial {
  const isClaude = profile.id === 'claude';
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uLightDir: { value: new THREE.Vector3(0.52, 0.72, 0.50).normalize() },
      // 按三视图原图精确提取的色板（略加深以抵消 ACES 提亮，THREE.Color 自动 sRGB -> Linear）
      uPrimaryColor: { value: new THREE.Color(isClaude ? '#dc7242' : '#4f7db8') },
      uSecondaryColor: { value: new THREE.Color(isClaude ? '#f6eedc' : '#f4f7ff') },
      uAccentColor: { value: new THREE.Color(isClaude ? '#f4a236' : '#6cb6e8') },
      uDarkCloth: { value: new THREE.Color(isClaude ? '#342c29' : '#28314c') },
      uGoldTrim: { value: new THREE.Color(isClaude ? '#d8b068' : '#d2bc8c') },
      uOrangeRibbon: { value: new THREE.Color(isClaude ? '#d25b2a' : '#64b2ea') },
      uHairTip: { value: new THREE.Color(isClaude ? '#e89b8d' : '#7ac2ea') },
      uTailBelly: { value: new THREE.Color(isClaude ? '#f2e8da' : '#d6e6f5') },
      uTailDeep: { value: new THREE.Color(isClaude ? '#b25e26' : '#2e5894') },
      uSkinColor: { value: new THREE.Color(isClaude ? '#ffede4' : '#ffecf0') },
      uBlushColor: { value: new THREE.Color(isClaude ? '#f49a8e' : '#f29eb0') },
      uEyeColor: { value: new THREE.Color(isClaude ? '#7c3d16' : '#2458b0') },
      uEyeLight: { value: new THREE.Color(isClaude ? '#e8a238' : '#74c4ff') },
      uShadowTint: { value: new THREE.Color(isClaude ? '#d09686' : '#8ea8d4') },
      uAuraColor: { value: new THREE.Color(profile.auraOuterColor) },
      uOutlineColor: { value: new THREE.Color(isClaude ? '#4a2e24' : '#222d4c') },
      uIsClaude: { value: isClaude ? 1.0 : 0.0 },
      uAuraIntensity: { value: 0.0 },
      uHitFlash: { value: 0.0 },
      uHueCycle: { value: 0.0 },
      uTime: { value: 0.0 },
      // 程序化脸部 BlendShape（Pseudo-BlendShape）表情驱动参数
      uBlink: { value: 0.0 },
      uHappy: { value: 0.0 },
      uAngry: { value: 0.0 },
      uSurprise: { value: 0.0 },
      uBlush: { value: 0.0 },
      uEyeOffset: { value: new THREE.Vector2(0, 0) },
      uMouthOpen: { value: 0.0 },
      uMouthSmile: { value: 0.45 },
    },
    vertexShader: /* glsl */ `
      attribute vec3 color;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;
      varying vec3 vLocalNorm;
      varying vec3 vAO;

      #include <skinning_pars_vertex>

      void main() {
        // 保留绑定姿态下的局部坐标与法线，确保分区二次元配色随骨骼贴肤移动不滑移
        vLocalPos = position;
        vLocalNorm = normalize(normal);
        vAO = color;

        vec3 objectNormal = vec3(normal);
        vec3 transformed = vec3(position);
        #include <skinbase_vertex>
        #include <skinnormal_vertex>
        #include <skinning_vertex>

        vec4 worldPos = modelMatrix * vec4(transformed, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * objectNormal);
        vViewDir = normalize(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uLightDir;
      uniform vec3 uPrimaryColor;
      uniform vec3 uSecondaryColor;
      uniform vec3 uAccentColor;
      uniform vec3 uDarkCloth;
      uniform vec3 uGoldTrim;
      uniform vec3 uOrangeRibbon;
      uniform vec3 uHairTip;
      uniform vec3 uTailBelly;
      uniform vec3 uTailDeep;
      uniform vec3 uSkinColor;
      uniform vec3 uBlushColor;
      uniform vec3 uEyeColor;
      uniform vec3 uEyeLight;
      uniform vec3 uShadowTint;
      uniform vec3 uAuraColor;
      uniform vec3 uOutlineColor;
      uniform float uIsClaude;
      uniform float uAuraIntensity;
      uniform float uHitFlash;
      uniform float uHueCycle;
      uniform float uTime;
      uniform float uBlink;
      uniform float uHappy;
      uniform float uAngry;
      uniform float uSurprise;
      uniform float uBlush;
      uniform vec2 uEyeOffset;
      uniform float uMouthOpen;
      uniform float uMouthSmile;

      varying vec3 vNormalW;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;
      varying vec3 vLocalNorm;
      varying vec3 vAO;

      // 程序化绘制精致二次元星芒渐变大眼（支持眨眼 / 笑眼 / 愤怒 / 惊讶 / 视线追踪）
      vec3 drawAnimeEye(vec3 skin, vec2 p, vec2 center, vec2 radius, float sideSign) {
        // 惊讶时略微放大眼眶
        vec2 effRad = radius * (1.0 + uSurprise * 0.14);
        vec2 d = (p - center) / effRad;
        vec3 col = skin;

        // 1) 正常睁眼（随 uBlink 纵向压扁过渡到闭合弧线）
        float openAmt = clamp(1.0 - uBlink * 0.94, 0.05, 1.0);
        float normalWeight = clamp(1.0 - uHappy * 1.15, 0.0, 1.0);
        if (normalWeight > 0.01 && abs(d.x) < 1.25 && abs(d.y) < 1.25) {
          vec3 openCol = skin;
          vec2 sd = vec2(d.x, d.y / openAmt);
          float dist = length(sd);
          // 视线偏移仅移动虹膜/瞳孔/高光，眼白保持不动
          vec2 eyeOff = clamp(uEyeOffset, vec2(-1.0), vec2(1.0)) * vec2(0.28, 0.22);
          vec2 id = sd - eyeOff;
          float irisDist = length(id);

          if (dist < 1.15 && uBlink < 0.86) {
            // 虹膜底色（上部深色 -> 下部亮色月牙渐变）
            float irisMask = 1.0 - smoothstep(0.74, 0.86, irisDist);
            vec3 irisCol = mix(uEyeLight, uEyeColor, smoothstep(-0.35, 0.55, id.y));
            // 底部半月亮光
            float bottomGlow = smoothstep(0.22, 0.65, -id.y) * (1.0 - smoothstep(0.52, 0.78, irisDist));
            irisCol = mix(irisCol, mix(uEyeLight, vec3(1.0), 0.52), bottomGlow * 0.68);
            // 瞳孔中心（惊讶时收缩更有冲击感）
            float pupilScale = 1.0 - uSurprise * 0.42;
            float pupil = 1.0 - smoothstep(0.22 * pupilScale, 0.34 * pupilScale, length(vec2(id.x, id.y - 0.02)));
            irisCol = mix(irisCol, uOutlineColor * 0.55, pupil * 0.88);
            // 眼白外圈
            float scleraMask = 1.0 - smoothstep(0.92, 1.04, dist);
            openCol = mix(openCol, vec3(0.98, 0.98, 1.0), scleraMask * 0.90);
            openCol = mix(openCol, irisCol, irisMask * scleraMask);
            // 上睫毛深色弧线
            float lash = smoothstep(0.22, 0.58, sd.y) * (1.0 - smoothstep(0.68, 1.08, dist)) * smoothstep(0.52, 0.82, length(vec2(sd.x * 0.82, sd.y - 0.06)));
            float topRim = smoothstep(0.58, 0.78, sd.y) * scleraMask;
            openCol = mix(openCol, uOutlineColor * 0.75, clamp(topRim + lash * 0.82, 0.0, 1.0));
            // 愤怒时从内眼角斜压上眼睑，形成犀利战斗眼神！
            float angryLidY = 0.68 + sideSign * d.x * 0.46;
            float angryCut = smoothstep(angryLidY - 0.08, angryLidY + 0.08, d.y) * uAngry;
            float angryMask = smoothstep(0.0, 0.08, 1.05 - abs(d.x)) * angryCut * scleraMask;
            openCol = mix(openCol, skin, clamp(angryMask * 0.96, 0.0, 1.0));
            float angryLine = (1.0 - smoothstep(0.06, 0.16, abs(d.y - angryLidY))) * step(abs(d.x), 1.04) * uAngry;
            openCol = mix(openCol, uOutlineColor * 0.72, angryLine * 0.92);
            // 晶莹双高光点（惊讶时高光微颤更鲜活）
            vec2 hlJitter = vec2(sin(uTime * 28.0) * 0.03 * uSurprise, cos(uTime * 24.0) * 0.03 * uSurprise);
            float hl1 = 1.0 - smoothstep(0.14, 0.24, length(id - vec2(-0.30, 0.30) - hlJitter));
            float hl2 = 1.0 - smoothstep(0.08, 0.14, length(id - vec2(0.24, -0.34) + hlJitter));
            openCol = mix(openCol, vec3(1.0), clamp(hl1 + hl2 * 0.88, 0.0, 1.0) * irisMask * scleraMask * (1.0 - angryCut * 0.9));
          }

          // 闭合眨眼睫毛弯弧（温和向下微弯，两端尖细）
          float blinkBlend = smoothstep(0.55, 0.92, uBlink);
          if (blinkBlend > 0.01) {
            float curveY = -0.14 + 0.26 * d.x * d.x;
            float thick = mix(0.04, 0.14, clamp(1.0 - d.x * d.x, 0.0, 1.0));
            float lineMask = (1.0 - smoothstep(thick * 0.65, thick * 1.35, abs(d.y - curveY))) * (1.0 - smoothstep(0.84, 1.06, abs(d.x)));
            vec3 closedCol = mix(skin, uOutlineColor * 0.72, lineMask * 0.95);
            openCol = mix(openCol, closedCol, blinkBlend);
          }
          col = mix(col, openCol, normalWeight);
        }

        // 2) 元气 ^^ 笑眼（uHappy > 0 时平滑混入，略加粗弧线确保远景与亮光下也清晰灵动）
        if (uHappy > 0.01 && abs(d.x) < 1.15 && abs(d.y) < 1.15) {
          float archY = 0.24 - 0.68 * d.x * d.x;
          float archThick = mix(0.065, 0.21, clamp(1.0 - d.x * d.x, 0.0, 1.0));
          float archMask = (1.0 - smoothstep(archThick * 0.65, archThick * 1.32, abs(d.y - archY))) * (1.0 - smoothstep(0.82, 1.06, abs(d.x)));
          float softGlow = (1.0 - smoothstep(0.0, 0.42, abs(d.y - archY))) * (1.0 - smoothstep(0.68, 1.0, abs(d.x))) * 0.24;
          vec3 happyCol = mix(skin, uBlushColor, softGlow);
          happyCol = mix(happyCol, uOutlineColor * 0.62, archMask * 0.98);
          col = mix(col, happyCol, clamp(uHappy, 0.0, 1.0));
        }
        return col;
      }

      // 程序化绘制可爱动态腮红 + 害羞斜线 ///
      vec3 applyAnimeBlush(vec3 faceCol, float absX, float y, float blushY) {
        float blushDist = length(vec2(absX - 0.192, (y - blushY) * 1.45));
        float baseBlush = (1.0 - smoothstep(0.036, 0.102, blushDist)) * (0.58 + uBlush * 0.38);
        faceCol = mix(faceCol, uBlushColor, clamp(baseBlush, 0.0, 0.92));
        // 害羞度较高时浮现 3 条细腻斜线 ///
        if (uBlush > 0.28) {
          float lineZone = (1.0 - smoothstep(0.044, 0.080, blushDist)) * smoothstep(0.28, 0.80, uBlush);
          if (lineZone > 0.01) {
            float sx = (absX - 0.192) * 1.0 + (y - blushY) * 0.55;
            float stripe = sin(sx * 180.0);
            float hatch = smoothstep(0.66, 0.92, stripe) * lineZone;
            faceCol = mix(faceCol, mix(uBlushColor, vec3(0.95, 0.30, 0.40), 0.65), hatch * 0.85);
          }
        }
        return faceCol;
      }

      // 程序化绘制可爱小嘴（支持抿嘴 / 微笑 / 委屈倒弧 / 张口干饭咀嚼与呐喊）
      vec3 drawAnimeMouth(vec3 skin, vec2 p, vec2 center, float open, float smile) {
        vec2 rad = vec2(0.072, 0.048);
        vec2 d = (p - center) / rad;
        if (abs(d.x) > 1.35 || abs(d.y) > 1.6) return skin;

        vec3 lineCol = mix(uOutlineColor * 0.65, vec3(0.68, 0.22, 0.26), 0.52);
        vec3 col = skin;

        // 闭嘴弧线（smile > 0 微笑上扬；smile < 0 委屈下撇）
        float arcCurve = smile * 0.36 * (d.x * d.x - 0.42);
        float closedMask = (1.0 - smoothstep(0.11, 0.23, abs(d.y - arcCurve))) * (1.0 - smoothstep(0.68, 0.98, abs(d.x)));
        vec3 closedCol = mix(skin, lineCol, closedMask * 0.95);

        // 张口椭圆小嘴 + 柔和粉嫩小舌头（加深内腔对比度让远处也清清楚楚！）
        float openH = mix(0.28, 0.98, clamp(open, 0.0, 1.0));
        float openW = mix(0.56, 0.88, clamp(open, 0.0, 1.0)) * (1.0 - smoothstep(-0.3, 1.0, smile) * 0.08);
        vec2 od = vec2(d.x / openW, (d.y + 0.08) / openH);
        float oDist = length(od);
        vec3 mouthInside = mix(vec3(0.84, 0.26, 0.32), vec3(0.45, 0.10, 0.16), smoothstep(-0.2, 0.7, od.y));
        // 底部可爱小舌头
        float tongueMask = 1.0 - smoothstep(0.42, 0.70, length(vec2(od.x * 0.95, (od.y + 0.62) * 0.95)));
        mouthInside = mix(mouthInside, vec3(0.99, 0.62, 0.66), tongueMask * 0.90);
        float rimMask = smoothstep(0.80, 0.95, oDist) * (1.0 - smoothstep(1.04, 1.20, oDist));
        float fillMask = 1.0 - smoothstep(0.88, 1.02, oDist);
        vec3 openCol = mix(skin, mouthInside, fillMask);
        openCol = mix(openCol, lineCol, rimMask * 0.96);

        float openBlend = smoothstep(0.06, 0.22, open);
        col = mix(closedCol, openCol, openBlend);
        return col;
      }

      void main() {
        vec3 N = normalize(vNormalW);
        vec3 V = normalize(vViewDir);
        vec3 L = normalize(uLightDir);

        float crease = clamp(vAO.r, 0.0, 1.0);
        float softAO = clamp(vAO.g, 0.0, 1.0);
        float ridge = clamp(vAO.b, 0.0, 1.0);

        float x = vLocalPos.x;
        float y = vLocalPos.y; // 0.0 (脚底) .. 2.2 (头顶)
        float z = vLocalPos.z;
        float absX = abs(x);

        vec3 baseCol = uPrimaryColor;
        float hairMaskForSpec = 0.0;

        // 双手自然肤色
        float handMask = smoothstep(0.69, 0.73, y) * (1.0 - smoothstep(0.83, 0.87, y))
          * smoothstep(0.36, 0.42, absX) * smoothstep(-0.10, 0.02, z);

        if (uIsClaude > 0.5) {
          // =========================================================
          // CLAUDE 三视图精调 v3（对齐每一处雕刻花纹与绑带！）
          // =========================================================
          float hairTipGrad = 1.0 - smoothstep(0.92, 1.38, y);
          vec3 hairCol = mix(uPrimaryColor, uHairTip, hairTipGrad * 0.65);

          // 顶部、后垂波浪长发、以及下巴两侧卷发鬓角（避开前伸白色手臂！）
          float upperHair = smoothstep(1.38, 1.48, y);
          float backHair = smoothstep(-0.08, -0.20, z) * smoothstep(0.86, 1.06, y);
          float sideHair = smoothstep(0.24, 0.32, absX) * smoothstep(0.95, 1.14, y) * (1.0 - smoothstep(-0.06, 0.03, z));
          // 额外保护下巴两侧可爱垂发鬓角（不被白色领口漂白）
          float cheekCurl = smoothstep(0.20, 0.26, absX) * smoothstep(1.26, 1.34, y) * (1.0 - smoothstep(1.50, 1.56, y)) * (1.0 - smoothstep(0.18, 0.26, z));
          float hairMask = clamp(max(max(upperHair, backHair), max(sideHair, cheekCurl)), 0.0, 1.0);
          hairMaskForSpec = hairMask;

          // 洛丽塔洋装各层级
          vec3 dressCol = uSecondaryColor;
          // 1) 深炭黑棕内层衬裙 y in [0.25, 0.37] + 细金线 y=0.295
          float darkInnerSkirt = smoothstep(0.24, 0.27, y) * (1.0 - smoothstep(0.35, 0.38, y))
            * smoothstep(0.18, 0.26, length(vec2(x, z)));
          float goldBandInner = (1.0 - smoothstep(0.0, 0.011, abs(y - 0.295))) * darkInnerSkirt;
          dressCol = mix(dressCol, uDarkCloth, darkInnerSkirt);
          dressCol = mix(dressCol, uGoldTrim, goldBandInner * 0.9);
          // 2) 外层奶油白大裙摆淡金刺绣细线 y=0.44
          float goldBandOuter = (1.0 - smoothstep(0.0, 0.012, abs(y - 0.44))) * smoothstep(0.20, 0.34, length(vec2(x, z)));
          dressCol = mix(dressCol, uGoldTrim, goldBandOuter * 0.55);
          // 3) 正面两侧斜垂橘红飘带 + 小太阳菊(y=0.77, ±0.28)与黑棕蝴蝶结腰饰
          float ribbonCenterX = 0.26 + (0.75 - y) * 0.25;
          float frontRibbon = smoothstep(0.36, 0.42, y) * (1.0 - smoothstep(0.70, 0.76, y))
            * (1.0 - smoothstep(0.028, 0.056, abs(absX - ribbonCenterX)))
            * smoothstep(0.14, 0.24, z);
          float waistFlowerDist = length(vec2(absX - 0.275, y - 0.77));
          float waistFlower = (1.0 - smoothstep(0.036, 0.058, waistFlowerDist)) * smoothstep(0.12, 0.22, z);
          float waistBow = smoothstep(0.65, 0.69, y) * (1.0 - smoothstep(0.75, 0.78, y))
            * (1.0 - smoothstep(0.042, 0.072, abs(absX - 0.275))) * smoothstep(0.12, 0.22, z);
          dressCol = mix(dressCol, uOrangeRibbon, frontRibbon * 0.92);
          dressCol = mix(dressCol, uDarkCloth, waistBow * 0.92);
          dressCol = mix(dressCol, uAccentColor, waistFlower * 0.96);
          // 4) 深炭黑棕收腰束腰马甲（上移精确对齐刻花绑带区 y in [0.95, 1.10]，避开白色泡泡袖！）
          float corsetZone = smoothstep(0.94, 0.97, y) * (1.0 - smoothstep(1.08, 1.11, y))
            * (1.0 - smoothstep(0.17, 0.225, absX));
          float corsetTrim = ((1.0 - smoothstep(0.0, 0.011, abs(y - 0.965))) + (1.0 - smoothstep(0.0, 0.011, abs(y - 1.09)))) * corsetZone;
          dressCol = mix(dressCol, uDarkCloth, corsetZone);
          dressCol = mix(dressCol, uGoldTrim, clamp(corsetTrim, 0.0, 1.0) * 0.85);
          // 5) 披肩斗篷细金边 y=1.13
          float capeTrim = (1.0 - smoothstep(0.0, 0.011, abs(y - 1.14))) * (1.0 - smoothstep(0.26, 0.36, absX));
          dressCol = mix(dressCol, uGoldTrim, capeTrim * 0.52);
          // 6) 胸前小黑棕蝴蝶结 + 太阳菊胸针（实测胸前 z≈0.11..0.16，放宽 z 阈值让配色饱满实心！）
          float chestBow = smoothstep(1.27, 1.30, y) * (1.0 - smoothstep(1.41, 1.44, y))
            * (1.0 - smoothstep(0.072, 0.125, absX)) * smoothstep(0.06, 0.11, z);
          float broochDist = length(vec2(x, y - 1.38));
          float broochMask = (1.0 - smoothstep(0.038, 0.056, broochDist)) * smoothstep(0.07, 0.12, z);
          float broochCore = (1.0 - smoothstep(0.016, 0.028, broochDist)) * smoothstep(0.07, 0.12, z);
          dressCol = mix(dressCol, uDarkCloth, chestBow * 0.96);
          dressCol = mix(dressCol, uAccentColor, broochMask * 0.99);
          dressCol = mix(dressCol, uTailDeep, broochCore * 0.94);

          baseCol = mix(dressCol, hairCol, hairMask);

          // 左侧太阳菊大发饰（+X 侧中心 y=1.93, z=-0.02）
          float flowerDist = length(vec2((y - 1.93) * 1.0, (z + 0.02) * 1.05));
          float flowerSide = smoothstep(0.20, 0.28, x);
          float flowerMask = flowerSide * (1.0 - smoothstep(0.10, 0.145, flowerDist));
          float flowerCore = flowerSide * (1.0 - smoothstep(0.038, 0.068, flowerDist));
          // 斜向后方的黑棕蝴蝶结缎带 + 金流苏
          float flowerRibbon = flowerSide * smoothstep(1.66, 1.72, y) * (1.0 - smoothstep(1.89, 1.93, y))
            * smoothstep(-0.18, -0.07, z) * (1.0 - smoothstep(0.06, 0.12, z));
          float flowerTassel = flowerSide * smoothstep(1.56, 1.61, y) * (1.0 - smoothstep(1.68, 1.72, y))
            * smoothstep(-0.04, 0.03, z) * (1.0 - smoothstep(0.06, 0.12, z));
          baseCol = mix(baseCol, uDarkCloth * 0.88, flowerRibbon * 0.96);
          baseCol = mix(baseCol, uGoldTrim, flowerTassel * 0.88);
          baseCol = mix(baseCol, uAccentColor, flowerMask * 0.98);
          baseCol = mix(baseCol, uTailDeep, flowerCore * 0.95);

          // 脸部自然肤色 + 腮红 + 琥珀金棕二次元大眼（避开额头垂下来的刘海尖！）
          float bangCut = smoothstep(1.70, 1.75, y) * (1.0 - smoothstep(0.08, 0.16, absX));
          float faceY = smoothstep(1.44, 1.49, y) * (1.0 - smoothstep(1.75, 1.80, y));
          float faceX = 1.0 - smoothstep(0.21, 0.28, absX);
          float faceZ = smoothstep(0.08, 0.19, z) * smoothstep(0.22, 0.56, vLocalNorm.z);
          float faceMask = faceY * faceX * faceZ * (1.0 - bangCut * 0.88);
          vec3 faceCol = uSkinColor;
          faceCol = applyAnimeBlush(faceCol, absX, y, 1.56);
          faceCol = drawAnimeEye(faceCol, vec2(x, y), vec2(0.165, 1.655), vec2(0.068, 0.068), 1.0);
          faceCol = drawAnimeEye(faceCol, vec2(x, y), vec2(-0.165, 1.655), vec2(0.068, 0.068), -1.0);
          faceCol = drawAnimeMouth(faceCol, vec2(x, y), vec2(0.0, 1.535), uMouthOpen, uMouthSmile);
          baseCol = mix(baseCol, faceCol, faceMask * 0.98);

          // 奶油白系带短靴 + 深棕鞋底
          float bootArea = (1.0 - smoothstep(0.20, 0.25, y)) * (1.0 - smoothstep(0.16, 0.23, absX));
          float soleArea = 1.0 - smoothstep(0.035, 0.055, y);
          baseCol = mix(baseCol, uTailBelly, bootArea * 0.97);
          baseCol = mix(baseCol, uDarkCloth * 1.08, soleArea * bootArea);

          // 双手肤色
          baseCol = mix(baseCol, uSkinColor, handMask * 0.95);
        } else {
          // =========================================================
          // DEEPSEEK 三视图精调 v3（对齐每一处蝴蝶结、发箍、鬓角与鲸尾！）
          // =========================================================
          float hairTipGrad = 1.0 - smoothstep(0.84, 1.30, y);
          vec3 hairCol = mix(uPrimaryColor, uHairTip, hairTipGrad * 0.72);
          float ahogeMask = smoothstep(2.01, 2.06, y);

          // 顶部、后垂与侧垂波浪长发（完整保住下巴两侧可爱蓝鬓角发梢！）
          float upperHair = smoothstep(1.30, 1.40, y);
          float backHair = smoothstep(-0.08, -0.20, z) * smoothstep(0.82, 1.04, y);
          float sideHair = smoothstep(0.21, 0.28, absX) * smoothstep(0.85, 1.06, y) * (1.0 - smoothstep(0.08, 0.22, z));
          float cheekCurl = smoothstep(0.19, 0.24, absX) * smoothstep(1.22, 1.30, y) * (1.0 - smoothstep(1.44, 1.50, y)) * (1.0 - smoothstep(0.20, 0.28, z));
          float hairMask = clamp(max(max(upperHair, backHair), max(sideHair, cheekCurl)), 0.0, 1.0);
          hairMaskForSpec = hairMask;

          // 鲸鱼尾巴完整掩码（覆盖正后方蝴蝶结下方尾根直到尾尖，并在低处略微向侧面延展）
          float tailBack = smoothstep(-0.14, -0.02, x) * smoothstep(-0.12, -0.22, z)
            * (1.0 - smoothstep(0.60, 0.67, y)) * smoothstep(0.16, 0.22, y);
          float tailLow = smoothstep(0.06, 0.16, x) * smoothstep(-0.06, -0.15, z)
            * (1.0 - smoothstep(0.46, 0.54, y)) * smoothstep(0.16, 0.22, y);
          float tailMask = clamp(max(tailBack, tailLow), 0.0, 1.0);

          // 女仆装主底色：深海藏青蓝
          vec3 dressCol = uDarkCloth;

          // 1) 裙摆底端白荷叶边 y in [0.39, 0.46]（避开鲸尾！）
          float bottomRuffle = smoothstep(0.38, 0.41, y) * (1.0 - smoothstep(0.45, 0.48, y))
            * smoothstep(0.18, 0.26, length(vec2(x, z))) * (1.0 - tailMask);
          dressCol = mix(dressCol, uSecondaryColor, bottomRuffle);
          // 2) 裙摆淡金刺绣细线 y=0.495（避开鲸尾！）
          float goldHem = (1.0 - smoothstep(0.0, 0.011, abs(y - 0.495)))
            * smoothstep(0.18, 0.30, length(vec2(x, z))) * (1.0 - tailMask);
          dressCol = mix(dressCol, uGoldTrim, goldHem * 0.85);
          // 3) 正面白色半圆围裙 y in [0.47, 0.84]
          float apron = smoothstep(0.46, 0.50, y) * (1.0 - smoothstep(0.80, 0.85, y))
            * (1.0 - smoothstep(0.15, 0.22, absX)) * smoothstep(0.09, 0.19, z);
          dressCol = mix(dressCol, uSecondaryColor, apron * 0.96);
          // 4) 正面胸衣白衬衫 y in [0.95, 1.36] + 深藏青大领结（实测领结 z≈0.11..0.16，修复之前 z 阈值过高导致全白！）
          float chestShirt = smoothstep(0.95, 0.99, y) * (1.0 - smoothstep(1.32, 1.37, y))
            * (1.0 - smoothstep(0.085, 0.14, absX)) * smoothstep(0.05, 0.11, z);
          float neckBow = smoothstep(1.18, 1.21, y) * (1.0 - smoothstep(1.30, 1.33, y))
            * (1.0 - smoothstep(0.075, 0.13, absX)) * smoothstep(0.07, 0.12, z);
          float neckBowGem = (1.0 - smoothstep(0.018, 0.030, length(vec2(x, y - 1.255)))) * smoothstep(0.08, 0.13, z);
          dressCol = mix(dressCol, uSecondaryColor, chestShirt * 0.96);
          dressCol = mix(dressCol, uDarkCloth, neckBow * 0.97);
          dressCol = mix(dressCol, uSecondaryColor, neckBowGem * 0.92);
          // 5) 背面大蝴蝶结纯白（紧贴腰际 y in [0.68, 0.84]）+ 交叉白背带
          float backBow = smoothstep(0.68, 0.72, y) * (1.0 - smoothstep(0.81, 0.85, y))
            * (1.0 - smoothstep(0.14, 0.19, absX)) * smoothstep(-0.10, -0.20, z);
          float backCross = smoothstep(0.86, 0.91, y) * (1.0 - smoothstep(1.08, 1.13, y))
            * (1.0 - smoothstep(0.03, 0.065, abs(absX - (y - 0.86) * 0.52))) * smoothstep(-0.08, -0.18, z);
          dressCol = mix(dressCol, uSecondaryColor, clamp(backBow * 0.96 + backCross * 0.88, 0.0, 1.0));
          // 6) 袖口白色花边（靠近手腕）
          float cuffWhite = smoothstep(0.76, 0.79, y) * (1.0 - smoothstep(0.84, 0.88, y))
            * smoothstep(0.26, 0.32, absX) * (1.0 - smoothstep(0.38, 0.43, absX)) * smoothstep(-0.08, 0.04, z);
          dressCol = mix(dressCol, uSecondaryColor, cuffWhite * 0.95);

          baseCol = mix(dressCol, hairCol, hairMask);

          // 白色女仆蕾丝头饰发箍（收窄至外缘立体荷叶弧带，避免把后脑勺头发染白！）
          float headCrownDist = length(vec2(x * 0.92, y - 1.66));
          float headbandMask = smoothstep(1.66, 1.72, y) * (1.0 - smoothstep(2.00, 2.04, y))
            * smoothstep(-0.12, -0.07, z) * (1.0 - smoothstep(0.01, 0.06, z))
            * smoothstep(0.28, 0.33, headCrownDist);
          baseCol = mix(baseCol, uSecondaryColor, headbandMask * 0.96);
          baseCol = mix(baseCol, uPrimaryColor * 0.9, ahogeMask);

          // 鲸鱼耳鳍：上表面深藏青，下腹纹浅灰白！
          float earFin = smoothstep(0.28, 0.35, absX) * smoothstep(1.44, 1.50, y) * (1.0 - smoothstep(1.64, 1.69, y));
          float earUnder = 1.0 - smoothstep(-0.15, 0.14, vLocalNorm.y);
          vec3 earCol = mix(uDarkCloth * 1.08, uTailBelly, earUnder * 0.94);
          baseCol = mix(baseCol, earCol, earFin * 0.96);

          // 耳鳍上的浅蓝色小蝴蝶结（+X 侧精确标尺中心 y=1.72, z in [-0.08, 0.10]）
          float earBow = smoothstep(0.24, 0.30, x) * smoothstep(1.64, 1.68, y) * (1.0 - smoothstep(1.77, 1.81, y))
            * smoothstep(-0.09, -0.03, z) * (1.0 - smoothstep(0.07, 0.13, z));
          baseCol = mix(baseCol, uOrangeRibbon, earBow * 0.96);

          // 鲸鱼尾巴完整上色（海蓝主体 + 浅灰蓝腹面 + 深海蓝尾尖！）
          if (tailMask > 0.01) {
            float tailBelly = 1.0 - smoothstep(-0.24, 0.14, vLocalNorm.y);
            float tailTip = smoothstep(0.42, 0.58, x);
            vec3 tCol = mix(uPrimaryColor * 0.94, uTailDeep * 0.85, tailTip * 0.85);
            tCol = mix(tCol, uTailBelly, tailBelly * (1.0 - tailTip * 0.72) * 0.94);
            baseCol = mix(baseCol, tCol, tailMask * 0.98);
          }

          // 脸部自然柔白肤色 + 淡粉腮红 + 宝石蓝二次元大眼（避开额头垂发尖！）
          float bangCut = smoothstep(1.56, 1.61, y) * (1.0 - smoothstep(0.08, 0.15, absX));
          float faceY = smoothstep(1.30, 1.35, y) * (1.0 - smoothstep(1.60, 1.65, y));
          float faceX = 1.0 - smoothstep(0.21, 0.28, absX);
          float faceZ = smoothstep(0.08, 0.19, z) * smoothstep(0.22, 0.56, vLocalNorm.z);
          float faceMask = faceY * faceX * faceZ * (1.0 - bangCut * 0.88);
          vec3 faceCol = uSkinColor;
          faceCol = applyAnimeBlush(faceCol, absX, y, 1.40);
          faceCol = drawAnimeEye(faceCol, vec2(x, y), vec2(0.165, 1.505), vec2(0.068, 0.072), 1.0);
          faceCol = drawAnimeEye(faceCol, vec2(x, y), vec2(-0.165, 1.505), vec2(0.068, 0.072), -1.0);
          faceCol = drawAnimeMouth(faceCol, vec2(x, y), vec2(0.0, 1.385), uMouthOpen, uMouthSmile);
          baseCol = mix(baseCol, faceCol, faceMask * 0.98);

          // 双腿：纯白长筒袜 + 深藏青玛丽珍鞋
          float legArea = (1.0 - smoothstep(0.32, 0.38, y)) * (1.0 - smoothstep(0.15, 0.22, absX)) * (1.0 - tailMask);
          float shoeArea = (1.0 - smoothstep(0.10, 0.135, y)) * (1.0 - tailMask);
          baseCol = mix(baseCol, uSecondaryColor, legArea * 0.97);
          baseCol = mix(baseCol, uDarkCloth, shoeArea * 0.97);

          // 双手肤色
          baseCol = mix(baseCol, uSkinColor, handMask * 0.95);
        }

        // 融合主太阳光 + 视角补光，确保格斗中背光面也通透干净不黑脸
        vec3 fillDir = normalize(L + V * 0.78 + vec3(0.0, 0.42, 0.0));
        float ndlMain = dot(N, L) * 0.5 + 0.5;
        float ndlFill = dot(N, fillDir) * 0.5 + 0.5;
        float ndl = mix(ndlMain, ndlFill, 0.52);
        float lit = ndl * (0.80 + 0.20 * softAO);

        // 柔和三阶赛璐珞明暗（收敛高光倍增，保持原画温润饱满不泛白过曝！）
        vec3 shadowCol = baseCol * mix(vec3(0.70, 0.66, 0.75), uShadowTint, 0.36);
        float band1 = smoothstep(0.34, 0.46, lit);
        float band2 = smoothstep(0.72, 0.84, lit);
        vec3 shade = mix(shadowCol, baseCol * 0.86, band1);
        shade = mix(shade, baseCol * 0.96, band2);

        // 头发柔和丝滑高光
        vec3 H = normalize(fillDir + V);
        float spec = smoothstep(0.89, 0.94, max(dot(N, H), 0.0)) * (hairMaskForSpec * 0.56 + 0.06);
        shade += mix(vec3(1.0), uAccentColor, 0.22) * spec * 0.14;

        // 柔和折痕细节线（收细收淡，消除脸上/发丝上的粗黑锯齿！）
        float ink = smoothstep(0.22, 0.54, crease);
        vec3 lineCol = mix(baseCol * 0.56, uOutlineColor, 0.34);
        shade = mix(lineCol, shade, 0.68 + 0.32 * ink);

        // 轻微凸棱提亮
        shade += baseCol * ridge * 0.03;

        // 干净克制的边缘光（平时柔和，爆气时强烈燃起；fable 形态支持虹彩色相循环！）
        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.1);
        float rimStrength = 0.12 + uAuraIntensity * 0.85 + uHueCycle * 0.25;
        float wave = 0.90 + 0.10 * sin(vLocalPos.y * 8.0 - uTime * 16.0);
        vec3 baseRim = mix(mix(vec3(1.0), uAccentColor, 0.38), uAuraColor, clamp(uAuraIntensity, 0.0, 1.0));
        vec3 rainbowRim = 0.55 + 0.45 * cos(uTime * 2.4 + vLocalPos.y * 2.5 + vec3(0.0, 2.094, 4.188));
        vec3 rimCol = mix(baseRim, rainbowRim, clamp(uHueCycle, 0.0, 1.0));
        shade += rimCol * smoothstep(0.48, 0.92, fresnel) * rimStrength * wave;

        // 爆气能量染色
        shade += uAuraColor * uAuraIntensity * 0.16 * (0.7 + 0.3 * sin(uTime * 24.0 + y * 6.0));

        // 命中纯白闪帧
        shade = mix(shade, vec3(1.0, 0.98, 0.92), uHitFlash);

        gl_FragColor = vec4(shade, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/**
 * 带高清彩色贴图的二次元赛璐珞着色器（用于原生带 PBR 纹理的 3D 模型）
 * 完整保留原模型贴图细节，同时融入三阶柔光动漫渲染、爆气边缘光与受击闪白。
 */
export function createTexturedCelMaterial(
  profile: FighterProfile,
  baseColorMap: THREE.Texture,
): THREE.ShaderMaterial {
  baseColorMap.colorSpace = THREE.SRGBColorSpace;
  baseColorMap.needsUpdate = true;
  const isClaude = profile.id === 'claude';
  const isDeepSeek = profile.id === 'deepseek';
  const hasFaceExpr = isClaude || isDeepSeek;

  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      uMap: { value: baseColorMap },
      uLightDir: { value: new THREE.Vector3(0.52, 0.72, 0.50).normalize() },
      uShadowTint: { value: new THREE.Color(profile.shadowColor) },
      uAccentColor: { value: new THREE.Color(profile.accentColor) },
      uAuraColor: { value: new THREE.Color(profile.auraOuterColor) },
      uSkinColor: { value: new THREE.Color(isClaude ? '#f2ccb6' : '#eed2d4') },
      uBlushColor: { value: new THREE.Color(isClaude ? '#f28c88' : '#f094ae') },
      uOutlineColor: { value: new THREE.Color(isClaude ? '#3a1d14' : '#1a203b') },
      uIsClaude: { value: isClaude ? 1.0 : 0.0 },
      uIsGpt: { value: profile.id === 'dragon' ? 1.0 : 0.0 },
      uIsGemini: { value: profile.id === 'gemini' ? 1.0 : 0.0 },
      uHasFaceExpr: { value: hasFaceExpr ? 1.0 : 0.0 },
      uAuraIntensity: { value: 0.0 },
      uHitFlash: { value: 0.0 },
      uHueCycle: { value: 0.0 },
      uTime: { value: 0.0 },
      // 程序化脸部 BlendShape 表情参数（与 createCelMaterial 保持完全一致！）
      uBlink: { value: 0.0 },
      uHappy: { value: 0.0 },
      uAngry: { value: 0.0 },
      uSurprise: { value: 0.0 },
      uBlush: { value: 0.0 },
      uEyeOffset: { value: new THREE.Vector2(0, 0) },
      uMouthOpen: { value: 0.0 },
      uMouthSmile: { value: 0.45 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;
      varying vec3 vLocalNorm;

      #include <skinning_pars_vertex>

      void main() {
        vUv = uv;
        vLocalPos = position;
        vLocalNorm = normalize(normal);

        vec3 objectNormal = vec3(normal);
        vec3 transformed = vec3(position);
        #include <skinbase_vertex>
        #include <skinnormal_vertex>
        #include <skinning_vertex>

        vec4 worldPos = modelMatrix * vec4(transformed, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * objectNormal);
        vViewDir = normalize(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform vec3 uLightDir;
      uniform vec3 uShadowTint;
      uniform vec3 uAccentColor;
      uniform vec3 uAuraColor;
      uniform vec3 uSkinColor;
      uniform vec3 uBlushColor;
      uniform vec3 uOutlineColor;
      uniform float uIsClaude;
      uniform float uHasFaceExpr;
      uniform float uIsGpt;
      uniform float uIsGemini;
      uniform float uAuraIntensity;
      uniform float uHitFlash;
      uniform float uHueCycle;
      uniform float uTime;
      uniform float uBlink;
      uniform float uHappy;
      uniform float uAngry;
      uniform float uSurprise;
      uniform float uBlush;
      uniform vec2 uEyeOffset;
      uniform float uMouthOpen;
      uniform float uMouthSmile;

      varying vec2 vUv;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;
      varying vec3 vLocalNorm;

      // 在原贴图眼眶上无缝叠加：笑眸卧蚕上扬（保留超美原眼珠！）/ 眨眼 / 怒目 / 惊讶星芒
      vec3 overlayEyeExpr(vec3 baseCol, vec2 p, vec2 center, vec2 rad, float sideSign) {
        vec2 d = (p - center) / rad;
        if (abs(d.x) > 1.52 || abs(d.y) > 1.48) return baseCol;

        vec3 col = baseCol;

        // 仅保护眼眶最顶沿真正压入的刘海发丝
        float isOrangeBang = smoothstep(0.28, 0.45, baseCol.r - baseCol.b) * smoothstep(0.68, 0.92, d.y) * uIsClaude;
        float isBlueBang = smoothstep(0.10, 0.22, baseCol.b - baseCol.r) * smoothstep(0.68, 0.92, d.y) * (1.0 - uIsClaude);
        float skinAllow = 1.0 - clamp(max(isOrangeBang, isBlueBang), 0.0, 1.0);

        // 扩大且柔化的肤色眼皮罩（Claude 原眼眶上下描边较宽，留足 1.32 余量）
        float ovalScale = uIsClaude > 0.5 ? 1.30 : 1.24;
        vec2 covD = vec2(d.x / ovalScale, (d.y + 0.02) / (ovalScale * 1.02));
        float covOval = 1.0 - smoothstep(0.84, 1.12, length(covD));
        vec3 eyelidSkin = uSkinColor * mix(vec3(0.95, 0.92, 0.92), vec3(1.01, 0.99, 0.99), smoothstep(-0.7, 0.7, d.y));
        vec3 lashCol = uIsClaude > 0.5 ? vec3(0.085, 0.030, 0.020) : vec3(0.040, 0.048, 0.115);

        // 1) 开心笑眼（uHappy > 0）：保留原画超精致宝石大眼，
        //    仅用极柔和的腮红暖肤微托下眼睑 + 细腻瞳孔微光（绝不截断瞳孔或出现惨白横弧/十字线！）
        if (uHappy > 0.04 && uBlink < 0.35) {
          float hW = uHappy * (1.0 - smoothstep(0.08, 0.35, uBlink));
          float cheekArchY = -0.98 + hW * 0.14 - 0.28 * d.x * d.x;
          float cheekPush = (1.0 - smoothstep(cheekArchY - 0.10, cheekArchY + 0.10, d.y)) * (1.0 - smoothstep(0.86, 1.16, abs(d.x))) * covOval * skinAllow;
          vec3 pushCol = mix(uSkinColor, uBlushColor, 0.35 * hW);
          col = mix(col, pushCol, clamp(cheekPush * 0.42, 0.0, 0.45));

          // 柔和微小的瞳孔晶亮微光（去除生硬白十字星）
          float twinkle = 0.85 + 0.15 * sin(uTime * 11.0 + sideSign * 1.4);
          vec2 starPos = d - vec2(-0.26, 0.24);
          float starCore = 1.0 - smoothstep(0.04, 0.16, length(starPos));
          float heartGlow = (1.0 - smoothstep(0.12, 0.42, length(d - vec2(0.24, -0.18)))) * 0.18;
          col = mix(col, vec3(1.0, 0.98, 0.96), clamp(starCore * 0.38 * hW * twinkle * skinAllow, 0.0, 0.55));
          col = mix(col, vec3(1.0, 0.94, 0.96), heartGlow * hW * skinAllow);
        }

        // 2) 自然眨眼 / 受击 / KO 闭眼（仅 uBlink 明显时覆盖眼眶并画纤细柔和睫毛弯弧）
        if (uBlink > 0.06) {
          float blinkYCutoff = mix(1.38, -1.35, clamp(uBlink * 1.12, 0.0, 1.0));
          float blinkCover = smoothstep(blinkYCutoff - 0.14, blinkYCutoff + 0.12, d.y) * covOval * skinAllow;
          col = mix(col, eyelidSkin, clamp(blinkCover * smoothstep(0.06, 0.26, uBlink), 0.0, 1.0));
          float blinkLineW = smoothstep(0.32, 0.82, uBlink) * skinAllow;
          if (blinkLineW > 0.01) {
            float curveY = -0.16 + 0.34 * d.x * d.x;
            float thick = mix(0.07, 0.20, clamp(1.0 - d.x * d.x, 0.0, 1.0));
            float lm = (1.0 - smoothstep(thick * 0.58, thick * 1.24, abs(d.y - curveY))) * (1.0 - smoothstep(0.84, 1.06, abs(d.x)));
            col = mix(col, lashCol, lm * blinkLineW);
          }
        }

        // 3) 战斗怒目（不遮瞳孔！仅从内眼角斜压肤色上眼睑 + 锐利斜睫毛）
        if (uAngry > 0.04 && uBlink < 0.35) {
          float angryW = uAngry * (1.0 - smoothstep(0.08, 0.35, uBlink)) * skinAllow;
          float angryLidY = 0.58 + sideSign * d.x * 0.52;
          float cut = smoothstep(angryLidY - 0.08, angryLidY + 0.08, d.y) * smoothstep(0.0, 0.10, 1.12 - abs(d.x)) * covOval;
          col = mix(col, eyelidSkin, clamp(cut * angryW, 0.0, 0.98));
          float browLine = (1.0 - smoothstep(0.07, 0.22, abs(d.y - angryLidY))) * (1.0 - smoothstep(0.86, 1.12, abs(d.x)));
          col = mix(col, lashCol, browLine * angryW);
        }

        // 4) 惊讶闪亮震颤高光星芒
        if (uSurprise > 0.05 && uBlink < 0.35) {
          vec2 j = vec2(sin(uTime * 30.0) * 0.04, cos(uTime * 26.0) * 0.04) * uSurprise;
          float sp1 = 1.0 - smoothstep(0.10, 0.24, length(d - vec2(-0.32, 0.26) - j));
          float sp2 = 1.0 - smoothstep(0.06, 0.15, length(d - vec2(0.28, -0.26) + j));
          col = mix(col, vec3(1.0), clamp((sp1 + sp2) * uSurprise * 0.85, 0.0, 0.9));
        }
        return col;
      }

      // 叠加水彩柔晕粉嫩害羞腮红（去掉粗硬斜杠，改为若隐若现的细腻淡粉斜纹！）
      vec3 overlayBlushExpr(vec3 baseCol, float absX, float y, float blushX, float blushY) {
        if (uBlush < 0.12) return baseCol;
        float blushDist = length(vec2(absX - blushX, (y - (blushY - 0.008)) * 1.42));
        float softHalo = (1.0 - smoothstep(0.018, 0.105, blushDist)) * smoothstep(0.12, 0.92, uBlush) * 0.44;
        vec3 col = mix(baseCol, uBlushColor, softHalo);
        if (uBlush > 0.45) {
          float lineZone = (1.0 - smoothstep(0.028, 0.068, blushDist)) * smoothstep(0.45, 0.95, uBlush);
          if (lineZone > 0.01) {
            float sx = (absX - blushX) + (y - blushY) * 0.50;
            float stripe = sin(sx * 210.0);
            float hatch = smoothstep(0.76, 0.96, stripe) * lineZone;
            col = mix(col, mix(uBlushColor, vec3(0.95, 0.42, 0.50), 0.45), hatch * 0.36);
          }
        }
        return col;
      }

      // 在原贴图微笑嘴上按需覆盖：
      // - 开心笑（uMouthSmile > 0.25）：经典上平下圆可爱 D 型笑嘴（◡）！告别呆滞圆 O 嘴！
      // - 干饭 / 惊讶 / 呐喊（uMouthSmile <= 0.25）：小巧圆润张口 + 柔和桃粉小舌头
      // - 委屈 / KO（uMouthSmile < -0.25）：倒弧抿嘴
      vec3 overlayMouthExpr(vec3 baseCol, vec2 p, vec2 center) {
        float needOpen = smoothstep(0.08, 0.22, uMouthOpen);
        float needSad = smoothstep(0.25, 0.72, -uMouthSmile);
        float mouthActive = max(needOpen, needSad);
        if (mouthActive < 0.01) return baseCol;

        vec2 rad = vec2(0.056, 0.036);
        vec2 d = (p - center) / rad;
        if (abs(d.x) > 1.38 || abs(d.y) > 1.55) return baseCol;

        // 柔和肤色椭圆盖住原嘴线
        float patchMask = (1.0 - smoothstep(0.65, 1.08, length(vec2(d.x * 0.90, d.y * 0.88)))) * mouthActive;
        vec3 col = mix(baseCol, uSkinColor, patchMask * 0.98);
        vec3 lineCol = mix(uOutlineColor * 0.68, vec3(0.70, 0.24, 0.28), 0.55);

        // 委屈倒弧抿嘴
        if (needSad > 0.01 && needOpen < 0.85) {
          float arcCurve = -0.42 * (d.x * d.x - 0.34);
          float sadLine = (1.0 - smoothstep(0.11, 0.23, abs(d.y - arcCurve))) * (1.0 - smoothstep(0.55, 0.88, abs(d.x)));
          col = mix(col, lineCol, sadLine * needSad * (1.0 - needOpen));
        }

        if (needOpen > 0.01) {
          float happyMode = smoothstep(0.18, 0.65, uMouthSmile);
          vec3 insideBase = mix(vec3(0.88, 0.34, 0.38), vec3(0.58, 0.16, 0.22), smoothstep(-0.4, 0.6, d.y));
          // D 型甜笑小嘴（上沿平直略微弧弯 y <= 0.16 + 0.12*x^2，下沿圆润 U 弧）
          float dTopY = 0.22 + 0.18 * d.x * d.x;
          float dHalfH = mix(0.28, 0.66, clamp(uMouthOpen, 0.0, 1.0));
          float dHalfW = mix(0.64, 0.88, clamp(uMouthOpen, 0.0, 1.0));
          float dBottomArc = dTopY - dHalfH * sqrt(max(0.0, 1.0 - (d.x * d.x) / (dHalfW * dHalfW)));
          float inX = 1.0 - smoothstep(dHalfW - 0.08, dHalfW + 0.05, abs(d.x));
          float dFill = inX * (1.0 - smoothstep(dTopY - 0.04, dTopY + 0.06, d.y)) * smoothstep(dBottomArc - 0.06, dBottomArc + 0.06, d.y);
          float dRim = inX * (
            (1.0 - smoothstep(0.05, 0.14, abs(d.y - dTopY))) * step(dBottomArc - 0.05, d.y) +
            (1.0 - smoothstep(0.05, 0.14, abs(d.y - dBottomArc))) * step(d.y, dTopY + 0.06)
          );
          float dTongue = 1.0 - smoothstep(0.28, 0.56, length(vec2(d.x * 1.15, (d.y - (dBottomArc + 0.14)) * 1.45)));
          vec3 dInside = mix(insideBase, vec3(1.0, 0.68, 0.72), dTongue * 0.88);
          vec3 dCol = mix(col, dInside, clamp(dFill, 0.0, 1.0));
          dCol = mix(dCol, lineCol, clamp(dRim * 0.92, 0.0, 1.0));

          // 圆润张口嘴（干饭 / 惊讶 / 呐喊）
          float oH = mix(0.28, 0.92, clamp(uMouthOpen, 0.0, 1.0));
          float oW = mix(0.50, 0.78, clamp(uMouthOpen, 0.0, 1.0));
          vec2 od = vec2(d.x / oW, (d.y + 0.06) / oH);
          float oDist = length(od);
          float oTongue = 1.0 - smoothstep(0.42, 0.70, length(vec2(od.x * 0.95, (od.y + 0.62) * 0.95)));
          vec3 oInside = mix(insideBase, vec3(0.99, 0.64, 0.68), oTongue * 0.90);
          vec3 oCol = mix(col, oInside, 1.0 - smoothstep(0.84, 1.02, oDist));
          oCol = mix(oCol, lineCol, smoothstep(0.78, 0.94, oDist) * (1.0 - smoothstep(1.04, 1.22, oDist)) * 0.96);

          vec3 openCol = mix(oCol, dCol, happyMode);
          col = mix(col, openCol, needOpen);
        }
        return col;
      }

      void main() {
        vec3 N = normalize(vNormalW);
        vec3 V = normalize(vViewDir);
        vec3 L = normalize(uLightDir);

        vec3 baseCol = texture2D(uMap, vUv).rgb;

        // ChatGPT的衣摆、龙翼和发梢随形态染色，保留面部原贴图。
        if (uIsGpt > 0.5) {
          float skirt = 1.0 - smoothstep(0.50, 1.22, vLocalPos.y);
          float wings = smoothstep(0.38, 0.74, abs(vLocalPos.x)) * (1.0 - smoothstep(1.25, 1.67, vLocalPos.y));
          float trim = max(skirt * 0.64, wings * 0.84);
          baseCol *= mix(vec3(1.0), uAccentColor * 0.9 + vec3(0.08), trim);
        }

        // Gemini的裙摆、袖口、猫尾与后发随四素形态微染色，严格保护面部异色瞳与肤色。
        if (uIsGemini > 0.5) {
          float skirt = 1.0 - smoothstep(0.45, 1.18, vLocalPos.y);
          float tailOrBackHair = smoothstep(-0.14, -0.34, vLocalPos.z);
          float isFace = step(1.24, vLocalPos.y) * smoothstep(-0.02, 0.08, vLocalPos.z);
          float trim = max(skirt * 0.56, tailOrBackHair * 0.52) * (1.0 - isFace);
          baseCol = mix(baseCol, baseCol * (uAccentColor * 0.82 + vec3(0.28)), trim * 0.65);
        }

        // 实时程序化表情覆盖层（精准绑定 Claude / DeepSeek 原贴图实测五官坐标！）
        if (uHasFaceExpr > 0.5) {
          float fx = vLocalPos.x;
          float fy = vLocalPos.y;
          float fz = vLocalPos.z;
          float fMinZ = uIsClaude > 0.5 ? 0.11 : 0.09;
          float faceFront = smoothstep(0.42, 0.64, vLocalNorm.z) * smoothstep(fMinZ, fMinZ + 0.035, fz);
          if (faceFront > 0.02 && abs(fx) < 0.25 && fy > 1.32 && fy < 1.78) {
            vec3 exprCol = baseCol;
            if (uIsClaude > 0.5) {
              exprCol = overlayBlushExpr(exprCol, abs(fx), fy, 0.172, 1.568);
              exprCol = overlayEyeExpr(exprCol, vec2(fx, fy), vec2(-0.140, 1.668), vec2(0.072, 0.074), -1.0);
              exprCol = overlayEyeExpr(exprCol, vec2(fx, fy), vec2(0.146, 1.668), vec2(0.072, 0.074), 1.0);
              exprCol = overlayMouthExpr(exprCol, vec2(fx, fy), vec2(0.006, 1.532));
            } else {
              exprCol = overlayBlushExpr(exprCol, abs(fx), fy, 0.145, 1.430);
              exprCol = overlayEyeExpr(exprCol, vec2(fx, fy), vec2(-0.138, 1.516), vec2(0.076, 0.068), -1.0);
              exprCol = overlayEyeExpr(exprCol, vec2(fx, fy), vec2(0.138, 1.516), vec2(0.076, 0.068), 1.0);
              exprCol = overlayMouthExpr(exprCol, vec2(fx, fy), vec2(0.000, 1.396));
            }
            baseCol = mix(baseCol, exprCol, faceFront);
          }
        }

        // 柔和动漫补光，收敛亮度避免白衣与皮肤过曝发白！
        vec3 fillDir = normalize(L + V * 0.72 + vec3(0.0, 0.38, 0.0));
        float ndlMain = dot(N, L) * 0.5 + 0.5;
        float ndlFill = dot(N, fillDir) * 0.5 + 0.5;
        float lit = mix(ndlMain, ndlFill, 0.46);

        vec3 shadowCol = baseCol * mix(vec3(0.70, 0.66, 0.76), uShadowTint, 0.28);
        float band1 = smoothstep(0.32, 0.46, lit);
        float band2 = smoothstep(0.72, 0.86, lit);
        vec3 shade = mix(shadowCol, baseCol * 0.85, band1);
        shade = mix(shade, baseCol * 0.96, band2);

        // 克制丝滑高光
        vec3 H = normalize(fillDir + V);
        float spec = smoothstep(0.90, 0.96, max(dot(N, H), 0.0));
        shade += mix(vec3(1.0), uAccentColor, 0.28) * spec * 0.06;

        // 边缘光（平时极轻轮廓光不冲白，爆气时强烈燃起）
        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.2);
        float rimStrength = 0.06 + uAuraIntensity * 0.86;
        float wave = 0.90 + 0.10 * sin(vLocalPos.y * 8.0 - uTime * 16.0);
        vec3 rimCol = mix(mix(vec3(1.0), uAccentColor, 0.45), uAuraColor, clamp(uAuraIntensity, 0.0, 1.0));
        shade += rimCol * smoothstep(0.46, 0.92, fresnel) * rimStrength * wave;

        // 爆气能量染色
        shade += uAuraColor * uAuraIntensity * 0.16 * (0.7 + 0.3 * sin(uTime * 24.0 + vLocalPos.y * 6.0));

        // 受击纯白闪帧
        shade = mix(shade, vec3(1.0, 0.98, 0.94), uHitFlash);

        gl_FragColor = vec4(shade, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/**
 * 背面法线外扩描边壳（Inverted-Hull Outline）
 */
export function createOutlineMaterial(profile: FighterProfile, thickness = 0.016): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: {
      uThickness: { value: thickness },
      uColor: { value: new THREE.Color(profile.outlineColor) },
      uGlowColor: { value: new THREE.Color(profile.auraOuterColor) },
      uAuraIntensity: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      uniform float uThickness;
      varying float vHeight;

      #include <skinning_pars_vertex>

      void main() {
        vHeight = position.y;
        vec3 transformed = position + normalize(normal) * uThickness;
        #include <skinbase_vertex>
        #include <skinning_vertex>
        gl_Position = projectionMatrix * modelViewMatrix * vec4(transformed, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform vec3 uGlowColor;
      uniform float uAuraIntensity;
      void main() {
        vec3 col = mix(uColor, uGlowColor * 1.25, clamp(uAuraIntensity * 0.65, 0.0, 0.8));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

/**
 * 燃烧能量气焰 Shader（火焰状包身气场！）
 */
export function createAuraShellMaterial(profile: FighterProfile): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0.0 },
      uOpacity: { value: 0.0 },
      uCoreColor: { value: new THREE.Color(profile.auraCoreColor) },
      uOuterColor: { value: new THREE.Color(profile.auraOuterColor) },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec3 p = position;
        float flare = sin(p.y * 5.2 - uTime * 16.0 + atan(p.z, p.x) * 4.0) * 0.09;
        float flare2 = cos(p.y * 8.4 - uTime * 23.0 - atan(p.z, p.x) * 6.0) * 0.05;
        float hFade = smoothstep(0.0, 1.0, uv.y);
        p += normal * (flare + flare2) * (0.4 + 0.9 * hFade);
        vec4 worldPos = modelMatrix * vec4(p, 1.0);
        vNormal = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      uniform vec3 uCoreColor;
      uniform vec3 uOuterColor;
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vViewDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        float fresnel = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewDir))), 1.5);
        float n1 = noise(vec2(vUv.x * 10.0, vUv.y * 4.5 - uTime * 4.2));
        float n2 = noise(vec2(vUv.x * 18.0 + 3.1, vUv.y * 8.0 - uTime * 6.8));
        float flame = smoothstep(0.28, 0.92, n1 * 0.65 + n2 * 0.35 + (1.0 - vUv.y) * 0.55);
        float verticalMask = smoothstep(0.0, 0.14, vUv.y) * (1.0 - smoothstep(0.72, 1.0, vUv.y));
        float alpha = flame * verticalMask * (0.35 + 0.95 * fresnel) * uOpacity;
        vec3 col = mix(uOuterColor, uCoreColor, smoothstep(0.55, 1.0, flame * fresnel + 0.2));
        gl_FragColor = vec4(col * 1.65, clamp(alpha, 0.0, 0.95));
      }
    `,
  });
}

/**
 * 动态动漫天空穹顶（晴空蓝到暖金地平线 + 爆气暗化支持）
 */
export function createSkyDomeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uWorld: { value: 0 },
      uZenithColor: { value: new THREE.Color('#0c3b8a') },
      uMidColor: { value: new THREE.Color('#3b8ee0') },
      uHorizonColor: { value: new THREE.Color('#ffd3a1') },
      uSunDir: { value: new THREE.Vector3(0.45, 0.38, -0.8).normalize() },
      uDarken: { value: 0.0 },
      uTint: { value: new THREE.Color('#ff7a2b') },
      uTime: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uZenithColor;
      uniform vec3 uMidColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunDir;
      uniform float uDarken;
      uniform vec3 uTint;
      uniform float uTime;
      varying vec3 vDir;
      uniform float uWorld;

      float hash(vec2 p) {
        vec3 q = fract(vec3(p.xyx) * .1031);
        q += dot(q, q.yzx + 33.33);
        return fract((q.x + q.y) * q.z);
      }
      float noise2d(vec2 p) {
        vec2 cell = floor(p);
        vec2 f = fract(p);
        f = f*f*(3.0-2.0*f);
        return mix(mix(hash(cell),hash(cell+vec2(1,0)),f.x),
                   mix(hash(cell+vec2(0,1)),hash(cell+1.0),f.x), f.y);
      }

      void main() {
        vec3 d = normalize(vDir);
        float h = max(d.y, 0.0);
        vec3 col = mix(uHorizonColor, uMidColor, smoothstep(0.0, .38, h));
        col = mix(col, uZenithColor, smoothstep(.21,.78,h));
        float sun = max(dot(d, normalize(uSunDir)), 0.0);
        vec2 p = d.xz / (h+.09) * 3.0;
        p.x += uTime*.025;
        float cloud = noise2d(p)*.57 + noise2d(p*2.2)*.26 + noise2d(p*5.4)*.12 + noise2d(p*11.)*.05;
        float band = smoothstep(.005,.11,h)*(1.0-smoothstep(.32,.85,h));
        if (uWorld < .5) {
          col += vec3(1.,.72,.38)*(.4*pow(sun,16.)+1.1*pow(sun,320.));
          col = mix(col, vec3(1.,.94,.81), smoothstep(.5,.62,cloud)*band*.91);
          col += vec3(1.,.89,.55)*smoothstep(.9982,.9986,sun);
        } else {
          vec2 coords = d.xz/(h+.45)*270.;
          float stars = step(.991,hash(floor(coords))) * (1.-smoothstep(.02,.32,length(fract(coords)-.5)));
          col += vec3(.74,.84,1.)*stars*smoothstep(.09,.42,h);
          if (uWorld < 1.5) {
            col += vec3(.78,.09,.21)*pow(sun,24.);
            float stripes = smoothstep(.48,.52,fract(h*44.))+step(.43,h);
            col = mix(col, mix(vec3(1.,.13,.42),vec3(1.,.83,.39), smoothstep(.2,.49,h)),
                      smoothstep(.989,.9896,sun)*min(1.,stripes));
          } else {
            col += vec3(.45,.24,.5)*pow(sun,20.);
            col = mix(col, vec3(1.,.88,.72), smoothstep(.981,.9816,sun)*(.72+.25*cloud));
            col += vec3(.86,.53,.32)*(1.-smoothstep(.0002,.00065,abs(sun-.974)));
            col = mix(col,vec3(.99,.81,.99),smoothstep(.45,.62,cloud)*band*.75);
          }
        }

        // 爆气 / 必杀技天空变色
        col = mix(col, mix(col * 0.28, uTint * 0.55, 0.38), clamp(uDarken, 0.0, 1.0));
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

/**
 * 必杀光束流动脉冲着色器（多层 FBM 等离子湍流 + 锐利纯白高能内芯 + 厚重外焰边界）
 */
export function createBeamMaterial(coreHex: string, outerHex: string, isSolidCore = false): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: !isSolidCore,
    depthWrite: isSolidCore,
    blending: isSolidCore ? THREE.NormalBlending : THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0.0 },
      uCore: { value: new THREE.Color(coreHex) },
      uOuter: { value: new THREE.Color(outerHex) },
      uIntensity: { value: 1.0 },
      uIsCore: { value: isSolidCore ? 1.0 : 0.0 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uIsCore;
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      void main() {
        vUv = uv;
        vec3 p = position;
        // 外焰柱体沿长度方向高速鼓动呼吸，营造厚实奔涌的冲击波感
        if (uIsCore < 0.5) {
          float wave = sin(uv.y * 18.0 - uTime * 34.0) * 0.08 + cos(uv.y * 34.0 - uTime * 52.0 + uv.x * 12.56) * 0.04;
          p.xz *= 1.0 + wave;
        } else {
          float corePulse = 1.0 + sin(uv.y * 24.0 - uTime * 40.0) * 0.04;
          p.xz *= corePulse;
        }
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vNormal = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uCore;
      uniform vec3 uOuter;
      uniform float uIntensity;
      uniform float uIsCore;
      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vViewDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      void main() {
        float edge = pow(abs(dot(normalize(vNormal), normalize(vViewDir))), uIsCore > 0.5 ? 0.45 : 0.72);
        // 纵向高速流线等离子噪声
        float n1 = noise(vec2(vUv.x * 8.0, vUv.y * 10.0 - uTime * 16.0));
        float n2 = noise(vec2(vUv.x * 16.0 + 2.3, vUv.y * 22.0 - uTime * 28.0));
        float streak = 0.76 + 0.48 * (n1 * 0.6 + n2 * 0.4);
        // 高速前冲的明亮激波带
        float surge = smoothstep(0.65, 0.98, sin(vUv.y * 16.0 - uTime * 36.0) * 0.5 + 0.5);
        if (uIsCore > 0.5) {
          vec3 col = mix(uOuter, vec3(1.0), smoothstep(0.25, 0.78, edge)) * (1.08 + surge * 0.28) * uIntensity;
          gl_FragColor = vec4(col, 1.0);
        } else {
          float fresnel = pow(1.0 - abs(dot(normalize(vNormal), normalize(vViewDir))), 1.25);
          vec3 col = mix(uOuter, uCore, smoothstep(0.32, 0.88, edge + surge * 0.18)) * streak * (1.45 + fresnel * 0.55) * uIntensity;
          // 发射口略亮、边缘干脆收束
          float alpha = clamp((0.36 + 0.64 * edge) * (0.72 + 0.28 * n1 + surge * 0.2) * uIntensity, 0.0, 0.96);
          gl_FragColor = vec4(col, alpha);
        }
      }
    `,
  });
}

/**
 * 沸腾等离子能量球着色器（供普通/蓄力/技能气弹与巨型能量球、对波光球共用）
 * 扎实的炽白内芯 + 表面高速翻涌能量纹 + Fresnel 耀眼外晕
 */
export function createEnergyOrbMaterial(coreHex: string, outerHex: string, isSolidCore = false): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: !isSolidCore,
    depthWrite: isSolidCore,
    blending: isSolidCore ? THREE.NormalBlending : THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0.0 },
      uCore: { value: new THREE.Color(coreHex) },
      uOuter: { value: new THREE.Color(outerHex) },
      uIsCore: { value: isSolidCore ? 1.0 : 0.0 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uIsCore;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      varying vec3 vLocal;
      void main() {
        vLocal = position;
        vec3 p = position;
        if (uIsCore < 0.5) {
          float boil = sin(p.x * 7.0 + uTime * 18.0) * cos(p.y * 7.0 - uTime * 15.0) * sin(p.z * 7.0 + uTime * 21.0);
          p *= 1.0 + boil * 0.06;
        }
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uCore;
      uniform vec3 uOuter;
      uniform float uIsCore;
      varying vec3 vNormalW;
      varying vec3 vViewDir;
      varying vec3 vLocal;

      void main() {
        float ndotv = abs(dot(normalize(vNormalW), normalize(vViewDir)));
        float swirl = sin(vLocal.x * 9.0 + uTime * 14.0) * 0.5 + 0.5;
        float swirl2 = cos(vLocal.y * 11.0 - uTime * 19.0 + vLocal.z * 8.0) * 0.5 + 0.5;
        float energy = swirl * 0.55 + swirl2 * 0.45;
        if (uIsCore > 0.5) {
          // 扎实内芯：中心纯净亮白，靠边带饱和主色，充满体积感！
          vec3 col = mix(uOuter * 1.15, mix(uCore, vec3(1.0), 0.72), smoothstep(0.18, 0.72, ndotv));
          gl_FragColor = vec4(col, 1.0);
        } else {
          float rim = pow(1.0 - ndotv, 1.25);
          vec3 col = mix(uOuter, uCore, smoothstep(0.38, 0.9, energy * 0.7 + ndotv * 0.35)) * (1.35 + rim * 0.75);
          float alpha = clamp((0.35 + 0.65 * energy) * (0.45 + 0.55 * rim + 0.25 * ndotv), 0.0, 0.95);
          gl_FragColor = vec4(col, alpha);
        }
      }
    `,
  });
}

/**
 * 流光丝带 / 螺旋电弧 / 彗星尾焰渐变着色器
 */
export function createRibbonFlowMaterial(colorHex: string, coreHex = '#ffffff', speed = 18.0): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uTime: { value: 0.0 },
      uColor: { value: new THREE.Color(colorHex) },
      uCore: { value: new THREE.Color(coreHex) },
      uSpeed: { value: speed },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uColor;
      uniform vec3 uCore;
      uniform float uSpeed;
      varying vec2 vUv;
      void main() {
        float flow = 0.55 + 0.45 * sin(vUv.x * 22.0 - uTime * uSpeed);
        float tipFade = smoothstep(0.0, 0.25, vUv.x) * (1.0 - smoothstep(0.75, 1.0, vUv.x));
        vec3 col = mix(uColor, uCore, smoothstep(0.65, 1.0, flow)) * 1.65;
        gl_FragColor = vec4(col, clamp(flow * (0.35 + 0.65 * tipFade), 0.0, 0.95));
      }
    `,
  });
}
