/**
 * test-lyrics-ondemand.js — 按需镜像（FP3 3.3.0 / fp3-lyrics 2.0.0）
 *
 * 3.3.0 把镜像从"常驻"改成"按需"：只有桌面歌词窗口被证据证明在用的时候才镜像，
 * 其余时刻一个 channel 调用都不发。本套件钉住这条策略的每个分支，外加三把降本扳手：
 *   · 低码率（soundQuality/bitrate/playbrt 降档，且不谎报"已生效"）
 *   · seek 转发节流（歌词只要大致位置）
 *   · 长暂停自动停镜像（原生解码器很占内存）
 *
 * 覆盖：
 *   1. 非 mirror 模式一律不镜像（probe/off 零动作）；
 *   2. 从未收到证据 → 保守放行（宁可多花内存，也不能让歌词突然不动）；
 *   3. 证据 → 窗口开（setDesktopLyricTopMost / winhelper.setNativeWindowShow / 反向动作注册）；
 *   4. 证据 → 窗口关（显式 false / hide 语义）；
 *   5. tick 收敛：窗口关了就 stopMirror（恢复原生音量 + 暂停原生），原因可查；
 *   6. tick 收敛：窗口再打开 → 用上次 load 重建镜像（mirrorRestarts 增）；
 *   7. 证据过期（idleTtlMs）→ 停镜像；
 *   8. 手动钉住（pin true/false/null）优先于一切证据；
 *   9. 低码率：带 musicurl 时降不动必须如实上报 applied=false，且不许改动传给原生的对象；
 *  10. 低码率：不带 URL 时 soundQuality/bitrate/playbrt 真的被降到 standard；
 *  11. seek 节流：间隔内的第二次 seek 不立刻跨进程，合并成一次延迟发送；
 *  12. 长暂停超过 pauseStopMs → tick 停镜像；恢复播放后不再无谓重建；
 *  13. always 策略不受窗口证据影响。
 *
 * License: GPL-3.0-or-later
 */
"use strict";

var path = require("path");
var assert = require("assert");
var fake = require("./fake-host");

var PKG = path.join(__dirname, "..");

var AUDIO_ID = "832241_MQDEEB";
// 实测的真实形状（C:\betterncm\fp3-first-load.json）
var LOCAL_INFO = {
    type: 0,
    path: "C:\\CloudMusic\\a.ncm",
    bitrate: "hires",
    songId: "832241",
    playbrt: 320,
    soundQuality: "hires",
    destLevel: "",
    aiprocessorRatio: 80,
    playId: AUDIO_ID
};
var ONLINE_INFO = {
    type: 1,
    musicurl: "http://m8.music.126.net/x.mp3",
    bitrate: "hires",
    soundQuality: "hires",
    songId: "832241",
    playId: AUDIO_ID
};

function rig(opts) {
    var o = opts || {};
    var host = fake.createSandbox([path.join(PKG, "fp3-lyrics.js")], { quiet: true });
    var L = host.window.FP3Lyrics;
    var clock = 1000000;
    var cfg = Object.assign({
        mode: "mirror",
        muteNative: true,
        mirrorPolicy: "on-demand",
        lowQuality: true,
        idleTtlMs: 1800000,
        pauseStopMs: 90000,
        seekThrottleMs: 200
    }, o.cfg || {});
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
        count: function (name) { return sent.filter(function (s) { return s.name === name; }).length; },
        last: function (name) {
            for (var i = sent.length - 1; i >= 0; i--) if (sent[i].name === name) return sent[i];
            return null;
        },
        clear: function () { sent.length = 0; },
        advance: function (ms) { clock += ms; },
        setClock: function (v) { clock = v; },
        setVolume: function (v) { volume = v; }
    };
}

function wait(ms) {
    return new Promise(function (res) { setTimeout(res, ms); });
}

module.exports = async function run(t) {
    // ----------------------------------------------------------- 1 模式门闸
    var r = rig({ cfg: { mode: "probe" } });
    t.eq("probe 模式：shouldMirror 为 false", r.ly.shouldMirror(), false);
    t.eq("probe 模式：startMirror 拒绝执行", r.ly.startMirror(AUDIO_ID, LOCAL_INFO), false);
    t.eq("probe 模式：一个命令都不发", r.sent.length, 0);

    r = rig({ cfg: { mode: "off" } });
    t.eq("off 模式：shouldMirror 为 false", r.ly.shouldMirror(), false);
    t.eq("off 模式：tick 不发命令", (r.ly.tick(), r.sent.length), 0);

    // -------------------------------------------------- 2 无证据 → 保守放行
    r = rig();
    t.eq("从未收到证据时保守镜像（不能让歌词突然不动）", r.ly.shouldMirror(), true);
    t.ok("原因里点明「未检测到歌词窗口证据」", /未检测到/.test(r.ly.mirrorReason()));

    // -------------------------------------------------------- 3 打开的证据
    r = rig();
    r.ly.noteCall("player.setDesktopLyricTopMost", [true]);
    t.eq("setDesktopLyricTopMost → 窗口在用", r.ly.windowSnapshot().open, true);
    t.eq("证据被记录（seen=true）", r.ly.windowSnapshot().seen, true);

    r = rig();
    r.ly.noteCall("winhelper.setNativeWindowShow", ["DesktopLyric", true]);
    t.eq("winhelper.setNativeWindowShow(lyric,true) → 窗口在用", r.ly.windowSnapshot().open, true);

    r = rig();
    r.ly.noteRegister("player.ondesktoplyricaction");
    t.eq("仅注册回调不会改变窗口状态", r.ly.windowSnapshot().seen, false);

    // -------------------------------------------------------- 4 关闭的证据
    r = rig();
    r.ly.noteCall("player.setDesktopLyricTopMost", [true]);
    r.ly.noteCall("player.setDesktopLyricTopMost", [false]);
    t.eq("显式 false → 窗口已关", r.ly.windowSnapshot().open, false);
    t.eq("窗口关时 shouldMirror 为 false", r.ly.shouldMirror(), false);

    r = rig();
    r.ly.noteCall("winhelper.setNativeWindowShow", ["DesktopLyric", false]);
    t.eq("winhelper…(lyric,false) → 窗口已关", r.ly.windowSnapshot().open, false);

    r = rig();
    r.ly.noteCall("player.hideDesktopLyric", []);
    t.eq("hide 语义的调用 → 窗口已关", r.ly.windowSnapshot().open, false);

    // ------------------------------------------- 5 tick 收敛：窗口关 → 停镜像
    r = rig();
    r.ly.noteCall("player.setDesktopLyricTopMost", [true]);
    r.ly.startMirror(AUDIO_ID, LOCAL_INFO);
    t.eq("按需镜像：窗口在用 → 启动成功", r.ly.isMirroring(), true);
    r.clear();
    r.ly.noteCall("player.setDesktopLyricTopMost", [false]);
    var changed = r.ly.tick();
    t.eq("窗口关后 tick 报告状态变化", changed, true);
    t.eq("镜像已停", r.ly.isMirroring(), false);
    t.eq("停镜像时恢复了原生音量（不是永久 0）", r.last("audioplayer.setVolume").args[2], 0.72);
    t.eq("停镜像时暂停了原生（不再解码）", r.count("audioplayer.pause"), 1);
    t.eq("停止原因可查", r.ly.status().lastStopReason, "window-closed");

    // --------------------------------- 6 tick 收敛：窗口再开 → 重建镜像
    r.clear();
    r.ly.noteCall("player.setDesktopLyricTopMost", [true]);
    r.ly.tick();
    t.eq("窗口重新打开 → 用上次 load 重建镜像", r.ly.isMirroring(), true);
    t.eq("重建时重新 load 了原生", r.count("audioplayer.load"), 1);
    t.eq("重建次数被统计", r.ly.status().mirrorRestarts, 1);

    // ------------------------------------------------------ 7 证据过期
    r = rig({ cfg: { idleTtlMs: 60000 } });
    r.ly.noteCall("player.setDesktopLyricTopMost", [true]);
    r.ly.startMirror(AUDIO_ID, LOCAL_INFO);
    r.advance(61000);
    t.eq("证据过期后 shouldMirror 为 false", r.ly.shouldMirror(), false);
    r.ly.tick();
    t.eq("过期后镜像被停掉", r.ly.isMirroring(), false);

    // ------------------------------------------------------ 8 手动钉住
    r = rig();
    r.ly.noteCall("player.setDesktopLyricTopMost", [false]);
    r.ly.pin(true);
    t.eq("钉住为开：即使窗口关也镜像", r.ly.shouldMirror(), true);
    t.eq("钉住后 tick 会真的重建镜像", (r.ly.startMirror(AUDIO_ID, LOCAL_INFO), r.ly.isMirroring()), true);
    r.ly.pin(false);
    t.eq("钉住为关：立刻停镜像", r.ly.isMirroring(), false);
    r.ly.pin(null);
    t.eq("取消钉住后回到证据判断（窗口仍是关）", r.ly.shouldMirror(), false);

    // ------------------------------------------------------ 9/10 低码率
    r = rig();
    r.ly.noteCall("player.setDesktopLyricTopMost", [true]);
    r.ly.startMirror(AUDIO_ID, ONLINE_INFO);
    var loadArg = r.last("audioplayer.load").args[1];
    t.eq("已带 musicurl 时如实上报「低码率未生效」", r.ly.status().lowQualityApplied, false);
    t.eq("已带 URL 时不许篡改传给原生的对象（否则可能播不了）", loadArg.soundQuality, "hires");

    r = rig();
    r.ly.noteCall("player.setDesktopLyricTopMost", [true]);
    r.ly.startMirror(AUDIO_ID, LOCAL_INFO);
    var li = r.last("audioplayer.load").args[1];
    t.eq("不带 URL 时低码率生效", r.ly.status().lowQualityApplied, true);
    t.eq("soundQuality 降到 standard", li.soundQuality, "standard");
    t.eq("bitrate 降到 standard", li.bitrate, "standard");
    t.eq("playbrt 降到 128", li.playbrt, 128);
    t.eq("path 等播放必需字段原样保留", li.path, LOCAL_INFO.path);
    t.eq("不污染调用方传进来的对象（只改克隆）", LOCAL_INFO.soundQuality, "hires");

    r = rig({ cfg: { lowQuality: false } });
    r.ly.noteCall("player.setDesktopLyricTopMost", [true]);
    r.ly.startMirror(AUDIO_ID, LOCAL_INFO);
    t.eq("关掉低码率后不降档", r.last("audioplayer.load").args[1].soundQuality, "hires");

    // ------------------------------------------------------ 11 seek 节流
    r = rig({ cfg: { seekThrottleMs: 200 } });
    r.ly.noteCall("player.setDesktopLyricTopMost", [true]);
    r.ly.startMirror(AUDIO_ID, LOCAL_INFO);
    r.clear();
    r.ly.mirrorCommand("audioplayer.seek", [AUDIO_ID, AUDIO_ID, 10]);
    t.eq("第一次 seek 立刻转发", r.count("audioplayer.seek"), 1);
    r.ly.mirrorCommand("audioplayer.seek", [AUDIO_ID, AUDIO_ID, 20]);
    r.ly.mirrorCommand("audioplayer.seek", [AUDIO_ID, AUDIO_ID, 30]);
    t.eq("间隔内的后续 seek 被合并（不跨进程）", r.count("audioplayer.seek"), 1);
    await wait(260);
    t.eq("合并后只补发最后一次", r.count("audioplayer.seek"), 2);
    t.eq("补发的是最后那个位置", r.last("audioplayer.seek").args[2], 30);

    r.ly.mirrorCommand("audioplayer.seek", [AUDIO_ID, AUDIO_ID, 90]);
    r.setVolume(0);
    r.ly.onNativeFallback();
    t.eq("切回原生时恢复用户选择的静音", r.last("audioplayer.setVolume").args[2], 0);
    r.clear();
    await wait(250);
    r.ly.tick();
    t.eq("回退后没有旧 seek 或重新加载", r.sent.length, 0);

    r = rig({ cfg: { seekThrottleMs: 0 } });
    r.ly.noteCall("player.setDesktopLyricTopMost", [true]);
    r.ly.startMirror(AUDIO_ID, LOCAL_INFO);
    r.clear();
    r.ly.mirrorCommand("audioplayer.seek", [AUDIO_ID, AUDIO_ID, 1]);
    r.ly.mirrorCommand("audioplayer.seek", [AUDIO_ID, AUDIO_ID, 2]);
    t.eq("把节流设为 0 时逐次转发（可回退到旧行为）", r.count("audioplayer.seek"), 2);

    // ------------------------------------------------------ 12 长暂停降本
    r = rig({ cfg: { pauseStopMs: 5000 } });
    r.ly.noteCall("player.setDesktopLyricTopMost", [true]);
    r.ly.startMirror(AUDIO_ID, LOCAL_INFO);
    r.ly.noteTransport("pause");
    r.advance(4000);
    r.ly.tick();
    t.eq("暂停未超阈值时镜像保留（避免频繁重建）", r.ly.isMirroring(), true);
    r.advance(2000);
    r.ly.tick();
    t.eq("暂停超过阈值后彻底停镜像（释放原生解码器）", r.ly.isMirroring(), false);
    t.eq("停止原因标注为长暂停", r.ly.status().lastStopReason, "pause-idle");

    // ------------------------------------------------------ 13 always 策略
    r = rig({ cfg: { mirrorPolicy: "always" } });
    r.ly.noteCall("player.setDesktopLyricTopMost", [false]);
    t.eq("always 策略忽略窗口证据", r.ly.shouldMirror(), true);
    r.ly.startMirror(AUDIO_ID, LOCAL_INFO);
    t.eq("always 策略下窗口关也持续镜像", r.ly.isMirroring(), true);

    // ------------------------------------------- 附：状态与自检要能解释现状
    r = rig();
    r.ly.noteCall("player.setDesktopLyricTopMost", [false]);
    var st = r.ly.status();
    t.ok("status 带上按需镜像的决策与原因",
        st.shouldMirror === false && typeof st.mirrorReason === "string" && st.window && st.window.seen === true);
    var out = r.ly.selfTest();
    t.ok("自检不再把「没镜像」当成故障，而是解释原因", /不镜像|未镜像|窗口/.test(out.hint));
    t.eq("自检带版本号（可判断装的是哪一版）", out.version, "2.1.0");

    // ------------------------------- 14 无证据宽限期（双解码不让它永久常驻）
    r = rig({ cfg: { mode: "mirror", unknownTtlMs: 5000 } });
    r.ly.startMirror(AUDIO_ID, LOCAL_INFO, [AUDIO_ID, "player-1"]);
    t.eq("没有任何证据时先保守镜像（不能让歌词直接坏掉）", r.ly.isMirroring(), true);
    r.advance(3000);
    r.ly.tick();
    t.eq("宽限期内继续镜像（给窗口打开留时间）", r.ly.isMirroring(), true);
    r.advance(3000);
    r.ly.tick();
    t.eq("宽限期到点：一直没证据就停掉镜像（省下第二遍解码）", r.ly.isMirroring(), false);
    t.eq("停止原因写明 no-evidence-timeout", r.ly.status().lastStopReason, "no-evidence-timeout");
    t.eq("窗口状态记为 assumedClosed", r.ly.windowSnapshot().assumedClosed, true);
    r.ly.tick();
    t.eq("超时后不会立刻又重建（否则是无意义抖动）", r.ly.isMirroring(), false);
    t.ok("无证据宽限期：既不牺牲歌词可用性，也不让双解码永久常驻");

    r.ly.noteCall("player.ondesktoplyricaction", [{ action: "lock" }]);
    t.eq("证据一到就恢复镜像", r.ly.shouldMirror(), true);
    r.ly.tick();
    t.eq("并且 assumedClosed 复位", r.ly.windowSnapshot().assumedClosed, false);
    t.eq("重建后确实在镜像", r.ly.isMirroring(), true);

    r = rig({ cfg: { mode: "mirror", mirrorPolicy: "always", unknownTtlMs: 5000 } });
    r.ly.startMirror(AUDIO_ID, LOCAL_INFO, [AUDIO_ID, "player-2"]);
    r.advance(30000);
    r.ly.tick();
    t.eq("policy=always 时宽限期不生效（用户明确要常驻）", r.ly.isMirroring(), true);

    r = rig({ cfg: { mode: "mirror", unknownTtlMs: 0 } });
    r.ly.startMirror(AUDIO_ID, LOCAL_INFO, [AUDIO_ID, "player-3"]);
    r.advance(600000);
    r.ly.tick();
    t.eq("unknownTtlMs=0 等于关掉这条保护", r.ly.isMirroring(), true);

    r = rig({ cfg: { mode: "mirror", unknownTtlMs: 5000 } });
    r.ly.startMirror(AUDIO_ID, LOCAL_INFO, [AUDIO_ID, "player-4"]);
    r.ly.pin(true);
    r.advance(60000);
    r.ly.tick();
    t.eq("手动钉住开启时宽限期也不算（用户正在看歌词）", r.ly.isMirroring(), true);
};
