/* K-TRADE INSIGHT — 정적 배포(GitHub Pages)용 조회·계산 엔진
 *
 * backend/services.py + backend/calculations.py 를 그대로 옮긴 것이다.
 * Python 이 계산 기준(source of truth)이며, tests/test_parity.py 가 두 구현의 결과가 같은지 검증한다.
 * 계산식을 바꿀 때는 Python 과 이 파일을 함께 수정하고 parity 테스트를 통과시켜야 한다.
 *
 * 브라우저: window.KTEngine.create(loader)  /  Node: require("./engine.js").create(loader)
 * loader(name) → Promise<JSON>  (name: meta.json, trade.json, korea_import_tariff.json ...)
 */
(function (root) {
  "use strict";

  // ── calculations ─────────────────────────────────────────
  const isNum = (v) => v !== null && v !== undefined && !Number.isNaN(v);
  const C = {};
  C.tradeBalance = (e, i) => (isNum(e) && isNum(i) ? e - i : null);
  C.growthRate = (cur, prev) => (!isNum(cur) || !isNum(prev) || prev === 0 ? null : ((cur - prev) / Math.abs(prev)) * 100);
  C.share = (part, total) => (!isNum(part) || !isNum(total) || total === 0 ? null : (part / total) * 100);
  C.unitPrice = (v, w) => (!isNum(v) || !isNum(w) || w === 0 ? null : v / w);
  C.hhi = (values) => {
    const vals = values.filter((v) => isNum(v) && v > 0);
    const total = vals.reduce((a, b) => a + b, 0);
    if (total <= 0) return null;
    return vals.reduce((a, v) => a + ((v / total) * 100) ** 2, 0);
  };
  C.HHI_HIGH = 1800;
  C.HHI_MODERATE = 1000;
  C.hhiLevel = (v) => (!isNum(v) ? null : v >= C.HHI_HIGH ? "high" : v >= C.HHI_MODERATE ? "moderate" : "low");
  C.marketShare = (k, m) => C.share(k, m);
  C.ymToIndex = (ym) => parseInt(ym.slice(0, 4), 10) * 12 + parseInt(ym.slice(4, 6), 10) - 1;
  C.indexToYm = (i) => `${String(Math.floor(i / 12)).padStart(4, "0")}${String((i % 12) + 1).padStart(2, "0")}`;
  C.shiftMonth = (ym, n) => C.indexToYm(C.ymToIndex(ym) + n);
  C.monthRange = (s, e) => { const out = []; for (let i = C.ymToIndex(s); i <= C.ymToIndex(e); i++) out.push(C.indexToYm(i)); return out; };
  const median = (arr) => {
    const s = [...arr].sort((a, b) => a - b); const n = s.length;
    return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
  };
  const QUADRANTS = { expand: "성장 확대", stable: "안정 유지", new: "신규 기회", review: "재검토" };
  C.growthMatrix = (items, valueKey = "value", growthKey = "growth", valueSplit = null, growthSplit = null) => {
    const valid = items.filter((i) => isNum(i[valueKey]) && isNum(i[growthKey]));
    const excluded = items.filter((i) => !valid.includes(i));
    if (!valid.length) return { value_split: null, growth_split: null, points: [], excluded };
    const vs = valueSplit !== null ? valueSplit : median(valid.map((i) => i[valueKey]));
    const gs = growthSplit !== null ? growthSplit : median(valid.map((i) => i[growthKey]));
    const points = valid.map((i) => {
      const big = i[valueKey] >= vs, fast = i[growthKey] >= gs;
      const q = big && fast ? "expand" : big ? "stable" : fast ? "new" : "review";
      return Object.assign({}, i, { quadrant: q, quadrant_label: QUADRANTS[q] });
    });
    return { value_split: vs, growth_split: gs, points, excluded };
  };
  C.tariffAmount = (v, r) => (!isNum(v) || !isNum(r) ? null : (v * r) / 100);
  C.tariffChange = (v, o, n) => (!isNum(v) || !isNum(o) || !isNum(n) ? null : (v * (n - o)) / 100);
  C.rateGap = (b, f) => (!isNum(b) || !isNum(f) ? null : b - f);
  C.ftaSaving = (v, b, f) => { const g = C.rateGap(b, f); return !isNum(v) || g === null ? null : (v * g) / 100; };
  const fmtG = (s) => (Number.isInteger(s) ? String(s) : String(s)); // Python {s:+g} 와 동일 표기 (정수/소수)
  C.simulateTariff = (taxable, current, newRate = null, steps = [0, 1, 3, 5], k = 0, sens = [0, -0.5, -1, -2]) => {
    if (!isNum(taxable) || taxable < 0) throw new Error("과세가격은 0 이상이어야 합니다.");
    if (!isNum(current) || current < 0) throw new Error("현재 관세율은 0 이상이어야 합니다.");
    if (newRate !== null && newRate < 0) throw new Error("변경 관세율은 0 이상이어야 합니다.");
    const scenario = (label, rate, kk) => {
      const d = rate - current;
      const adj = Math.max(taxable * (1 + (kk * d) / 100), 0);
      const baseDuty = C.tariffAmount(taxable, current);
      const duty = C.tariffAmount(adj, rate);
      return { label, rate, delta_pp: d, taxable_value: adj, duty, change_vs_current: duty - baseDuty,
        change_static: C.tariffChange(taxable, current, rate) };
    };
    const rates = steps.map((s) => [s === 0 ? "현재 관세율" : `관세율 ${s > 0 ? "+" : ""}${fmtG(s)}%p`, current + s]);
    if (newRate !== null && rates.every(([, r]) => Math.abs(r - newRate) > 1e-9)) rates.push(["사용자 지정", newRate]);
    const target = newRate !== null ? newRate : current;
    const t = scenario("사용자 지정", target, k);
    return {
      inputs: { taxable_value: taxable, current_rate: current, new_rate: newRate, volume_change_per_pp: k },
      current_duty: C.tariffAmount(taxable, current),
      new_duty: t.duty, change: t.change_vs_current,
      change_static: C.tariffChange(taxable, current, target),
      scenarios: rates.map(([l, r]) => scenario(l, r, k)),
      sensitivity: sens.map((kk) => ({ volume_change_per_pp: kk, scenarios: rates.map(([l, r]) => scenario(l, r, kk)) })),
      is_estimate: true,
      note: "시뮬레이션 추정액이며 실제 징수액이 아닙니다. 부가가치세·개별소비세 등 내국세와 감면·할당관세는 반영하지 않았습니다.",
    };
  };

  // ── 공통 문구 (services.py 와 동일) ──────────────────────
  const HHI_SCALE_NOTE = "HHI = Σ(국가별 비중[%]²), 범위 0~10,000";
  const UNITS = { value: "USD (미 달러)", weight: "kg", unit_price: "USD/kg", rate: "%", share: "% (0~100)", hhi: HHI_SCALE_NOTE };
  const VALUATION_NOTE = "수출액과 수입액의 가격 평가 기준(CIF/FOB)은 원천 API 명세에서 확인해야 합니다. 두 금액의 평가 기준이 다르면 무역수지·국가 간 비교 시 차이가 발생할 수 있습니다.";
  const ORIGIN_NOTE = "수입 통계의 국가는 원산국, 수출 통계의 국가는 목적국 기준이며 서로 다른 개념입니다.";

  class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

  function create(loader) {
    const cache = {};
    const load = (name) => (cache[name] = cache[name] || loader(name));

    async function ctx() {
      const meta = await load("meta.json");
      return { meta, sources: meta.sources };
    }

    async function tradeRows() {
      const t = await load("trade.json");
      if (!t._objs) {
        t._objs = t.rows.map((r) => { const o = {}; t.cols.forEach((c, i) => (o[c] = r[i])); return o; });
      }
      return t._objs;
    }

    function dataInfo(meta, dsKey, start, end, sourceKeys, notes) {
      const ds = meta.datasets[dsKey];
      return {
        is_demo: ds.is_demo, status: ds.status,
        sources: ds.is_demo ? [{ name: "데모 데이터 (난수 생성, 실제 통계 아님)", url: null }] : sourceKeys.map((s) => meta.sources[s]),
        period: { start, end },
        last_collected: ds.last_collected ?? null,
        units: UNITS,
        notes: (notes || []).filter(Boolean),
        // 정적 빌드 정보 (Python API 에는 없는 필드 — parity 비교 대상 아님)
        build: meta.build ? { generated_at: meta.build.generated_at, collect: meta.build.collect, tariff_csv: meta.build.tariff_csv } : null,
      };
    }

    function resolvePeriod(f, months) {
      if (!months.length) return [null, null];
      const last = months[months.length - 1];
      let end = f.end && months.includes(f.end) ? f.end : f.end ? (f.end < last ? f.end : last) : last;
      if (end < months[0]) end = months[0];
      let start = f.start || C.shiftMonth(end, -11);
      if (start > end) start = end;
      if (start < months[0]) start = months[0];
      return [start, end];
    }

    const itemFiltered = (f) => !!(f.hs || f.q);
    function match(f, start, end, itemRows) {
      const cc = f.country ? f.country.toUpperCase() : null;
      const hs = f.hs ? f.hs.trim() : null;
      const q = f.q ? f.q.trim().toLowerCase() : null;
      return (r) => r.year_month >= start && r.year_month <= end &&
        (itemRows ? r.hs_code !== "*" : r.hs_code === "*") &&
        (!cc || r.country_code === cc) &&
        (!hs || r.hs_code.startsWith(hs)) &&
        (!q || String(r.product_name ?? "").toLowerCase().includes(q));
    }
    const sumOrNull = (vals) => { let s = null; for (const v of vals) if (isNum(v)) s = (s ?? 0) + v; return s; };

    function sum(rows, f, s, e, col) {
      const m = match(f, s, e, itemFiltered(f));
      let total = null; const months = new Set();
      for (const r of rows) if (m(r) && isNum(r[col])) { total = (total ?? 0) + r[col]; months.add(r.year_month); }
      return [total, months.size];
    }
    function periodCompare(rows, f, s, e, col) {
      const [cur, cm] = sum(rows, f, s, e, col);
      const ps = C.shiftMonth(s, -12), pe = C.shiftMonth(e, -12);
      const [prev, pm] = sum(rows, f, ps, pe, col);
      const expected = C.monthRange(s, e).length;
      const ok = prev !== null && pm === cm && cm === expected;
      return { value: cur, prev: ok ? prev : null, growth: ok ? C.growthRate(cur, prev) : null,
        compare_period: { start: ps, end: pe }, growth_note: ok ? null : "비교 기간 데이터가 부족하여 증가율을 산출하지 않음" };
    }
    function monthly(rows, f, s, e, cols) {
      const m = match(f, s, e, itemFiltered(f));
      const got = {};
      for (const r of rows) if (m(r)) {
        const g = (got[r.year_month] = got[r.year_month] || {});
        cols.forEach((c) => { if (isNum(r[c])) g[c] = (g[c] ?? 0) + r[c]; else if (!(c in g)) g[c] = null; });
      }
      return C.monthRange(s, e).map((ym) => { const o = { ym }; cols.forEach((c) => (o[c] = got[ym] ? got[ym][c] ?? null : null)); return o; });
    }
    function group(rows, f, s, e, key, cols, itemRows) {
      const m = match(f, s, e, itemRows);
      const out = new Map();
      for (const r of rows) if (m(r)) {
        const k = key === "country" ? `${r.country_code}|` : key === "hs" ? `|${r.hs_code}` : `${r.country_code}|${r.hs_code}`;
        let g = out.get(k);
        if (!g) {
          g = key === "country" ? { country_code: r.country_code, country_name: r.country_name }
            : key === "hs" ? { hs_code: r.hs_code, product_name: r.product_name }
              : { country_code: r.country_code, country_name: r.country_name, hs_code: r.hs_code, product_name: r.product_name };
          cols.forEach((c) => (g[c] = null));
          out.set(k, g);
        }
        cols.forEach((c) => { if (isNum(r[c])) g[c] = (g[c] ?? 0) + r[c]; });
      }
      return out;
    }
    function latestMonth(rows, f, end, col) {
      const [cur] = sum(rows, f, end, end, col);
      const pm = C.shiftMonth(end, -1), py = C.shiftMonth(end, -12);
      const [mom] = sum(rows, f, pm, pm, col);
      const [yoy] = sum(rows, f, py, py, col);
      return { ym: end, value: cur, mom: C.growthRate(cur, mom), yoy: C.growthRate(cur, yoy), mom_base: pm, yoy_base: py };
    }
    function coverage(rows, f, s, e, keyFn, col, itemRows) {
      const m = match(f, s, e, itemRows);
      const out = {};
      for (const r of rows) if (m(r) && isNum(r[col])) { const k = keyFn(r); (out[k] = out[k] || new Set()).add(r.year_month); }
      const res = {}; for (const k in out) res[k] = out[k].size; return res;
    }

    function validate(p) {
      const YM = /^\d{6}$/, HS = /^[0-9]{1,10}$/, CC = /^[A-Za-z]{2}$/;
      for (const [n, v, pat] of [["start", p.start, YM], ["end", p.end, YM], ["country", p.country, CC], ["hs", p.hs, HS]]) {
        if (v && !pat.test(v)) throw new HttpError(400, `${n} 형식이 올바르지 않습니다: ${v}`);
      }
      if (p.start && p.end && p.start > p.end) throw new HttpError(400, "시작월이 종료월보다 늦습니다.");
      return { start: p.start || null, end: p.end || null, country: p.country || null, hs: p.hs || null,
        q: (p.q || "").trim().slice(0, 50) || null };
    }

    // ── ① 종합 현황 ──
    async function overview(params) {
      const f = validate(params);
      const { meta } = await ctx();
      const rows = await tradeRows();
      const [start, end] = resolvePeriod(f, meta.months);
      if (!start) return { empty: true, data_info: dataInfo(meta, "trade", null, null, []) };
      const exp = periodCompare(rows, f, start, end, "export_value");
      const imp = periodCompare(rows, f, start, end, "import_value");
      const bal = C.tradeBalance(exp.value, imp.value), balPrev = C.tradeBalance(exp.prev, imp.prev);
      const mon = monthly(rows, f, start, end, ["export_value", "import_value"]);
      mon.forEach((m) => (m.trade_balance = C.tradeBalance(m.export_value, m.import_value)));
      const byCountry = [...group(rows, f, start, end, "country", ["export_value", "import_value"], itemFiltered(f)).values()];
      const top = (col, total, n = 10) => byCountry.filter((r) => r[col] !== null).sort((a, b) => b[col] - a[col]).slice(0, n)
        .map((r) => ({ code: r.country_code, name: r.country_name, value: r[col], share: C.share(r[col], total) }));
      const donut = (col, total, n = 7) => {
        const all = top(col, total, 1e9); const head = all.slice(0, n);
        const rest = all.slice(n).reduce((a, r) => a + r.value, 0);
        if (rest > 0) head.push({ code: "OTHER", name: "기타", value: rest, share: C.share(rest, total) });
        return head;
      };
      const items = [...group(rows, f, start, end, "hs", ["export_value", "import_value"], true).values()]
        .sort((a, b) => ((b.export_value || 0) + (b.import_value || 0)) - ((a.export_value || 0) + (a.import_value || 0)))
        .map((r) => ({ hs: r.hs_code, name: r.product_name, export: r.export_value, import: r.import_value,
          balance: C.tradeBalance(r.export_value, r.import_value) }));
      return {
        period: { start, end },
        kpis: {
          export: exp, import: imp,
          balance: { value: bal, prev: balPrev, diff: bal === null || balPrev === null ? null : bal - balPrev, compare_period: exp.compare_period },
          latest: { export: latestMonth(rows, f, end, "export_value"), import: latestMonth(rows, f, end, "import_value") },
        },
        monthly: mon,
        top_export_countries: top("export_value", exp.value), top_import_countries: top("import_value", imp.value),
        export_share: donut("export_value", exp.value), import_share: donut("import_value", imp.value),
        items,
        data_info: dataInfo(meta, "trade", start, end, ["customs_country", "customs_item_country"],
          [VALUATION_NOTE, ORIGIN_NOTE, itemFiltered(f) ? "품목 필터 적용 시 총액은 선택 품목 합계 기준입니다." : null]),
      };
    }

    // ── ②③ 수입·수출 분석 ──
    async function tradeAnalysis(flow, params) {
      if (flow !== "import" && flow !== "export") throw new HttpError(404, "flow 는 import 또는 export");
      const f = validate(params);
      const { meta } = await ctx();
      const rows = await tradeRows();
      const [start, end] = resolvePeriod(f, meta.months);
      if (!start) return { empty: true, data_info: dataInfo(meta, "trade", null, null, []) };
      const vcol = `${flow}_value`, wcol = `${flow}_weight`;
      const ps = C.shiftMonth(start, -12), pe = C.shiftMonth(end, -12);
      const total = periodCompare(rows, f, start, end, vcol);
      const latest = latestMonth(rows, f, end, vcol);
      const IF = itemFiltered(f);
      const curC = group(rows, f, start, end, "country", [vcol, wcol], IF);
      const prvC = group(rows, f, ps, pe, "country", [vcol], IF);
      const curI = group(rows, f, start, end, "hs", [vcol, wcol], true);
      const prvI = group(rows, f, ps, pe, "hs", [vcol], true);
      const curX = group(rows, f, start, end, "cross", [vcol, wcol], true);
      const prvX = group(rows, f, ps, pe, "cross", [vcol], true);
      const expected = C.monthRange(start, end).length;
      const covC = coverage(rows, f, ps, pe, (r) => r.country_code, vcol, IF);
      const covI = coverage(rows, f, ps, pe, (r) => r.hs_code, vcol, true);
      const covX = coverage(rows, f, ps, pe, (r) => `${r.country_code}|${r.hs_code}`, vcol, true);
      const tv = total.value;

      const countries = [];
      for (const [k, r] of curC) {
        const v = r[vcol]; if (v === null) continue;
        const prev = covC[r.country_code] === expected ? (prvC.get(k) || {})[vcol] ?? null : null;
        countries.push({ code: r.country_code, name: r.country_name, value: v, share: C.share(v, tv), prev,
          growth: C.growthRate(v, prev), weight: r[wcol], unit_price: C.unitPrice(v, r[wcol]) });
      }
      countries.sort((a, b) => b.value - a.value);

      const perItem = {};
      for (const r of curX.values()) if (r[vcol] !== null) (perItem[r.hs_code] = perItem[r.hs_code] || []).push([r.country_code, r.country_name, r[vcol]]);
      const items = [];
      for (const [k, r] of curI) {
        const v = r[vcol]; if (v === null) continue;
        const prev = covI[r.hs_code] === expected ? (prvI.get(k) || {})[vcol] ?? null : null;
        const sup = [...(perItem[r.hs_code] || [])].sort((a, b) => b[2] - a[2]);
        const h = C.hhi(sup.map((t) => t[2]));
        items.push({ hs: r.hs_code, name: r.product_name, value: v, share: C.share(v, tv), prev, growth: C.growthRate(v, prev),
          weight: r[wcol], unit_price: C.unitPrice(v, r[wcol]), hhi: h, hhi_level: C.hhiLevel(h), partner_count: sup.length,
          top_partner: sup.length ? sup[0][1] : null, top_partner_share: sup.length ? C.share(sup[0][2], v) : null });
      }
      items.sort((a, b) => b.value - a.value);

      const cross = [];
      for (const [k, r] of curX) {
        const v = r[vcol]; if (v === null) continue;
        const prev = covX[`${r.country_code}|${r.hs_code}`] === expected ? (prvX.get(k) || {})[vcol] ?? null : null;
        cross.push({ code: r.country_code, country: r.country_name, hs: r.hs_code, name: r.product_name, value: v,
          weight: r[wcol], unit_price: C.unitPrice(v, r[wcol]), prev, growth: C.growthRate(v, prev) });
      }
      cross.sort((a, b) => b.value - a.value);

      const cTot = new Map();
      cross.forEach((x) => cTot.set(x.code, (cTot.get(x.code) || 0) + x.value));
      const topC = [...cTot.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map((t) => t[0]);
      const topI = items.slice(0, 10).map((i) => i.hs);
      const itemVal = {}; items.forEach((i) => (itemVal[i.hs] = i.value));
      const cell = {}; cross.forEach((x) => (cell[`${x.code}|${x.hs}`] = x.value));
      const namesC = {}; cross.forEach((x) => (namesC[x.code] = x.country));
      const namesI = {}; items.forEach((i) => (namesI[i.hs] = i.name));
      const heatmap = {
        countries: topC.map((c) => ({ code: c, name: namesC[c] })),
        items: topI.map((h) => ({ hs: h, name: namesI[h] })),
        cells: topC.flatMap((c) => topI.map((h) => {
          const v = cell[`${c}|${h}`] ?? null;
          return { code: c, hs: h, value: v, share_of_item: C.share(v, itemVal[h] ?? null) };
        })),
      };
      const mon = monthly(rows, f, start, end, [vcol]);
      const prevMon = {}; monthly(rows, f, ps, pe, [vcol]).forEach((m) => (prevMon[m.ym] = m[vcol]));
      const series = mon.map((m) => {
        const py = prevMon[C.shiftMonth(m.ym, -12)] ?? null;
        return { ym: m.ym, value: m[vcol], prev_year: py, yoy: C.growthRate(m[vcol], py) };
      });
      const cHhi = C.hhi(countries.map((c) => c.value));
      const result = {
        flow, period: { start, end }, compare_period: { start: ps, end: pe },
        kpis: { total, latest, top_country: countries[0] || null, top_item: items[0] || null,
          hhi: { value: cHhi, level: C.hhiLevel(cHhi), count: countries.length } },
        monthly: series, countries, items, cross, heatmap,
        data_info: dataInfo(meta, "trade", start, end, ["customs_country", "customs_item_country"], [
          VALUATION_NOTE, ORIGIN_NOTE,
          "단가 = 금액 ÷ 중량(USD/kg). 중량이 없거나 0인 경우 산출하지 않습니다.",
          `집중도(HHI)는 비중을 %로 두고 제곱합한 값(0~10,000)입니다. 고집중 기준 ${C.HHI_HIGH.toLocaleString("en-US")} ` +
          "(미국 DOJ·FTC 2023 Merger Guidelines, https://www.justice.gov/atr/2023-merger-guidelines), " +
          `중간 구분 ${C.HHI_MODERATE.toLocaleString("en-US")}은 본 대시보드 내부 기준입니다.`,
          IF ? "품목 필터 적용 시 총액·비중은 선택 품목 합계 기준입니다." : null,
        ]),
      };
      if (flow === "export") {
        result.growth_matrix = { countries: C.growthMatrix(countries), items: C.growthMatrix(items),
          note: "기준선은 대상 항목의 규모·성장률 중앙값입니다. 전년 동기 데이터가 없는 항목은 분류에서 제외됩니다." };
        result.market_share = await marketShare(cross, end);
      }
      return result;
    }

    async function marketShare(cross, end) {
      const mk = await load("market_imports.json");
      if (!mk.length) return { available: false, reason: "해외 시장 전체 수입액 데이터가 확보되지 않아 시장점유율을 계산하지 않습니다. (한국의 수출액만으로 점유율을 추정하지 않음)", rows: [] };
      const year = parseInt(end.slice(0, 4), 10);
      const totals = {};
      mk.filter((r) => r.year === year).forEach((r) => (totals[`${r.importing_country}|${r.hs_code}`] = [r.total_import_value, r.source]));
      const rows = [];
      cross.forEach((x) => { const t = totals[`${x.code}|${x.hs}`]; if (t) rows.push(Object.assign({}, x, { market_total: t[0], market_share: C.marketShare(x.value, t[0]), source: t[1], year })); });
      return { available: rows.length > 0, year, rows, reason: rows.length ? null : `${year}년 해외 시장 수입액 데이터와 일치하는 국가·품목이 없습니다.`,
        note: "한국 수출액(통관 기준)과 해외 수입액(수입국 통계)의 집계 기준·기간·평가 기준이 달라 근사치입니다." };
    }

    // ── 관세 공통 ──
    const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    const current = (rows) => { const t = todayIso(); return rows.filter((r) => r.effective_date <= t && (r.end_date === null || r.end_date >= t)); };
    const avg = (vals) => { const v = vals.filter(isNum); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    const tariffFilter = (hs, q) => (r) => (!hs || r.hs_code.startsWith(hs.trim())) && (!q || String(r.product_name ?? "").toLowerCase().includes(q.trim().toLowerCase()));
    function validateTariff(country, hs, q) {
      validate({ country, hs });
      return [country || null, hs || null, (q || "").trim() || null];
    }

    // ── ④ 한국 수입 관세 ──
    async function koreaTariff(params) {
      const [origin, hs, q] = validateTariff(params.origin, params.hs, params.q);
      const { meta } = await ctx();
      const notes = ["관세청 무역통계 API는 관세율·실제 징수액을 제공하지 않으므로 관세율은 별도 데이터로 관리합니다.",
        "FTA 협정세율은 원산지 기준 충족, 원산지증명 등 협정별 요건을 갖춘 경우에만 적용됩니다.",
        "관세율은 적용 시작일/종료일 기준으로 현재 유효한 행만 표시합니다."];
      if (meta.datasets.korea_tariff.flag === null) return { empty: true, data_info: dataInfo(meta, "korea_tariff", null, null, ["fta_portal", "clip"], notes) };
      const all = current(await load("korea_import_tariff.json")).filter(tariffFilter(hs, q)).map((r) => Object.assign({}, r));
      const rows = all.filter((r) => !origin || r.origin_country === origin.toUpperCase());
      rows.forEach((r) => (r.gap = C.rateGap(r.base_tariff_rate, r.fta_tariff_rate)));
      const baseByHs = {}; rows.forEach((r) => (baseByHs[r.hs_code] = r.base_tariff_rate));
      const ftaRows = rows.filter((r) => r.fta_tariff_rate !== null);
      const byOrigin = new Map();
      all.forEach((r) => {
        let o = byOrigin.get(r.origin_country);
        if (!o) byOrigin.set(r.origin_country, (o = { code: r.origin_country, name: r.origin_country_name, base: [], applied: [], fta: [], agreement: new Set() }));
        o.base.push(r.base_tariff_rate); o.applied.push(r.applied_tariff_rate); o.fta.push(r.fta_tariff_rate);
        if (r.agreement_name) o.agreement.add(r.agreement_name);
      });
      const origins = [...byOrigin.values()].map((o) => ({ code: o.code, name: o.name, avg_base: avg(o.base), avg_applied: avg(o.applied),
        avg_fta: avg(o.fta), fta_items: o.fta.filter((x) => x !== null).length, items: o.base.length, agreements: [...o.agreement].sort() }))
        .sort((a, b) => (a.avg_applied ?? 1e9) - (b.avg_applied ?? 1e9));
      const byAgr = new Map();
      ftaRows.forEach((r) => {
        let a = byAgr.get(r.agreement_name);
        if (!a) byAgr.set(r.agreement_name, (a = { fta: [], base: [] }));
        a.fta.push(r.fta_tariff_rate); a.base.push(r.base_tariff_rate);
      });
      const agreements = [...byAgr.entries()].map(([k, v]) => ({ agreement: k, avg_fta: avg(v.fta), avg_base: avg(v.base), items: v.fta.length }))
        .sort((a, b) => a.avg_fta - b.avg_fta);
      let major = [], majorPeriod = null;
      if (meta.months.length) {
        const [s, e] = resolvePeriod({}, meta.months);
        const imp = [...group(await tradeRows(), {}, s, e, "hs", ["import_value"], true).values()]
          .filter((r) => r.import_value).sort((a, b) => b.import_value - a.import_value);
        const allBase = {}; all.forEach((r) => (allBase[r.hs_code] = r.base_tariff_rate));
        major = imp.slice(0, 10).map((r) => ({ hs: r.hs_code, name: r.product_name, import_value: r.import_value, base_tariff_rate: allBase[r.hs_code] ?? null }));
        majorPeriod = { start: s, end: e, is_demo: meta.datasets.trade.is_demo };
      }
      return {
        filters: { hs, origin, q },
        kpis: { item_count: new Set(rows.map((r) => r.hs_code)).size, row_count: rows.length, avg_base_rate: avg(Object.values(baseByHs)),
          fta_rows: ftaRows.length, fta_ratio: C.share(ftaRows.length, rows.length), avg_gap: avg(rows.map((r) => r.gap)) },
        rows, origins, agreements, major_items: major, major_items_period: majorPeriod,
        data_info: dataInfo(meta, "korea_tariff", null, null, ["fta_portal", "clip"], notes),
      };
    }

    function koreaSimulate(p) {
      const num = (v, name) => { const n = Number(v); if (v === undefined || v === null || v === "" || Number.isNaN(n)) throw new HttpError(400, `입력값 오류: ${name}`); return n; };
      try {
        return C.simulateTariff(num(p.taxable_value, "taxable_value"), num(p.current_rate, "current_rate"),
          p.new_rate === null || p.new_rate === undefined || p.new_rate === "" ? null : num(p.new_rate, "new_rate"),
          [0, 1, 3, 5], Number(p.volume_change_per_pp) || 0);
      } catch (e) { if (e instanceof HttpError) throw e; throw new HttpError(400, `입력값 오류: ${e.message}`); }
    }

    // ── ⑤ 해외 수입 관세 ──
    async function foreignTariff(params) {
      const [importer, hs, q] = validateTariff(params.importer, params.hs, params.q);
      const { meta } = await ctx();
      const notes = ["FTA 협정세율이 실제 적용되려면 원산지 결정기준 충족, 원산지증명서 등 증빙서류, 직접운송 등 협정별 요건을 충족해야 합니다.",
        "수입국마다 HS 6단위 이하 세분류 체계가 달라 국가 간 세율 비교는 HS 6단위 이상 수준에서 해석해야 합니다.",
        "관세 절감 추정액 = 과세가격 × (기본 관세율 − FTA 협정세율). 수입국의 과세가격 산정 기준(CIF/FOB)에 따라 달라집니다."];
      if (meta.datasets.foreign_tariff.flag === null) return { empty: true, data_info: dataInfo(meta, "foreign_tariff", null, null, ["wto_ttd", "wits"], notes) };
      const all = current(await load("foreign_import_tariff.json")).filter(tariffFilter(hs, q)).map((r) => Object.assign({}, r));
      const rows = all.filter((r) => !importer || r.importing_country === importer.toUpperCase());
      let expVal = {}, period = null;
      if (meta.months.length) {
        const [s, e] = resolvePeriod({}, meta.months);
        period = { start: s, end: e, is_demo: meta.datasets.trade.is_demo };
        for (const r of group(await tradeRows(), {}, s, e, "cross", ["export_value"], true).values()) expVal[`${r.country_code}|${r.hs_code}`] = r.export_value;
      }
      rows.forEach((r) => {
        r.gap = C.rateGap(r.base_tariff_rate, r.fta_tariff_rate);
        const ev = expVal[`${r.importing_country}|${r.hs_code}`] ?? null;
        r.korea_export = ev;
        r.est_saving = C.ftaSaving(ev, r.base_tariff_rate, r.fta_tariff_rate);
      });
      const byImp = new Map();
      all.forEach((r) => {
        let d = byImp.get(r.importing_country);
        if (!d) byImp.set(r.importing_country, (d = { code: r.importing_country, name: r.importing_country_name, base: [], fta: [], applied: [], gap: [], agreement: new Set() }));
        d.base.push(r.base_tariff_rate); d.fta.push(r.fta_tariff_rate); d.applied.push(r.applied_tariff_rate);
        d.gap.push(C.rateGap(r.base_tariff_rate, r.fta_tariff_rate));
        if (r.agreement_name) d.agreement.add(r.agreement_name);
      });
      const importers = [...byImp.values()].map((d) => ({ code: d.code, name: d.name, avg_base: avg(d.base), avg_fta: avg(d.fta),
        avg_applied: avg(d.applied), avg_gap: avg(d.gap), items: d.base.length, fta_items: d.fta.filter((x) => x !== null).length,
        agreements: [...d.agreement].sort() })).sort((a, b) => (b.avg_applied || 0) - (a.avg_applied || 0));
      const hsMap = new Map(); all.forEach((r) => hsMap.set(`${r.hs_code}\u0000${r.product_name}`, [r.hs_code, r.product_name]));
      const hsList = [...hsMap.values()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
      const rate = {}; all.forEach((r) => (rate[`${r.importing_country}|${r.hs_code}`] = r.applied_tariff_rate));
      const matrix = {
        importers: importers.map((i) => ({ code: i.code, name: i.name })),
        items: hsList.map(([h, n]) => ({ hs: h, name: n })),
        cells: importers.flatMap((i) => hsList.map(([h]) => ({ code: i.code, hs: h, rate: rate[`${i.code}|${h}`] ?? null }))),
      };
      const possible = rows.filter((r) => r.gap !== null && r.gap > 0);
      const savings = rows.map((r) => r.est_saving).filter((v) => v !== null);
      return {
        filters: { importer, hs, q },
        kpis: { importer_count: new Set(rows.map((r) => r.importing_country)).size, hs_count: new Set(rows.map((r) => r.hs_code)).size,
          fta_possible: possible.length, fta_possible_ratio: C.share(possible.length, rows.length), avg_gap: avg(possible.map((r) => r.gap)),
          est_saving_total: savings.length ? savings.reduce((a, b) => a + b, 0) : null, export_period: period },
        rows, importers, matrix,
        data_info: dataInfo(meta, "foreign_tariff", null, null, ["wto_ttd", "wits", "fta_portal"], notes),
      };
    }

    function foreignBenefit(p) {
      const value = Number(p.taxable_value), base = Number(p.base_rate);
      const fta = p.fta_rate === null || p.fta_rate === undefined || p.fta_rate === "" ? null : Number(p.fta_rate);
      if ([value, base].some((v) => Number.isNaN(v)) || (fta !== null && Number.isNaN(fta))) throw new HttpError(400, "입력값 오류: 숫자가 아닙니다.");
      if (value < 0 || base < 0 || (fta !== null && fta < 0)) throw new HttpError(400, "입력값 오류: 입력값은 0 이상이어야 합니다.");
      return { taxable_value: value, base_rate: base, fta_rate: fta, base_duty: C.tariffAmount(value, base), fta_duty: C.tariffAmount(value, fta),
        gap: C.rateGap(base, fta), saving: C.ftaSaving(value, base, fta), is_estimate: true };
    }

    /** KT.api 와 같은 경로 규칙으로 요청 처리 */
    async function request(path, params = {}, body = null) {
      const p = Object.fromEntries(Object.entries(params || {}).filter(([, v]) => v !== null && v !== undefined && v !== ""));
      if (path === "/api/health") return { ok: true };
      if (path === "/api/meta") { const m = Object.assign({}, (await ctx()).meta); return m; }
      if (path === "/api/overview") return overview(p);
      const t = path.match(/^\/api\/trade\/([a-z]+)$/);
      if (t) return tradeAnalysis(t[1], p);
      if (path === "/api/tariff/korea") return koreaTariff(p);
      if (path === "/api/tariff/korea/simulate") return koreaSimulate(body || {});
      if (path === "/api/tariff/foreign") return foreignTariff(p);
      if (path === "/api/tariff/foreign/benefit") return foreignBenefit(body || {});
      throw new HttpError(404, "Not Found");
    }

    return { request, calc: C };
  }

  const api = { create, calc: null, HttpError };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.KTEngine = api;
})(typeof self !== "undefined" ? self : this);
