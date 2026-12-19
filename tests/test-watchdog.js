/**
 * test-watchdog.js — 卡死检测与自愈阶梯（FP3 3.0.0）
 *
 * 卡死是「小概率、无法复现」的问题，所以这里用**假时钟**把时间线完全确定下来：
 * 每一步升级、冷却、回退都有确定的时间点，不依赖真实缓动。
 *
 * 覆盖：
 *   1. 时间在走 → 健康，不升级；
 *   2. 应该在播但不前进 → stalled → 第 1 级 resume（含 retryPlay）；
 *   3. 冷却期内不再升级（避免一套连招打空）；
 *   4. 冷却结束后继续升级 reload → rebuild → native；
 *   5. 阶梯用尽 → 回退原生（宁可丢 EQ 也不能没声音）；
 *   6. paused 但状态是「播放中」→ 归因为 paused-but-playing（play() 被拒的典型症状）；
 *   7. 没在播（用户暂停）→ 绝不误升级；
 *   8. 播放恢复 → 状态回 playing；健康足够久后退回第 0 级；
 *   9. 杜比/透传曲目完全不介入；
 *  10. 切歌（onNewTrack）重置阶梯与计数；
 *  11. 原生回退态：原生也长期没进度 → 重新下发原生 load；
 *  12. watchdogState 事件序列可诊断（from/to）。
 *
 * License: GPL-3.0-or-later
 */
"use strict";

var path = require("path");
var assert = require("assert");
var fake = require("./fake-host");

var PKG = path.join(__dirname, "..");

function load() {
    var host = fake.createSandbox([path.join(PKG, "fp3-watchdog.js")], { quiet: true });
    return host.window.FP3Watchdog;
}

/** 可编程的假宿主：时间、快照、动作全部可控 */
function rig(overrides) {
    var W = load();
    var clock = 100000;
    var snap = {
        enabled: true,
        isDolbyAtm: false,
        temporaryDisabled: false,
        hasPlayer: true,
        playing: true,
        playIntent: true,
        hasLoad: true,
        paused: false,
        currentTime: 0,
        readyState: 4,
        sinceLoad: 0,
        nativeProgressAt: 0
    };
    var calls = [];
    var events = [];
    var cfg = {
        enabled: true, stallMs: 1000, intervalMs: 500,
        cooldownMs: 2000, healthyMs: 3000, maxSteps: 4, nativeFallback: true
    };
    Object.keys(overrides || {}).forEach(function (k) { cfg[k] = overrides[k]; });

    var wd = W.create({
        log: function () { },
        emit: function (evt, payload) { events.push({ evt: evt, payload: payload }); },
        now: function () { return clock; },
        cfg: function () { return cfg; },
        snapshot: function () { return snap; },
        actions: {
            resume: function () { calls.push("resume"); },
            retryPlay: function () { calls.push("retryPlay"); },
            softReload: function (pos) { calls.push("softReload@" + pos); },
            rebuild: function (pos) { calls.push("rebuild@" + pos); },
            fallbackNative: function (r) { calls.push("fallbackNative:" + r); },
            nativeReload: function () { calls.push("nativeReload"); }
        }
    });

    return {
        wd: wd, snap: snap, cfg: cfg, calls: calls, events: events,
        at: function (ms) { clock = 100000 + ms; },
        /** 前进到指定时间，并在期间让 currentTime 按 realtime 走动（模拟健康播放） */
        playTo: function (ms, seconds) { clock = 100000 + ms; snap.currentTime = seconds; },
        tick: function () { return wd.tick(); },
        lastState: function () {
            for (var i = events.length - 1; i >= 0; i--) if (events[i].evt === "watchdogState") return events[i].payload;
            return null;
        }
    };
}

module.exports = async function run(t) {
    // ---------------------------------------------------------------- 1
    var r = rig();
    r.at(0); r.snap.currentTime = 10; r.tick();
    r.at(500); r.snap.currentTime = 10.5; r.tick();
    r.at(1000); r.snap.currentTime = 11.0; r.tick();
    t.eq("时间在走 → 状态 playing", r.wd.state.state, "playing");
    t.eq("时间在走 → 不触发任何自救动作", r.calls.length, 0);

    // ---------------------------------------------------------------- 2
    r = rig();
    r.at(0); r.snap.currentTime = 10; r.tick();          // 建立基线
    r.at(400); r.tick();                                  // 没前进 → stalled 计时开始
    t.eq("未前进 → 进入 stalled", r.wd.state.state, "stalled");
    r.at(1500); r.tick();                                 // 超过 stallMs=1000
    t.eq("超过阈值 → 第 1 级 resume", r.calls[0], "resume");
    t.eq("第 1 级还会重试 play()", r.calls[1], "retryPlay");
    t.eq("升级后状态为 recovering", r.wd.state.state, "recovering");

    // ---------------------------------------------------------------- 3 / 4
    r.at(2000); r.tick();   // 距上次动作 500ms < cooldown 2000 → 不升级
    t.eq("冷却期内不重复升级", r.calls.length, 2);
    r.at(2600); r.tick();   // 1900ms 仍不够
    t.eq("冷却期内（1900ms）依然不升级", r.calls.length, 2);
    r.at(4000); r.tick();   // 够冷却 → reload
    t.eq("冷却结束 → 第 2 级 softReload 且带上位置", r.calls[2], "softReload@10");
    r.at(6500); r.tick();
    t.eq("继续 → 第 3 级 rebuild", r.calls[3], "rebuild@10");
    r.at(9000); r.tick();
    t.eq("继续 → 第 4 级 native", r.calls[4], "fallbackNative:watchdog");

    // ---------------------------------------------------------------- 5
    t.eq("阶梯用尽 → 回退原生", r.wd.state.state, "fallback");
    t.eq("本曲累计升级 4 次", r.wd.state.escalations, 4);

    // ---------------------------------------------------------------- 6
    r = rig();
    r.snap.paused = true;             // 元素仍是 paused，但状态认为在播
    r.at(0); r.snap.currentTime = 5; r.tick();
    r.at(1200); r.tick();
    var last = r.wd.state.history[r.wd.state.history.length - 1];
    t.eq("paused 但应在播 → 归因 paused-but-playing", last.reason, "paused-but-playing");

    // ---------------------------------------------------------------- 7
    r = rig();
    r.snap.playing = false;           // 用户主动暂停
    r.at(0); r.snap.currentTime = 5; r.tick();
    r.at(5000); r.tick();
    r.at(20000); r.tick();
    t.eq("用户在暂停 → 绝不误升级", r.calls.length, 0);
    t.eq("用户在暂停 → 状态 idle", r.wd.state.state, "idle");

    // ---------------------------------------------------------------- 8
    r = rig();
    r.at(0); r.snap.currentTime = 10; r.tick();
    r.at(1500); r.tick();                       // 升到 resume
    t.eq("（前置）已升级到第 1 级", r.wd.state.step, 0);
    r.at(5000); r.snap.currentTime = 10.6; r.tick();   // 恢复前进
    t.eq("恢复前进 → 状态 playing", r.wd.state.state, "playing");
    r.at(9000); r.snap.currentTime = 14; r.tick();     // 健康超过 healthyMs=3000
    t.eq("健康足够久 → 阶梯归零", r.wd.state.step, -1);

    // ---------------------------------------------------------------- 9
    r = rig();
    r.snap.isDolbyAtm = true;
    r.at(0); r.snap.currentTime = 1; r.tick();
    r.at(9000); r.tick();
    t.eq("杜比透传曲目 → 完全不介入", r.calls.length, 0);
    t.eq("杜比透传曲目 → 状态 idle", r.wd.state.state, "idle");

    // ---------------------------------------------------------------- 10
    r = rig();
    r.at(0); r.snap.currentTime = 1; r.tick();
    r.at(1500); r.tick();
    var beforeCount = r.calls.length;
    r.wd.onNewTrack();
    t.eq("切歌 → 阶梯重置", r.wd.state.step, -1);
    t.eq("切歌 → 升级计数清零", r.wd.state.escalations, 0);
    r.at(1600); r.snap.currentTime = 0; r.tick();
    t.eq("切歌后基线重置，不会立刻误判卡死", r.calls.length, beforeCount);

    // ---------------------------------------------------------------- 11
    r = rig();
    r.snap.temporaryDisabled = true;   // 已回退原生
    r.snap.playing = true;
    r.snap.nativeProgressAt = 100000;  // 原生很久没进度
    r.at(0); r.tick();                 // 首次心跳：silentFor=0
    r.at(3000); r.tick();
    t.eq("原生回退态 → 状态 fallback", r.wd.state.state, "fallback");
    t.eq("原生也没进度 3s 时还不重发（要 8s）", r.calls.filter(function (c) { return c === "nativeReload"; }).length, 0);
    r.at(9000); r.tick();
    t.eq("原生静默超过 8s → 重新下发原生 load", r.calls[r.calls.length - 1], "nativeReload");
    t.eq("原生重发后 8s 内不重复抖动", (r.at(12000), r.tick(), r.calls.filter(function (c) { return c === "nativeReload"; }).length), 1);
    r.at(18000); r.tick();
    t.eq("原生仍静默 → 再等 8s 后重发一次（不无限抖）", r.calls.filter(function (c) { return c === "nativeReload"; }).length, 2);

    // ---------------------------------------------------------------- 12
    r = rig();
    r.at(0); r.snap.currentTime = 10; r.tick();
    r.at(1500); r.tick();
    var ev = r.lastState();
    t.ok("watchdogState 事件带 from/to 便于诊断（" + ev.from + " → " + ev.to + "）");
    assert.ok(r.events.every(function (e) { return e.evt === "watchdogState"; }), "只应发 watchdogState 事件");
    t.ok("status() 暴露 history 供体检报告使用（" + r.wd.status().history.length + " 条）");

    // ---------------------------------------------------------------- 13
    r = rig({ enabled: false });
    r.cfg.enabled = false;
    r.at(0); r.snap.currentTime = 1; r.tick();
    r.at(9000); r.tick();
    t.eq("开关关闭 → 完全不动", r.calls.length, 0);

    // ---------------------------------------------------------------- 14
    r = rig();
    r.snap.hasPlayer = false;      // 认为在播但播放器没了
    r.snap.sinceLoad = 5000;
    r.at(0); r.tick();
    r.at(1500); r.tick();
    t.ok("有播放意图但没有播放器 → 也能进入自愈（" + r.calls.join(",") + "）");
    assert.ok(r.calls.length > 0, "no-player 故障应触发升级");

    // ---------------------------------------------------------------- 15
    r = rig();
    r.snap.hasPlayer = false;
    r.snap.sinceLoad = 5000;
    r.snap.playIntent = false;
    r.at(0); r.tick();
    r.at(5000); r.tick();
    r.at(20000); r.tick();
    t.eq("没有播放意图时，无播放器不得自愈轰炸原生", r.calls.length, 0);

    // ---------------------------------------------------------------- 16
    r = rig();
    r.snap.temporaryDisabled = true;
    r.snap.hasLoad = false;
    r.snap.nativeProgressAt = 100000;
    r.at(0); r.tick();
    r.at(20000); r.tick();
    t.eq("无 load 参数可重放时，原生回退分支不反复下发 load",
        r.calls.filter(function (c) { return c === "nativeReload"; }).length, 0);
};
