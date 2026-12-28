/**
 * run.js — 零依赖测试运行器（FrontendPlay3）
 *
 * 用法：
 *   node tests/run.js            # 跑全部
 *   node tests/run.js ncm lyrics # 只跑名字包含 ncm / lyrics 的用例
 *
 * License: GPL-3.0-or-later
 */
"use strict";

var SUITES = [
    { id: "direct", name: "直驱原生桌面歌词", file: "./test-direct" },
    { id: "lyrics-sync", name: "桌面双语歌词与拖动定位", file: "./test-sync" },
    { id: "routing-api", name: "第三方插件兼容", file: "./test-extensions" },
    { id: "routing", name: "1.1.0 routing", file: "./test-routing" },
    { id: "ncm", name: "ncm 解密（容器往返 / 分片 / Worker / meta）", file: "./test-ncm" },
    { id: "bridge", name: "FP3 命令桥（拦截 / 合成事件 / 回退 / 旁路）", file: "./test-bridge" },
    { id: "watchdog", name: "卡死自愈阶梯（假时钟 / 四级升级 / 冷却 / 原生回退）", file: "./test-watchdog" },
    { id: "lyrics", name: "桌面歌词桥（probe 观测 / mirror 静音镜像 / 音量恢复）", file: "./test-lyrics" },
    { id: "lyricsclock", name: "静音时钟镜像（WAV 生成 / onLoad 后播放 / 失败回退）", file: "./test-lyrics-clock" },
    { id: "ondemand", name: "按需镜像（窗口门控 / 低码率 / seek 节流 / 长暂停降本）", file: "./test-lyrics-ondemand" },
    { id: "recovery", name: "卡死自愈接线（拖不动 / 心跳 / play 重试 / error 阶梯）", file: "./test-recovery" },
    { id: "boot", name: "启动/卸载清理（钩子与 facade 还原 / 禁用冷启动）", file: "./test-boot" }
];
/**
 * run.js — 零依赖测试运行器
 *
 * 用法：
 *   node tests/run.js            # 跑全部
 *   node tests/run.js ncm dsp    # 只跑名字包含 ncm / dsp 的用例
 *
 * License: GPL-3.0-or-later
 */
"use strict";


var filters = process.argv.slice(2).filter(function (a) { return a.indexOf("-") !== 0; });

var pass = 0, fail = 0, skipped = 0;
var failures = [];

function makeT(suite) {
    return {
        ok: function (msg) {
            pass++;
            console.log("  \u2713 " + msg);
        },
        eq: function (msg, actual, expected) {
            if (actual === expected) {
                pass++;
                console.log("  \u2713 " + msg);
            } else {
                fail++;
                var line = msg + " — 期望 " + JSON.stringify(expected) + "，实际 " + JSON.stringify(actual);
                console.log("  \u2717 " + line);
                failures.push(suite.name + " :: " + line);
            }
        },
        near: function (msg, actual, expected, tol) {
            var d = Math.abs(actual - expected);
            if (d <= tol) {
                pass++;
                console.log("  \u2713 " + msg + "  (" + fmt(actual) + " \u2248 " + fmt(expected) + ")");
            } else {
                fail++;
                var line = msg + " — 期望 " + fmt(expected) + " \u00b1 " + tol + "，实际 " + fmt(actual) + "（偏差 " + fmt(d) + "）";
                console.log("  \u2717 " + line);
                failures.push(suite.name + " :: " + line);
            }
        },
        fail: function (msg) {
            fail++;
            console.log("  \u2717 " + msg);
            failures.push(suite.name + " :: " + msg);
        }
    };
}

function fmt(v) {
    if (typeof v !== "number") return String(v);
    var a = Math.abs(v);
    if (a !== 0 && (a < 0.01 || a >= 1e6)) return v.toExponential(3);
    return (Math.round(v * 10000) / 10000).toString();
}

(async function main() {
    var t0 = Date.now();
    console.log("");
    for (var i = 0; i < SUITES.length; i++) {
        var suite = SUITES[i];
        if (filters.length && !filters.some(function (f) { return suite.id.indexOf(f) >= 0 || suite.name.indexOf(f) >= 0; })) {
            skipped++;
            continue;
        }
        console.log("[" + suite.id + "] " + suite.name);
        var t = makeT(suite);
        var before = fail;
        try {
            var mod = require(suite.file);
            await mod(t);
        } catch (e) {
            fail++;
            var detail = (e && e.stack) || String(e);
            console.log("  \u2717 未捕获异常：" + detail);
            failures.push(suite.name + " :: 未捕获异常 " + ((e && e.message) || e));
        }
        if (fail === before) console.log("  → 通过\n");
        else console.log("  → 有失败\n");
    }

    console.log("==================================================");
    console.log("通过 " + pass + "  失败 " + fail + (skipped ? ("  跳过套件 " + skipped) : "") + "  用时 " + (Date.now() - t0) + "ms");
    if (failures.length) {
        console.log("\n失败明细：");
        failures.forEach(function (f, i) { console.log("  " + (i + 1) + ". " + f); });
    }
    console.log("==================================================");
    process.exitCode = fail > 0 ? 1 : 0;
    // 有些用例会留下宿主定时器，强制退出避免挂住
    setTimeout(function () { process.exit(process.exitCode || 0); }, 50).unref();
})();
