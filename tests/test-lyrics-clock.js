/**
 * test-lyrics-clock.js — 静音时钟镜像（fp3-lyrics 2.1.0）
 *
 * 覆盖：
 *   1. 有 writeFile 且有 songDuration 时，镜像走静音 WAV，不再加载原曲；
 *   2. WAV 头 / 采样率 / 8bit / 静音字节 / data 长度正确；
 *   3. 加载阶段收到 play 先排队，等原生 onLoad(code=0) 后才真正 play + seek；
 *   4. pause/resume 与重复 play 不重启时钟；
 *   5. writeFile 失败或 onLoad 失败时回退原音频镜像；
 *   6. 没有 writeFile / 没有歌曲时长时回退旧同步镜像；
 *   7. 在写文件期间 stopMirror 会作废异步任务并清理文件。
 */
"use strict";

var path = require("path");
var assert = require("assert");
var fake = require("./fake-host");

var PKG = path.join(__dirname, "..");
var AUDIO_ID = "832241_MQDEEB";
var TOKEN = "832241|resume|ABC123";
var INFO = {
    path: "C:\\CloudMusic\\a.ncm",
    musicurl: "http://x/y.mp3",
    songDuration: "900000",
    songId: 832241,
    playId: "832241_U",
    type: 4,
    audioFormat: "flac",
    soundQuality: "hires",
    bitrate: 999000,
    fileSize: 123456,
    md5: "orig",
    extHeader: "xxx",
    playInfoStr: "{}"
};

function wait(ms) { return new Promise(function (r) { setTimeout(r, ms || 1); }); }

function rig(opts) {
    opts = opts || {};
    var host = fake.createSandbox([path.join(PKG, "fp3-lyrics.js")], { quiet: true });
    var L = host.window.FP3Lyrics;
    var clock = 1000000;
    var cfg = { mode: "mirror", muteNative: true, silentClock: true };
    var sent = [];
    var events = [];
    var writes = [];
    var removes = [];
    var position = opts.position != null ? opts.position : 0;
    var volume = 0.7;

    if (opts.write !== false) {
        host.window.betterncm.fs.writeFile = function (p, blob) {
            writes.push({ path: p, blob: blob });
            if (opts.write) return opts.write(p, blob, writes);
            return Promise.resolve(true);
        };
    }
    host.window.betterncm.fs.remove = function (p) {
        removes.push(p);
        if (opts.remove) return opts.remove(p, removes);
        return Promise.resolve(true);
    };
    if (opts.readDir) host.window.betterncm.fs.readDir = opts.readDir;
    host.window.betterncm_native.app = {
        datapath: function () { return "C:\\betterncm"; }
    };
    if (opts.cfg) Object.keys(opts.cfg).forEach(function (k) { cfg[k] = opts.cfg[k]; });

    var ly = L.create({
        log: function () { },
        emit: function (evt, payload) { events.push({ evt: evt, payload: payload }); },
        now: function () { return clock; },
        cfg: function () { return cfg; },
        originCall: function (name, cb, args) { sent.push({ name: name, args: args }); },
        getVolume: function () { return volume; },
        getPosition: function () { return position; },
        setTimeout: opts.setTimeout || function (fn, ms) { return setTimeout(fn, ms); },
        clearTimeout: opts.clearTimeout || function (t) { clearTimeout(t); },
        setConfig: function (patch) { Object.keys(patch).forEach(function (k) { cfg[k] = patch[k]; }); }
    });

    return {
        ly: ly, host: host, cfg: cfg, sent: sent, events: events, writes: writes, removes: removes,
        names: function () { return sent.map(function (s) { return s.name; }); },
        last: function (name) {
            for (var i = sent.length - 1; i >= 0; i--) if (sent[i].name === name) return sent[i];
            return null;
        },
        count: function (name) { return sent.filter(function (s) { return s.name === name; }).length; },
        setPosition: function (v) { position = v; },
        setClock: function (v) { clock = v; }
    };
}

module.exports = async function run(t) {
    // 1. 静音 WAV 生成 + 加载/静音/等待 onLoad
    var r = rig();
    assert.strictEqual(r.ly.startMirror(AUDIO_ID, INFO, [AUDIO_ID, INFO]), true);
    assert.strictEqual(r.ly.status().clock.enabled, true);
    assert.strictEqual(r.ly.status().clock.phase, "preparing");
    assert.strictEqual(r.ly.status().mirroring, true);
    await wait(5);
    assert.strictEqual(r.count("audioplayer.load"), 1);
    var load1 = r.last("audioplayer.load");
    t.eq("静音时钟用 WAV 类型加载", load1.args[1].type, 0);
    t.eq("静音时钟路径是插件数据目录下的 .wav", /^C:\\betterncm\\fp3-clock-\d+-\d+\.wav$/.test(load1.args[1].path), true);
    t.eq("静音时钟 audioFormat=wav", load1.args[1].audioFormat, "wav");
    t.eq("静音时钟不再带 musicurl", load1.args[1].musicurl, undefined);
    t.eq("静音时钟 songDuration 保持毫秒字符串", load1.args[1].songDuration, "900000");
    t.eq("拿到 play 参数前不发送 setVolume", r.count("audioplayer.setVolume"), 0);
    t.eq("加载完成前不发送 play", r.count("audioplayer.play"), 0);
    t.ok("静音镜像记入状态", r.ly.status().clock.seconds === 905);

    // 2. WAV 二进制内容
    var wavBuf = r.writes[0].blob.__parts[0];
    var u8 = new Uint8Array(wavBuf);
    var dv = new DataView(wavBuf);
    function str(off, n) { return String.fromCharCode.apply(null, Array.prototype.slice.call(u8, off, off + n)); }
    t.eq("WAV 头 RIFF", str(0, 4), "RIFF");
    t.eq("WAV 头 WAVE", str(8, 4), "WAVE");
    t.eq("WAV fmt PCM", dv.getUint16(20, true), 1);
    t.eq("WAV 单声道", dv.getUint16(22, true), 1);
    t.eq("WAV 采样率 8000", dv.getUint32(24, true), 8000);
    t.eq("WAV 8bit", dv.getUint16(34, true), 8);
    t.eq("WAV data 长度 = 8000 * 905", dv.getUint32(40, true), 8000 * 905);
    t.eq("WAV 数据是静音中点 128", u8[44], 128);
    t.eq("WAV 总字节 = 44 + data", wavBuf.byteLength, 44 + 8000 * 905);

    // 3. play 先排队，onLoad 成功后才播放 + 按前端位置 seek
    r.setPosition(42.5);
    r.ly.mirrorCommand("audioplayer.play", [AUDIO_ID, TOKEN]);
    await wait(1);
    t.eq("等待 onLoad 时 play 不提前发", r.count("audioplayer.play"), 0);
    t.eq("play 参数已排队", r.ly.state.clock.playArgs[1], TOKEN);
    r.ly.noteNativeEvent("audioplayer.onLoad", [AUDIO_ID, { code: 0, duration: 905 }]);
    t.eq("onLoad 后才发 play", r.count("audioplayer.play"), 1);
    t.eq("play 使用客户端 play 参数", r.last("audioplayer.play").args[1], TOKEN);
    t.eq("play 前用真实参数把原生音量压到 0", r.last("audioplayer.setVolume").args[2], 0);
    t.eq("play 后立刻 seek 到前端位置", r.last("audioplayer.seek").args[2], 42.5);
    t.eq("静音时钟进入 playing", r.ly.status().clock.phase, "playing");
    t.eq("静音时钟标记 enabled", r.ly.status().clock.enabled, true);
    r.ly.noteNativeEvent("audioplayer.onPlayProgress", [AUDIO_ID, 43]);
    t.eq("原生进度回调后 health=native-playing", r.ly.mirrorHealth().verdict, "native-playing");

    // 4. 重复 play 不重启、pause/play 成对
    var playsBefore = r.count("audioplayer.play");
    r.ly.mirrorCommand("audioplayer.play", [AUDIO_ID, TOKEN]);
    t.eq("已在播放时重复 play 不重发", r.count("audioplayer.play"), playsBefore);
    r.ly.mirrorCommand("audioplayer.pause", [AUDIO_ID, TOKEN]);
    t.eq("pause 转发原生", r.last("audioplayer.pause").args[1], TOKEN);
    t.eq("pause 后 playing=false", r.ly.state.clock.playing, false);
    r.ly.mirrorCommand("audioplayer.play", [AUDIO_ID, TOKEN]);
    t.eq("pause 后 play 才真正重发", r.count("audioplayer.play"), playsBefore + 1);
    var seekBefore = r.count("audioplayer.seek");
    r.setClock(1000300);
    r.ly.mirrorCommand("audioplayer.seek", [AUDIO_ID, "s1", 100]);
    t.eq("静音时钟播放中的 seek 转发原生", r.count("audioplayer.seek"), seekBefore + 1);
    t.eq("seek 带新位置", r.last("audioplayer.seek").args[2], 100);
    r.ly.noteTransport("waiting");
    r.ly.noteTransport("waiting");
    t.eq("前端缓冲时暂停静音时钟", r.ly.state.clock.paused, true);
    r.setPosition(269.64);
    r.ly.noteTransport("playing");
    t.eq("缓冲结束恢复镜像", r.ly.state.clock.playing, true);
    t.eq("缓冲结束按真实位置校正", r.last("audioplayer.seek").args[2], 269.64);
    r.ly.noteTransport("waiting");
    r.ly.noteTransport("pause");
    r.ly.noteTransport("playing");
    t.eq("缓冲中手动暂停不自动重启时钟", r.ly.state.clock.playing, false);

    // 5. writeFile 失败 → 回退原音频镜像
    r = rig({ write: function () { return Promise.reject(new Error("disk full")); } });
    r.ly.startMirror(AUDIO_ID, INFO, [AUDIO_ID, INFO]);
    await wait(5);
    t.eq("write 失败回退原音频", r.last("audioplayer.load").args[1].musicurl, INFO.musicurl);
    t.eq("回退状态 phase=legacy", r.ly.status().clock.phase, "legacy");
    t.eq("回退后 clock.enabled=false", r.ly.status().clock.enabled, false);
    t.eq("回退后仍镜像（播放器静音）", r.ly.status().mirroring, true);
    assert.ok(/disk full/.test(r.ly.status().clock.fallback || ""), "fallback 原因应记录 disk full");

    // 6. onLoad 失败 → 回退原音频镜像
    r = rig();
    r.ly.startMirror(AUDIO_ID, INFO, [AUDIO_ID, INFO]);
    await wait(5);
    r.setPosition(269.64);
    r.ly.noteTransport("pause");
    r.ly.noteNativeEvent("audioplayer.onLoad", [AUDIO_ID, { code: -1, errorCode: 7 }]);
    t.eq("onLoad 失败回退原音频", r.last("audioplayer.load").args[1].musicurl, INFO.musicurl);
    t.eq("onLoad 失败后 phase=legacy", r.ly.status().clock.phase, "legacy");
    t.eq("回退镜像保留落点", r.last("audioplayer.seek").args[2], 269.64);
    t.eq("暂停时回退不会私自开始播放", r.count("audioplayer.play"), 0);
    r.ly.noteTransport("play");
    r.ly.mirrorCommand("audioplayer.play", [AUDIO_ID, TOKEN]);
    r.ly.noteTransport("waiting");
    t.eq("回退镜像跟随前端缓冲", r.count("audioplayer.pause"), 1);
    r.setPosition(271.5);
    r.ly.noteTransport("playing");
    t.eq("回退镜像缓冲恢复后校正", r.last("audioplayer.seek").args[2], 271.5);

    // 6b. onLoad 早于客户端 play（没有可用参数）时，先停在 ready 等 play
    r = rig();
    r.ly.startMirror(AUDIO_ID, INFO, [AUDIO_ID, INFO]);
    await wait(5);
    r.ly.noteNativeEvent("audioplayer.onLoad", [AUDIO_ID, { code: 0, duration: 905 }]);
    t.eq("没有 play 参数时不擅自播放", r.count("audioplayer.play"), 0);
    t.eq("没有 play 参数时停在 ready", r.ly.status().clock.phase, "ready");
    r.ly.mirrorCommand("audioplayer.play", [AUDIO_ID, TOKEN]);
    t.eq("客户端 play 到达后开始播放", r.last("audioplayer.play").args[1], TOKEN);
    t.eq("客户端 play 后进入 playing", r.ly.status().clock.phase, "playing");

    // 7. 没有 writeFile / 没有时长 → 旧同步镜像
    r = rig({ write: false });
    r.ly.startMirror(AUDIO_ID, INFO, [AUDIO_ID, INFO]);
    t.eq("无 writeFile 走旧镜像顺序", r.names().join(","), "audioplayer.load,audioplayer.setVolume,audioplayer.play");
    t.eq("无 writeFile 加载原音频", r.last("audioplayer.load").args[1].musicurl, INFO.musicurl);
    r = rig();
    var noDur = JSON.parse(JSON.stringify(INFO));
    delete noDur.songDuration;
    r.ly.startMirror(AUDIO_ID, noDur, [AUDIO_ID, noDur]);
    t.eq("没有时长走旧同步镜像", r.names().join(","), "audioplayer.load,audioplayer.setVolume,audioplayer.play");

    // 8. 写文件期间 stopMirror 作废异步任务
    var resolveWrite;
    r = rig({ write: function () { return new Promise(function (res) { resolveWrite = res; }); } });
    r.ly.startMirror(AUDIO_ID, INFO, [AUDIO_ID, INFO]);
    t.eq("开始写静音文件", r.writes.length, 1);
    r.ly.stopMirror();
    resolveWrite(true);
    await wait(5);
    t.eq("stop 后异步不再发 load", r.count("audioplayer.load"), 0);
    t.eq("stop 后异步不再发 play", r.count("audioplayer.play"), 0);
    t.eq("stop 后清理未使用的时钟文件", r.removes.indexOf(r.writes[0].path) >= 0, true);

    // 9. clockSnapshot 出现在多份诊断里
    r = rig();
    r.ly.startMirror(AUDIO_ID, INFO, [AUDIO_ID, INFO]);
    t.eq("status 带 clock 快照", typeof r.ly.status().clock.phase, "string");
    t.eq("probeSnapshot 带 clock 快照", typeof r.ly.probeSnapshot().clock.phase, "string");
    t.eq("selfTest 带 clock 快照", typeof r.ly.selfTest().clock.phase, "string");

    // 10. 停止静音镜像：stop 释放 WAV 文件句柄；remove 失败按退避重试；迟到原生事件屏蔽尾
    r = rig({
        setTimeout: function (fn) { return setTimeout(fn, 1); },
        remove: function (p, calls) {
            if (calls.length <= 2) return Promise.reject(new Error("file locked"));
            return Promise.resolve(true);
        }
    });
    r.ly.startMirror(AUDIO_ID, INFO, [AUDIO_ID, INFO]);
    await wait(5);
    r.ly.mirrorCommand("audioplayer.play", [AUDIO_ID, TOKEN]);
    r.ly.noteNativeEvent("audioplayer.onLoad", [AUDIO_ID, { code: 0, duration: 905 }]);
    var clockPath = r.writes[0].path;
    r.ly.stopMirror({ reason: "test-stop" });
    t.eq("静音时钟镜像停止时发送原生 stop（释放文件句柄）",
        r.last("audioplayer.stop") && r.last("audioplayer.stop").args[0], AUDIO_ID);
    t.eq("停止镜像后 mirroring=false", r.ly.status().mirroring, false);
    t.eq("停止镜像后仍处于原生事件屏蔽尾", r.ly.shouldShieldNative(), true);
    await wait(30);
    t.eq("删除被锁的时钟文件会重试到成功并清掉待清理记录",
        r.removes.filter(function (p) { return p === clockPath; }).length >= 3 &&
        r.host.window.localStorage.getItem("fp3.lastClockFile") === null, true);
    r.setClock(1002000);
    t.eq("屏蔽尾到期后不再拦截原生事件", r.ly.shouldShieldNative(), false);

    // 11. 启动时清理上次进程遗留的时钟文件，并扫描目录里的其它旧时钟文件
    r = rig({
        readDir: function () {
            return Promise.resolve([
                "C:\\betterncm\\fp3-clock-111-1.wav",
                "C:\\betterncm\\fp3-clock-222.5-2.wav",
                "C:\\betterncm\\other.wav"
            ]);
        }
    });
    r.host.window.localStorage.setItem("fp3.lastClockFile", "C:\\betterncm\\stale-clock.wav");
    r.ly.cleanupStaleClock();
    await wait(5);
    t.eq("启动清理上次遗留的时钟 WAV", r.removes.indexOf("C:\\betterncm\\stale-clock.wav") >= 0, true);
    t.eq("启动扫描清理目录里遗留的旧时钟 WAV",
        r.removes.indexOf("C:\\betterncm\\fp3-clock-111-1.wav") >= 0 &&
        r.removes.indexOf("C:\\betterncm\\fp3-clock-222.5-2.wav") >= 0, true);
    t.eq("清理时不误删非时钟文件", r.removes.indexOf("C:\\betterncm\\other.wav") < 0, true);
    t.eq("清理成功后删除待清理记录",
        r.host.window.localStorage.getItem("fp3.lastClockFile") === null, true);
};
