// GPL-3.0-or-later. Synthetic labels only, no network, no actual player.
"use strict";
const fake = require("./fake-host");
const path = require("path");
const files = require("../manifest.json").injects.Main.map(m => path.join(__dirname,"..",m.file));

module.exports = async function(t) {
    const h = fake.createSandbox(files,{quiet:true});
    try {
        const w = h.window;
        let ms = 10000, pos = 0, playing = true, index = 0;
        const jobs = new Map(), sent = [], cfg = {mode:"mirror",mirrorPolicy:"always",silentClock:false,seekThrottleMs:200};
        const ly = w.FP3Lyrics.create({
            now:()=>ms, cfg:()=>cfg, setConfig:patch=>Object.assign(cfg,patch),
            getPosition:()=>pos, isAdvancing:()=>playing,
            setTimeout(fn,delay){ jobs.set(++index,{fn,at:ms+delay}); return index; },
            clearTimeout(id){ jobs.delete(id); },
            originCall(name,cb,args){ sent.push([name,args]); cb(true); return true; }
        });
        function drain(){ for(const [id,job] of jobs) if(ms >= job.at){ jobs.delete(id);job.fn(); } }
        const calls = name => sent.filter(c => c[0] === name).map(c => c[1]);
        const seek = x => ly.mirrorCommand("audioplayer.seek",["a","a|seek|",x]);
        function progress(x,dt=100,id="a"){ ms+=dt; ly.noteNativeEvent("audioplayer.onPlayProgress",[id,x]); }
        ly.onFrontendLoad("a",{songDuration:700000},["a",{}]);
        ly.noteCall("winhelper.setNativeWindowShow",["desktop_lyrics",true]);
        ly.noteCall("player.showTranslateLyric",[false]);
        t.eq("显示选项不改变桌面窗口状态",ly.status().window.open,true);
        const source = Object.freeze({playid:"a|play|1",lrc:"[ar:test]\r\n[00:01.2]A\n[00:03.05]B\n[04:29.640]C",
            tlrc:"[00:01.200]甲\n[00:03.15]乙\n[04:29.64]丙",romalrc:"[00:01.20]D\n[00:08.90]E",yrc:"original",extra:"kept"});
        const out = ly.noteCall("player.setLyrics",[source])[0];
        t.eq("原文统一为毫秒，保留元数据与换行",out.lrc,"[ar:test]\r\n[00:01.200]A\n[00:03.050]B\n[04:29.640]C");
        t.eq("译文只对齐唯一的邻近行",out.tlrc,"[00:01.200]甲\n[00:03.050]乙\n[04:29.640]丙");
        t.eq("未匹配的罗马音不挪动",out.romalrc,"[00:01.200]D\n[00:08.900]E");
        t.eq("保留逐字歌词和未知扩展字段",out.yrc+out.extra,"originalkept");
        t.eq("客户端原对象保持不变",source.tlrc.includes("03.15]"),true);
        const rows = (lrc,tlrc) => (ly.noteCall("player.setLyrics",[{lrc,tlrc}])||[{tlrc}])[0].tlrc;
        t.eq("不合并两行译文",rows("[00:01.000]a","[00:00.990]1\n[00:01.010]2"),"[00:00.990]1\n[00:01.010]2");
        t.eq("相邻两行均可能匹配则不挪动",rows("[00:01.000]a\n[00:01.300]b","[00:01.150]1"),"[00:01.150]1");
        t.eq("多时间戳不重排",rows("[00:01.2][00:05.3]a","[00:01.3]1"),"[00:01.3]1");
        t.eq("跳过单独校准过的来源",rows("[offset:-100]\n[00:01.20]a","[00:01.3]1"),"[00:01.3]1");
        t.eq("重复时间戳只转换精度",rows("[00:01.2]a\n[00:01.2]b","[00:01.3]1"),"[00:01.300]1");
        ly.noteCall("player.setLyrics",[source]);
        ly.noteCall("player.setOffset",[-80]);
        seek(15); ms+=80; seek(60); ms+=130; seek(120); drain();
        t.eq("迟到的节流任务不能覆盖较新位置",calls("audioplayer.seek").map(c=>c[2]).join(","),"15,120");
        ms+=20; seek(145); pos=144.98; ly.landed();
        ms+=20; ly.seeking(); ms+=120; drain();
        t.eq("再次拖动取消旧歌词刷新",calls("player.setLyrics").length,0);
        pos=269.64; ly.landed(); ms+=100; drain();
        t.eq("最后一次拖动使用实际媒体位置",calls("audioplayer.seek").pop()[2],269.64);
        t.eq("合并双语重定位",calls("player.setLyrics").length,1);
        t.eq("恢复镜像的用户校准",calls("player.setOffset").pop()[0],-80);
        t.eq("诊断不带歌词内容",JSON.stringify(ly.probeSnapshot()).includes("丙"),false);
        pos=0;
        for(let i=0;i<25;i++){pos+=0.1;progress(pos+(i%2?0.25:-0.25));}
        t.eq("忽略正负交替的瞬时抖动",ly.status().sync.corrections,0);
        for(let i=0;i<15;i++)progress(pos+5,100,"other");
        t.eq("丢弃其他曲目进度",ly.status().sync.corrections,0);
        // Ten minutes at normal speed. The mirror loses 1 ms per second.
        let native=pos, peak=0, lastFix=-Infinity, shortest=Infinity;
        for(let i=0;i<6000;i++){
            pos+=0.1; native+=0.0999;
            drain();
            const n=ly.status().sync.corrections;
            progress(native);
            if(ly.status().sync.corrections>n){
                native=calls("audioplayer.seek").pop()[2];
                shortest=Math.min(shortest,ms-lastFix); lastFix=ms;
            }
            peak=Math.max(peak,Math.abs(pos-native));
        }
        t.eq("十分钟累积漂移得到校正",ly.status().sync.corrections,3);
        t.eq("模拟慢钟最大误差低于 170 毫秒",peak<0.17,true);
        t.eq("校正有冷却期",shortest>=2200,true);
        t.eq("每次纠偏后同步两行，不连续刷新",calls("player.setLyrics").length,4);
        playing=false;
        for(let i=0;i<40;i++)progress(pos-1);
        t.eq("暂停时不追赶旧回调",ly.status().sync.corrections,3);
        ly.landed(); ly.onFrontendLoad("b",{songDuration:40000},["b",{}]); ms+=120;drain();
        t.eq("跨曲取消旧歌词",calls("player.setLyrics").length,4);
        ly.setMode("off");
        t.eq("关闭时不加工时间戳",ly.noteCall("player.setLyrics",[source]),undefined);

        const queue=[];
        const direct=w.FP3DirectLyrics.create({now:()=>ms,position:()=>pos,originCall(n,cb,a){queue.push([a[0],cb]);return true;}});
        direct.reset("a");direct.windowState(true);direct.note("player.setLyrics",[{lrc:"A"}]);direct.note("player.setOffset",[200]);
        pos=1;direct.update();ms+=5;pos=269.64;direct.update(true);
        queue[0][1](false);
        t.eq("定位绕过过期回调和发送间隔",queue[1][0],269840);
        t.eq("旧响应不能结束新请求",direct.status().pending,true);
        queue[1][1](true);
        let max=0;
        for(let i=0;i<6000;i++){
            ms+=100;pos=(i+1)/10;
            direct.update();
            const [v,ack]=queue[queue.length-1];ack(true);
            max=Math.max(max,Math.abs(v-((i+1)*100+200)));
        }
        t.eq("直驱十分钟每次定位均使用媒体时间与校准",max,0);

        h.plugin.__boot(); await h.settle(6);
        const b=w.FP3Bridge;
        b.lyrics().setMode("direct");
        b.startProgressTimer(1000);
        h.channel.__setNative("player.setOffset",cb=>cb(true));
        const call=(n,a)=>w.channel.call(n,()=>{},a);
        const actual=n=>h.channel.__calls.filter(c=>c.op==="call"&&c.name===n).map(c=>c.args[0]);
        call("audioplayer.load",["a",{format:"mp3",musicurl:"https://example.invalid/test"}]);
        const a=b.state.currentAudioPlayer;
        call("winhelper.setNativeWindowShow",["desktop_lyrics",true]);
        call("player.setLyrics",[source]);call("player.setOffset",[200]);
        a.readyState=4;a.duration=310;a.paused=true;a.currentTime=1;a.dispatch("timeupdate");
        t.eq("媒体事件独立于慢速界面刷新",actual("player.setOffset").pop(),1200);
        for(const target of [269.64,1.1,298.2,0,309.7]){
            a.seeking=true;a.dispatch("seeking");a.currentTime=target;
            a.seeking=false;a.dispatch("seeked");
        }
        t.eq("暂停前跳回跳后立即对齐",actual("player.setOffset").pop(),309900);
        await new Promise(r=>setTimeout(r,140));
        t.eq("快速拖动仅补发一次双语数据",actual("player.setLyrics").length,2);
        t.eq("补发后仍保留用户校准",actual("player.setOffset").pop(),309900);
        t.eq("直驱无需后台原生音频",actual("audioplayer.play").length+actual("audioplayer.load").length,0);
        let mounted;
        h.betterncm.fs.mountFile=()=>new Promise(r=>{mounted=r;});
        call("audioplayer.load",["b",{format:"mp3",path:"new.mp3"}]);
        call("audioplayer.seek",["b","b|seek|1",68]);
        call("audioplayer.seek",["a","a|seek|2",20]);
        t.eq("等新音源时不修改上一首位置",a.currentTime,309.7);
        let read;
        w.channel.call("audioplayer.getPlayedTime",x=>{read=x;},[]);
        t.eq("客户端轮询只能读到新曲等待中的落点",read,68);
        mounted("blob:test");await h.settle(6);
        const next=b.state.currentAudioPlayer;
        next.readyState=1;next.dispatch("loadedmetadata");
        t.eq("新曲就绪恢复最近一次有效跳转",next.currentTime,68);
        const count=actual("player.setOffset").length;
        a.dispatch("seeked");a.dispatch("timeupdate");
        t.eq("旧媒体事件不能改变歌词位置",actual("player.setOffset").length,count);
    } finally {h.dispose();}
};
