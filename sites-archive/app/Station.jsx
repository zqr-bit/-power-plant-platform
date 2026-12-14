import {plantCloud,projector} from "./plant-cloud.mjs";
import {detailRenderer} from "./hd-surface.mjs";
import {framing,camera} from "./flight-layout.mjs";
import {useEffect,useRef} from "react";

export function PhasePhoto({index}){
 return <span aria-hidden="true" className={"phase-photo phase-"+Math.min(3,index)}><i/></span>;
}


const links=[[729,803,814,725,62],[729,803,927,745,100],[729,803,829,858,53],[729,803,905,669,94],[729,803,688,761,38],[729,803,698,888,57]];
export default function Station(){
 const dust=useRef(null),ref=useRef(null),station=useRef(null),clouds=useRef(null);
 useEffect(()=>{
  const ctx=ref.current.getContext("2d"),media=matchMedia("(prefers-reduced-motion: reduce)");
  if(!ctx)return;
  const mist=clouds.current.getContext("2d"),steam=station.current.getContext("2d");
  if(!mist||!steam)return;
  const root=ref.current.closest(".entry"),orbit=ref.current.parentNode;
  const scene=station.current.parentNode;
  const light=document.createElement("canvas");light.width=light.height=128;
  const l=light.getContext("2d"),g=l.createRadialGradient(64,64,1,64,64,64);
  g.addColorStop(0,"#f0f7ff");g.addColorStop(.4,"#dbeaff88");g.addColorStop(1,"#c1d5ee00");l.fillStyle=g;l.fillRect(0,0,128,128);
  const smooth=x=>{const q=Math.min(1,Math.max(0,x));return q*q*(3-2*q)};
  let id,last=0,elapsed=0,ready=false,finished=false,rate=1,typing=false;
  let frame,wCSS,hCSS,particles=[];
  let gpu,renderer,updateDetail;
  const enhance=()=>{
    if(!ready)return;
    try{
      renderer??=detailRenderer();
      renderer?.render(orbit,planet);
      renderer?.render(scene,bg);
    }catch{/* Keep CSS fallback on low-memory devices. */}
  };
  const resize=()=>{
    clearTimeout(updateDetail);
    updateDetail=setTimeout(enhance,240);
    wCSS=Math.max(1,root.clientWidth);
    hCSS=Math.max(1,Math.min(root.clientHeight,document.documentElement.clientHeight,window.visualViewport?.height||innerHeight));
    frame=framing(wCSS,hCSS);
    Object.assign(orbit.style,{left:frame.left+"px",top:frame.top+"px",width:frame.width+"px"});
    const dpr=window.devicePixelRatio||1;
    const w=Math.min(5120,Math.round(wCSS*dpr)),h=Math.min(2880,Math.round(hCSS*dpr));
    dust.current.width=w;dust.current.height=h;dust.current.style.height=hCSS+"px";
    clouds.current.width=w;clouds.current.height=h;
    clouds.current.style.height=hCSS+"px";
    const width=Math.min(5120,Math.ceil(frame.width*dpr));
    ref.current.width=width;ref.current.height=Math.round(width*941/1672);
    ctx.setTransform(width/1672,0,0,width/1672,0,0);
  };
  resize();
  let seed=56;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  // Cache irregular banks, then project each layer at its own depth.
  const banks=Array.from({length:5},()=>{
    const sprite=document.createElement("canvas");sprite.width=512;sprite.height=320;
    const brush=sprite.getContext("2d");
    for(let i=0;i<135;i++){
      const theta=random()*Math.PI*2,r=Math.sqrt(random()),size=46+random()*124;
      brush.globalAlpha=.08+.21*random();
      brush.drawImage(light,256+Math.cos(theta)*r*161-size/2,160+Math.sin(theta)*r*76-size/2,size,size);
    }
    return sprite;
  });
  const layers=Array.from({length:62},(_,i)=>({x:(random()-.5)*2.9,y:(random()-.5)*1.9,z:2.9-i*.033,size:.49+random()*.78}));
  const stars=Array.from({length:310},()=>({x:random()-.5,y:random()-.5,z:random(),warm:random()<.12}));
  function samplePlant(img){
    const sample=document.createElement("canvas");
    sample.width=836;sample.height=470;
    const c=sample.getContext("2d",{willReadFrequently:true});
    c.drawImage(img,0,0,836,470);
    const pix=c.getImageData(0,0,836,470).data;
    particles=plantCloud(pix,random);
    try{gpu=projector(dust.current,particles)}catch{gpu=null}
  }
  function assemble(t,w,h,cx,cy){
    if(t<3.85||t>=12)return;
    const rect=scene.getBoundingClientRect();
    const r=[rect.left/wCSS,rect.top/hCSS,rect.width/wCSS,rect.height/hCSS];
    if(gpu){gpu.draw(t,cx/w,cy/h,r);return}
    mist.save();
    const p=particles;
    for(let i=0;i<p.length;i+=24){
      const a=Math.max(0,Math.min(1,(t-3.85-p[i+3])/2.28));
      if(!a)continue;
      const q=a*a*a*(10+a*(-15+6*a)),angle=p[i+2]+2.3*q;
      const arc=(.045+.25*p[i+4])*Math.sin(Math.PI*q);
      const x=(r[0]+p[i]*r[2])*w,y=(r[1]+p[i+1]*r[3])*h;
      const u=cx+(x-cx)*q+w*Math.cos(angle)*arc,v=cy+(y-cy)*q+h*Math.sin(angle)*arc;
      const size=(1.3+p[i+6]+p[i+5])*Math.max(1,w/1700);
      mist.globalAlpha=smooth((a-.02)/.46)*(1-smooth((t-8.35-(1-p[i+1])*1.95)/1.7))*(.24+.56*q);
      mist.fillStyle=p[i+5]?"#ffd49b":p[i+6]>.5?"#e2effb":"#89b2d7";
      mist.fillRect(u-size/2,v-size/2,size,size);
    }
    mist.restore();
  }
  function flight(t){
    const aim=smooth((t-1.3)/3.8),cover=smooth((t-3.3)/2.5),reveal=smooth((t-8.05)/3.95);
    const w=mist.canvas.width,h=mist.canvas.height;
    const {x,y,dx,dy,scale}=camera(frame,wCSS,hCSS,aim);
    orbit.style.transform="translate(-50%,-58%) translate("+dx+"px,"+dy+"px) scale("+(1+.59*aim*aim)+")";
    orbit.style.opacity=1-cover;
    scene.style.opacity=.065*smooth((t-6.3)/2)+.935*smooth((t-8.05)/2.4);
    const line=135-180*reveal;
    scene.style.maskImage=t>=12?"":"linear-gradient(transparent "+(line-35)+"%, black "+(line+35)+"%)"+(wCSS<=700?",linear-gradient(transparent,#000 30%)":"");
    dust.current.style.visibility=t<3.85||t>=12?"hidden":"visible";
    root.style.setProperty("--land",cover);
    mist.clearRect(0,0,w,h);
    if(t<1.1||t>=12)return;
    const cx=w*x/wCSS,cy=h*y/hCSS;
    const rush=smooth((t-1.1)/2.95)*(1-smooth((t-4.3)/1.8));
    const distance=.12*t+.078*Math.pow(Math.max(0,t-1.4),2);
    mist.save();
    mist.lineCap="round";
    for(const point of stars){
      const z=1-((point.z+distance)%1);
      if(z<.04)continue;
      const x=point.x*w/z,y=point.y*h/z,tail=.003+(.033/z)*rush;
      mist.globalAlpha=.82*rush*smooth((1-z)*3);
      mist.strokeStyle=point.warm?"#ffe0a3":"#b2ddff";mist.lineWidth=Math.max(.6,w/2200/z);
      mist.beginPath();mist.moveTo(cx+x,cy+y);mist.lineTo(cx+x*(1-tail),cy+y*(1-tail));mist.stroke();
    }
    mist.restore();
    const haze=smooth((t-3)/2.4)*(1-smooth((t-5.1)/3.05));
    if(!haze){assemble(t,w,h,cx,cy);return}
    mist.save();
    mist.fillStyle="rgba(26,49,78,"+haze+")";mist.fillRect(0,0,w,h);
    const travel=2.55*(1-Math.pow(1-Math.min(1,(t-3)/7.4),1.65));
    for(const [i,bank] of layers.entries()){
      const z=bank.z-travel;
      if(z<.16)continue;
      const x=cx+bank.x*w/z,y=cy+bank.y*h/z-h*reveal*.19,r=w*bank.size/z;
      if(x+r/2<0||x-r/2>w||y+.32*r<0||y-.32*r>h)continue;
      mist.globalAlpha=.53*haze*(1-.9*smooth((t-5.3)/1.8))*smooth((z-.16)*3);
      mist.drawImage(banks[i%5],x-r*.5,y-r*.3125,r,r*.625);
    }
    mist.restore();
    assemble(t,w,h,cx,cy);
  }
  function vapor(t){
    steam.clearRect(0,0,1672,941);
    for(const [x,y,r] of [[183,340,95],[383,368,58]]){
      steam.save();steam.beginPath();steam.rect(0,0,510,y);steam.clip();
      for(let i=0;i<54;i++){
        const a=(i/54+t/7)%1,rad=r*(.48+a*.53);
        steam.globalAlpha=.105*(1-a);
        steam.drawImage(light,x+r*(.69*Math.sin(i*13+a*4)-1.35*a)-rad,y-a*r*3-rad,rad*2,rad*2);
      }
      steam.restore();
    }
  }
  function tick(now){
   if(!finished||now-last>=42){
    const dt=last?Math.min(.05,(now-last)/1000):0;
    rate+=((typing ? .36 : 1)-rate)*(1-Math.exp(-dt*4));
    elapsed+=dt*rate;
    last=now;
    if(!finished){
      flight(elapsed);
      if(elapsed>=12){finished=true;orbit.style.visibility="hidden"}
    }
    if(elapsed>8)vapor(elapsed);
    if(finished){id=requestAnimationFrame(tick);return}
    if(elapsed>=5.8){id=requestAnimationFrame(tick);return}
    ctx.clearRect(0,0,1672,941);
    const t=elapsed;
    ctx.globalAlpha=1-smooth((t-2.4)/1.7);
    ctx.shadowBlur=8;ctx.shadowColor="#59bfff";
    links.forEach(([x,y,u,v,h],i)=>{
     const q=(t*.28+i*.443)%1;
     ctx.beginPath();ctx.moveTo(x,y);ctx.quadraticCurveTo((x+u)/2,(y+v)/2-2*h,u,v);
     ctx.strokeStyle="rgba(134,206,255,.34)";ctx.lineWidth=1;ctx.stroke();
     for(let j=0;j<18;j++){
       const z=q-j*.005;
       if(z<0)break;
       ctx.fillStyle="rgba(214,246,255,"+(1-j/18)+")";ctx.beginPath();
       ctx.arc(x+(u-x)*z,y+(v-y)*z-4*h*z*(1-z),2.5-j*.1,0,Math.PI*2);ctx.fill();
     }
    });
    ctx.save();ctx.globalAlpha=.6+.4*smooth(elapsed/.8);ctx.translate(729,803);ctx.shadowColor="#ff9d3e";ctx.shadowBlur=16;
    const r=t%2/2;
    ctx.strokeStyle="rgba(255,175,86,"+(1-r)+")";ctx.lineWidth=2;
    ctx.beginPath();ctx.ellipse(0,0,9+24*r,6+15*r,0,0,Math.PI*2);ctx.stroke();
    ctx.fillStyle="#ff932d";ctx.beginPath();ctx.arc(0,0,7,0,Math.PI*2);ctx.fill();
    ctx.fillStyle="#fff";ctx.beginPath();ctx.arc(0,0,3,0,Math.PI*2);ctx.fill();ctx.restore();
   }
   id=requestAnimationFrame(tick);
  }
  function sync(){
    cancelAnimationFrame(id);last=0;
    typing=!!root.querySelector("input:focus");
    if(media.matches){flight(0);orbit.style.visibility="visible";finished=false;elapsed=0;ctx.clearRect(0,0,1672,941);return}
    if(ready&&!document.hidden)id=requestAnimationFrame(tick);
  }
  window.addEventListener("resize",resize);
  window.visualViewport?.addEventListener("resize",resize);
  const bg=new Image();bg.src="/assets/bijie-dawn.png";
  let disposed=false;
  const planet=new Image();planet.src="/assets/horizon.png";
  Promise.all([bg.decode(),planet.decode()]).then(()=>{if(!disposed){try{samplePlant(bg)}catch{}ready=true;enhance();sync()}}).catch(()=>{});
  const resume=()=>queueMicrotask(()=>{if(!disposed)sync()});
  root.addEventListener("focusin",sync);root.addEventListener("focusout",resume);
  media.addEventListener("change",sync);document.addEventListener("visibilitychange",sync);
  return ()=>{disposed=true;gpu?.dispose();window.removeEventListener("resize",resize);window.visualViewport?.removeEventListener("resize",resize);cancelAnimationFrame(id);root.removeEventListener("focusin",sync);root.removeEventListener("focusout",resume);media.removeEventListener("change",sync);document.removeEventListener("visibilitychange",sync)};
 },[]);
 return <div aria-hidden="true" className="approach">
  <div className="orbit"><canvas className="detail-layer"/><canvas ref={ref} width="1672" height="941"/></div>
  <div className="valley"><canvas className="detail-layer"/><canvas ref={station} width="1672" height="941"/></div>
  <canvas className="cloud-bank" ref={clouds} width="960" height="540"/>
  <canvas className="cloud-bank" ref={dust} width="960" height="540"/>
 </div>;
}
