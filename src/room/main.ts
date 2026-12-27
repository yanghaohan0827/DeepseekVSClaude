import './room.css';
import * as T from 'three';
import {house} from './house';
import {resident,poses,people} from './actors';
import {photography} from './render';
import {atmosphere,WindowSound} from './atmosphere';
import {ease,mix,pi,cos,sin,v} from './kit';

const $=<E extends HTMLElement=HTMLElement>(s:string)=>document.querySelector<E>(s)!;
const stage=$<HTMLCanvasElement>('#stage'),view=$('#view'),room=$('#room'),bubble=$('#bubble');
const menu=$('#ui'),loading=$('#loading');
const stamp=$('#stamp'),weather=$('#weather');
const hint=$('#hint'),title=$('#scene strong'),counter=$('#scene small');
let hintTimer=0;
function promptLine(content:string,time=2750){
  clearTimeout(hintTimer);
  hint.textContent=content;hint.classList.add('on');
  hintTimer=window.setTimeout(()=>hint.classList.remove('on'),time)
}
function icon(id:string,name:string,label:string){
  $(id+' use').setAttribute('href','#'+name);
  const btn=$(id);btn.title=label;btn.setAttribute('aria-label',label);
}
const scenarios=[
  {name:'各忙各的',actions:[0,0,0,0]},
  {name:'歇一小会',actions:[1,1,1,1]},
  {name:'困意来袭',actions:[2,2,2,2]},
  {name:'看镜头！',actions:[3,3,3,3]}
];
const dialogue=[
  ['这一页，你们也来听听？','这杯茶刚好，不烫。','再看两页……就两页。','进来吧，给你留了位置。'],
  ['等一下，就差这一关了！','我宣布，今天的任务完成了。','这只猫，申请长期入住。','要拍啦？我把翅膀收一点。'],
  ['米饭要趁热吃。','这一碗，分你一半！','我尝尝咸淡……嗯，再来一口。','明天也一起吃饭吧！'],
  ['喵～这颗星星会发光哦！','记一下……今晚星轨刚刚好♪','呼啊——猫猫伸个大懒腰～','嗨！给你比一颗四角星！']
];
const dessert:[number,string,number][]=[
  [2,'最后一个布丁……有人要吗？',1],
  [0,'账单上写的可是四人份。',1],
  [3,'喵！那我负责用星芒切四块！',0],
  [1,'……那樱桃归谁呀？',2],
  [2,'剪刀石头布，赢家吃樱桃哦！',3]
];
const colors=['#ad5028','#794b99','#325da3','#6e62e6'];
type Point={x:number,y:number};
const range=T.MathUtils.clamp;
const files=(window as Window & {roomModels?:string[]}).roomModels;
const standalone=!!files;
const embedded=!standalone&&new URLSearchParams(location.search).get('embed')==='1';
const postParent=(msg:Record<string,unknown>)=>{
  if(embedded&&window.parent&&window.parent!==window){
    window.parent.postMessage(msg,'*');
  }
};
async function start(){
  const scene=new T.Scene();scene.background=new T.Color('#292033');
  const camera=new T.PerspectiveCamera(33.4,1,.165,32);
  const lens=photography(stage,scene,camera);
  const sound=new WindowSound();
  const started=people.map((_,i)=>resident(scene,i,files?.[i]));
  const world=house(scene);
  const trio=await Promise.all(started);
  const air=atmosphere(scene,trio);
  const cast=Array.from(menu.querySelectorAll<HTMLButtonElement>('[data-hero]'));
  const dessertWorld=v(-.246,.826,1.485);
  const center=v(-.22,1.44,.08),goal=center.clone();
  let focus=-1,day=false,paused=matchMedia('(prefers-reduced-motion:reduce)').matches;
  let clean=false,clock=3.434,slot=0,playing=false,storyAt=-1;
  let showcase=!embedded,sleeping=false;
  const syncEmbedMode=()=>{
    room.classList.toggle('embedded-bg',embedded&&!showcase);
    if(embedded&&!showcase&&clean){clean=false;room.classList.remove('clean');menu.inert=false}
    if(embedded&&showcase){$('#lobby').hidden=false;$('#lobby').title='返回游戏大厅';$('#lobby').setAttribute('aria-label','返回游戏大厅')}
  };
  let line=-1,lineEnd=-1,storyStep=-1;
  let tick=performance.now(),transition=false,changed=true;
  const wide={az:-.06,alt:.21,d:8.28};
  let az=wide.az,alt=wide.alt,d=wide.d;
  let aim={...wide};
  const cursor=new Map<number,Point>();
  let pressed:Point|null=null,moved=false,pinched=false;
  let width=1,height=1,ratio=1;
  let maxPixels=matchMedia('(pointer:coarse)').matches?1300000:2640000;
  let exporting=false;
  const savedAngles=[.147,-.094,-.195,.36];
  const cleanScene=()=>{line=-1;bubble.hidden=true;playing=false;trio.forEach((a,i)=>a.set(scenarios[slot].actions[i],clock))};
  function resize(){
    width=Math.max(1,view.clientWidth);height=Math.max(1,view.clientHeight);
    ratio=width/height;
    const density=Math.min(2,Math.max(window.devicePixelRatio,1.1),Math.sqrt(maxPixels/(width*height)));
    lens.resize(width*density,height*density);
    setLens();changed=true;
  }
  function setLens(){
    camera.aspect=ratio;
    // 竖屏时增大垂直视场，让三个人同时入镜。单人镜头留出头顶和手部空间。
    const fit=focus<0?1.228:.825;
    camera.fov=2*Math.atan(Math.tan(16.58*pi/180)*Math.max(1,fit/ratio))*180/pi;
    camera.updateProjectionMatrix();
  }
  function pick(id:number,force=false){
    focus=id;
    if(id<0){goal.set(-.22,1.44,.08);aim={...wide}}
    else{
      const obj=trio[id];
      goal.copy(obj.root.position);goal.y=[1.36,1.358,1.248,1.28][id];goal.z+=.124;
      aim={az:savedAngles[id],alt:.14,d:ratio>2?4.693:4.547};
    }
    cast.forEach(btn=>btn.setAttribute('aria-pressed',String(Number(btn.dataset.hero)===focus)));
    if(force){center.copy(goal);az=aim.az;d=aim.d;alt=aim.alt}
    setLens();labels();changed=true;
  }
  function labels(){
    const custom=trio.some((a,i)=>a.pose!==scenarios[slot].actions[i]);
    title.textContent=focus<0?(custom?'自由搭配':scenarios[slot].name):poses[focus][trio[focus].pose];
    counter.textContent=focus<0?(custom?'合 租 日 常':'日常   0'+(slot+1)+' / 04'):people[focus]+'   0'+(trio[focus].pose+1);
  }
  function say(id:number,words:string,seconds=2.85){
    line=id;lineEnd=clock+seconds;
    $('#bubble b').textContent=people[id];$('#bubble b').style.color=colors[id];
    $('#bubble span').textContent=words;bubble.hidden=false;
  }
  function stopStory(){
    playing=false;line=-1;bubble.hidden=true;
  }
  function pudding(){
    if(playing){storyAt=clock;return}
    pick(-1);storyStep=-1;playing=true;storyAt=clock;
    if(paused)setPause(false);
  }
  function action(id:number,step=1){
    stopStory();
    const p=trio[id],n=(p.pose+4+step)%4;
    p.set(n,clock-(paused?1:0));
    if(!paused)say(id,dialogue[id][n]);else promptLine(people[id]+' · '+poses[id][n]);
    labels();changed=true;
  }
  function ensemble(n:number){
    slot=(n+4)%4;stopStory();
    if(focus!==-1)pick(-1);
    trio.forEach((a,i)=>a.set(scenarios[slot].actions[i],clock-(paused?1:0)));
    labels();changed=true;
  }
  function cycle(step=1){
    if(focus>=0)action(focus,step);else ensemble(slot+step)
  }
  function setPause(value:boolean){
    paused=value;changed=true;
    if(paused){line=-1;bubble.hidden=true}
    icon('#pauseBtn',paused?'play':'pause',paused?'继续动作':'暂停动作');
    $('#pauseBtn').setAttribute('aria-pressed',String(paused))
  }
  function toggleUI(){
    clean=!clean;room.classList.toggle('clean',clean);menu.inert=clean;
    if(clean){stopStory();stage.focus()}changed=true;
  }
  function weatherSet(next:boolean){
    day=next;world.set(day);sound.update(day);
    $('#weather span').textContent=day?'晴天':'雨夜';
    stamp.textContent=day?'15:08　午后放晴':'21:36　窗外有雨';
    icon('#weather',day?'sun':'rain',day?'切换到雨夜':'切换到晴天');
    room.classList.toggle('day',day);changed=true;
    postParent({type:'room:state',day,soundActive:sound.active});
  }
  function project(world:T.Vector3){
    const p=world.clone().project(camera);
    return {x:(1+p.x)*width/2,y:(1-p.y)*height/2}
  }
  function updateBubble(){
    if(line<0||bubble.hidden)return;
    const root=trio[line].root.position;
    const p=project(v(root.x,root.y+2.313,root.z));
    const edge=bubble.offsetWidth*.5+10;
    const top=view.offsetTop>0?view.offsetTop+8:height<530?44:61;
    const q=range(p.x,edge,width-edge);
    let y=Math.max(p.y+view.offsetTop,top+bubble.offsetHeight);
    let x=q;
    if(focus>=0&&width>625&&line===focus){x=Math.max(edge,width*.23);y=.352*height+view.offsetTop}
    bubble.style.left=x+'px';bubble.style.top=y+'px';
  }
  function hit(x:number,y:number){
    const p=project(dessertWorld);
    const size=height*.42/(2*Math.tan(camera.fov*pi/360)*camera.position.distanceTo(dessertWorld));
    if(Math.hypot(p.x-x,p.y-y)<size)return 99;
    let result=-1,dist=1;
    trio.forEach((a,i)=>{
      const r=a.root.position;
      const head=project(v(r.x,r.y+1.603,r.z)),feet=project(v(r.x,r.y+.27,r.z));
      const u=Math.abs(feet.y-head.y)/1.333;
      const dx=(x-head.x)/(.612*u),dy=(y-head.y)/(.677*u);
      const f=Math.min(dx*dx+dy*dy,dx*dx+((y-head.y-u*.856)/(u*.853))**2);
      if(f<dist){result=i;dist=f}
    });
    return result
  }
  const pinch=()=>{const [a,b]=Array.from(cursor.values());return Math.max(1,Math.hypot(a.x-b.x,a.y-b.y))};
  function zoom(factor:number){aim.d=range(aim.d*factor,focus<0?4.086:2.754,focus<0?9.241:7.694);changed=true}
  function move(ev:PointerEvent){
    const old=cursor.get(ev.pointerId);
    if(!old){
      if(ev.pointerType==='mouse')stage.classList.toggle('hit',!clean&&hit(ev.offsetX,ev.offsetY)>=0);return
    }
    const point={x:ev.clientX,y:ev.clientY};
    if(cursor.size>=2){const before=pinch();cursor.set(ev.pointerId,point);zoom(before/pinch());moved=pinched=true;return}
    cursor.set(ev.pointerId,point);
    if(pressed&&Math.hypot(point.x-pressed.x,point.y-pressed.y)>5)moved=true;
    if(!moved||pinched)return;
    aim.az=range(aim.az-(point.x-old.x)*3.11/width,-.87,.87);
    aim.alt=range(aim.alt+(point.y-old.y)*1.32/height,.018,.682);
    changed=true;
  }
  function position(delta:number,snap=false){
    const f=snap?1:1-Math.exp(-delta*(cursor.size?21:9));
    center.lerp(goal,f);
    az=mix(az,aim.az,f);d=mix(d,aim.d,f);alt=mix(alt,aim.alt,f);
    transition=center.distanceTo(goal)+Math.abs(az-aim.az)+Math.abs(d-aim.d)+Math.abs(alt-aim.alt)>.0006;
    // 镜头始终留在屋内，不越过两侧墙体或天花板。
    const safeAngle=range(alt,.015,Math.asin(Math.min(.91,(4.198-center.y)/d)));
    const x=range(center.x+d*cos(safeAngle)*sin(az),-4.17,4.17);
    const z=center.z+Math.sqrt(Math.max(1,(d*cos(safeAngle))**2-(x-center.x)**2));
    camera.position.set(x,center.y+d*sin(safeAngle),z);
    camera.lookAt(center);camera.updateMatrixWorld();
  }
  function draw(){
    if(playing&&clock>=storyAt){
      storyStep++;
      if(storyStep>=dessert.length){stopStory();labels()}
      else{
        const [i,s,n]=dessert[storyStep];trio[i].set(n,clock);
        say(i,s,2.82);storyAt=clock+2.9;labels()
      }
    }
    if(line>=0&&clock>=lineEnd){line=-1;bubble.hidden=true}
    world.tick(clock);
    trio.forEach((a,i)=>a.tick(clock,i===line?Math.min(1,ease((lineEnd-clock)*4)):0));
    air(clock);lens.draw(clock,day,changed);updateBubble();changed=false;
  }
  async function photo(){
    if(exporting)return;exporting=true;
    try{
      const maxSide=matchMedia('(pointer:coarse)').matches?1920:2560;
      const w=Math.min(maxSide,Math.round(height<width?maxSide:maxSide*ratio)),h=Math.round(w/ratio);
      lens.resize(w,h);lens.draw(clock,day,true);
      const png=await new Promise<Blob|null>(res=>stage.toBlob(res,'image/png'));
      if(!png)throw Error('浏览器未生成照片');
      const link=document.createElement('a');link.download='302-'+(day?'晴天':'雨夜')+'-'+(focus<0?'合租日记':people[focus])+'-'+Date.now()+'.png';
      link.href=URL.createObjectURL(png);document.body.appendChild(link);link.click();link.remove();
      window.setTimeout(()=>URL.revokeObjectURL(link.href),30000);
      $('#flash').classList.remove('show');void $('#flash').offsetWidth;$('#flash').classList.add('show');
      promptLine('已生成无界面照片');
    }catch{promptLine('照片生成失败，可以隐藏界面后截图。')}
    finally{exporting=false;resize();draw()}
  }
  stage.addEventListener('pointerdown',ev=>{
    if(ev.button!==0)return;
    hint.classList.remove('on');stage.setPointerCapture(ev.pointerId);
    if(!cursor.size){pressed={x:ev.clientX,y:ev.clientY};pinched=moved=false}
    cursor.set(ev.pointerId,{x:ev.clientX,y:ev.clientY});stage.classList.add('holding')
  });
  stage.addEventListener('pointermove',move);
  stage.addEventListener('pointerup',e=>{
    if(!cursor.has(e.pointerId))return;
    cursor.delete(e.pointerId);if(cursor.size)return;
    stage.classList.remove('holding');
    if(moved||pinched||!pressed)return;
    pressed=null;
    if(clean){toggleUI();return}
    const id=hit(e.offsetX,e.offsetY);
    if(id===99)pudding();else if(id>=0)action(id);else if(focus!==-1)pick(-1)
  });
  stage.addEventListener('pointercancel',e=>{cursor.delete(e.pointerId);pressed=null;stage.classList.remove('holding')});
  stage.addEventListener('wheel',e=>{e.preventDefault();zoom(Math.exp(range(e.deltaY,-182,182)*.00121))},{passive:false});
  cast.forEach(b=>b.onclick=()=>{stopStory();pick(Number(b.dataset.hero))});
  $('#scene').onclick=$('#nextBtn').onclick=()=>cycle();
  $('#prev').onclick=()=>cycle(-1);
  $('#pauseBtn').onclick=()=>setPause(!paused);
  $('#hideBtn').onclick=()=>toggleUI();
  $('#photo').onclick=photo;
  weather.onclick=()=>weatherSet(!day);
  $('#soundBtn').onclick=async()=>{
    try{
      await sound.toggle(day);
      $('#soundBtn').setAttribute('aria-pressed',String(sound.active));icon('#soundBtn',sound.active?'sound':'mute',sound.active?'关闭环境声':'开启环境声');
    }catch{promptLine('此浏览器暂时无法播放环境声。')}
  };
  if(embedded){
    $('#lobby').hidden=false;
    $('#lobby').onclick=()=>{showcase=false;syncEmbedMode();postParent({type:'room:exit-showcase'})};
  }else if(!standalone){
    $('#lobby').hidden=false;$('#lobby').onclick=()=>{location.href='./index.html#home'}
  }
  window.addEventListener('message',ev=>{
    if(!embedded)return;
    if(ev.origin&&ev.origin!==location.origin)return;
    const data=ev.data;
    if(!data||typeof data!=='object'||typeof data.type!=='string')return;
    if(data.type==='room:sleep'){
      sleeping=true;sound.setSuspended(true,day);
    }else if(data.type==='room:wake'){
      if(sleeping){sleeping=false;sound.setSuspended(false,day);tick=performance.now();changed=true;resize();draw()}
    }else if(data.type==='room:showcase'){
      showcase=Boolean(data.active);syncEmbedMode();
      if(showcase)promptLine('点角色换姿势 · 可拍照或点右上角返回大厅',3200);
      changed=true;resize();draw();
    }else if(data.type==='room:weather'){
      weatherSet(typeof data.day==='boolean'?data.day:!day);
    }
  });
  window.addEventListener('keydown',e=>{
    if(embedded&&!showcase)return;
    if(e.repeat||e.ctrlKey||e.altKey||e.metaKey)return;
    if(e.key==='Escape'){
      if(clean)toggleUI();
      else if(embedded&&showcase&&focus===-1){showcase=false;syncEmbedMode();postParent({type:'room:exit-showcase'})}
      else{stopStory();pick(-1)}
    }
    if(e.code==='KeyH')toggleUI();
    if(e.code==='KeyP')photo();
    if(e.code==='KeyD')weatherSet(!day);
    if(e.code==='KeyR')pudding();
    if(e.key==='ArrowLeft')cycle(-1);
    if(e.key==='ArrowRight')cycle();
    if(e.code==='Space'&&!(e.target instanceof HTMLButtonElement)){e.preventDefault();setPause(!paused)}
    if(/^[01234]$/.test(e.key)){stopStory();pick(Number(e.key)-1)}
  });
  const observer=new ResizeObserver(()=>{if(!exporting)resize()});observer.observe(view);
  document.addEventListener('visibilitychange',()=>{tick=performance.now();sound.update(day);changed=true});
  stage.addEventListener('webglcontextlost',e=>{e.preventDefault();promptLine('显卡正在恢复…',10000)});
  stage.addEventListener('webglcontextrestored',()=>{changed=true;promptLine('画面已恢复')});
  resize();weatherSet(false);pick(-1,true);setPause(paused);position(1,true);draw();
  syncEmbedMode();
  room.dataset.ready='yes';
  loading.style.opacity='0';loading.style.pointerEvents='none';
  setTimeout(()=>{loading.hidden=true;if(!embedded)promptLine('点角色换姿势，拖动画面换角度',3700)},460);
  postParent({type:'room:ready',day,soundActive:sound.active});
  tick=performance.now();
  let samples=0,average=0;
  function frame(now:number){
    requestAnimationFrame(frame);
    if(document.hidden||exporting||sleeping)return;
    const elapsed=Math.max(0,(now-tick)/1000);
    if(!changed&&!transition&&(paused||elapsed<1/61))return;
    tick=now;
    const delta=Math.min(.104,elapsed);if(!paused)clock+=delta;
    position(delta);draw();
    if(!paused&&samples<66&&elapsed>0){
      if(samples>15)average+=elapsed;
      samples++;
      if(samples===66&&average/50>.043&&width*height>650000){
        maxPixels=Math.min(maxPixels,average/50>.087?800000:1180000);resize()
      }
    }
  }
  requestAnimationFrame(frame);
}
start().catch(err=>{
  console.error(err);$('#loadline').textContent='房间未能加载，请使用开启硬件加速的新版 Edge 或 Chrome 重试。';
  $('#loading button').hidden=false;
});

