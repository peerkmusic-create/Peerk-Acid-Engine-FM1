const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname,'..','src');
const worklet = fs.readFileSync(path.join(root,'ui/wasm.js'),'utf8')+'\n'+fs.readFileSync(path.join(root,'ui/worklet.js'),'utf8');
const mod = new WebAssembly.Module(fs.readFileSync(path.join(root,'engine.wasm')));
const original = new WebAssembly.Instance(mod,{wasi_snapshot_preview1:{fd_close:()=>8,fd_seek:()=>8,fd_write:()=>8}}).exports;original._initialize();
original.initialize();
let WorkletClass;
class AudioWorkletProcessor {constructor(){this.port={postMessage(m){this.message=m;}};}}
vm.runInNewContext(worklet,{AudioWorkletProcessor,WebAssembly,Uint8Array,Int32Array,registerProcessor:(_name,cls)=>WorkletClass=cls});
const processor = new WorkletClass({processorOptions:{module:mod,state:original.memory.buffer.slice(0)}});
const play=[0x7d,0x50,0x41,1,5,1];
processor.port.onmessage({data:{id:5,bytes:play}});
assert.equal(processor.port.message.frame[5],37);
new Uint8Array(original.memory.buffer).set(play,original.input_data());original.exchange(play.length);
for(let n=0;n<250;n++){
  const out=[[new Float32Array(128),new Float32Array(128)]];
  processor.process([],out);
  const a=new Int32Array(original.memory.buffer,original.render(128),256);
  for(let i=0;i<128;i++){assert.equal(out[0][0][i],a[i*2]/32768);assert.equal(out[0][1][i],a[i*2+1]/32768);}
}
console.log('AudioWorklet stereo, 32,000 frames and SysEx control: OK.');
