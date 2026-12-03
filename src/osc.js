// Minimal OSC 1.0 encoder/decoder (strings, int32, float32, true/false/nil).
'use strict';

function pad4(n) { return (4 - (n % 4)) % 4; }

function encString(s) {
  const b = Buffer.from(String(s), 'utf8');
  return Buffer.concat([b, Buffer.alloc(1 + pad4(b.length + 1))]);
}

// args: [{type:'s'|'i'|'f'|'T'|'F'|'N', value}]
function encode(address, args = []) {
  let tags = ',';
  const parts = [];
  for (const a of args) {
    switch (a.type) {
      case 'i': { tags += 'i'; const b = Buffer.alloc(4); b.writeInt32BE(a.value | 0); parts.push(b); break; }
      case 'f': { tags += 'f'; const b = Buffer.alloc(4); b.writeFloatBE(Number(a.value)); parts.push(b); break; }
      case 'T': tags += 'T'; break;
      case 'F': tags += 'F'; break;
      case 'N': tags += 'N'; break;
      default: tags += 's'; parts.push(encString(a.value));
    }
  }
  return Buffer.concat([encString(address), encString(tags), ...parts]);
}

function readString(buf, off) {
  let end = off;
  while (end < buf.length && buf[end] !== 0) end++;
  const s = buf.toString('utf8', off, end);
  return [s, end + 1 + pad4(end + 1 - off)];
}

// Returns a list of {address, args:[values]} (bundles flattened).
function decode(buf) {
  if (buf.length >= 8 && buf.toString('ascii', 0, 7) === '#bundle') {
    const out = [];
    let off = 16;
    while (off + 4 <= buf.length) {
      const size = buf.readInt32BE(off); off += 4;
      out.push(...decode(buf.subarray(off, off + size)));
      off += size;
    }
    return out;
  }
  let [address, off] = readString(buf, 0);
  const args = [];
  if (off < buf.length && buf[off] === 0x2c) {
    let tags; [tags, off] = readString(buf, off);
    for (const t of tags.slice(1)) {
      if (t === 'i') { args.push(buf.readInt32BE(off)); off += 4; }
      else if (t === 'f') { args.push(buf.readFloatBE(off)); off += 4; }
      else if (t === 'd') { args.push(buf.readDoubleBE(off)); off += 8; }
      else if (t === 'h') { args.push(Number(buf.readBigInt64BE(off))); off += 8; }
      else if (t === 's' || t === 'S') { let s; [s, off] = readString(buf, off); args.push(s); }
      else if (t === 'b') { const n = buf.readInt32BE(off); off += 4 + n + pad4(n); args.push(null); }
      else if (t === 'T') args.push(true);
      else if (t === 'F') args.push(false);
      else if (t === 'N') args.push(null);
    }
  }
  return [{ address, args }];
}

// Parse an argument line typed by the user, e.g.  "501.1503" 1 0.5 hello
// Quoted -> string, integer -> int, decimal -> float, true/false, otherwise string.
function parseArgs(text) {
  const out = [];
  const re = /"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|(\S+)/g;
  let m;
  while ((m = re.exec(String(text || ''))) !== null) {
    if (m[1] !== undefined) out.push({ type: 's', value: m[1].replace(/\\(.)/g, '$1') });
    else if (m[2] !== undefined) out.push({ type: 's', value: m[2].replace(/\\(.)/g, '$1') });
    else {
      const t = m[3];
      if (/^-?\d+$/.test(t)) out.push({ type: 'i', value: parseInt(t, 10) });
      else if (/^-?\d*\.\d+$/.test(t)) out.push({ type: 'f', value: parseFloat(t) });
      else if (t === 'true') out.push({ type: 'T' });
      else if (t === 'false') out.push({ type: 'F' });
      else out.push({ type: 's', value: t });
    }
  }
  return out;
}

module.exports = { encode, decode, parseArgs };
