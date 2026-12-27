import * as T from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const pi=Math.PI, tau=pi*2, sin=Math.sin,cos=Math.cos;
export type Paint=string|T.Material;
export type P=[number,number,number];
export type Group=T.Object3D;
export type Brush=CanvasRenderingContext2D;
export const v=(...xyz:P)=>new T.Vector3(...xyz);
export const mix=T.MathUtils.lerp;
export const ease=(x:number)=>T.MathUtils.smoothstep(x,0,1);
export function dice(seed:number){
  return ()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed/4294967296};
}
const mats=new Map<string,T.Material>();
const shapes=new Map<string,T.BufferGeometry>();
export function ink(col:string){
  if(!mats.has(col))mats.set(col,new T.MeshLambertMaterial({color:col}));
  return mats.get(col)!;
}
export function lit(color:string, strength=1){
  return new T.MeshBasicMaterial({color:new T.Color(color).multiplyScalar(strength)});
}
export function canvas(w:number,h:number,fn:(c:Brush,w:number,h:number)=>void){
  const el=document.createElement('canvas');el.width=w;el.height=h;
  const ctx=el.getContext('2d')!;fn(ctx,w,h);
  const map=new T.CanvasTexture(el);
  map.colorSpace=T.SRGBColorSpace;map.anisotropy=4;
  return map;
}
export function print(w:number,h:number,fn:(c:Brush,w:number,h:number)=>void,bright=false,cut=false){
  const map=canvas(w,h,fn);
  const cfg={map,alphaTest:cut?.38:0};
  return bright ? new T.MeshBasicMaterial(cfg):new T.MeshLambertMaterial(cfg);
}
function cached(id:string,make:()=>T.BufferGeometry){
  if(!shapes.has(id))shapes.set(id,make());return shapes.get(id)!;
}
export function put<TObj extends T.Object3D>(parent:Group,obj:TObj,x=0,y=0,z=0){
  obj.position.set(x,y,z);parent.add(obj);return obj;
}
export function group(parent:Group,x=0,y=0,z=0,ry=0){
  const g=put(parent,new T.Group(),x,y,z);g.rotation.y=ry;return g;
}
export function mesh(p:Group,shape:T.BufferGeometry,m:Paint,x=0,y=0,z=0){
  const obj=put(p,new T.Mesh(shape,typeof m==='string'?ink(m):m),x,y,z);
  obj.castShadow=obj.receiveShadow=!(obj.material as T.MeshBasicMaterial).isMeshBasicMaterial && !obj.material.transparent;
  return obj;
}
export function box(p:Group,m:Paint,w:number,h:number,d:number,x=0,y=0,z=0,r=0,segs=2){
  const geo=r?cached('round'+[w,h,d,r,segs],()=>new RoundedBoxGeometry(w,h,d,segs,r)):
  cached('unit',()=>new T.BoxGeometry());
  const a=mesh(p,geo,m,x,y,z);if(!r)a.scale.set(w,h,d);
  return a;
}
export function oval(p:Group,m:Paint,w:number,h:number,d:number,x=0,y=0,z=0,n=20){
  const a=mesh(p,cached('sphere'+n,()=>new T.SphereGeometry(1,n,Math.floor(n*.7))),m,x,y,z);
  a.scale.set(w,h,d);return a;
}
export function cyl(p:Group,m:Paint,r:number,h:number,x=0,y=0,z=0,base=r,n=32){
  const g=cached('cyl'+[r,base,n],()=>new T.CylinderGeometry(r,base,1,n));
  const a=mesh(p,g,m,x,y,z);a.scale.y=h;return a;
}
export function ring(p:Group,m:Paint,r:number,t:number,x=0,y=0,z=0,flat=true){
  const a=mesh(p,cached('torus'+[r,t],()=>new T.TorusGeometry(r,t,8,40)),m,x,y,z);
  if(flat)a.rotation.x=pi/2;return a;
}
export function rod(p:Group,m:Paint,r:number,a:P,b:P,end=r,n=10){
  const from=v(...a),to=v(...b),cen=from.clone().lerp(to,.5);
  const obj=cyl(p,m,end,from.distanceTo(to),cen.x,cen.y,cen.z,r,n);
  obj.quaternion.setFromUnitVectors(v(0,1,0),to.sub(from).normalize());
  return obj;
}
export function cord(p:Group,m:Paint,r:number,points:P[],steps=16,n=7){
  const path=new T.CatmullRomCurve3(points.map(a=>v(...a)));
  return mesh(p,new T.TubeGeometry(path,steps,r,n,false),m);
}
export function vase(p:Group,m:Paint,xy:[number,number][],x=0,y=0,z=0,n=32){
  return mesh(p,new T.LatheGeometry(xy.map(k=>new T.Vector2(...k)),n),m,x,y,z);
}
export function plane(p:Group,m:Paint,w:number,h:number,x:number,y:number,z:number,flat=false){
  const a=mesh(p,cached('plane',()=>new T.PlaneGeometry()),m,x,y,z);
  a.scale.set(w,h,1);if(flat)a.rotation.x=-pi/2;
  a.castShadow=false;return a;
}
const fading=canvas(128,128,c=>{
  const g=c.createRadialGradient(64,64,0,64,64,64);
  for(const [t,a]of [[0,1],[.16,.91],[.32,.72],[.54,.39],[.8,.09],[1,0]])g.addColorStop(t,'rgba(255,255,255,'+a+')');
  c.fillStyle=g;c.fillRect(0,0,128,128);
});
export function patch(p:Group,x:number,y:number,z:number,w:number,h:number,alpha=.5,color='#33172e',flat=true,additive=false){
  const mat=new T.MeshBasicMaterial({map:fading,color,transparent:true,opacity:alpha,depthWrite:false,
    blending:additive?T.AdditiveBlending:T.NormalBlending});
  const obj=plane(p,mat,w,h,x,y,z,flat);obj.renderOrder=additive?4:1;
  return obj;
}
const bloomTexture=canvas(128,128,c=>{
  const g=c.createRadialGradient(64,64,0,64,64,64);
  for(const [t,a]of [[0,1],[.095,.73],[.25,.35],[.52,.122],[.8,.026],[1,0]])g.addColorStop(t,'rgba(255,255,255,'+a+')');
  c.fillStyle=g;c.fillRect(0,0,128,128);
});
export function glow(p:Group,x:number,y:number,z:number,r:number,color='#ffbb6a',opacity=.65){
  const a=put(p,new T.Sprite(new T.SpriteMaterial({map:bloomTexture,color,blending:T.AdditiveBlending,opacity,transparent:true,depthWrite:false})),x,y,z);
  a.renderOrder=6;a.scale.setScalar(r);return a;
}
// 按表面材质合批，保留每个静物的颜色、法线和阴影。动画物件放在另一个组里。
export function batch(root:T.Group){
  root.updateWorldMatrix(true,true);
  const inverse=root.matrixWorld.clone().invert();
  const lists=new Map<string,{mat:T.Material,geos:T.BufferGeometry[],cast:boolean}>();
  const flat=new T.MeshLambertMaterial({vertexColors:true});
  const old:T.Mesh[]=[];
  root.traverse(o=>{
    if(!(o instanceof T.Mesh)||o.material.transparent||Array.isArray(o.material))return;
    const mat=o.material, solid=mat.isMeshLambertMaterial&&!mat.map&&!mat.emissive.getHex()&&mat.side===T.FrontSide;
    const key=(solid?'solid':mat.uuid)+o.castShadow;
    if(!lists.has(key))lists.set(key,{mat:solid?flat:mat,geos:[],cast:o.castShadow});
    const geo:T.BufferGeometry=o.geometry.index?o.geometry.toNonIndexed():o.geometry.clone();
    geo.applyMatrix4(inverse.clone().multiply(o.matrixWorld));
    if(solid){
      const count=geo.attributes.position.count,arr=new Float32Array(count*3);
      for(let i=0;i<count;i++)mat.color.toArray(arr,3*i);
      geo.setAttribute('color',new T.BufferAttribute(arr,3));
      geo.deleteAttribute('uv');
    }
    lists.get(key)!.geos.push(geo);old.push(o);
  });
  for(const m of old)m.removeFromParent();
  for(const {mat,geos,cast} of lists.values()){
    const g=mergeGeometries(geos);
    if(!g)throw Error('房间静态几何体合并失败');
    const a=mesh(root,g,mat);a.castShadow=cast;
    geos.forEach(e=>e.dispose());
  }
}
export function releaseTemplates(){shapes.clear();mats.clear()}

