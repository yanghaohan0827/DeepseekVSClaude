import * as T from 'three';
import {fitSleeves} from './binding';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {Group,P,group,put,box,cyl,rod,cord,plane,patch,print,ring,vase,oval,pi,tau,sin,cos,dice,lit,glow,v,ease,mix,batch} from './kit';
import {walnut,honey,cedar,cream,brass,ink,novel,handheld,rice,kitty,mug,starPrism,tablet} from './props';

export const people=['Claude','ChatGPT','DeepSeek','Gemini'];
const files=['claude','dragon','deepseek','gemini'];
const seats:P[]=[[-1.531,.162,-.338],[.081,.149,-.311],[1.801,.037,.101],[-2.52,.084,.92]];
export const poses=[
  ['读书','喝茶','犯困','挥手'],
  ['打游戏','伸懒腰','抱猫','打招呼'],
  ['吃米饭','举碗','尝一口','欢呼'],
  ['看星星','写笔记','伸懒腰','比星招呼']
];

type Bones=Record<string,T.Bone>;
function expression(index:number,map:T.Texture){
  const mat=new T.MeshLambertMaterial({map,side:T.DoubleSide});
  const blink={value:0},smile={value:0},open={value:0};
  // 脸部覆盖跟随绑定前的面部坐标，使用贴图鼻梁/眉心纯皮肤区精确采样的真实肤色零色差融合。
  const eyes=[[.144,1.665,.078,.080],[.139,1.594,.076,.074],[.138,1.516,.080,.076],[.130,1.682,.076,.068]][index];
  const mouth=[[.001,1.522],[-.005,1.437],[.006,1.389],[-.010,1.574]][index];
  const skinHex=['#fcdfcd','#fcf0ec','#eed0c8','#f5e6df'][index];
  const eyelid=new T.Color(skinHex);
  const mouthSkin=new T.Color(skinHex);
  mat.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,{blink,smile,openMouth:open,eyeData:{value:new T.Vector4(...eyes)},mouthPos:{value:new T.Vector2(...mouth)},lid:{value:eyelid},mouthSkin:{value:mouthSkin}});
    shader.vertexShader='varying vec3 original; varying vec3 nBind;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\noriginal=position;nBind=normal;');
    shader.fragmentShader=`
      varying vec3 original;varying vec3 nBind;
      uniform float blink,smile,openMouth;
      uniform vec4 eyeData;
      uniform vec2 mouthPos;
      uniform vec3 lid,mouthSkin;
    `+shader.fragmentShader.replace('#include <map_fragment>',`#include <map_fragment>
      if(original.y>1.25 && original.z>0.09 && abs(original.x)<.273 && nBind.z>.2){
        vec2 p=vec2(abs(original.x),original.y);
        vec2 d=(p-eyeData.xy)/eyeData.zw;
        float skinFade=smoothstep(.19,.55,nBind.z);
        vec3 lash=vec3(.22,.12,.14);
        float blush=1.-smoothstep(.023,.088,length((p-eyeData.xy-vec2(.026,-.097))*vec2(1.,1.76)));
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.98,.294,.27),skinFade*blush*(.17+smile*.26));
        if(blink>.01 && abs(d.x)<1.32 && abs(d.y)<1.32){
          float within=1.-smoothstep(.96,1.22,length(d*vec2(.98,1.04)));
          float shut=smoothstep(.04,.48,blink)*within*skinFade;
          float arc=-.06+(.26-smile*.50)*(d.x*d.x-.68);
          float taper=1.-smoothstep(.60,.96,abs(d.x));
          float thick=mix(.036,.092,taper);
          float stroke=(1.-smoothstep(thick*.58,thick*1.25,abs(d.y-arc)))*taper;
          diffuseColor.rgb=mix(diffuseColor.rgb,mix(lid,lash,stroke),shut);
        }
        float openFade=skinFade*smoothstep(.05,.28,openMouth);
        vec2 me=(original.xy-mouthPos)/vec2(.062,.026+openMouth*.014);
        float erase=(1.-smoothstep(.58,1.,length(me)))*openFade;
        diffuseColor.rgb=mix(diffuseColor.rgb,mouthSkin,erase);
        vec2 m=(original.xy-mouthPos)/vec2(.036,.012+openMouth*.016);
        m.y+=m.x*m.x*.18;
        float cov=(1.-smoothstep(.62,1.,length(m)))*openFade;
        diffuseColor.rgb=mix(diffuseColor.rgb,mix(vec3(.96,.52,.56),vec3(.58,.18,.22),smoothstep(-.55,.28,m.y)),cov);
      }`).replace('#include <opaque_fragment>',`
        // 室内柔光保住皮肤和浅色衣料的细节，加一点窗边的蓝色轮廓光。
        float rim=pow(1.-max(dot(normal,normalize(vViewPosition)),0.),3.);
        outgoingLight=outgoingLight*.742+diffuseColor.rgb*.512+vec3(.055,.048,.1)*rim;
        #include <opaque_fragment>
      `);
  };
  return {mat,blink,smile,open}
}
// 柔性双骨骼 IK，目标以角色局部坐标给出；手腕沿前臂方向自然延长。
const qParent=new T.Quaternion(),toWorld=new T.Vector3();
const gripLocal=new T.Vector3(),gripPos=new T.Vector3(),bowlSpot=new T.Vector3(),mouthSpot=new T.Vector3(),tipTarget=new T.Vector3();
const lookMat=new T.Matrix4(),upVec=new T.Vector3(0,1,0);
function pointBone(bone:T.Bone,relative:T.Vector3,dir:T.Vector3){
  bone.parent!.getWorldQuaternion(qParent).invert();
  toWorld.copy(dir).applyQuaternion(qParent).normalize();
  bone.quaternion.setFromUnitVectors(relative.clone().normalize(),toWorld);
}
function reach(body:T.Object3D,b:Bones,k:number,target:P,elbowDepth=.65){
  const id=k>0?'L':'R',upper=b['UpperArm'+id],fore=b['ForeArm'+id],hand=b['Hand'+id];
  const start=upper.getWorldPosition(new T.Vector3()),goal=body.localToWorld(v(...target));
  const u=fore.position.length(),f=hand.position.length(),ray=goal.sub(start),dist=ray.length();
  const d=T.MathUtils.clamp(dist,.105,u+f-.001);ray.normalize();
  const pole=v(.76*k,-elbowDepth,-.454).applyQuaternion(body.quaternion);
  const side=pole.addScaledVector(ray,-pole.dot(ray)).normalize();
  const along=(u*u-f*f+d*d)/(2*d);
  const normal=Math.sqrt(Math.max(0,u*u-along*along));
  const delta=ray.clone().multiplyScalar(along).addScaledVector(side,normal);
  pointBone(upper,fore.position,delta);
  pointBone(fore,hand.position,ray.multiplyScalar(d).sub(delta));
}
export async function resident(scene:T.Scene,i:number,encoded?:string){
  const loader=new GLTFLoader(),gltf=encoded?await loader.parseAsync(Uint8Array.from(atob(encoded),a=>a.charCodeAt(0)).buffer,''):await loader.loadAsync('./models/'+files[i]+'.glb');
  const root=group(scene,...seats[i],[.207,-.037,-.34,.52][i]);
  const b:Bones={};
  let sk:T.SkinnedMesh|undefined;
  gltf.scene.traverse(a=>{if(a instanceof T.SkinnedMesh)sk=a;if(a instanceof T.Bone)b[a.name]=a});
  if(!sk||!b.HandL||!b.HandR)throw Error('模型缺少手部骨骼 '+people[i]);
  const skin:T.SkinnedMesh=sk;fitSleeves(skin,i);
  const map=(skin.material as T.MeshStandardMaterial).map!;
  const face=expression(i,map);skin.material=face.mat;
  skin.frustumCulled=false;skin.castShadow=true;skin.receiveShadow=false;
  root.add(gltf.scene);
  const pieces=[i===0?novel(root):i===1?handheld(root,0,0,0):i===3?starPrism(root):rice(root)];
  if(i===0)pieces.push(mug(root,0,0,0,'#a1ccbb',0,1.14));
  if(i===1)pieces.push(kitty(root,0,0,0,.714));
  if(i===3)pieces.push(tablet(root));
  const sticks=group(root);
  let morsel:T.Mesh|undefined;
  if(i===2){
    rod(sticks,'#743833',.0085,[.004,.015,-.135],[0,.008,.235],.0055,9);
    rod(sticks,'#743833',.0085,[-.004,-.011,-.135],[0,-.008,.235],.0055,9);
  }
  for(const g of [...pieces,sticks])batch(g);
  if(i===2){
    morsel=oval(sticks,cream,.032,.024,.030,0,0,.242,10);
    morsel.scale.set(0,0,0);
  }
  if(i<2)patch(scene,seats[i][0],.698,-.39,1.354,.802,.74);
  else if(i===2){
    patch(scene,1.835,.039,.101,1.82,.973,.6);
    patch(scene,1.8,.04,.117,.817,.505,.75);
  }else{
    patch(scene,seats[3][0],.075,seats[3][2],1.06,.88,.66);
  }
  let action=0,from=0,change=-10;
  const avatar={name:people[i],root,skin,b,face,pieces,
    get pose(){return action},
    set(n:number,t:number){if(n===action)return;from=action;action=n;change=t},
    tick(t:number,attention=0){
      const blend=ease((t-change)/.68),w=[0,1,2,3].map(a=>(action===a?blend:0)+(from===a?1-blend:0));
      const [a,b1,c,d]=w;
      const rest=t*.97+i*1.746,wave=sin(t*6.8),bob=sin(rest*2.26),sway=sin(rest*1.064);
      const breath=.009*bob,look=ease((sin(t*.74+i*1.95)-.38)*2);
      const up=sin(t*3.08+1.54),blinkT=(t+.94*i+1.5)%(4.37+i*.481);
      const sleepy=i===0?c:0,joy=Math.max(attention,Math.min(1,d+(i===2?b1:0)));
      face.blink.value=Math.max(sleepy,ease(1-Math.abs(blinkT-.166)/.104));
      face.smile.value=joy;face.open.value=joy*Math.max(.06,bob*.41+.34);
      const nod=.024*sin(rest*1.8),talk=attention*(.34+.5*sin(t*14)**2);
      face.open.value=Math.max(talk,face.open.value);
      b.Hips.position.y=(i===1?.66:i===3?.72:.68)+breath*(i>=2?.45:1)+(i>=2?d*.016*up:0);
      b.Spine.rotation.set(.03+breath*1.5+.1*sleepy,sway*.026,.028*sway);
      b.Chest.rotation.set(-.032+.018*sin(rest*2.26),0,.013*bob);
      b.Neck.rotation.set(.018,0,0);
      b.Head.rotation.set(.105*a-.098*d+nod+.257*sleepy-.119*attention,
        (.027*sway+(i===0?.33:i===1?-.453:i===3?.24:-.276)*look)*(1-attention)+attention*[-.126,.042,.287,.18][i],
        -.041*sway+.173*sleepy+.094*d*up);
      for(const k of [-1,1]){
        const id=k>0?'L':'R';
        b['Hand'+id].rotation.set(0,0,0);
        if(i<2){
          b['UpLeg'+id].rotation.set(-1.351,.12*k,.043*k);
          b['Leg'+id].rotation.set(.89+.215*sin(t*2.414+k*1.41+i*2.2),0,0);
          b['Foot'+id].rotation.set(.05*up,0,0)
        }else{
          b['UpLeg'+id].rotation.set(.028*k,.073*k,.058*k);b['Leg'+id].rotation.x=.035;
        }
        if(b['Wing'+id]){
          const flap=.21+.083*bob+.287*b1;
          b['Wing'+id].rotation.set(.053,-k*flap,k*(flap*.52+.075))
        }
        if(b['Hair'+id])b['Hair'+id].rotation.set(.015*bob,0,k*.018*sway)
      }
      if(b.Skirt)b.Skirt.rotation.x=i===0?-.578:i===1?-.498:0;
      if(b.TailMid)b.TailMid.rotation.set(.085*bob+(i===3?.22*c:0),.25*sway+(i===3?.14*d:0),.276*sin(rest*2));
      if(b.TailTip)b.TailTip.rotation.z=.351*sin(rest*2+.8);
      if(i===3&&b.TailBase)b.TailBase.rotation.set(.22+.18*c+.08*bob,.22*sway,0);
      const prop=pieces[0],sec=pieces[1];
      const both=(fn:(k:number)=>P)=>{for(const k of [-1,1])reach(root,b,k,fn(k))};
      if(i===0){
        const lift=.133*(1+sin(t*1.53))*.5;
        const y=1.01+breath+.021*sway;
        prop.position.set(0,y-.23*c,.415-.03*c);prop.rotation.set(.58+.34*c+nod,.063*sway,.046*bob);
        prop.visible=a+c>.03;prop.scale.setScalar(ease((a+c)*1.45));
        sec.position.set(.135,1.004+lift,.374);sec.visible=b1>.01;sec.scale.setScalar(1.14*ease(1.32*b1));
        b.Head.rotation.x+=b1*(.128-.82*lift);
        both(k=>[k*(.252*(a+c)+.393*d)+(k>0?.245:-.046)*b1+(k<0?-.061*wave*d:0),
          (y-.055-.205*c)*(a+c)+(1.113+lift)*b1+(k>0?.835:1.349+.042*up)*d,
          (.325-.045*c+.006*bob)*(a+c)+.332*b1+.182*d]);
      }else if(i===1){
        const y=1.006+breath+.018*sin(t*3.416),roll=.095*sin(t*2.64)+.035*sin(t*4.7);
        prop.position.set(.024*sway,y-.03,.425);prop.rotation.set(.66,.118*sway,roll);
        prop.visible=a>.01;prop.scale.setScalar(ease(a*1.43));
        sec.position.set(0,.618+breath,.39);sec.rotation.y=-.165+.065*sway;
        sec.scale.setScalar(.727*ease(c*1.3));sec.visible=c>.01;
        b.Head.rotation.z+=roll*.417*a;b.Head.rotation.x-=.208*b1;
        both(k=>[(.255*k+.024*sway)*a+.289*k*c+(.412+.041*bob)*k*b1+(k>0?.43+.075*wave:-.255)*d,
          (y-.045+.24*k*roll)*a+.95*c+(1.362+.053*up)*b1+(k>0?1.29:.826)*d,
          (.365-.025*k*sway)*a+.335*c+.114*b1+(k>0?.224:.304)*d]);
      }else if(i===3){
        // Gemini：看星星 / 写笔记 / 伸懒腰 / 比星招呼（严格匹配肩高 1.14 / 手高 0.95 / 臂长 ~0.34）
        const y=1.08+breath+.016*bob;
        // 比星招呼时把四角星移至左上肩旁，避免遮挡右手与腰饰
        prop.position.set(.01*a-.24*d,y+.02+.16*d+.028*sin(t*2.4),.38*a+.28*d);
        prop.rotation.set(.16*sin(t*1.9),sin(t*.9)*.55,0);
        prop.visible=a+d>.02;prop.scale.setScalar(ease((a+d)*1.35)*(d>.5?.72:1));
        sec.position.set(0,1.02+breath,.36);
        sec.rotation.set(-.52,.06*sway,.02*bob);
        sec.visible=b1>.02;sec.scale.setScalar(ease(b1*1.4));
        b.Head.rotation.x+=.07*b1-.14*c-.05*d;
        reach(root,b,1,[
          .19*a+.21*b1+.38*c+(.34+.06*wave)*d,
          (y-.04)*a+(1.00+breath)*b1+(1.34+.04*up)*c+(1.34+.04*up)*d,
          .31*a+.31*b1+.12*c+.22*d
        ],mix(1.05,.35,c));
        reach(root,b,-1,[
          -.19*a-.19*b1-.38*c-.24*d,
          (y-.04)*a+(1.02+breath+.03*sin(t*4))*b1+(1.34+.04*up)*c+(1.10+.02*bob)*d,
          .31*a+.32*b1+.12*c+.28*d
        ],mix(1.05,.35,c));
      }else{
        const eat=(.5+.5*sin(t*2.556-.374)),bite=ease((eat-.31)*1.44)*(a+.72*c);
        const y=.86+breath+.045*eat+.175*b1+.045*c;
        prop.position.set(.075,y,.34+.05*b1);prop.rotation.set(.018+.029*bob,.082*sway,-.05);
        prop.visible=d<.988;prop.scale.setScalar(ease((1-d)*1.35));
        sticks.visible=a+c>.005;sticks.scale.setScalar(ease((a+c)*1.25));
        b.Head.rotation.x+=.056*bite+.114*c-.128*b1;
        face.open.value=Math.max(face.open.value,bite*.594);
        // 左手端碗/举碗/欢呼（身前可爱小举手，顺应 A-Pose 不撕裂袖口蕾丝）
        reach(root,b,1,[.245*(a+c)+.204*b1+d*(.318+.036*wave),
          (y+.085)*(a+c)+(y+.122)*b1+(1.145+.048*wave)*d,
          .275*(a+c)+.355*b1+.255*d],mix(.65,.86,d));
        // 右手拿筷子（传入更大的 elbowDepth 让右肘自然下垂，避免外架）
        const hold=a+c;
        reach(root,b,-1,[(-.24+.025*bite)*hold-.204*b1-d*(.318+.036*wave),
          (1.115+.16*bite+.04*c)*hold+(y+.122)*b1+(1.145+.048*wave)*d,
          (.335-.04*bite)*hold+.355*b1+.255*d],mix(mix(.65,1.15,hold),.86,d));
        if(d>.05){
          b.HandL.rotation.set(.12*d,-.10*d,-.08*d);
          b.HandR.rotation.set(.12*d,.10*d,.08*d);
        }else if(hold>.01){
          // 轻柔内扣手腕，让手掌贴合筷子方向
          b.HandR.rotation.set(.15*hold,.22*hold,.28*hold);
        }
        if(sticks.visible){
          root.updateMatrixWorld(true);
          gripLocal.copy(b.HandR.position).normalize().multiplyScalar(.044);
          gripLocal.z+=.018;
          gripPos.copy(gripLocal);
          b.HandR.localToWorld(gripPos);
          root.worldToLocal(gripPos);

          bowlSpot.set(prop.position.x-.015,prop.position.y+.285,prop.position.z+.02);
          mouthSpot.set(.006,.048,.27);
          b.Head.localToWorld(mouthSpot);
          root.worldToLocal(mouthSpot);

          const arc=sin(bite*pi);
          tipTarget.lerpVectors(bowlSpot,mouthSpot,bite);
          tipTarget.y+=.025*arc;tipTarget.z+=.035*arc;

          sticks.position.copy(gripPos);
          lookMat.lookAt(tipTarget,gripPos,upVec);
          sticks.quaternion.setFromRotationMatrix(lookMat);
          if(morsel){
            const ms=ease((bite-.12)*2.8);
            morsel.scale.set(.032*ms,.024*ms,.030*ms);
          }
        }
      }
    }
  };
  return avatar;
}
export type Resident=Awaited<ReturnType<typeof resident>>;

