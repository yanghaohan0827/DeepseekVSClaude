import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const modelsDir = path.join(rootDir, 'public', 'models');
const backupDir = path.join(modelsDir, '.hd');
const tmpDir = path.join(modelsDir, '.tmp_opt');

fs.mkdirSync(backupDir, { recursive: true });
fs.mkdirSync(tmpDir, { recursive: true });

function resizeJpegWindows(inPath, outPath, maxDim = 1024, quality = 82) {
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

function optimizeGLB(filename, maxDim = 1024, quality = 82) {
  const srcPath = path.join(modelsDir, filename);
  const bakPath = path.join(backupDir, filename);
  if (!fs.existsSync(bakPath)) {
    fs.copyFileSync(srcPath, bakPath);
  }

  const buf = fs.readFileSync(bakPath);
  const jsonLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
  const binStart = 20 + jsonLen + 8;
  const binChunkLen = buf.readUInt32LE(20 + jsonLen);
  const oldBin = buf.subarray(binStart, binStart + binChunkLen);

  const mat = gltf.materials?.[0];
  const keepTexIdx = mat?.pbrMetallicRoughness?.baseColorTexture?.index;
  if (keepTexIdx === undefined) {
    console.log(`Skip ${filename}: no baseColorTexture`);
    return;
  }
  const keepImgIdx = gltf.textures[keepTexIdx].source;
  const keepBvIdx = gltf.images[keepImgIdx].bufferView;

  // 压缩 baseColorTexture 为 1024x1024 JPEG q82
  const origImgBV = gltf.bufferViews[keepBvIdx];
  const origImgBuf = oldBin.subarray(origImgBV.byteOffset || 0, (origImgBV.byteOffset || 0) + origImgBV.byteLength);
  const rawIn = path.join(tmpDir, `${filename}.in.jpg`);
  const rawOut = path.join(tmpDir, `${filename}.out.jpg`);
  fs.writeFileSync(rawIn, origImgBuf);
  resizeJpegWindows(rawIn, rawOut, maxDim, quality);
  const newImgBuf = fs.readFileSync(rawOut);

  // 仅保留被引用的 bufferView（剔除未使用的 normal / metallicRoughness 贴图数据）
  const dropBvs = new Set();
  (gltf.images || []).forEach((img, idx) => {
    if (idx !== keepImgIdx && img.bufferView !== undefined) {
      dropBvs.add(img.bufferView);
    }
  });

  const bvRemap = new Map();
  const newBufferViews = [];
  const chunks = [];
  let offset = 0;

  const pushBytes = (data, target) => {
    const pad = (4 - (data.length % 4)) % 4;
    const byteOffset = offset;
    chunks.push(data);
    if (pad) chunks.push(Buffer.alloc(pad));
    offset += data.length + pad;
    const bv = { buffer: 0, byteOffset, byteLength: data.length };
    if (target !== undefined) bv.target = target;
    newBufferViews.push(bv);
    return newBufferViews.length - 1;
  };

  gltf.bufferViews.forEach((bv, oldIdx) => {
    if (dropBvs.has(oldIdx)) return;
    const bytes = oldIdx === keepBvIdx
      ? newImgBuf
      : oldBin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
    const newIdx = pushBytes(bytes, bv.target);
    if (bv.byteStride !== undefined) newBufferViews[newIdx].byteStride = bv.byteStride;
    bvRemap.set(oldIdx, newIdx);
  });

  // 重映射 accessors.bufferView
  (gltf.accessors || []).forEach((acc) => {
    if (acc.bufferView !== undefined) acc.bufferView = bvRemap.get(acc.bufferView);
  });

  // 精简 images / textures / materials，只保留 baseColorTexture
  const oldImg = gltf.images[keepImgIdx];
  const oldSampler = gltf.textures[keepTexIdx].sampler;
  gltf.images = [{ name: oldImg.name || 'baseColor', mimeType: 'image/jpeg', bufferView: bvRemap.get(keepBvIdx) }];
  gltf.textures = [{ ...(oldSampler !== undefined ? { sampler: oldSampler } : {}), source: 0 }];
  if (mat) {
    mat.pbrMetallicRoughness.baseColorTexture = { index: 0 };
    delete mat.pbrMetallicRoughness.metallicRoughnessTexture;
    delete mat.normalTexture;
    delete mat.occlusionTexture;
    delete mat.emissiveTexture;
  }

  gltf.bufferViews = newBufferViews;
  const binLength = (offset + 3) & ~3;
  const newBin = Buffer.concat(chunks, binLength);
  gltf.buffers = [{ byteLength: binLength }];

  let jsonStr = JSON.stringify(gltf);
  const jsonPad = (4 - (Buffer.byteLength(jsonStr) % 4)) % 4;
  jsonStr += ' '.repeat(jsonPad);
  const jsonBuf = Buffer.from(jsonStr, 'utf8');

  const totalLen = 12 + 8 + jsonBuf.length + 8 + newBin.length;
  const out = Buffer.alloc(totalLen);
  out.writeUInt32LE(0x46546c67, 0);
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(totalLen, 8);
  out.writeUInt32LE(jsonBuf.length, 12);
  out.writeUInt32LE(0x4e4f534a, 16);
  jsonBuf.copy(out, 20);
  const bStart = 20 + jsonBuf.length;
  out.writeUInt32LE(newBin.length, bStart);
  out.writeUInt32LE(0x004e4942, bStart + 4);
  newBin.copy(out, bStart + 8);

  fs.writeFileSync(srcPath, out);
  console.log(
    `${filename}: ${(buf.length / 1024 / 1024).toFixed(2)} MB -> ${(out.length / 1024 / 1024).toFixed(2)} MB ` +
    `(baseColor ${(origImgBuf.length / 1024).toFixed(0)}KB -> ${(newImgBuf.length / 1024).toFixed(0)}KB)`
  );
}

for (const f of ['claude.glb', 'deepseek.glb', 'dragon.glb']) {
  optimizeGLB(f, 1024, 82);
}
// Gemini 使用新 4K 高模下采样，保留 2048x2048 q86 清晰度
optimizeGLB('gemini.glb', 2048, 86);
fs.rmSync(tmpDir, { recursive: true, force: true });
