import { createRecord, imageMimeTypes } from '../data/schema.js';

function imageType(bytes) {
  const matches = (offset, signature) => signature.every((byte, index) => bytes[offset + index] === byte);
  if (matches(0, [137, 80, 78, 71, 13, 10, 26, 10])) return 'image/png';
  if (matches(0, [255, 216, 255])) return 'image/jpeg';
  if (matches(0, [82, 73, 70, 70]) && matches(8, [87, 69, 66, 80])) return 'image/webp';
  return null;
}

export async function readMapImage(file) {
  const mimeType = imageType(new Uint8Array(await file.slice(0, 12).arrayBuffer()));
  if (!mimeType || (file.type && (!imageMimeTypes.includes(file.type) || file.type !== mimeType))) {
    throw new Error('PNG、JPEG、WebP 形式の画像を選んでください。');
  }
  const blob = file.slice(0, file.size, mimeType);
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const { naturalWidth: width, naturalHeight: height } = image;
    if (!width || !height) throw new Error();
    return createRecord('mapImages', { fileName: file.name, mimeType, blob, width, height });
  } catch {
    throw new Error('画像を読み込めません。破損していない画像を選び直してください。');
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function isImagePoint(point, image) {
  return Boolean(point && image && Number.isFinite(point.x) && Number.isFinite(point.y) &&
    point.x >= 0 && point.x < image.width && point.y >= 0 && point.y < image.height);
}

export function computeAlignment(pointPairs, { current, historic }) {
  if (pointPairs.length !== 2 || [pointPairs[0], pointPairs[1]].some(pair => !pair?.current || !pair?.historic)) {
    return { ok: false, reason: '現在地図と古地図で対応点を2組指定してください。' };
  }
  const vectors = {};
  for (const [key, image, label] of [['current', current, '現在地図'], ['historic', historic, '古地図']]) {
    const [first, second] = pointPairs.map(pair => pair[key]);
    const invalid = [first, second].findIndex(point => !isImagePoint(point, image));
    if (invalid !== -1) {
      return { ok: false, reason: `${label}の第${invalid + 1}点を画像内で指定してください。` };
    }
    const x = second.x - first.x;
    const y = second.y - first.y;
    const length = Math.hypot(x, y);
    if (length < 1) return { ok: false, reason: `${label}の2点を1ピクセル以上離してください。` };
    vectors[key] = { length, angle: Math.atan2(y, x) };
  }
  const scale = vectors.current.length / vectors.historic.length;
  const rotation = vectors.current.angle - vectors.historic.angle;
  const a = scale * Math.cos(rotation);
  const b = scale * Math.sin(rotation);
  const first = pointPairs[0];
  const x = first.current.x - (a * first.historic.x - b * first.historic.y);
  const y = first.current.y - (b * first.historic.x + a * first.historic.y);
  return { ok: true, scale, rotation, x, y, matrix: [a, b, -b, a, x, y] };
}

export function normalizePoint(point, image) {
  return { x: point.x / image.width, y: point.y / image.height };
}
