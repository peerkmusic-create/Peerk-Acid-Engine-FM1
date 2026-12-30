const PREFIX = [0xf0, 0x7d, 0x50, 0x41, 1];
function nonce() {
  const b = crypto.getRandomValues(new Uint8Array(4));
  return Array.from(b, n => n & 127);
}
function decode14(a, b) { return a + 128 * b; }
function pair14(n) { return [n & 127, (n >> 7) & 127]; }
function body(cmd, data) { return [...PREFIX.slice(1), cmd, ...data]; }
function decodeReply(frame, cmd) {
  if (frame.length < 8 || !PREFIX.every((v,i)=>frame[i] === v) ||
      frame[5] !== cmd+32 || frame.at(-1) !== 247) throw Error('Respuesta SysEx no válida.');
  return Array.from(frame.slice(6,cmd ? -3 : -1));
}
function wasmExchange(engine,cmd,data=[]) {
  const b=body(cmd,data), mem=new Uint8Array(engine.memory.buffer);
  mem.set(b,engine.input_data());
  const n=engine.exchange(b.length), p=engine.output_data();
  return decodeReply(mem.slice(p,p+n),cmd);
}
async function readPatch(link,moving=false) {
  // A preset or bank can change on the physical panel during a read.
  for(let attempt=0;attempt<3;attempt++) {
    const h=await link.ask(0), bank=h[2], params=[], steps=[];
    for(let b=0;b<Math.ceil(SPECS.length/16);b++) {
      const row=await link.ask(7,[b]);
      for(let j=1;j<row.length;j+=2)params.push(decode14(row[j],row[j+1]));
    }
    const size=link.hardware?2:8, cmd=link.hardware?19:6;
    for(let b=0;b<64/size;b++) {
      const row=await link.ask(cmd,[bank,b]);
      for(let j=2;j<row.length;j+=15)steps.push(row.slice(j,j+15));
    }
    const end=await link.ask(0);
    if(bank===end[2] && (moving||(h[4]===end[4] && h[5]===end[5])) && h[8]===end[8] &&
       h[9]===end[9] && params.length===SPECS.length && steps.length===64)
      return {bank,params,steps,program:end[8],locks:end[9],playing:!!end[3],pos:end[6]-1,revision:decode14(h[4],h[5])};
  }
  throw Error('La FM-1 ha cambiado durante la lectura. Vuelve a sincronizar.');
}
class MidiLink {
  constructor(input, output, lost) { this.input=input;this.output=output;this.hardware=true;this.lost=lost;this.pending=null;this.closed=false; }
  async open() {
    await this.input.open(); await this.output.open();
    this.onData=e=>{
      const req=this.pending;
      if(!req)return;
      let d;try{d=decodeReply(e.data,req.cmd);}catch{return;}
      if(!req.matches(d))return;
      req.resolve(d);
    };
    this.onState=()=>{if(this.input.state==='disconnected'||this.output.state==='disconnected'){this.close();this.lost();}};
    this.input.addEventListener('midimessage',this.onData);
    this.input.addEventListener('statechange',this.onState);this.output.addEventListener('statechange',this.onState);
    const t=nonce(), r=await this.ask(24,t);
    if(String.fromCharCode(...r.slice(4))!=='FM-1_731000300')throw Error('El dispositivo no identifica Acid Solo 0.3.0.');
  }
  async ask(cmd,data=[]) {
    if(this.closed)throw Error('Puerto MIDI desconectado.');
    if(this.pending)throw Error('Transacción MIDI solapada.');
    let expect=[],offset=0;
    if([1,2,7,5,8,9].includes(cmd))expect=data.slice(0,1);
    if([3,4,6,19,23].includes(cmd))expect=data.slice(0,2);
    if(cmd===21)expect=[data[0],...data.slice(2)];
    if(cmd===16)expect=data.slice(1);
    if(cmd===24)expect=data;
    return new Promise((resolve,reject)=>{
      const done=(fn,v)=>{clearTimeout(timer);this.pending=null;fn(v);};
      const timer=setTimeout(()=>done(reject,Error('La FM-1 no ha confirmado la operación. Vuelve a leer la máquina.')),1000);
      this.pending={cmd,matches:r=>expect.every((v,i)=>r[i+offset]===v),resolve:v=>done(resolve,v),reject:v=>done(reject,v)};
      try{this.output.send([240,...body(cmd,data),247]);}catch(e){this.pending.reject(e);}
    });
  }
  close() {
    this.closed=true;if(this.pending)this.pending.reject(Error('Puerto MIDI cerrado.'));
    if(this.onData)this.input.removeEventListener('midimessage',this.onData);
    if(this.onState){this.input.removeEventListener('statechange',this.onState);this.output.removeEventListener('statechange',this.onState);}
    this.input.close().catch(()=>{});this.output.close().catch(()=>{});
  }
}
