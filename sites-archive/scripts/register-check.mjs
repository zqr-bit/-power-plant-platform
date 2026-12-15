import assert from "node:assert/strict";
import {matchesTask,archiveCSV} from "../app/register-tools.mjs";
const t={id:"T-101",file:"立项报告",stage:"取得开发资格前",final:true,uploader:"王工",reviewers:[{post:"工程部",name:"张工"}],
 version:{name:"=test.pdf",n:2,fields:{number:"JK-123",keywords:["汽轮机"]}},
 versions:[{name:"旧版.pdf"}]};
assert.ok(matchesTask(t,"张工 ＪＫ-123 汽轮机"));
assert.ok(!matchesTask(t,"旧版.pdf"));assert.ok(!matchesTask(t,"T-101"));
const csv=archiveCSV([t,{...t,final:false}]);
assert.equal(csv.split("\r\n").length,2);
assert.ok(csv.includes("'=test.pdf")&&csv.includes("V2")&&!csv.includes("旧版"));
console.log("PASS compound search, current version, safe CSV");
import {suggest} from "../app/document-index.js";
assert.equal(suggest("报告.pdf","2026年2月29日").date,"");
const fields=suggest("监理月报.pdf","2024年2月29日 #2机组");
assert.equal(fields.date,"2024-02-29");assert.match(fields.keywords,/监理月报/);
console.log("PASS document fields");

import {drawingText} from "../app/document-index.js";
import {mimeOf,formats} from "../src/lib/formats.mjs";
assert.equal(suggest("scan.png","El= JK-310").number,"JK-310");
const text=drawingText("0\nTEXT\n1\n图号：JK-268\n0\nATTRIB\n1\n版次 B\n0\nMTEXT\n1\n电气\\P设计单位：测试院\n0\nEOF");
const cad=suggest("test.dxf",text);
assert.deepEqual([cad.drawing,cad.revision,cad.discipline,cad.organization],["JK-268","B","电气","测试院"]);
assert.equal(mimeOf("图纸.DWG"),"image/vnd.dwg");
assert.equal(mimeOf("不支持.exe"),"");
console.log("PASS DXF, OCR fallback,",Object.keys(formats).length,"extensions");

const conflict=suggest("2025-01-01旧底稿.pdf","签发日期：2026-12-01 文件编号 FILE-001，图号 GL-002，版次 B 专业：锅炉 责任单位：中国设计院 日期：2026-12-01")
assert.deepEqual([conflict.date,conflict.number,conflict.drawing,conflict.discipline,conflict.organization],["2026-12-01","FILE-001","GL-002","锅炉","中国设计院"])
