import * as T from 'three';
import {Group, group,dice,canvas,sin,cos,tau,put} from './kit';
import type {Resident} from './actors';

// 热气从杯口、米饭和电饭煲上方升起，常驻粒子不受屏幕分辨率影响。
export function atmosphere(scene:T.Scene,trio:Resident[]){
  const texture=canvas(64,64,(c)=>{
    const g=c.createRadialGradient(32,32,0,32,32,32);
    g.addColorStop(0,'#fff');g.addColorStop(.29,'#ffffff9c');g.addColorStop(1,'#ffffff00');c.fillStyle=g;c.fillRect(0,0,64,64);
  });
  const steam:Array<(t:number)=>void>=[];
  function spout(root:Group,x:number,y:number,z:number,strength:number){
    const particles=group(root,x,y,z);
    for(let i=0;i<7;i++){
      const m=new T.SpriteMaterial({map:texture,transparent:true,opacity:.17,color:'#fff6ea',depthWrite:false});
      const a=put(particles,new T.Sprite(m));
      steam.push(t=>{
        const f=(t*.459+i/7)%1;
        a.position.set(sin(f*7+t*2)*(.02+.064*f),f*.39+.038,cos(t*1.11+i)*.029);
        a.scale.set(.104+f*.083,.137+f*.173,1);
        m.opacity=strength*.197*sin(f*Math.PI);
      })
    }
  }
  spout(scene,-.892,.796,1.256,.79);
  spout(trio[2].pieces[0],0,.308,0,.395);
  spout(scene,4.375,1.928,-1.361,.69);
  const count=62,positions=new Float32Array(3*count),rand=dice(72);
  const dust=new T.BufferGeometry();
  const pos=new T.BufferAttribute(positions,3);
  dust.setAttribute('position',pos);
  const particles=new T.Points(dust,new T.PointsMaterial({map:texture,size:.039,color:'#ffefc1',transparent:true,depthWrite:false,opacity:.58,blending:T.AdditiveBlending}));
  particles.frustumCulled=false;scene.add(particles);
  const origins=Array.from({length:count},()=>[rand()*8-4,rand()*3.75,rand()*3.7-1.93]);
  return (t:number)=>{
    for(const f of steam)f(t);
    for(let i=0;i<count;i++){
      const [x,y,z]=origins[i];
      pos.setXYZ(i,x+.086*sin(t*.7+i)+.27*cos(y+t*.21),(y+.043*t)%4,z+.099*sin(t*.4+i*3.9));
    }
    pos.needsUpdate=true;
  }
}

// 只合成无旋律的窗外雨声、白天的微风，首次主动点按才创建音频上下文。
export class WindowSound{
  private ctx?:AudioContext;
  private gain?:GainNode;
  private filter?:BiquadFilterNode;
  private suspended=false;
  active=false;
  private init(){
    const ctx=this.ctx=new AudioContext(),gain=this.gain=ctx.createGain();
    const buf=ctx.createBuffer(2,Math.floor(ctx.sampleRate*6.913),ctx.sampleRate);
    for(let ch=0;ch<2;ch++){
      const data=buf.getChannelData(ch),rand=dice(392+ch);
      let a=0,b=0;
      for(let i=0;i<data.length;i++){
        const n=rand()*2-1;
        a=.996*a+.056*n;b=.947*b+.188*n;
        data[i]=.27*(a+b+n*.38)*(.81+.13*sin(2*tau*i/data.length+ch)+.06*sin(7*tau*i/data.length+ch));
      }
    }
    const noise=ctx.createBufferSource();noise.buffer=buf;noise.loop=true;
    const filter=this.filter=ctx.createBiquadFilter();filter.type='lowpass';filter.Q.value=.17;
    gain.gain.value=0;noise.connect(filter).connect(gain).connect(ctx.destination);noise.start();
  }
  async toggle(day:boolean){
    if(!this.ctx)this.init();
    await this.ctx!.resume();
    this.active=!this.active;this.update(day);
  }
  setSuspended(suspended:boolean,day:boolean){
    this.suspended=suspended;this.update(day);
  }
  update(day:boolean){
    if(!this.ctx)return;const now=this.ctx.currentTime;
    this.filter!.frequency.setTargetAtTime(day?650:7100,now,.18);
    this.gain!.gain.setTargetAtTime(this.active&&!document.hidden&&!this.suspended?(day?.117:.24):0,now,.137);
  }
}
