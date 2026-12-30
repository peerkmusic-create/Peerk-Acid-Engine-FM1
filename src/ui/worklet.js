class AcidAudio extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const {module,state}=options.processorOptions;
    this.e=createSynth(module);this.blocks=0;
    new Uint8Array(this.e.memory.buffer).set(new Uint8Array(state));
    this.input=this.e.input_data();this.output=this.e.output_data();
    this.mem=new Uint8Array(this.e.memory.buffer);
    this.port.onmessage=({data})=>{
      if('clip' in data){applyClip(this.e,data.clip);return;}
      const {id,bytes,note,velocity}=data;
      if(note!==undefined){this.e.preview_note(note,velocity);return;}
      this.mem.set(bytes,this.input);const n=this.e.exchange(bytes.length);
      this.port.postMessage({id,frame:this.mem.slice(this.output,this.output+n)});
    };
    this.port.postMessage({ready:true});
  }
  process(inputs,outputs) {
    const [l,r]=outputs[0];if(!l||!r)return true;
    for(let off=0;off<l.length;off+=256){
      const size=Math.min(256,l.length-off),ptr=this.e.render(size);
      const data=new Int32Array(this.e.memory.buffer,ptr,size*2);
      for(let j=0;j<size;j++){l[off+j]=data[j*2]/32768;r[off+j]=data[j*2+1]/32768;}
    }
    if((++this.blocks%8)===0)this.port.postMessage({beat:this.e.playhead()});
    return true;
  }
}
registerProcessor('peerk-acid',AcidAudio);
