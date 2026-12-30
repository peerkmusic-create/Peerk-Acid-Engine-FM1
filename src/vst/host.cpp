// Peerk Acid Engine 0.4.9, WebAssembly host. AGPL-3.0
#include "Engine.h"
struct WireStep {uint8_t note,gate,accent,slide,repeat,prob;uint16_t lock[3];};
static_assert(sizeof(WireStep)==12);
extern "C" int sync_engine(float**,WireStep**);
extern "C" void set_position(int);
static pae::Engine synth;
static pae::Pattern pattern;
static bool run;
static double beat;
struct Event {int32_t tick,end,note,velocity;};
static Event seq[32768];
static int nseq=0,ppq=96,duration=0,cursor=0,currentEnd=0;
extern "C" Event* events(){return seq;}
extern "C" void set_clip(int n,int ticks,int total){
    nseq=std::min(n,32768);ppq=std::max(1,ticks);duration=std::max(1,total);cursor=currentEnd=0;beat=0;
    synth.sequence(0,false,pattern);synth.noteOff();
}
extern "C" double playhead(){return beat;}


static int32_t audio[512];
static int held=-1;
static int key=-1;
static int os=2;
static void update(){
 float *v;WireStep *s;
 if(!sync_engine(&v,&s))return;
 auto &p=synth.p;
 #include "mapping.inc"
 p.bpm=std::round(p.bpm);
 if(os!=(1<<p.quality)){os=1<<p.quality;synth.configureVoice(44100,os);synth.ringPos=0;}
 for(int j=0;j<64;j++){
   auto &t=pattern[j];auto &w=s[j];
   t.note=w.note;t.gate=w.gate;t.repeat=w.repeat;t.probability=w.prob;t.slide=w.slide;t.accent=w.accent;
   auto f=[&](int i,float l,float h){return w.lock[i]==0?-1.f:l+(w.lock[i]-1)*(h-l)/16383.f;};
   t.cutoff=f(0,25,16000);t.decay=f(1,.02f,2);t.drive=f(2,0,1);
 }
}
extern "C" void host_init(){synth.prepare(44100);update();}
extern "C" void host_play(int on){
 synth.sequence(0,false,pattern);synth.noteOff();key=held=-1;cursor=currentEnd=0;run=on;beat=0;set_position(-1);
}
extern "C" void preview_note(int n,int v){
 update();
 if(synth.p.mode==1){
   if(v){if(key<0)beat=0;key=n;}else if(key==n)key=-1;
 }else if(!run||synth.p.mode==2){
   if(v){synth.noteOn(n,float(v)/127,held>=0);held=n;}
   else if(held==n){synth.noteOff();held=-1;}
 }
}
extern "C" int32_t* render(unsigned count){
 if(count>256)return nullptr;
 update();
 auto &p=synth.p;
 const double step=p.bpm/(60.*44100);
 for(unsigned i=0;i<count;++i){
   if(nseq&&run){
     auto tick=beat*ppq;
     if(tick>=duration){tick-=duration;beat=tick/ppq;cursor=currentEnd=0;synth.noteOff();}
     if(currentEnd&&tick>=currentEnd){synth.noteOff();currentEnd=0;}
     while(cursor<nseq&&seq[cursor].tick<=tick){
       auto &e=seq[cursor++];synth.noteOn(pae::clamp(e.note+p.root,0,127),e.velocity/127.f,currentEnd>e.tick);currentEnd=e.end;
     }
   }else synth.sequence(beat,(run&&p.mode!=2)||(key>=0&&p.mode==1),pattern,key>=0&&p.mode==1?key-60:0);
   auto frame=synth.tick(beat);
   for(int c=0;c<2;++c)audio[2*i+c]=int32_t(frame[c]*32767.f);
   if(run||key>=0)beat+=step;
 }
 set_position(synth.activeStep);
 return audio;
}
