// Synthetic image containers for Content Credentials detection tests.
const zlib = require("zlib");

function crc32(buf) {
  let c, crc = 0xFFFFFFFF;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xFF;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png({ withC2PA } = {}) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(1, 0); ihdr.writeUInt32BE(1, 4); ihdr[8] = 8; ihdr[9] = 6;
  const idat = zlib.deflateSync(Buffer.from([0, 255, 0, 0, 255]));
  const parts = [Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), pngChunk("IHDR", ihdr)];
  if (withC2PA) parts.push(pngChunk("caBX", jumbf()));
  parts.push(pngChunk("IDAT", idat), pngChunk("IEND", Buffer.alloc(0)));
  return Buffer.concat(parts);
}
// Minimal JUMBF superbox with a "c2pa" label, enough to look like a manifest store.
function jumbf() {
  const label = Buffer.from("c2pa\0", "latin1");
  const jumd = Buffer.concat([Buffer.alloc(16, 0), Buffer.from([3]), label]);
  const jumdBox = box("jumd", jumd);
  return box("jumb", jumdBox);
}
function box(type, payload) {
  const size = Buffer.alloc(4); size.writeUInt32BE(8 + payload.length);
  return Buffer.concat([size, Buffer.from(type, "latin1"), payload]);
}
function jpegSegment(marker, payload) {
  const len = Buffer.alloc(2); len.writeUInt16BE(payload.length + 2);
  return Buffer.concat([Buffer.from([0xFF, marker]), len, payload]);
}
function jpeg({ withC2PA } = {}) {
  const parts = [Buffer.from([0xFF, 0xD8])];
  parts.push(jpegSegment(0xE0, Buffer.from("JFIF\0\x01\x01\0\0\x01\0\x01\0\0", "latin1")));
  if (withC2PA) {
    // APP11: "JP" + CBox(2) + En(2) + Z(4) + JUMBF box
    const head = Buffer.concat([Buffer.from("JP", "latin1"), Buffer.from([0, 1, 0, 1, 0, 0, 0, 1])]);
    parts.push(jpegSegment(0xEB, Buffer.concat([head, jumbf()])));
  }
  parts.push(jpegSegment(0xDB, Buffer.alloc(65, 1)));
  parts.push(Buffer.from([0xFF, 0xDA, 0, 8, 1, 1, 0, 0, 63, 0]), Buffer.from([0, 0, 0]), Buffer.from([0xFF, 0xD9]));
  return Buffer.concat(parts);
}
function webp({ withC2PA } = {}) {
  const chunks = [];
  const vp8x = Buffer.alloc(10); chunks.push(riffChunk("VP8X", vp8x));
  if (withC2PA) chunks.push(riffChunk("C2PA", jumbf()));
  chunks.push(riffChunk("VP8 ", Buffer.alloc(20)));
  const body = Buffer.concat(chunks);
  const size = Buffer.alloc(4); size.writeUInt32LE(4 + body.length);
  return Buffer.concat([Buffer.from("RIFF", "latin1"), size, Buffer.from("WEBP", "latin1"), body]);
}
function riffChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32LE(data.length);
  return Buffer.concat([Buffer.from(type, "latin1"), len, data, data.length & 1 ? Buffer.alloc(1) : Buffer.alloc(0)]);
}
module.exports = { png, jpeg, webp };
