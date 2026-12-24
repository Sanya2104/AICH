// sources/server/icon.js
// Парсер .ico (BMP 32bpp) → RGBA Buffer для setWindowIcon.

/**
 * Парсер .ico → RGBA Buffer.
 * Поддерживает BMP-записи (32bpp). PNG-embedded записи не поддерживаются.
 */
export function parseIco(buf) {
  if (buf.length < 6 || buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1)
    throw new Error("Не ICO-файл");
  const count = buf.readUInt16LE(4);
  let best = null;
  for (let i = 0; i < count; i++) {
    const off = 6 + i * 16;
    if (off + 16 > buf.length) break;
    const w = buf[off] || 256;
    const h = buf[off + 1] || 256;
    const size = buf.readUInt32LE(off + 8);
    const offset = buf.readUInt32LE(off + 12);
    const entry = { w, h, size, offset };
    const data = buf.subarray(offset, offset + size);
    // PNG-встроенные записи не поддерживаются — пропускаем их,
    // выбираем самую крупную BMP 32bpp-запись.
    if (data[0] === 0x89 && data[1] === 0x50) continue;
    if (data.length < 40) continue;
    if (data.readUInt16LE(14) !== 32) continue;
    if (!best || w * h > best.w * best.h) best = entry;
  }
  if (!best) throw new Error("Нет подходящих BMP 32bpp записей в ICO");
  const data = buf.subarray(best.offset, best.offset + best.size);

  if (data.length < 40) throw new Error("BMP: заголовок обрезан");
  const bpp = data.readUInt16LE(14);
  if (bpp !== 32) throw new Error(`Неподдерживаемый bpp: ${bpp}`);
  const bw = data.readInt32LE(4);
  const bhRaw = data.readInt32LE(8);
  const maskRow = Math.floor((bw + 31) / 32) * 4;
  let bh = bhRaw;
  if (bhRaw === bw * 2) {
    const need = 40 + (bhRaw / 2) * bw * 4 + (bhRaw / 2) * maskRow;
    if (data.length >= need - 4) bh = bhRaw / 2;
  }
  const rgba = Buffer.alloc(bw * bh * 4);
  for (let y = 0; y < bh; y++) {
    const srcRow = 40 + (bh - 1 - y) * bw * 4;
    for (let x = 0; x < bw; x++) {
      const si = srcRow + x * 4;
      const di = (y * bw + x) * 4;
      rgba[di] = data[si + 2];
      rgba[di + 1] = data[si + 1];
      rgba[di + 2] = data[si];
      rgba[di + 3] = data[si + 3];
    }
  }
  return { rgba, width: bw, height: bh };
}
