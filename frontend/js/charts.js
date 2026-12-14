/* K-TRADE INSIGHT — 차트 공통 (ECharts 5)
   - 모든 차트: 마우스 오버 툴팁, 데모 데이터 워터마크, 반응형 리사이즈
   - 차트 제목·단위·기간은 카드 헤더(KT.card)에 표시 */
(function () {
  "use strict";
  const KT = window.KT;

  KT.colors = {
    export: "#257de0", import: "#f47230", third: "#00b894",
    pos: "#2370cd", neg: "#ec4647",
    cat: ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#9aa3af"],
    seq: ["#eef4fd", "#cce3fd", "#9dc8f7", "#6aabf1", "#338ced", "#2370cd", "#1757ac", "#0e3d7e"],
    grid: "#e7e7e7", axis: "#c2c2c2", text2: "#666666", text1: "#191919",
    risk: { high: "#dc3c3d", moderate: "#f18a59", low: "#0aac23" },
  };
  const C = KT.colors;

  KT.esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const esc = KT.esc;

  const instances = new Set();
  window.addEventListener("resize", () => instances.forEach((c) => c.resize()));

  const baseText = { fontFamily: getComputedStyle(document.body).fontFamily, color: C.text2, fontSize: 12 };

  function watermark(isDemo, narrow) {
    return isDemo ? [{
      type: "text", right: 12, silent: true, z: 100, ...(narrow ? { bottom: 0 } : { top: 4 }),
      style: { text: "데모 데이터 · 실제 통계 아님", fill: "rgba(138,90,0,.75)", font: "600 11px " + baseText.fontFamily },
    }] : [];
  }

  /** 차트 생성/갱신 */
  KT.chart = function (dom, option, { demo = false } = {}) {
    let inst = echarts.getInstanceByDom(dom);
    if (!inst) {
      inst = echarts.init(dom, null, { renderer: "canvas" });
      instances.add(inst);
      if (window.ResizeObserver) new ResizeObserver(() => inst.resize()).observe(dom);
    }
    const opt = Object.assign({
      textStyle: baseText,
      animationDuration: 300,
      grid: { left: 8, right: 24, top: 36, bottom: 8, containLabel: true },
    }, option);
    // 좁은 화면에서는 범례와 겹치지 않도록 워터마크를 하단으로 이동
    const narrow = dom.clientWidth < 560 && !option.visualMap;
    if (demo && narrow && opt.grid) opt.grid = Object.assign({}, opt.grid, { bottom: (opt.grid.bottom || 8) + 18 });
    opt.graphic = watermark(demo, narrow).concat(option.graphic || []);
    inst.setOption(opt, true);
    dom.classList.remove("loading");
    dom.setAttribute("role", "img");
    return inst;
  };
  KT.chartLoading = (dom) => dom && dom.classList.add("loading");

  /** 데이터가 없으면 차트를 해제하고 '데이터 없음' 표시, 있으면 fn() 으로 렌더링 */
  KT.renderOrEmpty = function (dom, rows, fn) {
    const inst = echarts.getInstanceByDom(dom);
    if (!rows || !rows.length) {
      if (inst) { instances.delete(inst); inst.dispose(); }
      dom.classList.remove("loading");
      dom.replaceChildren(KT.emptyBox());
      return;
    }
    if (dom.querySelector(".empty")) dom.replaceChildren();
    fn();
  };

  const tooltipBase = {
    backgroundColor: "#0b1f3a", borderWidth: 0, padding: [8, 12],
    textStyle: { color: "#fff", fontSize: 12.5, fontFamily: baseText.fontFamily },
    extraCssText: "border-radius:6px;box-shadow:0 4px 14px rgba(0,0,0,.18);",
    confine: true,
  };
  const lineKey = (color) => `<span style="display:inline-block;width:12px;height:2px;background:${color};vertical-align:middle;margin-right:6px"></span>`;
  const axisCommon = {
    axisLine: { lineStyle: { color: C.axis } }, axisTick: { show: false },
    axisLabel: { color: C.text2 }, splitLine: { lineStyle: { color: C.grid, type: "solid" } },
  };
  const usdAxisLabel = (v) => KT.num(v / 1e8, 0);

  /** 월별 추이 (선 + 선택적 막대). 금액 USD, 축 단위 억 달러 */
  KT.monthlyChart = function (dom, { months, series, demo, valueFmt }) {
    const fmt = valueFmt || ((v) => KT.usd(v));
    return KT.chart(dom, {
      color: series.map((s) => s.color),
      legend: { top: 0, left: 0, itemWidth: 18, itemHeight: 8, itemGap: 22, textStyle: { color: C.text1 } },
      grid: { left: 8, right: 24, top: 64, bottom: 8, containLabel: true },
      tooltip: {
        ...tooltipBase, trigger: "axis", axisPointer: { type: "line", lineStyle: { color: "#9aa3af" } },
        formatter: (ps) => `<div style="opacity:.8;margin-bottom:4px">${esc(KT.ym(months[ps[0].dataIndex]))}</div>` +
          ps.map((p) => `<div>${lineKey(p.color)}<b>${esc(fmt(p.value))}</b> <span style="opacity:.75">${esc(p.seriesName)}</span></div>`).join(""),
      },
      xAxis: { type: "category", data: months.map(KT.ym), ...axisCommon, splitLine: { show: false } },
      yAxis: { type: "value", name: "억 달러", nameTextStyle: { color: C.text2, align: "left" }, ...axisCommon, axisLabel: { color: C.text2, formatter: usdAxisLabel } },
      series: series.map((s) => s.type === "bar" ? {
        name: s.name, type: "bar", data: s.data.map((v) => (v === null ? null : {
          value: v, itemStyle: { color: s.colorFn ? s.colorFn(v) : s.color, borderRadius: v >= 0 ? [3, 3, 0, 0] : [0, 0, 3, 3] },
        })), barMaxWidth: 18,
      } : {
        name: s.name, type: "line", data: s.data, connectNulls: false, symbol: "circle", symbolSize: 6, showSymbol: months.length <= 18,
        lineStyle: { width: 2, type: s.dashed ? "dashed" : "solid" }, itemStyle: { color: s.color, borderColor: "#fff", borderWidth: 2 },
        emphasis: { focus: "series" },
      }),
    }, { demo });
  };

  /** 가로 막대 순위 (상위 N) */
  KT.rankBar = function (dom, { rows, color, demo, labelKey = "name", valueKey = "value", extra }) {
    const data = [...rows].reverse();
    return KT.chart(dom, {
      grid: { left: 8, right: 70, top: 26, bottom: 4, containLabel: true },
      tooltip: {
        ...tooltipBase, trigger: "item",
        formatter: (p) => {
          const r = data[p.dataIndex];
          return `<div style="opacity:.8">${esc(r[labelKey])}</div><div>${lineKey(color)}<b>${esc(KT.usd(r[valueKey]))}</b></div>` +
            (r.share !== undefined ? `<div style="opacity:.8">비중 ${esc(KT.pct(r.share))}</div>` : "") +
            (r.growth !== undefined ? `<div style="opacity:.8">전년 동기 대비 ${esc(KT.signedPct(r.growth))}</div>` : "") +
            (extra ? extra(r) : "");
        },
      },
      xAxis: { type: "value", name: "억 달러", nameLocation: "end", nameTextStyle: { color: C.text2 }, ...axisCommon, axisLabel: { color: C.text2, formatter: usdAxisLabel } },
      yAxis: { type: "category", data: data.map((r) => r[labelKey]), ...axisCommon, splitLine: { show: false }, axisLabel: { color: C.text1, width: 110, overflow: "truncate" } },
      series: [{
        type: "bar", data: data.map((r) => r[valueKey]), barMaxWidth: 18, itemStyle: { color, borderRadius: [0, 4, 4, 0] },
        label: { show: true, position: "right", color: C.text2, fontSize: 11.5, formatter: (p) => KT.usd100m(p.value) },
        emphasis: { itemStyle: { opacity: 0.85 } },
      }],
    }, { demo });
  };

  /** 그룹 가로 막대 (예: 품목별 수출·수입, 국가별 기본·협정세율) */
  KT.groupBarH = function (dom, { categories, series, demo, valueFmt, axisName, axisFmt }) {
    const cats = [...categories].reverse();
    return KT.chart(dom, {
      color: series.map((s) => s.color),
      legend: { top: 0, left: 0, itemWidth: 14, itemHeight: 8, textStyle: { color: C.text1 } },
      grid: { left: 8, right: 30, top: 34, bottom: 4, containLabel: true },
      tooltip: {
        ...tooltipBase, trigger: "axis", axisPointer: { type: "shadow", shadowStyle: { color: "rgba(35,112,205,.06)" } },
        formatter: (ps) => `<div style="opacity:.8;margin-bottom:4px">${esc(ps[0].name)}</div>` +
          ps.map((p) => `<div>${lineKey(p.color)}<b>${esc(valueFmt(p.value))}</b> <span style="opacity:.75">${esc(p.seriesName)}</span></div>`).join(""),
      },
      xAxis: { type: "value", name: axisName, nameTextStyle: { color: C.text2 }, ...axisCommon, axisLabel: { color: C.text2, formatter: axisFmt } },
      yAxis: { type: "category", data: cats, ...axisCommon, splitLine: { show: false }, axisLabel: { color: C.text1, width: 110, overflow: "truncate" } },
      series: series.map((s) => ({
        name: s.name, type: "bar", data: [...s.data].reverse(), barMaxWidth: 12, barGap: "15%",
        itemStyle: { borderRadius: [0, 3, 3, 0] },
      })),
    }, { demo });
  };

  /** 도넛 (비중) — 최대 8개 조각(상위 7 + 기타) */
  KT.donut = function (dom, { rows, demo, centerLabel }) {
    return KT.chart(dom, {
      color: C.cat,
      tooltip: { ...tooltipBase, trigger: "item",
        formatter: (p) => `<div style="opacity:.8">${esc(p.name)}</div><div><b>${esc(KT.usd(p.value))}</b> · ${esc(KT.pct(p.percent))}</div>` },
      legend: { type: "scroll", orient: "vertical", right: 0, top: "middle", itemWidth: 10, itemHeight: 10, textStyle: { color: C.text1 },
        formatter: (name) => { const r = rows.find((x) => x.name === name); return `${name}  ${r ? KT.pct(r.share) : ""}`; } },
      title: centerLabel ? { text: centerLabel, left: "29%", top: "middle", textAlign: "center",
        textStyle: { fontSize: 12, color: C.text2, fontWeight: 600, fontFamily: baseText.fontFamily } } : undefined,
      series: [{
        type: "pie", radius: ["48%", "72%"], center: ["30%", "50%"], avoidLabelOverlap: true,
        itemStyle: { borderColor: "#fff", borderWidth: 2 }, label: { show: false },
        data: rows.map((r) => ({ name: r.name, value: r.value })),
      }],
    }, { demo });
  };

  /** 히트맵 */
  KT.heatmap = function (dom, { xs, ys, data, demo, max, tooltip, visualLabel, fmt }) {
    return KT.chart(dom, {
      grid: { left: 8, right: 16, top: 10, bottom: 56, containLabel: true },
      tooltip: { ...tooltipBase, trigger: "item", formatter: (p) => tooltip(p.data) },
      xAxis: { type: "category", data: xs, ...axisCommon, splitLine: { show: false }, axisLabel: { color: C.text1, rotate: 35, interval: 0, width: 90, overflow: "truncate" } },
      yAxis: { type: "category", data: ys, ...axisCommon, splitLine: { show: false }, axisLabel: { color: C.text1 } },
      visualMap: { min: 0, max: max || 100, calculable: false, orient: "horizontal", left: "center", bottom: 0, itemHeight: 140, itemWidth: 10,
        text: [visualLabel ? `${visualLabel} 높음` : "높음", "낮음"], textStyle: { color: C.text2 }, inRange: { color: C.seq.slice(0, 8) }, dimension: 2 },
      series: [{
        type: "heatmap",
        // 진한 셀(상위 절반)은 흰 글자, 연한 셀은 남색 글자
        data: data.map((d) => Object.assign({}, d, { label: { color: !KT.isNA(d.value[2]) && d.value[2] > (max || 100) * 0.5 ? "#ffffff" : "#0b1f3a" } })),
        itemStyle: { borderColor: "#fff", borderWidth: 2, borderRadius: 2 },
        label: { show: data.length <= 120, fontSize: 10, formatter: (p) => (KT.isNA(p.value[2]) ? "" : fmt ? fmt(p.value[2]) : KT.num(p.value[2], 0)),
          color: "#0b1f3a" },
        emphasis: { itemStyle: { borderColor: "#0b1f3a", borderWidth: 1 } },
      }],
    }, { demo });
  };

  /** 성장 기회 산점도 (2×2) */
  KT.quadrantScatter = function (dom, { matrix, demo, nameKey }) {
    const QC = { expand: C.cat[0], stable: C.cat[1], new: C.cat[2] , review: "#9aa3af" };
    const QL = { expand: "성장 확대", stable: "안정 유지", new: "신규 기회", review: "재검토" };
    const series = Object.keys(QC).map((q) => ({
      name: QL[q], type: "scatter", symbolSize: 11, itemStyle: { color: QC[q], borderColor: "#fff", borderWidth: 2 },
      data: matrix.points.filter((p) => p.quadrant === q).map((p) => ({ value: [p.value / 1e8, p.growth], raw: p })),
      emphasis: { scale: 1.6 },
    }));
    if (matrix.value_split !== null && series.length) {
      series[0].markLine = {
        silent: true, symbol: "none", lineStyle: { color: "#666", type: [6, 4], width: 1.5 },
        label: { color: C.text2, fontSize: 11 },
        data: [
          { xAxis: matrix.value_split / 1e8, label: { formatter: `규모 중앙값 ${KT.usd100m(matrix.value_split)}억 달러`, position: "end" } },
          { yAxis: matrix.growth_split, label: { formatter: `성장률 중앙값 ${KT.signedPct(matrix.growth_split)}`, position: "insideEndTop" } },
        ],
      };
    }
    return KT.chart(dom, {
      legend: { top: 0, left: 0, itemWidth: 10, itemHeight: 10, textStyle: { color: C.text1 } },
      grid: { left: 8, right: 30, top: 64, bottom: 30, containLabel: true },
      tooltip: { ...tooltipBase, trigger: "item",
        formatter: (p) => { const r = p.data.raw; return `<div style="opacity:.8">${esc(r[nameKey])} · ${esc(r.quadrant_label)}</div>` +
          `<div>수출액 <b>${esc(KT.usd(r.value))}</b></div><div>전년 동기 대비 <b>${esc(KT.signedPct(r.growth))}</b></div>`; } },
      xAxis: { type: "log", name: "수출액 (억 달러, 로그)", nameLocation: "middle", nameGap: 26, nameTextStyle: { color: C.text2 }, ...axisCommon,
        axisLabel: { color: C.text2, formatter: (v) => KT.num(v, v < 1 ? 1 : 0) } },
      yAxis: { type: "value", name: "전년 동기 대비 성장률 (%)", nameTextStyle: { color: C.text2, align: "left" }, ...axisCommon },
      series,
    }, { demo });
  };

  /** 집중도(HHI) 막대 + 기준선 */
  KT.hhiBar = function (dom, { rows, demo, high, moderate }) {
    const data = [...rows].reverse();
    return KT.chart(dom, {
      grid: { left: 8, right: 60, top: 26, bottom: 4, containLabel: true },
      tooltip: { ...tooltipBase, trigger: "item", formatter: (p) => { const r = data[p.dataIndex];
        return `<div style="opacity:.8">${esc(r.name)} (HS ${esc(r.hs)})</div><div>HHI <b>${esc(KT.num(r.hhi, 0))}</b></div>` +
          `<div style="opacity:.8">최대 공급국 ${esc(r.top_partner)} ${esc(KT.pct(r.top_partner_share))} · 공급국 ${esc(r.partner_count)}개</div>`; } },
      xAxis: { type: "value", max: 10000, name: "HHI", nameTextStyle: { color: C.text2 }, ...axisCommon },
      yAxis: { type: "category", data: data.map((r) => r.name), ...axisCommon, splitLine: { show: false }, axisLabel: { color: C.text1, width: 110, overflow: "truncate" } },
      series: [{
        type: "bar", barMaxWidth: 16,
        data: data.map((r) => ({ value: r.hhi, itemStyle: { color: C.risk[r.hhi_level] || "#9aa3af", borderRadius: [0, 4, 4, 0] } })),
        label: { show: true, position: "right", color: C.text2, fontSize: 11.5, formatter: (p) => KT.num(p.value, 0) },
        markLine: { silent: true, symbol: "none", lineStyle: { color: "#666", type: [6, 4], width: 1.5 },
          label: { color: C.text2, fontSize: 11, position: "insideEndTop" },
          data: [{ xAxis: moderate, label: { formatter: `중간 ${KT.num(moderate)}` } }, { xAxis: high, label: { formatter: `고집중 ${KT.num(high)}` } }] },
      }],
    }, { demo });
  };

  /** 세로 막대 (시나리오 비교 등) */
  KT.columnChart = function (dom, { categories, values, demo, fmt, axisName, colors, refValue, refLabel }) {
    return KT.chart(dom, {
      grid: { left: 8, right: 16, top: 36, bottom: 8, containLabel: true },
      tooltip: { ...tooltipBase, trigger: "item", formatter: (p) => `<div style="opacity:.8">${esc(p.name)}</div><div><b>${esc(fmt(p.value))}</b></div>` },
      xAxis: { type: "category", data: categories, ...axisCommon, splitLine: { show: false }, axisLabel: { color: C.text1, interval: 0 } },
      yAxis: { type: "value", name: axisName, nameTextStyle: { color: C.text2, align: "left" }, ...axisCommon },
      series: [{
        type: "bar", barMaxWidth: 24,
        data: values.map((v, i) => ({ value: v, itemStyle: { color: colors ? colors[i] : C.export, borderRadius: [4, 4, 0, 0] } })),
        label: { show: true, position: "top", color: C.text1, fontSize: 11.5, formatter: (p) => fmt(p.value) },
        markLine: refValue !== undefined ? { silent: true, symbol: "none", lineStyle: { color: "#666", type: [6, 4], width: 1.5 },
          label: { formatter: refLabel, color: C.text2, position: "insideEndTop" }, data: [{ yAxis: refValue }] } : undefined,
      }],
    }, { demo });
  };
})();
