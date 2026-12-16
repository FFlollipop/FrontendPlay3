/**
 * test-boot.js — 完整入口装配/卸载清理验证
 *
 * 覆盖：
 *   - boot 安装 channel 钩子与兼容 facade，但不覆盖宿主既有全局；
 *   - onUnload/teardown 还原钩子、facade/shims、禁用样式，并清理 NCM Worker；
 *   - enabled=false 冷启动不装钩子、不盲发原生 pause、不 tick 歌词镜像。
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
    "fp3-watchdog.js", "fp3-lyrics.js", "fp3-audio.js",
    "fp3-bridge.js", "fp3-ui.js", "fp3-boot.js"
].map(function (f) { return path.join(PKG, f); });

function originCalls(host, name) {
    return host.channel.__calls.filter(function (c) {
        return c.op === "call" && c.name === name;
    });
}

module.exports = async function run(t) {
    var hosts = [];
    function make(storage) {
        var h = fake.createSandbox(FILES, { quiet: true, storage: storage || {} });
        hosts.push(h);
        return h;
    }
    function unload(h) {
        var list = h.plugin.onUnloadFns.slice();
        for (var i = 0; i < list.length; i++) list[i]();
    }

    try {
        // =========================================================== 1. 启用态 boot/卸载
        var h = make({});
        var rawCall = h.channel.call;
        var rawReg = h.channel.registerCall;
        var legacyFP3 = { legacy: "fp3" };
        var legacyMain = { legacy: "main" };
        var legacyReg = { legacy: "registry" };
        var legacyAudio = { legacy: "audio" };
        var legacyInfo = { legacy: "info" };
        h.window.FP3 = legacyFP3;
        h.window.__FP3_MAIN_PLUGIN__ = legacyMain;
        h.window.registeredCalls = legacyReg;
        h.window.betterncm_native.audio = legacyAudio;
        h.window.betterncm.isMRBNCM = false;
        h.plugin.fp3 = "legacy-fp3";
        h.plugin.info = legacyInfo;

        h.plugin.__boot();
        await h.settle(20);

        t.ok("boot 安装 channel.call 钩子", h.channel.call !== rawCall);
        t.ok("boot 安装 channel.registerCall 钩子", h.channel.registerCall !== rawReg);
        assert.ok(h.window.FP3 && h.window.FP3.bridge === h.window.FP3Bridge, "window.FP3 应指向桥接模块");
        t.ok("boot 安装 window.FP3 facade");
        assert.strictEqual(h.plugin.fp3, h.window.FP3Bridge.state, "plugin.fp3 应指向桥接状态");
        t.ok("boot 安装 plugin facade 字段");
        t.eq("boot 设置 isMRBNCM 兼容标志", h.window.betterncm.isMRBNCM, true);
        assert.strictEqual(h.window.registeredCalls, legacyReg, "不应覆盖宿主自己的 registeredCalls");
        t.ok("保留宿主既有的 registeredCalls");
        assert.ok(h.window.__FP3_REGISTERED_CALLS__ && h.window.__FP3_REGISTERED_CALLS__ !== legacyReg,
            "内部注册表应挂在独立全局名 __FP3_REGISTERED_CALLS__");
        t.ok("内部注册表使用独立全局名");
        assert.strictEqual(h.fsCalls.filter(function (c) { return c.op === "writeFileText"; }).length, 0,
            "诊断默认关闭时 boot 不应写盘");
        t.ok("诊断默认关闭：boot 不写盘");

        var fakeWorker = { terminated: false, terminate: function () { this.terminated = true; } };
        h.window.FP3Bridge.state.ncmWorkerRef = fakeWorker;
        unload(h);
        await h.settle(10);

        assert.strictEqual(h.channel.call, rawCall, "卸载应还原 channel.call");
        t.ok("卸载还原 channel.call");
        assert.strictEqual(h.channel.registerCall, rawReg, "卸载应还原 channel.registerCall");
        t.ok("卸载还原 channel.registerCall");
        assert.strictEqual(h.window.FP3, legacyFP3, "卸载应还原 window.FP3");
        t.ok("卸载还原 window.FP3");
        assert.strictEqual(h.window.__FP3_MAIN_PLUGIN__, legacyMain, "卸载应还原 __FP3_MAIN_PLUGIN__");
        t.ok("卸载还原 __FP3_MAIN_PLUGIN__");
        assert.strictEqual(h.plugin.fp3, "legacy-fp3", "卸载应还原 plugin.fp3");
        assert.strictEqual(h.plugin.info, legacyInfo, "卸载应还原 plugin.info");
        t.ok("卸载还原主插件 facade 字段");
        assert.strictEqual(h.window.betterncm_native.audio, legacyAudio, "卸载应还原 native.audio");
        t.ok("卸载还原 betterncm_native.audio");
        t.eq("卸载还原 betterncm.isMRBNCM", h.window.betterncm.isMRBNCM, false);
        assert.strictEqual(h.window.registeredCalls, legacyReg, "卸载后不应改动宿主 registeredCalls");
        t.ok("卸载保持宿主 registeredCalls 原值");
        assert.ok(fakeWorker.terminated, "卸载应终止 NCM Worker");
        assert.strictEqual(h.window.FP3Bridge.state.ncmWorkerRef, null, "卸载后 ncmWorkerRef 应清空");
        t.ok("卸载终止 NCM Worker 并清空引用");
        assert.ok(!Object.prototype.hasOwnProperty.call(h.window, "__FP3_REGISTERED_CALLS__"),
            "卸载应删除本插件新增的内部注册表全局名");
        t.ok("卸载删除内部注册表全局名");
        h.dispose();

        // =========================================================== 2. 禁用冷启动
        var disabledStore = { "fp3.config.v2": JSON.stringify({ enabled: false }) };
        var hd = make(disabledStore);
        var dCall = hd.channel.call;
        var dReg = hd.channel.registerCall;
        hd.plugin.__boot();
        await hd.settle(20);

        t.eq("禁用冷启动状态为禁用", hd.window.FP3Bridge.state.enabled, false);
        assert.strictEqual(hd.channel.call, dCall, "禁用冷启动不应包装 channel.call");
        t.ok("禁用冷启动不改写 channel.call");
        assert.strictEqual(hd.channel.registerCall, dReg, "禁用冷启动不应包装 channel.registerCall");
        t.ok("禁用冷启动不改写 channel.registerCall");
        t.eq("禁用冷启动不盲发原生 pause", originCalls(hd, "audioplayer.pause").length, 0);
        assert.ok(hd.window.document.getElementById("fp3-disabled-style"), "禁用冷启动应显示禁用样式");
        t.ok("禁用冷启动显示禁用样式");

        var ticks = 0;
        hd.window.FP3Bridge.state.lyrics.tick = function () { ticks++; };
        await new Promise(function (resolve) { setTimeout(resolve, 1150); });
        t.eq("禁用状态进度泵不驱动歌词 tick", ticks, 0);

        unload(hd);
        await hd.settle(10);
        assert.strictEqual(hd.window.document.getElementById("fp3-disabled-style"), null,
            "卸载后应移除禁用样式");
        t.ok("卸载移除禁用样式");
        t.ok("禁用卸载后钩子仍为原函数",
            hd.channel.call === dCall && hd.channel.registerCall === dReg);
        hd.dispose();
    } finally {
        hosts.forEach(function (h) { h.dispose(); });
    }
};
