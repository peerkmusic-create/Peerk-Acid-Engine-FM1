const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname,'..');
const html = fs.readFileSync(path.join(root,'index.html'),'utf8');
const code = html.match(/<script>([\s\S]*)<\/script>/)[1];
const context = vm.createContext({console, Uint8Array, WebAssembly, crypto: require('node:crypto').webcrypto, atob, setTimeout, clearTimeout});
vm.runInContext(code.replace(/\bmain\(\);\s*$/,''), context);
const result = vm.runInContext(`(async()=>{
  const module=await WebAssembly.compile(Uint8Array.from(atob(WASM),ch=>ch.charCodeAt(0)));
  const l=new LocalLink(module), p=await readPatch(l), counts=[], signature=[];
  const hw={hardware:true, ask:(c,d)=>l.ask(c,d)};
  if(JSON.stringify(p.steps)!==JSON.stringify((await readPatch(hw)).steps))throw Error('USB block mismatch');
  const id=await l.ask(24,[1,2,3,4]);
  for(let i=0;i<31;i++){
    await l.ask(21,[i,0,...nonce()]);const v=await readPatch(l);
    if(v.program!==i)throw Error('Wrong preset');
    const on=await l.ask(5,[1]);let power=0;
    for(let n=0;n<100;n++){let ptr=l.engine.render(128);let a=new Int32Array(l.engine.memory.buffer,ptr,256);for(const x of a)power+=x*x;}
    if(power<1e6)throw Error('Silent preset '+i);
    await l.ask(5,[0]);counts.push(v.steps.length);
  }
  await l.ask(21,[1,0,...nonce()]);let before=await readPatch(l);
  let s=before.steps[0].slice();s[0]=62;s[2]=1;await l.ask(4,[before.bank,0,...s]);
  let after=await readPatch(l);if(after.steps[0][0]!==62)throw Error('Step write failed');
  const mutate=await l.ask(16,[1,...nonce()]);if(mutate[4]!==0)throw Error('Mutation failed');
  for(const key of ['cutoff','engineMode','scaleMask','length']){await l.ask(2,[INDEX[key],60,84]);const d=await l.ask(1,[INDEX[key]]);if(d[1]!==60||d[2]!==84)throw Error('Parameter write failed '+key);}
  const e=new LocalLink(module);await e.ask(5,[1]);
  for(let i=0;i<8;i++){const ptr=e.engine.render(128);const a=new Int32Array(e.engine.memory.buffer,ptr,256);signature.push(...a);}
  return {id:String.fromCharCode(...id.slice(4)),sounds:counts.length,steps:counts[0],params:SPECS.length,signature};
})()`,context);
result.then(r=>{
  assert.equal(r.id,'FM-1_731000300');assert.equal(r.sounds,31);assert.equal(r.steps,64);
  if(process.argv[2]){const pcm=Buffer.alloc(r.signature.length*4);r.signature.forEach((v,i)=>pcm.writeInt32LE(v,i*4));fs.writeFileSync(process.argv[2],pcm);}
  console.log('31 presets with audio, local/USB protocol, edits, generation, '+r.params+' parameters, 64 steps: OK.');
}).catch(e=>{console.error(e);process.exitCode=1;});
