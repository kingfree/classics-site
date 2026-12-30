/*!
 * ClassicsTTS 合成线程：anytts-zh 预编译 WASM 的离线合成（经典脚本，由 assets/tts.js new Worker() 启动）
 *
 * 引擎：https://github.com/rgrluo/anytts-zh
 *   - 代码：Apache License 2.0（衍生自 kantiai/kanti-tts；见 vendor/tts/LICENSE、NOTICE）
 *   - 预训练女声权重（BZNSYP 语料）：仅限非商业科研使用，不得商用
 *
 * 协议（主线程 ⇄ 本 Worker；见 assets/tts.js）
 *   主线程 → 本线程  { type:"init", id, model, bytes: ArrayBuffer }  初始化（bytes 为 .wasm 文件字节，转移而来）
 *   本线程 → 主线程  { type:"ready", id, model }
 *   主线程 → 本线程  { type:"say", id, model, text, seed }           合成一段文本
 *   本线程 → 主线程  { type:"chunk", id, model, pcm: ArrayBuffer, samples, g2p, peak, ms }
 *   任一步失败       { type:"fail", id, kind, message }
 *   脚本载入后立即发 { type:"boot" }（握手；主线程据此判断 Worker 是否真的可用）
 *
 * 约束（沿用引擎事实）：
 *   - WASM 唯一 import 为 env.on_pcm(ptr, n)，导出 memory / wasm_text_buf / wasm_text_cap(8192) /
 *     wasm_init / wasm_g2p_count / wasm_say(seed)；wasm_say 同步地每 8 ms 回调一次 24 kHz 单声道 PCM16；
 *   - G2P 只认 U+4E00–U+9FFF 的汉字（另支持阿拉伯数字与常见标点），其余字符静默丢弃；
 *   - 文本由主线程分块（每块远小于 512 码点 / 1024 ids 上限），本线程一次只处理一块。
 */
(function () {
  "use strict";

  var runners = Object.create(null);   // model -> Promise<runner>

  function now() {
    return (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
  }
  function errText(e) {
    return String((e && e.message) || e);
  }
  function post(msg, transfer) {
    if (transfer && transfer.length) self.postMessage(msg, transfer);
    else self.postMessage(msg);
  }

  // WASM 运行器。注意：assets/tts.js 里主线程兜底路径有一份等价实现（createRunner），改动时两边保持一致。
  function createRunner(bytes) {
    if (typeof WebAssembly === "undefined" || typeof TextEncoder === "undefined") {
      return Promise.reject(new Error("当前环境不支持 WebAssembly / TextEncoder"));
    }
    var mem = null;
    var handler = null;
    var imports = {
      env: {
        on_pcm: function (ptr, n) {
          if (handler && n > 0) handler(new Int16Array(mem.buffer, ptr, n));
        }
      }
    };
    return WebAssembly.instantiate(bytes, imports).then(function (inst) {
      var ex = inst.instance.exports;
      mem = ex.memory;
      ex.wasm_init();
      var enc = new TextEncoder();
      return {
        // 同步合成一段文本，返回拼好的 PCM16（24 kHz 单声道）
        say: function (text, seed) {
          var view = new Uint8Array(mem.buffer, ex.wasm_text_buf(), ex.wasm_text_cap());
          var u = enc.encode(String(text));
          var len = Math.min(u.length, view.length - 1);
          view.set(u.subarray(0, len));
          view[len] = 0;
          var g2p = ex.wasm_g2p_count();
          var parts = [];
          var total = 0;
          handler = function (pcm) {
            var c = pcm.slice();
            parts.push(c);
            total += c.length;
          };
          var ret = 0;
          try {
            ret = ex.wasm_say(seed >>> 0);
          } finally {
            handler = null;
          }
          var out = new Int16Array(total);
          var off = 0;
          var peak = 0;
          for (var i = 0; i < parts.length; i++) {
            out.set(parts[i], off);
            off += parts[i].length;
          }
          for (var j = 0; j < total; j++) {
            var a = out[j] < 0 ? -out[j] : out[j];
            if (a > peak) peak = a;
          }
          return { pcm: out, samples: total, ret: ret, g2p: g2p, peak: peak };
        }
      };
    });
  }

  self.onmessage = function (ev) {
    var m = (ev && ev.data) || {};
    if (m.type === "init") {
      var p = runners[m.model];
      if (!p) {
        p = runners[m.model] = createRunner(m.bytes);
        p.then(null, function () {
          if (runners[m.model] === p) delete runners[m.model];
        });
      }
      p.then(function () {
        post({ type: "ready", id: m.id, model: m.model });
      }, function (e) {
        post({ type: "fail", id: m.id, kind: "init", message: errText(e) });
      });
    } else if (m.type === "say") {
      var pr = runners[m.model];
      if (!pr) {
        post({ type: "fail", id: m.id, kind: "say", message: "合成线程尚未初始化（" + m.model + "）" });
        return;
      }
      pr.then(function (r) {
        var t0 = now();
        var res = r.say(m.text, m.seed);
        var ms = now() - t0;
        post({
          type: "chunk", id: m.id, model: m.model,
          pcm: res.pcm.buffer, samples: res.samples, g2p: res.g2p, peak: res.peak, ms: ms
        }, [res.pcm.buffer]);
      }, function (e) {
        post({ type: "fail", id: m.id, kind: "say", message: errText(e) });
      });
    }
  };

  // 握手：主线程收到 boot 才认为 Worker 加载成功
  post({ type: "boot" });
})();
