// Isolated, time-limited parsing. Never run macros, formulas or external links.
importScripts("/readers/sheet.js");
self.onmessage=({data})=>{
 try {
   const book=XLSX.read(data,{type:"array",sheetRows:500,cellFormula:false,cellHTML:false,bookVBA:false,cellStyles:false});
   const out=[];
   let length=0,count=0;
   for(const name of book.SheetNames.slice(0,20)){
     if(length>=50000)break;
     const sheet=book.Sheets[name];
     if(!sheet)continue;
     count++;out.push(name);
     for(const key of Object.keys(sheet)){
       if(key[0]==="!")continue;
       const cell=sheet[key];
       const val=String(cell.w??cell.v??"").slice(0,2048);
       if(val){out.push(val);length+=val.length+1}
       if(length>=50000)break;
     }
   }
   postMessage({text:out.join("\n").slice(0,50000),count});
 }catch{postMessage({text:"",count:0})}
};
