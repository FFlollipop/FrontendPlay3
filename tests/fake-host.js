/**
 * fake-host.js — 极简 BetterNCM / 浏览器环境模拟，用于离线测试
 *
 * 目的：不依赖网易云本体，就能在 Node 里把插件脚本真正跑起来，断言：
 *   - .ncm 解密往返正确；
 *   - channel.call 拦截后合成的事件序列正确；
 *   - AudioWorklet 生成的源码能被「注册 + 实例化 + 处理音频块」，且 DSP 行为正确；
 *   - 状态迁移不会丢旧配置。
 *
 * 这里刻意实现得「像真的但不假装」：节点真的记录连接关系，analyser 真的吐频谱，
 * worklet 源码真的在 vm 里执行。
 *
 * License: GPL-3.0-or-later
 */
"use strict";

var fs = require("fs");
var path = require("path");
var vm = require("vm");

function makeNode(kind, extra) {
    var node = {
        __kind: kind,
        __connections: [],
        __disconnected: 0,
        connect: function (target) {
            node.__connections.push(target);
            return target;
        },
        disconnect: function (target) {
            if (arguments.length === 0) node.__connections.length = 0;
            else node.__connections = node.__connections.filter(function (link) { return link !== target; });
            node.__disconnected++;
        }
    };
    if (kind === "gain" || kind === "biquad" || kind === "source" || kind === "analyser") {
        node.gain = { value: 1, setValueAtTime: function (v) { this.value = v; } };
        node.frequency = { value: 350, setValueAtTime: function (v) { this.value = v; } };
        node.Q = { value: 1, setValueAtTime: function (v) { this.value = v; } };
        node.detune = { value: 0 };
        node.type = kind === "biquad" ? "peaking" : "";
    }
    if (kind === "compressor") {
        node.threshold = { value: -24, setValueAtTime: function (v) { this.value = v; } };
        node.knee = { value: 30, setValueAtTime: function (v) { this.value = v; } };
        node.ratio = { value: 12, setValueAtTime: function (v) { this.value = v; } };
        node.attack = { value: 0.003, setValueAtTime: function (v) { this.value = v; } };
        node.release = { value: 0.25, setValueAtTime: function (v) { this.value = v; } };
        node.reduction = 0;
    }
    if (kind === "analyser") {
        node.fftSize = 2048;
        node.frequencyBinCount = 1024;
        node.smoothingTimeConstant = 0.8;
        node.minDecibels = -100;     // 与真 AnalyserNode 默认值一致
        node.maxDecibels = -30;
        node.getByteFrequencyData = function (arr) {
            for (var i = 0; i < arr.length; i++) arr[i] = Math.min(255, (i * 3) % 256);
        };
        node.getFloatFrequencyData = function (arr) {
            for (var i = 0; i < arr.length; i++) arr[i] = i < 4 ? -20 : -90;
        };
        node.getByteTimeDomainData = function (arr) {
            for (var j = 0; j < arr.length; j++) arr[j] = 128;
        };
    }
    if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) node[k] = extra[k];
    return node;
}

function makeAudioContext(opts) {
    opts = opts || {};
    var created = { gains: [], biquads: [], sources: [], worklets: [], analysers: [], compressors: [] };
    var ctx = {
        __isFakeContext: true,
        state: "running",
        sampleRate: opts.sampleRate || 48000,
        currentTime: 0,
        destination: makeNode("destination"),
        audioWorklet: {
            __modules: [],
            addModule: function (url) {
                if (opts.failWorklet) return Promise.reject(new Error("addModule failed (simulated)"));
                ctx.audioWorklet.__modules.push(url);
                return Promise.resolve();
            }
        },
        resume: function () { ctx.state = "running"; return Promise.resolve(); },
        close: function () { ctx.state = "closed"; return Promise.resolve(); },
        createGain: function () {
            var n = makeNode("gain");
            created.gains.push(n);
            return n;
        },
        createBiquadFilter: function () {
            var n = makeNode("biquad");
            created.biquads.push(n);
            return n;
        },
        createAnalyser: function () {
            var n = makeNode("analyser");
            created.analysers.push(n);
            return n;
        },
        // DynamicsCompressor：native 引擎的限幅兜底（4.0.0）
        createDynamicsCompressor: function () {
            if (opts.failCompressor) throw new Error("NotSupportedError (simulated)");
            var n = makeNode("compressor");
            created.compressors.push(n);
            return n;
        },
        createMediaElementSource: function (el) {
            if (opts.failMediaElementSource) throw new Error("InvalidStateError (simulated)");
            var n = makeNode("source", { __element: el });
            created.sources.push(n);
            return n;
        },
        createBufferSource: function () { return makeNode("bufferSource"); },
        createChannelSplitter: function () { return makeNode("splitter"); },
        createChannelMerger: function () { return makeNode("merger"); },
        __created: created
    };
    return ctx;
}

function makeAudioElement(url) {
    var el = {
        __isFakeAudio: true,
        src: url || "",
        crossOrigin: null,
        preload: "",
        volume: 0.5,
        currentTime: 0,
        duration: 240,
        readyState: 0,
        paused: true,
        __listeners: {},
        __removed: false,
        addEventListener: function (ev, fn) {
            (el.__listeners[ev] || (el.__listeners[ev] = [])).push(fn);
        },
        removeEventListener: function (ev, fn) {
            var l = el.__listeners[ev];
            if (!l) return;
            var i = l.indexOf(fn);
            if (i >= 0) l.splice(i, 1);
        },
        dispatch: function (ev) {
            var l = el.__listeners[ev] || [];
            for (var i = 0; i < l.length; i++) l[i]({ type: ev, target: el });
        },
        play: function () { el.paused = false; return Promise.resolve(); },
        pause: function () { el.paused = true; },
        load: function () { },
        removeAttribute: function (n) { if (n === "src") el.src = ""; },
        remove: function () { el.__removed = true; },
        hasAttribute: function () { return false; },
        buffered: { length: 1, start: function () { return 0; }, end: function () { return 120; } }
    };
    return el;
}

/**
 * 构造一个沙箱 window，并按顺序执行插件文件。
 * @param {string[]} files 绝对路径，按 manifest.injects.Main 顺序
 * @param {object} options
 */
function createSandbox(files, options) {
    options = options || {};
    var events = { dispatched: [], intervals: [], timeouts: [] };

    var storage = options.storage || {};
    var localStorage = {
        getItem: function (k) {
            return Object.prototype.hasOwnProperty.call(storage, k) ? storage[k] : null;
        },
        setItem: function (k, v) { storage[k] = String(v); },
        removeItem: function (k) { delete storage[k]; },
        clear: function () { for (var k in storage) delete storage[k]; },
        __raw: storage
    };

    var document = {
        __elements: [],
        head: {
            appendChild: function (n) { document.__elements.push(n); n.parentNode = document.head; return n; },
            removeChild: function (n) {
                var i = document.__elements.indexOf(n);
                if (i >= 0) document.__elements.splice(i, 1);
                n.parentNode = null;
                return n;
            }
        },
        body: {
            __children: [],
            // 与真实 DOM 对齐：children 就是子元素列表
            get children() { return document.body.__children; },
            contains: function () { return true; },
            appendChild: function (n) { document.body.__children.push(n); n.parentNode = document.body; return n; },
            removeChild: function (c) {
                var i = document.body.__children.indexOf(c);
                if (i >= 0) document.body.__children.splice(i, 1);
                c.parentNode = null;
                return c;
            }
        },
        getElementById: function (id) {
            for (var i = 0; i < document.__elements.length; i++) {
                if (document.__elements[i] && document.__elements[i].id === id) return document.__elements[i];
            }
            return null;
        },
        createElement: function (tag) {
            return makeDomElement(tag);
        },
        createElementNS: function (ns, tag) { return makeDomElement(tag); },
        createTextNode: function (t) { return { textContent: t, nodeType: 3 }; },
        addEventListener: function () { },
        removeEventListener: function () { },
        activeElement: null,
        querySelector: function () { return null; },
        querySelectorAll: function () { return []; }
    };

    function makeDomElement(tag) {
        var e = {
            tagName: String(tag).toUpperCase(),
            style: { cssText: "", display: "" },
            className: "",
            textContent: "",
            innerHTML: "",
            value: "",
            checked: false,
            disabled: false,
            type: "",
            children: [],
            parentNode: null,
            isConnected: true,
            __handlers: {},
            appendChild: function (c) { e.children.push(c); c.parentNode = e; return c; },
            removeChild: function (c) {
                var i = e.children.indexOf(c);
                if (i >= 0) e.children.splice(i, 1);
                c.parentNode = null;
                return c;
            },
            addEventListener: function (ev, fn) {
                (e.__handlers[ev] || (e.__handlers[ev] = [])).push(fn);
            },
            removeEventListener: function (ev, fn) {
                var l = e.__handlers[ev];
                if (!l) return;
                var i = l.indexOf(fn);
                if (i >= 0) l.splice(i, 1);
            },
            dispatchEvent: function (ev) {
                var l = e.__handlers[ev.type] || [];
                for (var i = 0; i < l.length; i++) l[i](ev);
                return true;
            },
            getBoundingClientRect: function () { return { width: 480, height: 260, left: 0, top: 0 }; },
            getContext: function () { return makeCanvas2d(); },
            setPointerCapture: function () { },
            releasePointerCapture: function () { },
            focus: function () { },
            select: function () { },
            remove: function () { if (e.parentNode) e.parentNode.removeChild(e); },
            setAttribute: function (k, v) { e[k] = v; },
            getAttribute: function (k) { return e[k]; },
            contains: function () { return false; }
        };
        return e;
    }

    function makeCanvas2d() {
        var calls = [];
        var ctx2d = {
            __calls: calls,
            canvas: null,
            save: function () { calls.push("save"); },
            restore: function () { calls.push("restore"); },
            beginPath: function () { calls.push("beginPath"); }, closePath: function () { calls.push("closePath"); },
            moveTo: function (x, y) { calls.push({ op: "moveTo", x: x, y: y }); },
            lineTo: function (x, y) { calls.push({ op: "lineTo", x: x, y: y }); },
            arc: function () { calls.push("arc"); }, fill: function () { calls.push("fill"); },
            stroke: function () { calls.push("stroke"); }, fillRect: function () { calls.push("fillRect"); }, clearRect: function () { calls.push("clearRect"); },
            strokeRect: function () { calls.push("strokeRect"); }, rect: function () { calls.push("rect"); },
            quadraticCurveTo: function (cx, cy, x, y) { calls.push({ op: "quad", x: x, y: y }); },
            bezierCurveTo: function () { calls.push("bezier"); }, ellipse: function () { calls.push("ellipse"); },
            setLineDash: function () { calls.push("dash"); }, fillText: function () { calls.push("fillText"); },
            measureText: function () { return { width: 10 }; },
            createLinearGradient: function () { return { addColorStop: function () { } }; },
            createRadialGradient: function () { return { addColorStop: function () { } }; },
            setTransform: function () { }
        };
        return ctx2d;
    }

    var blobs = {};
    var blobSeq = 0;

    function Blob(parts, opts) {
        this.__parts = parts || [];
        this.type = (opts && opts.type) || "";
        this.size = String(this.__parts.join("")).length;
    }
    Blob.prototype.text = function () {
        var self = this;
        return Promise.resolve(self.__parts.join(""));
    };

    var URLShim = {
        createObjectURL: function (blob) {
            var id = "blob:fake/" + (++blobSeq);
            blobs[id] = blob;
            return id;
        },
        revokeObjectURL: function (id) { delete blobs[id]; },
        __blobs: blobs,
        __text: function (id) {
            var b = blobs[id];
            return b ? b.__parts.join("") : null;
        }
    };

    var rafQueue = [];
    var sandbox = {
        console: options.quiet ? { log: function () { }, warn: function () { }, error: function () { } } : console,
        setTimeout: function (fn, ms) {
            var id = setTimeout(fn, Math.min(ms || 0, 5));
            events.timeouts.push(id);
            return id;
        },
        clearTimeout: function (id) { clearTimeout(id); },
        setInterval: function (fn, ms) {
            var id = setInterval(fn, Math.max(ms || 1000, 20));
            events.intervals.push(id);
            return id;
        },
        clearInterval: function (id) {
            clearInterval(id);
            var i = events.intervals.indexOf(id);
            if (i >= 0) events.intervals.splice(i, 1);
        },
        requestAnimationFrame: function (fn) {
            rafQueue.push(fn);
            return rafQueue.length;
        },
        cancelAnimationFrame: function (id) { rafQueue[id - 1] = null; },
        __flushRaf: function (times) {
            var n = times || 1;
            for (var i = 0; i < n; i++) {
                var q = rafQueue.slice();
                rafQueue.length = 0;
                for (var j = 0; j < q.length; j++) if (q[j]) q[j](Date.now());
            }
        },
        document: document,
        localStorage: localStorage,
        navigator: { userAgent: "FakeHost/1.0 (BetterNCM test)", clipboard: null },
        location: { href: "https://music.163.com/" },
        devicePixelRatio: 2,
        performance: { now: function () { return Date.now(); } },
        Blob: Blob,
        URL: URLShim,
        CustomEvent: function CustomEvent(type, init) {
            this.type = type;
            this.detail = init && init.detail;
        },
        Event: function Event(type) { this.type = type; },
        AudioContext: function AudioContext() {
            var c = makeAudioContext(options.audioContextOpts);
            sandbox.__lastContext = c;
            return c;
        },
        webkitAudioContext: function () { },
        AudioWorkletNode: function AudioWorkletNode(ctx, name, opts) {
            var messages = [];
            var node = makeNode("worklet", {
                __name: name,
                __opts: opts,
                __messages: messages,
                port: {
                    postMessage: function (m) { messages.push(m); },
                    onmessage: null
                }
            });
            (ctx.__created.worklets || (ctx.__created.worklets = [])).push(node);
            return node;
        },
        Audio: function Audio(url) {
            var el = makeAudioElement(url);
            sandbox.__audios.push(el);
            return el;
        },
        __audios: [],
        Float32Array: Float32Array,
        Uint8Array: Uint8Array,
        Uint32Array: Uint32Array,
        Int32Array: Int32Array,
        ArrayBuffer: ArrayBuffer,
        DataView: DataView,
        Math: Math,
        JSON: JSON,
        Date: Date,
        isFinite: isFinite,
        parseInt: parseInt,
        parseFloat: parseFloat,
        Number: Number,
        String: String,
        Object: Object,
        Array: Array,
        Error: Error,
        Promise: Promise,
        TextDecoder: TextDecoder,
        TextEncoder: TextEncoder,
        atob: function (s) { return Buffer.from(s, "base64").toString("binary"); },
        btoa: function (s) { return Buffer.from(s, "binary").toString("base64"); },
        prompt: function () { return options.promptValue || ""; },
        confirm: function () { return options.confirmValue !== false; },
        alert: function () { },
        __events: events,
        __storage: storage
    };
    sandbox.window = sandbox;
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;
    sandbox.top = sandbox;

    // ---- betterncm 宿主模拟 ----
    var fsCalls = [];
    var fakeFiles = options.files || {};
    var betterncm = {
        fs: {
            readFile: function (p) {
                fsCalls.push({ op: "readFile", path: p });
                if (!Object.prototype.hasOwnProperty.call(fakeFiles, p)) {
                    return Promise.reject(new Error("ENOENT " + p));
                }
                return Promise.resolve(fakeFiles[p]);
            },
            mountFile: function (p) {
                fsCalls.push({ op: "mountFile", path: p });
                if (options.failMount) return Promise.reject(new Error("mount failed (simulated)"));
                return Promise.resolve("blob:fake/mounted/" + encodeURIComponent(path.basename(p)));
            },
            writeFileText: function () { return Promise.resolve(); }
        },
        __fsCalls: fsCalls
    };
    sandbox.betterncm = betterncm;
    sandbox.betterncm_native = {
        fs: {
            writeFileText: function (p, t) {
                fsCalls.push({ op: "writeFileText", path: p, text: t });
                return Promise.resolve();
            }
        }
    };

    // ---- channel 命令桥模拟 ----
    var channel = {
        __calls: [],
        __handlers: {},
        registerCall: function (name, callback) {
            channel.__handlers[name] = callback;
            channel.__calls.push({ op: "registerCall", name: name });
        },
        call: function (name, callback, args) {
            // 原生默认实现：只记录；测试自己决定原生行为
            channel.__calls.push({ op: "call", name: name, args: args, callback: callback });
            var native = channel.__native && channel.__native[name];
            if (native) return native(callback, args);
            if (options.defaultNativeReply !== undefined) {
                if (typeof callback === "function") callback(options.defaultNativeReply);
            }
            return undefined;
        },
        __setNative: function (name, fn) { channel.__native[name] = fn; },
        __native: {}
    };
    sandbox.channel = channel;

    // ---- plugin 宿主模拟 ----
    var pluginHost = {
        onLoadFns: [],
        onConfigFns: [],
        onUnloadFns: [],
        onLoad: function (fn) { pluginHost.onLoadFns.push(fn); },
        onConfig: function (fn) { pluginHost.onConfigFns.push(fn); },
        onUnload: function (fn) { pluginHost.onUnloadFns.push(fn); },
        __boot: function () {
            for (var i = 0; i < pluginHost.onLoadFns.length; i++) pluginHost.onLoadFns[i](pluginHost);
        }
    };
    sandbox.plugin = pluginHost;

    var context = vm.createContext(sandbox);
    sandbox.__context = context;

    // ---- 执行注入文件（按 manifest 顺序）----
    var executed = [];
    for (var i = 0; i < files.length; i++) {
        var file = files[i];
        var code = fs.readFileSync(file, "utf8");
        try {
            vm.runInContext(code, context, { filename: file });
            executed.push(path.basename(file));
        } catch (e) {
            var err = new Error("failed to execute " + path.basename(file) + ": " + e.message);
            err.stack = e.stack;
            throw err;
        }
    }

    // ---- 宿主里常见的全局 ----
    sandbox.loadedPlugins = sandbox.loadedPlugins || {};

    return {
        window: sandbox,
        context: context,
        plugin: pluginHost,
        channel: channel,
        betterncm: betterncm,
        storage: storage,
        events: events,
        urlShim: URLShim,
        executed: executed,
        blobs: blobs,
        fsCalls: fsCalls,
        flushRaf: function (n) { sandbox.__flushRaf(n); },
        /** 让所有 pending 的 promise 链跑完 */
        settle: function (rounds) {
            var n = rounds || 12;
            var p = Promise.resolve();
            for (var i = 0; i < n; i++) p = p.then(function () { return new Promise(function (r) { setTimeout(r, 0); }); });
            return p;
        },
        /** 清理所有定时器，避免测试挂住 */
        dispose: function () {
            var list = events.intervals.slice();
            for (var i = 0; i < list.length; i++) clearInterval(list[i]);
            events.intervals.length = 0;
            for (var j = 0; j < events.timeouts.length; j++) clearTimeout(events.timeouts[j]);
            events.timeouts.length = 0;
        }
    };
}

module.exports = {
    createSandbox: createSandbox,
    makeAudioContext: makeAudioContext,
    makeAudioElement: makeAudioElement,
    makeNode: makeNode
};
