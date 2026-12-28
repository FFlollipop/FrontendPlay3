# 在 BetterNCM 插件中使用 FrontendPlay3

从 1.1.0 起，播放进度、换曲和跳转通知都可以直接读取。使用网易云主窗口的 `window.FP3` 和 `window.FPAudioBus` 即可。调用前检查接口是否存在，旧版和未启用的环境也能正常启动。

## 获取播放状态

`window.FP3.getPlayback()` 返回冻结的对象。通过 `window.FPAudioBus.getHost()?.getPlayback?.()` 也能获取相同结构。每次调用读取当前状态，不含播放地址、歌名、歌词、曲目 ID 或音频对象。

| 字段 | 含义 |
| --- | --- |
| `route` | `frontend` 前端接管，`native` 原生接管或回退，`disabled` 插件停用，`idle` 当前无前端音源 |
| `trackToken` | 本次加载的临时编号。相同曲目重新加载也会变化，插件内部恢复时不变。不要把它保存为歌曲 ID |
| `ready` | 前端已读到媒体信息，且未在恢复中 |
| `seeking` | 正在定位或等待应用定位请求 |
| `position` | 秒。定位中、未就绪或非前端播放时为 `null` |
| `duration` | 秒。时长未知时为 `null` |
| `paused`、`playbackRate` | 暂停状态、播放速度。非前端播放时均为 `null` |

## 订阅事件

使用主窗口的 `fp3:ready` 与 `fp3:unload` 处理加载顺序。若 FrontendPlay3 已经启动，直接读取一次快照。总线的 `on` 返回取消订阅函数。`fpbus:track` 在前端接入一首新曲目时触发一次，此时可能还没有时长。`fpbus:seeked` 只在媒体定位完成后通知。两者的参数与 `getPlayback()` 相同。原有 `fpbus:playState` 仍使用旧参数。

```js
function followPlayback(render) {
    let cleanups = [];
    function detach() {
        for (const remove of cleanups.splice(0)) remove();
    }
    function attach() {
        detach();
        const fp = window.FP3;
        const bus = window.FPAudioBus;
        if (!fp?.getPlayback || !bus?.on) return;
        const read = () => render(fp.getPlayback());
        cleanups = [
            bus.on("fpbus:track", read),
            bus.on("fpbus:seeked", read),
            bus.on("fpbus:playState", read),
            bus.on("fpbus:graphDetached", read)
        ];
        read();
    }
    window.addEventListener("fp3:ready", attach);
    window.addEventListener("fp3:unload", detach);
    attach();
    return () => {
        detach();
        window.removeEventListener("fp3:ready", attach);
        window.removeEventListener("fp3:unload", detach);
    };
}
```

把 `followPlayback(render)` 的返回函数保存到插件的卸载回调里。需要连续显示进度时，在界面可见期间按需读取 `getPlayback()` 。事件的作用是通知状态变化，不能当成计时器。原生接管时停止用上一次快照推算进度。

## 插入音频处理节点

音频总线 v2 支持在宿主接入前注册。使用独有 ID，优先级数值越小越接近音源，默认值为 100。每次重新连接时，`wire` 都会收到新的私有输入。请用传入的上下文创建节点，只清理自己创建的连接。

```js
function addGain(bus) {
    let output = null;
    function unwire() {
        if (output) output.disconnect();
        output = null;
    }
    return bus.registerSlot({
        id: "example.my-plugin.gain",
        priority: 80,
        wire(input, context) {
            unwire();
            output = context.createGain();
            output.gain.value = 1;
            input.connect(output);
            return output;
        },
        unwire
    });
}
```

在总线可用时调用一次 `addGain(window.FPAudioBus)` 并保存返回的注销函数。插件停用或卸载时调用它。不要直接连接扬声器、断开宿主节点或改写播放器命令。分析频谱可优先使用 `FP3.getFFTData()` 或 `FP3.getFFTDataInto()` 。

1.1.0 附带的两个插件使用相同的总线 2.0.1。若已有其他插件先安装 v2 总线，会复用现有实例。旧实例可能没有 `EVENTS.SEEKED`，上面的示例直接使用事件名。测试见 [扩展与卸载](../tests/test-extensions.js) 和 [音频连接](../tests/test-routing.js)。