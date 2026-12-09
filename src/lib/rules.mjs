export const DAY_MS = 86400000;
export const HOUR_MS = 3600000;

export const DIVISION = [
  { wbs: "01-03-02-04-005-002", part: "1号机组—锅炉专业—锅炉本体—受热面—水冷壁—第2段", short: "1号机组锅炉本体 · 水冷壁第2段", unit: "1号机组", sec: "B", batch: "检验批 03", batchNo: "03", eval: "01-03-02-04-005-002-03", arch: "C-03-0215", vol: "C-03", contract: "B2-C-007", item: "水冷壁焊口", status: "有效" },
  { wbs: "01-07-01-01-002-004", part: "1号机组—冷却塔—环基", short: "冷却塔环基", unit: "1号机组", sec: "B", batch: "检验批 02", batchNo: "02", eval: "01-07-01-01-002-004-02", arch: "", vol: "", contract: "", item: "环基钢筋", status: "有效" },
  { wbs: "01-03-02-04-006-001", part: "1号机组—锅炉专业—锅炉本体—省煤器", short: "1号炉 省煤器管排", unit: "1号机组", sec: "B", batch: "检验批 06", batchNo: "06", eval: "01-03-02-04-006-001-06", arch: "C-03-0216", vol: "C-03", contract: "B2-C-007", item: "省煤器焊口", status: "有效" },
  { wbs: "01-03-02-04-007-001", part: "1号机组—锅炉专业—锅炉本体—低过", short: "1号炉 低过管排", unit: "1号机组", sec: "B", batch: "检验批 07", batchNo: "07", eval: "01-03-02-04-007-001-07", arch: "", vol: "C-03", contract: "", item: "低过焊口", status: "有效" },
  { wbs: "02-01-01-01-001-001", part: "2号机组—土建—主厂房—基础", short: "2号机组主厂房基础", unit: "2号机组", sec: "A", batch: "检验批 01", batchNo: "01", eval: "02-01-01-01-001-001-01", arch: "C-01-0101", vol: "C-01", contract: "A1-C-001", item: "基础钢筋", status: "有效" },
  { wbs: "01-03-02-04-005-001", part: "1号机组—锅炉专业—锅炉本体—受热面—水冷壁—第1段", short: "水冷壁第1段", unit: "1号机组", sec: "B", batch: "检验批 01", batchNo: "01", eval: "", arch: "", vol: "", contract: "", item: "已停用", status: "停用" },
  { wbs: "01-03-02-04-099-001", part: "1号机组—锅炉专业—水冷壁旧段", short: "水冷壁旧段", unit: "1号机组", sec: "B", batch: "", batchNo: "", eval: "", arch: "", vol: "", contract: "", item: "旧码", status: "旧码", next: "01-03-02-04-005-002" },
];

const WBS_RE = /^\d{2}-\d{2}-\d{2}-\d{2}-\d{3}-\d{3}$/;

export function codeRow(wbs) {
  return DIVISION.find((row) => row.wbs === String(wbs || "").trim()) || null;
}

export function knownWbs(wbs) {
  const row = codeRow(wbs);
  return !!(row && row.status !== "停用" && row.status !== "旧码");
}

export function codeProblem(wbs) {
  const row = codeRow(wbs);
  const code = String(wbs || "").trim();
  if (!code || !row) return "";
  if (row.status === "停用") return `部位 ${code} 已停用，不能再用来新建或办理。请改用有效编码。`;
  if (row.status === "旧码") return `部位 ${code} 是旧码，现用 ${row.next}。按旧码仍能查到历史单据。`;
  return "";
}

export function beijingParts(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n)) return null;
  const d = new Date(n + 8 * HOUR_MS);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
  };
}

export function formatBeijing(ms) {
  const p = beijingParts(ms);
  if (!p) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${p.year}年${p.month}月${p.day}日 ${pad(p.hour)}:${pad(p.minute)}`;
}

export function parseMonth(value) {
  const t = String(value ?? "").trim();
  let m = t.match(/^(\d{4})年(\d{1,2})月$/);
  if (!m) m = t.match(/^(\d{4})-(\d{1,2})$/);
  if (m) {
    const year = +m[1];
    const month = +m[2];
    if (year < 1900 || year > 2999 || month < 1 || month > 12) return null;
    return {
      text: `${year}年${month}月`,
      period: `${year}-${String(month).padStart(2, "0")}`,
      year,
      month,
      pending: false,
    };
  }
  m = t.match(/^(\d{1,2})月$/);
  if (m) {
    const month = +m[1];
    if (month < 1 || month > 12) return null;
    return { text: `${month}月`, period: "", year: null, month, pending: true };
  }
  return null;
}

export function fmtMonth(value) {
  const parsed = parseMonth(value);
  return parsed && !parsed.pending ? parsed.text : "";
}

export function sameMonth(a, b) {
  const pa = typeof a === "object" && a && "year" in a ? a : parseMonth(a);
  const pb = typeof b === "object" && b && "year" in b ? b : parseMonth(b);
  if (!pa || !pb || pa.pending || pb.pending || pa.year == null || pb.year == null) return false;
  return pa.year === pb.year && pa.month === pb.month;
}

function pad(n) {
  return String(n).padStart(2, "0");
}

export function parseCover(value) {
  const t = String(value ?? "").trim();
  let m = t.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日\s*(\d{1,2}):(\d{2})$/);
  if (!m) m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const year = +m[1];
  const month = +m[2];
  const day = +m[3];
  const hour = +m[4];
  const minute = +m[5];
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  const ms = Date.parse(`${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:00+08:00`);
  if (!Number.isFinite(ms)) return null;
  const back = beijingParts(ms);
  if (!back || back.year !== year || back.month !== month || back.day !== day || back.hour !== hour || back.minute !== minute) return null;
  return ms;
}

export function formatCover(ms) {
  return formatBeijing(ms);
}

export function coverError(cover, clock) {
  const ms = typeof cover === "number" ? cover : parseCover(cover);
  if (ms == null) return "计划覆盖时间请写成 2026年12月9日 09:00。至少要提前 24 小时。";
  const gap = ms - Number(clock);
  if (gap < 24 * HOUR_MS) {
    if (gap <= 0) return "计划覆盖时间已经到了或已经过了，请改到至少 24 小时以后。";
    const hours = Math.round((gap / HOUR_MS) * 10) / 10;
    return `覆盖时间只比现在晚 ${hours} 小时，至少要提前 24 小时才能报验。请把计划覆盖时间改晚。`;
  }
  return "";
}

export function dueStatus(clock, due) {
  if (due == null || !Number.isFinite(+due) || !Number.isFinite(+clock)) return "";
  if (+due < Date.parse("2024-01-01T00:00:00+08:00")) return "";
  if (+clock < +due) return "未到截止";
  if (+clock === +due) return "刚好截止";
  return "已超期";
}

export function deadlineMs(c) {
  if (!c || c.p !== "P-15" || !c.dispatchAt || c.f?.sev === "重大") return null;
  const days = { 一般: 3, 较大: 7 }[c.f?.sev];
  return days ? Number(c.dispatchAt) + days * DAY_MS : null;
}

function bareCover(value) {
  const m = String(value ?? "").trim().match(/^(\d{1,2})月(\d{1,2})日\s*(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  return { month: +m[1], day: +m[2], hour: +m[3], minute: m[4] };
}

export function repairCase(c, clockKind = "drill") {
  if (!c || typeof c !== "object") return false;
  let changed = false;
  if (!c.timeSource) {
    c.timeSource = clockKind === "real" ? "北京时间" : "演练时钟";
    changed = true;
  }
  c.f = c.f || {};
  if (c.f.month && !c.f.monthCheck) {
    const parsed = parseMonth(c.f.month);
    if (parsed && !parsed.pending) {
      c.f.monthRaw = c.f.monthRaw || String(c.f.month);
      c.f.month = parsed.text;
      c.f.period = parsed.period;
      c.f.monthCheck = "ok";
      c.f.monthSource = "原记录已有年份";
      changed = true;
    } else if (parsed && parsed.pending) {
      const bj = beijingParts(Number(c.created));
      c.f.monthRaw = parsed.text;
      if (bj && bj.month === parsed.month) {
        c.f.month = `${bj.year}年${parsed.month}月`;
        c.f.period = `${bj.year}-${pad(parsed.month)}`;
        c.f.monthCheck = "ok";
        c.f.monthSource = "创建时间的北京月份与所写月份相同，补上年份";
      } else {
        c.f.monthCheck = "待核对";
        c.f.period = "";
        c.f.monthSource = "只写了月份，创建时间对不上，没有补年份";
      }
      changed = true;
    }
  }
  if (c.p === "P-15" && !c.dispatchAt) {
    const sent = (c.log || []).find((entry) => entry && !entry.sys && entry.s === 1 && !/退回|不合格/.test(String(entry.act || "")));
    if (sent && Number.isFinite(+sent.t)) {
      c.dispatchAt = +sent.t;
      c.dispatchSource = "按派单记录补上起算时间";
      changed = true;
    }
  }
  if (c.p === "P-09" && c.f.cover && c.f.coverAt == null && c.f.coverCheck !== "待核对") {
    const parsed = parseCover(c.f.cover);
    if (parsed != null) {
      c.f.coverRaw = c.f.coverRaw || String(c.f.cover);
      c.f.cover = formatCover(parsed);
      c.f.coverAt = parsed;
      c.f.coverCheck = "ok";
      changed = true;
    } else {
      const bare = bareCover(c.f.cover);
      const bj = beijingParts(Number(c.created));
      if (bare && bj && bj.month === bare.month) {
        const text = `${bj.year}年${bare.month}月${bare.day}日 ${pad(bare.hour)}:${bare.minute}`;
        const ms = parseCover(text);
        c.f.coverRaw = String(c.f.cover);
        if (ms == null) c.f.coverCheck = "待核对";
        else {
          c.f.cover = text;
          c.f.coverAt = ms;
          c.f.coverCheck = "ok";
          c.f.coverSource = "创建时间的北京月份与所写月份相同，补上年份";
        }
      } else if (bare) {
        c.f.coverRaw = String(c.f.cover);
        c.f.coverCheck = "待核对";
        c.f.coverSource = "覆盖时间没有年份，创建时间对不上，没有补";
      }
      changed = true;
    }
  }
  return changed;
}

export function devPct(decl, meas) {
  const a = +decl;
  const b = +meas;
  if (!(a > 0) || meas === "" || meas == null || decl === "" || decl == null) return null;
  return Math.abs(b - a) / a * 100;
}

export function devShown(decl, meas) {
  const d = devPct(decl, meas);
  if (d == null) return null;
  return Math.round(d * 10) / 10;
}

export function devWord(decl, meas) {
  const shown = devShown(decl, meas);
  if (shown == null) return "";
  const text = shown.toFixed(1);
  if (shown > 3) return `偏差 ${text}% 超过 3%`;
  if (shown === 3) return `偏差 ${text}% 等于 3%，不超过`;
  return `偏差 ${text}% 不超过 3%`;
}

export function devError(decl, meas) {
  const shown = devShown(decl, meas);
  if (shown == null) return "请填写申报工程量和实测工程量。";
  if (shown > 3) return `${devWord(decl, meas)}，只能退回。`;
  return "";
}

export function normalizeAuth(raw) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const limitWan = Number(src.limitWan);
  const kind = src.kind === "批准" ? "批准" : "演示";
  const basis = String(src.basis || "").slice(0, 500)
    || (kind === "批准" ? "" : "没有批准文件。2000 万元只作演示口径，不是正式授权。");
  const log = Array.isArray(src.log) ? src.log.slice(-30) : [];
  return {
    limitWan: Number.isFinite(limitWan) && limitWan > 0 ? limitWan : 2000,
    kind,
    basis,
    log,
  };
}

export function limitDecision(amount, auth) {
  const cfg = normalizeAuth(auth);
  const name = cfg.kind === "批准" ? "授权限额" : "演示授权限额";
  const n = Number(amount);
  if (!Number.isFinite(n)) return { over: false, text: `金额还没填，不能和${name}比较。` };
  if (n > cfg.limitWan) return { over: true, text: `金额 ${n} 万元超过${name} ${cfg.limitWan} 万元` };
  if (n === cfg.limitWan) return { over: false, text: `金额 ${n} 万元等于${name} ${cfg.limitWan} 万元，不超过` };
  return { over: false, text: `金额 ${n} 万元不超过${name} ${cfg.limitWan} 万元` };
}

function names(list) {
  return list.map((item) => item.id).join("、");
}

function usableMonth(c) {
  if (!c?.f || c.f.monthCheck === "待核对") return false;
  const parsed = parseMonth(c.f.month);
  return !!(parsed && !parsed.pending);
}

function monthNumber(c) {
  if (c?.f?.monthCheck === "待核对") {
    const parsed = parseMonth(c.f.monthRaw || c.f.month);
    return parsed ? parsed.month : null;
  }
  const parsed = parseMonth(c?.f?.month);
  return parsed ? parsed.month : null;
}

export function scopeCodes(scope) {
  return String(scope || "").split(/[、,，]/).map((s) => s.trim()).filter(Boolean);
}

function closedOk(c) {
  return !!(c && c.cur === -1 && c.f?.voided !== "1");
}

function archiveTied(doc, scope, inspections) {
  const wbs = String(doc?.f?.wbs || "").trim();
  const ids = String(doc?.f?.acceptNo || "").split("、").map((s) => s.trim()).filter(Boolean);
  if (!wbs && !ids.length) return false;
  if (wbs && wbs === scope) return true;
  return (inspections || []).some((item) => ids.includes(item.id));
}

function progressCovers(doc, scope, cases) {
  if (String(doc?.f?.wbs || "").trim() === scope) return true;
  const ids = String(doc?.f?.acceptNo || "").split("、").map((s) => s.trim()).filter(Boolean);
  return ids.some((id) => {
    const hit = (cases || []).find((item) => item.id === id);
    return hit && String(hit.f?.wbs || "") === scope;
  });
}

function pickScope(list, scope, covers) {
  return {
    ok: list.filter((item) => closedOk(item) && covers(item, scope)),
    open: list.filter((item) => item.f?.voided !== "1" && item.cur >= 0 && covers(item, scope)),
    voided: list.filter((item) => item.cur === -1 && item.f?.voided === "1" && covers(item, scope)),
    other: list.filter((item) => closedOk(item) && !covers(item, scope)),
  };
}

export function meterBundle(c, cases) {
  const empty = { error: "", progress: [], accept: [], archive: [], safety: [], pending: [] };
  const month = c?.f?.month || "";
  const parsed = parseMonth(month);
  if (!parsed || parsed.pending || c?.f?.monthCheck === "待核对") {
    return { ...empty, error: `计量月份「${month || "空"}」缺年份，待核对。请写成 2026-12 后再申报。缺年份的记录不能当作计量凭证。` };
  }
  const scopes = scopeCodes(c?.f?.scope);
  if (!scopes.length || scopes.some((item) => !WBS_RE.test(item))) {
    return { ...empty, error: "计量部位要写成六段数字，例如 01-03-02-04-005-002。多个部位用顿号分开。" };
  }
  const unknown = scopes.filter((item) => !knownWbs(item));
  if (unknown.length) {
    return { ...empty, error: `部位 ${unknown.join("、")} 不在验评划分里。请改成划分表中的编码后再申报。` };
  }
  const sec = c.f?.sec || "B";
  const rest = (cases || []).filter((item) => item && item.id !== c.id && item.f?.sec === sec);
  const pending = rest.filter((item) => item.f?.monthCheck === "待核对" && monthNumber(item) === parsed.month);
  const monthOf = (item) => usableMonth(item) && sameMonth(item.f.month, month);
  const errors = [];
  let progress = [];
  let accept = [];
  let archive = [];
  for (const scope of scopes) {
    const progAll = rest.filter((item) => item.p === "P-14" && monthOf(item));
    const prog = pickScope(progAll, scope, (item, code) => progressCovers(item, code, cases));
    if (!(prog.ok.length && !prog.open.length)) {
      const pendingProg = pending.filter((item) => item.p === "P-14");
      if (pendingProg.length && !prog.ok.length) errors.push(`${names(pendingProg)} 只写了月份、缺年份，待核对，不能当作形象进度凭证。请补上年份。`);
      else if (prog.voided.length && !prog.ok.length) errors.push(`${month}部位 ${scope} 的形象进度 ${names(prog.voided)} 已作废，请到形象进度重新办结。`);
      else if (prog.open.length) errors.push(`${month}部位 ${scope} 的形象进度 ${names(prog.open)} 已退回或还没办结，请到形象进度办完再申报。`);
      else if (prog.other.length) errors.push(`${month}已确认的形象进度没有部位 ${scope}。请到形象进度按这个部位重新确认。`);
      else errors.push(`${month}部位 ${scope} 还没有业主确认的形象进度，不能申报计量。`);
    } else progress = progress.concat(prog.ok);

    const accAll = rest.filter((item) => item.p === "P-09" && monthOf(item));
    const acc = pickScope(accAll, scope, (item, code) => String(item.f?.wbs || "") === code);
    if (!(acc.ok.length && !acc.open.length)) {
      const pendingAcc = pending.filter((item) => item.p === "P-09");
      if (pendingAcc.length && !acc.ok.length) errors.push(`${names(pendingAcc)} 只写了月份、缺年份，待核对，不能当作验收凭证。请补上年份。`);
      else if (acc.voided.length && !acc.ok.length) errors.push(`${month}部位 ${scope} 的隐蔽验收 ${names(acc.voided)} 已作废，请到隐蔽验收重新办结。`);
      else if (acc.open.length) errors.push(`${month}部位 ${scope} 的隐蔽验收 ${names(acc.open)} 已退回或还没办结，请到隐蔽验收办完再申报。`);
      else if (acc.other.length) errors.push(`${month}已办结的隐蔽验收部位和本次计量 ${scope} 对不上，请到隐蔽验收按这个部位办结。`);
      else errors.push(`${month}部位 ${scope} 还没有办结的隐蔽验收，请到隐蔽验收办完再申报计量。`);
    } else accept = accept.concat(acc.ok);

    const arcAll = rest.filter((item) => item.p === "P-21" && monthOf(item));
    const arc = pickScope(arcAll, scope, (item, code) => archiveTied(item, code, acc.ok));
    if (!(arc.ok.length && !arc.open.length)) {
      const pendingArc = pending.filter((item) => item.p === "P-21");
      if (pendingArc.length && !arc.ok.length) errors.push(`${names(pendingArc)} 只写了月份、缺年份，待核对，不能当作归档凭证。请补上年份。`);
      else if (arc.voided.length && !arc.ok.length) errors.push(`${month}部位 ${scope} 的过程文件 ${names(arc.voided)} 已作废，请到过程文件归档重新办结。`);
      else if (arc.open.length) errors.push(`${month}部位 ${scope} 的过程文件 ${names(arc.open)} 已退回或还没办结，请到过程文件归档办完再申报。`);
      else if (arc.other.length) errors.push(`${month}已归档的文件和本次计量 ${scope} 对不上，请到过程文件归档按这个部位办结。`);
      else errors.push(`${month}部位 ${scope} 还没有办结的过程文件归档，请到过程文件归档办完再申报计量。`);
    } else archive = archive.concat(arc.ok);
  }

  const qi = rest.filter((item) => item.p === "P-15" && item.cur >= 0 && item.f?.voided !== "1");
  if (qi.length) errors.push(`还有未关闭的质量问题 ${names(qi)}，请到质量问题办结后再申报。`);

  const safetyAll = rest.filter((item) => item.p === "P-16" && item.f?.voided !== "1");
  const safetyPending = safetyAll.filter((item) => item.f?.monthCheck === "待核对" && monthNumber(item) === parsed.month);
  const safetyMonth = safetyAll.filter((item) => usableMonth(item) && sameMonth(item.f.month, month));
  const safetyOpen = safetyMonth.filter((item) => item.cur >= 0);
  const safety = safetyMonth.filter((item) => item.cur === -1);
  if (safetyPending.length && !safety.length) errors.push(`安全排查 ${names(safetyPending)} 只写了月份、缺年份，待核对，不能据此判断有没有未销项隐患。`);
  else if (safetyOpen.length) errors.push(`还有未销项的安全隐患 ${names(safetyOpen)}，请到安全隐患排查办结后再申报。`);
  else if (!safety.length) errors.push(`${month}还没有办结的安全隐患排查。不能把没有记录当成无未整改问题。请到安全隐患排查登记并办结。`);

  const uniq = (list) => {
    const seen = new Set();
    return list.filter((item) => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
  };
  return {
    error: errors[0] || "",
    progress: uniq(progress),
    accept: uniq(accept),
    archive: uniq(archive),
    safety: uniq(safety),
    pending,
  };
}

export function explainMeter(c, cases) {
  return meterBundle(c, cases).error || "";
}

export function citedIds(list) {
  return (list || []).map((item) => item.id).join("、");
}

function idList(value) {
  return String(value || "").split("、").map((s) => s.trim()).filter(Boolean);
}

export function affectedByVoid(voucher, cases) {
  const id = voucher?.id;
  if (!id) return [];
  return (cases || []).filter((item) => {
    if (!item || item.id === id || item.f?.voided === "1") return false;
    const ids = [item.f?.acceptNo, item.f?.archiveNo, item.f?.progressNo, item.f?.safetyNo, item.f?.qiNo].flatMap(idList);
    return ids.includes(id);
  });
}

export function duplicatePay(cases, selfId, payNo) {
  const no = String(payNo || "").trim();
  if (!no) return null;
  return (cases || []).find((item) => item && item.id !== selfId && item.p === "P-23" && item.f?.pay === "已支付" && String(item.f?.payNo || "").trim() === no) || null;
}

export function dayStamp(value) {
  const t = String(value || "").trim();
  let m = t.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日$/);
  if (!m) m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const year = +m[1];
  const month = +m[2];
  const day = +m[3];
  const ms = Date.parse(`${year}-${pad(month)}-${pad(day)}T00:00:00+08:00`);
  if (!Number.isFinite(ms)) return null;
  const back = beijingParts(ms);
  if (!back || back.year !== year || back.month !== month || back.day !== day) return null;
  return ms;
}

export function beijingDayStart(ms) {
  const p = beijingParts(ms);
  if (!p) return null;
  return Date.parse(`${p.year}-${pad(p.month)}-${pad(p.day)}T00:00:00+08:00`);
}
