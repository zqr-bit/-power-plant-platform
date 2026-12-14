import assert from "node:assert/strict";
import {framing,camera} from "../app/flight-layout.mjs";
let frames=0;
for(const [W,H] of [[1366,640],[1920,905],[1930,750],[2560,1080],[3440,1250],[3840,2160],[390,760],[320,550],[844,390],[1536,740],[5120,1330]]){
 for(const zoom of [1,1.25,1.5,1.75,2]){
  const w=W/zoom,h=H/zoom,f=framing(w,h);
  for(let i=0;i<=100;i++){
   const {x,y,scale}=camera(f,w,h,i/100);
   const radius=f.width*36/1672*scale;
   assert(x>radius&&x+radius<w&&y>radius&&y+radius<h);
   frames++;
  }
 }
}
console.log("PASS",frames,"camera positions, 11 screens, 5 zoom levels");
