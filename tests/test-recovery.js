/**
 * test-recovery.js — 卡死自愈的**接线**验证（FP3 3.0.0）
 *
 * test-watchdog.js 验证策略（纯函数 + 假时钟）；
 * 这个套件验证策略真的被接进了命令桥/播放器事件里 —— 也就是用户能感知的那几秒：
 *   ① 拖不动：元素 paused 但状态是「播放中」时，seek 之后要把播放重新拉起来；
 *   ② 进度条冻死：没有 buffered 区间、currentTime 不动时，仍要持续发 onPlayProgress 心跳；
 *   ③ play() 被拒（CEF 无手势/上下文挂起）：要重试，而不是只写一行日志；
 *   ④ 媒体 error：先内部重载一次，再不行才回退原生（绝不静默挂住）；
 *   ⑤ AudioContext 挂起：audio 模块要暴露 resumeContext / statechange 守卫。
 *
 * License: GPL-3.0-or-later
 */
"use strict";

var path = require("path");
var assert = require("assert");
var fake = require("./fake-host");

var PKG = path.join(__dirname, "..");
var FILES = [
    "fp-audio-bus.js", "fp3-ncm.js", "fp3-core.js",
    "fp3-watchdog.js", "fp3-lyrics.js",
    "fp3-audio.js", "fp3-bridge.js", "fp3-ui.js"
].map(function (f) { return path.join(PKG, f); });

var ONLINE = { musicurl: "https://m8.music.126.net/a.mp3", songId: 832241, playId: "832241_ONLINE" };

function boot() {
    var host = fake.createSandbox(FILES, { quiet: true });
    // 把重试节奏压到几毫秒：既让测试快，也让「重试 → 回退」这条路径可确定性验证
    host.window.FP3Core.cfgSet("recovery.playRetryDelayMs", 4);
    host.window.FP3Core.cfgSet("recovery.errorRetryDelayMs", 4);
    host.window.FP3Bridge.init();
    host.events.seen = { progress: [], playState: [], load: [] };
    host.window.channel.registerCall("audioplayer.onLoad", function () { host.events.seen.load.push([].slice.call(arguments)); });
    host.window.channel.registerCall("audioplayer.onPlayState", function () { host.events.seen.playState.push([].slice.call(arguments)); });
    host.window.channel.registerCall("audioplayer.onPlayProgress", function () { host.events.seen.progress.push([].slice.call(arguments)); });
    host.window.FP3Bridge.init();
    return host;
}

function lastAudio(host) {
    var a = host.window.__audios;
    return a[a.length - 1];
}

function originCalls(host, name) {
    return host.channel.__calls.filter(function (c) { return c.op === "call" && c.name === name; });
}

module.exports = async function run(t) {
    var hosts = [];
    function make() { var h = boot(); hosts.push(h); return h; }

    try {
        // =========================================================== ⑤ 前置：模块在位
        var h0 = make();
        t.eq("audio 暴露 resumeContext（上下文挂起可主动救）", typeof h0.window.FP3Audio.resumeContext, "function");
        t.eq("audio 暴露 installContextGuards（statechange 守卫）", typeof h0.window.FP3Audio.installContextGuards, "function");
        t.eq("bridge 暴露 watchdog 实例工厂", typeof h0.window.FP3Bridge.watchdog, "function");
        t.eq("bridge 暴露 lyrics 实例工厂", typeof h0.window.FP3Bridge.lyrics, "function");
        var activity = h0.window.FP3Bridge.lyrics();
        var observed = 0;
        h0.channel.registerCall("player.ondesktoplyricaction", function () { return ++observed; });
        t.eq("订阅歌词动作时窗口仍未知", activity.windowSnapshot().seen, false);
        t.eq("歌词动作回调返回宿主结果", h0.channel.__handlers["player.ondesktoplyricaction"]({action:"lock"}), 1);
        t.eq("收到实际歌词窗口动作后窗口在用", activity.windowSnapshot().open, true);
        var st0 = h0.window.FP3Bridge.status();
        assert.ok(st0.watchdog && st0.lyrics, "status() 应包含 watchdog/lyrics 子状态");
        t.ok("status() 暴露 watchdog + lyrics（诊断面板可直接看）");

        // =========================================================== ① 拖不动
        var h1 = make();
        h1.window.channel.call("audioplayer.load", function () { }, ["832241_ONLINE", ONLINE]);
        await h1.settle(10);
        var el = lastAudio(h1);
        el.readyState = 4;
        el.dispatch("loadedmetadata");
        el.dispatch("canplay");
        el.dispatch("play");
        t.eq("（前置）已进入播放态", el.paused, false);

        // 模拟「元素自己停了」：play() 曾被拒绝 / 被外部 pause，但客户端状态仍是 1
        el.paused = true;
        var playCalls = 0;
        var realPlay = el.play;
        el.play = function () { playCalls++; return realPlay.call(el); };

        h1.window.channel.call("audioplayer.seek", function () { }, ["832241_ONLINE", "", 30]);
        await h1.settle(10);
        t.eq("seek 时元素是 paused → 重新拉起播放（修「拖不动」）", el.paused, false);
        t.ok("seek 触发了 play()（" + playCalls + " 次）");

        // =========================================================== ② 进度条冻死
        var h2 = make();
        h2.window.channel.call("audioplayer.load", function () { }, ["832241_ONLINE", ONLINE]);
        await h2.settle(10);
        var el2 = lastAudio(h2);
        el2.readyState = 4;
        el2.dispatch("loadedmetadata");
        el2.dispatch("canplay");
        el2.dispatch("play");
        // 没有 buffered 区间，且 currentTime 完全不前进 —— 旧版在这里一个事件都不发
        el2.buffered = { length: 0, start: function () { return 0; }, end: function () { return 0; } };
        // 量化心跳：把泵调到 30ms，用短 settle 就足以观察到多条事件
        h2.window.FP3Bridge.startProgressTimer(25);
        var progressBefore = h2.events.seen.progress.length;
        await h2.settle(45);
        var progressAfter = h2.events.seen.progress.length;
        assert.ok(progressAfter > progressBefore,
            "currentTime 不前进时也要发 onPlayProgress 心跳（before=" + progressBefore + " after=" + progressAfter + "）");
        t.ok("卡顿时仍持续发进度心跳（+" + (progressAfter - progressBefore) + " 条），UI 不再冻死");

        // =========================================================== ③ play() 被拒要重试
        var h3 = make();
        h3.window.channel.call("audioplayer.load", function () { }, ["832241_ONLINE", ONLINE]);
        await h3.settle(10);
        var el3 = lastAudio(h3);
        var attempts = 0;
        el3.play = function () {
            attempts++;
            if (attempts === 1) return Promise.reject(new Error("NotAllowedError"));
            el3.paused = false;
            return Promise.resolve();
        };
        el3.readyState = 4;
        el3.dispatch("loadedmetadata");
        el3.dispatch("canplay");
        await h3.settle(45);
        assert.ok(attempts >= 2, "play() 被拒后必须重试（实际尝试 " + attempts + " 次）");
        t.eq("重试成功后元素进入播放态", el3.paused, false);
        t.ok("play() 被拒不放弃，自动重试 " + attempts + " 次");

        // =========================================================== ③b 自动播放策略拒绝 → 立即回退原生
        var h3b = make();
        h3b.window.channel.call("audioplayer.load", function () { }, ["832241_ONLINE", ONLINE]);
        await h3b.settle(10);
        var el3b = lastAudio(h3b);
        var blockedAttempts = 0;
        el3b.play = function () {
            blockedAttempts++;
            var err = new Error("play blocked by autoplay policy");
            err.name = "NotAllowedError";
            return Promise.reject(err);
        };
        var nativeLoadBefore3b = originCalls(h3b, "audioplayer.load").length;
        el3b.readyState = 4;
        el3b.dispatch("loadedmetadata");
        el3b.dispatch("canplay");
        await h3b.settle(40);
        t.eq("NotAllowedError 不浪费重试次数", blockedAttempts, 1);
        assert.strictEqual(originCalls(h3b, "audioplayer.load").length, nativeLoadBefore3b + 1,
            "NotAllowedError 应立即把 load 交回原生");
        t.eq("自动播放被拒后标记 temporaryDisabled", h3b.window.FP3Bridge.state.temporaryDisabled, true);
        t.eq("自动播放被拒后记录错误名", h3b.window.FP3Bridge.state.lastPlayError, "NotAllowedError");
        t.ok("自动播放策略拒绝立即回退原生（不再等待看门狗静音十几秒）");

        // =========================================================== ③c 回退后原生 onLoad 补发 play
        var h3c = make();
        h3c.window.channel.call("audioplayer.load", function () { }, ["832241_ONLINE", ONLINE]);
        await h3c.settle(10);
        var el3c = lastAudio(h3c);
        el3c.play = function () {
            var err = new Error("play blocked by autoplay policy");
            err.name = "NotAllowedError";
            return Promise.reject(err);
        };
        h3c.window.channel.call("audioplayer.play", function () { }, ["832241_ONLINE", "832241_ONLINE|resume|T"]);
        await h3c.settle(40);
        t.eq("play 被拒后进入原生回退", h3c.window.FP3Bridge.state.temporaryDisabled, true);
        var playsBefore3c = originCalls(h3c, "audioplayer.play").length;
        var loadsBefore3c = originCalls(h3c, "audioplayer.load").length;
        h3c.window.channel.__handlers["audioplayer.onLoad"](0, { code: 0, duration: 240 });
        await h3c.settle(10);
        var nativePlays3c = originCalls(h3c, "audioplayer.play");
        assert.strictEqual(nativePlays3c.length, playsBefore3c + 1,
            "原生 onLoad 成功后必须补发一次 audioplayer.play");
        t.eq("补发 play 使用客户端原始参数", JSON.stringify(nativePlays3c[nativePlays3c.length - 1].args),
            JSON.stringify(["832241_ONLINE", "832241_ONLINE|resume|T"]));
        assert.strictEqual(originCalls(h3c, "audioplayer.load").length, loadsBefore3c,
            "补发 play 不应触发第二次原生 load");
        // 第二次 onLoad 不能重复补发
        h3c.window.channel.__handlers["audioplayer.onLoad"](0, { code: 0, duration: 240 });
        await h3c.settle(10);
        t.eq("补发原生 play 只执行一次", originCalls(h3c, "audioplayer.play").length, playsBefore3c + 1);
        t.ok("回退后原生 load 成功补发原生 play（真机根因修复）");

        // =========================================================== ③d 回退等待原生 load 期间用户暂停 → 不补发 play
        var h3d = make();
        h3d.window.channel.call("audioplayer.load", function () { }, ["832241_ONLINE", ONLINE]);
        await h3d.settle(10);
        var el3d = lastAudio(h3d);
        el3d.play = function () {
            var err = new Error("play blocked by autoplay policy");
            err.name = "NotAllowedError";
            return Promise.reject(err);
        };
        h3d.window.channel.call("audioplayer.play", function () { }, ["832241_ONLINE", "832241_ONLINE|resume|T"]);
        await h3d.settle(40);
        var playsBefore3d = originCalls(h3d, "audioplayer.play").length;
        h3d.window.channel.call("audioplayer.pause", function () { }, ["832241_ONLINE", "832241_ONLINE"]);
        h3d.window.channel.__handlers["audioplayer.onLoad"](0, { code: 0, duration: 240 });
        await h3d.settle(10);
        t.eq("回退等待原生 load 时暂停，不再补发 play", originCalls(h3d, "audioplayer.play").length, playsBefore3d);
        t.ok("回退等待期间的 pause 会取消待补发的原生 play");

        // =========================================================== ③e 原生回退 load 失败 → 短暂重试
        var h3e = make();
        h3e.window.channel.call("audioplayer.load", function () { }, ["832241_ONLINE", ONLINE]);
        await h3e.settle(10);
        var el3e = lastAudio(h3e);
        el3e.play = function () {
            var err = new Error("play blocked by autoplay policy");
            err.name = "NotAllowedError";
            return Promise.reject(err);
        };
        h3e.window.channel.call("audioplayer.play", function () { }, ["832241_ONLINE", "832241_ONLINE|resume|T"]);
        await h3e.settle(40);
        var loadsBefore3e = originCalls(h3e, "audioplayer.load").length;
        var playsBefore3e = originCalls(h3e, "audioplayer.play").length;
        // 模拟真机启动时第一次原生 load 失败（code=3）
        h3e.window.channel.__handlers["audioplayer.onLoad"](0, { code: 3, duration: 0 });
        await h3e.settle(60);
        assert.strictEqual(originCalls(h3e, "audioplayer.load").length, loadsBefore3e + 1,
            "原生回退 load 失败后应自动重发一次原生 load");
        t.ok("原生回退 load 失败会自动短暂重试（缩短启动等待）");
        // 重试成功 → 补发 play
        h3e.window.channel.__handlers["audioplayer.onLoad"](0, { code: 0, duration: 240 });
        await h3e.settle(10);
        t.eq("重试成功后补发原生 play 一次", originCalls(h3e, "audioplayer.play").length, playsBefore3e + 1);

        // =========================================================== ④ error 阶梯
        var h4 = make();
        h4.window.channel.call("audioplayer.load", function () { }, ["832241_ONLINE", ONLINE]);
        await h4.settle(10);
        var el4 = lastAudio(h4);
        el4.readyState = 4;
        el4.dispatch("loadedmetadata");
        var loads = 0;
        el4.load = function () { loads++; };
        var nativeLoadBefore = originCalls(h4, "audioplayer.load").length;

        el4.error = { code: 2 };
        el4.dispatch("error");
        await h4.settle(45);
        assert.ok(loads >= 1, "第一次媒体 error 应内部重载一次");
        t.eq("第一次 error 还不要回退原生", originCalls(h4, "audioplayer.load").length, nativeLoadBefore);
        t.ok("第一次媒体 error → 内部 softReload（load 调用 " + loads + " 次）");

        el4.readyState = 4;
        el4.dispatch("canplay");
        el4.dispatch("playing");
        t.eq("canplay/playing 不重置本曲错误重试预算", h4.window.FP3Bridge.state.errorRetries, 1);
        el4.dispatch("error");
        await h4.settle(45);
        assert.ok(originCalls(h4, "audioplayer.load").length > nativeLoadBefore,
            "第二次 error 必须回退原生（否则永久静默）");
        t.eq("回退后标记 temporaryDisabled", h4.window.FP3Bridge.state.temporaryDisabled, true);
        t.ok("第二次媒体 error → 回退原生 + temporaryDisabled（不再永久静默）");

        // =========================================================== 暂停期间不执行错误重载；继续播放可主动恢复
        var h4p = make();
        h4p.window.channel.call("audioplayer.load", function () { }, ["832241_ONLINE", ONLINE]);
        await h4p.settle(10);
        var el4p = lastAudio(h4p);
        el4p.error = { code: 2 };
        el4p.loadCount = 0;
        el4p.load = function () { el4p.loadCount++; };
        el4p.dispatch("error");
        h4p.window.channel.call("audioplayer.pause", function () { }, ["832241_ONLINE", "832241_ONLINE"]);
        await h4p.settle(20);
        t.eq("用户暂停会取消待执行的自动重载", el4p.loadCount, 0);
        t.eq("暂停后继续保持暂停态", el4p.paused, true);
        h4p.window.channel.call("audioplayer.play", function () { }, ["832241_ONLINE", "832241_ONLINE"]);
        await h4p.settle(10);
        t.eq("手动继续会触发尚未执行的错误恢复", el4p.loadCount, 1);
        el4p.dispatch("error");
        t.eq("手动恢复后再次报错会回退原生", h4p.window.FP3Bridge.state.temporaryDisabled, true);

        // canplay 到达时若用户已暂停，不得被缓冲完成事件强行启动。
        var h4c = make();
        h4c.window.channel.call("audioplayer.load", function () { }, ["832241_ONLINE", ONLINE]);
        await h4c.settle(10);
        var el4c = lastAudio(h4c);
        h4c.window.channel.call("audioplayer.pause", function () { }, ["832241_ONLINE", "832241_ONLINE"]);
        el4c.readyState = 4;
        el4c.dispatch("canplay");
        t.eq("暂停期间 canplay 不会擅自恢复播放", el4c.paused, true);

        var h4d = make();
        h4d.window.channel.call("audioplayer.load", function () { }, ["832241_ONLINE", ONLINE]);
        await h4d.settle(10);
        var el4d = lastAudio(h4d);
        var resolvePendingPlay;
        el4d.play = function () {
            return new Promise(function (resolve) {
                resolvePendingPlay = function () { el4d.paused = false; resolve(); };
            });
        };
        h4d.window.channel.call("audioplayer.play", function () { }, ["832241_ONLINE", "832241_ONLINE"]);
        h4d.window.channel.call("audioplayer.pause", function () { }, ["832241_ONLINE", "832241_ONLINE"]);
        resolvePendingPlay();
        await h4d.settle(5);
        t.eq("迟到的 play() 成功结果不能覆盖手动暂停", el4d.paused, true);

        // =========================================================== ⑥ 原生回退态不再打扰前端
        var wd = h4.window.FP3Bridge.watchdog();
        assert.ok(wd, "回退态下 watchdog 仍可访问");
        wd.tick();
        t.eq("回退原生后 watchdog 状态为 fallback", wd.state.state, "fallback");
        t.eq("回退原生后前端不应再持有播放器", h4.window.FP3Bridge.state.currentAudioPlayer, null);
        h4.window.channel.call("audioplayer.play", function () { }, ["832241_ONLINE", "832241_ONLINE"]);
        await h4.settle(10);
        t.eq("原生回退后再次按播放不自动重装前端（sticky，防过期 URL 循环）", h4.window.FP3Bridge.status().hasPlayer, false);
        t.eq("原生回退后按播放继续透传原生", h4.window.FP3Bridge.state.temporaryDisabled, true);
        var restored = h4.window.FP3Bridge.restoreFrontend("test-manual");
        t.eq("手动 restoreFrontend 可以退出原生回退", restored, true);
        t.eq("手动恢复后前端重新持有播放器", h4.window.FP3Bridge.status().hasPlayer, true);

        // =========================================================== ⑦ 歌词镜像在回退时解除
        var h5 = make();
        h5.window.FP3Core.cfgSet("lyrics.mode", "mirror");
        h5.window.channel.call("audioplayer.load", function () { }, ["832241_ONLINE", ONLINE]);
        await h5.settle(10);
        var ly5 = h5.window.FP3Bridge.lyrics();
        t.eq("mirror 模式下加载曲目会镜像到原生（桌面歌词）", ly5.status().mirroring, true);
        var mirrorLoad = originCalls(h5, "audioplayer.load");
        assert.ok(mirrorLoad.length >= 1, "镜像应下发原生 load");
        t.eq("镜像下发的原生 load 用原始 audioInfo（原生自己解密）",
            mirrorLoad[mirrorLoad.length - 1].args[1].musicurl, ONLINE.musicurl);
        var setVol = originCalls(h5, "audioplayer.setVolume");
        t.eq("镜像把原生静音（避免两路声音叠加）", setVol[setVol.length - 1].args[2], 0);
        t.ok("mirror 模式：原生 load + 音量 0 + play，桌面歌词有数据源而声音只走前端");

        // =========================================================== ⑧ 歌词镜像不再默认开启
        // 新配置默认 probe；旧版被自动升级成 mirror 的配置（upgrade31=1）回退为 probe；
        // 用户显式选择的 mirror（upgrade31=0）保持不变。
        function coreWith(lyricsCfg) {
            var store = {};
            store["fp3.config.v2"] = JSON.stringify({ lyrics: lyricsCfg });
            var h = fake.createSandbox([path.join(PKG, "fp3-core.js")], { quiet: true, storage: store });
            return { C: h.window.FP3Core, store: store, h: h };
        }
        var cu = coreWith({ mode: "probe" });
        t.eq("新配置 probe 保持 probe（不自动开启镜像）", cu.C.cfgGet("lyrics.mode"), "probe");
        t.eq("新配置不写入升级标记", cu.C.cfgGet("lyrics.upgrade31", 0), 0);
        cu.h.dispose();

        var cu2 = coreWith({ mode: "probe", upgrade31: 1 });
        t.eq("已标记过的配置不再被覆盖", cu2.C.cfgGet("lyrics.mode"), "probe");
        cu2.h.dispose();

        var cu3 = coreWith({ mode: "off" });
        t.eq("用户明确选的 off 不会被升级", cu3.C.cfgGet("lyrics.mode"), "off");
        cu3.h.dispose();

        var cu4 = coreWith({ mode: "mirror" });
        t.eq("用户显式选择的 mirror 保持 mirror", cu4.C.cfgGet("lyrics.mode"), "mirror");
        cu4.h.dispose();
        var cu5 = coreWith({ mode: "mirror", upgrade31: 1 });
        t.eq("旧版自动升级出的 mirror 回退为 probe", cu5.C.cfgGet("lyrics.mode"), "probe");
        t.eq("回退后清除自动升级标记", cu5.C.cfgGet("lyrics.upgrade31", 0), 0);
        cu5.h.dispose();
        t.ok("歌词镜像不再被自动开启，尊重用户显式选择");

        // =========================================================== ⑧b 诊断落盘
        var hd = fake.createSandbox([path.join(PKG, "fp3-core.js")], { quiet: true });
        var Cd = hd.window.FP3Core;
        t.eq("诊断默认关闭", Cd.diagStatus().enabled, false);
        t.eq("诊断默认关闭时不写盘", await Cd.writeDiag("fp3-default.json", { a: 1 }, true), false);
        t.eq("默认关闭不产生任何写调用", hd.fsCalls.filter(function (x) { return x.op === "writeFileText"; }).length, 0);
        hd.window.betterncm.app = { getDataPath: function () { return "D:\\NCMData\\"; } };
        t.eq("手动导出写到宿主数据目录", await Cd.writeDiag("fp3-manual.json", { a: 1 }, true, { manual: true }), true);
        var wrote = hd.fsCalls.filter(function (x) { return x.op === "writeFileText"; });
        t.eq("手动导出使用真实数据目录", wrote[wrote.length - 1].path, "D:\\NCMData\\fp3-manual.json");
        Cd.cfgSet("diagnostics", true);
        hd.window.betterncm_native.fs.writeFileText = function () { return Promise.resolve(false); };
        hd.window.betterncm.fs.writeFileText = function () { return Promise.resolve(false); };
        t.eq("写入失败如实返回 false", await Cd.writeDiag("fp3-fail.json", { a: 1 }, true), false);
        t.eq("写入失败被记录", Cd.diagStatus().last.error, "write-failed");
        hd.dispose();

        var hd2 = fake.createSandbox([path.join(PKG, "fp3-core.js")], { quiet: true });
        var Cd2 = hd2.window.FP3Core;
        t.eq("取不到数据目录时不写固定路径", await Cd2.writeDiag("fp3-nodir.json", { a: 1 }, true, { manual: true }), false);
        t.eq("无数据目录的原因被记录", Cd2.diagStatus().last.error, "data-dir-unavailable");
        t.eq("无数据目录时不产生写调用", hd2.fsCalls.filter(function (x) { return x.op === "writeFileText"; }).length, 0);
        hd2.dispose();

        // =========================================================== ⑨ 3.2.0 镜像屏蔽
        // 用户实测：歌词能滚了，但「点播放从头开始 / 音量图标永远是静音 / 进度条被拖回开头」。
        // 根因不是播放逻辑，而是**影子播放器的状态回灌给了 UI**：
        // 原生被我们静音、位置从 0 起，它发出的 onLoad/onPlayProgress/onPlayState/onVolume
        // 描述的是影子，不是用户听到的那一路。这些必须在桥里被吞掉（但仍要记进健康度统计）。
        var h6 = make();
        h6.window.FP3Core.cfgSet("lyrics.mode", "mirror");
        h6.window.channel.call("audioplayer.load", function () { }, ["832241_ONLINE", ONLINE]);
        await h6.settle(10);
        var el6 = lastAudio(h6);
        el6.readyState = 4;
        el6.currentTime = 42;
        var ly6 = h6.window.FP3Bridge.lyrics();
        t.eq("mirror 已开启", ly6.status().mirroring, true);

        var loadBefore = h6.events.seen.load.length;
        var progBefore = h6.events.seen.progress.length;
        var stateBefore = h6.events.seen.playState.length;
        // 模拟原生影子：位置 0、静音、刚起来
        h6.window.channel.__handlers["audioplayer.onLoad"](0, { duration: 200 });
        h6.window.channel.__handlers["audioplayer.onPlayProgress"](0, 0, 0);
        h6.window.channel.__handlers["audioplayer.onPlayState"](0, "x|play|", 1);
        t.eq("镜像期间原生 onLoad 不送达 UI", h6.events.seen.load.length, loadBefore);
        t.eq("镜像期间原生 onPlayProgress 不送达 UI（进度条不再被打回开头）",
            h6.events.seen.progress.length, progBefore);
        t.eq("镜像期间原生 onPlayState 不送达 UI", h6.events.seen.playState.length, stateBefore);
        assert.ok(ly6.status().health.nativeEvents.load >= 1,
            "被屏蔽的原生事件仍要记进健康度（否则自检会把'在播'误报成'没动'）");
        t.ok("3.2.0：镜像期间影子播放器的 load/progress/playState 一律屏蔽，但仍计入健康度");

        // 停止镜像后，影子播放器排队中的原生事件可能迟到；必须继续屏蔽，避免把 UI 改成暂停态。
        h6.window.channel.call("audioplayer.play", function () { }, ["832241_ONLINE", "832241_ONLINE|resume|T"]);
        await h6.settle(2);
        ly6.stopMirror({ silent: true, reason: "test-stop" });
        var lateBefore = h6.events.seen.playState.length;
        h6.window.channel.__handlers["audioplayer.onPlayState"](0, "x|play|", 2);
        t.eq("停止镜像后迟到的原生 onPlayState 不送达 UI",
            h6.events.seen.playState.length, lateBefore);
        t.eq("停止镜像后前端 playState 不被原生影子改写成暂停",
            h6.window.FP3Bridge.state.info.playState, 1);

        // =========================================================== ⑩ 3.3.0 按需镜像
        // 用户实测反馈：mirror 确实让歌词滚起来了，但"同一首歌解码两遍"太吃内存。
        // 3.3.0 改成：只有歌词窗口被证据证明在用的时候才镜像。
        var h7 = make();
        h7.window.FP3Core.cfgSet("lyrics.mode", "mirror");
        h7.window.channel.call("audioplayer.load", function () { }, ["832241_ONLINE", ONLINE]);
        await h7.settle(10);
        var ly7 = h7.window.FP3Bridge.lyrics();
        t.eq("从未收到窗口证据时保守镜像（宁可多花内存也不能让歌词坏掉）",
            ly7.status().mirroring, true);

        // 收到"窗口已关"的证据 → 下一拍心跳就该停镜像
        ly7.noteCall("winhelper.setNativeWindowShow", ["DesktopLyric", false]);
        h7.window.FP3Bridge.startProgressTimer(20);
        await h7.settle(40);
        t.eq("心跳里收敛：窗口关闭后镜像被停掉（省下第二遍解码）",
            ly7.status().mirroring, false);
        t.eq("停止原因可查（不是静默失败）", ly7.status().lastStopReason, "window-closed");
        t.ok("3.3.0：按需镜像——窗口关 = 立刻停，不再常驻双解码");

        // 窗口再打开 → 心跳里用上次的 load 参数重建
        ly7.pin(true);
        t.eq("手动钉住开启后镜像重建", ly7.status().mirroring, true);
        ly7.pin(false);
        t.eq("手动钉住关闭后立刻停", ly7.status().mirroring, false);

        // 窗口已知关闭时，新歌加载不再无谓镜像
        h7.window.channel.call("audioplayer.load", function () { }, ["832241_ONLINE_B", ONLINE]);
        await h7.settle(10);
        t.eq("窗口关着时切歌不会启动镜像（这是本轮省内存的关键路径）",
            h7.window.FP3Bridge.lyrics().status().mirroring, false);

        lastAudio(h7).currentTime = 47;
        ly7.pin(true);
        function lastNative(name) { return originCalls(h7, name).pop(); }
        t.eq("重开歌词时加载当前曲", lastNative("audioplayer.load").args[0], "832241_ONLINE_B");
        var seek = lastNative("audioplayer.seek");
        t.eq("重开歌词跟随前端播放位置", seek && seek.args[2], 47);
        h7.window.FP3Bridge.state.volume = 0;
        h7.window.channel.call("audioplayer.load", function () {}, ["dolby", {format: "mp4", musicurl: "b.mp4"}]);
        ly7.tick();
        t.eq("MP4 透传后心跳不会重启镜像", ly7.isMirroring(), false);
        t.eq("MP4 透传加载当前曲", lastNative("audioplayer.load").args[0], "dolby");
        t.eq("用户的零音量得到保留", lastNative("audioplayer.setVolume").args[2], 0);
        h7.window.channel.call("audioplayer.load", function () {}, ["normal", ONLINE]);
        h7.window.FP3Bridge.setEnabled(false);
        ly7.tick();
        t.eq("停用后心跳不会重新加载镜像", ly7.isMirroring(), false);

        // =========================================================== ⑪ 3.3.0 面板控件
        // 按需镜像必须"看得见、点得动"：策略下拉、低码率开关、三个手动钉住按钮。
        function walk(node, out) {
            out = out || [];
            if (!node) return out;
            out.push(node);
            var kids = (node.children || node.__children || []);
            for (var i = 0; i < kids.length; i++) walk(kids[i], out);
            return out;
        }
        function findButton(rootEl, text) {
            var all = walk(rootEl);
            for (var i = 0; i < all.length; i++) {
                if (String(all[i].tagName || "").toUpperCase() === "BUTTON" &&
                    String(all[i].textContent || "").indexOf(text) >= 0) return all[i];
            }
            return null;
        }
        var h8 = make();
        h8.window.FP3Core.cfgSet("lyrics.mode", "mirror");
        var hostEl = h8.window.document.createElement("div");
        assert.ok(hostEl, "需要可挂载的容器");
        var uiRoot = h8.window.FP3UI.mount(hostEl);
        assert.ok(uiRoot, "FP3 面板能挂载");
        // 设置页可能短暂摘除面板根节点；恢复挂载后状态事件必须立即刷新。
        uiRoot.isConnected = false;
        h8.window.FP3Bridge.state.temporaryDisabled = true;
        h8.window.FP3Core.emit("nativeFallback", { reason: "test" });
        uiRoot.isConnected = true;
        h8.window.FP3Core.emit("playState", { state: 1 });
        var routeBadge = walk(uiRoot).filter(function (n) { return n.className === "fp3-route"; })[0];
        t.eq("面板重新挂载后事件会即时刷新原生回退状态", routeBadge.textContent, "原生回退");
        h8.window.FP3Bridge.state.temporaryDisabled = false;
        h8.window.FP3Core.emit("playState", { state: 1 });
        t.eq("面板事件会即时刷新回前端状态", routeBadge.textContent, "等待播放");
        var all8 = walk(uiRoot);
        var pages = all8.filter(function (n) { return n.getAttribute("role") === "tabpanel"; });
        var tabs = all8.filter(function (n) { return n.getAttribute("role") === "tab"; });
        t.eq("首页只显示播放设置", pages.map(function (p) { return p.hidden; }).join(","), "false,true,true");
        tabs[0].onkeydown({ key: "End", preventDefault: function () {} });
        t.eq("End 键打开诊断页", tabs[2].getAttribute("aria-selected"), "true");
        var checkboxes = walk(pages[2]).filter(function (n) { return n.type === "checkbox"; });
        // 页尾最后两个 checkbox 依次是「调试日志」「自动诊断落盘」。
        var tailChecks = checkboxes.slice(-2);
        var debug = tailChecks[0];
        debug.checked = true;
        debug.onchange();
        t.eq("诊断页开关保存后可正常刷新", h8.window.FP3Core.cfgGet("debug"), true);
        var diagSwitch = tailChecks[1];
        t.ok("诊断页有自动诊断落盘开关", !!diagSwitch);
        diagSwitch.checked = true;
        diagSwitch.onchange();
        t.eq("自动诊断落盘开关可保存", h8.window.FP3Core.cfgGet("diagnostics"), true);
        findButton(uiRoot, "清空日志").onclick();
        t.eq("清空日志后诊断数据同步清空", h8.window.FP3Core.dumpLog().length, 0);
        tabs[1].onclick();
        t.eq("点击歌词页切换可见面板", pages.map(function (p) { return p.hidden; }).join(","), "true,false,true");
        var hasPolicy = all8.some(function (n) {
            if (String(n.tagName || "").toUpperCase() !== "SELECT") return false;
            return (n.children || n.__children || []).some(function (o) { return o.value === "on-demand"; });
        });
        t.eq("面板有「镜像策略」下拉（按需 / 始终）", hasPolicy, true);
        t.eq("面板有「强制镜像」按钮", !!findButton(uiRoot, "强制镜像"), true);
        t.eq("面板有「停止镜像」按钮", !!findButton(uiRoot, "停止镜像"), true);
        t.eq("面板有「跟随自动」按钮", !!findButton(uiRoot, "跟随自动"), true);
        t.ok("3.3.0：按需镜像在面板上可控（不是藏在配置里）");
        var graceInput = all8.filter(function (n) {
            return String(n.tagName || "").toUpperCase() === "INPUT" && n.type === "number" &&
                Number(n.value) === 60;
        })[0];
        t.ok("面板有「无证据宽限（秒）」输入（默认 60 秒）", !!graceInput);
        if (graceInput) {
            graceInput.value = "5";
            graceInput.onchange();
            t.eq("改宽限期真的写进配置（秒 → 毫秒）",
                h8.window.FP3Core.cfgGet("lyrics.unknownTtlMs"), 5000);
        }

        var ly8 = h8.window.FP3Bridge.lyrics();
        h8.window.channel.call("audioplayer.load", function () { }, ["832241_ONLINE", ONLINE]);
        await h8.settle(10);
        var btnOff = findButton(uiRoot, "停止镜像");
        btnOff.onclick();
        t.eq("点「停止镜像」真的停", ly8.status().mirroring, false);
        var btnOn = findButton(uiRoot, "强制镜像");
        btnOn.onclick();
        t.eq("点「强制镜像」真的起", ly8.status().mirroring, true);
        var btnAuto = findButton(uiRoot, "跟随自动");
        btnAuto.onclick();
        t.eq("点「跟随自动」解除钉住", ly8.status().window.pinned, null);        h8.window.FP3Bridge.state.temporaryDisabled = true;
        h8.window.FP3Core.emit("nativeFallback", { reason: "test-ui" });
        var restoreButton = findButton(uiRoot, "恢复前端播放");
        t.ok("原生退路时诊断面板显示明确的前端恢复按钮", !!restoreButton);
        restoreButton.onclick();
        await h8.settle(10);
        t.eq("诊断面板按钮可恢复前端播放器", h8.window.FP3Bridge.status().hasPlayer, true);
        h8.window.FP3UI.destroy();

        // 读取类命令必须由前端回答：客户端会轮询 getPlayedTime
        var gotTime = null;
        h6.window.channel.call("audioplayer.getPlayedTime", function (v) { gotTime = v; }, ["832241_ONLINE"]);
        t.eq("getPlayedTime 由前端回答（原生是静音影子，位置不可信）", gotTime, 42);
        t.eq("读取拦截计数可诊断", h6.window.FP3Bridge.status().readIntercepts >= 1, true);
        t.ok("3.2.0：getPlayedTime 交给前端，进度条不再被影子拉回 0");

        // 非镜像模式（off）下原生就是真播放器，事件必须照常送达
        var h7 = make();
        h7.window.FP3Core.cfgSet("lyrics.mode", "off");
        h7.window.channel.call("audioplayer.load", function () { }, ["832241_ONLINE", ONLINE]);
        await h7.settle(10);
        var n0 = h7.events.seen.progress.length;
        h7.window.channel.__handlers["audioplayer.onPlayProgress"](0, 12.5, 30);
        t.eq("非镜像模式下原生进度照常送达 UI", h7.events.seen.progress.length, n0 + 1);
        var gotTime2 = "unset";
        h7.window.FP3Core.cfgSet("interceptReads", false);
        h7.window.channel.call("audioplayer.getPlayedTime", function (v) { gotTime2 = v; }, ["832241_ONLINE"]);
        t.eq("关掉 interceptReads 后 getPlayedTime 透传原生", gotTime2, "unset");
        h7.window.FP3Core.cfgSet("interceptReads", true);
        t.ok("3.2.0：屏蔽与读取拦截都可关闭，不影响原生回退路线");

        // 镜像静音后，UI 拖音量条会连发上百次 setVolume —— 不能每次都跨进程
        var volBefore = originCalls(h6, "audioplayer.setVolume").length;
        for (var vi = 0; vi < 6; vi++) {
            h6.window.channel.call("audioplayer.setVolume", function () { }, ["832241_ONLINE", "", 0.5 + vi * 0.05]);
        }
        t.eq("镜像静音后重复 setVolume 不再反复下发原生", originCalls(h6, "audioplayer.setVolume").length, volBefore);
        assert.ok(h6.window.FP3Bridge.state.volume > 0.5, "前端音量本身仍要跟着改");
        t.ok("3.2.0：setVolume 去重（原生已是 0 就不再下发），音量条拖动不再刷爆命令桥");

        // =========================================================== 1.0.3 URL 刷新与恢复状态机
        // 过期地址：error → 通过客户端注册的 onrequestrefreshsongurl 换地址 → 新 Audio + 回原位，
        // 并且绝不再合成第二次 onLoad（否则客户端会重复 play/seek）。
        var hU = make();
        var NEW_URL = "https://m8.music.126.net/a-refreshed.mp3";
        var refreshReqs = [];
        hU.window.channel.registerCall("audioplayer.onrequestrefreshsongurl", function (req) {
            refreshReqs.push(req);
            hU.window.channel.call("audioplayer.setRefreshSongUrlResult", function () { },
                [Object.assign({}, req, { md5: "newmd5", musicurl: NEW_URL })]);
        });
        var OLDU = { musicurl: "https://m8.music.126.net/a-old.mp3", songId: 832241, soundQuality: 10, playId: "832241_U" };
        hU.window.channel.call("audioplayer.load", function () { }, ["832241_U", OLDU]);
        await hU.settle(10);
        var elU = lastAudio(hU);
        elU.readyState = 4;
        elU.dispatch("loadedmetadata");
        elU.currentTime = 42;
        elU.dispatch("canplay");
        elU.dispatch("playing");
        var loadReportsBefore = hU.events.seen.load.length;
        var nativeLoadsBeforeU = originCalls(hU, "audioplayer.load").length;
        elU.error = { code: 2 };
        elU.dispatch("error");
        await hU.settle(45);
        var elU2 = lastAudio(hU);
        t.eq("error 后通过客户端注册的通道请求刷新地址", refreshReqs.length, 1);
        assert.ok(elU2 !== elU, "刷新地址后必须换一个新的 Audio 元素");
        t.eq("刷新地址后使用新的 musicurl", elU2.src, NEW_URL);
        t.eq("刷新过程中不合成第二次成功 onLoad（不重复 play）", hU.events.seen.load.length, loadReportsBefore);
        t.eq("刷新过程中不合成 error onLoad（不触发客户端切歌）",
            hU.events.seen.load.filter(function (x) { return x[1] && x[1].code === -1; }).length, 0);
        t.eq("刷新成功后尚未回退原生", originCalls(hU, "audioplayer.load").length, nativeLoadsBeforeU);
        elU2.readyState = 4;
        elU2.dispatch("loadedmetadata");
        elU2.dispatch("canplay");
        t.eq("刷新恢复时保留出错前的位置", elU2.currentTime, 42);
        t.eq("刷新成功后清空 pending 状态", hU.window.FP3Bridge.state._refresh, null);
        t.ok("过期 URL → 刷新 → 新元素续播且不重复 onLoad（根治回开头/暂停/切歌之一）");

        // 刷新超时 / 失败：原地重载只允许一次，第二次失败回退原生并保持 sticky
        var hF = make();
        hF.window.FP3Core.cfgSet("recovery.urlRefreshTimeoutMs", 4);
        hF.window.FP3Core.cfgSet("recovery.maxUrlRefreshes", 1);
        hF.window.channel.registerCall("audioplayer.onrequestrefreshsongurl", function () { /* 不回结果 */ });
        hF.window.channel.call("audioplayer.load", function () { }, ["832241_F", OLDU]);
        await hF.settle(10);
        var elF = lastAudio(hF);
        elF.readyState = 4;
        elF.dispatch("loadedmetadata");
        var elFLoads = 0;
        elF.load = function () { elFLoads++; };
        var nativeLoadsF = originCalls(hF, "audioplayer.load").length;
        elF.error = { code: 2 };
        elF.dispatch("error");
        await hF.settle(45);
        t.eq("刷新超时后允许原地 softReload 恰好一次", elFLoads, 1);
        t.eq("刷新超时但第一次还不要回退原生", originCalls(hF, "audioplayer.load").length, nativeLoadsF);
        elF.error = { code: 2 };
        elF.dispatch("error");
        t.eq("刷新预算与 softReload 预算都耗尽后回退原生", hF.window.FP3Bridge.state.temporaryDisabled, true);
        assert.ok(originCalls(hF, "audioplayer.load").length > nativeLoadsF, "最终必须把 load 交回原生");
        hF.window.channel.call("audioplayer.play", function () { }, ["832241_F", "832241_F"]);
        t.eq("回退原生后按播放保持 sticky", hF.window.FP3Bridge.state.temporaryDisabled, true);
        t.eq("回退原生后按播放不创建新前端播放器", hF.window.FP3Bridge.status().hasPlayer, false);

        // 原生回退后续播：原生 load 成功后补 seek，恢复前端时从原生最新进度继续
        var hN = make();
        hN.window.channel.call("audioplayer.load", function () { }, ["832241_N", OLDU]);
        await hN.settle(10);
        var elN = lastAudio(hN);
        elN.readyState = 4;
        elN.dispatch("loadedmetadata");
        elN.currentTime = 77.5;
        elN.dispatch("canplay");
        elN.dispatch("playing");
        elN.error = { code: 2 };
        elN.dispatch("error");
        await hN.settle(45);
        elN.error = { code: 2 };
        elN.dispatch("error");
        await hN.settle(10);
        t.eq("原生回退保留失败位置", hN.window.FP3Bridge.state._nativeResumePos, 77.5);
        var nativeSeeksBefore = originCalls(hN, "audioplayer.seek").length;
        hN.window.channel.__handlers["audioplayer.onLoad"](0, { code: 0, duration: 240 });
        var nativeSeeks = originCalls(hN, "audioplayer.seek");
        t.eq("原生 load 成功后补发一次 seek", nativeSeeks.length - nativeSeeksBefore, 1);
        var nativeSeek = nativeSeeks[nativeSeeks.length - 1];
        t.eq("原生续播 seek 使用原 playId", nativeSeek.args[0], "832241_N");
        t.eq("原生续播 seek 到回退时的位置", nativeSeek.args[2], 77.5);
        t.eq("补发 seek 后清空待续播位置", hN.window.FP3Bridge.state._nativeResumePos, -1);
        hN.window.channel.__handlers["audioplayer.onPlayProgress"](0, 120.5, 0.4);
        t.eq("原生进度会更新最近可信位置", hN.window.FP3Bridge.state._lastKnownPos, 120.5);
        t.eq("手动恢复前端成功", hN.window.FP3Bridge.restoreFrontend("test-native-pos"), true);
        var elN2 = lastAudio(hN);
        elN2.readyState = 4;
        elN2.dispatch("loadedmetadata");
        t.eq("恢复前端时从原生当前进度继续（不回开头）", elN2.currentTime, 120.5);

        // 暂停很久后再次播放：地址变旧时主动换地址，不必先 error
        var hP = make();
        var pReqs = [];
        hP.window.FP3Core.cfgSet("recovery.urlRefreshAgeMs", 0);
        hP.window.channel.registerCall("audioplayer.onrequestrefreshsongurl", function (req) {
            pReqs.push(req);
            hP.window.channel.call("audioplayer.setRefreshSongUrlResult", function () { },
                [Object.assign({}, req, { md5: "pnew", musicurl: NEW_URL })]);
        });
        hP.window.channel.call("audioplayer.load", function () { }, ["832241_P", OLDU]);
        await hP.settle(10);
        var elP = lastAudio(hP);
        hP.window.channel.call("audioplayer.pause", function () { }, ["832241_P", "832241_P"]);
        hP.window.channel.call("audioplayer.play", function () { }, ["832241_P", "832241_P"]);
        await hP.settle(10);
        t.eq("恢复播放时地址已旧 → 主动请求刷新", pReqs.length, 1);
        t.eq("主动刷新后使用新地址", lastAudio(hP).src, NEW_URL);

        // 曲目 ID 不能做前缀匹配（832241_AAA 与 8322410_BBB 是两首歌）
        var hI = make();
        hI.window.channel.call("audioplayer.load", function () { }, ["8322410_BBB", OLDU]);
        await hI.settle(10);
        t.eq("曲目 ID 匹配不使用前缀误判", hI.window.FP3Bridge.idMatchesTrack(["832241_AAA"]), false);
        t.eq("曲目 ID 精确匹配仍生效", hI.window.FP3Bridge.idMatchesTrack(["8322410_BBB"]), true);
        t.ok("1.0.3：URL 刷新 / 有限恢复 / sticky 原生回退 / 精确曲目匹配");
    } finally {
        hosts.forEach(function (h) { h.dispose(); });
    }
};
