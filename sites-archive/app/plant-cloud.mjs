// Geometry is registered to the photo, including when the viewport changes.
export function plantCloud(pixels,rand){
 const points=[];
 for(let y=1;y<469;y++)for(let x=1;x<835;x++){
  const j=(836*y+x)*4;
  const lum=k=>.3*pixels[k]+.6*pixels[k+1]+.1*pixels[k+2];
  const edge=Math.max(Math.abs(lum(j-4)-lum(j+4)),Math.abs(lum(j-3344)-lum(j+3344)));
  const structure=y>150&&((x<233&&y<396)||(x>184&&x<545&&y>228)||(x>303&&x<328));
  const lamp=y>200&&pixels[j]>164&&pixels[j]>pixels[j+2]*1.28;
  const chance=lamp?.76:Math.min(.86,edge/90)*(structure?1:.36)+(structure?.075:.006);
  if(rand()>chance)continue;
  const X=(x+.5)/836,Y=(y+.5)/470;
  const phase=rand()*6.283;
  const delay=(1-Y)*.72+X*.20+rand()*.29+(edge<18&&!lamp?.16:0);
  points.push(X,Y,phase,delay,rand(),lamp?1:0,Math.min(1,edge/55),structure?1:0);
 }
 return new Float32Array(points);
}
export function projector(canvas,data){
 const gl=canvas.getContext("webgl2",{alpha:true,antialias:false,depth:false});
 if(!gl)return null;
 const program=gl.createProgram();
 function shader(type,src){
  const s=gl.createShader(type);gl.shaderSource(s,"#version 300 es\n"+src);gl.compileShader(s);
  if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));
  gl.attachShader(program,s);gl.deleteShader(s);
 }
 shader(gl.VERTEX_SHADER,`
 precision highp float;
 layout(location=0) in vec4 target;
 layout(location=1) in vec4 style;
 uniform vec4 rect;
 uniform vec2 origin;
 uniform vec2 resolution;
 uniform float time;
 out vec4 tint;
 void main(){
  vec2 end=rect.xy+target.xy*rect.zw;
  float age=clamp((time-2.55-target.w)/1.72,0.,1.);
  float q=age*age*age*(10.+age*(-15.+6.*age));
  float angle=target.z+q*2.3;
  vec2 swirl=vec2(cos(angle),sin(angle))*(.045+.25*style.x);
  vec2 pos=mix(origin,end,q)+swirl*sin(3.14159265*q);
  gl_Position=vec4(pos*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);
  float sweep=time-4.64-(1.-target.y)*.83;
  float glint=exp(-sweep*sweep*44.)*style.z;
  float fade=1.-smoothstep(-.04,.68,sweep);
  float power=smoothstep(.02,.48,age)*fade;
  float bright=max(style.y,style.z);
  gl_PointSize=clamp(resolution.x/1700.,.82,3.)*(3.6+2.4*glint+2.*bright+1.9*style.y+2.*sin(q*3.14159));
  vec3 blue=mix(vec3(.31,.55,.79),vec3(.79,.90,1.),style.z);
  float dawn=smoothstep(3.,5.,time);
  blue=mix(blue,vec3(1.,.85,.70),dawn*target.x*(1.-target.y)*.85);
  vec3 base=mix(blue,vec3(1.,.74,.42),style.y*dawn);
  tint=vec4(mix(base,vec3(1.,.94,.81),glint),power*(.38+.42*bright+.2*style.x)*(.4+.6*q)*(.68+.32*style.w));
 }`);
 shader(gl.FRAGMENT_SHADER,`
 precision highp float;
 in vec4 tint;
 out vec4 color;
 void main(){
  vec2 d=gl_PointCoord*2.-1.;
  float r=dot(d,d);
  float a=tint.a*(exp(-11.*r)+.13*exp(-3.*r));
  color=vec4(tint.rgb*a,a);
 }`);
 gl.linkProgram(program);
 if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
 gl.useProgram(program);
 const buf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW);
 for(let i=0;i<2;i++){gl.enableVertexAttribArray(i);gl.vertexAttribPointer(i,4,gl.FLOAT,false,32,i*16)}
 const [rect,origin,resolution,time]=["rect","origin","resolution","time"].map(k=>gl.getUniformLocation(program,k));
 gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
 return {
  draw(t,x,y,r){
   gl.viewport(0,0,canvas.width,canvas.height);gl.clear(gl.COLOR_BUFFER_BIT);
   gl.uniform4f(rect,...r);gl.uniform2f(origin,x,y);gl.uniform2f(resolution,canvas.width,canvas.height);gl.uniform1f(time,t);
   gl.drawArrays(gl.POINTS,0,data.length/8);
  },
  dispose(){gl.deleteBuffer(buf);gl.deleteProgram(program)}
 };
}