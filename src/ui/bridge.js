// AGPL-3.0 • Independent Web and FM-1 state, explicit bank transfers.
let hardware=null,monitor=null,cacheMonitor=null,heldInput=null,clip=null,clipIndex=-1,clipPage=0;
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function asJson(p){return JSON.stringify({format:'peerk-acid-pattern/1',...p});}
async function capture(link){
 for(let trial=0;trial<3;trial++){
  const p=await readPatch(link);
  p.protect=await link.ask(10);p.scenes=[];
  for(let i=0;i<2;i++){
    const r=await link.ask(8,[i]);
    if(!r[1]){p.scenes.push(null);continue;}
    const steps=[];
    for(let b=0;b<32;b++){const row=await link.ask(19,[16+i,b]);steps.push(row.slice(2,17),row.slice(17,32));}
    p.scenes.push({timbre:r.slice(2),steps});
  }
  const h=await link.ask(0);
  if(p.bank===h[2]&&p.revision===decode14(h[4],h[5])&&p.program===h[8]&&p.locks===h[9])return p;
 }
 throw Error('Detén los cambios de panel un momento para copiar el patrón.');
}
function checkPattern(v){
 const integer=(n,a,b)=>Number.isInteger(n)&&n>=a&&n<=b;
 const bytes=(a,l,max=127)=>Array.isArray(a)&&a.length===l&&a.every(x=>integer(x,0,max));
 const steps=a=>Array.isArray(a)&&a.length===64&&a.every(s=>bytes(s,15)&&s[1]<=2&&s[2]<=1&&s[3]<=1&&integer(s[4],1,8)&&s[5]<=100&&[6,9,12].every(j=>s[j]+128*s[j+1]+16384*s[j+2]<=16384));
 if(!bytes(v.params,SPECS.length,16383)||!steps(v.steps)||!integer(v.locks,0,3)||!(v.program===127||integer(v.program,0,30))||
    (v.scenes&&(!Array.isArray(v.scenes)||v.scenes.length!==2||!v.scenes.every(s=>s===null||(bytes(s.timbre,28)&&steps(s.steps)))))||(v.protect&&!bytes(v.protect,10)))throw Error('Datos Acid no válidos.');
}
function comparable(p){return [p.params.map((x,i)=>i===INDEX.pattern?0:x),p.steps,p.locks,p.program,p.protect,p.scenes];}
async function transfer(target,src,prior=null,live=false){
 checkPattern(src);
 let old=prior||await capture(target),bank=old.bank;
 if(target.hardware){
   const h=await target.ask(0);
   if(h[2]!==bank||decode14(h[4],h[5])!==old.revision)throw Error('Ha cambiado el banco de destino. Vuelve a leer la unidad.');
 }
 if(!live&&old.playing)await target.ask(5,[0]);
 for(let i=0;i<src.params.length;i++)if(i!==INDEX.pattern&&old.params[i]!==src.params[i]){
   const ack=await target.ask(2,[i,...pair14(src.params[i])]);
   if(decode14(ack[1],ack[2])!==src.params[i])throw Error('No se confirmó el parámetro '+SPECS[i].label);
 }
 for(let i=0;i<64;i++)if(!same(old.steps[i],src.steps[i]))await target.ask(4,[bank,i,...src.steps[i]]);
 if(src.protect&&!same(src.protect,old.protect))await target.ask(11,src.protect);
 if(src.scenes)for(let k=0;k<2;k++){
   let sc=src.scenes[k];if(same(sc,old.scenes[k]))continue;
   const timbre=sc?.timbre||Array(28).fill(0);
   await target.ask(9,[k,0,...timbre]);
   if(sc){
     for(let i=0;i<64;i++)await target.ask(4,[16+k,i,...sc.steps[i]]);
     await target.ask(9,[k,1,...timbre]);
   }
 }
 if(src.program!==old.program||src.locks!==old.locks)await target.ask(23,[src.program,src.locks]);
 if(live&&old.playing!==src.playing)await target.ask(5,[+src.playing]);
 const got=await capture(target);
 const expected={...src,protect:src.protect||got.protect,scenes:src.scenes||got.scenes};
 if(!same(comparable(expected),comparable(got)))throw Error('Copia incompleta. Revisa la unidad antes de guardar.');
 return got;
}
let lastBackup=null;
async function copyAcross(toHardware){
 if(!hardware||unsynced)throw Error('Lee primero la FM-1.');
 const from=toHardware?local:hardware,dest=toHardware?hardware:local;
 let src=await capture(from),before=await capture(dest);
 if(toHardware&&clip)src=foldClip(src,clip,clipPage);
 const bank='P'+String(before.bank+1).padStart(2,'0');
 if(!confirm((toHardware?'Web → FM-1':'FM-1 → Web')+' · '+bank+'\nSe sustituirán el sonido, el patrón activo y las escenas A/B del destino. Se conserva una copia de seguridad.'+(toHardware&&clip?'\nSe convierte a monofónico el bloque de 64 pasos seleccionado.':'')))return;
 if(!toHardware&&clip)before.midi=Array.from(writeMid(clip,Math.round(40+200*before.params[INDEX.bpm]/16383)));
 lastBackup=asJson(before);$('backup').hidden=false;
 try{localStorage.setItem('peerk.lastDestination',lastBackup);}catch{}
 status('Transfiriendo y verificando '+bank+'…');
 $('instrument').disabled=true;
 try{
   if(!toHardware){clearClip();resetUndo();}
   await transfer(dest,src,before);resetUndo();
   if(!toHardware){await closeMonitor();endpoint=local;}
   else{await local.ask(5,[0]);endpoint=hardware;}
   await refresh(true);
   status(toHardware?'Copia verificada. Pulsa SAVE en la FM-1 para conservarla al apagar.':'Copia verificada. El patrón ya está disponible en el motor web.');
 }finally{$('instrument').disabled=false;}
}
async function closeMonitor(){
 if(monitor){hardware?.input.removeEventListener('midimessage',monitorNotes);let m=monitor;monitor=null;cacheMonitor=null;await m.ctx?.close().catch(()=>{});}
}
function monitorNotes(e){
 if(!monitor||heldInput===hardware?.input)return;
 const [cmd,n,v]=e.data;if((cmd&240)===144||(cmd&240)===128)monitor.note(n,(cmd&240)===144?v:0);
}
async function syncMonitor(full=true){
 if(!monitor||endpoint!==hardware)return;
 if(full){
   let src=await capture(hardware);
   cacheMonitor=await transfer(monitor,src,cacheMonitor,true);
 }else if(cacheMonitor&&patch.playing!==cacheMonitor.playing){
   await monitor.ask(5,[+patch.playing]);cacheMonitor.playing=patch.playing;
 }
}
function midiEvents(e){
 let [st,k,v]=e.data;if(st>=240)return;
 const target=endpoint===local?local:monitor;
 if(!target)return;
 if((st&240)===144||(st&240)===128)target.note(k,(st&240)===144?v:0);
 if((st&240)===176&&endpoint===local){
   const id=({74:'cutoff',71:'resonance',1:'intensity',7:'output'})[k];
   if(id){const s=SPECS[INDEX[id]];setControl(id,s.lo+v/127*(s.hi-s.lo));}
 }
}
function unlinkInput(){
 if(heldInput){heldInput.removeEventListener('midimessage',midiEvents);heldInput=null;}
}
async function toggleInput(){
 if(heldInput){unlinkInput();$('controller').textContent='Entrada MIDI';bridgePaint();return;}
 if(!navigator.requestMIDIAccess)throw Error('Este navegador no dispone de Web MIDI.');
 await local.audio();const ma=await navigator.requestMIDIAccess({sysex:false});
 const s=$('controllerIn');s.replaceChildren();for(const p of ma.inputs.values())if(p.state==='connected')option(s,p.name||p.id,p.id);
 if(!s.options.length)throw Error('No hay entradas MIDI disponibles.');
 $('controllerDialog').showModal();$('openController').onclick=()=>queue(async()=>{
   $('controllerDialog').close();heldInput=ma.inputs.get(s.value);await heldInput.open();heldInput.addEventListener('midimessage',midiEvents);
   $('controller').textContent='Desactivar MIDI';bridgePaint();status('Entrada · '+heldInput.name+' · CC 74 Cutoff / 71 Resonance / 1 Intensity / 7 Output');
 });
}
async function choosePorts(){
 if(hardware){
   const h=hardware;resetUndo();hardware=null;endpoint=local;h.close();await closeMonitor();await refresh(true);status('FM-1 desconectada. Motor web activo.');return;
 }
 if(!window.isSecureContext||!navigator.requestMIDIAccess)throw Error('Para conectar por USB, abre la página en Chrome o Edge de escritorio mediante HTTPS.');
 midi=await navigator.requestMIDIAccess({sysex:true});
 for(const [id,ports] of [['midiIn',midi.inputs],['midiOut',midi.outputs]]){
   const select=$(id);select.replaceChildren();for(const p of ports.values())if(p.state==='connected')option(select,p.name||p.id,p.id);
   let found=Array.from(select.options).find(o=>/fm.?1|m.vave/i.test(o.text));if(found)select.value=found.value;
 }
 if(!$('midiIn').options.length||!$('midiOut').options.length)throw Error('Conecta la FM-1 con un cable USB de datos y autoriza el acceso MIDI.');
 $('ports').showModal();
}
async function connectMidi(){
 $('ports').close();let input=midi.inputs.get($('midiIn').value),output=midi.outputs.get($('midiOut').value);
 const hw=new MidiLink(input,output,()=>{if(hardware===hw)queue(async()=>{hardware=null;endpoint=local;await closeMonitor();await refresh(true);status('FM-1 desconectada. Se conserva la sesión web.',true);});});
 try{
   status('Leyendo Acid Solo…');await hw.open();let hp=await readPatch(hw);
   await local.ask(5,[0]);resetUndo();hardware=endpoint=hw;patch=hp;unsynced=false;page=selected=0;fitNotes();paint();
   status('Enlace activo. Los controles de la página y de la FM-1 editan el mismo patrón. Audio en la FM-1.');
 }catch(e){hw.close();hardware=null;endpoint=local;throw e;}
}
function bridgeControls(){
 try{lastBackup=localStorage.getItem('peerk.lastDestination');}catch{}
 $('backup').hidden=!lastBackup;$('backup').onclick=()=>download('Acid_backup.acid.json',lastBackup,'application/json');
 $('controller').onclick=()=>queue(toggleInput);
 $('toWeb').onclick=()=>queue(()=>copyAcross(false),{write:true});
 $('toFM').onclick=()=>queue(()=>copyAcross(true),{write:true});
 $('switchTarget').onclick=()=>queue(async()=>{
   resetUndo();if(endpoint===hardware){await closeMonitor();endpoint=local;}
   else{await local.ask(5,[0]);endpoint=hardware;}
   await refresh(true);status(endpoint===local?'Motor web. El botón Web → FM-1 copia la sesión a la máquina.':'Editando directamente la FM-1.');
 });
 $('hear').onclick=()=>queue(async()=>{
   if(monitor){await closeMonitor();paint();status('Monitor web desactivado.');return;}
   monitor=new LocalLink(local.module);
   try{await monitor.audio();await syncMonitor();hardware.input.addEventListener("midimessage",monitorNotes);paint();status('Monitor activo. La web sintetiza el patrón y sigue los cambios de la FM-1.');}
   catch(e){await closeMonitor();throw e;}
 });
}
function bridgePaint(){
 $('usb').textContent=hardware?'Desconectar':'Conectar FM-1';$('linkRow').hidden=!hardware;
 $('activeMode').textContent=endpoint.hardware?'FM-1 / USB':'STANDALONE';
 $('switchTarget').textContent=endpoint.hardware?'Editar web':'Editar FM-1';
 $('hear').hidden=$('resync').hidden=!endpoint.hardware;
 $('hear').textContent=monitor?'Apagar monitor':'Escuchar en web';
 $('install').disabled=!!hardware||!!heldInput;
 $('controller').disabled=!!endpoint.hardware&&!heldInput;
 $('toWeb').disabled=$('toFM').disabled=unsynced;
 $('hear').classList.toggle('active',!!monitor);
}
