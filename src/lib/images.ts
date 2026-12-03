// Image helpers: we shrink pictures in the browser before uploading them so they
// upload quickly and don't waste storage.

function loadImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("That image couldn't be opened. Try a JPG or PNG file."));
    };
    img.src = url;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not process the image.'))), type, quality);
  });
}

/** Crop to a centred square and resize — used for profile and group pictures. */
export async function makeAvatar(file: File, size = 384): Promise<Blob> {
  if (!file.type.startsWith('image/')) throw new Error('Please choose an image file.');
  const img = await loadImage(file);
  const side = Math.min(img.naturalWidth, img.naturalHeight);
  const sx = (img.naturalWidth - side) / 2;
  const sy = (img.naturalHeight - side) / 2;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
  return canvasToBlob(canvas, 'image/jpeg', 0.88);
}

const RESIZABLE = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * Prepare a photo attachment: large photos are scaled down to max 2048px.
 * Returns the file to upload plus its dimensions (so the chat can reserve space).
 */
export async function preparePhoto(file: File): Promise<{ file: File; width: number; height: number }> {
  const img = await loadImage(file);
  let { naturalWidth: width, naturalHeight: height } = img;
  const max = 2048;
  if (!RESIZABLE.includes(file.type) || (width <= max && height <= max && file.size < 1.5 * 1024 * 1024)) {
    return { file, width, height };
  }
  const scale = Math.min(1, max / Math.max(width, height));
  width = Math.round(width * scale);
  height = Math.round(height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, width, height);
  const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
  const blob = await canvasToBlob(canvas, type, 0.85);
  if (blob.size >= file.size) return { file, width: img.naturalWidth, height: img.naturalHeight };
  const name = type === 'image/jpeg' ? file.name.replace(/\.(png|webp|jpeg)$/i, '.jpg') : file.name;
  return { file: new File([blob], name, { type }), width, height };
}

export function isImageType(type: string | null | undefined) {
  return !!type && /^image\/(jpeg|png|gif|webp|avif|bmp)$/i.test(type);
}

export function isVideoType(type: string | null | undefined) {
  return !!type && /^video\/(mp4|webm|ogg|quicktime)$/i.test(type);
}

export function isAudioType(type: string | null | undefined) {
  return !!type && type.startsWith('audio/');
}
