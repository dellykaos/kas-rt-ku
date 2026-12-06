export const maxReceiptBytes = 2 * 1024 * 1024;
export const maxReceiptDimension = 1600;

export type PreparedReceiptImage = {
  blob: Blob;
  size: number;
  width: number;
  height: number;
};

function canvasToBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
}

export async function prepareReceiptImage(file: File): Promise<PreparedReceiptImage> {
  if (!['image/jpeg', 'image/jpg', 'image/png'].includes(file.type)) {
    throw new Error('Foto nota harus berupa JPEG atau PNG.');
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('Foto nota tidak dapat dibaca. Coba foto lain.');
  }

  try {
    const scale = Math.min(1, maxReceiptDimension / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Kompresi foto tidak tersedia di browser ini.');
    }
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);

    for (const quality of [0.88, 0.78, 0.68, 0.56, 0.44]) {
      const blob = await canvasToBlob(canvas, quality);
      if (blob && blob.size <= maxReceiptBytes) {
        return { blob, size: blob.size, width, height };
      }
    }
    throw new Error('Foto nota tetap lebih besar dari 2 MB setelah dikompresi. Coba foto dengan resolusi lebih kecil.');
  } finally {
    bitmap.close();
  }
}
