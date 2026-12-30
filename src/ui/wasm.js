function createSynth(module){
  const e=new WebAssembly.Instance(module,{wasi_snapshot_preview1:{fd_close:()=>8,fd_seek:()=>8,fd_write:()=>8}}).exports;
  e._initialize();e.initialize();return e;
}
function applyClip(e,c){
  if(!c){e.set_clip(0,96,0);return;}
  if(c.notes.length>32768)throw Error('Máximo de 32 768 notas por clip.');
  const a=new Int32Array(e.memory.buffer,e.events(),c.notes.length*4);
  let i=0;
  for(const n of c.notes){a[i++]=n.t;a[i++]=n.t+n.d;a[i++]=n.n;a[i++]=n.v;}
  e.set_clip(c.notes.length,c.ppq,c.len);
}
