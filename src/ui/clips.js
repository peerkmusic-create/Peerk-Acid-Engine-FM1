// AGPL-3.0 • Standard MIDI files, piano roll and offline stereo render.
let picked=null,follow=true,undoStack=[],redoStack=[],clipboard=null;
function readMid(bytes,title){
 let i=0,limit=bytes.length,notes=[],len=0;
 const read=()=>{if(i>=limit)throw Error('MIDI incompleto.');return bytes[i++];};
 const num=n=>{let v=0;while(n--)v=v*256+read();return v;};
 const vlq=()=>{let x=0,b;for(let j=0;j<4;j++){b=read();x=x*128+(b&127);if(b<128)return x;}throw Error('Longitud MIDI no válida.');};
 if(num(4)!==0x4d546864)throw Error('Falta la cabecera MIDI.');
 let hl=num(4),fmt=num(2),tracks=num(2),ppq=num(2);i=8+hl;
 if(fmt>1||!ppq||ppq>=32768||tracks>256)throw Error('Usa un MIDI de tipo 0 o 1 con resolución PPQ.');
 for(let track=0;track<tracks;track++){
   limit=bytes.length;if(num(4)!==0x4d54726b)throw Error('Pista MIDI no válida.');
   let size=num(4);limit=i+size;if(limit>bytes.length)throw Error('Pista MIDI incompleta.');
   let tick=0,last=0,open=new Map();
   while(i<limit){
     tick+=vlq();if(tick>0x3fffffff)throw Error('Clip demasiado largo.');
     let b=read();if(b<128){i--;b=last;}if(b<128)throw Error('Estado MIDI no válido.');
     if(b===255||b===240||b===247){if(b===255)read();let skip=vlq();i+=skip;if(i>limit)throw Error('Evento MIDI dañado.');continue;}
     last=b;const kind=b>>4,ch=b&15,n=read(),v=kind===12||kind===13?0:read(),key=ch*128+n;
     if(kind===9&&v){
       if(n>127||v>127||notes.length>=32768)throw Error('Clip no válido o demasiado grande.');
       let z={t:tick,d:Math.max(1,Math.round(ppq/4)),n,v,ch,track};notes.push(z);if(!open.has(key))open.set(key,[]);open.get(key).push(z);
     }else if(kind===8||kind===9){let z=open.get(key)?.shift();if(z)z.d=Math.max(1,tick-z.t);}
   }
   len=Math.max(len,tick);
 }
 if(!notes.length)throw Error('El MIDI no contiene notas.');
 for(let e of notes)len=Math.max(len,e.t+e.d);
 if(len>ppq*16384)throw Error('El MIDI supera los 16 384 tiempos.');
 return {title,ppq,notes:notes.sort((a,b)=>a.t-b.t||a.n-b.n),len,original:bytes};
}
function writeMid(c,bpm){
 if(c.original)return c.original;
 const vl=n=>{let a=[n&127];while(n>>>=7)a.unshift(128|(n&127));return a;};
 const u=(n,b)=>Array.from({length:b},(_,j)=>(n>>>(8*(b-1-j)))&255);
 const events=[];
 for(const a of c.notes){
   events.push([a.t,144+a.ch,a.n,a.v],[a.t+a.d,128+a.ch,a.n,0]);
 }
 events.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
 let track=[0,255,81,3,...u(Math.round(60000000/bpm),3)],prev=0;
 for(let [t,s,n,v] of events){track.push(...vl(t-prev),s,n,v);prev=t;}
 track.push(...vl(Math.max(0,c.len-prev)),255,47,0);
 return Uint8Array.from([77,84,104,100,0,0,0,6,0,0,0,1,...u(c.ppq,2),77,84,114,107,...u(track.length,4),...track]);
}
const stepDuration=()=>[1,.5,.25,.125,1/3,1/6][actual('rate')];
function stepMidi(){
 let ppq=960,a=[],d=ppq*stepDuration(),count=actual('length'),swing=actual('swing');
 let time=i=>Math.round(d*(i+(i%2?swing:0)));
 for(let i=0;i<count;i++){
   let s=patch.steps[i];if(!s[1])continue;
   if(s[1]===2){if(a.length)a.at(-1).d=time(i+1)-a.at(-1).t;continue;}
   for(let j=0;j<s[4];j++){
     let tick=(time(i+1)-time(i))/s[4];
     a.push({t:Math.round(time(i)+j*tick),d:Math.max(1,Math.round(tick*(s[3]?1:actual('gate')))),n:limit(s[0]+actual('root'),0,127),v:s[2]?124:79,ch:0});
   }
 }
 return {notes:a,ppq,len:time(count)};
}
function foldClip(p,c,pg){
 let offset=Math.floor(pg/4)*64,unit=c.ppq/4;
 p.steps=Array.from({length:64},()=>[48,0,0,0,1,100,0,0,0,0,0,0,0,0,0]);
 for(const e of c.notes){
   let j=Math.round(e.t/unit)-offset,end=Math.round((e.t+e.d)/unit)-offset;
   if(j>=64||end<=0&&j<0)continue;
   let a=Math.max(0,j);
   p.steps[a].splice(0,4,e.n,1,+(e.v>=96),0);
   for(let k=a+1;k<Math.min(end,64);k++)p.steps[k].splice(0,4,e.n,2,0,0);
 }
 p.params=p.params.slice();for(const [k,v] of [['length',limit(Math.ceil(c.len/unit)-offset,1,64)],['rate',2],['direction',0],['swing',0],['mode',0],['morphEnabled',0]])p.params[INDEX[k]]=raw(k,v);
 p.program=127;return p;
}
function isClip(){return !!clip&&endpoint===local;}
function clearClip(){if(clip)local.clip(null);clip=null;clipIndex=-1;picked=null;clipPage=0;}
function resetUndo(){undoStack=[];redoStack=[];}
function checkpoint(){
 const item=isClip()?{clip:{...clip,notes:clip.notes.map(n=>({...n}))},pg:clipPage,idx:clipIndex}:{steps:patch.steps.map(s=>s.slice()),params:patch.params.slice(),program:patch.program,locks:patch.locks};
 undoStack.push(item);if(undoStack.length>24)undoStack.shift();redoStack=[];
}
async function rewind(redo){
 let stack=redo?redoStack:undoStack;if(!stack.length)return;
 let v=stack.pop(),old=redoStack;checkpoint();let p=undoStack.pop();redoStack=old;(redo?undoStack:redoStack).push(p);
 if(v.clip){clip=v.clip;clipIndex=v.idx;clipPage=v.pg;picked=null;local.clip(clip);paint();}
 else{await transfer(endpoint,v);await refresh();}
}
function editEvent(){
 clip.original=null;clip.notes.sort((a,b)=>a.t-b.t||a.n-b.n);clip.len=Math.max(clip.len,...clip.notes.map(n=>n.t+n.d));local.clip(clip);paint();
}
function fitClip(){
 const arr=clip.notes.filter(n=>n.t+n.d>clipPage*4*clip.ppq&&n.t<(clipPage+1)*4*clip.ppq).map(n=>n.n);
 if(arr.length)bottom=limit(Math.floor((Math.min(...arr)+Math.max(...arr))/2)-11,0,104);
}
function setMidi(c,idx=126){
 if(endpoint!==local)throw Error('Selecciona Editar web para abrir clips MIDI.');
 resetUndo();clip=c;clipIndex=idx;clipPage=0;picked=c.notes[0];local.clip(c);fitClip();paint();
 status('MIDI · '+c.title+' · '+Math.ceil(c.len*4/c.ppq)+' pasos. Envío a la FM-1 por bloques monofónicos de 64 pasos.');
}
function clipInfo(){
 const on=isClip();$('clipBar').hidden=!on;$('pages').hidden=on;$('stepInfo').hidden=on;$('clipInfo').hidden=!on;
 for(const id of ['bank','length','mutate','gen','gate','note','accent','slide','repeat','prob'])if(on)$(id).disabled=true;else if(!['mutate','gen'].includes(id))$(id).disabled=false;
 $('importMidi').disabled=endpoint.hardware;
 for(const o of $('preset').options)if(+o.value>=31&&+o.value<126)o.disabled=!!endpoint.hardware;
 $('undo').disabled=!undoStack.length;$('redo').disabled=!redoStack.length;
 if(!on)return;
 $('preset').value=clipIndex;
 $('length').value=Math.ceil(clip.len*4/clip.ppq);
 $('currentPage').textContent=(clipPage+1)+' / '+Math.ceil(clip.len/clip.ppq/4);
 $('slice').textContent='Convertir '+(Math.floor(clipPage/4)*64+1)+'–'+Math.min(Math.ceil(clip.len*4/clip.ppq),(Math.floor(clipPage/4)+1)*64);
 $('follow').classList.toggle('active',follow);
 for(let k of ['n','t','v','d','ch']){let el=$('clip_'+k);el.disabled=!picked;el.value=picked?picked[k]+(k==='ch'?1:0):'';}
 $('ticks').textContent=clip.ppq+' PPQ';
}
function clipDraw(g,width,height,left,top,rowH,col){
 const unit=clip.ppq/4,start=clipPage*16;
 for(let i=0;i<16;i++){
   g.fillStyle=i%4?'#38434e':'#58636b';g.fillRect(left+i*col,top,1,height-top);
   g.fillStyle='#abb6bd';g.fillText(start+i+1,left+(i+.5)*col,15);
 }
 g.save();g.beginPath();g.rect(left,top,width-left,height-top);g.clip();
 for(let n of clip.notes){
   let x=left+(n.t/unit-start)*col,y=top+(bottom+23-n.n)*rowH,w=Math.max(2,n.d/unit*col-1);
   if(x>width)break;if(x+w<left)continue;
   g.fillStyle=n===picked?'#ffcd99':n.v>95?'#ff643c':'#d94c30';g.fillRect(x,y+1,w,rowH-1);
 }
 if(patch.playing){g.fillStyle='#fef4d4';g.fillRect(left+((local.beat||0)*4-start)*col,top,2,height-top);}
 g.restore();
}
function clipClick(e){
 let r=$('roll').getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;if(x<40||y<22)return;
 let t=(clipPage*16+(x-40)*16/(r.width-40))*clip.ppq/4,n=bottom+23-Math.floor((y-22)*24/(r.height-22));
 picked=clip.notes.find(a=>a.t<=t&&a.t+a.d>=t&&a.n===n);
 if(e.detail>=2){
   checkpoint();
   if(picked){clip.notes.splice(clip.notes.indexOf(picked),1);picked=null;}
   else{picked={n:snap(limit(n,0,127)),v:100,ch:0,t:Math.round(Math.floor(t*4/clip.ppq)*clip.ppq/4),d:Math.max(1,Math.floor(clip.ppq*.23))};clip.notes.push(picked);}
   editEvent();
 }
 if(picked)listenNote(picked.n);paint();
}
async function waveFile(){
 const s=await capture(endpoint),wav=new LocalLink(local.module);
 await transfer(wav,s);if(isClip())wav.clip(clip);
 const beats=isClip()?clip.len/clip.ppq:stepDuration()*actual('length');
 const frames=Math.round(44100*beats*60/Math.round(actual('bpm')));
 if(frames>44100*300)throw Error('El render admite hasta cinco minutos.');
 const buf=new ArrayBuffer(44+frames*4),v=new DataView(buf),u=new Uint8Array(buf);
 function tag(j,t){for(let k=0;k<t.length;k++)u[k+j]=t.charCodeAt(k);}
 tag(0,'RIFF');tag(8,'WAVEfmt ');tag(36,'data');
 for(const [j,n] of [[4,36+frames*4],[16,16],[24,44100],[28,176400],[40,frames*4]])v.setUint32(j,n,true);
 for(const [j,n] of [[20,1],[22,2],[32,4],[34,16]])v.setUint16(j,n,true);
 await wav.ask(5,[1]);let block=wav.engine;
 for(let i=0;i<frames;i+=256){
   let size=Math.min(256,frames-i),p=block.render(size),pcm=new Int32Array(block.memory.buffer,p,size*2);
   for(let j=0;j<size*2;j++)v.setInt16(44+4*i+j*2,pcm[j],true);
   if(i%65536===0){status('Render WAV · '+Math.round(i/frames*100)+' %');await new Promise(r=>setTimeout(r,0));}
 }
 download('Peerk_Acid_'+Math.round(actual('bpm'))+'.wav',u,'audio/wav');status('WAV estéreo · 44,1 kHz.');
}
function clipControls(){
 for(let [i,c] of CLIPS.entries())option($('preset'),c[0],i+31);
 const custom=new Option('MIDI externo',126);custom.disabled=true;$('preset').add(custom);
 $('preset').onchange=e=>{
   let idx=+e.target.value;
   queue(async()=>{
    if(idx>=31){let [name,b]=CLIPS[idx-31];setMidi(readMid(Uint8Array.from(atob(b),x=>x.charCodeAt(0)),name),idx);return;}
    if(endpoint===local)clearClip();resetUndo();await endpoint.ask(21,[idx,patch.locks,...nonce()]);await refresh(true);status(SONGS[idx]);
   },{write:true});
 };
 $('importMidi').onclick=()=>$('midFile').click();
 async function imp(f){if(f.size>4000000)throw Error('MIDI demasiado grande.');setMidi(readMid(new Uint8Array(await f.arrayBuffer()),f.name));}
 $('midFile').onchange=e=>{let f=e.target.files[0];e.target.value='';if(f)queue(()=>imp(f));};
 document.addEventListener('dragover',e=>e.preventDefault());document.addEventListener('drop',e=>{e.preventDefault();const f=e.dataTransfer.files[0];if(f)queue(()=>imp(f));});
 $('exportMidi').onclick=()=>download('Peerk_Acid.mid',writeMid(isClip()?clip:stepMidi(),Math.round(actual('bpm'))),'audio/midi');
 $('wav').onclick=()=>queue(waveFile);
 $('exitClip').onclick=()=>{clearClip();resetUndo();fitNotes();paint();status('Patrón FM-1 recuperado.');};
 $('slice').onclick=()=>queue(async()=>{let p=foldClip(await capture(local),clip,clipPage);clearClip();resetUndo();checkpoint();await transfer(local,p);await refresh(true);status('Bloque convertido a patrón FM-1.');});
 for(let [id,delta] of [['previous',-1],['next',1]])$(id).onclick=()=>{follow=false;clipPage=limit(clipPage+delta,0,Math.ceil(clip.len/clip.ppq/4)-1);fitClip();paint();};
 $('follow').onclick=()=>{follow=!follow;paint();};
 for(let k of ['n','t','v','d','ch'])$('clip_'+k).onchange=e=>{if(!picked)return;checkpoint();let el=e.target;picked[k]=limit(Math.round(+el.value),+el.min,+el.max)-(k==='ch'?1:0);editEvent();};
 $('undo').onclick=()=>queue(()=>rewind(false),{write:true});$('redo').onclick=()=>queue(()=>rewind(true),{write:true});
 $('copy').onclick=()=>{clipboard=isClip()?picked&&{...picked}:patch.steps[selected].slice();status('Paso copiado.');};
 $('paste').onclick=()=>queue(async()=>{
   if(!clipboard||isClip()===Array.isArray(clipboard))throw Error('Copia primero una nota del mismo tipo.');
   checkpoint();if(isClip()){picked={...clipboard,t:(picked?.t||0)+Math.round(clip.ppq/4)};clip.notes.push(picked);editEvent();}
   else await writeStep(selected,clipboard);
 },{write:true});
}
