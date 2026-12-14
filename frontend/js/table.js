/* K-TRADE INSIGHT — 공통 데이터 테이블
   페이지네이션 · 컬럼 정렬 · 키워드 검색 · CSV 다운로드 · 출처 표시 */
(function () {
  "use strict";
  const KT = window.KT;
  const el = KT.el;

  const FORMAT = {
    text: (v) => (KT.isNA(v) || v === "" ? KT.NA : String(v)),
    usd: (v) => KT.usd(v),
    pct: (v) => KT.pct(v),
    signedPct: (v) => KT.signedPct(v),
    rate: (v) => (KT.isNA(v) ? "—" : `${KT.num(v, 1)}%`),
    pp: (v) => KT.pp(v),
    num: (v) => KT.num(v, 0),
    num2: (v) => KT.num(v, 2),
    kg: (v) => (KT.isNA(v) ? KT.NA : `${KT.num(v, 0)} kg`),
    unitPrice: (v) => (KT.isNA(v) ? KT.NA : `${KT.num(v, 2)}`),
  };
  // CSV 헤더에 붙일 단위 (CSV 값은 원본 숫자)
  const CSV_UNIT = { usd: "USD", pct: "%", signedPct: "%", rate: "%", pp: "%p", kg: "kg", unitPrice: "USD/kg" };

  /**
   * new KT.DataTable(container, {columns:[{key,label,type,render}], rows, pageSize, filename, source, searchKeys, demo, emptyText})
   */
  class DataTable {
    constructor(container, opts) {
      this.c = container;
      this.o = Object.assign({ pageSize: 10, filename: "data", searchKeys: null }, opts);
      this.rows = opts.rows || [];
      this.page = 1;
      this.sortKey = opts.sortKey || null;
      this.sortDir = opts.sortDir || "desc";
      this.query = "";
      this.build();
      this.render();
    }

    setRows(rows) { this.rows = rows || []; this.page = 1; this.render(); }

    build() {
      const search = el("input", { type: "search", placeholder: "표 내 키워드 검색", "aria-label": "표 내 키워드 검색" });
      search.addEventListener("input", () => { this.query = search.value.trim().toLowerCase(); this.page = 1; this.render(); });
      const csv = el("button", { class: "btn sm", type: "button", text: "CSV 다운로드", onclick: () => this.downloadCSV() });
      this.info = el("span", {});
      this.thead = el("thead", {});
      this.tbody = el("tbody", {});
      this.pager = el("div", { class: "pager", role: "navigation", "aria-label": "페이지" });
      this.c.replaceChildren(
        el("div", { class: "dt-tools" }, search, el("div", { class: "card-tools" }, KT.demoBadge(this.o.demo), csv)),
        el("div", { class: "table-wrap" }, el("table", { class: "dt" }, this.thead, this.tbody)),
        el("div", { class: "dt-foot" }, el("div", {}, this.info, this.o.source ? el("span", { text: ` · 출처: ${this.o.source}` }) : null), this.pager));
      this.renderHead();
    }

    renderHead() {
      const tr = el("tr", {});
      this.o.columns.forEach((col) => {
        const numeric = col.type && col.type !== "text";
        const th = el("th", { class: `${numeric ? "num" : ""} ${col.sortable === false ? "" : "sortable"}`, scope: "col" }, col.label);
        if (col.sortable !== false) {
          th.setAttribute("tabindex", "0");
          th.setAttribute("aria-sort", this.sortKey === col.key ? (this.sortDir === "asc" ? "ascending" : "descending") : "none");
          if (this.sortKey === col.key) th.append(el("span", { class: "arrow", text: this.sortDir === "asc" ? "▲" : "▼" }));
          const go = () => {
            if (this.sortKey === col.key) this.sortDir = this.sortDir === "asc" ? "desc" : "asc";
            else { this.sortKey = col.key; this.sortDir = numeric ? "desc" : "asc"; }
            this.renderHead(); this.render();
          };
          th.addEventListener("click", go);
          th.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
        }
        tr.append(th);
      });
      this.thead.replaceChildren(tr);
    }

    filtered() {
      let rows = this.rows;
      if (this.query) {
        const keys = this.o.searchKeys || this.o.columns.map((c) => c.key);
        rows = rows.filter((r) => keys.some((k) => String(r[k] ?? "").toLowerCase().includes(this.query)));
      }
      if (this.sortKey) rows = KT.sortBy(rows, this.sortKey, this.sortDir);
      return rows;
    }

    render() {
      const rows = this.filtered();
      const ps = this.o.pageSize;
      const pages = Math.max(1, Math.ceil(rows.length / ps));
      this.page = Math.min(this.page, pages);
      const slice = rows.slice((this.page - 1) * ps, this.page * ps);
      this.tbody.replaceChildren();
      if (!slice.length) {
        this.tbody.append(el("tr", {}, el("td", { colspan: this.o.columns.length, class: "na", text: this.o.emptyText || "조건에 맞는 데이터가 없습니다." })));
      }
      slice.forEach((r) => {
        const tr = el("tr", {});
        this.o.columns.forEach((col) => {
          const v = r[col.key];
          const numeric = col.type && col.type !== "text";
          const content = col.render ? col.render(r) : (FORMAT[col.type || "text"] || FORMAT.text)(v);
          const td = el("td", { class: `${numeric ? "num" : ""} ${KT.isNA(v) && !col.render ? "na" : ""}` });
          if (col.type === "signedPct" && !KT.isNA(v)) td.classList.add(KT.dirClass(v));
          td.append(content instanceof Node ? content : document.createTextNode(content));
          tr.append(td);
        });
        this.tbody.append(tr);
      });
      this.info.textContent = `총 ${KT.num(rows.length)}건${this.query ? ` (전체 ${KT.num(this.rows.length)}건 중)` : ""}`;
      this.renderPager(pages);
    }

    renderPager(pages) {
      this.pager.replaceChildren();
      const btn = (label, p, opts = {}) => el("button", {
        type: "button", text: label, disabled: opts.disabled, "aria-current": opts.current ? "true" : null,
        "aria-label": opts.aria || `${p}페이지`, onclick: () => { this.page = p; this.render(); },
      });
      this.pager.append(btn("‹", this.page - 1, { disabled: this.page === 1, aria: "이전 페이지" }));
      const from = Math.max(1, Math.min(this.page - 2, pages - 4));
      for (let p = from; p <= Math.min(pages, from + 4); p++) this.pager.append(btn(String(p), p, { current: p === this.page }));
      this.pager.append(btn("›", this.page + 1, { disabled: this.page === pages, aria: "다음 페이지" }));
    }

    downloadCSV() {
      const rows = this.filtered();
      const cols = this.o.columns.filter((c) => c.csv !== false);
      const q = (s) => `"${String(s ?? "").replace(/"/g, '""')}"`;
      const header = cols.map((c) => q(CSV_UNIT[c.type] ? `${c.label} (${CSV_UNIT[c.type]})` : c.label)).join(",");
      const body = rows.map((r) => cols.map((c) => {
        const v = c.csvValue ? c.csvValue(r) : r[c.key];
        return KT.isNA(v) ? "" : typeof v === "number" ? String(v) : q(v);
      }).join(","));
      const meta = [
        q(`# 데이터 구분: ${this.o.demo ? "데모 데이터 (실제 통계 아님)" : "실제 데이터"}`),
        q(`# 출처: ${this.o.source || "-"}`),
        q(`# 다운로드: ${new Date().toLocaleString("ko-KR", { hour12: false })}`),
        q("# 빈 칸 = 데이터 없음"),
      ];
      const blob = new Blob(["﻿" + meta.concat([header], body).join("\r\n")], { type: "text/csv;charset=utf-8" });
      const a = el("a", { href: URL.createObjectURL(blob), download: `${this.o.filename}${this.o.demo ? "_DEMO" : ""}.csv` });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }
  }
  KT.DataTable = DataTable;
})();
