import {mkdirSync,copyFileSync} from "node:fs";
import {gunzipSync} from "node:zlib";
import {readFileSync,writeFileSync} from "node:fs";
const target=new URL("../public/readers/",import.meta.url);
const asset=name=>new URL("../node_modules/"+name,import.meta.url);
mkdirSync(target,{recursive:true});
for(const [src,dest] of [
 ["tesseract.js/dist/worker.min.js","worker.js"],
 ["tesseract.js-core/tesseract-core-lstm.wasm.js","core.js"],
 ["tesseract.js-core/LICENSE","license-ocr.txt"],
 ["@e965/xlsx/LICENSE","license-sheet.txt"],
 ["@e965/xlsx/dist/xlsx.full.min.js","sheet.js"]
])copyFileSync(asset(src),new URL(dest,target));
for(const lang of ["chi_sim","eng"]){
 const data=asset("@tesseract.js-data/"+lang+"/4.0.0_best_int/"+lang+".traineddata.gz");
 writeFileSync(new URL(lang+".traineddata",target),gunzipSync(readFileSync(data)));
}
