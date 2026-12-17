/* name: Nachtstadt 3D
   Xplorio Art, nur Apple TV: die Landschaft „Nachtstadt“ im Look eines hochwertigen Spiels, als langsame Vorbeifahrt
   auf dem Fluss an einer Stadt bei Nacht: vorn alte Lagerhäuser an der Uferpromenade, dahinter Wohnblocks, in der
   Ferne die Hochhäuser der Innenstadt. Tausende Fenster leuchten, das Wasser zieht ihr Licht in langen Streifen.

   Aufbau wie gebirge.glsl (dort ausführlich): PASS 1 rechnet drei Ebenen Spalte für Spalte in eine Textur (uTerr),
   PASS 0 setzt Himmel, Mond, Wolken und Wasser live darüber zusammen. uFlip = 1 unter Metal, 0 in WebGL.
   Die Häuser sind Quader auf einem schräg gedrehten Raster, so zeigt jedes Haus zwei Seiten. Statt zu tasten geht
   der Strahl Zelle für Zelle durch das Raster (genau, und schnell genug, weil er jede Spalte nur einmal rechnet).
   order: 3 (Reihenfolge in der Reihe der Welten, wie die Szenen der Web-Version)
   Die Zeile darunter liest artkit.js, sie muss zu SPEED, FOC und layD() passen:
   ring: speed=1.4 foc=0.9 depth=1600,330,150
   Musik nur leise und langsam: der Mond wandert mit dem Titel (uProg), der Pegel hebt den Schein der Stadt, der Bass
   kräuselt das Wasser, die Höhen lassen die Sterne funkeln. */
uniform float uProg;uniform float uQ;uniform float uWind;
uniform float uTx;uniform float uTz;uniform float uFlip;uniform sampler2D uTerr;
#ifndef PASS
#define PASS 0
#endif

const float CH=9.;                   /* Augenhöhe über dem Wasser (m) */
const float FOC=.9;                  /* Brennweite in Bildhöhen */
const float HZ=.34;                  /* Horizont im Bild (von unten) */
const float SPEED=1.4;                /* Fahrt (m je Einheit uT) */
const float WL=0.;                   /* Wasserspiegel */
const float QH=2.5;                  /* Höhe der Straßen und der Promenade über dem Wasser */

float layD(float k){return k<.5?1600.:(k<1.5?330.:150.);}   /* etwa die mittlere Tiefe jeder Ebene, sonst wirken die Häuser schmal */
float layA(float k){return k<.5?750.:(k<1.5?175.:110.);}
float layB(float k){return k<.5?6000.:(k<1.5?750.:175.);}   /* die Ebenen schließen lückenlos aneinander: Straßen statt Wasser zwischen den Reihen */

/* der Mond: wandert über den ganzen Titel nur ein kleines Stück, hoch über der Stadt wie in der 2D-Szene */
vec3 moonDir(){float pr=clamp(uProg,0.,1.);
 float az=-.3+.6*pr,el=.52+.04*sin(3.1416*pr);
 return normalize(vec3(sin(az)*cos(el),sin(el),cos(az)*cos(el)));}
vec3 glowCol(){return mix(vec3(.8,.4,.25),uC3*1.1+.05,.5);}     /* der Schein der Stadt am Himmel */
vec3 hazeCol(vec3 rd){float y=max(rd.y,0.);
 return mix(mix(uC0,uC1,.35)*.5+.02+glowCol()*.08,uC0*.35+.01,smoothstep(0.,.35,y));}
vec3 skyCol(vec3 rd,vec3 M){
 float y=max(rd.y,0.);
 vec3 zen=uC0*.18+.004;
 vec3 c=mix(hazeCol(rd),zen,pow(smoothstep(0.,.7,y),.6));
 float s=max(dot(rd,M),0.);
 c+=vec3(.55,.62,.8)*(.025*pow(s,8.)+.06*pow(s,120.));
 return c;}

#if PASS==1
/* ---------- die Häuser einer Ebene ---------- */
float gL=0.;
float gA=1.;   /* Alpha der Ausgabe: unter 1 markiert ein Fenster, das in PASS 0 an- und ausgeht (Wert = seine Gruppe) */
float cellS(){return gL<.5?55.:(gL<1.5?40.:34.);}
float rotA(){return gL<.5?.38:(gL<1.5?.52:.6);}
/* ein Haus je Zelle: Grundfläche (Rand in der Zelle) und Höhe; 0 = keine Bebauung (Platz, Park) */
vec4 house(vec2 id,out float h){
 float S=cellS();
 vec2 m0=vec2(.1+.08*hash(id+1.),.1+.08*hash(id+2.)),m1=vec2(.9-.08*hash(id+3.),.9-.08*hash(id+4.));   /* breite Grundfläche */
 vec2 wc=(id+.5)*S;                                  /* Mitte der Zelle in der gedrehten Ebene */
 float r=hash(id+5.);
 if(gL<.5){
  float dt=smoothstep(.55,.8,noise(wc*.00035+uSeed*.7));    /* Innenstadt: ein paar hohe Türme */
  h=40.+50.*r+dt*step(.6,hash(id+7.))*(50.+150.*pow(hash(id+6.),1.6));
  if(hash(id+8.)<.5)h=0.;}
 else if(gL<1.5){
  h=25.+35.*r;
  if(hash(id+8.)<.65)h=0.;}
 else{
  h=30.+45.*r+25.*step(.75,hash(id+6.));   /* vorn: hohe Häuser, die in den Himmel ragen, weit auseinander */
  if(hash(id+8.)<.5)h=0.;}
 vec4 b=vec4(m0,m1)*S+vec4(id*S,id*S);
 /* Häuser, die über den Rand der Ebene ragen, würden dort abgeschnitten und nur als dünner Streifen erscheinen */
 float a=rotA(),sa=sin(a),ca=cos(a);
 float zmin=min(min(-sa*b.x+ca*b.y,-sa*b.z+ca*b.y),min(-sa*b.x+ca*b.w,-sa*b.z+ca*b.w));
 if(zmin<layA(gL)+2.||zmin>layB(gL))h=0.;   /* jedes Haus gehört der Ebene, in der es beginnt, und wird dort ganz gezeichnet */
 return b;}

/* Strahl durch das gedrehte Raster: Treffer (t, Art 0 Boden 1 Wand x 2 Wand z 3 Dach, Haus-Nummer) */
vec4 trace(vec3 ro,vec3 rd,float t0,float t1,out vec2 hid){
 float a=rotA(),S=cellS();
 mat2 Rm=mat2(cos(a),sin(a),-sin(a),cos(a));
 vec2 o=Rm*(ro.xz),d=Rm*(rd.xz);
 vec2 inv=1./max(abs(d),vec2(1e-5))*sign(d+1e-9);
 hid=vec2(0.);
 /* Boden (Straßen und Plätze) */
 float tg=rd.y<0.?(QH-ro.y)/rd.y:1e9;
 float t=t0;
 vec2 q=o+t*d,c=floor(q/S);
 vec2 st=sign(d),tm=((c+max(st,0.))*S-o)*inv,td=abs(S*inv);
 float hmax=gL<.5?260.:(gL<1.5?70.:110.);
 for(int i=0;i<200;i++){
  if(t>t1+2.*S||t>tg)break;
  if(rd.y>0.&&ro.y+t*rd.y>hmax)return vec4(-1.);
  float tn=min(tm.x,tm.y);
  float h;vec4 b=house(c,h);
  if(h>0.){
   vec2 ta=(b.xy-o)*inv,tb=(b.zw-o)*inv;
   vec2 tmin=min(ta,tb),tmax=max(ta,tb);
   float tin=max(tmin.x,tmin.y),tout=min(tmax.x,tmax.y);
   if(tin<tout&&tout>t&&tin<tn){
    float te=max(tin,t);
    float ye=ro.y+te*rd.y;
    hid=c;
    if(ye<=h&&ye>=QH-.01)return vec4(te,tmin.x>tmin.y?1.:2.,h,0.);
    if(rd.y<0.){float tr=(h-ro.y)/rd.y;if(tr>=te&&tr<=tout)return vec4(tr,3.,h,0.);}
   }
  }
  t=tn;
  if(tm.x<tm.y){tm.x+=td.x;c.x+=st.x;}else{tm.y+=td.y;c.y+=st.y;}
 }
 if(tg<=t1&&tg>=t0){hid=vec2(0.);return vec4(tg,0.,0.,0.);}
 return vec4(-1.);}

vec3 shadeCity(vec3 p,vec3 rd,vec4 hit,vec2 hid,vec3 M){
 float a=rotA();
 mat2 Rm=mat2(cos(a),sin(a),-sin(a),cos(a));
 vec2 q=Rm*p.xz;
 float kind=hit.y,h=hit.z;
 vec3 glow=glowCol();
 if(kind<.5){                                        /* Straße: dunkel, warmes Licht der Laternen */
  float lamp=pow(noise(p.xz*.08+uSeed),3.)*1.5;
  vec3 c=vec3(.02,.019,.022)+glow*.15*lamp;
  if(gL>1.5){float lx=fract(p.x/18.)-.5,lz=p.z-layA(2.)-4.;     /* Laternen an der Promenade: Lichtkegel auf dem Pflaster */
   c+=vec3(1.,.7,.4)*.5*exp(-(lx*lx*18.*18.+lz*lz)/18.);}
  return c;}
 float bh=hash(hid+21.);
 /* jedes Haus hat seinen Typ: 0 Backstein, 1 Glas und Stahl, 2 Altbau mit Gesimsen, 3 Beton mit Fensterbändern */
 float ty=floor(hash(hid+33.)*4.);
 if(gL<.5&&h>90.)ty=hash(hid+34.)<.6?1.:3.;           /* die Hochhäuser der Innenstadt: Glas oder Beton */
 vec3 wall=ty<.5?mix(vec3(.09,.05,.04),vec3(.13,.07,.05),bh):
           ty<1.5?mix(vec3(.03,.04,.06),vec3(.05,.06,.08),bh):
           ty<2.5?mix(vec3(.11,.1,.09),vec3(.15,.13,.1),bh):
                  mix(vec3(.07,.07,.075),vec3(.1,.1,.1),bh);
 if(gL>1.5)wall*=.6;
 if(kind>2.5){                                       /* Dach: dunkel, etwas Mondlicht, rotes Licht auf hohen Türmen */
  vec3 c=wall*.6+vec3(.04,.05,.08)*M.y;
  vec2 f=fract(q/cellS());
  c*=.85+.3*step(.5,hash(floor(f*6.)+hid));          /* Aufbauten und Kiesflächen */
  if(h>120.){float dd=length(f-.5);c+=vec3(1.,.1,.05)*3.*smoothstep(.06,.03,dd);}
  return c;}
 /* Wand mit Fenstern: u entlang der Wand, Stockwerke in der Höhe */
 float u=kind<1.5?q.y:q.x;
 float fl=ty<1.5?3.4:(ty<2.5?4.1:3.5),wd=ty<.5?3.:(ty<1.5?2.2:(ty<2.5?2.6:6.));
 if(gL<.5){fl=3.6;wd=ty<1.5?3.:3.2;}
 vec2 g=vec2(u/wd,(p.y-QH)/fl);vec2 gi=floor(g),gf=fract(g);
 float win=ty<.5?step(.2,gf.x)*step(gf.x,.8)*step(.25,gf.y)*step(gf.y,.82):
           ty<1.5?step(.06,gf.x)*step(gf.x,.94)*step(.12,gf.y)*step(gf.y,.9):
           ty<2.5?step(.28,gf.x)*step(gf.x,.72)*step(.18,gf.y)*step(gf.y,.86):
                  step(.02,gf.x)*step(.3,gf.y)*step(gf.y,.72);       /* Fensterband */
 float shop=step(gi.y,0.)*step(.4,hash(hid+gi.x+41.))*step(gL,1.5);   /* unten Läden mit großen Scheiben */
 if(gi.y<.5&&gL<1.5)win=step(.08,gf.x)*step(gf.x,.92)*step(.1,gf.y)*step(gf.y,.8);
 float wh=hash(gi+hid*7.31+3.);
 float pl=(gL>1.5?.03:.05)+.08*hash(hid+9.)+(ty>.5&&ty<1.5?.05:0.);
 float lit=step(wh,pl)*win;
 if(shop>.5)lit=win;
 /* weitere Fenster gehen im Lauf der Zeit an und aus: hell gezeichnet, ihre Gruppe steht im Alpha */
 /* die Gruppe gilt für die ganze Zelle samt Rahmen, so bleibt beim Ausgehen kein heller Rand stehen */
 float flk=step(pl,wh)*step(wh,pl*2.2)*(1.-shop);
 if(flk>.5){lit=win;gA=(254.-floor(hash(gi*2.3+hid*5.1)*40.))/255.;}
 float warm=hash(gi*1.7+hid+5.);
 vec3 lc=warm<.75?vec3(1.,.72,.4):(warm<.92?vec3(.75,.85,1.):vec3(1.,.9,.75));
 if(ty>.5&&ty<1.5&&warm<.5)lc=vec3(.85,.9,1.);        /* Büros: kühles Licht */
 if(shop>.5)lc=mix(vec3(1.,.8,.55),vec3(.6,.9,1.),step(.7,hash(hid+gi.x+42.)))*1.2;
 lc*=.9+.9*hash(gi+hid*3.+8.);
 /* im Fenster: Sprossen, Vorhänge, ein Lichtverlauf zur Decke */
 vec2 wf=gf;
 float bars=ty<.5||ty>1.5&&ty<2.5?max(step(abs(wf.x-.5),.018),step(abs(wf.y-.6),.02)):step(abs(fract(wf.x*2.)-.5),.02);
 if(shop>.5)bars=step(abs(fract(wf.x*3.)-.5),.015);
 float cur=hash(gi+hid*1.3+77.);
 lc*=1.-.5*bars;
 lc*=mix(1.,.55+.45*smoothstep(.2,.8,abs(wf.x-.5)*2.),step(.6,cur));   /* zugezogene Vorhänge: in der Mitte dunkler */
 lc*=.8+.25*wf.y;
 /* die Seite zum Mond etwas heller, die andere im Schein der Stadt */
 vec3 n=kind<1.5?vec3(Rm[0].x,0.,Rm[1].x)*-sign(rd.x*Rm[0].x+rd.z*Rm[1].x+1e-9):vec3(Rm[0].y,0.,Rm[1].y)*-sign(rd.x*Rm[0].y+rd.z*Rm[1].y+1e-9);
 /* die Wand selbst: Fugen, Gesimse je Stockwerk, Pfeiler, oben ein Abschluss, Flecken vom Wetter */
 float tex=.85+.25*noise(vec2(u,p.y)*.6+hid)+.08*noise(vec2(u,p.y)*4.);
 if(ty<.5)tex*=.92+.08*step(.1,fract(p.y*3.))*step(.06,fract(u*1.5+.5*floor(p.y*3.)));   /* Backstein */
 if(ty>1.5&&ty<2.5)tex*=1.+.35*step(gf.y,.08)+.2*step(.93,gf.y);                         /* Gesimse */
 if(ty>2.5)tex*=1.+.15*step(.72,gf.y)*step(gf.y,.78);
 if(ty>.5&&ty<1.5)tex*=1.+.25*step(abs(fract(g.x)-.03),.03);                              /* Stahlprofile */
 tex*=1.+.4*smoothstep(1.2,.3,h-p.y);                 /* der obere Abschluss fängt Licht */
 vec3 c=wall*tex*(.3+.7*max(dot(n,M),0.))*vec3(.6,.7,1.)+wall*glow*.25*smoothstep(30.,0.,p.y);
 c=mix(c,c*.7+vec3(.004,.006,.01)*hash(gi+hid),win*(1.-lit));
 c=mix(c,lc,lit);
 return c;}

void main(){
 float W=uRes.x,H=uRes.y/3.;
 float i=floor(gl_FragCoord.x),r=floor(uFlip>.5?uRes.y-gl_FragCoord.y:gl_FragCoord.y);
 gL=floor(r/H);
 float rr=r-gL*H;
 float j=uTz+mod(i-mod(uTz,W),W);
 float D=layD(gL);
 vec3 ro=vec3((j+.5)*D/(FOC*H),CH,0.);
 vec3 rd=normalize(vec3(0.,((rr+.5)/H-HZ)/FOC,1.));
 vec3 M=moonDir();
 float t0=layA(gL)/rd.z,t1=layB(gL)/rd.z;
 if(ro.y+t0*rd.y<WL){gl_FragColor=vec4(0.);return;}  /* das Wasser zeigt das Bild */
 /* vorn die Kaimauer der Promenade */
 if(gL>1.5&&ro.y+t0*rd.y<QH){
  float y=ro.y+t0*rd.y;
  vec3 c=vec3(.03,.028,.03)*(.7+.3*noise(vec2(ro.x*.5,y*3.)));
  c=c/(1.+c);gl_FragColor=vec4(pow(c,vec3(.4545)),1.);return;}
 vec2 hid;vec4 hit=trace(ro,rd,t0,t1,hid);
 if(hit.x<0.){gl_FragColor=vec4(0.);return;}
 vec3 p=ro+hit.x*rd;
 vec3 c=shadeCity(p,rd,hit,hid,M);
 /* Dunst: die Ferne verschwindet im Schein der Stadt */
 c=mix(c,hazeCol(rd)*.8,1.-exp(-hit.x*(gL<.5?.00022:.00012)));
 c*=.9;
 c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14);
 gl_FragColor=vec4(pow(clamp(c,0.,1.),vec3(.4545)),gA);
}

#else
/* ---------- das Bild ---------- */
vec3 tone(vec3 c){c*=.9*(1.+.05*uA.w);c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14);return pow(clamp(c,0.,1.),vec3(.4545));}
vec4 layer(float k,float x,float v){
 float W=uTx,H=uTz;
 float j=uT*SPEED*FOC*H/layD(k)+x*H;
 float rr=v*H;
 if(rr<.5||rr>H-.5)return vec4(0.);
 vec4 l=texture2D(uTerr,vec2(j/W,(k*H+rr)/(3.*H)));
 /* Fenster, die an- und ausgehen: jede der 40 Gruppen hat ihren eigenen langsamen Takt */
 if(l.a>.83&&l.a<.997&&max(l.r,max(l.g,l.b))>.3){
  float g=floor(254.5-l.a*255.)+k*41.;
  float on=step(fract(uT/(25.+50.*hash(vec2(g,3.)))+hash(vec2(g,7.))),.55);
  l.rgb*=mix(.08,1.,on);l.a=1.;}
 else if(l.a>.83)l.a=1.;
 return l;}
vec4 layerSoft(float k,float x,float v){float d=.7/uTz;vec4 s=vec4(0.);
 for(int i=0;i<4;i++){vec2 o=vec2(i==0||i==1?-d:d,i==0||i==2?-d:d)*vec2(1.,.8);vec4 l=layer(k,x+o.x,v+o.y);s+=vec4(l.rgb*l.a,l.a);}
 return s.a>0.?vec4(s.rgb/s.a,s.a*.25):vec4(0.);}
float wave(vec2 p){return noise(p*vec2(.25,.9)+vec2(uT*.15,uT*.3))*.6+noise(p*vec2(.7,2.)+vec2(-uT*.25,uT*.5))*.3+noise(p*2.6+uT*.6)*.1;}
vec3 sky(vec3 rd,vec3 M,vec2 uv){
 vec3 c=tone(skyCol(rd,M));
 if(rd.y>0.){
  /* Sterne, über der Stadt vom Schein verschluckt */
  vec2 sp=rd.xy/(rd.z+.6)*vec2(420.,420.);vec2 si=floor(sp);
  float hs=hash(si+uSeed*13.);
  float star=step(.993,hs)*smoothstep(.45,.1,length(fract(sp)-.5))*(.5+.5*sin(uT*.8*hash(si+2.)*(1.+uA.z)+hs*40.));
  c+=vec3(.8,.85,1.)*star*smoothstep(.06,.3,rd.y)*.8;
  /* der Mond */
  float s=dot(rd,M);
  float md=acos(clamp(s,-1.,1.));
  /* die Scheibe im Bild gemessen, damit sie überall rund bleibt */
  vec2 dm=vec2((uv.x-.5)*uRes.x/uRes.y,uv.y-HZ)-vec2(M.x,M.y)/M.z*FOC;
  float rm=length(dm),px=1.5/uRes.y;
  float disc=smoothstep(.03+px,.03-px,rm);
  vec2 mq=dm*360.;
  float crater=.82+.18*noise(mq*.6+3.);
  c=mix(c,vec3(.85,.82,.8)*crater,disc);
  c+=vec3(.5,.48,.5)*(.25*exp(-md*25.)+.1*exp(-md*6.));   /* diesiger Hof um den Mond */
  /* Wolkenbänder, von unten vom Schein der Stadt angeleuchtet, am Mond hell gerändert */
  vec2 q=rd.xz/(rd.y+.1)*.9+vec2(uT*.009,uT*.003)+uSeed;
  float f=fbm4(q)*.65+fbm4(q*2.7+3.)*.35;
  float cov=smoothstep(.5,.7,f)*smoothstep(.0,.12,rd.y);
  vec3 cc=tone(vec3(.03,.035,.06)+glowCol()*.2*smoothstep(.5,0.,rd.y)*(1.+.3*uA.w)+vec3(.5,.55,.7)*.12*pow(max(s,0.),30.));
  c=mix(c,cc,cov*.85);}
 return c;}
vec3 scene(float x,float v,vec3 rd,vec3 M,vec2 uv){
 vec3 c=sky(rd,M,uv);
 for(int k=0;k<3;k++){vec4 l=k==2?layerSoft(2.,x,v):layer(float(k),x,v);c=mix(c,l.rgb,l.a);}
 return c;}

void main(){
 vec2 uv=gl_FragCoord.xy/uRes;float asp=uRes.x/uRes.y;
 vec3 M=moonDir();
 float x=(uv.x-.5)*asp;
 vec3 rd=normalize(vec3(x,uv.y-HZ,FOC));
 vec3 c=scene(x,uv.y,rd,M,uv);
 if(uv.y<HZ){
  vec4 near=layerSoft(2.,x,uv.y);
  near.a=max(near.a,max(layer(0.,x,uv.y).a,layer(1.,x,uv.y).a));   /* Wasser nur, wo keine Ebene Stadt oder Straße zeigt */
  if(near.a<.99){
   float a=(HZ-uv.y)/FOC;
   float dist=CH/max(a,1e-4);
   vec2 P=vec2(x*dist+uT*SPEED,dist);
   float e=.12+.004*dist,amp=(.5+.5*uA.x)/(1.+dist*.01);
   float w0=wave(P),wx=wave(P+vec2(e,0.)),wz=wave(P+vec2(0.,e));
   vec2 n=vec2(w0-wx,w0-wz)/e*amp;
   float dv=n.y*.06,du=n.x*.03;
   /* Spiegelung: die Lichter der Stadt in langen, senkrechten Streifen (mehrere Proben übereinander) */
   vec3 rdr=normalize(vec3(x+du,a+n.y*.5,FOC));
   vec3 refl=sky(rdr,M,uv)*.8,lights=vec3(0.);
   for(int k=0;k<3;k++){float sh=HZ-(CH-QH*.0)/layA(float(k))*FOC;
    vec4 l=layer(float(k),x+du,2.*sh-uv.y+dv);refl=mix(refl,l.rgb*.75,l.a);
    for(int s=1;s<4;s++){float o=float(s)*(.006+.25*(HZ-uv.y))*.12;
     vec4 m=layer(float(k),x+du,2.*sh-uv.y+dv+o);
     lights=max(lights,m.rgb*m.a*smoothstep(.55,1.,max(m.r,max(m.g,m.b)))*(1.-float(s)*.2));}}
   float ae=max(a-n.y*.35,.002);
   float fr=.2+.8*pow(1.-ae/sqrt(ae*ae+1.),5.);
   vec3 wc=mix(vec3(.005,.01,.02),refl,.5+.5*fr)+lights*.55;
   /* der Mond als Glitzerbahn */
   float sx=x+du-M.x/max(M.z,.15)*FOC;
   wc+=vec3(.6,.65,.75)*smoothstep(.55,1.,-n.y*6.)*smoothstep(.12,0.,abs(sx))*smoothstep(.05,.3,M.y)*.6;
   c=mix(wc,c,near.a);
  }
 }
 gl_FragColor=vec4(finish(c,uv),1.);
}
#endif
