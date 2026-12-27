import * as T from 'three';

/** 原始自动蒙皮中有袖子和裙子互相牵扯的点。这里只修正房间中新加载的实例。
 * 先以绑定姿态的袖口边界为种子，再沿表面扩散，以免隔着空气把裙摆带起来。 */
export function fitSleeves(skin:T.SkinnedMesh,id:number){
  // Gemini 已在 process-gemini.mjs 中完成连通壳归属、指尖拓扑 BFS 手臂隔离与 UV 缝焊接
  if(id===3)return;
  const geo=skin.geometry,{position:p,skinIndex:j,skinWeight:w}=geo.attributes;
  const bone=skin.skeleton.bones.map(b=>b.name);
  const isArm=bone.map(n=>/^(UpperArm|ForeArm|Hand)/.test(n));
  const parent=bone.indexOf('Spine'),apron=bone.indexOf('Skirt');
  const n=p.count,tri=geo.index!;
  const lookup=new Map<string,number>(),src=new Int32Array(n),group=new Float32Array(n);
  const near:Array<number[]>=Array.from({length:n},()=>[]);
  for(let i=0;i<n;i++){
    const x=Math.abs(p.getX(i)),y=p.getY(i),z=p.getZ(i);
    const key=[p.getX(i),y,z].map(c=>Math.round(c*1e4)).join(',');
    const copy=lookup.get(key);
    if(copy!==undefined){src[i]=copy;continue}
    lookup.set(key,i);src[i]=i;

    // 用自然下垂的手掌作为两个连通区域的起点。
    const ok=id===0 ? (x>.16 && y>.773 && y<1.114 && z>-.13) :
      id===3 ? (x>.17 && y>.66 && y<1.10 && z>-.15 && x>.19+(.98-y)*.52) :
      (x>.167 && y>(id===1?.676:.674) && y<1.082 && z>-(id===1?.123:.108) && x>.195+(.96-y)*.568);
    group[i]=ok?-1:0;
  }
  for(let i=0;i<tri.count;i+=3){
    const x=src[tri.getX(i)],y=src[tri.getX(i+1)],z=src[tri.getX(i+2)];
    near[x].push(y,z);near[y].push(x,z);near[z].push(x,y);
  }

  const queue:number[]=[];
  for(let i=0;i<n;i++)if(group[i]<0&&Math.abs(p.getX(i))>.435&&p.getY(i)<.898&&p.getZ(i)>-.071){queue.push(i);group[i]=1}
  while(queue.length){
    const i=queue.pop()!;
    for(const j of near[i])if(group[j]<0){group[j]=1;queue.push(j)}
  }
  // 两只手和部分裙褶在原模型上共用个别三角形，只断开低位粘连桥接面，避免剪破前臂与手腕白蕾丝。
  const indices:number[]=[];
  for(let i=0;i<tri.count;i+=3){
    const x=tri.getX(i),y=tri.getX(i+1),z=tri.getX(i+2);
    const arm=Number(group[src[x]]>0)+Number(group[src[y]]>0)+Number(group[src[z]]>0);
    const minY=Math.min(p.getY(x),p.getY(y),p.getY(z));
    const keepBridge=!arm||arm===3||minY>(id===2?0.745:id===1?0.78:id===3?0.76:0.86);
    if(keepBridge)indices.push(x,y,z);
  }
  geo.setIndex(indices);
  for(let i=0;i<n;i++){
    const y=p.getY(i),s=p.getX(i)>0?'L':'R',x=Math.abs(p.getX(i));
    if(y>1.24||x<.105)continue;
    let armSum=0;
    for(let l=0;l<4;l++)if(isArm[j.getComponent(i,l)])armSum+=w.getComponent(i,l);
    let portion=T.MathUtils.smoothstep(group[src[i]],.075,.911);
    if(y>.99)portion=T.MathUtils.lerp(portion,armSum,T.MathUtils.smoothstep(y,.99,1.126));
    if(!armSum&&!portion)continue;
    const weights:[number,number][]=[];
    if(armSum>0&&portion===0&&y<.938&&p.getZ(i)>-.15){weights.push([apron,1-T.MathUtils.smoothstep(y,.73,.94)],[parent,T.MathUtils.smoothstep(y,.73,.94)])}else if(armSum<.97){
      for(let l=0;l<4;l++){
        const k=j.getComponent(i,l);
        if(!isArm[k]&&w.getComponent(i,l)>0)weights.push([k,(1-portion)*w.getComponent(i,l)/(1-armSum)])
      }
    }else if(portion<1){
      const k=y<.839?apron:y>.92&&p.getZ(i)<-.088?bone.indexOf('HairBack'):parent;
      weights.push([k,1-portion])
    }
    if(portion>0){
      const reach=x*.71+(1.095-y)*.705,elbow=T.MathUtils.smoothstep(reach,.265,.505);
      const wrist=T.MathUtils.smoothstep(reach,.505,.583);
      weights.push([bone.indexOf('UpperArm'+s),portion*(1-elbow)],[bone.indexOf('ForeArm'+s),portion*elbow*(1-wrist)],[bone.indexOf('Hand'+s),portion*wrist]);
    }
    weights.sort((a,b)=>b[1]-a[1]);
    const total=weights.slice(0,4).reduce((u,k)=>u+k[1],0);if(!total)continue;
    for(let k=0;k<4;k++){
      j.setComponent(i,k,weights[k]?.[0]??0);w.setComponent(i,k,(weights[k]?.[1]??0)/total)
    }
  }
  // 坐姿下鞋和裙摆的距离会大幅改变。通过脚底连通的曲面确定双腿，裙边不跟脚踝走。
  if(id<2){
    const calf=new Uint8Array(n);
    for(let i=0;i<n;i++)if(p.getY(i)<.135){calf[src[i]]=1;queue.push(src[i])}
    while(queue.length){
      const i=queue.pop()!;
      for(const a of near[i])if(!calf[a]&&p.getY(a)<.515&&Math.abs(p.getX(a))<.238&&Math.abs(p.getZ(a))<.143){
        calf[a]=1;queue.push(a);
      }
    }
    for(let i=0;i<n;i++){
      const y=p.getY(i),x=Math.abs(p.getX(i)),z=p.getZ(i);
      if(y>.721||calf[src[i]]||group[src[i]]===1)continue;
      if(id===1&&z<-.125)continue;
      const skirt=T.MathUtils.smoothstep(Math.hypot(x,z),.137,.217)*(1-T.MathUtils.smoothstep(y,.56,.721));
      if(skirt<.005)continue;
      let slot=0;
      for(let k=0;k<4;k++)if(j.getComponent(i,k)===apron){slot=k;break}else if(w.getComponent(i,k)<w.getComponent(i,slot))slot=k;
      j.setComponent(i,slot,apron);
      for(let k=0;k<4;k++)w.setComponent(i,k,w.getComponent(i,k)*(1-skirt)+(k===slot?skirt:0));
    }
  }
  // 全网格 UV 缝骨骼权重焊接：同位置且同属手臂/主体的重复顶点统一权重，彻底消除下巴、腰带、衣袖黑缝裂纹。
  const weldGroups=new Map<string,number[]>();
  for(let i=0;i<n;i++){
    const key=src[i]+'|'+(group[src[i]]>0?1:0);
    let list=weldGroups.get(key);
    if(!list){list=[];weldGroups.set(key,list)}
    list.push(i);
  }
  for(const list of weldGroups.values()){
    if(list.length<2)continue;
    const sum=new Map<number,number>();
    for(const vi of list){
      for(let l=0;l<4;l++){
        const wt=w.getComponent(vi,l);
        if(wt<=0)continue;
        const bi=j.getComponent(vi,l);
        sum.set(bi,(sum.get(bi)??0)+wt);
      }
    }
    const sorted=Array.from(sum.entries()).sort((a,b)=>b[1]-a[1]).slice(0,4);
    const total=sorted.reduce((u,k)=>u+k[1],0);
    if(total<=0)continue;
    for(const vi of list){
      for(let k=0;k<4;k++){
        j.setComponent(vi,k,sorted[k]?.[0]??0);
        w.setComponent(vi,k,(sorted[k]?.[1]??0)/total);
      }
    }
  }
  j.needsUpdate=w.needsUpdate=true;
}
