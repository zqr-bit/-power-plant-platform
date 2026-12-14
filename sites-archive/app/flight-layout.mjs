export const siteX=729/1672,siteY=803/941;
export function framing(w,h){
  // Keep the project and the full pulse in the visible viewport at every aspect ratio.
  const width=Math.min(Math.max(w,1.74*h),2.18*h,4.1*w);
  const height=width*941/1672;
  const margin=Math.max(h*.135,24+height*.052);
  const y=Math.min(h-margin,.62*h+(siteY-.58)*height);
  const x=Math.max(w*.36,w*.5-(.5-siteX)*width);
  return {width,height,x,y,left:x+(.5-siteX)*width,top:y-(siteY-.58)*height};
}
export function camera(frame,w,h,aim){
  const x=frame.x+(w*.5-frame.x)*aim;
  const y=frame.y+(h*.67-frame.y)*aim;
  return {x,y,dx:x-frame.x,dy:y-frame.y,scale:1+.38*aim*aim};
}
