/**
 * test-lyrics.js — 桌面歌词桥（FP3 3.0.0）
 *
 * 桌面歌词跟的是**原生播放器状态机**，而 FP3 拦掉了 `audioplayer.load`，
 * 原生从没加载过这首歌 → 进度恒 0 → 歌词不动。本模块给两条路：
 *   probe  —— 零副作用，只统计命令名，用来确认歌词到底是走命令还是读原生状态；
 *   mirror —— 让原生也加载同一首并静音，恢复桌面歌词，声音仍只从前端出。
 *
 * 覆盖：
 *   1. probe 只统计不动作（一个命令都不转发）；
 *   2. lyric 相关命令能被识别并上报（emit lyricCommandSeen）；
 *   3. probeSnapshot 落盘结构可用（callNames / lyricNames / hint）；
 *   4. mirror：load → setVolume 0 → play 的顺序，且用的是**原始 audioInfo**；
 *   5. mirror：同一首重入不重复加载；
 *   6. mirror：play/pause/seek 转发；setVolume 被强制为 0（前端才是音量源）；
 *   7. mirror：stop 转发并解除镜像；
 *   8. stopMirror 恢复原生音量（不能把用户音量永久留在 0）；
 *   9. 原生回退（onNativeFallback）必须解除镜像并恢复音量，否则回退后依然无声；
 *  10. setMode 离开 mirror 会自动解除镜像；
 *  11. 未知模式回退 probe；off 模式完全不动。
 *
 * License: GPL-3.0-or-later
 */
"use strict";

var path = require("path");
var assert = require("assert");
var fake = require("./fake-host");

var PKG = path.join(__dirname, "..");

function rig(initialMode) {
    var host = fake.createSandbox([path.join(PKG, "fp3-lyrics.js")], { quiet: true });
    var L = host.window.FP3Lyrics;

    var clock = 1000000;
    var cfg = { mode: initialMode || "probe", muteNative: true };
    var sent = [];
    var events = [];
    var volume = 0.72;

    var ly = L.create({
        log: function () { },
        emit: function (evt, payload) { events.push({ evt: evt, payload: payload }); },
        now: function () { return clock; },
        cfg: function () { return cfg; },
        originCall: function (name, cb, args) { sent.push({ name: name, args: args }); },
        getVolume: function () { return volume; },
        setConfig: function (patch) { Object.keys(patch).forEach(function (k) { cfg[k] = patch[k]; }); }
    });

    return {
        ly: ly, cfg: cfg, sent: sent, events: events,
        names: function () { return sent.map(function (s) { return s.name; }); },
        setClock: function (v) { clock = v; },
        last: function (name) {
            for (var i = sent.length - 1; i >= 0; i--) if (sent[i].name === name) return sent[i];
            return null;
        },
        setVolume: function (v) { volume = v; }
    };
}

var AUDIO_ID = "832241_MQDEEB";
var AUDIO_INFO = { path: "C:\\CloudMusic\\a.ncm", musicurl: "http://x/y.mp3", songId: 832241, type: 0 };

module.exports = async function run(t) {
    // ---------------------------------------------------------------- 1 / 2
    var r = rig("probe");
    r.ly.noteCall("audioplayer.load");
    r.ly.noteCall("audioplayer.onPlayProgress");
    r.ly.noteCall("desktoplyric.updateLyric");
    r.ly.noteRegister("lyric.onChange");
    r.ly.noteCall("desktoplyric.updateLyric");
    t.eq("probe 模式一个命令都不转发", r.sent.length, 0);
    t.eq("probe 记录到调用次数（updateLyric=2）", r.ly.state.calls["desktoplyric.updateLyric"], 2);
    t.ok("lyric 相关命令被识别（" + r.ly.state.lyricNames.join(", ") + "）");
    t.eq("lyricNames 去重（2 条）", r.ly.state.lyricNames.length, 2);
    var seenEvents = r.events.filter(function (e) { return e.evt === "lyricCommandSeen"; });
    t.eq("每条新发现的 lyric 命令各上报一次", seenEvents.length, 2);

    // ---------------------------------------------------------------- 3
    var snap = r.ly.probeSnapshot();
    t.ok("probeSnapshot 带 callNames（" + snap.callNames.length + " 个）");
    t.ok("probeSnapshot 带 registerNames（" + snap.registerNames.length + " 个）");
    assert.ok(/原生播放器状态/.test(snap.hint), "hint 应提示「读原生状态 → 用 mirror」");
    t.ok("probeSnapshot 可直接 JSON 落盘（" + JSON.stringify(snap).length + " 字符）");

    // ---------------------------------------------------------------- 4
    r = rig("mirror");
    var ok = r.ly.startMirror(AUDIO_ID, AUDIO_INFO);
    t.eq("mirror 启动成功", ok, true);
    t.eq("mirror 顺序：load → setVolume → play",
        r.names().join(" , "), "audioplayer.load , audioplayer.setVolume , audioplayer.play");
    var loadCall = r.last("audioplayer.load");
    t.eq("mirror 用原始 audioInfo（让原生自己解密 .ncm）", loadCall.args[1].path, AUDIO_INFO.path);
    t.eq("mirror 把原生音量压到 0", r.last("audioplayer.setVolume").args[2], 0);
    t.eq("镜像状态可查", r.ly.status().mirroring, true);

    // ---------------------------------------------------------------- 5
    var before = r.sent.length;
    r.ly.startMirror(AUDIO_ID, AUDIO_INFO);
    t.eq("同一首重入不重复加载", r.sent.length, before);

    // ---------------------------------------------------------------- 6
    r.ly.mirrorCommand("audioplayer.play", [AUDIO_ID, AUDIO_ID]);
    r.ly.mirrorCommand("audioplayer.pause", [AUDIO_ID, AUDIO_ID]);
    r.ly.mirrorCommand("audioplayer.seek", [AUDIO_ID, AUDIO_ID, 42]);
    t.eq("seek 转发给原生（桌面歌词要看到 seek）", r.last("audioplayer.seek").args[2], 42);
    r.ly.mirrorCommand("audioplayer.setVolume", [AUDIO_ID, AUDIO_ID, 0.9]);
    t.eq("用户调音量时原生必须保持 0（否则两路叠加）", r.last("audioplayer.setVolume").args[2], 0);
    t.eq("非白名单命令不转发", r.ly.mirrorCommand("audioplayer.getVolume", [AUDIO_ID]), false);

    // ---------------------------------------------------------------- 7
    r.ly.mirrorCommand("audioplayer.stop", [AUDIO_ID, AUDIO_ID]);
    t.eq("stop 转发给原生", r.last("audioplayer.stop") !== null, true);
    t.eq("stop 同时解除镜像", r.ly.status().mirroring, false);

    // ---------------------------------------------------------------- 8
    r = rig("mirror");
    r.setVolume(0.42);
    r.ly.startMirror(AUDIO_ID, AUDIO_INFO);
    r.ly.stopMirror();
    t.eq("停止镜像时恢复成用户音量（不是 0）", r.last("audioplayer.setVolume").args[2], 0.42);
    t.eq("停止镜像时暂停原生", r.last("audioplayer.pause") !== null, true);
    t.eq("停止后 mutedNative 归零", r.ly.status().mutedNative, false);

    // ---------------------------------------------------------------- 9
    r = rig("mirror");
    r.setVolume(0.6);
    r.ly.startMirror(AUDIO_ID, AUDIO_INFO);
    r.ly.onNativeFallback();
    t.eq("原生回退 → 恢复音量（否则回退后依旧无声）", r.last("audioplayer.setVolume").args[2], 0.6);
    t.eq("原生回退 → 镜像关闭", r.ly.status().mirroring, false);

    // ---------------------------------------------------------------- 10 / 11
    r = rig("mirror");
    r.ly.startMirror(AUDIO_ID, AUDIO_INFO);
    r.ly.setMode("probe");
    t.eq("离开 mirror 模式自动解除镜像", r.ly.status().mirroring, false);
    t.eq("模式已切换", r.cfg.mode, "probe");
    t.eq("非法模式回退 probe", r.ly.setMode("nonsense"), "probe");

    r = rig("off");
    t.eq("off 模式不镜像", r.ly.startMirror(AUDIO_ID, AUDIO_INFO), false);
    t.eq("off 模式不发任何命令", r.sent.length, 0);
    t.eq("off 模式 getMode 正确", r.ly.getMode(), "off");

    // ---------------------------------------------------------------- 12（3.1.0）
    // 原生播放器认的 id 是主窗口给的串，靠 audioId 猜不出来 ——
    // 所以从客户端自己调用过的命令里学参数形状，优先用它。
    r = rig("mirror");
    r.ly.noteCall("audioplayer.setVolume", ["stream-7f3a", "player-9c21", 0.5]);
    r.ly.startMirror(AUDIO_ID, AUDIO_INFO, [AUDIO_ID, AUDIO_INFO]);
    var volArgs = r.last("audioplayer.setVolume").args;
    t.eq("从真实调用里学到 id0（setVolume 第 1 参数）", volArgs[0], "stream-7f3a");
    t.eq("从真实调用里学到 id1（setVolume 第 2 参数）", volArgs[1], "player-9c21");
    t.eq("学到的形状优先于 load 的 args", volArgs[0] !== AUDIO_ID, true);

    // 没学到形状时退回 load args；load args 第二位是 audioInfo 对象 → 不能当 id
    r = rig("mirror");
    r.ly.startMirror(AUDIO_ID, AUDIO_INFO, [AUDIO_ID, AUDIO_INFO]);
    t.eq("load args 第二位是对象时，用 audioId 顶替 id 串",
        r.last("audioplayer.setVolume").args[1], AUDIO_ID);
    t.eq("load 重新下发时只带 [id, audioInfo]", r.last("audioplayer.load").args.length, 2);

    // ---------------------------------------------------------------- 13（3.1.0）
    // mirrorHealth：把「原生到底动没动」变成一个可判定、可显示的结论
    r = rig("probe");
    t.eq("没开镜像时 health = not-mirroring", r.ly.mirrorHealth().verdict, "not-mirroring");

    r = rig("mirror");
    r.ly.startMirror(AUDIO_ID, AUDIO_INFO);
    t.eq("刚启动 → just-started", r.ly.mirrorHealth().verdict, "just-started");
    t.eq("just-started 不算 ok", r.ly.mirrorHealth().ok, false);

    r.setClock(1001500); // +1.5s：还在等原生第一个回调的窗口内
    t.eq("刚启动 1.5 秒无事件 → waiting", r.ly.mirrorHealth().verdict, "waiting");

    r.setClock(1200000); // +200s 都没有任何原生回调
    t.eq("等太久且连 onLoad 都没有 → native-load-failed",
        r.ly.mirrorHealth().verdict, "native-load-failed");

    r.ly.noteNativeEvent("audioplayer.onLoad");
    t.eq("原生加载了但没进度 → native-loaded-but-stalled",
        r.ly.mirrorHealth().verdict, "native-loaded-but-stalled");

    r.ly.noteNativeEvent("audioplayer.onPlayProgress");
    var hOk = r.ly.mirrorHealth();
    t.eq("原生在推进度 → native-playing", hOk.verdict, "native-playing");
    t.eq("native-playing 即健康（桌面歌词有数据源）", hOk.ok, true);
    t.eq("health 记录原生事件计数", hOk.nativeEvents.progress, 1);

    // ---------------------------------------------------------------- 14（3.1.0）
    // selfTest：给用户一个按钮，点了就把判定写盘，省得来回猜
    var written = null;
    var probe2 = rig("mirror");
    probe2.ly.startMirror(AUDIO_ID, AUDIO_INFO);
    probe2.ly.noteNativeEvent("audioplayer.onLoad");
    var st = probe2.ly.selfTest(function (data) { written = data; });
    t.ok("selfTest 返回 verdict 与 hint（" + st.health.verdict + "）");
    t.eq("selfTest 会调用写盘回调", written !== null, true);
    t.ok("写盘内容含 health（键：" + Object.keys(written).join(",") + "）");
    assert.ok(/原生|进度/.test(written.hint), "hint 应是给人看的中文结论（实际 " + written.hint + "）");
};
