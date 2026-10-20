// A small spring-driven jacket tail in bind space. The lower vertices are
// extended and kept outside the trouser envelope before skinning, so the hem
// remains attached to the authored torso/leg bones through every animation.
const CENTER_X = -3.44;
const BINS = 32;
const angleBin = (x,y) => Math.min(BINS-1,Math.floor(((Math.atan2(y,x-CENTER_X)+Math.PI)/(2*Math.PI))*BINS));
const clamp = (n,a,b) => Math.max(a,Math.min(b,n));

export function createJacketHem(surface,pants=[]) {
  const envelope=new Float32Array(BINS);
  for(const part of pants)for(let i=0;i<part.positions.length;i+=3){
    const x=part.positions[i],y=part.positions[i+1],z=part.positions[i+2];
    if(z<24||z>41)continue;
    const bin=angleBin(x,y),radius=Math.hypot(x-CENTER_X,y);
    envelope[bin]=Math.max(envelope[bin],radius);
  }
  const safe=new Float32Array(BINS);
  for(let i=0;i<BINS;i++)safe[i]=Math.max(envelope[i],envelope[(i+BINS-1)%BINS],envelope[(i+1)%BINS])+1.65;
  const base=Float32Array.from(surface.positions),positions=base.slice(),weights=new Float32Array(base.length/3);
  let changed=0;
  for(let i=0;i<weights.length;i++){
    const o=i*3,z=base[o+2],w=clamp((41-z)/16,0,1);
    if(w<=0)continue;
    weights[i]=w;changed++;
    const x=base[o]-CENTER_X,y=base[o+1],r=Math.hypot(x,y),min=safe[angleBin(base[o],base[o+1])];
    const fitted=r+Math.max(0,min-r)*w;
    if(r>.001){base[o]=CENTER_X+x*fitted/r;base[o+1]=y*fitted/r;}
    base[o+2]-=1.45*w*w;
  }
  positions.set(base);
  let offset=0,velocity=0;
  function step(dt,speed=0){
    const delta=clamp(Number.isFinite(dt)?dt:0,0,.05),wind=clamp((Number.isFinite(speed)?speed:0)*.003,0,.6);
    velocity+=(wind-offset)*26*delta;velocity*=Math.exp(-8*delta);offset+=velocity*delta;
    for(let i=0;i<weights.length;i++){
      const o=i*3,w=weights[i];if(!w)continue;
      const x=base[o]-CENTER_X,y=base[o+1],r=Math.hypot(x,y),flutter=offset*w*w;
      const nx=x+flutter,ny=y+flutter*.25,min=safe[angleBin(base[o],base[o+1])]*w+r*(1-w),nr=Math.hypot(nx,ny);
      const k=nr>0&&nr<min?min/nr:1;
      positions[o]=CENTER_X+nx*k;positions[o+1]=ny*k;
    }
    return positions;
  }
  step(0);
  return {positions,base,weights,changed,step};
}
