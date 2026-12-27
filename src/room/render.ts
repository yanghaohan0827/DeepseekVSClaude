import * as T from 'three';

// 以真实相机深度估计邻近表面的遮蔽，弥补小道具、衣褶和墙角接触处的光照。
export function photography(canvas:HTMLCanvasElement, scene:T.Scene,camera:T.PerspectiveCamera, test=false){
  const renderer=new T.WebGLRenderer({canvas,antialias:false,alpha:false,powerPreference:'high-performance',preserveDrawingBuffer:test});
  renderer.shadowMap.type=T.PCFShadowMap;
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.autoUpdate=false;
  const gl=renderer.getContext() as WebGL2RenderingContext;
  const hdr=!!gl.getExtension('EXT_color_buffer_float');
  const canSample=gl.getInternalformatParameter(gl.RENDERBUFFER,hdr?gl.RGBA16F:gl.RGBA8,gl.SAMPLES) as Int32Array;
  const small=matchMedia('(pointer:coarse)').matches;
  const target=new T.WebGLRenderTarget(1,1,{type:hdr?T.HalfFloatType:T.UnsignedByteType,
    depthTexture:new T.DepthTexture(1,1,T.UnsignedIntType),samples:!small&&canSample?.includes(4)?4:0});
  const un={
    image:{value:target.texture},zBuffer:{value:target.depthTexture},
    viewport:{value:new T.Vector2()},focal:{value:1},
    cameraRange:{value:new T.Vector2(camera.near,camera.far)},
    daylight:{value:0}
  };
  const mat=new T.ShaderMaterial({uniforms:un,depthTest:false,depthWrite:false,vertexShader:`
    varying vec2 uv0;
    void main(){uv0=uv; gl_Position=vec4(position.xy,0.,1.);}
  `,fragmentShader:`
    varying vec2 uv0;
    uniform sampler2D image,zBuffer;
    uniform vec2 viewport,cameraRange;
    uniform float focal,daylight;
    float depth(vec2 uv){
      float d=texture2D(zBuffer,uv).x;
      return cameraRange.x*cameraRange.y/(cameraRange.y+d*(cameraRange.x-cameraRange.y));
    }
    vec3 point(vec2 uv){
      float z=depth(uv);
      return vec3((uv-.5)*viewport*z/focal,-z);
    }
    float random(vec2 p){return fract(52.982*fract(dot(p,vec2(.06711056,.00583715))));}
    vec3 closer(vec3 a,vec3 b){return abs(a.z)<abs(b.z)?a:b;}
    float occlusion(vec3 p, float hash){
      vec2 ix=1./viewport;
      vec3 tx=closer(point(uv0+vec2(ix.x,0.))-p,p-point(uv0-vec2(ix.x,0.)));
      vec3 ty=closer(point(uv0+vec2(0.,ix.y))-p,p-point(uv0-vec2(0.,ix.y)));
      vec3 norm=normalize(cross(tx,ty));
      float radius=min(-.055*p.z,.41);
      float screenRadius=focal*radius/-p.z;
      float ang=hash*6.2831853;
      vec2 scan=vec2(cos(ang),sin(ang));float shade=0.;
      const int STEPS=${small?8:18};
      for(int i=0;i<STEPS;i++){
        scan=mat2(-.737369,.67549,-.67549,-.737369)*scan;
        float k=(float(i)+.64)/float(STEPS);
        vec2 loc=uv0+round(scan*(1.75+screenRadius*k*k))*ix;
        vec3 dir=point(loc)-p;float len=length(dir);
        float cosA=max(0.,dot(dir,norm)/max(.0001,len)-.185);
        shade+=cosA*(1.-smoothstep(.08*radius,radius,len));
      }
      return clamp(1.82*shade/float(STEPS),0.,.54);
    }
    vec3 shoulder(vec3 a){
      vec3 h=max(vec3(0.),a-.62);
      return min(a,vec3(.62))+.38*(1.-exp(-h/.38));
    }
    void main(){
      vec3 c=texture2D(image,uv0).rgb;
      float h=random(gl_FragCoord.xy);
      vec3 p=point(uv0);
      float ao=occlusion(p,h);
      c*=1.-ao*vec3(.916,.988,.83);
      vec2 corner=uv0-.5;
      float fade=dot(corner*vec2(1.04,1.12),corner);
      c*=1.-smoothstep(.069,.61,fade)*mix(.65,.38,daylight);
      vec3 shadows=vec3(.009,.006,.022);
      c=max(c,vec3(0.));
      c=pow(c,vec3(1.071,1.084,1.026));
      c+=shadows*max(0.,1.-dot(c,vec3(.39,1.24,.64)));
      c=shoulder(c*mix(vec3(1.106,1.024,.991),vec3(1.02,1.03,1.042),daylight));
      gl_FragColor=vec4(c,1.);
      #include <colorspace_fragment>
      gl_FragColor.rgb+=(h-.5)*.011;
    }
  `});
  const pass=new T.Scene(),ortho=new T.OrthographicCamera(-1,1,1,-1,0,1);
  pass.add(new T.Mesh(new T.PlaneGeometry(2,2),mat));
  let last=-100;
  return {renderer,resize(w:number,h:number){
    w=Math.round(w);h=Math.round(h);
    renderer.setSize(w,h,false);target.setSize(w,h);un.viewport.value.set(w,h);
  },draw(t:number,day:boolean,refresh=false){
    un.focal.value=un.viewport.value.y*.5/Math.tan(camera.fov*Math.PI/360);
    un.daylight.value=Number(day);
    if(refresh||t-last>.09||t<last){renderer.shadowMap.needsUpdate=true;last=t}
    renderer.setRenderTarget(target);renderer.render(scene,camera);
    renderer.setRenderTarget(null);renderer.render(pass,ortho);
  }}
}

