import { codeRow } from "./rules.mjs";

// 表 3-1 的阶段输出，加上建设方案里写明「不得 / 移交前必须」的条件。
// when 为「发生才有」时，一件都没有不挡放行：原文没有写「没有这件事也算缺」。
export const STAGE_OUTPUTS = [
  { stage: "前期", name: "批复文件", dept: "业主工程部", roles: ["owner_eng"], procs: ["P-44"], when: "始终", source: "表3-1 阶段输出。形成单位见表5-1，业主。谁另外确认，原文没有另写。" },
  { stage: "前期", name: "初设审查纪要", dept: "业主工程部", roles: ["owner_eng"], procs: ["P-45"], when: "始终", source: "表3-1 阶段输出。细目号和确认人原文没有另写。" },
  { stage: "前期", name: "一级网络计划批准版", dept: "业主工程部", roles: ["owner_eng", "owner_leader"], procs: ["P-46"], when: "始终", source: "3.2、表3-2：业主工程管理部编制，业主分管领导批准。计划未批准不得开工。" },
  { stage: "设计", name: "施工图", dept: "设计院", roles: ["design"], procs: ["P-26", "P-27"], when: "始终", source: "表3-1 阶段输出。发放和签收走已有图纸发放。" },
  { stage: "设计", name: "会审记录", dept: "业主工程部", roles: ["owner_spec", "owner_eng"], procs: ["P-04"], when: "始终", source: "表3-1 阶段输出。表4-1 输出是会审纪要。" },
  { stage: "设计", name: "变更单", dept: "参建各方", roles: ["design", "sec_tech", "gc_pm", "sup_eng", "owner_eng"], procs: ["P-05"], when: "发生才有", source: "表3-1 阶段输出。没有写「没发生变更也必须有变更单」。" },
  { stage: "采购", name: "合同", dept: "计划合同部", roles: ["owner_plan"], procs: ["P-28"], when: "始终", source: "表3-1 阶段输出。" },
  { stage: "采购", name: "到货验收记录", dept: "物资部", roles: ["mat_clerk", "owner_mat"], procs: ["P-29"], when: "始终", source: "表3-1 阶段输出。" },
  { stage: "采购", name: "开箱记录", dept: "物资部", roles: ["mat_clerk", "owner_mat"], procs: ["P-18"], when: "始终", source: "表3-1 阶段输出。3.6：限期处理或退货未关闭不得安装，这条在开箱单上执行。" },
  { stage: "土建", name: "检验批", dept: "施工标段", roles: ["sec_q"], procs: ["P-10"], when: "始终", source: "表3-1 阶段输出。" },
  { stage: "土建", name: "隐蔽验收", dept: "施工标段", roles: ["sec_q"], procs: ["P-09"], when: "始终", source: "表3-1 阶段输出。签认后另有一张归档任务，入卷前这一份还不算交齐。" },
  { stage: "土建", name: "分部验收", dept: "总包", roles: ["gc_q"], procs: ["P-11"], when: "始终", source: "表3-1 阶段输出。" },
  { stage: "安装", name: "安装验评", dept: "施工标段", roles: ["sec_q", "gc_q"], procs: ["P-10", "P-11"], when: "始终", source: "表3-1 阶段输出。验评仍用检验批、分项分部，不另开流程。" },
  { stage: "安装", name: "单机试转记录", dept: "调试单位", roles: ["comm"], procs: ["P-42"], when: "始终", source: "表3-1 阶段输出。" },
  { stage: "安装", name: "受电方案与记录", dept: "待确认", roles: [], procs: [], when: "始终", source: "表3-1 安装阶段输出。没有对应事项。" },
  { stage: "安装", name: "酸洗、吹管记录", dept: "待确认", roles: [], procs: [], when: "始终", source: "表3-1 安装阶段输出。没有对应事项。" },
  { stage: "调试", name: "调试报告", dept: "调试单位", roles: ["comm"], procs: ["P-43"], when: "始终", source: "表3-1 阶段输出。" },
  { stage: "调试", name: "试运记录", dept: "总包", roles: ["gc_build", "gc_pm"], procs: ["P-19", "P-32"], when: "始终", source: "表3-1 阶段输出。3.8：异常未处理完毕不得进入下一阶段。" },
  { stage: "移交", name: "验收证书", dept: "总包", roles: ["gc_pm"], procs: ["P-12"], when: "始终", source: "表3-1 阶段输出。移交生产证书和这张验收证书是不是同一份，原文没有写死。" },
  { stage: "移交", name: "档案移交清册", dept: "档案室", roles: ["owner_arch"], procs: ["P-22"], when: "始终", source: "表3-1 阶段输出。表4-1 还写验收意见、移交清册。" },
  { stage: "移交", name: "实体移交清单", dept: "工程部", roles: ["owner_eng"], procs: ["P-47"], when: "始终", source: "3.8：移交前完成实体交接，形成清单，接收单位签认。接收单位岗位原文没有另写。附录A 移交生产归工程部。" },
  { stage: "移交", name: "资料移交清单", dept: "工程部", roles: ["owner_eng"], procs: ["P-48"], when: "始终", source: "3.8 四项交接。和档案移交清册是不是同一份，原文没有写死。" },
  { stage: "移交", name: "备品备件移交清单", dept: "物资部", roles: ["owner_mat", "mat_clerk", "owner_eng"], procs: ["P-41"], when: "始终", source: "3.6 输出物，3.8 要求移交前完成并由接收单位签认。接收单位岗位原文没有另写。" },
  { stage: "移交", name: "专用工具移交清单", dept: "工程部", roles: ["owner_eng"], procs: ["P-49"], when: "始终", source: "3.8 四项交接。形成部门原文没有另写，附录A 移交生产归工程部。" },
];

export const RELEASE_NOTES = [
  "投资手册三份原文不在手头。阶段与阶段之间如果还有别的放行条件，这里标待确认，不另外增加挡板。",
  "表3-1 里前期、设计、采购、土建、安装的时间是重叠的。没有写「上一阶段全部办结才能做下一阶段的事」，所以缺件只挡住本阶段放行，不锁住别的阶段已经写明的单据。",
  "水保是否挡住工程启动，开工批复归前期还是开工，初设审查的细目号，移交生产证书的分类号：原文没有写清。",
  "入卷的四项是完整、准确、系统、规范。移交包的四性是真实、完整、可用、安全。原文没有写成同一套条件。",
  "没有发生变更时，变更单不算缺。原文没有写必须先有一张变更单。",
];

export const ARCHIVE_NODES = [
  { id: "pre", name: "前期与投资决策", stages: ["前期"] },
  { id: "start", name: "工程启动", stages: ["前期"], handTo: "工程部" },
  { id: "build", name: "开工与建设资料", stages: ["设计", "采购", "土建", "安装"] },
  { id: "handover", name: "调试与移交生产", stages: ["调试", "移交"], handTo: "生产接收" },
  { id: "close", name: "结算竣工验收决算和档案关闭", stages: ["移交"] },
];

const DONE = new Set(["已办结", "已入卷"]);

export function archCode(wbs) {
  const row = codeRow(wbs);
  if (!row || row.status === "停用" || row.status === "旧码") return "";
  return String(row.arch || "").trim();
}

function openCase(c) {
  return !!(c && c.cur !== -1 && c.f?.voided !== "1");
}

function lastHuman(c) {
  const list = (c?.log || []).filter((entry) => entry && !entry.sys);
  return list.length ? list[list.length - 1] : null;
}

export function caseFileState(c) {
  if (!c || c.f?.voided === "1") return "";
  if (!openCase(c)) return "已办结";
  const last = lastHuman(c);
  if (last && /退回|不合格/.test(String(last.act || ""))) return "已退回";
  return "在办";
}

function lineOf(c, who) {
  const last = lastHuman(c);
  const back = last && /退回|不合格/.test(String(last.act || ""));
  return {
    state: caseFileState(c),
    id: c.id,
    who: c.holderName || who || "",
    role: c.holderId ? "" : "",
    cur: c.cur,
    part: c.f?.part || c.f?.name || c.f?.drawingNo || "",
    back: back ? String(last.cm || last.act || "") : "",
  };
}

function concealedLines(related, list) {
  if (!related.length) return [{ state: "还没交", id: "", who: "施工标段", cur: null, part: "", back: "" }];
  return related.map((c) => {
    if (openCase(c)) return lineOf(c, "施工标段");
    const arc = list.find((item) => item && item.p === "P-21" && item.f?.acceptNo === c.id && item.f?.voided !== "1");
    if (arc && arc.cur !== -1) {
      return { state: "还没入卷", id: arc.id, who: arc.holderName || "资料员", cur: arc.cur, part: c.f?.part || "", back: "" };
    }
    return { state: arc ? "已入卷" : "已办结", id: c.id, who: "", cur: -1, part: c.f?.part || "", back: "" };
  });
}

export function outputBoard(cases, sec) {
  const list = Array.isArray(cases) ? cases : [];
  return STAGE_OUTPUTS.map((output) => {
    const base = {
      stage: output.stage,
      name: output.name,
      dept: output.dept,
      roles: output.roles,
      procs: output.procs,
      when: output.when,
      source: output.source,
    };
    if (!output.procs.length) {
      return { ...base, lines: [{ state: "还没有对应事项", id: "", who: output.dept, cur: null, part: "", back: "" }] };
    }
    const related = list.filter((c) => c && output.procs.includes(c.p) && c.f?.voided !== "1" && (!sec || !c.f?.sec || c.f.sec === sec));
    if (output.name === "隐蔽验收") return { ...base, lines: concealedLines(related, list) };
    if (!related.length) {
      return { ...base, lines: [{ state: "还没交", id: "", who: output.dept, cur: null, part: "", back: "" }] };
    }
    return { ...base, lines: related.map((c) => lineOf(c, output.dept)) };
  });
}

export function stageRelease(cases) {
  const board = outputBoard(cases);
  const stages = {};
  for (const file of board) {
    const bag = stages[file.stage] || (stages[file.stage] = { ok: true, blockers: [], notes: [] });
    const lines = file.lines || [];
    const absent = lines.length > 0 && lines.every((line) => line.state === "还没交");
    if (file.when === "发生才有" && absent) {
      bag.notes.push(`${file.name}：没有发生时是否仍算缺，原文没有写，不挡放行。`);
      continue;
    }
    for (const line of lines) {
      if (DONE.has(line.state)) continue;
      bag.ok = false;
      bag.blockers.push({
        name: file.name,
        state: line.state,
        id: line.id || "",
        who: line.who || file.dept,
        dept: file.dept,
        part: line.part || "",
        back: line.back || "",
      });
    }
  }
  const list = Array.isArray(cases) ? cases : [];
  const faults = list.filter((c) => c && c.f?.voided !== "1" && (c.p === "P-19" || c.p === "P-32") && c.f?.fault === "有");
  if (faults.length) {
    const bag = stages["调试"] || (stages["调试"] = { ok: true, blockers: [], notes: [] });
    bag.ok = false;
    for (const c of faults) {
      bag.blockers.push({ name: "未处理异常", state: "不能放行", id: c.id, who: c.holderName || "总包", dept: "总包", part: c.f?.part || "", back: "异常未处理完毕的不得进入下一阶段" });
    }
  }
  return { stages, notes: RELEASE_NOTES };
}

export const CHECK_LINE = "归档完整性核对表逐项核对。案卷目录和卷内文件看过程归档，竣工图看竣工图。旁边有在办或还没有，就是未核对。缺项数是这些行，写成 0 也不能送审。不另用五项「已核对」。分类方案和表 3-1 里还没有对应事项的名称另列，不计入缺项数。移交清册是这张单要留下的输出。";

export function archiveGap(cases) {
  const list = Array.isArray(cases) ? cases : [];
  const rows = [];
  const group = (title, proc) => {
    const found = list.filter((c) => c && c.p === proc && c.f?.voided !== "1");
    if (!found.length) {
      rows.push({ group: title, state: "还没有", id: "", step: "" });
      return;
    }
    for (const c of found) {
      rows.push({
        group: title,
        state: c.cur === -1 ? "已入卷" : "在办",
        id: c.id,
        step: c.cur === -1 ? "已办结" : "在办",
      });
    }
  };
  group("过程归档", "P-21");
  group("竣工图", "P-30");
  for (const c of list) {
    if (!c || c.p !== "P-09" || c.cur !== -1 || c.f?.voided === "1") continue;
    const linked = list.some((item) => item && item.p === "P-21" && item.f?.acceptNo === c.id && item.f?.voided !== "1");
    if (!linked) rows.push({ group: "隐蔽工程验收记录", state: "还没有", id: c.id, step: "签认后还没有归档任务" });
  }
  const pending = STAGE_OUTPUTS.filter((output) => !output.procs.length).map((output) => ({
    stage: output.stage,
    name: output.name,
    state: "还没有对应事项",
  }));
  const openRow = (row) => row.state === "在办" || row.state === "还没有";
  const volumes = rows.filter((row) => row.group === "过程归档" || row.group === "隐蔽工程验收记录");
  const drawings = rows.filter((row) => row.group === "竣工图");
  const volumeResult = volumes.some(openRow) ? "未核对" : "已核对";
  const drawingResult = drawings.some(openRow) ? "未核对" : "已核对";
  const items = [
    { name: "分类方案", result: "还没有对应事项", counts: false, rows: [], note: "没有对应事项，不计入缺项数" },
    { name: "案卷目录", result: volumeResult, counts: true, rows: volumes },
    { name: "卷内文件", result: volumeResult, counts: false, rows: volumes, note: "与案卷目录同一批过程归档，不重复计数" },
    { name: "竣工图", result: drawingResult, counts: true, rows: drawings },
    { name: "移交清册", result: "这张单的输出", counts: false, rows: [], note: "留下验收意见、移交清册，不在送审前再选一次已核对" },
  ];
  const n = rows.filter(openRow).length;
  return { n, rows, pending, items, line: CHECK_LINE };
}

export function nodeOfStage(stage) {
  const name = String(stage || "");
  return ARCHIVE_NODES.find((node) => node.stages.some((item) => name.includes(item))) || null;
}
