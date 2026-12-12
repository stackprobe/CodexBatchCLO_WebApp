const mimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const acceptedImages = 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp';

export function isSupportedImageType(type) {
  return mimeTypes.has(type);
}

function identifyImage(bytes) {
  const startsWith = (signature, offset = 0) =>
    signature.every((byte, index) => bytes[offset + index] === byte);

  if (startsWith([0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith([137, 80, 78, 71, 13, 10, 26, 10])) return 'image/png';
  if (startsWith([82, 73, 70, 70]) && startsWith([87, 69, 66, 80], 8)) return 'image/webp';
  return null;
}

// The same browser orientation and object URL are used for previews and page display.
// The caller owns the returned URL and releases it when removing the image.
export async function loadPageImage(blob) {
  const url = URL.createObjectURL(blob);
  const image = new Image();
  image.style.imageOrientation = 'from-image';
  image.src = url;
  try {
    await image.decode();
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    if (width <= 0 || height <= 0) throw new Error('画像の寸法を取得できませんでした。');
    return { image, url, width, height };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

export async function inspectImage(file) {
  let mimeType;
  try {
    mimeType = identifyImage(new Uint8Array(await file.slice(0, 12).arrayBuffer()));
  } catch {
    throw new Error('ファイルを読み込めませんでした。差し替えてください。');
  }
  if (!mimeType) throw new Error('JPEG・PNG・WebP の画像を選んでください。');

  const blob = file.slice(0, file.size, mimeType);
  try {
    const { url, width, height } = await loadPageImage(blob);
    return { fileName: file.name, mimeType, width, height, blob, url };
  } catch {
    throw new Error('画像を表示できません。破損している可能性があります。');
  }
}
