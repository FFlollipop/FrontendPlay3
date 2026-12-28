// GPL-3.0-or-later
"use strict";
const path = require("path");
const fake = require("./fake-host");
const files = require("../manifest.json").injects.Main.map(m => path.join(__dirname, "..", m.file));

module.exports = async function(t) {
    const h = fake.createSandbox(files, {quiet:true});
    try {
        const w = h.window;
        let ms = 10000, pos = 4.177;
        const cfg = {mode:"direct"}, sent = [];
        const lyrics = w.FP3Lyrics.create({
            cfg: () => cfg, setConfig: patch => Object.assign(cfg, patch),
            now: () => ms, getPosition: () => pos,
            originCall(name, cb, args) { sent.push([name, args[0]]); cb(true); return true; }
        });
        function load(id) { lyrics.onFrontendLoad(id, {songDuration:422000}, [id, {}]); }
        function windowOpen(visible) { lyrics.noteCall("winhelper.setNativeWindowShow", ["desktop_lyrics",visible]); }
        function data(id) { lyrics.noteCall("player.setLyrics", [{playid:id, lrc:"[00:00.00]PRIVATE_TEST_LINE"}]); }
        function calibration(v) { lyrics.noteCall("player.setOffset", [v]); }
        function tick(elapsed=100) { ms += elapsed; lyrics.syncDirect(); }
        function last() { return sent[sent.length-1][1]; }
        load("a"); data("a"); tick();
        t.eq("未见原生窗口不写入", sent.length, 0);
        windowOpen(true); tick();
        t.eq("未知校准值时不猜测", sent.length, 0);
        calibration(-250); tick();
        t.eq("保留负校准及毫秒精度", last(), 3927);
        tick(4900);
        t.eq("暂停不重发", sent.length, 1);
        data("a"); tick();
        t.eq("暂停时歌词重新下发仍可刷新", sent.length, 2);
        pos = 15; tick(15);
        t.eq("限制短间隔写入", sent.length, 2);
        tick();
        t.eq("暂停中前跳", last(), 14750);
        pos = 1; tick();
        t.eq("回跳无需重建播放器", last(), 750);
        pos = 366; tick();
        t.eq("六分钟以上时间轴", last(), 365750);
        pos = 28.8; calibration(500); tick();
        t.eq("采用最新校准", last(), 29300);
        lyrics.noteCall("player.showTranslateLyric", [false]);
        t.eq("关闭翻译不等于关闭歌词窗口", lyrics.status().direct.visible, true);
        lyrics.noteNativeEvent("audioplayer.onPlayProgress", ["native",6]); tick();
        t.eq("扣除暂停中原生会话的位置", last(), 23300);
        lyrics.noteNativeEvent("audioplayer.onEnd", []); tick();
        t.eq("原生结束后清除基准", last(), 29300);
        const beforeHide = sent.length;
        windowOpen(false); windowOpen(false); tick();
        t.eq("隐藏窗口只恢复一次", sent.length, beforeHide + 1);
        t.eq("恢复最新校准", last(), 500);
        windowOpen(true); tick();
        t.eq("重开窗口后继续对齐", last(), 29300);
        load("b"); tick();
        t.eq("换曲恢复上首偏移", last(), 500);
        t.eq("换曲丢弃旧校准", lyrics.status().direct.calibrated, false);
        data("a"); calibration(100); tick();
        t.eq("旧 playid 不触发直驱", lyrics.status().direct.hasLyrics, false);
        data(); tick();
        t.eq("兼容实机未携带 playid 的歌词", last(), 28900);
        t.eq("导出直驱诊断状态", lyrics.probeSnapshot().direct.reason, "前端同步中");
        t.eq("直驱自检不推荐强制镜像", lyrics.selfTest().hint, "前端同步中");
        t.eq("诊断记录无歌词原文", JSON.stringify([lyrics.status(),lyrics.probeSnapshot()]).includes("PRIVATE_TEST_LINE"), false);
        lyrics.noteCall("player.setMusicOnly", []); tick();
        t.eq("纯音乐释放偏移", last(), 100);
        data(); tick(); lyrics.setMode("off"); tick();
        t.eq("模式退出释放偏移", last(), 100);
        lyrics.setMode("direct"); tick(); lyrics.noteTransport("stop"); tick();
        t.eq("停止释放偏移", last(), 100);
        load("c"); data(); calibration(200); tick(); lyrics.onNativeFallback(); tick();
        t.eq("原生接管释放偏移", last(), 200);
        load("d"); data(); calibration(250); tick(); lyrics.disableDirect(); tick();
        t.eq("禁用释放偏移", last(), 250);
        t.eq("整个直驱过程只调用偏移接口", sent.every(([n]) => n === "player.setOffset"), true);
        t.eq("不进入镜像", lyrics.status().mirroring, false);

        const queue = [];
        const driver = w.FP3DirectLyrics.create({
            now: () => ms, position: () => pos,
            originCall(n, cb, a) { queue.push({cb,value:a[0]}); return true; }
        });
        function prime(id) {
            driver.reset(id); driver.windowState(true);
            driver.note("player.setLyrics", [{yrc:"test"}]);
            driver.note("player.setOffset", [-200]);
        }
        prime("A");
        for (const invalid of [-1,NaN,Infinity,2147484]) { pos = invalid; driver.update(); }
        t.eq("无效位置不写入", queue.length, 0);
        pos = 10; driver.update(); ms += 799; driver.update();
        t.eq("等待回调期间不堆积请求", queue.length, 1);
        prime("B"); driver.update(); queue[0].cb(false); queue[1].cb(false);
        t.eq("跨曲迟到响应不污染新曲", driver.status().pending && !driver.status().restoreFailed, true);
        for (let i=0; i<5; ++i) { ms += 810; driver.update(); }
        t.eq("三次无响应停止写入", driver.status().failures, 3);
        t.eq("超时只重试两次及恢复一次", queue.length, 6);
        t.eq("超时尝试恢复校准", queue[5].value, -200);
        queue[5].cb(false);
        t.eq("恢复失败可观测", driver.status().restoreFailed, true);
        driver.windowState(false); driver.windowState(true); driver.update();
        queue[6].cb(true);
        t.eq("重开窗口后允许恢复同步", driver.status().failures, 0);
        for (let i=0; i<3; ++i) { pos++; ms+=100; driver.update(); queue[7+i].cb(false); }
        t.eq("明确拒绝也会停发", driver.status().reason, "时间同步失败");

        // Exercise the packaged injection order and the actual channel hook, with a fake Audio element.
        h.plugin.__boot();
        await h.settle(8);
        const b = w.FP3Bridge;
        b.lyrics().setMode("direct");
        h.channel.__setNative("player.setOffset", cb => cb(true));
        const invoke = (name,args) => w.channel.call(name, () => {}, args);
        const calls = name => h.channel.__calls.filter(c => c.op === "call" && c.name === name);
        invoke("audioplayer.load", ["demo",{format:"mp3",musicurl:"https://example.invalid/test"}]);
        await h.settle(8);
        invoke("winhelper.setNativeWindowShow", ["desktop_lyrics",true]);
        invoke("player.setLyrics", [{lrc:"label"}]);
        invoke("player.setOffset", [100]);
        const audio = w.__audios[w.__audios.length-1];
        audio.readyState = 4; audio.currentTime = 12.345; audio.seeking = true;
        b.startProgressTimer(35);
        const wait = () => new Promise(r => setTimeout(r,120));
        await wait();
        t.eq("定位过程中仅透传校准", calls("player.setOffset").length, 1);
        audio.seeking = false;
        await wait();
        t.eq("前端进度泵真实接线", calls("player.setOffset").map(c => c.args[0]).join(","), "100,12445");
        t.eq("无额外原生加载或播放", calls("audioplayer.load").length + calls("audioplayer.play").length, 0);
        let finishMount;
        h.betterncm.fs.mountFile = () => new Promise(resolve => { finishMount = resolve; });
        invoke("audioplayer.load", ["next",{format:"mp3",path:"example.mp3"}]);
        invoke("player.setLyrics", [{lrc:"next"}]);
        invoke("player.setOffset", [250]);
        await wait();
        t.eq("新音源等待挂载时隔离旧进度", calls("player.setOffset").map(c => c.args[0]).join(","), "100,12445,100,250");
        finishMount("blob:fake");
        await h.settle(6);
        const next = b.state.currentAudioPlayer;
        next.readyState = 4; next.currentTime = 2;
        await wait();
        t.eq("挂载完成使用新音源位置", calls("player.setOffset").map(c => c.args[0]).join(","), "100,12445,100,250,2250");
        h.plugin.onUnloadFns.slice().forEach(f => f());
        t.eq("卸载时先恢复再拆钩子", calls("player.setOffset").map(c => c.args[0]).join(","), "100,12445,100,250,2250,250");
    } finally { h.dispose(); }
};
