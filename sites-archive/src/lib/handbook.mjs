export const TBD = "待确认";
const F = "流程分册";
const R = "评审分册";
const A = "附件";

function task(partial) {
  return {
    must: "必交",
    reviewMode: "serial",
    reviewRole: "",
    reviewRoles: null,
    receiverRole: "",
    filing: "不归档",
    seal: TBD,
    handTo: "",
    kind: "file",
    occur: "always",
    discipline: "",
    sourceProc: "",
    level: "内部",
    ...partial,
  };
}

function node(partial) {
  return { parallel: "", release: partial.confirmRole ? "必交资料办结，需归档件入卷后由节点责任岗确认" : TBD, confirmRole: "", needs: [], ...partial };
}

export const STAGES = [
  { id: "before", name: "取得开发资格前", page: "流程分册 图4-1，印刷页1-49，PDF第81页" },
  { id: "after", name: "取得开发资格后", page: "流程分册 图4-1，印刷页1-49，PDF第81页" },
  { id: "decision", name: "投资决策", page: "流程分册 图4-1，印刷页1-49，PDF第81页" },
  { id: "execute", name: "投资执行（工程建设）", page: "流程分册 图4-1，印刷页1-49，PDF第81页" },
];

export const PROJECT = { id: "prj-660", name: "火电工程", type: "火电工程" };

const SRC41 = `${F} 图4-1（印刷页1-49）`;
const SRC611 = `${F} 表6-1-1（印刷页1-111）`;
const SRC612 = `${F} 表6-1-2（印刷页1-111至1-112）`;
const SRC613 = `${F} 表6-1-3（印刷页1-113）`;
const SRC71 = `${F} 第七章第一节（印刷页1-150至1-153）、表7-1-2`;

export const NODES = [
  node({ id: "inv-init", stage: "before", name: "立项通过、批准前期费用预算", scope: "project", order: 10, confirmRole: "init_body", tasks: [
    task({ action: "上传立项报告", file: "立项报告", org: "投发部门", post: "投发部门", submitRole: "owner_inv", reviewRole: "init_body", sourceNote: `${SRC41}；${A} 3-3-1 立项报告模板` }),
    task({ action: "上传前期费用预算表", file: "前期费用预算表", org: "投发部门", post: "投发部门", submitRole: "owner_inv", reviewRole: "init_body", sourceNote: `${SRC41}；${A} 3-3-2 前期费用预算表` }),
  ] }),
  node({ id: "inv-co", stage: "before", name: "设立项目公司/合资公司", scope: "project", order: 20, confirmRole: "init_body", tasks: [
    task({ action: "上传合资协议", file: "合资协议", must: "条件适用", org: "投发部门", post: "投发部门", submitRole: "owner_inv", reviewMode: "parallel", reviewRoles: ["risk", "owner_fin"], occur: "when", sourceNote: `${F} 印刷页1-52。洽谈后的合资协议应经风险部、财务部线下审核确认。若涉及其他特殊安排，应加签相关部门。加签不是固定岗，待确认，不挡放行。图4-1（印刷页1-49）方框还写了综合办、人力部，正文审核句没有这两岗审合资协议。人力部待确认，不挡放行。不是每条路径的必经，不挡现场踏勘。本项目要不要设立公司，手册没有写成火电新建必做，待确认` }),
    task({ action: "上传公司章程", file: "公司章程", must: "条件适用", org: "投发部门", post: "投发部门", submitRole: "owner_inv", reviewMode: "parallel", reviewRoles: ["risk", "owner_fin", "gm_office"], occur: "when", sourceNote: `${F} 印刷页1-52。合资的项目公司章程经风险部、财务部、综合办审核确认。图4-1方框写了人力部，正文审核句没有人力部。人力部待确认，不挡放行` }),
  ] }),
  node({ id: "inv-survey", stage: "before", name: "可研报告、土地初勘测绘、接入系统报告", scope: "project", order: 30, confirmRole: "owner_inv", tasks: [
    task({ action: "上传可研报告", file: "可研报告", exempt: true, org: "投发部门", post: "投发部门", submitRole: "owner_inv", sourceNote: `${SRC41}。投发部门委托第三方出具` }),
    task({ action: "上传土地初勘测绘", file: "土地初勘测绘", exempt: true, org: "投发部门", post: "投发部门", submitRole: "owner_inv", sourceNote: `${SRC41}。投发部门委托第三方出具` }),
    task({ action: "上传接入系统报告", file: "接入系统报告", exempt: true, org: "投发部门", post: "投发部门", submitRole: "owner_inv", sourceNote: `${SRC41}。投发部门委托第三方出具` }),
  ] }),
  node({ id: "inv-support", stage: "before", name: "各政府部门出具支持意见", scope: "project", order: 40, confirmRole: "owner_inv", tasks: [
    task({ action: "上传政府部门支持性意见", file: "政府部门支持性意见", exempt: true, org: "投发部门", post: "投发部门", submitRole: "owner_inv", sourceNote: SRC41 }),
  ] }),
  node({ id: "inv-land", stage: "before", name: "土地储备", scope: "project", order: 50, confirmRole: "risk", tasks: [
    task({ action: "上传土地储备协议", file: "土地储备协议", org: "投发部门", post: "投发部门", submitRole: "owner_inv", reviewRole: "risk", sourceNote: `${SRC41}。投发部门发起，风险部协助场址合规性尽调及协议签署` }),
  ] }),
  node({ id: "inv-walk", stage: "after", name: "现场踏勘", scope: "project", order: 60, confirmRole: "owner_eng", tasks: [
    task({ action: "上传现场踏勘记录", file: "现场踏勘记录", exempt: true, org: "工程部", post: "工程部", submitRole: "owner_eng", sourceNote: `${SRC41}；${SRC613} 工程部负责完成现场踏勘。图上没有第二审核岗位，按免审，节点由工程部确认` }),
  ] }),
  node({ id: "inv-pmo", stage: "after", name: "成立项目部、项目管理费预算审批", scope: "project", order: 70, confirmRole: "gm", tasks: [
    task({ action: "上传项目部成立及项目管理费预算", file: "项目部成立及项目管理费预算", org: "工程部", post: "工程部", submitRole: "owner_eng", reviewMode: "serial", reviewRoles: ["hr", "kean", "owner_inv", "owner_fin", "gm_office", "risk", "owner_leader", "gm"], sourceNote: `${F} 印刷页1-116。工程部发起，人力部、科安部、投发部门、财务部、综合办、风险部及分管领导审核，总经理批准。${A} 6-2-1` }),
  ] }),
  node({ id: "inv-bid", stage: "after", name: "初设招采、签订合同、编制初设文件", scope: "project", order: 80, confirmRole: "kean", tasks: [
    task({ action: "上传初设文件", file: "初设文件", org: "工程部", post: "工程部", submitRole: "owner_eng", reviewRole: "kean", sourceNote: SRC41 }),
    task({ action: "上传初设合同", file: "初设合同", org: "采购部", post: "采购部", submitRole: "purchase", reviewRole: "kean", sourceNote: `${SRC41}。工程部、采购部` }),
  ] }),
  node({ id: "inv-review", stage: "after", name: "初设审查会、编制初设概算", scope: "project", order: 90, confirmRole: "kean", tasks: [
    task({ action: "上传初设审查纪要和初设概算", file: "初设审查纪要和初设概算", org: "科安部", post: "科安部", submitRole: "kean", reviewMode: "parallel", reviewRoles: ["owner_inv", "owner_eng", "purchase", "owner_fin", "audit"], sourceNote: `${SRC41}。科安部组织，投发部门、工程部、采购部、分公司生产、财务部评审，审计部列席。数科部如需另登记` }),
  ] }),
  node({ id: "inv-lease", stage: "after", name: "土地租赁", scope: "project", order: 100, confirmRole: "risk", tasks: [
    task({ action: "上传土地租赁协议", file: "土地租赁协议", org: "投发部门", post: "投发部门", submitRole: "owner_inv", reviewRole: "risk", sourceNote: `${SRC41}。投发部门发起，风险部协助场址合规性尽调及协议签署` }),
  ] }),
  node({ id: "inv-money", stage: "after", name: "落实资金计划", scope: "project", order: 110, confirmRole: "capital", tasks: [
    task({ action: "上传资金计划", file: "落实资金计划", org: "投发部门", post: "投发部门", submitRole: "owner_inv", reviewMode: "parallel", reviewRoles: ["owner_fin", "capital"], sourceNote: `${SRC41}。投发部门、财务部、资本部` }),
  ] }),
  node({ id: "inv-permit", stage: "after", name: "备案/核准、用地预审与选址意见、接入系统批复", scope: "project", order: 120, confirmRole: "owner_inv", tasks: [
    task({ action: "上传用地预审与选址意见", file: "用地预审与选址意见", exempt: true, org: "投发部门", post: "投发部门", submitRole: "owner_inv", sourceNote: `${SRC41}；${SRC612} 第2条，备注必备` }),
    task({ action: "上传接入系统批复", file: "接入系统批复", exempt: true, org: "投发部门", post: "投发部门", submitRole: "owner_inv", sourceNote: `${SRC41}；${SRC612} 第17条，备注必备` }),
    task({ action: "上传火电项目核准文件", file: "火电项目核准文件", must: TBD, org: "投发部门", post: "投发部门", submitRole: "owner_inv", sourceNote: `${SRC612} 第4条只写项目核准（风电）/备案（光伏）。火电核准文件名称手册没写，以项目批准的清单为准` }),
  ] }),
  node({ id: "inv-decision", stage: "decision", name: "评审", scope: "project", order: 130, confirmRole: "risk", tasks: [
    task({ action: "上传评审报告", file: "评审报告", org: "投发部门", post: "投发部门", submitRole: "owner_inv", reviewRole: "risk", sourceNote: `${SRC41}。投发部门提交评审报告，风险部合规性审查并组织各部门专业审查。${A} 4-9-2 自开发类项目评审报告模板。${R} 使用说明写明侧重光伏、风电，红线、黄线数值不套到火电` }),
  ] }),

  node({ id: "inv-decide", stage: "decision", name: "投资决策", scope: "project", order: 140, confirmRole: "board", needs: ["inv-decision"], tasks: [
    task({ action: "上传投资决策纪要", file: "投资决策纪要", org: "总经理办公会", post: "总办会纪要经办人", submitRole: "board", exempt: true, sourceNote: `${SRC41}。投资决策由总办会作出，其后是投委会、董事会、股东会。评审分册红线、黄线数值不套到火电` }),
  ] }),
  node({ id: "st-pack", stage: "execute", name: "初设具备收口条件", scope: "project", order: 200, confirmRole: "startup_body", needs: ["inv-decision"], tasks: [
    task({ action: "上传初设收口文件", file: "初设收口文件", exempt: true, org: "科安部", post: "科安部", submitRole: "kean", sourceNote: `${SRC611} 第3条。初设具备收口条件，图4-1写科安部` }),
    task({ action: "上传建设规模指标", file: "建设规模指标", org: "投发部门", post: "投发部门", submitRole: "owner_inv", reviewRole: "kean", sourceNote: `${SRC612} 第1条，备注必备` }),
    task({ action: "上传土地勘测定界", file: "土地勘测定界", org: "投发部门", post: "投发部门", submitRole: "owner_inv", reviewRole: "kean", sourceNote: `${SRC612} 第15条，备注必备` }),
    task({ action: "上传防洪评价报告", file: "防洪评价报告", org: "投发部门", post: "投发部门", submitRole: "owner_inv", reviewRole: "kean", sourceNote: `${SRC612} 第22条，备注必备。含水位标高` }),
    task({ action: "上传采购计划", file: "采购计划", org: "采购部", post: "采购部", submitRole: "purchase", reviewRole: "kean", sourceNote: `${SRC611} 第5条；${SRC613} 采购部编制设备及服务类采购进度计划` }),
    task({ action: "回写资金计划凭证", file: "资金计划", org: "财务部", post: "财务部", submitRole: "owner_fin", kind: "voucher", reviewRole: "kean", sourceNote: `${SRC611} 第5条；${SRC613} 财务部审查资金与建设进度匹配。外部凭证只回写` }),
    task({ action: "回写融资计划凭证", file: "融资计划", org: "资本部", post: "资本部", submitRole: "capital", kind: "voucher", reviewRole: "kean", sourceNote: `${SRC611} 第5条；${SRC613} 资本部审查融资资金到位` }),
    task({ action: "上传建设进度计划", file: "建设进度计划", org: "工程部", post: "工程部", submitRole: "owner_eng", reviewRole: "kean", sourceNote: `${SRC611} 第5条；${A} 6-1-1 工程项目一级进度计划` }),
    task({ action: "上传风险问题清单", file: "风险问题清单", org: "风险部", post: "风险部", submitRole: "risk", reviewRole: "kean", sourceNote: `${SRC611} 第6条。闭环方案和责任主体要在清单里` }),
    task({ action: "回写财务模型复评凭证", file: "投资决策财务模型复评", org: "财务部", post: "财务部", submitRole: "owner_fin", kind: "voucher", reviewRole: "kean", sourceNote: `${SRC611} 第7条` }),
    task({ action: "上传火电资源或燃料评估", file: "火电资源或燃料评估", must: TBD, org: "投发部门", post: "投发部门", submitRole: "owner_inv", reviewRole: "kean", sourceNote: `${SRC611} 第2条只写风电微观选址、分布式光伏载荷评估、自发自用比例评估。火电没有对应文件名，以项目批准的清单为准` }),
  ] }),
  node({ id: "st-minutes", stage: "execute", name: "工启会", scope: "project", order: 210, confirmRole: "startup_body", needs: ["st-pack"], tasks: [
    task({ action: "上传工启会议纪要", file: "工启会议纪要", org: "科安部", post: "科安部", submitRole: "kean", reviewMode: "parallel", reviewRoles: ["owner_inv","risk","owner_eng","purchase","market","owner_fin","capital","strategy","project_lead"], receiverRole: "project_lead", sourceNote: "流程分册 1-114 至 1-115。科安部起草，投发及七个边界部门会签，项目负责人复核、签收。项目内签收不替代总经理批准印发及总办会或其授权机构的启动决议。" }),
  ] }),
  node({ id: "st-hand", stage: "execute", name: "划分投发与工程责任界面", scope: "project", order: 220, confirmRole: "startup_body", needs: ["st-minutes"], tasks: [
    task({ action: "提交责任界面交接文件", file: "投发部门与工程部责任界面", org: "投发部门", post: "投发部门", submitRole: "owner_inv", reviewRole: "kean", receiverRole: "owner_eng", handTo: "工程部", sourceNote: `${F} 印刷页1-114。确认工程启动条件，划分投发部门与工程部的责任界面。接收方是工程部` }),
  ] }),
  node({ id: "st-bt", stage: "execute", name: "预交割会", scope: "project", order: 230, confirmRole: "startup_body", tasks: [
    task({ action: "上传预交割纪要", file: "预交割纪要", must: "条件适用", org: "投发部门", post: "投发部门", submitRole: "owner_inv", reviewRole: "kean", occur: "when", sourceNote: `${F} 图4-2（印刷页1-50）、印刷页1-111。BT已开工原则上不召开工启会，责任界面在预交割会明确。本项目类型是火电新建，不是BT则不发生` }),
  ] }),
  node({ id: "ex-deliver", stage: "execute", name: "交割", scope: "project", order: 240, tasks: [
    task({ action: "上传交割文件", file: "交割", must: "条件适用", org: TBD, post: TBD, submitRole: "", occur: "when", sourceNote: `${F} 图4-2（印刷页1-50，PDF第82页）。收购类、BT类、即期交割项目才有交割、交割日审计、纳税评估。本项目类型是火电新建，不发生。主办岗位图上没有写清` }),
  ] }),
  node({ id: "bd-plan", stage: "execute", name: "一级进度计划", scope: "project", order: 300, confirmRole: "kean", tasks: [
    task({ action: "上传一级进度计划", file: "一级进度计划", org: "工程部", post: "工程部", submitRole: "owner_eng", reviewRole: "kean", sourceNote: `${SRC41} 工程部/项目部；${F} 印刷页1-114 工启会制定项目考核进度计划。${A} 6-1-1` }),
  ] }),
  node({ id: "bd-draw", stage: "execute", name: "图纸", scope: "section", parallel: "build", order: 310, release: TBD, confirmRole: "", tasks: [
    task({ action: "上传图纸", file: "图纸", must: "条件适用", org: "设计院", post: "设计院", submitRole: "design", reviewRole: "owner_eng", discipline: "设计", sourceNote: `${SRC41} 有初设和工程建设，没有把施工图写成火电放行条件。文件按项目批准的图纸清单。建设方案设计阶段通常有施工图` }),
  ] }),
  node({ id: "bd-box", stage: "execute", name: "到货开箱", scope: "section", parallel: "build", order: 320, release: TBD, confirmRole: "", tasks: [
    task({ action: "上传到货开箱记录", file: "到货开箱记录", must: "条件适用", org: "采购部", post: "采购部", submitRole: "purchase", reviewRole: "owner_eng", discipline: "采购", sourceNote: "手册已读页没有把到货开箱写成火电放行条件。建设方案采购阶段通常有到货、开箱。以项目批准的采购计划为准" }),
  ] }),
  node({ id: "bd-start", stage: "execute", name: "开工依据", scope: "section", parallel: "build", order: 330, release: TBD, confirmRole: "", tasks: [
    task({ action: "上传开工依据", file: "开工依据", must: "条件适用", org: "施工", post: "施工项目经理", submitRole: "sec_pm", reviewRole: "sup_eng", discipline: "土建", sourceNote: `${SRC41} 有现场开工建设，开工依据的文件名称手册没写。建设方案由施工标段项目经理发起、监理审核。以项目批准的清单为准` }),
  ] }),
  node({ id: "bd-accept", stage: "execute", name: "验收签认", scope: "section", parallel: "build", order: 340, release: TBD, confirmRole: "", tasks: [
    task({ action: "上传验收签认件", file: "验收签认件", must: "条件适用", org: "施工", post: "施工质检", submitRole: "sec_q", reviewMode: "serial", reviewRoles: ["gc_q", "sup_eng"], discipline: "施工", filing: "要归档", sourceProc: "P-09", sourceNote: "手册已读页没有列出火电检验批、隐蔽验收的放行清单。建设方案由施工报验、总包复核、专业监理工程师签认。业务办结后仍待归档。以项目批准的清单为准" }),
  ] }),
  node({ id: "bd-change", stage: "execute", name: "变更", scope: "section", parallel: "build", order: 350, release: TBD, confirmRole: "", tasks: [
    task({ action: "上传变更文件", file: "变更文件", must: "条件适用", org: "施工", post: "施工质检", submitRole: "sec_q", reviewRole: "owner_eng", discipline: "设计", occur: "when", sourceNote: "没有发生变更就不交。手册已读页没有把变更单写成每标段必备。建设方案由施工提出、工程部审核" }),
  ] }),
  node({ id: "bd-fix", stage: "execute", name: "整改", scope: "section", parallel: "build", order: 360, release: TBD, confirmRole: "", tasks: [
    task({ action: "上传整改回复", file: "整改回复", must: "条件适用", org: "施工", post: "施工质检", submitRole: "sec_q", reviewRole: "sup_eng", discipline: "施工", occur: "when", sourceNote: "有整改才交。建设方案由施工回复、监理复查。手册没有写成没有整改也要有一份空单" }),
  ] }),
  node({ id: "bd-stage", stage: "execute", name: "阶段验收", scope: "section", parallel: "build", order: 370, release: TBD, confirmRole: "", tasks: [
    task({ action: "上传阶段验收资料", file: "阶段验收资料", must: "条件适用", org: "总包", post: "总包项目经理", submitRole: "gc_pm", reviewRole: "sup_eng", discipline: "安装", filing: "要归档", sourceNote: "图4-1有安全、质量管理，没有写火电阶段验收的文件名。建设方案由总包申报、监理审核。以项目批准的清单为准" }),
  ] }),
  node({ id:"sup-plan",stage:"execute",name:"监理策划",scope:"project",order:370,confirmRole:"owner_eng",tasks:[
    ...["监理规划","监理实施细则"].map(file=>task({file,action:"提交"+file,org:"监理单位",post:"监理工程师",submitRole:"sup_eng",reviewRoles:["sup_chief","owner_eng"],filing:"要归档",sourceNote:"建设方案 E-01 监理管理。项目流程由监理总监复核，金开工程管理部审核。"}))
  ]}),
  node({id:"sup-report",stage:"execute",name:"监理月报与会议记录",scope:"project",order:380,confirmRole:"owner_eng",tasks:[
    ...["监理月报","监理会议纪要"].map((file,i)=>task({file,action:"提交"+file,org:"监理单位",post:"监理工程师",submitRole:"sup_eng",reviewRole:"sup_chief",receiverRole:"owner_eng",must:i?"条件适用":"必交",occur:i?"when":"always",filing:"要归档",sourceNote:"建设方案 E-01 监理管理。按月或按会议单独报送，工程部签收。"}))
  ]}),
  node({id:"sup-record",stage:"execute",name:"监理记录与指令",scope:"section",order:390,tasks:[
    ...["旁站记录","巡视记录","监理通知单","监理联系单","停工令","复工令"].map(file=>task({file,action:"提交"+file,org:"监理单位",post:"监理工程师",submitRole:"sup_eng",reviewRole:"sup_chief",receiverRole:"owner_eng",must:"条件适用",occur:"when",filing:"要归档",sourceNote:"建设方案 E-02 及监理岗位职责。按标段、事项登记已签发文件，工程部签收。"}))
  ]}),
  ...[
    ["cm-parts","分部试运",["分部试运验收记录","调试缺陷处理及复查清单"]],
    ["cm-ready","整套启动前检查",["批准的启动试运方案","整套启动前质量监督检查结论","启动条件确认记录"]],
    ["cm-grid","整套启动与并网",["整套启动试运记录","并网调度协议及首次并网记录"]],
    ["cm-run","试运行考核",["试运记录","试运考核及中断处理结论"]],
    ["cm-prod","移交生产条件核查",["生产准备及接管条件核查表","并网手续及涉网试验核查记录","未完事项及责任清单"]]
  ].map(([id,name,files],i)=>node({id,name,stage:"execute",scope:"unit",order:360+i*10,confirmRole:"handover_body",
    tasks:files.map(file=>task({file,action:"提交"+file,org:"工程部",post:"工程部",submitRole:"owner_eng",reviewRole:"kean",discipline:"调试",filing:"要归档",sourceNote:SRC71}))})),
  node({ id: "cm-arch", stage: "execute", name: "档案自查", scope: "unit", parallel: "comm", order: 410, confirmRole: "kean", tasks: [
    task({ action: "上传档案自查报告", file: "档案自查报告", org: "工程部", post: "工程部", submitRole: "owner_eng", reviewRole: "kean", filing: "要归档", sourceNote: `${SRC71} 第7条。工程部形成档案自查报告` }),
    task({ action: "上传验收资料清单", file: "验收资料清单", org: "工程部", post: "工程部", submitRole: "owner_eng", reviewRole: "kean", filing: "要归档", sourceProc: "P-48", sourceNote: `${SRC71} 第7条；${A} 7-1-6 验收资料清单` }),
  ] }),
  node({ id: "cm-check", stage: "execute", name: "移交生产验收", scope: "unit", parallel: "comm", order: 420, confirmRole: "handover_body", tasks: [
    task({ action: "上传工程移交生产验收鉴定书", file: "工程移交生产验收鉴定书", org: "科安部", post: "科安部", submitRole: "kean", reviewRole: "handover_body", sourceNote: `${SRC71}。科安部审查鉴定书，提交移交生产决策机构确认。${A} 7-1-5。参与部门：科安部、工程部、投发部门、分公司、战略部、风险部、财务部、综合办、数科部（如涉及）` }),
  ] }),
  node({ id: "cm-sign", stage: "execute", name: "接收签认", scope: "unit", parallel: "comm", order: 430, confirmRole: "branch", tasks: [
    task({ action: "提交移交物资清单", file: "移交物资清单", exempt: true, org: "工程部", post: "工程部", submitRole: "owner_eng", receiverRole: "branch", handTo: "分公司", sourceProc: "P-41", sourceNote: `${F} 表7-1-2 工程部第6条：备品备件、工器具、车辆及办公用品。分公司第5条核查。专用工具在工器具里，对应历史单 P-49` }),
    task({ action: "提交交接事项清单", file: "交接事项清单", exempt: true, org: "工程部", post: "工程部", submitRole: "owner_eng", receiverRole: "branch", handTo: "分公司", sourceProc: "P-47", sourceNote: `${A} 7-1-4 交接事项清单。接收方是分公司，不是提交人` }),
    task({ action: "提交代保管交接证书", file: "设备或系统代保管交接证书", exempt: true, org: "工程部", post: "工程部", submitRole: "owner_eng", receiverRole: "branch", handTo: "分公司", sourceNote: `${F} 印刷页1-150；${A} 7-1-1。签到进入代保管期` }),
    task({ action: "提交代保管消缺联系人名单", file: "代保管消缺联系人名单", exempt: true, org: "工程部", post: "工程部", submitRole: "owner_eng", receiverRole: "branch", handTo: "分公司", sourceNote: `${A} 7-1-2` }),
  ] }),
  node({ id: "cl-settle", stage: "execute", name: "工程结算", scope: "project", order: 500, release: TBD, confirmRole: "", tasks: [
    task({ action: "上传工程结算", file: "工程结算", must: TBD, org: TBD, post: TBD, submitRole: "", sourceNote: `${SRC41} 只写了节点名工程结算。主办部门和放行先后手册已读页没写，以项目批准的结算清单为准` }),
  ] }),
  node({ id: "cl-accept", stage: "execute", name: "竣工验收", scope: "project", order: 510, confirmRole: "owner_eng", tasks: [
    task({ action: "竣工验收", file: "竣工验收资料", must: "必交", filing: "要归档", submitRole: "gc_pm", sourceNote: "用户确定。主办岗位业主工程管理部负责人。总包项目经理报送验收申请和资料，监理总监交预验收意见，业主工程管理部组织验收，项目授权的验收负责人确认正式结论。办结要有正式验收结论、签署记录、整改闭环齐全，验收资料已归档。", closeout: {
      hostPost: "业主工程管理部负责人", hostRole: "owner_eng",
      done: "正式验收结论、签署记录、整改闭环齐全，验收资料已归档",
      steps: [
        { post: "总包项目经理", roleId: "gc_pm", kind: "upload", title: "报送验收申请和资料" },
        { post: "监理总监", roleId: "sup_chief", kind: "upload", title: "交预验收意见" },
        { post: "业主工程管理部负责人", roleId: "owner_eng", kind: "review", title: "组织验收" },
        { post: "项目授权确认人", roleId: "project_lead", kind: "confirm", title: "确认正式结论" },
        { post: "档案人员", roleId: "owner_arch", kind: "filein", title: "验收资料归档" },
      ],
    } }),
  ] }),
  node({ id: "cl-draw", stage: "execute", name: "竣工图", scope: "project", order: 515, confirmRole: "gc_tech", tasks: [
    task({ action: "竣工图", file: "竣工图", must: "必交", submitRole: "design", sourceNote: "用户确定。主办岗位总包项目技术负责人。设计院按合同交竣工图和变更依据，总包汇总报送，监理核验与现场一致，业主工程管理部确认归档版。办结要图纸齐套，变更依据可追溯，确认后的归档版本锁定。", closeout: {
      hostPost: "总包项目技术负责人", hostRole: "gc_tech", lock: true,
      done: "图纸齐套，变更依据可追溯，确认后的归档版本锁定",
      steps: [
        { post: "设计院", roleId: "design", kind: "upload", title: "交竣工图和变更依据" },
        { post: "总包项目技术负责人", roleId: "gc_tech", kind: "upload", title: "汇总报送" },
        { post: "监理", roleId: "sup_eng", kind: "review", title: "核验与现场一致" },
        { post: "项目授权确认人", roleId: "project_lead", kind: "confirm", title: "确认归档版" },
      ],
    } }),
  ] }),
  node({ id: "cl-final", stage: "execute", name: "竣工决算", scope: "project", order: 520, confirmRole: "project_lead", tasks: [
    task({ action: "竣工决算", file: "竣工决算", must: "必交", filing: "要归档", submitRole: "owner_eng", sourceNote: "用户确定。主办岗位业主工程管理部负责人。工程管理部发起收集，收齐正式决算成果、支撑材料和确认依据，项目授权人确认，档案人员接收入卷。办结要能查回正式成果、确认依据、提交人、确认人、归档记录。", closeout: {
      hostPost: "业主工程管理部负责人", hostRole: "owner_eng",
      done: "能查回正式成果、确认依据、提交人、确认人、归档记录",
      steps: [
        { post: "业主工程管理部负责人", roleId: "owner_eng", kind: "upload", title: "发起收集并提交正式成果" },
        { post: "项目授权确认人", roleId: "project_lead", kind: "confirm", title: "项目授权人确认" },
        { post: "档案人员", roleId: "owner_arch", kind: "filein", title: "接收入卷" },
      ],
    } }),
  ] }),
  node({ id: "cl-volume", stage: "execute", name: "案卷目录", scope: "project", order: 525, confirmRole: "gm_office", tasks: [
    task({ action: "案卷目录", file: "案卷目录", must: "必交", submitRole: "gm_office", sourceNote: "用户确定。主办岗位业主综合办公室档案组。档案组发起。各参建单位向总包交目录、移交清单和案卷，总包项目资料负责人统一核对、汇总、报送。档案组指定的项目档案负责人逐项验收并签收。不一致时档案组退回总包，总包补正再报。办结要总目录、移交清单和案卷逐项对应，档号、移交批次、验收人、签收可追溯。", closeout: {
      hostPost: "业主综合办公室档案组", hostRole: "gm_office",
      done: "总目录、移交清单和案卷逐项对应，档号、移交批次、验收人、签收可追溯",
      steps: [
        { post: "业主综合办公室档案组", roleId: "gm_office", kind: "start", title: "发起" },
        { post: "总包项目资料负责人", roleId: "gc_q", kind: "upload", title: "汇总报送" },
        { post: "业主综合办公室档案组", roleId: "gm_office", kind: "sign", title: "逐项验收并签收" },
      ],
    } }),
  ] }),
  node({ id: "cl-line", stage: "execute", name: "外送线路手续", scope: "project", order: 530, confirmRole: "pmo", tasks: [
    task({ action: "上传外送线路手续", file: "外送线路手续", exempt: true, org: "项目部", post: "项目部", submitRole: "pmo", sourceNote: `${SRC41}。项目部` }),
  ] }),
];

export function catalogFromHandbook() {
  return NODES.map((item) => ({
    id: item.id,
    stage: item.stage,
    name: item.name,
    scope: item.scope,
    order: item.order,
    parallel: item.parallel || "",
    release: item.release,
    confirmRole: item.confirmRole || "",
    needs: item.needs || [],
    tasks: item.tasks.map((spec, index) => ({ key: `${item.id}:${index}`, ...spec })),
  }));
}
