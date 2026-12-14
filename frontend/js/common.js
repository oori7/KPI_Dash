/* K-TRADE INSIGHT — 공통 모듈 (레이아웃, API 클라이언트, 포맷터, 필터, KPI 카드, 데이터 정보)
   계산 로직은 서버(backend/calculations.py)에서 수행하며, 여기서는 표시·포맷만 담당한다. */
(function () {
  "use strict";
  const KT = (window.KT = window.KT || {});

  // ── DOM 유틸 (사용자/외부 데이터는 textContent 로만 삽입) ──────
  KT.el = function (tag, attrs, ...children) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === "class") e.className = v;
      else if (k === "text") e.textContent = v;
      else if (k === "html") e.innerHTML = v; // 정적 마크업 전용
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? "" : v);
    }
    for (const c of children.flat()) {
      if (c === null || c === undefined || c === false) continue;
      e.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return e;
  };
  const el = KT.el;

  // ── 포맷터 ──────────────────────────────────────────────
  const nf = (d) => new Intl.NumberFormat("ko-KR", { minimumFractionDigits: d, maximumFractionDigits: d });
  KT.isNA = (v) => v === null || v === undefined || Number.isNaN(v);
  KT.NA = "데이터 없음";

  /** USD 금액 → {num, unit} (억 달러 / 만 달러 / 달러). 단위를 항상 함께 반환 */
  KT.usdParts = function (v, digits) {
    if (KT.isNA(v)) return { num: KT.NA, unit: "", na: true };
    const a = Math.abs(v);
    if (a >= 1e8) return { num: nf(digits ?? 1).format(v / 1e8), unit: "억 달러" };
    if (a >= 1e4) return { num: nf(digits ?? 0).format(v / 1e4), unit: "만 달러" };
    return { num: nf(0).format(v), unit: "달러" };
  };
  KT.usd = (v, d) => { const p = KT.usdParts(v, d); return p.na ? KT.NA : `${p.num} ${p.unit}`; };
  /** 차트 축·툴팁용: 억 달러 고정 단위 */
  KT.usd100m = (v, d = 1) => (KT.isNA(v) ? KT.NA : nf(d).format(v / 1e8));
  KT.pct = (v, d = 1) => (KT.isNA(v) ? KT.NA : `${nf(d).format(v)}%`);
  KT.signedPct = (v, d = 1) => (KT.isNA(v) ? "산출 불가" : `${v > 0 ? "+" : ""}${nf(d).format(v)}%`);
  KT.pp = (v, d = 1) => (KT.isNA(v) ? KT.NA : `${nf(d).format(v)}%p`);
  KT.num = (v, d = 0) => (KT.isNA(v) ? KT.NA : nf(d).format(v));
  KT.krw = (v) => (KT.isNA(v) ? KT.NA : `${nf(0).format(v)}`);
  KT.ym = (s) => (s ? `${s.slice(0, 4)}.${s.slice(4, 6)}` : "-");
  KT.period = (p) => (p && p.start ? `${KT.ym(p.start)} ~ ${KT.ym(p.end)}` : "-");
  KT.dirClass = (v) => (KT.isNA(v) ? "flat" : v > 0 ? "up" : v < 0 ? "down" : "flat");
  KT.dirArrow = (v) => (KT.isNA(v) ? "" : v > 0 ? "▲ " : v < 0 ? "▼ " : "");
  KT.dateTime = (iso) => {
    if (!iso) return "-";
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleString("ko-KR", { hour12: false });
  };

  // ── API 클라이언트 (타임아웃·오류 처리) ─────────────────────
  KT.api = async function (path, params, opts = {}) {
    // 정적 배포(GitHub Pages): 서버 대신 브라우저 엔진(js/engine.js)이 data/*.json 으로 계산
    if (window.KT_STATIC) {
      if (!KT._engine) {
        const base = new URL(window.KT_STATIC.dataPath || "data/", location.href);
        KT._engine = window.KTEngine.create(async (name) => {
          const res = await fetch(new URL(name, base), { cache: "no-cache" });
          if (!res.ok) throw new Error(`데이터 파일을 불러오지 못했습니다: ${name} (HTTP ${res.status})`);
          return res.json();
        });
      }
      try {
        return await KT._engine.request(path, params, opts.body || null);
      } catch (e) {
        throw new Error(e.message || "데이터 처리 중 오류가 발생했습니다.");
      }
    }
    const url = new URL(path, location.origin);
    for (const [k, v] of Object.entries(params || {})) if (v !== null && v !== undefined && v !== "") url.searchParams.set(k, v);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts.timeout || 20000);
    try {
      const res = await fetch(url, {
        method: opts.method || "GET",
        headers: opts.body ? { "Content-Type": "application/json" } : undefined,
        body: opts.body ? JSON.stringify(opts.body) : undefined,
        signal: ctrl.signal,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || `요청 실패 (HTTP ${res.status})`);
      return data;
    } catch (e) {
      if (e.name === "AbortError") throw new Error("서버 응답이 지연되고 있습니다. 잠시 후 다시 시도해 주세요.");
      throw e;
    } finally {
      clearTimeout(timer);
    }
  };

  // ── 레이아웃 (사이드바 + 헤더) ──────────────────────────────
  const ICONS = {
    overview: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/></svg>',
    import: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 3v12m0 0-4-4m4 4 4-4"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>',
    export: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 15V3m0 0L8 7m4-4 4 4"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>',
    tariffKr: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 7h16M4 12h16M4 17h10"/><circle cx="18" cy="17" r="2.5"/></svg>',
    tariffEx: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z"/></svg>',
  };
  const NAV = [
    { id: "overview", href: "index.html", label: "종합 현황", en: "Overview", icon: ICONS.overview },
    { id: "import", href: "import.html", label: "수입 분석", en: "Import Analysis", icon: ICONS.import },
    { id: "export", href: "export.html", label: "수출 분석", en: "Export Analysis", icon: ICONS.export },
    { id: "tariff-korea", href: "tariff-korea.html", label: "한국 수입 관세", en: "Korea Import Tariff", icon: ICONS.tariffKr },
    { id: "tariff-export", href: "tariff-export.html", label: "해외 수입 관세", en: "Export Tariff", icon: ICONS.tariffEx },
  ];
  KT.NAV = NAV;

  KT.shell = function ({ page, title, subtitle }) {
    if (localStorage.getItem("kt.sb") === "collapsed") document.body.classList.add("sb-collapsed");
    const nav = el("ul", { class: "nav" });
    NAV.forEach((n, i) => {
      const a = el("a", { href: n.href, title: `${n.label} (${n.en})`, "data-nav": n.id },
        el("span", { html: n.icon }), el("span", { class: "label", text: n.label }));
      if (n.id === page) a.setAttribute("aria-current", "page");
      nav.append(el("li", {}, a));
    });
    const modeEl = el("span", { class: "mode empty", text: "확인 중" });
    const sidebar = el("aside", { class: "sidebar", "aria-label": "주 메뉴" },
      el("div", { class: "brand" }, el("div", { class: "brand-mark", text: "KT" }),
        el("div", { class: "brand-text" }, el("strong", { text: "K-TRADE INSIGHT" }), el("span", { text: "한국 무역·관세 분석" }))),
      nav,
      el("button", {
        class: "sb-toggle", type: "button", "aria-label": "사이드바 접기/펼치기",
        onclick: () => {
          document.body.classList.toggle("sb-collapsed");
          localStorage.setItem("kt.sb", document.body.classList.contains("sb-collapsed") ? "collapsed" : "open");
          setTimeout(() => window.dispatchEvent(new Event("resize")), 200);
        },
      }, "⟷"),
      el("div", { class: "sb-foot" }, el("div", { text: "무역통계 데이터" }), modeEl));
    const backdrop = el("div", { class: "sb-backdrop", onclick: () => document.body.classList.remove("sb-open") });
    const header = el("header", { class: "topbar" },
      el("button", { class: "menu-btn", type: "button", "aria-label": "메뉴 열기", onclick: () => document.body.classList.toggle("sb-open"), text: "☰" }),
      el("div", {}, el("h1", { class: "page-title", text: title }), el("p", { class: "page-sub", text: subtitle })));
    const banner = el("div", { id: "demo-banner" });
    const content = el("div", { class: "content", id: "content" });
    const main = el("main", { class: "main" }, header, banner, content);
    document.body.append(el("div", { class: "layout" }, sidebar, backdrop, main));
    KT._modeEl = modeEl;
    return content;
  };

  /** 데이터 모드 표시 (사이드바 + 상단 배너) */
  KT.setMode = function (info, label, switchNote) {
    const m = KT._modeEl;
    if (m && info) {
      m.className = `mode ${info.status}`;
      m.textContent = info.status === "demo" ? "데모 데이터" : info.status === "real" ? "실제 데이터" : "데이터 없음";
    }
    const b = document.getElementById("demo-banner");
    b.replaceChildren();
    if (info && info.is_demo) {
      b.append(el("div", { class: "demo-banner", role: "note" },
        el("strong", { text: "데모 데이터" }),
        el("span", { text: `${label || "이 화면"}의 수치는 화면 확인용으로 난수 생성한 데모 데이터이며 실제 통계가 아닙니다. ${switchNote || "관세청 OpenAPI 연동 후 실제 데이터로 자동 전환됩니다."}` })));
    }
  };

  KT.demoBadge = (isDemo) => (isDemo ? el("span", { class: "badge demo", text: "데모" }) : null);

  // ── 필터 상태 (URL 쿼리 공유) ──────────────────────────────
  KT.getFilters = function (keys) {
    const sp = new URLSearchParams(location.search);
    const out = {};
    keys.forEach((k) => (out[k] = sp.get(k) || ""));
    return out;
  };
  KT.setFilters = function (state) {
    const sp = new URLSearchParams(location.search);
    for (const [k, v] of Object.entries(state)) v ? sp.set(k, v) : sp.delete(k);
    const qs = sp.toString();
    history.replaceState(null, "", qs ? `?${qs}` : location.pathname);
    // 페이지 이동 시 기간·국가·품목 필터 유지
    const shared = new URLSearchParams();
    ["start", "end", "country", "hs", "q"].forEach((k) => sp.get(k) && shared.set(k, sp.get(k)));
    document.querySelectorAll("[data-nav]").forEach((a) => {
      const base = a.getAttribute("href").split("?")[0];
      const s = shared.toString();
      a.setAttribute("href", s ? `${base}?${s}` : base);
    });
  };

  /**
   * 공통 필터 바
   * fields: [{key, label, type:'month'|'select'|'text', options:[{value,label}], placeholder, wide}]
   */
  KT.filterBar = function (container, fields, onChange, note) {
    const state = KT.getFilters(fields.map((f) => f.key));
    const inputs = {};
    const row = el("div", { class: "filter-row", role: "search" });
    let timer;
    const emit = (immediate) => {
      clearTimeout(timer);
      const run = () => { KT.setFilters(state); onChange({ ...state }); };
      immediate ? run() : (timer = setTimeout(run, 350));
    };
    fields.forEach((f) => {
      const id = `f-${f.key}`;
      let input;
      if (f.type === "select" || f.type === "month") {
        input = el("select", { id });
        (f.options || []).forEach((o) => input.append(el("option", { value: o.value, text: o.label })));
        input.value = state[f.key] || f.default || "";
        input.addEventListener("change", () => { state[f.key] = input.value; emit(true); });
      } else {
        input = el("input", { id, type: "search", placeholder: f.placeholder || "", value: state[f.key] || "", autocomplete: "off" });
        if (f.pattern) input.setAttribute("inputmode", "numeric");
        input.addEventListener("input", () => { state[f.key] = input.value.trim(); emit(false); });
      }
      if (!state[f.key] && f.default) state[f.key] = f.default;
      inputs[f.key] = input;
      row.append(el("div", { class: `field${f.wide ? " wide" : ""}` }, el("label", { for: id, text: f.label }), input));
    });
    row.append(el("button", {
      class: "btn", type: "button", text: "조건 초기화",
      onclick: () => {
        fields.forEach((f) => { state[f.key] = f.default || ""; inputs[f.key].value = f.default || ""; });
        emit(true);
      },
    }));
    container.replaceChildren(row);
    if (note) container.append(el("div", { class: "filter-note", text: note }));
    KT.setFilters(state);
    onChange({ ...state }); // 최초 조회
    return { state, inputs, set(k, v) { state[k] = v; inputs[k].value = v; } };
  };

  KT.monthOptions = (months, emptyLabel) =>
    [{ value: "", label: emptyLabel }].concat([...months].reverse().map((m) => ({ value: m, label: KT.ym(m) })));

  // ── 카드 ────────────────────────────────────────────────
  KT.card = function ({ title, meta, tools, body, cls, demo }) {
    const head = el("div", { class: "card-head" },
      el("div", {}, el("h2", { class: "card-title" }, title, " ", KT.demoBadge(demo)),
        meta ? el("div", { class: "card-meta", text: meta }) : null),
      tools ? el("div", { class: "card-tools" }, tools) : null);
    return el("section", { class: `card ${cls || ""}` }, head, body);
  };

  /**
   * KPI 카드
   * {label, value (USD 숫자 또는 문자열), kind:'usd'|'pct'|'text'|'num'|'rate', delta, deltaLabel, basis, sub, tip, demo}
   */
  KT.kpi = function (o) {
    let valueEl;
    if (KT.isNA(o.value) || o.value === KT.NA) {
      valueEl = el("div", { class: "k-value na", text: KT.NA });
    } else if (o.kind === "usd") {
      const p = KT.usdParts(o.value);
      valueEl = el("div", { class: "k-value" }, p.num, el("span", { class: "unit", text: p.unit }));
    } else if (o.kind === "pct" || o.kind === "signedPct") {
      const txt = o.kind === "signedPct" ? KT.signedPct(o.value) : KT.num(o.value, 1);
      valueEl = el("div", { class: `k-value ${o.kind === "signedPct" ? KT.dirClass(o.value) : ""}` },
        o.kind === "signedPct" ? txt : txt, o.kind === "pct" ? el("span", { class: "unit", text: "%" }) : null);
    } else if (o.kind === "num") {
      valueEl = el("div", { class: "k-value" }, KT.num(o.value, o.digits || 0), o.unit ? el("span", { class: "unit", text: o.unit }) : null);
    } else {
      valueEl = el("div", { class: "k-value" }, String(o.value), o.unit ? el("span", { class: "unit", text: o.unit }) : null);
    }
    const label = el("div", { class: "k-label" }, o.label,
      o.tip ? el("span", { class: "tip", tabindex: "0", "data-tip": o.tip, "aria-label": o.tip, text: "?" }) : null,
      KT.demoBadge(o.demo));
    const delta = o.deltaText !== undefined || o.delta !== undefined
      ? el("div", { class: `k-delta ${o.deltaClass || KT.dirClass(o.delta)}` },
        o.deltaLabel ? `${o.deltaLabel} ` : "", o.deltaText !== undefined ? o.deltaText : `${KT.dirArrow(o.delta)}${KT.signedPct(o.delta)}`)
      : null;
    return el("div", { class: "card kpi" }, label, valueEl, delta,
      o.sub ? el("div", { class: "k-sub" }, o.sub) : null,
      o.basis ? el("div", { class: "k-basis", text: o.basis }) : null);
  };

  // ── 데이터 정보 푸터 ──────────────────────────────────────
  KT.dataInfo = function (container, infos) {
    container.replaceChildren();
    (Array.isArray(infos) ? infos : [infos]).forEach((info) => {
      if (!info) return;
      const dl = el("dl", {});
      const add = (k, v) => dl.append(el("dt", { text: k }), el("dd", {}, v));
      const srcs = el("span", {});
      (info.sources || []).forEach((s, i) => {
        if (i) srcs.append(" · ");
        srcs.append(s.url ? el("a", { href: s.url, target: "_blank", rel: "noopener", text: s.name }) : s.name);
        if (s.url) srcs.append(el("span", { class: "muted", text: ` (${s.url})` }));
      });
      add("데이터 출처", srcs);
      add("데이터 구분", el("span", {}, info.status === "demo"
        ? el("span", { class: "badge demo", text: "데모 데이터 — 실제 통계 아님" })
        : info.status === "real" ? el("span", { class: "badge real", text: "실제 데이터" }) : "데이터 없음"));
      add("기준 기간", info.period && info.period.start ? KT.period(info.period) : (info.period_text || "조회일 현재 유효 데이터"));
      add("최근 수집일", KT.dateTime(info.last_collected));
      add("데이터 갱신일", KT.dateTime(info.last_collected));
      const u = info.units || {};
      add("단위·산출 기준", `금액 ${u.value || "-"} · 중량 ${u.weight || "-"} · 단가 ${u.unit_price || "-"} · 관세율 ${u.rate || "-"} · 비중 ${u.share || "-"} · ${u.hhi || ""}`);
      if (info.build) {
        const st = { success: "성공", skipped: "건너뜀", failed: "실패" };
        const ul = el("ul", {});
        (info.build.collect || []).forEach((c) => ul.append(el("li", {
          text: `${c.api === "country" ? "국가별 수출입실적" : "품목별 국가별 수출입실적"}: ${st[c.status] || c.status}` +
            (c.rows !== undefined ? ` (${KT.num(c.rows)}행)` : "") + (c.message ? ` — ${c.message}` : ""),
        })));
        add("정적 빌드 시각", KT.dateTime(info.build.generated_at));
        add("관세청 API 수집", ul);
      }
      if (info.notes && info.notes.length) {
        const ul = el("ul", {});
        info.notes.forEach((n) => ul.append(el("li", { text: n })));
        add("유의사항", ul);
      }
      container.append(el("section", { class: "data-info", "aria-label": "데이터 정보" },
        el("h3", { text: info.title || "데이터 정보" }), dl));
    });
  };

  KT.errorBox = (msg) => el("div", { class: "card error-box", role: "alert", text: `데이터를 불러오지 못했습니다: ${msg}` });
  KT.emptyBox = (msg) => el("div", { class: "empty", text: msg || "조건에 맞는 데이터가 없습니다." });

  /** 정렬 유틸 (null 은 항상 뒤로) */
  KT.sortBy = (rows, key, dir = "desc") =>
    [...rows].sort((a, b) => {
      const x = a[key], y = b[key];
      if (KT.isNA(x) && KT.isNA(y)) return 0;
      if (KT.isNA(x)) return 1;
      if (KT.isNA(y)) return -1;
      if (typeof x === "string") return dir === "asc" ? x.localeCompare(y, "ko") : y.localeCompare(x, "ko");
      return dir === "asc" ? x - y : y - x;
    });
})();
