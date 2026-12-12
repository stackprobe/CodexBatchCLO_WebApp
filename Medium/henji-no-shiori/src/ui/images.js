import { element } from './dom.js';

const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_BYTES = 10 * 1024 * 1024;

async function detectMimeType(blob) {
  const bytes = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte)) {
    return 'image/png';
  }
  if (String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF'
      && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') return 'image/webp';
  return '';
}

export async function validatePhoto(file) {
  if (!(file instanceof Blob) || (file.type && !ALLOWED_TYPES.has(file.type))) {
    return { error: 'JPEG・PNG・WebP の写真を選んでください。' };
  }
  if (file.size > MAX_BYTES) return { error: '写真は10 MiB以下にしてください。' };
  let url;
  try {
    const mimeType = await detectMimeType(file);
    if (!mimeType || (file.type && file.type !== mimeType)) {
      return { error: 'JPEG・PNG・WebP の写真を選んでください。' };
    }
    const blob = file.type ? file : file.slice(0, file.size, mimeType);
    url = URL.createObjectURL(blob);
    const image = element('img');
    image.src = url;
    await image.decode();
    return { image: { blob, fileName: file.name || '', mimeType } };
  } catch {
    return { error: '写真を読み込めませんでした。別の写真を選んでください。' };
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
}

export function renderPhoto(container, photo, { alt = 'かけらの写真' } = {}) {
  if (!photo) {
    container.replaceChildren();
    return () => {};
  }
  const fallback = element('p', { className: 'image-fallback', text: '写真を表示できません。' });
  let url;
  try {
    url = URL.createObjectURL(photo.blob);
  } catch {
    container.replaceChildren(fallback);
    return () => {};
  }

  const image = element('img');
  image.alt = alt;
  const release = () => URL.revokeObjectURL(url);
  image.addEventListener('load', release, { once: true });
  image.addEventListener('error', () => {
    release();
    image.replaceWith(fallback);
  }, { once: true });
  container.replaceChildren(image);
  image.src = url;
  return () => {
    image.remove();
    release();
  };
}
