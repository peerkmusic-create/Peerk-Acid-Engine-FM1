// SPDX-License-Identifier: MPL-2.0
// Adaptación del protocolo clásico de firmware/fm1_install.py
// Copyright (C) 2026 Charles Vestal, Leo Kuroshita (@kurogedelic), Hügelton Instruments.
const Installer=(()=>{
 const PRODUCT='FM-1_731000300', SHA='0ae41bbdc2869402bd413e2ed742ef7d073a3fe73874a8ea24f268009ae067ed';
 const Q=[240,0,50,69,0,0,0,64,127,247], FULL=[240,0,50,69,8,0,0,64,0,126,1,247],START=[240,34,36,53,127,247];
 const wait=n=>new Promise(r=>setTimeout(r,n)),sum=a=>(~a.reduce((s,b)=>s+b,0))&255;
 const le=(n,len)=>Array.from({length:len},(_,i)=>(n>>>(8*i))&255);
 const number=a=>a.reduceRight((s,b)=>s*256+b,0);
 function convert(data,src,dst){
   let a=0,b=0,out=[];
   for(let v of data){a|=(v&((1<<src)-1))<<b;b+=src;while(b>=dst){out.push(a&((1<<dst)-1));a>>>=dst;b-=dst;}}
   if(b&&dst===7)out.push(a&127);return out;
 }
 function pack(c,p){return [240,...convert([0,89,c,...le(p.length,3),...p,sum(p)],8,7),247];}
 function unpack(f){
   if(!f||f[0]!==240||f.at(-1)!==247)return;
   const d=convert(f.slice(1,-1),7,8),p=d.slice(6,-1);
   if(d.length>=7&&d[0]===0&&d[1]===89&&number(d.slice(3,6))===p.length&&d.at(-1)===sum(p))return {c:d[2],p};
 }
 function identity(f){
   let d=unpack(f);
   if(!d&&f?.[0]===240&&f.at(-1)===247){
     const u=convert(f.slice(1,-1),7,8);
     // Older firmware identifies itself with a zeroed length and trailer.
     if(u.length===34&&u[0]===0&&u[1]===89&&u[2]===17&&number(u.slice(3,6))===0&&u[33]===0)d={c:17,p:u.slice(6,-1)};
   }
   if(d?.c!==17||d.p.length!==27)return;
   return String.fromCharCode(...d.p).split('\0')[0];
 }
 function supported(id){
   if(!/^(ota-)?FM-1_\d+$/.test(id||''))throw Error('Se requiere una FM-1 compatible. No se puede instalar sobre FM1 Open ni sobre otro modelo.');
   return id;
 }
 async function image(){
   const bytes=Uint8Array.from(atob(FIRMWARE),ch=>ch.charCodeAt(0));
   const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
   if(bytes.length!==610220||digest!==SHA)throw Error('El firmware no coincide con Acid Solo 0.3.0.');
   const out=new Uint8Array(bytes.length-20);let id='';
   for(let j=0;j<20;j++){const n=j*48,m=bytes[n+47];if(m!==125)id+=String.fromCharCode((m-j-1)&255);out.set(bytes.subarray(n,n+47),47*j);}
   if(id!==PRODUCT)throw Error('Identificador de paquete incorrecto.');
   out.set(bytes.subarray(960),940);return out;
 }
 function answer(f,bytes,write){
    let d=unpack(f);
    if(!d&&f?.[0]===240&&f.at(-1)===247){
      const u=convert(f.slice(1,-1),7,8);
      if(u.length===15&&u[0]===0&&u[1]===89&&u[2]===48&&number(u.slice(3,6))===0&&sum(u.slice(6,14))===u[14])d={c:48,p:u.slice(6,14)};
    }
    if(d?.c!==48||d.p.length!==8)return null;
    const a=number(d.p.slice(1,5)),n=number(d.p.slice(5,8)),finish=a===(write?0xf0000000:0xe0000000);
    if(!finish&&(!n||n>512||a+n>bytes.length))throw Error('La unidad ha solicitado un bloque fuera del paquete.');
    const data=finish?[115,117,99,99,101,115,115,0]:bytes.subarray(a,a+n);
    return {finish,a,n,reply:pack(48,[finish?0:d.p[0],...le(a,4),...le(data.length,3),...data])};
 }
 class Port{
   constructor(i,o){this.i=i;this.o=o;this.pending=[];this.recv=e=>{if(e.data[0]!==240)return;if(this.resolve)this.resolve(e.data);else if(this.pending.length<64)this.pending.push(e.data);};}
   async open(){await this.i.open();await this.o.open();this.i.addEventListener('midimessage',this.recv);await wait(300);}
   async close(){this.i.removeEventListener('midimessage',this.recv);if(this.resolve)this.resolve(null);await Promise.allSettled([this.i.close(),this.o.close()]);}
   get lost(){return [this.i,this.o].some(p=>p.state==='disconnected');}
   send(x){if(this.lost)throw Error('Se ha perdido el puerto USB.');this.o.send(x);}
   read(ms){
     if(this.pending.length)return Promise.resolve(this.pending.shift());
     return new Promise(r=>{let timer=setTimeout(()=>this.resolve(null),Math.max(1,ms));this.resolve=x=>{clearTimeout(timer);this.resolve=null;r(x);};});
   }
   async ask(q,ms){
     this.pending.length=0;this.send(q);const deadline=Date.now()+ms;
     while(Date.now()<deadline){const id=identity(await this.read(deadline-Date.now()));if(id)return id;}
   }
   async probe(){
     let id=await this.ask(Q,1100)||await this.ask(Q,1100);
     if(/^FM-1_\d{3}$/.test(id)){let full=await this.ask(FULL,650);if(full?.startsWith(id))id=full;}
     return supported(id);
   }
 }
 const portName=/fm-?1|felucca|ota|sinco|m.vave|composite|usb-midi|optimist|sloop|melodee|loom-?8/i;
 function candidates(list){return Array.from(list.values()).filter(p=>p.state==='connected'&&portName.test(p.name));}
 function pair(access){
   let i=candidates(access.inputs),o=candidates(access.outputs);
   if(i.length>1||o.length>1)throw Error('Deja conectada una sola FM-1 y desconecta los demás dispositivos MIDI USB durante la instalación.');
   if(i.length&&o.length)return new Port(i[0],o[0]);
 }
 async function returnPort(access,loader){
   await wait(3000);const end=Date.now()+(loader?35000:75000);
   while(Date.now()<end){
     let p=pair(access);if(p){
       try{await p.open();let id=await p.probe();
        if(loader?id.startsWith('ota-FM-1_'):id===PRODUCT)return p;
       }catch{}await p.close();
     }
     await wait(900);
   }
   throw Error(loader?'No se ha detectado el cargador de la FM-1.':'No se ha podido confirmar la versión tras el reinicio.');
 }
 async function serve(p,bytes,write,report,delay=wait){
   p.pending.length=0;p.send(START);await delay(2000);
   let last=Date.now(),reads=0,high=0;
   while(Date.now()-last<(write?180000:10000)){
     const pkt=await p.read(1000);
     if(!pkt){if(p.lost)throw Error('La conexión USB se ha interrumpido.');continue;}
     const a=answer(pkt,bytes,write);if(!a)continue;
     last=Date.now();
     if(!a.finish)await delay(10);
     p.send(a.reply);
     if(a.finish){
       const end=Date.now()+750;
       while(!p.lost&&Date.now()<end){
         const f=await p.read(end-Date.now());if(!f)break;
         if(answer(f,bytes,write)?.finish&&!p.lost)p.send(a.reply);
       }
       return;
     }
     reads++;high=Math.max(high,Math.min(99,Math.floor((a.a+a.n)*100/bytes.length)));
     report(write?'Escribiendo firmware · '+high+' %':'Comprobando paquete · '+reads+' bloques',write?high:0);
   }
   throw Error('Se agotó el tiempo de respuesta de la FM-1.');
 }
 async function run(access,initial,bytes,report){
    let p=pair(access);if(!p||p.i.id!==initial.i||p.o.id!==initial.o)throw Error('El puerto ha cambiado. Identifica de nuevo la unidad.');
    try{
      await p.open();const id=await p.probe();
      if(id!==initial.id)throw Error('La identidad del dispositivo ha cambiado.');
      if(!id.startsWith('ota-')){
        report('Comprobando el firmware en la FM-1…',0);await serve(p,bytes,false,report);
        await p.close();report('Esperando al cargador de la FM-1…',0);p=await returnPort(access,true);
      }
      report('Escribiendo firmware…',1);await serve(p,bytes,true,report);
      await p.close();report('Reiniciando y verificando Acid Solo 0.3.0…',99);
      p=await returnPort(access,false);report('Acid Solo 0.3.0 instalado y verificado.',100);
    }finally{await p.close();}
 }
 return {image,answer,pack,unpack,identity,supported,run,pair,serve,PRODUCT};
})();
function installControls(){
 let access,initial,bytes,working=false;
 const panel=$('installDialog'),warning=e=>{e.preventDefault();e.returnValue='';};
 function report(s,v){$('progress').value=v;$('feedback').textContent=s;}
 function ready(){
    $('detect').disabled=working;$('closeSetup').disabled=working;$('accept').disabled=working||!initial;
    $('flash').disabled=working||!initial||!$('accept').checked;
 }
 panel.oncancel=e=>{if(working)e.preventDefault();};
 $('install').onclick=()=>{
    if(hardware||heldInput){status('Desconecta primero el enlace del editor con la FM-1.',true);return;}
    initial=null;$('accept').checked=false;ready();report('Conecta una FM-1 por USB y cierra las demás aplicaciones MIDI.',0);
    panel.showModal();
 };
 $('closeSetup').onclick=()=>panel.close();$('accept').onchange=ready;
 $('detect').onclick=async()=>{
    working=true;initial=null;$('accept').checked=false;ready();
    try{
      if(!window.isSecureContext||!navigator.requestMIDIAccess)throw Error('Abre la página en Chrome o Edge de escritorio mediante HTTPS y permite MIDI con SysEx.');
      report('Solicitando acceso MIDI…',0);
      access=await navigator.requestMIDIAccess({sysex:true});bytes=await Installer.image();
      const p=Installer.pair(access);
      if(!p)throw Error('No se encuentra una FM-1 USB. Comprueba el cable de datos y los puertos.');
      try{await p.open();let id=await p.probe();
        if(id===Installer.PRODUCT){report('Esta FM-1 ya tiene Acid Solo 0.3.0. Cierra el instalador y pulsa Conectar FM-1.',100);return;}
        initial={id,i:p.i.id,o:p.o.id};report(p.i.name+' · '+id+' / Acid Solo 0.3.0 · paquete verificado.',0);
      }finally{await p.close();}
    }catch(e){report(e.message,0);}finally{working=false;ready();}
 };
 $('flash').onclick=async()=>{
    if(!initial||working||!$('accept').checked)return;
    working=true;ready();window.addEventListener('beforeunload',warning);let wake;
    try{try{wake=await navigator.wakeLock?.request('screen');}catch{}
      await Installer.run(access,initial,bytes,report);
    }catch(e){report(e.message+' Instalación sin confirmar. Si la FM-1 sigue en modo de actualización, vuelve a identificarla para reanudar.',0);}
    finally{window.removeEventListener('beforeunload',warning);wake?.release().catch(()=>{});working=false;initial=null;$('accept').checked=false;ready();}
 };
}
