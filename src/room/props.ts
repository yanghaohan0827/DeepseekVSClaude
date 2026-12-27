import * as T from 'three';
import {Group,P,group,put,box,cyl,rod,cord,plane,patch,print,ring,vase,oval,pi,tau,sin,cos,dice,lit,glow} from './kit';
import {dot,line,star,rect,text,noise,weave} from './prints';
export const walnut='#754432',honey='#c88250',cedar='#a96038',cream='#ffedcc',brass='#e9ad52',ink='#302635';
const bookColors=['#c84536','#335064','#e1b574','#ede1c2','#437b68','#bd6742','#663849','#f1be6b'];
export function books(p:Group,x:number,y:number,z:number,n:number,seed=2,stack=false){
  const g=group(p,x,y,z),rand=dice(seed);let pos=0;
  for(let i=0;i<n;i++){
    const w=.072+rand()*.078,h=.32+rand()*.21,d=.24+rand()*.09;
    const b=group(g,stack?0:pos+w/2,stack?pos+w/2:h/2,rand()*.042,stack?(rand()-.5)*.33:0);
    if(stack)b.rotation.z=pi/2;
    const col=bookColors[Math.floor(rand()*bookColors.length)];
    box(b,col,w,h,d,0,0,0,.012,1);
    box(b,cream,w*.79,h*.98,d*.88,0,.009,-.005);
    for(const a of [-.4,.38,.31])box(b,'#ffdd99',w*.88,.009,.01,0,h*a,d/2);
    box(b,i%3?cream:brass,w*.54,h*.23,.014,0,.02,d/2);
    pos+=w+.008;
  }
  return g;
}
export function plant(p:Group,x:number,y:number,z:number,s=1,vibe=0,hanging=false){
  const g=group(p,x,y,z);g.scale.setScalar(s);
  const pot=['#f7d3aa','#ca7148','#659c92','#d79b51'][vibe%4];
  vase(g,pot,[[0,0],[.13,0],[.18,.26],[.18,.29],[.158,.29],[.158,.26],[0,.26]]);
  ring(g,pot,.172,.018,0,.245);ring(g,cream,.153,.012,0,.108);
  cyl(g,'#483028',.159,.017,0,.275,0);
  const seed=dice(82+vibe*17),colors=['#578453','#8ea743','#3b805d','#338061','#679a4d','#aac25e'];
  for(let i=0;i<13;i++){
    const a=i*2.3999,l=.14+seed()*.22,h=.43+seed()*.36;
    const e:P=[cos(a)*l,h,sin(a)*l],c=colors[i%6];
    rod(g,'#547638',.009,[0,.27,0],e,.005,5);
    const leaf=oval(g,c,.075,.016,.135,...e,9);
    leaf.rotation.order='YXZ';leaf.rotation.y=pi/2-a;leaf.rotation.x=seed()*.96-.8;
    if(i%3===0&&vibe===3){
      for(let j=0;j<6;j++)oval(g,cream,.036,.034,.02,e[0]+.048*cos(j*pi/3),e[1]+.09+.048*sin(j*pi/3),e[2],9);
      oval(g,'#f0ac24',.03,.03,.023,e[0],e[1]+.09,e[2]+.018,9)
    }
  }
  if(hanging)for(let k=0;k<5;k++){
    const a=pi*(.08+k*.2),xx=.24*cos(a),zz=.25*sin(a)+.07,Y=-.28-seed()*.67;
    cord(g,'#498449',.01,[[0,.29,0],[xx,.34,zz],[xx,.15,zz*1.2],[xx-.07,Y,zz*1.3]]);
    for(let j=0;j<9;j++){
      const sign=j%2?1:-1;
      oval(g,colors[(k+j)%6],.054,.085,.024,xx+sign*.05-j*.008,.2+(Y-.2)*j/9,zz*1.32,10).rotation.z=sign*.52;
    }
  }
  return g
}
export function mug(p:Group,x:number,y:number,z:number,col:string,ry=0,s=1){
  const g=group(p,x,y,z,ry);g.scale.setScalar(s);
  vase(g,col,[[0,0],[.079,0],[.106,.024],[.12,.19],[.113,.21],[.1,.21],[.101,.175],[0,.175]]);
  cyl(g,'#58322b',.102,.005,0,.181);ring(g,cream,.111,.007,0,.207);
  ring(g,col,.067,.016,.117,.107,0,false).scale.x=.95;
  for(let j=0;j<7;j++)oval(g,cream,.012,.012,.008,.109*sin(j*.49-1.5),.08,.109*cos(j*.49-1.5),8);
  return g
}
export function cushion(p:Group,x:number,y:number,z:number,col:string,stitch:string,size=.74,tilt=.17){
  const g=group(p,x,y,z);g.rotation.z=tilt;g.rotation.x=-.22;
  g.scale.setScalar(size);
  const pillow=box(g,col,1,.93,.38,0,0,0,.18,5);
  const pos=pillow.geometry.clone(),a=pos.attributes.position;
  for(let i=0;i<a.count;i++){
    const x=a.getX(i),y=a.getY(i),z=a.getZ(i);
    const f=1-.14*Math.max(0,1-5*x*x)*Math.max(0,1-5*y*y);
    a.setXYZ(i,x*(.92+.43*y*y),y*(.92+.44*x*x),z*f*(1.4-1.65*(x*x+y*y)))
  }
  pos.computeVertexNormals();pillow.geometry=pos;
  const pts:P[]=[[-.42,.45,0],[0,.424,0],[.42,.45,0],[.49,.38,0],[.46,0,0],[.49,-.38,0],[.42,-.45,0],[0,-.424,0],[-.42,-.45,0],[-.49,-.38,0],[-.46,0,0],[-.49,.38,0],[-.42,.45,0]];
  cord(g,stitch,.012,pts,46);
  oval(g,stitch,.046,.046,.021,0,0,.225);
  return g
}
export function kitty(p:Group,x:number,y:number,z:number,s=1){
  const g=group(p,x,y,z,-.23);g.scale.setScalar(s);
  const fur='#ffc592',pink='#da8278';
  oval(g,fur,.33,.26,.26,0,.23,0);
  oval(g,cream,.23,.19,.13,0,.205,.137);
  for(const k of [-1,1]){
    oval(g,cream,.123,.105,.123,k*.195,.089,.172);
    oval(g,fur,.102,.157,.082,k*.24,.293,.15).rotation.z=k*.6;
    cyl(g,fur,.012,.25,k*.201,.744,.013,.124,10).rotation.z=-k*.43;
    cyl(g,pink,.004,.14,k*.216,.762,.060,.072,10).rotation.z=-k*.43;
  }
  oval(g,fur,.372,.292,.26,0,.538,0);
  oval(g,cream,.176,.104,.078,0,.482,.18);
  for(const k of [-1,1]){
    cord(g,ink,.014,[[k*.092,.562,.259],[k*.15,.535,.247],[k*.195,.566,.223]]);
    cord(g,ink,.009,[[0,.502,.27],[k*.043,.476,.266],[k*.072,.503,.252]]);
    oval(g,pink,.054,.021,.019,k*.207,.504,.213,12)
  }
  oval(g,'#a95950',.023,.016,.013,0,.517,.267);
  return g
}
export function handheld(p:Group,x:number,y:number,z:number,ry=0){
  const g=group(p,x,y,z,ry);
  box(g,'#211e35',.522,.232,.047,0,0,0,.026);
  box(g,'#5c5376',.39,.209,.014,0,0,.022,.008);
  box(g,'#373145',.34,.169,.018,0,.004,-.02,.009);
  for(const a of [-1,1]){
    box(g,a<0?'#7ed7d9':'#fa877b',.105,.244,.074,a*.232,0,0,.035);
    cyl(g,ink,.031,.024,a*.227,a*.045,-.043,.031,14).rotation.x=pi/2;
    for(let j=0;j<5;j++)box(g,ink,.012,.01,.009,a*(.07+j*.018),-.072,.028)
  }
  for(const a of [-1,1])oval(g,cream,.026,.048,.008,a*.027,0,.031,12).rotation.z=a*.62;
  return g
}
export function novel(p:Group){
  const g=group(p);
  const cover=print(448,520,(c,w,h)=>{
    rect(c,0,0,w,h,'#205854');c.lineWidth=6;c.strokeStyle='#eabb62';c.strokeRect(21,21,406,478);c.strokeRect(33,33,382,454);
    text(c,'月 亮 邮 局',224,105,54,'#fff2cc');text(c,'L U N A R    P O S T',224,417,23,'#e7bb70');
    dot(c,225,259,88,'#f5cf86');dot(c,261,225,74,'#205854');
    star(c,285,257,39,'#ffeca1');star(c,124,207,22,'#ffc678');
    for(let j=0;j<8;j++)star(c,114+125*sin(j*2.45)+106,255+121*cos(j*2.45),9,'#ffd699');
    noise(c,w,h,15)
  });
  const paper=print(240,300,(c,w,h)=>{
    rect(c,0,0,w,h,cream);for(let i=0;i<19;i++)line(c,20,34+i*13,i%4?211:166,34+i*13,3,'#9e887a');
  });
  for(const a of [-1,1]){
    const leaf=group(g,0,0,0,a*.44);
    box(leaf,'#215d55',.298,.348,.024,a*.145,0,0,.01);
    plane(leaf,cover,.28,.336,a*.146,0,.013);
    box(leaf,cream,.277,.331,.048,a*.144,0,-.033,.008);
    plane(leaf,paper,.27,.32,a*.146,0,-.059).rotation.y=pi;
  }
  cyl(g,'#174440',.03,.347,0,0,.003);
  for(let j=0;j<3;j++)ring(g,brass,.03,.006,0,.116-j*.119,.003);
  box(g,'#bd4848',.025,.105,.008,.04,-.185,-.04);
  return g
}
export function rice(p:Group){
  const g=group(p);
  vase(g,'#f9e8ce',[[0,0],[.092,0],[.097,.04],[.15,.066],[.198,.125],[.218,.216],[.204,.222],[.184,.15],[0,.1]]);
  ring(g,'#237899',.214,.012,0,.2);ring(g,'#237899',.103,.009,0,.043);
  for(let j=0;j<10;j++){
    const a=j*pi/5;
    oval(g,'#3285a4',.03,.02,.03,.169*sin(a),.126,.169*cos(a),9)
  }
  const rand=dice(11);
  oval(g,cream,.198,.101,.198,0,.196,0);
  for(let i=0;i<58;i++){
    const a=rand()*tau,d=rand()*.176;
    oval(g,i%2?'#fff5de':'#f5ddbe',.023,.013,.019,cos(a)*d,.196+.098*Math.sqrt(1-d*d/.04),sin(a)*d,7);
  }
  return g;
}
export function pudding(p:Group,x:number,y:number,z:number){
  const g=group(p,x,y,z);
  vase(g,cream,[[.01,.008],[.18,.008],[.255,.041],[.263,.058],[.242,.063],[.182,.037],[0,.036]]);
  ring(g,brass,.247,.007,0,.059);
  cyl(g,'#b85c28',.164,.009,0,.04);
  cyl(g,'#ffbc4a',.114,.15,0,.117,0,.15,32);
  cyl(g,'#974022',.116,.032,0,.203,0,.123);
  for(let j=0;j<4;j++)oval(g,'#fff2d2',.078-j*.012,.03,.074-j*.01,0,.225+j*.023,0,12);
  oval(g,'#e6342e',.042,.04,.04,.036,.31,.032);
  cord(g,'#82372e',.005,[[.036,.342,.032],[.053,.39,.023],[.083,.41,.01]]);
  oval(g,'#679634',.056,.012,.023,-.045,.298,.012,10).rotation.z=-.37;
  return g
}
export function basket(p:Group,x:number,y:number,z:number){
  const g=group(p,x,y,z);
  box(g,'#d4a366',.74,.436,.48,0,.218,0,.04);
  for(let i=0;i<6;i++)box(g,'#bc844b',.757,.032,.497,0,.035+i*.069,0,.015,1);
  for(let i=0;i<11;i++)box(g,'#e2b472',.032,.405,.51,-.324+i*.065,.21,0,.01,1);
  box(g,walnut,.202,.063,.012,0,.307,.266,.006);
  box(g,'#9a693f',.78,.046,.54,0,.425,0,.021);
}
export function art(p:Group,x:number,y:number,z:number,w:number,h:number,key:number){
  const g=group(p,x,y,z);
  box(g,'#644334',w+.045,h+.045,.078,0,0,0,.021);
  box(g,'#ffebc9',w-.029,h-.029,.01,0,0,.041);
  const poster=print(512,640,(c,W,H)=>{
    rect(c,0,0,W,H,['#e67343','#28566d','#504871'][key]);
    if(key===0){
      dot(c,256,213,138,'#ffdc89');
      for(let j=0;j<5;j++){
        c.fillStyle=['#fbac5d','#c75632','#973b38','#593341','#343243'][j];
        c.beginPath();for(let a=0;a<=520;a+=5)c.lineTo(a,321+68*j+48*sin(a/103+2*j));
        c.lineTo(522,H);c.lineTo(0,H);c.fill()
      }
      text(c,'SUNSET',256,562,53,cream)
    }else if(key===1){
      dot(c,258,221,162,'#a6dbd4');dot(c,317,166,61,'#ffe4a9');
      c.fillStyle='#244568';c.beginPath();c.moveTo(67,363);c.bezierCurveTo(39,164,230,220,277,302);
      c.quadraticCurveTo(341,374,378,251);c.quadraticCurveTo(349,237,348,202);
      c.quadraticCurveTo(388,212,395,233);c.quadraticCurveTo(410,207,458,216);
      c.quadraticCurveTo(442,249,407,252);c.bezierCurveTo(390,454,99,452,67,363);c.fill();dot(c,139,319,10,cream);
      for(let i=0;i<7;i++)for(let j=0;j<6;j++)dot(c,j*100+(i%2)*48,455+i*40,72,i%2?'#38868b':'#62a99f');
      text(c,'DEEP  SEA',256,562,48,cream)
    }else{
      const rand=dice(122);for(let j=0;j<58;j++)star(c,rand()*W,rand()*H,rand()*15+5,cream);
      dot(c,248,284,161,'#ffd394');dot(c,306,227,144,'#504871');star(c,326,289,73,cream);
      text(c,'LUNA',256,556,50,cream)
    }
    noise(c,W,H,14)
  });
  plane(g,poster,w-.137,h-.137,0,0,.049);return g
}
/** Gemini 专属发光四角星棱镜 */
export function starPrism(p:Group){
  const g=group(p);
  const shape=new T.Shape();
  for(let i=0;i<8;i++){
    const a=i*pi/4,r=i%2===0?.155:.05;
    if(i===0)shape.moveTo(cos(a)*r,sin(a)*r);else shape.lineTo(cos(a)*r,sin(a)*r);
  }
  shape.closePath();
  const geo=new T.ExtrudeGeometry(shape,{depth:.045,bevelEnabled:true,bevelThickness:.018,bevelSize:.014,bevelSegments:2});
  geo.center();
  const mat=lit('#c3acff',1.15);
  const m1=new T.Mesh(geo,mat);m1.castShadow=false;g.add(m1);
  // 交叉双面星棱镜，任何旋转角度都饱满立体不变细片
  const m2=new T.Mesh(geo,lit('#ff9be6',1.08));m2.rotation.y=pi/2;m2.scale.setScalar(.86);m2.castShadow=false;g.add(m2);
  ring(g,'#ff9be6',.195,.009,0,0,0);
  glow(g,0,0,0,.46,'#8d7cff',.52);
  return g;
}
/** Gemini 专属星轨手账平板 */
export function tablet(p:Group){
  const g=group(p);
  box(g,'#3b3557',.44,.31,.028,0,0,0,.02);
  const screen=print(384,264,(c,w,h)=>{
    const grad=c.createLinearGradient(0,0,w,h);
    grad.addColorStop(0,'#22204a');grad.addColorStop(.5,'#3c2b66');grad.addColorStop(1,'#61306b');
    c.fillStyle=grad;c.fillRect(0,0,w,h);
    c.strokeStyle='#9ecbff88';c.lineWidth=2;
    c.beginPath();c.ellipse(w/2,h/2,126,64,-.22,0,tau);c.stroke();
    star(c,w/2,h/2,38,'#fff2c4');
    star(c,92,76,12,'#8fe8ff');star(c,296,192,14,'#ff98e6');
    text(c,'NOTES · H/He/Ne/C',w/2,226,20,'#e8e2ff');
  },true);
  plane(g,screen,.39,.262,0,0,.016);
  return g;
}

