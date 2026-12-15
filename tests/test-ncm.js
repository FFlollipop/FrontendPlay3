/**
 * test-ncm.js — .ncm 解密正确性（容器往返）
 *
 * 做法：先用 Node 的 crypto 按 .ncm 容器格式**加密**一份假音频，再让插件解密，
 * 逐字节比对。这样验证的不是「代码看起来对」，而是真的往返一致。
 *
 * 覆盖：
 *   1. 同步 decryptNcm 往返；
 *   2. parse() 的音频区偏移/长度；
 *   3. meta 解析（META_KEY + AES + base64 + UTF-8）；
 *   4. 协作式分片解密（chunked）结果与同步一致，进度单调收敛到 1；
 *   5. 旧契约 window.NCMDecrypt.decryptNcm 仍可用（兼容 0.1.x 调用方）；
 *   6. 非 .ncm 数据必须抛出可识别错误（供上游回退原生）；
 *   7. Worker 源码（buildWorkerSource 生成）在独立上下文中真的能解密；
 *   8. ID3/mp3 嗅探。
 *
 * License: GPL-3.0-or-later
 */
"use strict";

var path = require("path");
var vm = require("vm");
var crypto = require("crypto");
var assert = require("assert");
var fake = require("./fake-host");

var PKG = path.join(__dirname, "..");

var CORE_KEY = Buffer.from("hzHRAmso5kInbaxW", "binary");
var META_KEY = Buffer.from([0x23, 0x31, 0x34, 0x6c, 0x6a, 0x6b, 0x5f, 0x21, 0x5c, 0x5d, 0x26, 0x30, 0x55, 0x3c, 0x27, 0x28]);
var KEY_DATA = "0123456789abcdef";

function ecbEncrypt(key, data) {
    var c = crypto.createCipheriv("aes-128-ecb", key, null);
    c.setAutoPadding(true);
    return Buffer.concat([c.update(data), c.final()]);
}

/** 与插件实现一致（KSA + NCM 专用 PRGA），用于生成加密数据 */
function keyBoxOf(keyData) {
    var box = new Uint8Array(256);
    for (var i = 0; i < 256; i++) box[i] = i;
    var j = 0;
    var klen = keyData.length || 1;
    for (var i2 = 0; i2 < 256; i2++) {
        j = (box[i2] + j + keyData[i2 % klen]) & 255;
        var t = box[i2]; box[i2] = box[j]; box[j] = t;
    }
    var out = new Uint8Array(256);
    for (var n = 0; n < 256; n++) {
        var i3 = (n + 1) & 255;
        var si = box[i3];
        var sj = box[(i3 + si) & 255];
        out[n] = box[(si + sj) & 255];
    }
    return out;
}

/**
 * 构造一个 .ncm 容器。
 * 布局：magic(8) ver(2) keyLen(4) keyCipher[^0x64] metaLen(4) meta
 *        crc(4) 0x01(1) frameLen(4) cover(frameLen) pad(4) audio[^keyBox]
 */
function buildNcm(audio, opts) {
    opts = opts || {};
    var keyCipher = ecbEncrypt(CORE_KEY, Buffer.concat([Buffer.from("neteasecloudmusic", "binary"), Buffer.from(KEY_DATA, "binary")]));
    for (var i = 0; i < keyCipher.length; i++) keyCipher[i] ^= 0x64;

    var metaCipher = Buffer.alloc(0);
    if (opts.meta) {
        var inner = Buffer.from(JSON.stringify(opts.meta), "utf8").toString("base64");
        metaCipher = ecbEncrypt(META_KEY, Buffer.from("163 key(Don't modify):" + inner, "binary"));
    }

    var cover = Buffer.from("JFIFFAKE", "binary");
    var head = Buffer.alloc(10);
    head.write("CTENFDAM", 0, "binary");
    head[8] = 0x01;
    head[9] = 0x70;

    var lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32LE(keyCipher.length, 0);
    var metaLen = Buffer.alloc(4);
    metaLen.writeUInt32LE(metaCipher.length, 0);

    var coverHead = Buffer.alloc(9);
    coverHead[4] = 0x01;
    coverHead.writeUInt32LE(cover.length, 5);

    var box = keyBoxOf(new Uint8Array(Buffer.from(KEY_DATA, "binary")));
    var enc = Buffer.alloc(audio.length);
    for (var k = 0; k < audio.length; k++) enc[k] = audio[k] ^ box[k & 255];

    var buf = Buffer.concat([head, lenBuf, keyCipher, metaLen, metaCipher, coverHead, cover, Buffer.alloc(4), enc]);
    // 构造侧独立计算音频区起始偏移，供 parse() 交叉校验
    buf.audioOffset = 10 + 4 + keyCipher.length + 4 + metaCipher.length + 9 + cover.length + 4;
    return buf;
}

function flacPayload(bytes) {
    var b = Buffer.alloc(bytes);
    b.write("fLaC", 0, "binary");
    for (var i = 4; i < bytes; i++) b[i] = (i * 37 + 11) & 0xff;
    return b;
}

module.exports = async function run(t) {
    var host = fake.createSandbox([path.join(PKG, "fp3-ncm.js")], { quiet: true });
    var win = host.window;
    var NCM = win.__FP3_NCM__;
    var ASYNC = win.__FP3_NCM_ASYNC__;

    try {
        var audio = flacPayload(300000);
        var meta = { musicName: "测试曲目", artist: [["某歌手", 12345]], bitrate: 999000 };
        var ncm = buildNcm(audio, { meta: meta });
        var ab = ncm.buffer.slice(ncm.byteOffset, ncm.byteOffset + ncm.byteLength);

        // ---- 1. 同步往返 ----
        var r1 = NCM.decryptNcm(ab);
        assert.strictEqual(r1.format, "flac", "格式嗅探应为 flac");
        assert.strictEqual(r1.mime, "audio/flac");
        assert.strictEqual(r1.audio.length, audio.length, "解密音频长度应与原文一致");
        assert.ok(Buffer.from(r1.audio).equals(audio), "解密音频必须与原文逐字节一致");
        t.ok("同步 decryptNcm 往返一致（" + audio.length + " 字节，耗时 " + r1.durationMs + "ms）");

        // ---- 2. parse 偏移 ----
        var p = NCM.parse(ab);
        assert.strictEqual(p.audioOffset, ncm.audioOffset, "音频区起始偏移应为容器头长度（实际 " + p.audioOffset + " vs 构造侧 " + ncm.audioOffset + "）");
        assert.strictEqual(p.audioLength, audio.length);
        t.ok("parse() 音频区偏移/长度正确（offset=" + p.audioOffset + "）");

        // ---- 3. meta ----
        var pm = NCM.parse(ab, { parseMeta: true });
        assert.ok(pm.meta, "meta 应能解析（META_KEY+AES+base64）");
        assert.strictEqual(pm.meta.musicName, "测试曲目", "meta 中文应正确解码");
        t.ok("meta 解析正确（musicName=" + pm.meta.musicName + "）");

        // ---- 4. 分片异步 ----
        var progress = [];
        var r2 = await ASYNC.decryptNcmChunked(ab, {
            chunkBytes: 65536,
            onProgress: function (frac) { progress.push(frac); }
        });
        assert.ok(Buffer.from(r2.audio).equals(audio), "分片解密结果必须与同步一致");
        assert.strictEqual(r2.format, "flac");
        assert.ok(progress.length >= 4, "分片应产生多次进度回调，实际 " + progress.length);
        assert.strictEqual(progress[progress.length - 1], 1, "最后一次进度应为 1");
        for (var i = 1; i < progress.length; i++) {
            assert.ok(progress[i] >= progress[i - 1], "进度必须单调不减");
        }
        t.ok("分片解密与同步结果一致（" + progress.length + " 次进度回调）");

        // ---- 5. 旧契约 ----
        assert.strictEqual(typeof win.NCMDecrypt.decryptNcm, "function", "旧契约 NCMDecrypt 必须保留");
        assert.strictEqual(win.NCMDecrypt.decryptNcm(ab).format, "flac");
        t.ok("旧契约 window.NCMDecrypt.decryptNcm 仍可用");

        // ---- 6. 非 ncm 报错 ----
        var badErr = null;
        try {
            NCM.decryptNcm(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]).buffer);
        } catch (e) { badErr = e; }
        assert.ok(badErr, "非 .ncm 数据必须抛出异常");
        assert.ok(/not ncm/.test(badErr.message), "错误信息应含 not ncm，实际：" + badErr.message);
        t.ok("非 .ncm 数据正确抛错（" + badErr.message + "）");

        // ---- 7. Worker 源码可执行 ----
        var workerSrc = ASYNC.buildWorkerSource(String(win.__FP3_NCM_FACTORY__));
        var posted = [];
        var wsb = {
            self: null,
            console: { log: function () { }, warn: function () { }, error: function () { } },
            Uint8Array: Uint8Array, Float32Array: Float32Array, ArrayBuffer: ArrayBuffer, DataView: DataView,
            Math: Math, JSON: JSON, String: String, Number: Number, Object: Object, Array: Array, Error: Error,
            isFinite: isFinite, parseInt: parseInt, parseFloat: parseFloat,
            atob: function (s) { return Buffer.from(s, "base64").toString("binary"); },
            TextDecoder: TextDecoder,
            performance: { now: function () { return 0; } }
        };
        wsb.self = wsb;
        vm.createContext(wsb);
        vm.runInContext(workerSrc, wsb, { filename: "ncm-worker.js" });
        wsb.self.postMessage = function (msg) { posted.push(msg); };
        wsb.self.onmessage({ data: { type: "decrypt", id: "j1", buffer: ab } });
        assert.strictEqual(posted.length, 1, "worker 应回传一条消息");
        var msg = posted[0];
        assert.strictEqual(msg.type, "done", "worker 应返回 done，实际 " + msg.type + " " + (msg.message || ""));
        assert.strictEqual(msg.format, "flac");
        assert.ok(Buffer.from(new Uint8Array(msg.buffer)).equals(audio), "Worker 解密结果必须与原文一致");
        t.ok("Worker 源码可独立执行并正确解密（" + msg.byteLength + " 字节）");

        // ---- 8. mp3 嗅探 ----
        var mp3 = Buffer.alloc(4096);
        mp3[0] = 0x49; mp3[1] = 0x44; mp3[2] = 0x33;
        var ncmMp3 = buildNcm(mp3);
        var r3 = NCM.decryptNcm(ncmMp3.buffer.slice(ncmMp3.byteOffset, ncmMp3.byteOffset + ncmMp3.byteLength));
        assert.strictEqual(r3.format, "mp3");
        assert.strictEqual(r3.mime, "audio/mpeg");
        t.ok("非 flac（ID3）格式嗅探正确");
    } finally {
        host.dispose();
    }
};
