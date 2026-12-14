// Draw both static textures once at display resolution. CSS remains the fallback.
export function detailRenderer(){
 const buffer=document.createElement("canvas");
 const gl=buffer.getContext("webgl2",{alpha:false,antialias:false,depth:false});
 if(!gl)return null;
 const program=gl.createProgram();
 function shader(kind,src){
   const sh=gl.createShader(kind);gl.shaderSource(sh,src);gl.compileShader(sh);
   gl.attachShader(program,sh);gl.deleteShader(sh);
 }
 shader(gl.VERTEX_SHADER,`#version 300 es
 out vec2 uv;
 void main(){
   vec2 p=vec2(gl_VertexID==1?2.:0.,gl_VertexID==2?2.:0.);
   uv=vec2(p.x,1.-p.y);
   gl_Position=vec4(p*2.-1.,0.,1.);
 }`);
 shader(gl.FRAGMENT_SHADER,`#version 300 es
 precision highp float;
 uniform sampler2D imageMap;
 in vec2 uv;
 out vec4 frag;
 void main(){
   vec2 pixel=1./vec2(textureSize(imageMap,0));
   vec2 x=vec2(pixel.x,0.),y=vec2(0.,pixel.y);
   vec3 c=texture(imageMap,uv).rgb;
   vec3 avg=.25*(texture(imageMap,uv+x).rgb+texture(imageMap,uv-x).rgb+
                 texture(imageMap,uv+y).rgb+texture(imageMap,uv-y).rgb);
   vec3 contrast=clamp(.63*(c-avg),vec3(-.043),vec3(.043));
   frag=vec4(c+contrast,1.);
 }`);
 gl.linkProgram(program);
 if(!gl.getProgramParameter(program,gl.LINK_STATUS))return null;
 gl.useProgram(program);
 const tex=gl.createTexture();
 gl.bindTexture(gl.TEXTURE_2D,tex);
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
 gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
 return {
  render(layer,image){
   const target=layer.querySelector(".detail-layer");
   const width=Math.min(4096,Math.round(layer.offsetWidth*(window.devicePixelRatio||1)));
   if(width<=image.naturalWidth){target.width=0;return}
   if(width===target.width||gl.isContextLost())return;
   buffer.width=width;buffer.height=Math.round(width*image.height/image.width);
   gl.viewport(0,0,width,buffer.height);
   gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);
   gl.drawArrays(gl.TRIANGLES,0,3);
   if(gl.getError()!==gl.NO_ERROR)return;
   target.width=width;target.height=buffer.height;
   target.getContext("2d").drawImage(buffer,0,0);
  },
  dispose(){gl.deleteTexture(tex);gl.deleteProgram(program);gl.getExtension("WEBGL_lose_context")?.loseContext()}
 };
}
