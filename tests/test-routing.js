"use strict";
var fake = require("./fake-host");
var path = require("path");
module.exports = async function (t) {
    var h = fake.createSandbox(require("../manifest.json").injects.Main.map(function (m) {
        return path.join(__dirname, "..", m.file);
    }));
    try {
        h.plugin.__boot();
        var w = h.window, B = w.FP3Bridge, C = w.FP3Core, A = w.FP3Audio, bus = w.FPAudioBus;
        function command(name, args) { w.channel.call("audioplayer." + name, function () {}, args); }
        function load(id, format) { command("load", [id, { format: format, musicurl: "https://example.invalid/a." + format + "?test=private" }]); }
        command("setVolume", ["", "", 0.33]);
        B.setNcmCacheDisabled(true);
        load("demo1", "mp3");
        var player = B.state.currentAudioPlayer;
        t.near("首曲遵循启动音量", player.volume, 0.33, 1e-6);
        command("setPlaybackRate", [1.25]);
        t.eq("倍速同步到 HTML 音源", player.playbackRate, 1.25);
        t.eq("不清除已有缓存", h.channel.__calls.some(function (v) { return v.name === "storage.clearCache"; }), false);
        var report = C.diagnosticJson({ bridge: B.status(), msg: "https://example.invalid/a.mp3?test=private D:/demo/private.mp3" });
        t.eq("诊断 URL 与路径已隐藏", /private|demo1|example.invalid/.test(report), false);
        var ctx = A.state.ctx, an = A.state.analyser, a = ctx.createGain(), b = ctx.createGain(), tap = ctx.createGain();
        a.connect(tap);
        function slot(id, priority, node) {
            return { id: id, priority: priority, wire: function (src) { src.connect(node); return node; } };
        }
        bus.registerSlot(slot("a", 1, a));
        bus.registerSlot(slot("b", 2, b));
        t.eq("追加插槽无并行干路", a.__connections.includes(an), false);
        t.eq("保留第三方分析支路", a.__connections.includes(tap), true);
        t.eq("链尾正确", b.__connections.includes(an), true);
        bus.unregisterSlot("b");
        t.eq("移除插槽不残留链尾", b.__connections.includes(an), false);
        t.eq("前级成为唯一链尾", a.__connections.filter(function (n) { return n === an; }).length, 1);
        var calls = [];
        C.cfgSet("trackFade", true);
        var p = A.state.transition.gain;
        p.cancelScheduledValues = function () {};
        p.linearRampToValueAtTime = function (v, end) { calls.push([v, end]); };
        player.duration = 100;
        player.currentTime = 0;
        player.paused = false;
        A.updateFade(player, true);
        t.near("首曲渐入随倍速缩放", calls[0][1], 1.2, 1e-6);
        player.currentTime = 99;
        A.updateFade(player, true);
        t.eq("曲尾渐出", calls[1][0], 0);
        player.currentTime = 5;
        A.updateFade(player, true);
        t.eq("跳出曲尾恢复正常增益", p.value, 1);
        var attempts = 0;
        B.state.info.playState = 1;
        B.state.playIntent = true;
        ctx.state = "suspended";
        ctx.resume = function () {
            if (++attempts === 1) return Promise.reject(new Error("temporary"));
            ctx.state = "running";
            return Promise.resolve();
        };
        ctx.onstatechange();
        await new Promise(function (resolve) { setTimeout(resolve, 440); });
        t.eq("休眠后首次异步恢复失败可重试", ctx.state, "running");
        t.eq("恢复后停止重试", attempts, 2);
        var detached = 0;
        bus.on(bus.EVENTS.GRAPH_DETACHED, function () { detached++; });
        load("demo2", "mp4");
        t.eq("原生透传通知音源断开", detached, 1);
        t.eq("原生透传释放旧元素", A.state.element, null);
        A.unregisterBusHost();
        t.eq("卸载时释放总线宿主", bus.getHost(), null);
    } finally { h.dispose(); }
};
