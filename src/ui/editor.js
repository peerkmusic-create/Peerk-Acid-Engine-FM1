const $=id=>document.getElementById(id), INDEX=Object.fromEntries(SPECS.map((s,i)=>[s.key,i]));
const notes=['Do','Do♯','Re','Re♯','Mi','Fa','Fa♯','Sol','Sol♯','La','La♯','Si'];
const tabNames=['Synth','Dist','Mod','Echo','Reverb','Evolve'];
let endpoint,local,patch,midi,activeTab=0,page=0,selected=0,bottom=36,pending=0,tail=Promise.resolve(),polling=false;
let unsynced=false;
const limit=(v,min,max)=>Math.max(min,Math.min(max,v));
function status(message,error=false){$('status').textContent=message;$('status').classList.toggle('error',error);}
function option(select,text,value){select.add(new Option(text,value));}
function actual(key){const i=INDEX[key],s=SPECS[i],v=s.lo+patch.params[i]/16383*(s.hi-s.lo);return s.integer?Math.round(v):v;}
function raw(key,v){const s=SPECS[INDEX[key]];return Math.round(limit((v-s.lo)/(s.hi-s.lo),0,1)*16383);}
function queue(fn,{write=false}={}) {
  pending++;
  const job=tail.then(async()=>{if(write&&unsynced)throw Error('Vuelve a sincronizar con la FM-1 antes de editar.');return fn();});
  tail=job.catch(e=>{status(e.message||String(e),true);if(endpoint?.hardware){unsynced=true;$('resync').hidden=false;$('toWeb').disabled=$('toFM').disabled=true;}});
  return tail.finally(()=>pending--);
}
async function refresh(recenter=false,moving=false) {
  patch=await readPatch(endpoint,moving);unsynced=false;$('resync').hidden=!endpoint.hardware;
  const length=actual('length');selected=limit(selected,0,length-1);page=limit(page,0,Math.ceil(length/16)-1);
  if(recenter){selected=page=0;fitNotes();if(isClip())fitClip();}
  paint();
  if(monitor&&endpoint.hardware){
    if(moving&&cacheMonitor&&!actual('morphEnabled')){
      cacheMonitor=await transfer(monitor,patch,cacheMonitor,true);
    }else await syncMonitor();
  }
}
function fitNotes(){
  const v=patch.steps.slice(page*16,Math.min(actual('length'),page*16+16)).filter(s=>s[1]).map(s=>s[0]);
  if(v.length)bottom=limit(Math.floor((Math.min(...v)+Math.max(...v))/2)-11,0,104);
}
async function setValue(key,value,full=false) {
  if(key==='pattern')resetUndo();const idx=INDEX[key],encoded=raw(key,value),resp=await endpoint.ask(2,[idx,...pair14(encoded)]);
  patch.params[idx]=decode14(resp[1],resp[2]);if(full)await refresh(key==='pattern');else paint();
}
function setControl(key,value,full=false){if(Number.isFinite(value))return queue(()=>setValue(key,value,full),{write:true});}
function display(s,v) {
  if(s.key==='attack')return (v*1000).toFixed(1)+' ms';
  if(s.key==='engineMode')return v?'Evolve':'Classic';
  if(s.key==='model')return v?'Transistor':'Diode';
  if(s.key==='quality')return (1<<v)+'×';
  if(s.key==='detune')return v.toFixed(1)+' ct';
  if(s.key==='bpm')return Math.round(v)+' BPM';
  if(['cutoff','loCross','hiCross','delayLow','delayHigh','lowMono','reverbLow','reverbHigh'].includes(s.key))return v>=1000?(v/1000).toFixed(2)+' kHz':Math.round(v)+' Hz';
  if(['decay','slide','attack','release','accDecay','reverbPredelay'].includes(s.key))return Math.round(v*1000)+' ms';
  if(s.key==='reverbDecay')return v.toFixed(2)+' s';
  if(['output','lowGain','midGain','highGain'].includes(s.key))return v.toFixed(1)+' dB';
  if(s.integer)return s.lo===0&&s.hi===1?(v?'On':'Off'):String(v);
  if(s.lo===0&&s.hi<=1)return Math.round(v*100)+' %';
  return v.toFixed(2);
}
const dials=[];
const sceneKeys=['cutoff','resonance','env','decay','accent','slide','wave','pulse','preDrive','postDrive','feedback','envCurve','slideCurve','envMemory'];
async function sceneAction(slot,capture){
  const lane=16+slot;
  if(capture){
    const p=await readPatch(endpoint), values=sceneKeys.flatMap(k=>pair14(p.params[INDEX[k]]));
    await endpoint.ask(9,[slot,0,...values]);
    for(let i=0;i<64;i++)await endpoint.ask(4,[lane,i,...p.steps[i]]);
    await endpoint.ask(9,[slot,1,...values]);
  }else{
    const meta=await endpoint.ask(8,[slot]);
    if(!meta[1]){status('Captura primero esta escena.');return;}
    const steps=[];
    for(let b=0;b<32;b++){const r=await endpoint.ask(19,[lane,b]);steps.push(r.slice(2,17),r.slice(17,32));}
    await endpoint.ask(2,[INDEX.morphEnabled,0,0]);
    for(let i=0;i<64;i++)await endpoint.ask(4,[patch.bank,i,...steps[i]]);
    for(let i=0;i<sceneKeys.length;i++)await endpoint.ask(2,[INDEX[sceneKeys[i]],...meta.slice(2+i*2,4+i*2)]);
  }
  await refresh(true);status('Escena '+(slot?'B':'A')+(capture?' capturada.':' recuperada.'));
}
function createDial(key){
  const s=SPECS[INDEX[key]],wrap=document.createElement('label'),kn=document.createElement('span'),slider=document.createElement('input'),name=document.createElement('strong'),out=document.createElement('output');
  wrap.className='dial';kn.className='knob';slider.type='range';slider.min=0;slider.max=16383;slider.setAttribute('aria-label',s.label);
  name.textContent=s.label;kn.append(slider);wrap.append(kn,name,out);dials.push({key,kn,slider,out});
  let previous=null,startY,startX,base,updating=false,latest=null;
  function show(n){kn.style.setProperty('--a',(-135+270*n/16383)+'deg');out.value=display(s,s.integer?Math.round(s.lo+(s.hi-s.lo)*n/16383):s.lo+(s.hi-s.lo)*n/16383);}
  function send(n){
    latest=n;if(updating)return;
    updating=true;queue(async()=>{while(latest!==null){const v=latest;latest=null;await setValue(key,s.lo+(s.hi-s.lo)*v/16383,key==='pattern'||key==='length');}},{write:true}).finally(()=>{updating=false;});
  }
  slider.onpointerdown=e=>{e.preventDefault();slider.focus();slider.setPointerCapture(e.pointerId);previous=e.pointerId;startY=e.clientY;startX=e.clientX;base=Number(slider.value);};
  slider.onpointermove=e=>{if(previous!==e.pointerId)return;const v=limit(Math.round(base+(startY-e.clientY+e.clientX-startX)*(e.shiftKey?10:106)),0,16383);slider.value=v;show(v);send(v);};
  slider.onpointerup=slider.onpointercancel=()=>{previous=null;};
  slider.oninput=()=>{show(Number(slider.value));send(Number(slider.value));};
  slider.ondblclick=()=>send(s.init);
  return wrap;
}
function makeDials(){dials.length=0;$('master').replaceChildren(createDial('output'));$('knobs').replaceChildren(...TABS[activeTab].map(createDial));$('allParams').replaceChildren(...($('more').open?SPECS.map(s=>createDial(s.key)):[]));}
function face(){
  const c=$('face'),g=c.getContext('2d'),a=actual('intensity'),h=limit((a-.35)/.65,0,1);
  g.clearRect(0,0,216,216);g.lineWidth=1;g.strokeStyle='#64707b';
  for(const [x,y,dx,dy] of [[5,5,1,1],[211,5,-1,1],[5,211,1,-1],[211,211,-1,-1]]){
    g.beginPath();g.moveTo(x,y+dy*17);g.lineTo(x,y);g.lineTo(x+dx*17,y);g.stroke();
  }
  g.save();g.translate(108,105);g.rotate(-a*.075);
  g.fillStyle='rgb('+[239+(255-239)*h,236+(102-236)*h,220+(66-220)*h].map(Math.round).join(',')+')';
  g.beginPath();g.arc(0,0,84,0,Math.PI*2);g.fill();g.fillStyle='#192025';
  for(const x of [-32,32]){g.beginPath();g.ellipse(x,-23,8,14-a*3,0,0,Math.PI*2);g.fill();}
  g.lineWidth=7;g.lineCap='round';g.strokeStyle='#192025';g.beginPath();g.moveTo(-44,18+a*14);g.quadraticCurveTo(0,65-a*80,44,18+a*14);g.stroke();
  if(h){g.globalAlpha=h;g.lineWidth=5;for(const k of [-1,1]){g.beginPath();g.moveTo(k*48,-53);g.lineTo(k*20,-42+a*9);g.stroke();}g.globalAlpha=1;}
  for(let i=0;i<3;i++)g.fillRect(-62+i*6,5+i*3,3,3);g.restore();
}
function roll(){
  const c=$('roll'),width=c.clientWidth,height=c.clientHeight;if(!width||!patch)return;
  const dpr=window.devicePixelRatio||1,w=Math.round(width*dpr),h=Math.round(height*dpr);
  if(c.width!==w||c.height!==h){c.width=w;c.height=h;}
  const g=c.getContext('2d');g.setTransform(dpr,0,0,dpr,0,0);const left=40,top=22,rowH=(height-top)/24,col=(width-left)/16;
  g.fillStyle='#181e24';g.fillRect(0,0,width,height);g.font='10px monospace';g.textAlign='center';
  for(let r=0;r<24;r++){
    const pitch=bottom+23-r,y=top+r*rowH,blackKey=[1,3,6,8,10].includes(pitch%12);
    g.fillStyle=blackKey?'#1b242c':'#242e38';g.fillRect(left,y,width-left,rowH-.6);
    g.fillStyle=blackKey?'#313c45':'#aeb6b7';g.fillRect(0,y,left-3,rowH-.6);
    if(pitch%12===0){g.fillStyle='#172027';g.fillText('C'+(Math.floor(pitch/12)-1),19,y+rowH-1);}
  }
  if(isClip()){clipDraw(g,width,height,left,top,rowH,col);return;}
  for(let j=0;j<16;j++){
    const i=page*16+j,s=patch.steps[i],x=left+j*col;
    g.fillStyle=j%4?'#38434e':'#58636b';g.fillRect(x,top,1,height-top);
    g.fillStyle='#abb6bd';g.fillText(String(i+1),x+col*.5,15);
    if(i>=actual('length')){g.fillStyle='#0c1015a6';g.fillRect(x,top,col,height-top);continue;}
    if(i===selected){g.fillStyle='#ffc49c15';g.fillRect(x,top,col,height-top);}
    if(s[1]&&s[0]>=bottom&&s[0]<bottom+24){const y=top+(bottom+23-s[0])*rowH;
      g.fillStyle=s[1]===2?'#aab5bc':s[2]?'#ff8b67':'#ff623e';g.fillRect(x+1,y+.8,col-2,rowH-1.6);
      if(s[3]){g.fillStyle='#181e24';g.fillRect(x+col*.66,y+rowH*.46,col*.23,2);}
    }
    if(i===patch.pos&&patch.playing){g.fillStyle='#faf1ce';g.fillRect(x,top,2,height-top);g.fillRect(x,0,col,2);}
  }
}
function paint(){
  $('waveBtn').textContent=actual('wave')>.5?'Pulse':'Saw';
  $('retroBtn').classList.toggle('active',actual('retro')>.01);
  $('modelBtn').textContent=actual('model')?'Transistor':'Diode';
  $('sceneTools').hidden=activeTab!==5;
  const length=actual('length');$('preset').value=patch.program;$('bank').value=patch.bank;
  $('bpm').value=Math.round(actual('bpm'));$('length').value=length;$('root').value=actual('genRoot');
  const mask=actual('scaleMask')||[1453,2741,1451,1193][actual('genScale')];
  let sc=Array.from($('scale').options).find(o=>Number(o.value)===mask);
  if(!sc){option($('scale'),'Personalizada · '+mask,mask);}$('scale').value=mask;
  $('scaleLock').checked=!!actual('scaleEnabled');$('engine').selectedIndex=actual('engineMode');
  $('lockSound').checked=!!(patch.locks&1);$('lockPattern').checked=!!(patch.locks&2);
  $('intensity').value=Math.round(actual('intensity')*100);$('intValue').value=$('intensity').value+' %';
  $('play').textContent=patch.playing?'■ Stop':'▶ Play';$('play').disabled=false;
  bridgePaint();
  $('load').disabled=!!endpoint.hardware;$('gen').disabled=$('mutate').disabled=patch.playing||!!(patch.locks&2);
  Array.from($('tabs').children).forEach((el,i)=>{el.classList.toggle('active',i===activeTab);el.setAttribute('aria-pressed',String(i===activeTab));});
  Array.from($('pages').children).forEach((el,i)=>{el.disabled=i*16>=length;el.classList.toggle('active',page===i);});
  for(const k of dials){const s=SPECS[INDEX[k.key]],n=patch.params[INDEX[k.key]];k.slider.value=n;k.kn.style.setProperty('--a',(-135+270*n/16383)+'deg');k.out.value=display(s,actual(k.key));k.slider.setAttribute('aria-valuetext',k.out.value);}
  const s=patch.steps[selected];$('stepTitle').textContent='Paso '+String(selected+1).padStart(2,'0');$('note').value=s[0];$('gate').selectedIndex=s[1];$('accent').checked=!!s[2];$('slide').checked=!!s[3];$('repeat').value=s[4];$('prob').value=s[5];clipInfo();face();roll();
}
async function writeStep(idx,s){
  const ack=await endpoint.ask(4,[patch.bank,idx,...s]);patch.steps[idx]=ack.slice(2,17);paint();
}
function snap(n){
  if(!actual('scaleEnabled'))return n;
  const mask=Number($('scale').value),root=actual('genRoot');
  for(let d=0;d<12;d++)for(const p of [n-d,n+d])if(p>=0&&p<=127&&(mask&(1<<((p-root+144)%12))))return p;
  return n;
}
function listenNote(n){
  if(patch.playing)return;if(endpoint.hardware){endpoint.output.send([144,n,90]);let o=endpoint.output;setTimeout(()=>{if(o.state==='connected')o.send([128,n,0]);},165);return;}
  return local.audio().then(()=>{local.note(n,90);setTimeout(()=>local.note(n,0),165);});
}
async function loadFile(file){
  if(endpoint!==local||file.size>16000000)throw Error('Selecciona el motor web y carga un archivo .acid.json compatible.');
  const p=JSON.parse(await file.text());
  if(p.format!=='peerk-acid-pattern/1')throw Error('Formato incorrecto.');
  checkPattern(p);const c=p.midi?readMid(Uint8Array.from(p.midi),file.name):null;
  clearClip();resetUndo();await transfer(local,p);await refresh(true);if(c)setMidi(c);
  status('Sesión recuperada.');
}
function keyboard(){
  const held=new Map();
  function up(key){
    const row=held.get(key);if(!row)return;
    const [target,n]=row;held.delete(key);
    if(target.hardware){if(!target.closed)target.output.send([128,n,0]);}else target.note(n,0);
  }
  window.addEventListener('keydown',e=>{
    if(e.repeat||e.ctrlKey||e.altKey||e.metaKey||document.querySelector('dialog[open]')||/INPUT|SELECT|TEXTAREA/.test(e.target.tagName)||!patch)return;
    if(e.code==='Space'){e.preventDefault();$('play').click();return;}
    const ix='awsedftgyhujk'.indexOf(e.key.toLowerCase());
    if(ix<0||e.key.length!==1||patch.playing)return;
    const n=48+ix,t=endpoint;held.set(e.code,[t,n]);
    if(t.hardware)t.output.send([144,n,104]);else queue(async()=>{await local.audio();if(held.has(e.code))local.note(n,104);});
  });
  window.addEventListener('keyup',e=>up(e.code));window.addEventListener('blur',()=>{for(const k of held.keys())up(k);});
}
function drawScope(){
 const c=$('scope'),g=c.getContext('2d'),samples=new Float32Array(512);
 let active,an;
 function frame(){
   const link=endpoint.hardware?monitor:local;
   if(active!==link){if(an)an.disconnect();active=link;an=null;}
   if(link?.node&&!an){an=link.ctx.createAnalyser();an.fftSize=512;link.node.connect(an);}
   g.clearRect(0,0,440,52);g.strokeStyle='#ff6538';g.lineWidth=2;g.beginPath();if(an)an.getFloatTimeDomainData(samples);
   for(let j=0;j<440;++j)g.lineTo(j,26-(an?samples[j]*38:0));g.stroke();requestAnimationFrame(frame);
 }
 frame();
}
function controls(){
  const firmware=Uint8Array.from(atob(FIRMWARE),ch=>ch.charCodeAt(0));
  $('firmwareDownload').href=URL.createObjectURL(new Blob([firmware],{type:'application/octet-stream'}));
  for (const [id,slot,cap] of [['captureA',0,true],['captureB',1,true],['recallA',0,false],['recallB',1,false]])
    $(id).onclick=()=>queue(()=>sceneAction(slot,cap),{write:true});

  SONGS.forEach((s,i)=>option($('preset'),String(i+1).padStart(2,'0')+' / '+s,i));
  const customOption=new Option('Patrón personalizado','127');customOption.disabled=true;$('preset').add(customOption);
  notes.forEach((s,i)=>option($('root'),s,i));SCALES.forEach(([s,v])=>option($('scale'),s,v));
  for(let i=0;i<16;i++)option($('bank'),'P'+String(i+1).padStart(2,'0'),i);
  tabNames.forEach((n,i)=>{const b=document.createElement('button');b.textContent=n;b.onclick=()=>{activeTab=i;makeDials();paint();};$('tabs').append(b);});
  for(let i=0;i<4;i++){const b=document.createElement('button');b.textContent=(i*16+1)+'–'+(i*16+16);b.onclick=()=>{page=i;selected=i*16;fitNotes();paint();};$('pages').append(b);}
  $('more').ontoggle=()=>{if(patch){makeDials();paint();}};
  $('preset').onchange=e=>{const target=+e.target.value;queue(async()=>{await endpoint.ask(21,[target,patch.locks,...nonce()]);await refresh(true);},{write:true});};
  for(const id of ['lockSound','lockPattern'])$(id).onchange=()=>{const bits=+$('lockSound').checked+2*$('lockPattern').checked;queue(async()=>{await endpoint.ask(23,[patch.program,bits]);patch.locks=bits;paint();},{write:true});};
  for(const [id,key] of [['length','length'],['bpm','bpm'],['root','genRoot'],['scale','scaleMask'],['bank','pattern']])$(id).onchange=e=>{if(e.target.value!=='')setControl(key,+e.target.value,id==='bank'||id==='length');};
  $('scaleLock').onchange=e=>setControl('scaleEnabled',+e.target.checked);
  $('engine').onchange=e=>setControl('engineMode',e.target.selectedIndex);
  $('intensity').oninput=e=>{$('intValue').value=e.target.value+' %';};$('intensity').onchange=e=>setControl('intensity',+e.target.value/100);
  $('play').onclick=()=>queue(async()=>{if(!endpoint.hardware)await local.audio();const [on]=await endpoint.ask(5,[+!patch.playing]);patch.playing=!!on;if(!on)patch.pos=-1;paint();if(monitor)await syncMonitor(false);},{write:true});
  for(const [id,kind] of [['gen',0],['mutate',1]])$(id).onclick=()=>queue(async()=>{checkpoint();const r=await endpoint.ask(16,[kind,...nonce()]);if(r[4])throw Error(['','Detén el transporte.','No hay otra variación.','Error al guardar.','El patrón está bloqueado.'][r[4]]);
    await refresh(true);status(kind?'Variación aplicada.':'Frase generada.');},{write:true});
  const fields={note:0,gate:1,accent:2,slide:3,repeat:4,prob:5};
  for(const [id,j] of Object.entries(fields))$(id).onchange=e=>{
    const idx=selected,el=e.target;if(el.value==='')return;
    const value=j===1?el.selectedIndex:j===2||j===3?+el.checked:limit(Math.round(+el.value),+el.min,+el.max);
    queue(async()=>{checkpoint();const s=patch.steps[idx].slice();s[j]=j===0?snap(value):value;await writeStep(idx,s);if(j===0)await listenNote(s[0]);},{write:true});
  };
  $('roll').onpointerdown=e=>{
    if(isClip())return;
    const rect=e.currentTarget.getBoundingClientRect(),x=e.clientX-rect.left,y=e.clientY-rect.top;
    if(x<40||y<22)return;
    const idx=page*16+Math.min(15,Math.floor((x-40)/((rect.width-40)/16)));if(idx>=actual('length'))return;
    const note=snap(limit(bottom+23-Math.floor((y-22)/((rect.height-22)/24)),0,127));selected=idx;
    queue(async()=>{checkpoint();const s=patch.steps[idx].slice();if(s[1]&&s[0]===note)s[1]=0;else{s[1]=1;s[0]=note;}
      await writeStep(idx,s);if(s[1])await listenNote(note);},{write:true});
  };
  $('roll').onkeydown=e=>{if(isClip())return;if(!['ArrowLeft','ArrowRight'].includes(e.key))return;e.preventDefault();selected=limit(selected+(e.key==='ArrowRight'?1:-1),0,actual('length')-1);page=Math.floor(selected/16);paint();};
  $('downOct').onclick=()=>{bottom=limit(bottom-12,0,104);roll();};$('upOct').onclick=()=>{bottom=limit(bottom+12,0,104);roll();};
  $('resync').onclick=()=>queue(async()=>{await refresh(true);status('Patrón leído desde la FM-1.');});
  $('usb').onclick=()=>queue(choosePorts);$('cancelPorts').onclick=()=>$('ports').close();$('openPorts').onclick=()=>queue(connectMidi);
  $('save').onclick=()=>queue(async()=>{
    let p=await capture(endpoint);if(isClip())p.midi=Array.from(writeMid(clip,Math.round(actual('bpm'))));
    download('Peerk_Acid_P'+(p.bank+1)+'.acid.json',asJson(p),'application/json');
  });
  $('load').onclick=()=>$('file').click();$('file').onchange=e=>{const file=e.target.files[0];e.target.value='';if(file)queue(()=>loadFile(file),{write:true});};
  window.addEventListener('resize',roll);
  $('roll').addEventListener('click',e=>{if(isClip())clipClick(e);});
  $('moreBtn').onclick=()=>{$('more').open=!$('more').open;if($('more').open)$('more').scrollIntoView();};
  $('manual').onclick=()=>$('guide').showModal();
  $('waveBtn').onclick=()=>setControl('wave',actual('wave')>.5?0:1);
  $('retroBtn').onclick=()=>setControl('retro',actual('retro')>.01?0:.18);
  $('modelBtn').onclick=()=>setControl('model',+!actual('model'));
  $('random').onclick=()=>queue(async()=>{
    if(patch.locks&1){status('Desactiva Fijar sonido para modificar el timbre.');return;}
    if(!isClip())checkpoint();
    for(let k of ['cutoff','resonance','env','wave','drive','decay','pulse','body']){
      const s=SPECS[INDEX[k]],a=Math.random();
      await setValue(k,k==='cutoff'?90+Math.pow(a,2)*2300:k==='decay'?.06+a*.5:s.lo+(s.hi-s.lo)*a*.88);
    }
  },{write:true});
  bridgeControls();clipControls();installControls();keyboard();
  if(location.hostname.endsWith('github.io'))$('sources').href='https://github.com/peerkmusic-create/Peerk-Acid-Engine-FM1/archive/refs/heads/main.zip';
  drawScope();

}
function download(name,content,type){const a=document.createElement('a'),u=URL.createObjectURL(new Blob([content],{type}));a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);}
async function poll(){
  if(pending||polling||!patch||unsynced||(document.hidden&&!monitor)||(!endpoint.hardware&&!patch.playing))return;
  polling=true;
  await queue(async()=>{const h=await endpoint.ask(0),rev=decode14(h[4],h[5]);if(endpoint.hardware&&(rev!==patch.revision||h[8]!==patch.program||h[2]!==patch.bank||h[9]!==patch.locks)){
      if(h[2]!==patch.bank||h[8]!==patch.program)resetUndo();
      await refresh(false,true);return;
    }
    if(isClip()&&follow&&patch.playing){let pg=limit(Math.floor((local.beat||0)/4),0,Math.ceil(clip.len/clip.ppq/4)-1);if(pg!==clipPage){clipPage=pg;fitClip();clipInfo();}}
    const live=!!h[3],pos=h[6]-1,changed=live!==patch.playing;patch.playing=live;patch.pos=pos;if(changed){paint();await syncMonitor(false);}else roll();
  });polling=false;
}
async function main(){
  try{
    const bytes=Uint8Array.from(atob(WASM),ch=>ch.charCodeAt(0)),module=await WebAssembly.compile(bytes);local=new LocalLink(module);endpoint=local;
    controls();makeDials();await refresh(true);$('instrument').disabled=false;status('Pulsa Play para escuchar el sintetizador o conecta tu FM-1 por USB.');
    setInterval(poll,55);
  }catch(e){status(e.message,true);}
}
main();
