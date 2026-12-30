class LocalLink {
  constructor(module) {
    this.module=module;this.engine=createSynth(module);this.pending=new Map();this.serial=0;
  }
  async ask(cmd,data=[]) {
    if(!this.node)return wasmExchange(this.engine,cmd,data);
    const id=++this.serial;
    return new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>{this.pending.delete(id);reject(Error('El motor de audio no responde.'));},2500);
      this.pending.set(id,frame=>{clearTimeout(timeout);try{resolve(decodeReply(frame,cmd));}catch(e){reject(e);}});
      this.node.port.postMessage({id,bytes:body(cmd,data)});
    });
  }
  async audio() {
    if(this.node){await this.ctx.resume();return;}
    const Context=window.AudioContext||window.webkitAudioContext;
    if(!Context)throw Error('Este navegador no dispone de Web Audio.');
    const ctx=new Context({sampleRate:44100,latencyHint:'interactive'});
    let url;
    try{
      await ctx.resume();
      if(ctx.sampleRate!==44100||!ctx.audioWorklet)throw Error('La escucha local necesita AudioWorklet a 44,1 kHz. Abre el editor en Chrome o Edge desde HTTPS o localhost.');
      url=URL.createObjectURL(new Blob([WORKLET],{type:'application/javascript'}));
      await ctx.audioWorklet.addModule(url);
      const node=new AudioWorkletNode(ctx,'peerk-acid',{numberOfInputs:0,numberOfOutputs:1,outputChannelCount:[2],
        processorOptions:{module:this.module,state:this.engine.memory.buffer.slice(0)}});
      await new Promise((resolve,reject)=>{
        const timeout=setTimeout(()=>reject(Error('No se pudo iniciar el motor de audio.')),2400);
        node.onprocessorerror=()=>{clearTimeout(timeout);reject(Error('Fallo al iniciar el motor.'));};
        node.port.onmessage=e=>{if('beat' in e.data){this.beat=e.data.beat;return;}if(e.data.ready){clearTimeout(timeout);resolve();return;}const f=this.pending.get(e.data.id);if(f){this.pending.delete(e.data.id);f(e.data.frame);}};
      });
      node.connect(ctx.destination);this.node=node;this.ctx=ctx;
    } catch(e){await ctx.close().catch(()=>{});throw e;}finally{if(url)URL.revokeObjectURL(url);}
  }
  clip(c){
    if(this.node)this.node.port.postMessage({clip:c?{ppq:c.ppq,len:c.len,notes:c.notes}:null});
    else applyClip(this.engine,c);
  }
  note(n,v){if(this.node)this.node.port.postMessage({note:n,velocity:v});}
}
