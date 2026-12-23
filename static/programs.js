"use strict";

const video = document.getElementById("video");
const listEl = document.getElementById("progList");
const srcChipsEl = document.getElementById("srcChips");
const dateChipsEl = document.getElementById("dateChips");
const itemLabel = document.getElementById("itemLabel");
const nowTitle = document.getElementById("nowTitle");
const nowMeta = document.getElementById("nowMeta");
const nowStatus = document.getElementById("nowStatus");

const SOURCES = [
  { key: "xwlb", label: "📺 新闻联播", desc: "CCTV《新闻联播》每日更新完整视频与当日分条" },
  { key: "bjxw", label: "📡 北京新闻", desc: "BRTV《北京新闻》每日更新完整视频" },
  { key: "wlwz", label: "🎭 武林外传", desc: "CCTV《武林外传》全 80 集，页内直连播放" },
];

let currentSrc = "xwlb";
let dates = [];
let currentDate = "";
let items = [];
let currentItem = null;
let currentHls = null;

function setStatus(t) { nowStatus.textContent = t; }

// ---------- 来源切换 ----------
function renderSrcChips() {
  srcChipsEl.innerHTML = "";
  SOURCES.forEach((s) => {
    const el = document.createElement("button");
    el.className = "nav-btn" + (s.key === currentSrc ? " active" : "");
    el.textContent = s.label;
    el.onclick = () => {
      if (s.key === currentSrc) return;
      currentSrc = s.key;
      currentDate = "";
      renderSrcChips();
      load();
    };
    srcChipsEl.appendChild(el);
  });
}

// ---------- 日期 chips ----------
function renderDateChips() {
  dateChipsEl.innerHTML = "";
  if (!dates.length) {
    dateChipsEl.innerHTML = '<span class="side-hint">该来源按剧集/节目列表播放，无需选日期</span>';
    return;
  }
  dates.forEach((d) => {
    const el = document.createElement("div");
    el.className = "chip" + (d === currentDate ? " active" : "");
    el.textContent = d.slice(5);            // 10-21
    el.title = d;
    el.onclick = () => {
      if (d === currentDate) return;
      currentDate = d;
      renderDateChips();
      load();
    };
    dateChipsEl.appendChild(el);
  });
}

// ---------- 加载 ----------
let loadToken = 0;
function load(retryLeft) {
  const myToken = ++loadToken;
  if (typeof retryLeft !== "number") retryLeft = 2;
  setStatus(retryLeft === 2 ? "正在加载…" : "正在重试…");
  listEl.innerHTML = '<div class="side-hint">正在加载…</div>';

  let q = "/api/tv/programs?src=" + encodeURIComponent(currentSrc);
  if (currentDate) q += "&date=" + encodeURIComponent(currentDate);

  fetch(q)
    .then((r) => r.json())
    .then((d) => {
      if (myToken !== loadToken) return;
      if (d.ok) {
        items = d.items || [];
        dates = d.dates || [];
        if (d.date) currentDate = d.date;          // 以服务端返回的实际日期为准
        if (!currentDate && dates.length) currentDate = dates[0];
        renderDateChips();
        renderList();
        const meta = d.meta || {};
        itemLabel.textContent = (meta.name || "") + (d.date ? " · " + d.date : "");
        setStatus("共 " + (d.count || items.length) + " 期节目");
        return;
      }
      if (retryLeft > 0) {
        setTimeout(() => { if (myToken === loadToken) load(retryLeft - 1); }, 1200);
        return;
      }
      listEl.innerHTML = '<div class="side-hint">加载失败：' + (d.error || "未知错误") + "</div>";
      setStatus("加载失败");
    })
    .catch((e) => {
      if (myToken !== loadToken) return;
      if (retryLeft > 0) {
        setTimeout(() => { if (myToken === loadToken) load(retryLeft - 1); }, 1200);
        return;
      }
      listEl.innerHTML = '<div class="side-hint">加载失败：' + e + "</div>";
      setStatus("加载失败");
    });
}

// ---------- 节目列表 ----------
function renderList() {
  listEl.innerHTML = "";
  if (!items.length) {
    listEl.innerHTML = '<div class="side-hint">暂无节目</div>';
    return;
  }
  items.forEach((it) => {
    const el = document.createElement("div");
    el.className = "side-item" + (currentItem && currentItem.url === it.url ? " active" : "");

    const thumb = document.createElement("div");
    thumb.className = "side-thumb";
    if (it.cover) {
      const img = document.createElement("img");
      img.src = it.cover;
      img.alt = "";
      img.loading = "lazy";
      img.referrerPolicy = "no-referrer";
      img.onerror = () => { thumb.textContent = "🎬"; };
      thumb.appendChild(img);
    } else {
      thumb.textContent = "🎬";
    }

    const body = document.createElement("div");
    body.className = "side-body";
    const t = document.createElement("div");
    t.className = "side-title";
    t.textContent = it.title;
    const m = document.createElement("div");
    m.className = "side-meta";
    m.textContent = (it.duration ? it.duration + " · " : "") + (it.tag || it.source || "");
    body.appendChild(t);
    body.appendChild(m);

    el.appendChild(thumb);
    el.appendChild(body);
    el.onclick = () => playItem(it);
    listEl.appendChild(el);
  });
}

// ---------- 播放 ----------
function destroyHls() {
  if (currentHls) {
    try { currentHls.destroy(); } catch (e) {}
    currentHls = null;
  }
}

// ---------- 时长格式化（秒 -> HH:MM:SS / MM:SS） ----------
function fmtDur(sec) {
  sec = Math.round(Number(sec) || 0);
  if (!sec) return "";
  var h = Math.floor(sec / 3600);
  var m = Math.floor((sec % 3600) / 60);
  var s = sec % 60;
  var p = function (n) { return (n < 10 ? "0" : "") + n; };
  return h > 0 ? h + ":" + p(m) + ":" + p(s) : m + ":" + p(s);
}

// ---------- 清晰度变体 + 分片连播 ----------
// variants: [{key,label,bitrate,playlist:[{url,duration}],total}]，按码率升序。
// 央视各档分片数量不同（418k=7 段 / 1.2M=16 段），切档用全局时间戳对齐，
// 保证切换/升降档后从同一进度继续播放。
const qChipsEl = document.getElementById("qChips");
var variants = [];        // 当前节目的全部清晰度档位
var curVar = 0;           // 当前档位下标
var qMode = "auto";       // "auto" 或手动锁定的档位下标（跨节目记忆）
var upgradePending = false;
var segIndex = 0;         // 当前档内的段下标
var segOffset = 0;        // 段内起始偏移（切档续播用）
var segProxied = false;   // 直连失败后改走服务器代理兜底
var waitingStreak = 0;
var hlsSource = null;     // HLS master 地址（由 hls.js 动态解析清晰度档位）
var hlsDirects = [];      // 可直连的多个 CDN master（国内 CDN + 国际 CDN，均不经过 Render）
var hlsDirectIdx = 0;     // 当前直连候选下标
var hlsNetStreak = 0;     // 非致命网络错误连续计数，防止一直卡在「缓冲中」
var hlsFallback = "";     // HLS 代理兜底 master（国际 CDN）
var hlsDuration = 0;

function linkTag() { return segProxied ? "服务器代理" : "直连"; }

function parts() { return (variants[curVar] && variants[curVar].playlist) || []; }
function bufferedAhead() {
  try {
    if (video.buffered.length) return video.buffered.end(video.buffered.length - 1) - video.currentTime;
  } catch (e) {}
  return 0;
}
function fmtQ(b) {
  b = Number(b) || 0;
  if (!b) return "";
  return b >= 1000000 ? (b / 1000000).toFixed(1).replace(/\.0$/, "") + "M" : Math.round(b / 1000) + "K";
}

function renderQChips() {
  qChipsEl.innerHTML = "";
  if (variants.length < 2) { qChipsEl.style.display = "none"; return; }
  qChipsEl.style.display = "";
  var mk = function (txt, title, active, fn) {
    var el = document.createElement("div");
    el.className = "chip" + (active ? " active" : "");
    el.textContent = txt;
    el.title = title;
    el.onclick = fn;
    qChipsEl.appendChild(el);
  };
  var cur = variants[curVar];
  mk("自动 · " + cur.label, "根据缓冲自动升/降档（当前 " + cur.label + "）",
    qMode === "auto", function () {
      qMode = "auto";
      if (currentHls && parts()[0] && parts()[0].isMaster) {
        curVar = variants.length - 1;
        currentHls.currentLevel = -1;
      } else {
        switchQuality(variants.length - 1);
      }
      renderQChips();
    });
  variants.forEach(function (v, i) {
    mk(v.label + (v.bitrate ? " " + fmtQ(v.bitrate) : ""), "手动锁定 " + v.label,
      qMode === i, function () {
        if (qMode === i) return;
        qMode = i;
        switchQuality(i);
      });
  });
}

function applyQMode() {
  // 节目加载/续播时按 qMode 决定档位；自动模式默认从最高档「超清 2M」起播，
  // 网络不佳时自动降档兜底；手动档位越界时收敛到最高档
  if (qMode === "auto") curVar = variants.length - 1;
  else curVar = Math.max(0, Math.min(qMode, variants.length - 1));
}

function switchQuality(idx) {
  if (idx < 0 || idx >= variants.length || idx === curVar) return;
  var T = globalTime();
  curVar = idx;
  renderQChips();
  var p0 = parts()[0];
  if (currentHls && p0 && p0.isMaster) {
    // HLS 无缝切档：直接切 hls.js level，不重新拉清单，进度不丢
    currentHls.currentLevel = (qMode === "auto") ? -1 : idx;
    setStatus("已切换到 " + variants[idx].label + "，从原进度继续");
    return;
  }
  segProxied = false;
  playAtGlobal(T);
}

function globalTime() {
  var t = 0, ps = parts();
  for (var i = 0; i < segIndex && i < ps.length; i++) t += (ps[i].duration || 0);
  return t + (video.currentTime || 0);
}

function playAtGlobal(T) {
  var ps = parts(), acc = 0, idx = ps.length - 1, off = 0;
  for (var i = 0; i < ps.length; i++) {
    var d = ps[i].duration || 0;
    if (T < acc + d) { idx = i; off = T - acc; break; }
    acc += d;
  }
  if (off < 0) off = 0;
  if (idx === ps.length - 1 && off >= (ps[idx].duration || 0)) {
    setStatus("✓ 已播放完整内容" + (ps.length > 1 ? "（共 " + ps.length + " 段）" : ""));
    return;
  }
  playSegment(idx, off);
}

function playSegment(i, offset) {
  var ps = parts();
  if (i >= ps.length) {
    setStatus("✓ 已播放完整内容" + (ps.length > 1 ? "（共 " + ps.length + " 段）" : ""));
    return;
  }
  segIndex = i;
  segOffset = offset || 0;
  var seg = ps[i];
  var isHls = /\.m3u8(?:[?#]|$)/i.test(seg.url);
  // 直连优先（HLS 依次尝试国内 CDN / 国际 CDN，均不经过 Render）；
  // 只有当所有直连节点都不通时，才切到 /api/tv/media 同源代理兜底。
  var u = seg.url;
  if (isHls && !segProxied && hlsDirects.length) {
    u = hlsDirects[hlsDirectIdx] || hlsSource || u;
  } else if (segProxied) {
    var raw = seg.purl || u;
    raw = (raw.indexOf("http") === 0) ? raw : location.origin + raw;
    u = "/api/tv/media?u=" + encodeURIComponent(raw);
  } else if (location.protocol === "https:" && u.indexOf("http://") === 0) {
    u = "https://" + u.slice(7);
  }
  var startPlay = function () {
    var p = video.play();
    if (p && p.catch) p.catch(function () { setStatus("请点击播放器中的播放按钮"); });
  };
  if (isHls) {
    destroyHls();
    var nativeHls = video.canPlayType("application/vnd.apple.mpegurl");
    var isIOS = /iPad|iPhone|iPod/i.test(navigator.userAgent);
    if (isIOS && nativeHls) {
      // iOS 优先系统原生 HLS，比 hls.js 更稳、更省电
      video.src = u;
      startPlay();
    } else if (window.Hls && Hls.isSupported()) {
      // 手机 WebView 里 worker 跨源加载易失败，关掉 worker 更稳
      currentHls = new Hls({
        enableWorker: false,
        // 按播放器实际尺寸限制档位：手机竖屏只用 640x360 档，
        // 避免 720p 档在手机 WebView 上花屏/只有声音没有画面
        capLevelToPlayerSize: true,
        startLevel: -1,
        maxBufferLength: 30,
        maxMaxBufferLength: 60,
        backBufferLength: 30,
      });
      currentHls.on(Hls.Events.ERROR, function (evt, data) {
        if (!data) return;
        var netErr = data.type === Hls.ErrorTypes.NETWORK_ERROR;
        if (netErr) hlsNetStreak++;
        else hlsNetStreak = 0;
        // 非致命网络错误连续 3 次视为链路不通，避免一直卡在「缓冲中」
        if (!data.fatal && !(netErr && hlsNetStreak >= 3)) return;
        if (!data.fatal) hlsNetStreak = 0;
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          try { currentHls.recoverMediaError(); } catch (e) {}
          return;
        }
        if (netErr) {
          // 先换下一个直连 CDN（仍不经过 Render），都失败才走同源代理
          if (!segProxied && hlsDirectIdx + 1 < hlsDirects.length) {
            hlsDirectIdx++;
            hlsNetStreak = 0;
            setStatus("当前 CDN 直连不畅，切换备用直连节点…");
            playSegment(segIndex, segOffset);
            return;
          }
          if (!segProxied) {
            segProxied = true;
            hlsNetStreak = 0;
            setStatus("直连失败，改用服务器代理…");
            playSegment(segIndex, segOffset);
            return;
          }
        }
        setStatus("播放出错，请重试或换一集");
      });
      currentHls.loadSource(u);
      currentHls.attachMedia(video);
      currentHls.on(Hls.Events.MANIFEST_PARSED, function (evt, data) {
        // HLS master 的档位由浏览器端 hls.js 解析生成（服务端不拉 m3u8，
        // 避免 Render 海外服务器访问国内 CDN 被拦导致解析失败）
        if (hlsSource && data && data.levels && data.levels.length > 1) {
          var labels = ["流畅", "标清", "高清", "超清", "蓝光"];
          variants = data.levels.map(function (lv, i) {
            return {
              key: "q" + i,
              label: labels[i] || ("档位" + (i + 1)),
              bitrate: lv.bitrate || 0,
              resolution: (lv.width && lv.height) ? lv.width + "x" + lv.height : "",
              total: hlsDuration,
              playlist: [{
                url: u,
                duration: hlsDuration,
                purl: hlsFallback || seg.purl || u,
                level: i,
                isMaster: true,
              }],
            };
          });
          applyQMode();
          renderQChips();
          if (currentHls) currentHls.currentLevel = (qMode === "auto") ? -1 : curVar;
        }
        startPlay();
      });
    } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = u;
      startPlay();
    } else {
      setStatus("当前浏览器不支持 HLS 播放");
      return;
    }
  } else {
    destroyHls();
    video.src = u;
    startPlay();
  }
  if (segOffset > 0.5) {
    var seek = function () {
      try { video.currentTime = segOffset; } catch (e) {}
      video.removeEventListener("loadedmetadata", seek);
    };
    video.addEventListener("loadedmetadata", seek);
    try { if (video.readyState >= 1) video.currentTime = segOffset; } catch (e) {}
  }
  var v = variants[curVar];
  var qtxt = v ? (v.label + (v.bitrate ? " " + fmtQ(v.bitrate) + "bps" : "")) : "";
  if (ps.length > 1) {
    setStatus("● 播放中 · " + linkTag() + " · 第 " + (i + 1) + "/" + ps.length + " 段 · " + qtxt +
      (seg.duration ? "（" + fmtDur(seg.duration) + "）" : ""));
  } else {
    setStatus("● 播放中 · " + linkTag() + " · " + qtxt);
  }
}

function playItem(it) {
  currentItem = it;
  nowTitle.textContent = it.title;
  nowMeta.textContent =
    (it.date || "") +
    (it.duration ? " · " + it.duration : "") +
    (it.source ? " · " + it.source : "");
  setStatus("正在解析播放地址…");
  renderList();
  destroyHls();
  segIndex = 0;
  segOffset = 0;
  segProxied = false;
  upgradePending = false;
  waitingStreak = 0;
  hlsSource = null;
  hlsDirects = [];
  hlsDirectIdx = 0;
  hlsNetStreak = 0;
  hlsFallback = "";
  hlsDuration = 0;

  var q = "/api/tv/play?url=" + encodeURIComponent(it.url);
  if (it.gid) q += "&gid=" + encodeURIComponent(it.gid);

  fetch(q)
    .then((r) => r.json())
    .then((d) => {
      if (!d.ok) {
        // 一律页内处理，不跳转央视原页面
        setStatus((d.error || "无法解析播放地址") + "，请稍后重试或换一集");
        return;
      }
      hlsSource = (d.type === "hls") ? (d.hls_master || d.url) : null;
      hlsDirects = (d.hls_directs && d.hls_directs.length) ? d.hls_directs : (hlsSource ? [hlsSource] : []);
      hlsDirectIdx = 0;
      hlsNetStreak = 0;
      hlsFallback = d.hls_fallback || "";
      hlsDuration = Number(d.duration) || 0;
      // 清晰度变体：服务端已按码率升序；老接口无 variants 时兜底单档
      variants = (d.variants && d.variants.length)
        ? d.variants
        : [{ key: "q0", label: "默认", bitrate: Number(d.rate) || 0,
             playlist: (d.playlist && d.playlist.length
               ? d.playlist
               : [{ url: d.url, duration: Number(d.duration) || 0 }]) }];
      applyQMode();
      renderQChips();
      var ps = parts();

      var meta = {
        title: it.title,
        artist: d.title || it.source || "视频节目",
        album: it.date || "",
        cover: d.cover || it.cover || ""
      };
      if (player) player.setMeta(meta);

      // 附加信息（总时长/段数/码率）放到标题下方的 meta 行，
      // nowStatus 交给 playSegment 独占，否则「已就绪」会覆盖「播放中·第 x/n 段」。
      var extra = "";
      if (d.duration) extra = fmtDur(d.duration);
      if (ps.length > 1) extra += (extra ? " · " : "") + "共 " + ps.length + " 段连播";
      if (d.rate) extra += (extra ? " · " : "") + d.rate + "kbps";
      if (extra) nowMeta.textContent = (it.date || "") + (extra ? " · " + extra : "");

      playSegment(0);
    })
    .catch((e) => setStatus("解析失败：" + e));
}

// ---------- 播放器增强：后台播放 / 全屏横屏 / 画中画 ----------
var player = null;
if (window.FMPlayer) {
  player = FMPlayer.setup(video, {
    mount: document.querySelector(".prog-stage"),
    fsTarget: document.querySelector(".stage-video"),
    source: "视频节目",
    getMeta: function () {
      return {
        title: currentItem ? currentItem.title : "视频节目",
        artist: currentItem ? (currentItem.source || "") : "FM 网络电台",
        album: currentItem ? (currentItem.date || "") : "",
        cover: currentItem ? (currentItem.cover || "") : ""
      };
    }
  });
}

video.addEventListener("playing", () => {
  waitingStreak = 0;
  setStatus("● 播放中 · " + linkTag());
  // 有声音但无视频帧（videoWidth=0）时自动降级到最低档，避免手机浏览器花屏
  if (hlsSource) {
    setTimeout(function () {
      if (video.paused || !hlsSource) return;
      if (!video.videoWidth || !video.videoHeight) {
        if (currentHls && currentHls.currentLevel > 0) {
          currentHls.currentLevel = 0;
          setStatus("画面解码异常，已切到流畅档…");
        } else {
          setStatus("当前浏览器无法解码视频画面，请换用 Safari / 系统浏览器");
        }
      }
    }, 2500);
  }
});
video.addEventListener("timeupdate", () => {
  if (!autoQReady()) return;
  var ahead = bufferedAhead();
  // 缓冲领先 40s 以上 → 下一段边界升档；掉到 10s 以内取消升档
  if (ahead > 40 && curVar < variants.length - 1) upgradePending = true;
  if (ahead < 10) upgradePending = false;
});
video.addEventListener("waiting", () => {
  setStatus("缓冲中…（" + linkTag() + "）");
  if (!autoQReady()) return;
  waitingStreak++;
  // 一段内连续卡 2 次且缓冲所剩无几 → 立即降档续播（进度不丢）
  if (waitingStreak >= 2 && curVar > 0 && bufferedAhead() < 6) {
    waitingStreak = 0;
    var downLabel = variants[curVar - 1].label;
    switchQuality(curVar - 1);
    setStatus("网络波动，自动降到 " + downLabel + "，从原进度继续");
  }
});
video.addEventListener("pause", () => setStatus("已暂停"));
video.addEventListener("ended", () => {
  var T = globalTime() + 0.05;      // 下一段起点（换档后段数不同，用全局时间对齐）
  if (autoQReady() && upgradePending && curVar < variants.length - 1) {
    curVar++;
    upgradePending = false;
    segProxied = false;
    renderQChips();
    setStatus("网络良好，自动升到 " + variants[curVar].label);
  } else {
    segProxied = false;
  }
  var ps = parts(), acc = 0, idx = -1, off = 0;
  for (var i = 0; i < ps.length; i++) {
    var d = ps[i].duration || 0;
    if (T < acc + d) { idx = i; off = T - acc; break; }
    acc += d;
  }
  if (idx < 0) {
    setStatus("✓ 已播放完整内容" + (ps.length > 1 ? "（共 " + ps.length + " 段）" : ""));
    return;
  }
  playSegment(idx, off);
});
video.addEventListener("error", () => {
  // HLS 的错误由 hls.js 的 ERROR 事件统一处理，避免重复切代理
  if (currentHls) return;
  if (parts().length && segIndex < parts().length && !segProxied) {
    // 原生 HLS：先换备用直连 CDN，仍不通再走服务器代理
    if (hlsSource && hlsDirectIdx + 1 < hlsDirects.length) {
      hlsDirectIdx++;
      setStatus("当前 CDN 直连不畅，切换备用直连节点…");
      playSegment(segIndex, segOffset);
      return;
    }
    segProxied = true;
    setStatus("直连失败，改用服务器代理…");
    playSegment(segIndex, segOffset);
    return;
  }
  setStatus("播放出错，请重试或换一期");
});

function autoQReady() {
  // HLS 的清晰度与升降档交给 hls.js 自己处理，避免两套 ABR 互相打架
  if (currentHls || hlsSource) return false;
  return qMode === "auto" && variants.length > 1 && !video.paused && video.readyState > 0;
}

// ---------- 键盘：上下期切换 ----------
document.addEventListener("keydown", (e) => {
  if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
  if (!items.length) return;
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  e.preventDefault();
  let i = currentItem ? items.findIndex((x) => x.url === currentItem.url) : -1;
  i = e.key === "ArrowDown" ? Math.min(i + 1, items.length - 1) : Math.max(i - 1, 0);
  playItem(items[i]);
});

renderSrcChips();
load();
