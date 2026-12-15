/**
 * fp3-boot.js — 启动入口（manifest.injects.Main 的**最后一个**文件）
 *
 * 只有这个文件使用 `plugin.onLoad` / `plugin.onConfig`：
 * BetterNCM 的多文件注入里，`plugin` 全局只在最后一份脚本中可用。
 *
 * 职责：
 *   1. 兼容层：`window.FP3`、mainPlugin facade、`betterncm_native.audio`、`betterncm.isMRBNCM`。
 *   2. 按顺序初始化 bridge（会挂 channel 钩子）。
 *   3. 挂配置面板。
 *   4. 卸载清理（若宿主提供 onUnload）。
 *
 * License: GPL-3.0-or-later
 */
(function (g) {
    "use strict";

    var C = g.FP3Core;
    var B = g.FP3Bridge;
    var A = g.FP3Audio;
    var U = g.FP3UI;

    if (!C || !B || !A || !U) {
        try { console.error("[FP3] boot aborted: missing module", { core: !!C, bridge: !!B, audio: !!A, ui: !!U }); } catch (e) { /* ignore */ }
        return;
    }

    var mainPlugin = null;
    var configEl = null;
    var installed = false;

    function installFacade(mp) {
        if (!mp || installed) return;
        installed = true;
        mainPlugin = mp;
        try { g.__FP3_MAIN_PLUGIN__ = mp; } catch (e) { /* ignore */ }

        var S = B.state;

        // ---- 0.1.x 兼容面：旧 NCMParametricEQ / 第三方脚本按这些符号找东西 ----
        try {
            mp.fp3 = S;
            mp.info = S.info;
            mp.getFFTData = function () { return A.getFFTData(); };
            mp.audioSource = function () { return A.state.source; };
            mp.audioContext = function () { return A.state.ctx; };
            mp.audioAnalyser = function () { return A.state.analyser; };
            mp.eqBus = function () { return A.state.eqBus; };
            S.eventBus = mp;
        } catch (e) {
            C.log("error", "facade install failed: " + C.safeErr(e));
        }

        // ---- window.FP3：新公开 API ----
        try {
            g.FP3 = {
                version: C.version,
                core: C,
                audio: A,
                bridge: B,
                ui: U,
                state: S,
                getFFTData: A.getFFTData,
                getFFTDataInto: A.getFFTDataInto,
                audioContext: function () { return A.state.ctx; },
                audioAnalyser: function () { return A.state.analyser; },
                eqBus: function () { return A.state.eqBus; },
                rewire: A.rewire,
                status: B.status,
                setEnabled: B.setEnabled,
                log: C.dumpLog
            };
        } catch (e) {
            C.log("error", "window.FP3 install failed: " + C.safeErr(e));
        }

        // ---- 原生侧 shim（旧版行为，某些主题/插件会探测） ----
        try {
            if (typeof betterncm_native !== "undefined") {
                betterncm_native.audio = {
                    getFFTData: function () { return A.getFFTData(); },
                    acquireFFTData: function () { },
                    releaseFFTData: function () { }
                };
            }
        } catch (e) { /* ignore */ }
        try { (betterncm || {}).isMRBNCM = true; } catch (e) { /* ignore */ }
    }

    function boot(selfPlugin) {
        var mp = (selfPlugin && selfPlugin.mainPlugin) || selfPlugin;
        installFacade(mp);

        var res;
        try {
            res = B.init();
        } catch (e) {
            C.log("error", "bridge init failed: " + C.safeErr(e));
            C.writeDiag("fp3-error.json", { time: C.iso(), where: "bridge.init", error: C.safeErr(e) }, true);
            res = { hooked: false };
        }

        C.log("info", "booted, channel.call hooked=" + !!(res && res.hooked));
        return res;
    }

    function teardown() {
        try { U.destroy(); } catch (e) { /* ignore */ }
        try { B.setEnabled(false, { silent: true }); } catch (e) { /* ignore */ }
        try { C.revokeAllUrls(); } catch (e) { /* ignore */ }
        try {
            if (B.state.progressTimer) {
                clearInterval(B.state.progressTimer);
                B.state.progressTimer = null;
            }
        } catch (e) { /* ignore */ }
        try {
            var w = g.__FP3_NCM_ASYNC__;
            if (w && B.state.ncmWorkerRef) B.state.ncmWorkerRef.terminate();
        } catch (e) { /* ignore */ }
        C.log("info", "torn down");
    }

    // =====================================================================
    // 宿主回调
    // =====================================================================
    try {
        plugin.onLoad(function (selfPlugin) {
            boot(selfPlugin);
        });
    } catch (e) {
        try { console.error("[FP3] plugin.onLoad unavailable", e); } catch (e2) { /* ignore */ }
    }

    try {
        plugin.onConfig(function () {
            if (!configEl) configEl = document.createElement("div");
            try {
                U.mount(configEl);
            } catch (e) {
                C.log("error", "config UI failed: " + C.safeErr(e));
                configEl.textContent = "配置面板渲染失败：" + C.safeErr(e);
            }
            return configEl;
        });
    } catch (e) {
        try { console.warn("[FP3] plugin.onConfig unavailable", e); } catch (e2) { /* ignore */ }
    }

    try {
        if (typeof plugin.onUnload === "function") {
            plugin.onUnload(function () { teardown(); });
        }
    } catch (e) { /* ignore */ }

    // 宿主若已加载完而我们错过了 onLoad（热重载场景），兜底自启动
    try {
        if (typeof plugin.onLoad !== "function" && g.channel) boot(plugin);
    } catch (e) { /* ignore */ }
})(typeof window !== "undefined" ? window : globalThis);
