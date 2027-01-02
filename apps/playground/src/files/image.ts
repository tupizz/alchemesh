/** What a PNG or a JPEG says about itself in its first bytes. */

/** The most points along a side. Phones and older cards take no more. */
const MOST = 8192;

export interface Sides {
  width: number;
  height: number;
}

/** Fails, in words for a person, when no script can use the image. */
export function sidesOf(bytes: Uint8Array): Sides {
  const sides = png(bytes) ?? jpeg(bytes);
  if (!sides) throw new Error("it is no PNG or JPEG inside, whatever its name says. Save it again as one of them.");
  if (Math.max(sides.width, sides.height) > MOST) throw new Error(`it is ${sides.width} × ${sides.height} points. Make it ${MOST.toLocaleString("en")} or less on each side.`);
  return sides;
}

function png(bytes: Uint8Array): Sides | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 24 || view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a) return null;
  return some(view.getUint32(16), view.getUint32(20));
}

function jpeg(bytes: Uint8Array): Sides | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 4 || view.getUint16(0) !== 0xffd8) return null;
  for (let at = 2; at + 9 <= bytes.length && bytes[at] === 0xff; ) {
    const mark = bytes[at + 1];
    // A mark can have more of the same byte before it.
    if (mark === 0xff) at++;
    else if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return some(view.getUint16(at + 7), view.getUint16(at + 5));
    else at += 2 + view.getUint16(at + 2);
  }
  return null;
}

const some = (width: number, height: number): Sides | null => (width && height ? { width, height } : null);

/** Keep the paint under a label only where it can show. Read a strip at a time, even on a large wall. */
export function showsPaint(bitmap: ImageBitmap, bytes: Uint8Array): boolean {
  if (!png(bytes)) return false;
  const { width, height } = bitmap;
  const rows = Math.min(128, height);
  const ctx = new OffscreenCanvas(width, rows).getContext("2d", { willReadFrequently: true });
  if (!ctx) return false;
  ctx.globalCompositeOperation = "copy";
  for (let y = 0; y < height; y += rows) {
    ctx.drawImage(bitmap, 0, -y);
    const { data } = ctx.getImageData(0, 0, width, Math.min(height - y, rows));
    for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
  }
  return false;
}
