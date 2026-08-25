/* ตัวเข้ารหัสฝั่งหน้าเว็บ ให้ตรงกับ sealCh/openCh ของเซิร์ฟเวอร์
   เขียนเป็น SHA-256 ล้วน ๆ เพราะหน้าจอที่เปิดผ่าน http ในวง LAN ใช้ crypto.subtle ไม่ได้ */
(function (global) {
  'use strict';

  var K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];

  function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }

  /** SHA-256: Uint8Array -> Uint8Array(32) */
  function sha256(bytes) {
    var len = bytes.length;
    var bitLenHi = Math.floor(len / 536870912);       // len * 8 / 2^32
    var bitLenLo = (len * 8) >>> 0;
    var total = ((len + 9 + 63) >> 6) << 6;
    var m = new Uint8Array(total);
    m.set(bytes);
    m[len] = 0x80;
    var dv = new DataView(m.buffer);
    dv.setUint32(total - 8, bitLenHi);
    dv.setUint32(total - 4, bitLenLo);

    var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var w = new Uint32Array(64);

    for (var off = 0; off < total; off += 64) {
      var i;
      for (i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4);
      for (i = 16; i < 64; i++) {
        var x = w[i - 15], y = w[i - 2];
        var s0 = rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3);
        var s1 = rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (i = 0; i < 64; i++) {
        var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        var ch = (e & f) ^ (~e & g);
        var t1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
        var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        var maj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
      H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
    }
    var out = new Uint8Array(32);
    var odv = new DataView(out.buffer);
    for (var j = 0; j < 8; j++) odv.setUint32(j * 4, H[j]);
    return out;
  }

  /** HMAC-SHA256 */
  function hmac(key, msg) {
    var k = key;
    if (k.length > 64) k = sha256(k);
    var pad = new Uint8Array(64);
    pad.set(k);
    var inner = new Uint8Array(64 + msg.length);
    var outer = new Uint8Array(64 + 32);
    var i;
    for (i = 0; i < 64; i++) { inner[i] = pad[i] ^ 0x36; outer[i] = pad[i] ^ 0x5c; }
    inner.set(msg, 64);
    var ih = sha256(inner);
    outer.set(ih, 64);
    return sha256(outer);
  }

  function concat() {
    var total = 0, i;
    for (i = 0; i < arguments.length; i++) total += arguments[i].length;
    var out = new Uint8Array(total), off = 0;
    for (i = 0; i < arguments.length; i++) { out.set(arguments[i], off); off += arguments[i].length; }
    return out;
  }

  function label(str) {
    var out = new Uint8Array(str.length);
    for (var i = 0; i < str.length; i++) out[i] = str.charCodeAt(i);
    return out;
  }

  function sub(key, name) { return sha256(concat(key, label(name))); }

  function u32be(n) {
    var b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, n >>> 0);
    return b;
  }

  function keystream(encKey, nonce, len) {
    var out = new Uint8Array(len), off = 0, ctr = 0;
    while (off < len) {
      var blk = hmac(encKey, concat(nonce, u32be(ctr++)));
      var take = Math.min(32, len - off);
      out.set(blk.subarray(0, take), off);
      off += take;
    }
    return out;
  }

  var enc = new TextEncoder();
  var dec = new TextDecoder();

  function b64u(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function unb64u(str) {
    var s = String(str).replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var bin = atob(s);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function hexToBytes(hex) {
    var out = new Uint8Array(hex.length / 2);
    for (var i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
    return out;
  }

  function seal(key, obj) {
    var encKey = sub(key, 'enc');
    var macKey = sub(key, 'mac');
    var nonce = new Uint8Array(12);
    (global.crypto || global.msCrypto).getRandomValues(nonce);
    var pt = enc.encode(JSON.stringify(obj));
    var ks = keystream(encKey, nonce, pt.length);
    var ct = new Uint8Array(pt.length);
    for (var i = 0; i < pt.length; i++) ct[i] = pt[i] ^ ks[i];
    var tag = hmac(macKey, concat(nonce, ct)).subarray(0, 16);
    return b64u(concat(nonce, tag, ct));
  }

  function open(key, str) {
    var raw = unb64u(str);
    if (raw.length < 28) throw new Error('ข้อมูลตอบกลับไม่ถูกต้อง');
    var encKey = sub(key, 'enc');
    var macKey = sub(key, 'mac');
    var nonce = raw.subarray(0, 12);
    var tag = raw.subarray(12, 28);
    var ct = raw.subarray(28);
    var expect = hmac(macKey, concat(nonce, ct)).subarray(0, 16);
    for (var i = 0; i < 16; i++) {
      if (tag[i] !== expect[i]) throw new Error('ลายเซ็นข้อมูลไม่ถูกต้อง');
    }
    var ks = keystream(encKey, nonce, ct.length);
    var pt = new Uint8Array(ct.length);
    for (var j = 0; j < ct.length; j++) pt[j] = ct[j] ^ ks[j];
    return JSON.parse(dec.decode(pt));
  }

  global.FSX = { sha256: sha256, hmac: hmac, seal: seal, open: open, hexToBytes: hexToBytes, b64u: b64u };
})(window);
