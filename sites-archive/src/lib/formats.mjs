const office="application/vnd.openxmlformats-officedocument.";
export const formats={
 pdf:"application/pdf",txt:"text/plain",csv:"text/csv",tsv:"text/tab-separated-values",
 docx:office+"wordprocessingml.document",doc:"application/msword",rtf:"application/rtf",
 xlsx:office+"spreadsheetml.sheet",xls:"application/vnd.ms-excel",xlsm:"application/vnd.ms-excel.sheet.macroenabled.12",
 xlsb:"application/vnd.ms-excel.sheet.binary.macroenabled.12",ods:"application/vnd.oasis.opendocument.spreadsheet",
 pptx:office+"presentationml.presentation",ppt:"application/vnd.ms-powerpoint",odt:"application/vnd.oasis.opendocument.text",
 png:"image/png",jpg:"image/jpeg",jpeg:"image/jpeg",webp:"image/webp",gif:"image/gif",bmp:"image/bmp",tif:"image/tiff",tiff:"image/tiff",
 dxf:"image/vnd.dxf",dwg:"image/vnd.dwg",ifc:"application/x-step",zip:"application/zip","7z":"application/x-7z-compressed",rar:"application/vnd.rar",
 mp4:"video/mp4",mov:"video/quicktime",mp3:"audio/mpeg",wav:"audio/wav"
};
for(const ext of ["ofd","dgn","dwf","dwfx","rvt","rfa","nwd","nwc","skp","stp","step","iges","igs","sat","bak","wps","et","dps","mpp","xer","vsd","vsdx","plt","pc3","sldprt","sldasm","slddrw","dwt"])
 formats[ext]="application/octet-stream";
export const extension=name=>String(name).split(".").pop().toLowerCase();
export const mimeOf=name=>Object.hasOwn(formats,extension(name))?formats[extension(name)]:"";
export const accept=Object.keys(formats).map(k=>"."+k).join(",");
export const inline=mime=>/^(application\/pdf|text\/plain|image\/(png|jpeg|jpg|webp|gif|bmp))$/.test(mime);
export const fieldLabels={keywords:"关键词",number:"文件编号",drawing:"图号",date:"文件日期",organization:"责任单位",discipline:"专业",revision:"图纸版次"};
export const methodLabels={text:"正文",sheet:"工作表",drawing:"图纸文字",ocr:"本地 OCR",aux:"辅助图签",manual:"文件名与人工著录"};
export function cleanFields(fields){
 const trim=(key,n=64)=>String(fields?.[key]??"").trim().slice(0,n);
 return {keywords:[...new Set(trim("keywords",150).split(/[、,，;；\s]+/).filter(Boolean))].slice(0,16),
   number:trim("number"),drawing:trim("drawing"),date:trim("date"),organization:trim("organization"),discipline:trim("discipline"),revision:trim("revision")};
}
