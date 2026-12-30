"""Bundle the self-contained editor. Re-run build-engine.sh for DSP changes."""
import base64
import json
import re
from pathlib import Path
ROOT = Path(__file__).resolve().parent
def read(name): return (ROOT / name).read_text(encoding="utf-8")
def b64(name): return base64.b64encode((ROOT / name).read_bytes()).decode("ascii")
params = read("core/acid_params.h")
keys = re.findall(r"ap_(\w+)", params.split("AP_COUNT")[0])
rows = re.findall(r'\{"([^"]+)",([-\d.]+)f,([-\d.]+)f,(\d+),(\d+)\}', params)
assert len(keys)==len(rows)
specs = [dict(key=k,label=name,lo=float(lo),hi=float(hi),init=int(init),integer=bool(int(integer)))
         for k,(name,lo,hi,init,integer) in zip(keys, rows)]
songs = re.findall(r'^\s*\{"[^"]*",\s*"[^"]*",\s*"([^"]+)"',read("core/acid_songs.h"),re.M)
sc = read("core/acid_scales.h")
scales = list(zip(re.findall(r'"([^"]+)"',sc),map(int,re.search(r'ac_scales\[\]=\{([^}]+)',sc)[1].split(','))))
assert len(songs)==31 and len(scales)==30
constants=dict(SPECS=specs,SONGS=songs,SCALES=scales,TABS=json.loads(read("panels.json")),FIRMWARE=b64("../firmware/Peerk_Acid_Solo_FM1_0.3.0.fwsc"),WASM=b64("engine.wasm"),WORKLET=read("ui/wasm.js")+read("ui/worklet.js"))
bank=read("vst/TranceBank.cpp")
def block(k):
    return bytes(map(int,re.findall(r'\d+',bank.split('char '+k+'[]={')[1].split('};')[0])))
m=block("bytes")
clips=[[name.replace('ÔÇô','–'),base64.b64encode(m[int(a):int(a)+int(n)]).decode()] for name,a,n in re.findall(r'\{"(.*?)",bytes\+(\d+),(\d+)\}',bank)]
clips.append(["Jale / 128 steps",base64.b64encode(block("correctedJale")).decode()])
assert len(clips)==75,len(clips)
constants["CLIPS"]=clips
script="\n".join(f"const {name}={json.dumps(val, ensure_ascii=False)};" for name,val in constants.items())
script+="\n"+"\n".join(read("ui/"+f) for f in ["wasm.js","protocol.js","local.js","installer.js","clips.js","bridge.js","editor.js"])
style=read("ui/style.css").replace("FONTDATA",b64("assets/BarlowCondensed-SemiBold.ttf"))
html=read("ui/template.html").replace("/*STYLE*/",style).replace("/*BUNDLE*/",script)
(ROOT.parent/"index.html").write_text(html,encoding="utf-8")
