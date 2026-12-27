import * as T from 'three';
import {Group,P,group,put,box,cyl,rod,cord,plane,patch,print,ring,vase,oval,pi,tau,sin,cos,dice,lit,glow,batch,mesh,canvas,releaseTemplates,mix} from './kit';
import {walnut,honey,cedar,cream,brass,ink,books,cushion,mug,pudding,kitty,plant,art,basket} from './props';
import {dot,line,star,rect,text,noise,weave,city,oak,carpet,plaid} from './prints';

const wall='#f3cfaf',base='#814739',fabric='#377773',timber='#ac613e',pine='#da9660';
function shell(p:Group){
  plane(p,oak(true),10.4,12.6,0,0,1.94,true);
  box(p,wall,10.4,5,.16,0,2.5,-3.68);
  for(const k of [-1,1]){
    box(p,k<0?'#d6a57e':'#e3ba9e',.16,5,9.6,k*5.24,2.5,.95);
    box(p,walnut,.08,.18,9.6,5.136*k,.09,.95);
    box(p,base,.15,.14,9.6,5.106*k,4.39,.95);
    box(p,walnut,.15,4.55,.135,5.09*k,2.25,-3.532);
  }
  box(p,timber,10.345,.19,.08,0,.094,-3.559);
  box(p,base,10.345,.14,.14,0,4.416,-3.54);
  box(p,'#f2ddc7',10.38,.13,13,0,4.536,2.58).castShadow=false;
  // 棉地毯的缝边与流苏
  box(p,'#963c32',7.24,.034,4.22,-.1,.017,.99,.016,1);
  plane(p,carpet(),7.237,4.22,-.1,.035,.99,true);
  const rand=dice(89);
  for(const k of [-1,1])for(let i=0;i<76;i++){
    const z=-1.08+.054*i,x=-.1+3.61*k;
    rod(p,'#ffd8ab',.014,[x,.024,z],[x+k*(.068+.08*rand()),.02,z+rand()*.03],.018,5)
  }
}
function sofa(p:Group){
  const s=group(p,-.71,.034,-.892);
  const edge='#80b19a';
  patch(p,-.71,.038,-.89,6.11,3.19,.72);
  for(const k of [-1,1]){
    for(const j of [-1,1])cyl(s,walnut,.092,.192,k*1.67,.097,j*.59,.064);
    box(s,fabric,1.77,.276,1.328,k*.894,.519,.123,.117,4);
    box(s,'#4b8980',1.76,.19,.68,k*.894,.558,.438,.089);
    box(s,edge,1.598,.012,.02,k*.894,.557,.784,.005,1);
    const back=box(s,'#43847c',1.915,1.027,.451,k*.963,1.043,-.537,.19,4);
    back.rotation.x=-.143;
    for(const l of [-1,1])for(const j of [0,1]){
      const x=k*.963+l*.342,y=.872+j*.32,z=-.309-j*.046;
      oval(s,'#30645e',.046,.044,.022,x,y,z,10)
    }
    box(s,'#306b67',.375,.885,1.649,k*1.923,.643,0,.146,4);
    box(s,'#569182',.386,.245,1.631,k*1.925,1.011,.021,.113,3);
  }
  box(s,'#255553',4.04,.293,1.54,0,.247,-.009,.117);
  box(s,'#814c34',3.914,.094,1.527,0,.152,-.012,.044);
  box(s,'#357069',4.061,1.068,.32,0,.719,-.707,.123);
  cushion(s,-1.505,1.013,-.148,'#efb046','#ffe49d',.73,.195);
  cushion(s,1.461,1.06,-.197,'#e67f5e','#ffca96',.76,-.21);
  // 小鲸鱼织毯搭在扶手上
  const towel=plaid('#da9c47','#964f3d','#fff4b7');
  box(s,towel,.44,.082,.946,-1.925,1.155,.059,.038);
  box(s,towel,.095,.663,.946,-2.122,.85,.059,.04);
  for(let j=0;j<13;j++)cyl(s,cream,.009,.105,-2.119,.488,j*.072-.38,.017,6);
}
function table(p:Group,wood:T.Material){
  const g=group(p,-.126,.035,1.46,-.014);
  patch(g,0,.004,.04,4.7,2.56,.61);
  for(const i of [-1,1])for(const j of [-1,1]){
    rod(g,walnut,.061,[1.185*i,.012,.456*j],[.994*i,.48,.345*j],.092,16);
    patch(g,i*1.19,.006,.456*j,.538,.397,.59);
  }
  box(g,'#9c5334',2.8,.059,1.27,0,.413,0,.028).scale.set(.94,1,.94);
  const top=group(g,0,.54,0);
  // 水滴形圆角矮木桌
  const outline=new T.Shape(),w=1.515,d=.685,r=.373;
  outline.moveTo(-w+r,-d);outline.lineTo(w-r,-d);outline.quadraticCurveTo(w,-d,w,-d+r);
  outline.lineTo(w,d-r);outline.quadraticCurveTo(w,d,w-r,d);outline.lineTo(-w+r,d);
  outline.quadraticCurveTo(-w,d,-w,d-r);outline.lineTo(-w,-d+r);outline.quadraticCurveTo(-w,-d,-w+r,-d);
  const geom=new T.ExtrudeGeometry(outline,{depth:.066,bevelEnabled:true,bevelThickness:.033,bevelSize:.028,bevelSegments:4,curveSegments:10});
  const uv=geom.attributes.uv;
  for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getX(i)/(2*w+.1)+.5,uv.getY(i)/(2*d+.1)+.5);
  mesh(top,geom,wood,0,-.1,0).rotation.x=-pi/2;
  // 故事里的最后一个布丁
  const tray=group(top,-.119,0,.033);
  patch(tray,0,.005,0,.85,.68,.61);
  pudding(tray,0,0,0).scale.setScalar(1.225);
  rod(tray,'#e7ceab',.017,[.196,.083,.122],[.45,.028,.27],.024);
  oval(tray,'#d6b491',.066,.018,.048,.196,.085,.12).rotation.y=-.56;
  const coaster=group(top,-.77,.003,-.194,.2);
  cyl(coaster,'#905131',.19,.014);cyl(coaster,'#e9b670',.177,.016);
  mug(coaster,0,.01,0,'#f6e2ab',2.85,1.19);
  patch(top,-.771,.004,-.19,.702,.569,.55);
  // 便签、半剥的柑橘、小饼干和游戏卡
  const paper=group(top,-.93,.018,.29,.21);
  box(paper,cream,.496,.023,.31);
  const todo=print(384,242,(c,w,h)=>{
    rect(c,0,0,w,h,'#ffedbd');text(c,'302    本月分摊',28,34,32,'#a44e38','left');
    for(let j=0;j<3;j++){line(c,24,101+j*51,352,101+j*51,2,'#cbae7a');text(c,['水电     126.00','宽带      69.00','布丁        9.90'][j],36,79+j*51,27,'#4d5061','left')}
  });
  plane(paper,todo,.492,.308,0,.013,0,true);
  rod(paper,ink,.013,[.132,.027,-.125],[.201,.026,.196],.013);
  rod(paper,brass,.012,[.201,.026,.196],[.21,.026,.225],.002);
  for(let i=0;i<2;i++){
    const x=1.014+i*.2,z=.15-i*.154;
    oval(top,i?'#ee7522':'#f89e22',.127,.103,.12,x,.105,z,18);
    oval(top,'#4a8037',.062,.012,.023,x+.033,.214,z,10).rotation.z=.41;
    patch(top,x,.005,z,.42,.31,.56)
  }
  const plate=group(top,.744,.008,-.256);
  patch(plate,0,0,0,.805,.612,.62);
  vase(plate,'#9dcac2',[[0,0],[.159,0],[.253,.055],[.244,.07],[.161,.034],[0,.034]]);
  for(let j=0;j<3;j++){
    const a=j*2.08;
    const cookie=group(plate,.084*cos(a),.06+.014*j,.074*sin(a));
    cyl(cookie,'#cd7735',.092,.043,0,0,0,.099,14);
    for(let i=0;i<5;i++)oval(cookie,'#6c3827',.016,.009,.012,.063*cos(i*3.8),.02,.06*sin(i*3.8),8);
  }
  const remote=group(top,.65,.025,.375,-.25);
  box(remote,'#34323c',.382,.048,.129,0,0,0,.024);
  for(let j=0;j<4;j++)for(let i=0;i<2;i++)cyl(remote,j===0?'#ce6851':'#ece0c6',.012,.015,-.138+j*.04,.024,i*.042-.021,.012,9);
  ring(remote,'#949095',.038,.012,.087,.027,0);
}
function shelves(p:Group){
  const b=group(p,-4.165,0,-2.914,.05);
  patch(b,.01,.012,0,2.67,1.55,.72);
  box(b,'#88472a',1.745,3.427,.126,0,1.722,-.283);
  for(const k of [-1,1])box(b,cedar,.099,3.503,.787,k*.863,1.768,0,.022,1);
  for(let j=0;j<6;j++){
    const y=.088+j*.68;
    box(b,honey,1.819,.093,.779,0,y,0,.018,1);
    if(j<5)patch(b,0,y+.048,.055,2,.98,.5);
  }
  for(const k of [-1,1])basket(b,k*.396,.139,.073);
  books(b,-.745,.815,.104,7);
  books(b,.478,.815,.087,3,51,true);
  books(b,.31,1.498,.107,4,12);
  plant(b,-.482,1.496,.108,.645,3);
  // 桌面收音机
  const radio=group(b,-.249,2.393,.112,-.08);
  box(radio,'#bd5b40',.9,.42,.317,0,0,0,.082);
  box(radio,'#f0bb79',.525,.304,.045,-.112,0,.152,.019);
  for(let j=0;j<7;j++)box(radio,'#764a3d',.413,.018,.022,-.114,.112-.0373*j,.177,.009);
  for(const sign of [-1,1])cyl(radio,cream,.066,.049,.273,sign*.089,.172).rotation.x=pi/2;
  rod(radio,'#9a7968',.011,[.342,.178,0],[.53,.562,0]);
  books(b,.355,2.176,.057,3,164);
  books(b,-.706,2.855,.026,9,77);
  plant(b,.429,3.533,.1,1.02,2,true);
  // 杂物收纳箱
  box(b,'#b27b47',.619,.411,.612,-.374,3.74,0,.014);
  box(b,'#e9ab64',.639,.072,.624,-.374,3.917,0,.012);
  box(b,'#f1dfbd',.227,.109,.013,-.374,3.745,.31);
}
function lamp(p:Group){
  const b=group(p,-3.092,.005,-1.295);
  cyl(b,walnut,.337,.061,0,.033,0,.353);cyl(b,brass,.212,.058,0,.08,0);
  cyl(b,'#5a3530',.039,1.978,0,1.066,0,.047);
  oval(b,brass,.092,.148,.092,0,1.966,0);
  const n=64,a=new T.CylinderGeometry(.318,.54,.583,n,1,true),q=a.attributes.position;
  for(let i=0;i<q.count;i++)if(i%65%2){q.setX(i,q.getX(i)*.939);q.setZ(i,q.getZ(i)*.939)}
  a.computeVertexNormals();
  const shade=print(512,256,(c,w,h)=>{
    const g=c.createLinearGradient(0,0,0,h);g.addColorStop(0,'#fdac53');g.addColorStop(.65,'#ffefb4');g.addColorStop(1,'#fff9cf');
    c.fillStyle=g;c.fillRect(0,0,w,h);
    for(let i=0;i<n;i++)rect(c,i*8,0,8,h,i%2?'#fff7ba2d':'#c669231e');
    noise(c,w,h,8)
  },true);
  shade.side=T.DoubleSide;mesh(b,a,shade,0,2.34,0);
  ring(b,'#e9994c',.313,.014,0,2.631);ring(b,'#f9c772',.531,.014,0,2.047);
  cyl(b,lit('#fff6b9'),.509,.013,0,2.061);
  cord(b,walnut,.007,[[.202,2.045,.167],[.207,1.921,.17],[.206,1.79,.17]]);
  oval(b,brass,.025,.043,.025,.206,1.78,.17,12);
  glow(b,0,2.175,.356,2.153,'#ffa547',.56);
  patch(b,0,.012,0,1.506,1.05,.49);
  plant(b,.016,.004,.588,1.12,1)
}
function bed(p:Group){
  const b=group(p,-4.268,.005,.978);
  patch(b,0,0,.055,2.933,5.1,.63);
  for(let i of [-1,1])for(let j of [-1,1])box(b,walnut,.12,.338,.12,i*.741,.17,j*1.555,.024);
  box(b,cedar,1.747,.247,3.576,0,.326,0,.056);
  box(b,timber,1.762,1.187,.127,0,.714,-1.74,.056);
  box(b,'#f5dbb6',1.721,.286,3.438,0,.575,0,.133,4);
  const cover=plaid('#779799','#366378','#e5d6b2');
  box(b,cover,1.813,.338,2.434,0,.604,.603,.143,4);
  box(b,'#c1d5bc',1.798,.16,.484,0,.758,-.467,.075,3);
  box(b,'#ffefd2',1.335,.337,.8,-.07,.829,-1.164,.16,4).rotation.x=.19;
  kitty(b,.341,.833,-.945,.854);
  cushion(b,-.418,1.028,-1.253,'#e09061',cream,.773,.24);
  const wall=group(p,-5.11,0,-.47,pi/2);
  art(wall,.12,2.497,0,1.317,1.601,0);
  art(wall,1.387,2.74,0,.794,.974,2);
}
function slippers(p:Group,x:number,z:number,col:string,ry:number){
  const g=group(p,x,.013,z,ry);
  for(const k of [-1,1]){
    const a=group(g,k*.144,0,k*.076,-k*.08);
    patch(a,.01,0,0,.463,.721,.41);
    oval(a,'#854b34',.132,.032,.255,0,.035,0);
    oval(a,cream,.124,.033,.245,0,.051,0);
    oval(a,col,.135,.078,.146,0,.088,-.079);
    box(a,cream,.255,.02,.034,0,.139,.012,.009);
  }
}


function kitchen(p:Group){
  const g=group(p,4.52,0,-.433,-pi/2);
  const door='#99a785',edge='#567461',tray='#fff1da';
  patch(g,0,.011,.08,4.71,2.21,.67);
  box(g,'#684635',3.184,1.11,1.063,0,.555,0);
  box(g,'#587064',3.251,.99,1.133,0,.61,.004,.026);
  box(g,tray,3.401,.133,1.259,0,1.17,.012,.039);
  for(let i=0;i<4;i++){
    const a=i*.804-1.206;
    box(g,door,.78,.942,.073,a,.603,.571,.026);
    box(g,'#839679',.661,.825,.044,a,.606,.602,.02);
    box(g,door,.578,.749,.025,a,.596,.622,.012);
    cyl(g,brass,.046,.082,a+(i%2?-.22:.22),.901,.668,.035,20).rotation.x=pi/2;
  }
  const tiles=print(1024,512,(c,W,H)=>{
    rect(c,0,0,W,H,'#bc9a87');
    const rand=dice(114);for(let j=0;j<6;j++)for(let i=-1;i<8;i++){
      const x=128*i+(j%2)*64,y=86*j;
      rect(c,x,y,125,83,rand()>.42?'#fce2c0':'#eed0b4',5);rect(c,x+4,y+2,113,3,'#fff2d6')
    }noise(c,W,H,11)
  });
  plane(g,tiles,3.55,1.733,0,2.067,-.61);
  // 电饭煲、排气阀和预约屏
  const cooker=group(g,-1.088,1.237,.097,.38);
  const body='#f8e8c9',shade='#846354';
  box(cooker,body,.721,.534,.649,0,.297,0,.193,5);
  box(cooker,shade,.743,.09,.632,0,.512,0,.043);
  box(cooker,body,.748,.166,.664,0,.584,0,.081,3);
  cyl(cooker,shade,.067,.028,.158,.671,-.126);
  box(cooker,'#554445',.392,.171,.052,0,.296,.312,.024);
  const lcd=print(220,92,(c,w,h)=>{rect(c,0,0,w,h,'#302632');text(c,'保温  0:36',110,49,36,'#ffc075')},true);
  plane(cooker,lcd,.338,.128,0,.299,.34);
  patch(cooker,0,.004,0,1.176,.866,.5);
  // 小水槽和弯颈龙头
  box(g,'#9d897b',.904,.027,.706,-.086,1.253,.102,.013);
  box(g,'#695957',.79,.031,.614,-.086,1.255,.102,.015);
  cord(g,'#afa5a1',.036,[[-.07,1.262,-.318],[-.07,1.683,-.318],[-.07,1.761,-.191],[-.07,1.675,-.06]],19);
  // 茶壶和隔热架
  const k=group(g,.988,1.237,.06,-.205);
  cyl(k,ink,.394,.067,0,.035,0);ring(k,'#928274',.283,.029,0,.068);
  vase(k,'#d35e40',[[.018,.078],[.206,.078],[.276,.13],[.316,.32],[.274,.466],[.188,.521],[.018,.521]]);
  cyl(k,ink,.203,.042,0,.522,0,.222);oval(k,walnut,.066,.056,.066,0,.569,0);
  cord(k,ink,.034,[[-.294,.277,0],[-.366,.698,0],[0,.837,0],[.366,.698,0],[.294,.277,0]]);
  rod(k,walnut,.047,[-.215,.831,0],[.215,.831,0]);
  rod(k,'#d56342',.101,[-.245,.265,0],[-.481,.556,0],.061,18);
  // 开放搁架
  for(const y of [2.728,3.531]){
    box(g,honey,3.241,.079,.615,-.059,y,-.294,.034);
    for(const a of [-1,1])rod(g,walnut,.032,[a*1.34,y-.3,-.57],[a*1.34,y-.034,-.056]);
  }
  rod(g,brass,.018,[-1.489,2.463,-.169],[1.252,2.463,-.169]);
  for(let i=0;i<4;i++){
    const j=group(g,i*.447-1.136,2.349,-.142,.021);
    ring(j,brass,.071,.014,0,.048,0,false);
    mug(j,.006,-.148,0,['#ed9b54','#ecded2','#70a196','#ca5539'][i],0,1.193).rotation.z=.327;
  }
  for(let i=0;i<3;i++){
    const jar=group(g,-1.188+i*.53,2.767,-.344);
    cyl(jar,['#f4ce88','#d09364','#98b492'][i],.194,.398,0,.203,0,.182);
    cyl(jar,walnut,.198,.062,0,.425,0,.203);
    plane(jar,print(128,128,(c,W,H)=>{rect(c,0,0,W,H,cream);text(c,'糖茶米'[i],64,67,74,walnut)},false),.169,.164,0,.23,.196);
  }
  plant(g,.81,2.773,-.258,.9,3,true);
  basket(g,.33,3.572,-.347);plant(g,-1.044,3.572,-.32,.985,0,true);
  // 旧冰箱和磁贴
  const b=group(p,4.031,0,-2.807,-.182);
  patch(b,0,.012,0,2.49,2.419,.66);
  box(b,'#89bbae',1.562,2.857,1.316,0,1.508,0,.133);
  box(b,'#56857c',1.542,.077,.25,0,1.91,.636,.028);
  for(const [h,y]of [[1.775,.997],[.997,2.452]]){
    box(b,'#a8d8c3',1.568,h,.204,0,y,.644,.091,4);
    box(b,cream,.081,.572,.128,-.59,y+.046,.778,.039);
  }
  const fridgeLabel=print(514,520,(c,W,H)=>{
    rect(c,0,0,W,H,'#ffedb3');text(c,'302  值日表',256,66,60,'#9b5441');
    line(c,42,114,474,114,5,'#bc8a56');
    const chores=['Claude    浇花','GPT       洗碗','DeepSeek  买菜','Gemini    整理'];
    for(let i=0;i<chores.length;i++){
      text(c,chores[i],49,168+i*84,44,'#614d41','left');
      if(i<chores.length-1)line(c,36,208+i*84,475,208+i*84,3,'#cdb584')
    }
  });
  const f=plane(b,fridgeLabel,.668,.676,.084,2.426,.752);f.rotation.z=.074;
  for(const [x,y,col]of [[-.131,2.699,'#dd6343'],[.544,2.639,'#faa945'],[.379,1.513,'#f89349'],[.516,1.213,cream]] as const)oval(b,col,.062,.062,.021,x,y,.764,13);
  const bag=group(b,.059,2.955,.05);
  basket(bag,-.238,0,0);plant(bag,.392,0,.025,1.069,1,true);
  // 厨房旁的折叠门
  const d=group(p,2.451,0,-3.501);
  box(d,'#774732',1.597,3.403,.144,0,1.7,0,.044);
  box(d,'#c58253',1.434,3.329,.129,0,1.647,.066,.023);
  for(let j=0;j<2;j++){
    box(d,'#9d5738',1.267,1.355,.034,0,.86+j*1.562,.143,.014);
    box(d,'#b5754a',1.169,1.258,.034,0,.86+j*1.562,.164,.014)
  }
  box(d,walnut,.14,.368,.05,.565,1.293,.205,.018);
  rod(d,brass,.038,[.565,1.343,.247],[.565,1.343,.335]);
  rod(d,brass,.032,[.565,1.343,.335],[.36,1.343,.335]);
  cord(d,ink,.01,[[-.38,2.317,.196],[0,2.703,.213],[.38,2.317,.196]]);
  const no=print(512,252,(c,w,h)=>{
    rect(c,0,0,w,h,'#324f51');c.strokeStyle='#eaba6c';c.lineWidth=8;c.strokeRect(12,12,w-24,h-24);
    text(c,'3 0 2',256,126,143,cream);star(c,63,123,21,brass);star(c,445,123,21,brass)
  });
  box(d,walnut,.877,.447,.057,0,2.277,.232,.023);
  plane(d,no,.86,.427,0,2.277,.266);
  oval(d,brass,.031,.031,.025,0,2.703,.22);
  // 墙上老式空调
  box(d,'#ffe7c9',2.123,.648,.469,-.034,3.883,.164,.113,3);
  box(d,'#725f5b',1.856,.126,.075,-.036,3.701,.371,.041);
  box(d,'#c5a485',1.82,.029,.114,-.036,3.677,.428,.011).rotation.x=.42;
  oval(d,lit('#a0ffb2'),.022,.013,.012,.742,3.86,.409,10);
  slippers(p,2.38,-2.323,'#538487',.26);
}
function curtains(p:Group,x:number,y:number,z:number,sign:number){
  const g=group(p,x,y,z);
  const n=50,j=36;
  const a=new T.PlaneGeometry(1,1,n,j);const pos=a.attributes.position;
  for(let l=0;l<=j;l++)for(let i=0;i<=n;i++){
    const t=i/n,k=l/j,f=1-.58*Math.exp(-(((k-.68)*5.1)**2)),wave=cos(t*11*pi+k);
    pos.setXYZ(l*(n+1)+i,sign*(.314-.874*f*t),-k*2.884+.021*k*wave,.091*wave+sin(k*pi)*.066+.118*(1-f));
  }
  a.computeVertexNormals();
  const curtain=print(512,768,(c,w,h)=>{
    rect(c,0,0,w,h,'#c98a59');
    for(let i=0;i<32;i++)rect(c,i*16,0,i%2?2:5,h,'#ffe5a42a');
    for(let i=0;i<2;i++)rect(c,0,706+i*21,w,9,'#f0c27d');
    weave(c,w,h);
  });curtain.side=T.DoubleSide;
  mesh(g,a,curtain);
  box(g,'#a65533',.46,.128,.322,sign*.136,-1.948,.087,.055).rotation.z=sign*.12;
  cord(g,brass,.014,[[sign*.054,-1.924,.245],[sign*.16,-2.109,.218],[sign*.126,-2.267,.17]]);
  cyl(g,brass,.034,.142,sign*.126,-2.28,.167,.061);
  for(let i=0;i<6;i++)ring(g,walnut,.064,.011,sign*(.274-i*.144),.04,0,false).rotation.y=pi/2;
}
function windowScene(p:Group,live:Group){
  const b=group(p,-.832,0,-3.472);
  box(b,'#85452c',4.582,2.931,.217,0,2.632,0,.076,3);
  const night=city(false),day=city(true);
  const view=new T.MeshBasicMaterial({map:night});
  plane(b,view,4.314,2.665,0,2.638,.117);
  // 窗上的水迹使用两层不同速度的细雨和固定的小水珠
  const wet=group(live,-.832,2.638,-3.342);
  const drops=canvas(1024,640,(c,w,h)=>{
    const rand=dice(190);
    for(let i=0;i<811;i++){
      const x=rand()*w,y=rand()*h,r=rand()**2*2.36+.46;
      dot(c,x,y,r,'#1f215b49');dot(c,x-r*.21,y+r*.49,r*.59,'#d9f5ff87');
      if(i%13===0)line(c,x,y,x+1.3,y-24-rand()*60,1.35,'#e5f6ff48')
    }
  });
  plane(wet,new T.MeshBasicMaterial({map:drops,transparent:true,depthWrite:false}),4.307,2.646,0,0,.028);
  const rains=[0,1].map(i=>{
    const rain=canvas(1024,768,(c,w,h)=>{
      const rand=dice(94+i*92);for(let j=0;j<249;j++){
        const x=rand()*w,y=rand()*h,len=(.26+rand())*(i?32:20);
        line(c,x,y,x-len*.22,y+len,i?1.7:1,i?'#effaff6b':'#cceeff56')
      }
    });
    rain.wrapS=rain.wrapT=T.RepeatWrapping;
    plane(wet,new T.MeshBasicMaterial({map:rain,transparent:true,depthWrite:false}),4.302,2.637,0,0,.001+i*.002);
    return rain
  });
  for(let i=-1;i<=1;i++){
    box(b,walnut,.076,2.684,.106,i*1.085,2.633,.206,.012);
    box(b,'#d39158',.019,2.684,.015,i*1.085-.035,2.633,.267)
  }
  box(b,walnut,4.362,.069,.099,0,3.367,.214,.011);
  box(b,honey,4.861,.161,.691,0,1.239,.174,.046);
  box(b,cedar,4.543,.222,.25,0,1.088,.058,.044);
  rod(b,walnut,.036,[-2.786,4.172,.294],[2.786,4.172,.294]);
  for(const k of [-1,1]){
    oval(b,brass,.081,.074,.074,k*2.754,4.172,.294);
    curtains(b,k*2.125,4.134,.294,k)
  }
  // 串灯弧线避开窗框中心
  const lightMat=lit('#ffeab1',1.47);
  for(let j=-1;j<=1;j+=2){
    const points:P[]=[];
    for(let i=0;i<=22;i++){
      const t=i/22,x=(j<0?-2.602:0)+2.602*t,y=4.115-.493*sin(pi*t);
      points.push([x,y,.564]);
      if(i%2){
        const d=.037+.04*(i%3);
        cyl(b,'#5a3525',.017,d,x,y-d*.5,.564,.019,8);
        oval(b,lightMat,.044,.059,.044,x,y-d-.028,.564,10);
        glow(b,x,y-d-.028,.601,.603,'#ffae43',.87);
      }
    }
    cord(b,'#56302c',.011,points,42,5)
  }
  plant(b,-1.82,1.321,.353,.759,3);
  plant(b,1.838,1.325,.376,.805,0,true);
  books(b,1.415,1.322,.31,3,15);
  return {set(daytime:boolean){view.map=daytime?day:night;wet.visible=!daytime;lightMat.color.set(daytime?'#fff1b8':'#ffdf8a').multiplyScalar(daytime?1:2.12)},
    tick(t:number){rains.forEach((tex,i)=>{const f=t*(i?.98:.61);tex.offset.set(f*.162%1,f%1)})}};
}


function corner(p:Group){
  const g=group(p,2.992,.035,-.711,-.44);
  box(g,honey,1.043,.087,.941,0,.773,0,.043);
  for(const i of [-1,1])for(const k of [-1,1])rod(g,walnut,.047,[i*.486,0,k*.363],[i*.385,.761,k*.33],.072);
  box(g,cedar,.841,.045,.736,0,.202,0,.02);books(g,-.203,.231,.073,3,14,true);
  mug(g,.229,.818,.209,'#799b9a',-.3);
  plant(g,.214,.821,-.213,.689,0);
  const lamp=group(g,-.217,.82,-.014);
  cyl(lamp,'#935037',.157,.054,0,.028,0,.182);
  cyl(lamp,brass,.028,.334,0,.195,0);
  const cap=lit('#ffe09a',1.36);
  vase(lamp,cap,[[0,.313],[.319,.313],[.307,.393],[.262,.484],[.174,.555],[.079,.586],[0,.592]]);
  ring(lamp,'#e69444',.311,.013,0,.314);
  oval(lamp,brass,.056,.036,.054,0,.59,0);
  glow(lamp,0,.287,.135,1.378,'#ff9d42',.66);
  patch(g,0,.004,0,1.921,1.562,.55);
  const c=group(p,3.36,.042,1.472,-.57);
  box(c,'#a76137',1.234,.326,1.125,0,.19,0,.157,4);
  box(c,'#e99b57',1.244,.267,1.162,0,.344,0,.126,4);
  cushion(c,.162,.674,-.23,'#ffe4af',brass,.69,-.19);
  kitty(c,-.1,.46,.062,.678);
  patch(c,0,.003,0,2.104,2.08,.57);
}
export function house(scene:T.Scene){
  const p=group(scene),live=group(scene);
  const wood=oak();
  shell(p);sofa(p);table(p,wood);shelves(p);lamp(p);bed(p);kitchen(p);corner(p);
  const sky=windowScene(p,live);
  // Gemini 的淡蓝紫星纹圆软垫（位于床、沙发与茶几之间的温馨角落）
  const matG=group(p,-2.52,.036,.92);
  cyl(matG,'#8f86dc',.76,.042,0,.021,0,.74,32);
  cyl(matG,'#d9d2ff',.69,.028,0,.034,0,.67,32);
  ring(matG,'#ffb4ea',.66,.012,0,.048);
  patch(matG,0,.003,0,1.8,1.8,.52);
  slippers(p,-3.253,2.808,'#e48754',.42);
  plant(p,-3.918,.014,3.266,1.66,2);
  plant(p,4.708,.014,2.616,2.66,1);
  batch(p);releaseTemplates();
  const hemi=put(scene,new T.HemisphereLight('#ffe8ee','#e6abb4',1.29));
  const key=put(scene,new T.DirectionalLight('#ffdfa8',1.276),-2.5,4.22,3.55);
  key.castShadow=true;key.shadow.mapSize.set(1536,1536);Object.assign(key.shadow.camera,{near:.1,far:18,left:-6,right:6,bottom:-5,top:5});
  key.shadow.normalBias=.018;key.shadow.bias=-.00035;key.shadow.radius=2.4;
  const l=put(scene,new T.PointLight('#ffab4e',7.1,5.8,1.68),-3.092,2.069,-1.196);
  const r=put(scene,new T.PointLight('#ffb455',4.43,4,1.68),2.751,1.151,-.64);
  const skyLight=put(scene,new T.PointLight('#659aff',7.8,7.1,1.39),-.31,2.913,-2.519);
  const fill=put(scene,new T.PointLight('#ffd793',3.86,4.33,1.68),.017,2.852,1.05);
  return {set(day:boolean){
    sky.set(day);hemi.intensity=day?1.973:.68;hemi.color.set(day?'#fffaf8':'#d8c4ff');
    key.intensity=day?1.98:.658;key.color.set(day?'#fff3d3':'#ffdfa8');
    skyLight.intensity=day?11.3:8.7;skyLight.color.set(day?'#aee4ff':'#659aff');
    fill.intensity=day?1.76:5.263;l.intensity=day?.69:6.154;r.intensity=day?.42:2.416
  },tick(t:number){sky.tick(t)}}
}

