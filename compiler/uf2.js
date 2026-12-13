// RP2040 flash images use *physical* load addresses, including initialized RAM.
// Keep the top 64 KiB for LittleFS and the last 4 KiB for EEPROM.
const flash = 0x10000000;
const flashEnd = flash + 2 * 1024 * 1024 - 68 * 1024;
const pageSize = 256;

export function toUF2(elf) {
  const view = new DataView(elf.buffer, elf.byteOffset, elf.byteLength);
  const u32 = offset => view.getUint32(offset, true);
  const u16 = offset => view.getUint16(offset, true);
  if (elf.length < 52 || u32(0) !== 0x464c457f || elf[4] !== 1 || elf[5] !== 1 ||
      u16(16) !== 2 || u16(18) !== 40 || u16(42) !== 32) {
    throw Error('Expected a 32-bit ARM executable.');
  }
  const pages = new Map();
  for (let i = 0; i < u16(44); i++) {
    const ph = u32(28) + 32 * i;
    if (u32(ph) !== 1 || !u32(ph + 16)) continue;
    const offset = u32(ph + 4), addr = u32(ph + 12), size = u32(ph + 16);
    if (offset + size > elf.length || addr < flash || addr + size > flashEnd) {
      throw Error('Invalid load segment or sketch too large for the Pico flash partition.');
    }
    for (let pos = 0; pos < size;) {
      const start = (addr + pos) & ~(pageSize - 1);
      const within = addr + pos - start;
      const count = Math.min(pageSize - within, size - pos);
      if (!pages.has(start)) pages.set(start, new Uint8Array(pageSize));
      pages.get(start).set(elf.subarray(offset + pos, offset + pos + count), within);
      pos += count;
    }
  }

  const boot = pages.get(flash), vectors = pages.get(flash + pageSize);
  if (!boot || !vectors) throw Error('Missing RP2040 boot block or vector table.');
  let crc = 0xffffffff;
  for (let i = 0; i < 252; i++) {
    crc ^= boot[i] << 24;
    for (let bit = 0; bit < 8; bit++) crc = (crc << 1) ^ (crc < 0 ? 0x04c11db7 : 0);
  }
  if ((crc >>> 0) !== new DataView(boot.buffer).getUint32(252, true)) {
    throw Error('Boot block checksum mismatch.');
  }
  const table = new DataView(vectors.buffer);
  const sp = table.getUint32(0, true), pc = table.getUint32(4, true);
  if (sp < 0x20000000 || sp > 0x20042000 || !(pc & 1) || !pages.has(pc & ~255)) {
    throw Error('Invalid Pico startup vectors.');
  }

  const uf2 = new Uint8Array(pages.size * 512);
  const out = new DataView(uf2.buffer);
  [...pages.keys()].sort((a, b) => a - b).forEach((addr, index) => {
    const base = index * 512;
    const header = [0x0a324655, 0x9e5d5157, 0x2000, addr, pageSize, index, pages.size, 0xe48bff56];
    header.forEach((value, i) => out.setUint32(base + i * 4, value, true));
    uf2.set(pages.get(addr), base + 32);
    out.setUint32(base + 508, 0x0ab16f30, true);
  });
  return uf2;
}
