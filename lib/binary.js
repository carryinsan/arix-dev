import { deflateRawSync, inflateRawSync, gzipSync, gunzipSync, brotliCompressSync, brotliDecompressSync, deflateSync, inflateSync } from 'node:zlib';
import { Buffer } from 'node:buffer';

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[n] = c >>> 0;
}
export function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function safeArchiveName(name) {
  const n = String(name || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!n || n.split('/').some((p) => p === '..' || p === '.' || p === '')) throw new Error(`Unsafe archive path: ${name}`);
  if (n.includes('\0') || Buffer.byteLength(n) > 240) throw new Error('Invalid archive path');
  return n;
}

function dosDateTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  return {
    time: ((date.getHours() & 31) << 11) | ((date.getMinutes() & 63) << 5) | (Math.floor(date.getSeconds() / 2) & 31),
    date: (((year - 1980) & 127) << 9) | (((date.getMonth() + 1) & 15) << 5) | (date.getDate() & 31),
  };
}

export function makeZip(entries, options = {}) {
  if (!Array.isArray(entries) || entries.length === 0) throw new Error('ZIP requires at least one file');
  if (entries.length > 1000) throw new Error('ZIP file count limit exceeded');
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  let totalRaw = 0;
  const now = options.date instanceof Date ? options.date : new Date('2026-01-01T00:00:00Z');
  const stamp = dosDateTime(now);

  for (const entry of entries) {
    const name = safeArchiveName(entry.name);
    const nameBuf = Buffer.from(name, 'utf8');
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data ?? ''), entry.encoding || 'utf8');
    totalRaw += raw.length;
    if (totalRaw > (options.maxUncompressedBytes || 20 * 1024 * 1024)) throw new Error('ZIP uncompressed size limit exceeded');
    const method = entry.store ? 0 : 8;
    const compressed = method === 0 ? raw : deflateRawSync(raw, { level: 6 });
    const checksum = crc32(raw);
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(stamp.time, 10);
    local.writeUInt16LE(stamp.date, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);
    localParts.push(local, compressed);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x031E, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(stamp.time, 12);
    central.writeUInt16LE(stamp.date, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centralParts.push(central);
    offset += local.length + compressed.length;
  }
  const centralDir = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDir.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, centralDir, end]);
}

export function validateZip(buffer) {
  const b = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (b.length < 22) throw new Error('ZIP is too small');
  let eocd = -1;
  const min = Math.max(0, b.length - 65557);
  for (let i = b.length - 22; i >= min; i--) {
    if (b.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('ZIP end-of-central-directory record not found');
  const count = b.readUInt16LE(eocd + 10);
  const centralSize = b.readUInt32LE(eocd + 12);
  let pos = b.readUInt32LE(eocd + 16);
  if (count > 1000 || pos + centralSize > b.length) throw new Error('Invalid ZIP central directory');
  const files = [];
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (pos + 46 > b.length) throw new Error('Truncated ZIP central directory');
    if (b.readUInt32LE(pos) !== 0x02014b50) throw new Error('Invalid ZIP central directory entry');
    const method = b.readUInt16LE(pos + 10);
    const expectedCrc = b.readUInt32LE(pos + 16);
    const csize = b.readUInt32LE(pos + 20);
    const usize = b.readUInt32LE(pos + 24);
    const nameLen = b.readUInt16LE(pos + 28);
    const extraLen = b.readUInt16LE(pos + 30);
    const commentLen = b.readUInt16LE(pos + 32);
    const localOffset = b.readUInt32LE(pos + 42);
    if (pos + 46 + nameLen + extraLen + commentLen > b.length) throw new Error('Truncated ZIP central directory entry');
    const name = b.toString('utf8', pos + 46, pos + 46 + nameLen);
    if (name.startsWith('/') || name.split('/').includes('..')) throw new Error('Unsafe path in ZIP');
    if (usize > 20 * 1024 * 1024 || total + usize > 40 * 1024 * 1024) throw new Error('ZIP expansion limit exceeded');
    if (localOffset + 30 > b.length) throw new Error('Invalid ZIP local header offset');
    if (b.readUInt32LE(localOffset) !== 0x04034b50) throw new Error('Invalid ZIP local header');
    const localNameLen = b.readUInt16LE(localOffset + 26);
    const localExtraLen = b.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const comp = b.subarray(dataStart, dataStart + csize);
    if (comp.length !== csize) throw new Error('Truncated ZIP entry');
    let data;
    if (method === 0) data = comp;
    else if (method === 8) data = inflateRawSync(comp, { maxOutputLength: 20 * 1024 * 1024 });
    else throw new Error(`Unsupported ZIP compression method: ${method}`);
    if (data.length !== usize || crc32(data) !== expectedCrc) throw new Error(`ZIP integrity check failed: ${name}`);
    total += usize;
    files.push({ name, size: usize, crc32: expectedCrc.toString(16).padStart(8, '0') });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return { valid: true, format: 'zip', fileCount: files.length, totalUncompressedBytes: total, files };
}

function octal(value, width) { return `${Math.max(0, value).toString(8).padStart(width - 1, '0')}\0`; }
export function makeTar(entries) {
  if (!Array.isArray(entries) || entries.length === 0) throw new Error('TAR requires at least one file');
  if (entries.length > 1000) throw new Error('TAR file count limit exceeded');
  const chunks = [];
  let total = 0;
  for (const entry of entries) {
    const name = safeArchiveName(entry.name);
    if (Buffer.byteLength(name) > 100) throw new Error(`TAR path too long: ${name}`);
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data ?? ''), 'utf8');
    total += data.length;
    if (total > 20 * 1024 * 1024) throw new Error('TAR size limit exceeded');
    const h = Buffer.alloc(512);
    h.write(name, 0, 100, 'utf8');
    h.write(octal(entry.mode || 0o644, 8), 100, 8, 'ascii');
    h.write(octal(0, 8), 108, 8, 'ascii');
    h.write(octal(0, 8), 116, 8, 'ascii');
    h.write(octal(data.length, 12), 124, 12, 'ascii');
    h.write(octal(0, 12), 136, 12, 'ascii');
    h.fill(0x20, 148, 156);
    h.write('0', 156, 1, 'ascii');
    h.write('ustar\0', 257, 6, 'ascii');
    h.write('00', 263, 2, 'ascii');
    let sum = 0;
    for (const byte of h) sum += byte;
    h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');
    chunks.push(h, data);
    const pad = (512 - (data.length % 512)) % 512;
    if (pad) chunks.push(Buffer.alloc(pad));
  }
  chunks.push(Buffer.alloc(1024));
  return Buffer.concat(chunks);
}

export function validateTar(buffer) {
  const b = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  let pos = 0; let count = 0; let total = 0; const files = [];
  while (pos + 512 <= b.length) {
    const h = b.subarray(pos, pos + 512);
    if (h.every((v) => v === 0)) break;
    const name = h.toString('utf8', 0, 100).replace(/\0.*$/, '');
    const rawSize = h.toString('ascii', 124, 136).replace(/\0.*$/, '').trim();
    const size = Number.parseInt(rawSize || '0', 8);
    if (!Number.isFinite(size) || size < 0 || size > 20 * 1024 * 1024 || pos + 512 + size > b.length) throw new Error('Invalid TAR entry size');
    const stored = h.toString('ascii', 148, 156).trim().replace(/\0/g, '');
    const copy = Buffer.from(h); copy.fill(0x20, 148, 156);
    const actual = [...copy].reduce((a, v) => a + v, 0);
    if (stored && Number.parseInt(stored, 8) !== actual) throw new Error(`TAR header checksum failed: ${name}`);
    if (name.startsWith('/') || name.split('/').includes('..')) throw new Error('Unsafe path in TAR');
    total += size; count++;
    files.push({ name, size });
    pos += 512 + Math.ceil(size / 512) * 512;
    if (count > 1000 || total > 40 * 1024 * 1024) throw new Error('TAR integrity limits exceeded');
  }
  if (count === 0) throw new Error('No TAR entries found');
  return { valid: true, format: 'tar', fileCount: count, totalUncompressedBytes: total, files };
}

export const compression = {
  gzip: (b) => gzipSync(b, { level: 6 }),
  deflate: (b) => deflateSync(b, { level: 6 }),
  brotli: (b) => brotliCompressSync(b),
};
export const decompression = { gzip: gunzipSync, deflate: inflateSync, brotli: brotliDecompressSync };
