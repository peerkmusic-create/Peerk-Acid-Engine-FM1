const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const code=fs.readFileSync(__dirname+'/../index.html','utf8').match(/<script>([\s\S]*)<\/script>/)[1].replace(/\bmain\(\);\s*$/,'');
const ctx=vm.createContext({console,assert,Uint8Array,WebAssembly,crypto:require('node:crypto').webcrypto,atob,setTimeout,clearTimeout,Buffer});
vm.runInContext(code,ctx);
const src=async()=>{
 const m=await WebAssembly.compile(Uint8Array.from(atob(WASM),ch=>ch.charCodeAt(0)));
 let a=new LocalLink(m),b=new LocalLink(m);
 const fake={state:'connected',open:async()=>{},close:async()=>{},addEventListener(k,f){this[k]=f;},removeEventListener(k){delete this[k];},send(frame){
  let bytes=frame.slice(1,-1),mem=new Uint8Array(b.engine.memory.buffer);mem.set(bytes,b.engine.input_data());
  const n=b.engine.exchange(bytes.length),off=b.engine.output_data();if(n)this.midimessage({data:mem.slice(off,off+n)});
 }};
 const hw=new MidiLink(fake,fake,()=>{});await hw.open();
 await hw.ask(2,[INDEX.pattern,...pair14(raw('pattern',12))]);
 await hw.ask(5,[1]);await a.ask(21,[7,0,...nonce()]);
 let snap=await capture(a);snap.params[INDEX.bpm]=raw('bpm',142);
 snap.steps[15][0]=80;snap.steps[15][3]=1;snap.steps[8][4]=5;snap.steps[63][5]=41;
 snap.scenes=[{timbre:Array(28).fill(10),steps:snap.steps},null];snap.protect[4]=27;
 let sent=await transfer(hw,snap);assert.equal(sent.bank,12);assert(same(comparable(sent),comparable(snap)));
 await hw.ask(2,[INDEX.cutoff,...pair14(12550)]);await hw.ask(4,[12,3,58,...sent.steps[3].slice(1)]);
 let got=await transfer(a,await capture(hw));assert.equal(got.params[INDEX.cutoff],12550);assert.equal(got.steps[3][0],58);assert.equal(got.bank,0);
 console.log('Round trip via SysEx, non-default bank, steps, scenes, parameters: OK');
 hook:for(const [name,base] of CLIPS){
   try{
    let bytes=Uint8Array.from(atob(base),x=>x.charCodeAt(0)),c=readMid(bytes,name);
    assert.deepEqual(writeMid(c,140),bytes);if(name.startsWith('Jale'))assert.equal(c.len/c.ppq,32);
    a.clip(c);await a.ask(5,[1]);a.engine.render(256);await a.ask(5,[0]);
    assert(c.notes.length>0);delete c.original;assert.equal(readMid(writeMid(c,140),name).notes.length,c.notes.length);
   }catch(e){console.error(name);throw e;}
 }
 console.log(CLIPS.length,'MIDI import, render, export, reparse OK');
 const bytes=await Installer.image();assert.equal(bytes.length,610200);
 const le=(n,len)=>Array.from({length:len},(_,i)=>(n>>>(8*i))&255);
 const frame=(a,n)=>Installer.pack(48,[0,...le(a,4),...le(n,3)]);
 let count=0;
 for(let write of [false,true]){
   let ptr=0,done=false,sent=0;
   const p={pending:[],read:async()=>{if(done)return null;if(ptr>=bytes.length){done=true;return frame(write?0xf0000000:0xe0000000,8);}let n=Math.min(512,bytes.length-ptr),f=frame(ptr,n);ptr+=n;return f;},send(f){
     if(!sent++){assert.deepEqual(f,[240,34,36,53,127,247]);return;}
     const data=Installer.unpack(f).p.slice(8);if(done){assert.equal(String.fromCharCode(...data),'success\0');return;}
     assert.equal(Buffer.compare(Buffer.from(data),Buffer.from(bytes.subarray(ptr-data.length,ptr))),0);count++;
   }};
   await Installer.serve(p,bytes,write,()=>{},async()=>{});
 }
 let broken=frame(200,24);broken[5]^=15;assert.equal(Installer.answer(broken,bytes,true),null);
 assert.throws(()=>Installer.answer(frame(bytes.length-1,2),bytes,true));assert.throws(()=>Installer.supported('FM1_OFFICIAL_OPEN'));
 assert.throws(()=>Installer.supported('FM-2_123'));
 const id=[...Installer.PRODUCT].map(ch=>ch.charCodeAt(0));while(id.length<27)id.push(0);
 assert.equal(Installer.identity(Installer.pack(17,id)),Installer.PRODUCT);
 console.log('Firmware verified. Two simulated classic passes,',count,'read requests. Bounds, checksum, model OK');
};
vm.runInContext('('+src.toString()+')()',ctx).catch(e=>{console.error(e);process.exitCode=1;});
