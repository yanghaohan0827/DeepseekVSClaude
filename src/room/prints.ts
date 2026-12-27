import * as T from 'three';
import {canvas,print,Brush,dice,pi,tau,sin,cos} from './kit';
export function dot(c:Brush,x:number,y:number,r:number,col:string){
  c.fillStyle=col;c.beginPath();c.arc(x,y,r,0,tau);c.fill()
}
export function rect(c:Brush,x:number,y:number,w:number,h:number,col:string,r=0){
  c.fillStyle=col;if(!r)c.fillRect(x,y,w,h);else{c.beginPath();c.roundRect(x,y,w,h,r);c.fill()}
}
export function line(c:Brush,x:number,y:number,u:number,v:number,w:number,col:string){
  c.lineWidth=w;c.strokeStyle=col;c.beginPath();c.moveTo(x,y);c.lineTo(u,v);c.stroke()
}
export function text(c:Brush,s:string,x:number,y:number,px:number,col:string,align:CanvasTextAlign='center',font='sans-serif'){
  c.fillStyle=col;c.textBaseline='middle';c.textAlign=align;c.font='bold '+px+'px '+font;c.fillText(s,x,y);
}
export function star(c:Brush,x:number,y:number,r:number,col:string,n=4){
  c.fillStyle=col;c.beginPath();
  for(let i=0;i<2*n;i++){const a=pi*i/n,s=i%2?r*.43:r;c.lineTo(x+sin(a)*s,y-cos(a)*s)}
  c.closePath();c.fill()
}
export function noise(c:Brush,w:number,h:number,strength=7){
  const pixels=c.getImageData(0,0,w,h),seed=dice(122);
  for(let i=0;i<pixels.data.length;i+=4){
    const s=(seed()-.5)*strength;
    for(let j=0;j<3;j++)pixels.data[i+j]+=s;
  }
  c.putImageData(pixels,0,0)
}
export function weave(c:Brush,w:number,h:number){
  for(let i=0;i<w;i+=4)rect(c,i,0,1,h,'#4e23261c');
  for(let i=0;i<h;i+=4)rect(c,0,i,w,1,'#fff5b32b');
  noise(c,w,h,12)
}
export function oak(floor=false){
  const rand=dice(floor?29:5);
  const map=canvas(1536,floor?1536:512,(c,w,h)=>{
    const height=floor?96:512;
    for(let j=0;j<h;j+=height){
      const step=floor?520:w;
      for(let x=floor?-Math.floor(rand()*470):0;x<w;x+=step){
        c.save();c.beginPath();c.rect(x,j,step,height);c.clip();
        const light=57+rand()*8;
        rect(c,x,j,step,height,'hsl('+(24+rand()*5)+' 50% '+light+'%)');
        const knotX=x+step*rand(),knotY=j+height*rand();
        for(let k=0;k<height*1.4;k++){
          const y=j+rand()*height,x0=x+rand()*(step+100)-130,a=rand()*8,t=rand()*tau;
          c.strokeStyle=rand()<.4?'#ffddad28':'#70351123';c.lineWidth=rand()*2.6+.3;c.beginPath();
          const end=x0+step*(.04+rand()*.8);
          for(let u=x0;u<end;u+=6){
            const dy=y-knotY,warp=(u-knotX)*.28;
            c.lineTo(u,y+sin(u/80+t)*a+sin(u/31+t)*1.2+dy*Math.exp(-(dy*dy+warp*warp)/320)*1.3)
          }
          c.stroke()
        }
        if(floor){rect(c,x,j,step,3,'#904826');rect(c,x,j+3,step,2,'#ffe4bd73');rect(c,x,j,2,height,'#74361fb8')}
        c.restore();
      }
    }
    noise(c,w,h,10)
  });
  return new T.MeshLambertMaterial({map});
}
export function plaid(col:string,stripe:string,cream:string){
  return print(512,512,(c,w,h)=>{
    rect(c,0,0,w,h,col);
    for(let i=0;i<2;i++){
      c.translate(w,0);c.rotate(pi/2);
      for(let x=0;x<w;x+=128){
        rect(c,x+5,0,42,h,stripe+'88');
        rect(c,x+54,0,5,h,stripe+'88');
        rect(c,x+96,0,9,h,cream+'bd');
        rect(c,x+109,0,2,h,cream);
      }
    }
    weave(c,w,h);
  })
}
export function carpet(){
  return print(1536,896,(c,w,h)=>{
    const rust='#ba5341',ivory='#f4d594',coral='#de8060',blue='#264b58';
    rect(c,0,0,w,h,blue);
    for(const [s,col]of [[9,ivory],[14,rust],[26,coral],[30,rust],[99,blue],[110,ivory],[115,coral],[120,rust]] as const)rect(c,s,s,w-2*s,h-2*s,col);
    function diamond(x:number,y:number,r:number,col:string){
      c.save();c.translate(x,y);c.rotate(pi/4);rect(c,-r*.68,-r*.68,r*1.36,r*1.36,col);c.restore()
    }
    for(let j=0;j<4;j++){
      c.save();c.translate(j===1||j===2?w:0,j>1?h:0);c.rotate(j*pi/2);
      for(let x=64;x<(j%2?h:w)-32;x+=64){
        diamond(x,64,33,ivory);diamond(x,64,22,blue);diamond(x,64,9,coral);
        diamond(x+32,42,6,ivory);diamond(x+32,86,6,ivory)
      }
      c.restore();
    }
    for(let y=0;y<7;y++)for(let x=0;x<=12;x++){
      let xx=192+x*96,yy=160+y*96;
      if((x+y)%2===0){diamond(xx,yy,28,coral);diamond(xx,yy,18,rust);diamond(xx,yy,6,ivory)}
      else star(c,xx,yy,11,ivory);
    }
    for(let j=-1;j<=1;j++){
      const xx=w/2+j*424;
      diamond(xx,h/2,216,ivory);diamond(xx,h/2,204,blue);diamond(xx,h/2,176,coral);
      diamond(xx,h/2,161,rust);star(c,xx,h/2,133,ivory,8);star(c,xx,h/2,89,blue,8);dot(c,xx,h/2,22,rust)
    }
    weave(c,w,h);
  })
}
export function city(day:boolean){
  const rnd=dice(723);
  return canvas(1920,1024,(c,w,h)=>{
    const sky=c.createLinearGradient(0,0,0,h);
    const colors=day?['#408ad3','#69c8ee','#cdf7ff','#fff9d5']:['#11194b','#344da0','#986bb5','#ff997e'];
    colors.forEach((s,i)=>sky.addColorStop(i*.222,s));sky.addColorStop(1,day?'#ffe4b2':'#6f4b9e');
    c.fillStyle=sky;c.fillRect(0,0,w,h);
    if(day){
      for(let i=0;i<16;i++){
        const x=rnd()*w,y=90+rnd()*380;
        for(let j=0;j<19;j++){
          const r=rnd()*60+12;c.fillStyle='#fffcee8a';c.beginPath();
          c.ellipse(x+rnd()*350,y-r*.5,r*2,r*.65,0,0,tau);c.fill();
        }
      }
    }else{
      for(let i=0;i<120;i++)dot(c,rnd()*w,rnd()*470,rnd()*1.7+.6,'#eaf5ff8a');
      for(let i=0;i<22;i++){
        const y=100+rnd()*380,x=rnd()*w;
        c.fillStyle='#586ac530';c.beginPath();c.ellipse(x,y,90+rnd()*450,6+rnd()*21,-.074,0,tau);c.fill();
      }
    }
    const haze=(x:number,y:number,r:number,col:string)=>{
      const g=c.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,col);g.addColorStop(1,col.slice(0,7)+'00');c.fillStyle=g;c.fillRect(x-r,y-r,2*r,2*r);
    };
    if(!day){
      haze(1212,168,228,'#96d8ff77');dot(c,1212,168,50,'#fff8d8');
      dot(c,1196,147,50,'#4159a3');
    }
    // 屋顶、水塔和远处的发射塔分层绘制，窗外的点灯密度随时段变化。
    for(let depth=0;depth<4;depth++){
      const colors=day?['#afc4dd','#98b2ce','#7998b5','#597896']:['#6c64a1','#424b88','#293568','#1c244d'];
      const col=colors[depth];
      for(let x=-30;x<w;){
        const W=40+rnd()*80+depth*22,y=480+depth*127-rnd()*(190+depth*54);
        rect(c,x,y,W,h-y,col);rect(c,x+W*.76,y,W*.24,h-y,'#12173841');
        rect(c,x-3,y,W+6,6,col);rect(c,x+W*.26,y-13,W*.34,14,col);
        if(rnd()>.57){
          line(c,x+20,y,x+20,y-45,3,col);line(c,x+6,y-37,x+35,y-37,3,col);
          if(!day)dot(c,x+20,y-45,2.8,'#ff8c82');
        }
        const ww=5+depth*2,hh=7+depth*2;
        for(let a=x+10;a<x+W-ww;a+=ww+9)for(let b=y+16;b<h;b+=hh+11){
          const color=day?(rnd()>.38?'#ffffff4b':'#3c57772e'):(rnd()<.332?['#ffd69b','#ffc887','#9adffb','#ffdce9'][Math.floor(rnd()*4)]:'#648dd351');
          rect(c,a,b,ww,hh,color);
          if(!day&&color.length===7)haze(a+ww/2,b+hh/2,ww*1.6,color+'69')
        }
        x+=W+5+rnd()*14;
      }
      if(depth===1){
        const x=568,y=126,metal=day?'#9185a5':'#3c3469',bulb=day?'#fceddc':'#ffab85';
        for(const s of [-1,1]){
          line(c,x+s*5,y+27,x+s*37,y+273,9,metal);
          line(c,x+s*37,y+273,x+s*105,y+540,17,metal);
          for(let j=1;j<13;j++)line(c,x+s*3*j,y+j*21,x-s*3*(j+1),y+j*21+21,4,metal);
        }
        line(c,x,y-72,x,y+52,6,metal);rect(c,x-17,y,34,28,metal);rect(c,x-47,y+143,94,26,metal);rect(c,x-62,y+267,124,27,metal);
        for(const d of [4,151,275])rect(c,x-d*.2-8,y+d,16+d*.4,7,bulb);
        dot(c,x,y-72,5,bulb);haze(x,y-72,24,'#ff6b8199');
      }
      if(!day){
        haze(30,560,510,'#9485ef61');haze(1730,490,540,'#7299ec57');
      }
    }
    for(let i=0;i<3;i++){
      c.beginPath();c.moveTo(-10,530+i*35);c.quadraticCurveTo(1040,860+i*45,1950,385+i*52);
      c.strokeStyle=day?'#354b6280':'#161d42b3';c.lineWidth=4;c.stroke()
    }
    if(!day)for(let i=0;i<120;i++){
      let x=rnd()*w,y=rnd()**.5*h;const r=4+rnd()*22;
      haze(x,y,r,rnd()>.6?'#ffc38394':'#8acbff8c');
    }
    noise(c,w,h,8);
    // 薄雾玻璃将远景软化，角色保持清晰。
    c.filter=day?'blur(1.6px)':'blur(3.6px)';c.drawImage(c.canvas,0,0);c.filter='none';
  })
}

