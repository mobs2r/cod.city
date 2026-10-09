// An art preview only: clip cadence is not an authoritative combat fire rate.
// Play a single source-sized magazine, one reload, then hold the idle pose.
export class WeaponPreviewSequence {
  constructor(controller,{enabled=true,leadIn=.45}={}) {
    this.controller=controller;this.pack=controller.sampler.pack;this.actions=controller.actions??this.pack.actions??{};
    this.capacity=this.pack.variant?.clipSize??0;this.shots=0;this.reloads=0;this.phase='hold';this.remaining=0;this.done=true;
    this.hold();
    if(enabled&&Number.isInteger(this.capacity)&&this.capacity>0&&this.capacity<=1000&&this.actions.fire&&(this.actions.reload_empty||this.actions.reload)) {
      this.phase='ready';this.remaining=leadIn;this.done=false;
    }
  }
  hold() {this.controller.empty=false;this.controller.ads=false;this.controller.play('idle');this.snapshot=this.controller.update(0);}
  start(action,timing) {
    this.controller.empty=false;
    const duration=Number.isInteger(timing)&&timing>0?timing/1000:null;
    this.controller.play(action,{duration});this.remaining=this.controller.duration;this.snapshot=this.controller.update(0);
  }
  next() {
    if(this.shots<this.capacity) {
      this.phase='fire';this.shots++;
      this.start(this.shots===this.capacity&&this.actions.lastshot?'lastshot':'fire');
    } else if(!this.reloads) {
      this.phase='reload';this.reloads++;
      const empty=!!this.actions.reload_empty;
      this.start(empty?'reload_empty':'reload',this.pack.variant?.timingMs?.[empty?'reloadEmpty':'reload']);
    } else {this.phase='hold';this.done=true;this.hold();}
  }
  update(dt) {
    if(!Number.isFinite(dt)||dt<0||dt>.25)throw Error('Invalid preview timestep');
    if(this.done)return this.snapshot;
    let remaining=dt;
    while(!this.done) {
      const step=Math.min(remaining,this.remaining);
      if(this.phase!=='ready')this.snapshot=this.controller.update(step);
      this.remaining-=step;remaining-=step;
      if(this.remaining<=1e-9)this.next();
      else break;
      if(remaining<=0)break;
    }
    return this.snapshot;
  }
}
