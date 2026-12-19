/**
 * test-bridge.js — FP3 命令桥契约测试
 *
 * 这一层最容易出「听起来能播，但客户端状态错乱」的 bug，所以逐条对着契约测：
 *   1. .ncm：读文件 → 解密 → Blob URL → 新 Audio → 不调空 callback；
 *   2. 合成事件只走 registeredCalls（避免 3.x 双触发）；
 *   3. 杜比/MP4 原样透传给原生播放器（不抢）；
 *   4. .ncm 解密失败 → 回退原生，绝不静默挂住；
 *   5. 本地非 .ncm 的 mountFile 失败 → 同样回退原生；
 *   6. seek 竞态保护：刚 load 完（readyState<1）的 seek 被丢弃并合成结果；
 *   7. stop 拦截：暂停前端播放器，避免「一张碟停不下来」；
 *   8. ObjectURL 随播放器销毁被回收（不泄漏 60MB Blob）。
 *
 * License: GPL-3.0-or-later
 */
"use strict";

var path = require("path");
var crypto = require("crypto");
var assert = require("assert");
var fake = require("./fake-host");

var PKG = path.join(__dirname, "..");

// ---------------------------------------------------------------- .ncm 构造
var CORE_KEY = Buffer.from("hzHRAmso5kInbaxW", "binary");
var KEY_DATA = "0123456789abcdef";

function keyBoxOf(keyData) {
    var box = new Uint8Array(256);
    for (var i = 0; i < 256; i++) box[i] = i;
    var j = 0;
    for (var i2 = 0; i2 < 256; i2++) {
        j = (box[i2] + j + keyData[i2 % keyData.length]) & 255;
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

function buildNcmArrayBuffer(payload) {
    var c = crypto.createCipheriv("aes-128-ecb", CORE_KEY, null);
    var keyCipher = Buffer.concat([c.update(Buffer.concat([Buffer.from("neteasecloudmusic", "binary"), Buffer.from(KEY_DATA, "binary")])), c.final()]);
    for (var i = 0; i < keyCipher.length; i++) keyCipher[i] ^= 0x64;

    var head = Buffer.alloc(10);
    head.write("CTENFDAM", 0, "binary");
    head[8] = 0x01; head[9] = 0x70;

    var lenBuf = Buffer.alloc(4); lenBuf.writeUInt32LE(keyCipher.length, 0);
    var metaLen = Buffer.alloc(4); metaLen.writeUInt32LE(0, 0);
    var cover = Buffer.from("JFIFFAKE", "binary");
    var coverHead = Buffer.alloc(9); coverHead[4] = 0x01; coverHead.writeUInt32LE(cover.length, 5);

    var box = keyBoxOf(Buffer.from(KEY_DATA, "binary"));
    var enc = Buffer.alloc(payload.length);
    for (var k = 0; k < payload.length; k++) enc[k] = payload[k] ^ box[k & 255];

    var buf = Buffer.concat([head, lenBuf, keyCipher, metaLen, coverHead, cover, Buffer.alloc(4), enc]);
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}

function flacPayload(size) {
    var b = Buffer.alloc(size);
    b.write("fLaC", 0, "binary");
    for (var i = 4; i < size; i++) b[i] = (i * 17 + 3) & 0xff;
    return b;
}

// ---------------------------------------------------------------- 宿主启动
function boot(opts) {
    opts = opts || {};
    var files = ["fp-audio-bus.js", "fp3-ncm.js", "fp3-core.js", "fp3-audio.js", "fp3-bridge.js"].map(function (f) {
        return path.join(PKG, f);
    });
    var host = fake.createSandbox(files, {
        quiet: true,
        files: opts.fsFiles || {},
        failMount: !!opts.failMount,
        storage: opts.storage
    });
    // FP3.init() 之后注册，才走 FP3 的 registeredCalls 注册表（真机同理：插件 hook 后 UI 再注册）
    host.window.FP3Bridge.init();
    // 客户端「注册的」事件处理函数：合成的 onLoad/onPlayState/onPlayProgress 只应命中这里
    host.events.seen = { load: [], playState: [], progress: [], seek: [], volume: [] };
    host.window.channel.registerCall("audioplayer.onLoad", function () {
        host.events.seen.load.push(Array.prototype.slice.call(arguments));
    });
    host.window.channel.registerCall("audioplayer.onPlayState", function () {
        host.events.seen.playState.push(Array.prototype.slice.call(arguments));
    });
    host.window.channel.registerCall("audioplayer.onPlayProgress", function () {
        host.events.seen.progress.push(Array.prototype.slice.call(arguments));
    });
    host.window.channel.registerCall("audioplayer.onSeek", function () {
        host.events.seen.seek.push(Array.prototype.slice.call(arguments));
    });
    host.window.FP3Bridge.init();
    return host;
}

function originCalls(host, name) {
    return host.channel.__calls.filter(function (c) {
        return c.op === "call" && c.name === name;
    });
}

var TRACK_ID = "832241_MQDEEB";
var NCM_PATH = "C:\\CloudMusic\\VipSongsDownload\\track.ncm";

module.exports = async function run(t) {
    var hosts = [];
    function make(opts) {
        var h = boot(opts);
        hosts.push(h);
        return h;
    }

    try {
        // =========================================================== 1. .ncm
        var audio = flacPayload(120000);
        var fsFiles = {};
        fsFiles[NCM_PATH] = buildNcmArrayBuffer(audio);
        var h1 = make({ fsFiles: fsFiles });
        var bridge1 = h1.window.FP3Bridge;

        var clientLoadCalled = 0;
        var ret = h1.window.channel.call("audioplayer.load", function () { clientLoadCalled++; }, [
            TRACK_ID,
            { path: NCM_PATH, songId: 832241, playId: TRACK_ID, type: 0 }
        ]);
        // 与 0.1.x 一致：load 被接管时 return; （不返回 cancel 句柄、也不调 callback）
        assert.strictEqual(ret, undefined, "load 被接管时不应把原生返回值交给调用方");
        await h1.settle(30);

        var audios = h1.window.__audios;
        assert.ok(audios.length >= 1, ".ncm 路径应创建前端 Audio 元素");
        var el = audios[audios.length - 1];
        assert.ok(/^blob:/.test(el.src), "应使用 Blob URL 播放，实际 src=" + el.src);
        t.ok(".ncm → 解密后以 Blob URL 播放（" + el.src + "）");
        assert.strictEqual(clientLoadCalled, 0, "成功路径不允许调用空 callback（3.x 会判定网络断开）");
        t.ok("成功路径不调用空 callback（clientLoadCalled=0）");

        // canplay / loadedmetadata 合成事件
        el.readyState = 4;
        el.dispatch("loadedmetadata");
        assert.ok(h1.events.seen.load.length >= 1, "loadedmetadata 应合成 onLoad");
        var loadArgs = h1.events.seen.load[h1.events.seen.load.length - 1][1];
        assert.strictEqual(loadArgs.code, 0, "合成 onLoad 的 code 应为 0");
        assert.strictEqual(loadArgs.duration, 240, "合成 onLoad 应带上真实 duration");
        t.ok("loadedmetadata → 合成 onLoad{code:0, duration:" + loadArgs.duration + "}");

        el.dispatch("canplay");
        assert.strictEqual(el.paused, false, "canplay 应自动 play()");
        assert.ok(h1.events.seen.progress.length >= 1, "canplay 应合成 onPlayProgress");
        t.ok("canplay → 自动播放 + 合成 onPlayProgress");

        el.dispatch("play");
        var ps = h1.events.seen.playState[h1.events.seen.playState.length - 1];
        assert.strictEqual(ps[2], 1, "onPlayState 第三参应为 1（正在播）");
        assert.strictEqual(ps[0], TRACK_ID, "onPlayState 第一参应是当前 audioId，实际 " + ps[0]);
        // 只有 id 里本来带 |xxx| 段时才改写（与 0.1.x 一致）
        assert.strictEqual(ps[1], TRACK_ID, "无 |xxx| 段时第二参保持原样，实际 " + ps[1]);
        t.ok("play → 合成 onPlayState(832241, id, 1)");

        // ---- seek 竞态：刚 canplay 完（readyState 已经 4 了，这里造新的 fresh 场景）----
        var seekOriginBefore = originCalls(h1, "audioplayer.seek").length;
        h1.window.channel.call("audioplayer.seek", function () { }, [TRACK_ID, "", 9]);
        var seekOriginAfter = originCalls(h1, "audioplayer.seek").length;
        // 前端播放器接管时 seek 应作用于 Audio 元素，而不是发给原生
        assert.strictEqual(seekOriginAfter, seekOriginBefore, "前端播放时 seek 不应转发给原生播放器");
        assert.strictEqual(el.currentTime, 9, "seek 应作用在 Audio 元素上（9000ms→9s），实际 " + el.currentTime);
        t.ok("前端播放时 seek 作用在 Audio 元素（" + el.currentTime + "s），不打扰原生");

        // ---- stop 拦截 ----
        var stopOriginBefore = originCalls(h1, "audioplayer.stop").length;
        h1.window.channel.call("audioplayer.stop", function () { }, []);
        assert.strictEqual(el.paused, true, "stop 应暂停前端播放器");
        assert.strictEqual(originCalls(h1, "audioplayer.stop").length, stopOriginBefore, "stop 不应转发原生（否则会串音）");
        t.ok("stop 拦截：暂停前端播放器且不转发原生");

        // =========================================================== 2. 杜比透传
        var h2 = make({});
        var loadCallsBefore = originCalls(h2, "audioplayer.load").length;
        h2.window.channel.call("audioplayer.load", function () { }, [
            "999_DOLBY",
            { path: "C:\\CloudMusic\\dolby.mp4", songId: 999, playId: "999_DOLBY", format: "mp4" }
        ]);
        await h2.settle(8);
        assert.ok(originCalls(h2, "audioplayer.load").length > loadCallsBefore, "mp4/杜比必须透传给原生播放器");
        assert.strictEqual(h2.window.__audios.length, 0, "杜比路径不应创建前端 Audio");
        t.ok("mp4/杜比原样透传原生播放器（不抢播放）");

        // 在线曲（musicurl）也应正常接管
        var h2b = make({});
        h2b.window.channel.call("audioplayer.load", function () { }, [
            "777_ONLINE",
            { musicurl: "https://m8.music.126.net/a.mp3", songId: 777, playId: "777_ONLINE" }
        ]);
        await h2b.settle(10);
        assert.ok(h2b.window.__audios.length >= 1, "在线曲应创建前端 Audio");
        assert.strictEqual(h2b.window.__audios[0].src, "https://m8.music.126.net/a.mp3", "在线曲应直接用 musicurl");
        t.ok("在线曲使用 musicurl 接管播放");

        // =========================================================== 3. 解密失败回退
        var badFs = {};
        badFs[NCM_PATH] = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]).buffer;
        var h3 = make({ fsFiles: badFs });
        var before3 = originCalls(h3, "audioplayer.load").length;
        h3.window.channel.call("audioplayer.load", function () { }, [
            TRACK_ID,
            { path: NCM_PATH, songId: 832241, playId: TRACK_ID }
        ]);
        await h3.settle(30);
        assert.ok(originCalls(h3, "audioplayer.load").length > before3, ".ncm 解密失败必须回退原生 load");
        assert.strictEqual(h3.window.__audios.length, 0, "回退路径不应留下前端 Audio");
        assert.strictEqual(h3.window.FP3Bridge.state.temporaryDisabled, true, "回退后应标记 temporaryDisabled");
        t.ok(".ncm 解密失败 → 回退原生 + temporaryDisabled（不会静默无声）");

        // =========================================================== 4. mountFile 失败回退
        var h4 = make({ failMount: true });
        var before4 = originCalls(h4, "audioplayer.load").length;
        h4.window.channel.call("audioplayer.load", function () { }, [
            "555_LOCAL",
            { path: "C:\\CloudMusic\\local.flac", songId: 555, playId: "555_LOCAL" }
        ]);
        await h4.settle(20);
        assert.ok(originCalls(h4, "audioplayer.load").length > before4, "mountFile 失败必须回退原生 load（旧版只记日志会挂住）");
        t.ok("本地非 .ncm 文件 mountFile 失败 → 回退原生");

        // =========================================================== 5. ObjectURL 回收
        var h5 = make({ fsFiles: fsFiles });
        h5.window.channel.call("audioplayer.load", function () { }, [
            TRACK_ID,
            { path: NCM_PATH, songId: 832241, playId: TRACK_ID }
        ]);
        await h5.settle(30);
        var firstUrl = h5.window.__audios[0].src;
        assert.ok(h5.window.FP3Core.urlStatus().stats.live >= 1, "播放中应有 1 个 live ObjectURL，实际 " + JSON.stringify(h5.window.FP3Core.urlStatus().stats));
        // 切歌
        h5.window.channel.call("audioplayer.load", function () { }, [
            "832241_OTHER",
            { path: NCM_PATH, songId: 832241, playId: "832241_OTHER" }
        ]);
        await h5.settle(30);
        var st = h5.window.FP3Core.urlStatus().stats;
        assert.ok(st.live <= 2, "切歌后 live ObjectURL 不应累积（live=" + st.live + "）");
        assert.ok(st.revoked >= 1, "应至少回收 1 个 ObjectURL，实际 revoked=" + st.revoked);
        t.ok("切歌回收旧 ObjectURL（revoked=" + st.revoked + ", live=" + st.live + "）");

        // =========================================================== 6. 非当前曲的 seek 被丢弃
        var h6 = make({});
        h6.window.channel.call("audioplayer.load", function () { }, [
            "123_AAA",
            { musicurl: "https://m8.music.126.net/b.mp3", songId: 123, playId: "123_AAA" }
        ]);
        await h6.settle(10);
        var el6 = h6.window.__audios[h6.window.__audios.length - 1];
        el6.currentTime = 0;
        h6.window.channel.call("audioplayer.seek", function () { }, ["999_BBB", "", 30]);
        assert.strictEqual(el6.currentTime, 0, "非当前曲的 seek 必须被丢弃（防止跳到别的歌）");
        t.ok("stale seek（非当前曲）被丢弃");

        // =========================================================== 7. id 内的 |xxx| 段改写
        var h7 = make({});
        h7.window.channel.call("audioplayer.load", function () { }, [
            "832241_PIPED|pause|vip",
            { musicurl: "https://m8.music.126.net/c.mp3", songId: 832241, playId: "832241_PIPED|pause|vip" }
        ]);
        await h7.settle(10);
        var el7 = h7.window.__audios[h7.window.__audios.length - 1];
        el7.dispatch("play");
        var ps7 = h7.events.seen.playState[h7.events.seen.playState.length - 1];
        assert.ok(/\|resume\|/.test(String(ps7[1])), "id 内含 |xxx| 段时应改写为 |resume|，实际 " + ps7[1]);
        t.ok("播放态改写：|pause| → |resume|（" + ps7[1] + "）");

        // =========================================================== 8. 冷启动/禁用钩子
        var hookFiles = ["fp-audio-bus.js", "fp3-ncm.js", "fp3-core.js", "fp3-audio.js", "fp3-bridge.js"].map(function (f) {
            return path.join(PKG, f);
        });
        var disabledStore = {};
        disabledStore["fp3.config.v2"] = JSON.stringify({ enabled: false });
        var hd = fake.createSandbox(hookFiles, { quiet: true, storage: disabledStore });
        var dRawCall = hd.channel.call;
        var dRawReg = hd.channel.registerCall;
        hd.window.FP3Bridge.init();
        t.ok("禁用冷启动不改写 channel.call", hd.channel.call === dRawCall);
        t.ok("禁用冷启动不改写 channel.registerCall", hd.channel.registerCall === dRawReg);
        t.eq("禁用冷启动不盲发原生 pause", originCalls(hd, "audioplayer.pause").length, 0);
        hd.dispose();

        var he = fake.createSandbox(hookFiles, { quiet: true });
        var eRawCall = he.channel.call;
        var eRawReg = he.channel.registerCall;
        he.window.FP3Bridge.init();
        t.eq("启用初始化不再盲发原生 pause", originCalls(he, "audioplayer.pause").length, 0);
        t.ok("启用后安装 channel.call 钩子", he.channel.call !== eRawCall);
        t.ok("启用后安装 channel.registerCall 钩子", he.channel.registerCall !== eRawReg);
        he.channel.call("audioplayer.play", function () { }, ["id1", "id1"]);
        t.eq("尚未接管播放器时 play 命令透传原生", originCalls(he, "audioplayer.play").length, 1);
        he.window.FP3Bridge.setEnabled(false, { silent: true });
        t.ok("禁用后还原 channel.call", he.channel.call === eRawCall);
        t.ok("禁用后还原 channel.registerCall", he.channel.registerCall === eRawReg);
        he.dispose();

        // 模拟网易云自身启动脚本在插件初始化后重新包装 channel.call。
        var hf = fake.createSandbox(hookFiles, { quiet: true });
        var fRawCall = hf.channel.call;
        hf.window.FP3Bridge.init();
        var oldHooked = hf.channel.call;
        var ncmWrapper = function (name, callback, args) {
            // 真实网易云启动脚本会包装当前（已被 FP3 包过的）channel.call，
            // 而不是回到插件初始化前的原始实现。
            return oldHooked(name, callback, args);
        };
        hf.channel.call = ncmWrapper;
        await new Promise(function (resolve) { setTimeout(resolve, 250); });
        t.ok("宿主重写 channel.call 后自动补挂钩子", hf.channel.call !== ncmWrapper && !!hf.channel.call.__fp3Hooked);
        hf.channel.call("audioplayer.play", function () { }, ["id2", "id2"]);
        t.eq("补挂后未接管播放器时 play 仍只透传原生一次", originCalls(hf, "audioplayer.play").length, 1);
        hf.window.FP3Bridge.onAudioplayerLoad(function () { }, [
            "id3", { musicurl: "https://m8.music.126.net/a.mp3", songId: 3, playId: "id3" }
        ]);
        var audiosBeforeReload = hf.window.__audios.length;
        var loadsBeforeReload = originCalls(hf, "audioplayer.load").length;
        var reloaded = hf.window.FP3Bridge.nativeReload();
        t.ok("嵌套宿主包装下 nativeReload 仍把 load 交给原生一次",
            reloaded && originCalls(hf, "audioplayer.load").length === loadsBeforeReload + 1);
        t.eq("nativeReload 不被旧 FP3 钩子二次拦截", hf.window.__audios.length, audiosBeforeReload);
        hf.window.FP3Bridge.setEnabled(false, { silent: true });
        t.ok("补挂后禁用恢复到宿主包装而非插件初始化前的原始实现", hf.channel.call === ncmWrapper);
        hf.dispose();
        t.ok("冷启动禁用不接管；启用/禁用可干净还原钩子且不盲发暂停");

        // =========================================================== 9. 运行中禁用 → 交回原生
        var hg = boot({});
        var gId = "1234_GID";
        hg.window.channel.call("audioplayer.load", function () { }, [
            gId, { musicurl: "https://m8.music.126.net/g.mp3", songId: 1234, playId: gId }
        ]);
        await hg.settle(10);
        var gel = hg.window.__audios[hg.window.__audios.length - 1];
        gel.dispatch("canplay");
        gel.currentTime = 42.5;
        hg.window.channel.call("audioplayer.play", function () { }, [gId, gId]);
        hg.window.FP3Bridge.setEnabled(false);
        t.eq("运行中禁用：把当前 load 原样交回原生一次",
            originCalls(hg, "audioplayer.load").length, 1);
        t.eq("运行中禁用：保留原曲位置供原生续播", Math.round(hg.window.FP3Bridge.state._nativeResumePos), 43);
        t.eq("运行中禁用：标记临时原生态并释放前端播放器",
            !!hg.window.FP3Bridge.state.temporaryDisabled && !hg.window.FP3Bridge.state.currentAudioPlayer, true);
        // 原生 load 成功事件到达后，插件应补发 seek + play，让原生真的出声
        hg.channel.__handlers["audioplayer.onLoad"](gId, { code: 0, duration: 100 });
        t.eq("运行中禁用：原生 load 后补发 seek 到原位置", originCalls(hg, "audioplayer.seek").length, 1);
        t.eq("运行中禁用：原生 load 后补发 play 启动原生播放", originCalls(hg, "audioplayer.play").length, 1);
        var hseek = originCalls(hg, "audioplayer.seek")[0];
        t.eq("运行中禁用：补发 seek 使用原 playId 和原位置",
            hseek.args[0] === gId && Math.round(hseek.args[2]) === 43, true);
        var hplay = originCalls(hg, "audioplayer.play")[0];
        t.eq("运行中禁用：补发 play 使用当前曲目 id", hplay.args[0] === gId, true);
        hg.dispose();

        // 禁用时前端处于暂停 → 原生只加载/定位，不应擅自开始播放
        var hh = boot({});
        var hhId = "1234_HH";
        hh.window.channel.call("audioplayer.load", function () { }, [
            hhId, { musicurl: "https://m8.music.126.net/h.mp3", songId: 1234, playId: hhId }
        ]);
        await hh.settle(10);
        var hhel = hh.window.__audios[hh.window.__audios.length - 1];
        hhel.dispatch("canplay");
        hhel.currentTime = 12;
        hh.window.channel.call("audioplayer.pause", function () { }, [hhId, hhId]);
        hh.window.FP3Bridge.setEnabled(false);
        hh.channel.__handlers["audioplayer.onLoad"](hhId, { code: 0, duration: 100 });
        t.eq("暂停中禁用：原生 load 后仍 seek 到原位置", originCalls(hh, "audioplayer.seek").length, 1);
        t.eq("暂停中禁用：不向原生补发 play（不擅自开播）", originCalls(hh, "audioplayer.play").length, 0);
        hh.dispose();
    } finally {
        hosts.forEach(function (h) { h.dispose(); });
    }
};
