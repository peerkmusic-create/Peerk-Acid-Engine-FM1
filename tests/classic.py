"""Cross-check Web MIDI frames against the original Python sender."""
import sys, subprocess, json, glob
from pathlib import Path
root=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(root/'firmware'))
import fm1_install as I
img=I.load_package(str(next((root/'firmware').glob('*.fwsc'))),False)[1]
def wrap(raw):
    return [240,*I.pack7(raw),247]
def req(addr,n):
    b=bytearray([0,89,48,0,0,0,0])+addr.to_bytes(4,'little')+n.to_bytes(3,'little')
    b.append(~sum(b[6:])&255)
    return wrap(b)
test=[[req(a,n),list(I.response(a,img[a:a+n]))] for a,n in [(0,64),(64,160),(4096,512),(610000,200)]]
data={'identity':wrap(bytes([0,89,17,0,0,0])+b'FM-1_015'+bytes(20)),'test':test}
script=(root/'src/ui/installer.js').read_text()+"""
const check=require('node:assert/strict'),d=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
check.equal(Installer.identity(d.identity),'FM-1_015');
const raw=require('node:fs').readFileSync('firmware/Peerk_Acid_Solo_FM1_0.3.0.fwsc'),FIRMWARE=raw.toString('base64');
Installer.image().then(img=>{for(let [req,res] of d.test)check.deepEqual(Installer.answer(req,img,true).reply,res);console.log('Python / browser classic protocol OK');});
"""
subprocess.run(['node','-e',script],input=json.dumps(data).encode(),cwd=root,check=True)
