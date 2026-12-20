/* name: Gebirge 3D
   Xplorio Art, nur Apple TV: die Landschaft „Gebirge“ im Look eines hochwertigen Spiels, als langsame Vorbeifahrt
   an einem Bergsee entlang. Wie in der Web-Version ziehen Ebenen verschieden schnell vorbei (nah schneller als fern),
   jede Ebene ist hier aber echtes 3D: Gelände, Wald, Fels und Schnee, per Raymarching mit Licht und Schatten.

   Damit das Apple TV es in 4K und 60 fps schafft, wird nicht jedes Bild neu gerechnet:
   PASS 1  rechnet die Ebenen Spalte für Spalte in eine Textur (uTerr): drei Ebenen übereinander, je H Zeilen,
           W Spalten als Ring. Jede Spalte ist ein Blick geradeaus von ihrer eigenen Stelle am Ufer (in x parallel,
           in y perspektivisch), so kann eine Ebene seitlich gleiten. Neue Spalten kommen dazu, wenn sie ins Bild
           ziehen, alte werden reihum neu gerechnet, damit das Licht der wandernden Sonne folgt.
           uTx = (ungenutzt), uTz = globale Spalte, mit der dieser Stapel beginnt.
   PASS 0  das Bild: Himmel und Wolken live, die drei Ebenen darüber, davor der See, der sie spiegelt.
           uTx = W (Spalten im Ring), uTz = H (Zeilen je Ebene).
   uFlip = 1 unter Metal (Texturen zählen Zeilen von oben), 0 in WebGL.
   Die App muss wissen, wie schnell jede Ebene gleitet (die Zeile darunter liest artkit.js, sie muss zu SPEED, FOC und
   layD() passen):
   order: 2 (Reihenfolge in der Reihe der Welten, wie die Szenen der Web-Version)
   ring: speed=3.5 foc=0.9 depth=9000,2300,520
   Musik nur leise und langsam: die Sonne wandert mit dem Titel (uProg), der Pegel hebt das Licht, der Bass kräuselt
   den See, uT trägt das Tempo der Fahrt. */
uniform float uProg;uniform float uQ;uniform float uWind;uniform vec4 uSt;
uniform float uTx;uniform float uTz;uniform float uFlip;uniform sampler2D uTerr;
#ifndef PASS
#define PASS 0
#endif

const float CH=24.;                  /* Augenhöhe über dem See (m) */
const float FOC=.9;                  /* Brennweite in Bildhöhen */
const float HZ=.36;                  /* Horizont im Bild (von unten) */
const float SPEED=3.5;                /* Fahrt (m je Einheit uT): langsam, auch bei schneller Musik */
const float WL=0.;                   /* Wasserspiegel */
const mat2 M2=mat2(.8,-.6,.6,.8);
const mat2 RT=mat2(.83,.56,-.56,.83);   /* Raster der Bäume, gedreht */

/* die drei Ebenen: typische Entfernung (danach gleitet sie), Anfang und Ende */
float layD(float k){return k<.5?9000.:(k<1.5?2300.:520.);}
float layA(float k){return k<.5?4000.:(k<1.5?1200.:240.);}
float layB(float k){return k<.5?40000.:(k<1.5?4000.:1200.);}

/* der Sonnenstand: echt aus Uhrzeit, Datum und Ort (uSt.xyz: Richtung, die Kamera blickt nach Süden, x nach Westen;
   uSt.w = 1, Engine.swift sunNow), sonst wandert die Sonne mit dem Titel. Nachts übernimmt der Mond das Licht:
   schwach und bläulich, dazu Sterne. dayK: 1 am Tag, 0 in der Nacht, dazwischen die Dämmerung. */
float sunY(){return uSt.w>.5?normalize(uSt.xyz).y:1.;}
float dayK(){return smoothstep(-.1,.04,sunY());}
/* Zellen (Mondkrater): Abstand zum nächsten und zweitnächsten Punkt, cid: Zufallszahl der Zelle */
float cid=0.;
vec2 cells(vec2 p){vec2 i=floor(p),f=fract(p);float d1=9.,d2=9.;cid=0.;
 for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 g=vec2(float(x),float(y));
  vec2 o=g+.15+.7*vec2(hash(i+g),hash(i+g+5.3))-f;float d=dot(o,o);
  if(d<d1){d2=d1;d1=d;cid=hash(i+g+.5);}else if(d<d2)d2=d;}
 return sqrt(vec2(d1,d2));}
vec3 moonDir(){return normalize(vec3(-.42,.55,.9));}   /* der Mond, nachts schräg vor uns */
vec3 sunDir(){
 if(uSt.w>.5){vec3 S=normalize(uSt.xyz);
  vec3 sd=normalize(vec3(S.x,max(S.y,.015),S.z));
  vec3 md=moonDir();
  return normalize(mix(md,sd,smoothstep(-.1,-.07,S.y)));}
 float pr=clamp(uProg,0.,1.);
 float az=-.85+1.7*pr,el=.035+.43*sin(3.1416*pr);
 return normalize(vec3(sin(az)*cos(el),sin(el),.45*cos(az)*cos(el)));}
vec3 sunCol(vec3 L){vec3 c=mix(vec3(1.,.56,.3),vec3(1.,.93,.82),smoothstep(.08,.4,L.y));c=mix(c,c*(.55+.9*uC3),.25);
 c*=mix(.2,1.,smoothstep(-.03,.03,sunY()));        /* Sonne unter dem Horizont: kein direktes Licht mehr */
 return mix(vec3(.45,.55,.85)*.2,c,dayK());}   /* nachts: Mondlicht */
vec3 fogCol(vec3 rd,vec3 L){float s=max(dot(rd,L),0.);
 vec3 f=mix(vec3(.55,.69,.88),mix(uC1,uC3,.5)*1.2+.1,.2);
 f=mix(f,vec3(1.,.68,.46),(1.-smoothstep(.05,.35,L.y))*.5);
 f*=mix(.06,1.,dayK());
 return f+sunCol(L)*.35*pow(s,8.);}
vec3 skyCol(vec3 rd,vec3 L){
 float y=max(rd.y,0.);
 vec3 zen=mix(vec3(.07,.27,.75),uC1*1.2+.05,.22),hor=fogCol(rd,L);
 zen*=1.-.35*(1.-smoothstep(.0,.35,L.y));
 vec3 c=mix(hor,zen,pow(y,.42));
 /* Dämmerung und Nacht: der Himmel wird dunkelblau, am Horizont glüht es rot nach, solange die Sonne knapp darunter steht */
 float dk=dayK(),sy=sunY();
 vec3 nc=mix(vec3(.03,.045,.09),vec3(.005,.009,.025),pow(y,.5));
 nc+=vec3(.55,.22,.14)*exp(-y*7.)*smoothstep(-.14,-.02,sy)*(1.-smoothstep(-.02,.06,sy));
 c=mix(nc,c,dk);
 float s=max(dot(rd,L),0.);
 c+=sunCol(L)*(.2*pow(s,6.)+.45*pow(s,90.))*(.6+.8*uA.w)+sunCol(L)*7.*smoothstep(.9993,.9996,s)*(uSt.w>.5?smoothstep(-.012,.01,sy):1.);   /* den Mond zeichnet scene() rund ins Bild */
 return c;}

/* Rauschen mit Ableitung (Wert -1..1) */
vec3 nd(vec2 x){vec2 i=floor(x),f=fract(x);
 vec2 u=f*f*f*(f*(f*6.-15.)+10.),du=30.*f*f*(f*(f-2.)+1.);
 float a=hash(i),b=hash(i+vec2(1.,0.)),c=hash(i+vec2(0.,1.)),d=hash(i+vec2(1.,1.));
 float k1=b-a,k2=c-a,k4=a-b-c+d;
 return vec3(-1.+2.*(a+k1*u.x+k2*u.y+k4*u.x*u.y),2.*du*vec2(k1+k4*u.y,k2+k4*u.x));}

#if PASS==1
/* ---------- Gelände einer Ebene ---------- */
float gL=0.;                          /* Ebene, die gerade gerechnet wird */
/* Erosion: steile Hänge bekommen weniger Detail (Ableitungen aufsummiert) */
float ero(vec2 p,int oc){float a=0.,b=1.;vec2 d=vec2(0.);
 for(int i=0;i<10;i++){if(i>=oc)break;vec3 n=nd(p);d+=n.yz;a+=b*n.x/(1.+.3*dot(d,d));b*=.5;p=M2*p*2.;}
 return a;}
float terr(vec2 x,int oc){
 float z=x.y;
 if(gL<.5){        /* fern: hohe, verschneite Gipfel */
  float pr=smoothstep(4000.,7500.,z)*smoothstep(30000.,13000.,z);
  return -20.+pr*(2300.+1200.*ero(x*.00025+uSeed*.3,oc));}
 if(gL<1.5){       /* mittel: Felsberge, unten bewaldet */
  float pr=smoothstep(1200.,2000.,z)*smoothstep(4000.,3100.,z);
  return -15.+pr*(260.+300.*ero(x*.0009+uSeed.yx*.3+7.,oc));}
 /* nah: bewaldete Hügel am Ufer, vorn eine flache Uferkante */
 float pr=smoothstep(240.,700.,z)*smoothstep(1200.,950.,z);
 return -6.+pr*(55.+80.*ero(x*.002+uSeed*.2+3.,oc))+smoothstep(240.,300.,z)*6.;}

/* Wald (nah und mittel): runde Laubkronen und Tannen auf Hängen zwischen Ufer und Baumgrenze */
float fmask(vec2 x,float g,float sl){
 float tl=(gL<1.5?420.:130.)+(gL<1.5?140.:30.)*(noise(x*.004+5.)-.5);   /* Baumgrenze, unruhig, damit sie nicht den Höhenlinien folgt */
 return smoothstep(.2,.45,noise(x*(gL<1.5?.0018:.006)+uSeed.yx)+.25*noise(x*.05)-.12)*smoothstep(gL<1.5?0.:330.,gL<1.5?0.:380.,x.y)*smoothstep(WL+1.,WL+4.,g)*smoothstep(tl,tl-(gL<1.5?180.:60.),g)*smoothstep(.9,.5,sl);}
float wood(vec2 x,float g,float sl){
 if(gL<.5)return 0.;
 float m=fmask(x,g,sl);if(m<=0.)return 0.;
 float cs=gL<1.5?7.:6.;
 vec2 c=RT*x/cs,id=floor(c);float hs=hash(id+11.);      /* das Raster schräg, sonst stehen die Bäume in Reihen zur Kamera */
 if(hs>m*1.15)return 0.;
 vec2 o=id+.5+.6*(vec2(hash(id+3.),hash(id+5.))-.5);
 float r=length(c-o)*cs,ty=hash(id+9.),sc=cs/5.;
 if(ty<.25){float th=(8.+7.*hash(id+7.))*sc,rad=.3*th,k=1.-r/rad;if(k<=0.)return 0.;
  return th*max(k-fract(k*3.+hs)*.15*k,0.);}
 float rad=(2.6+1.4*hash(id+7.))*sc,k=1.-r*r/(rad*rad);if(k<=0.)return 0.;
 return ((4.+3.*hash(id+13.))*sc+rad*sqrt(k)*1.2)*smoothstep(0.,.08,k);}
float slope(vec2 x){float e=gL<.5?40.:(gL<1.5?12.:4.);float g=terr(x,3);
 return length(vec2(terr(x+vec2(e,0.),3)-g,terr(x+vec2(0.,e),3)-g))/e;}
float hgt(vec2 x,int oc){float g=terr(x,oc);return gL>.5?g+wood(x,g,slope(x)):g;}

float march(vec3 ro,vec3 rd,float t0,float t1,int n,int oc){
 float t=t0,tp=0.,hp=-1.;
 for(int i=0;i<140;i++){if(i>=n)break;
  vec3 p=ro+t*rd;float h=p.y-max(hgt(p.xz,oc),WL);
  if(h<0.&&hp>0.){float a=tp,b=t,ha=hp,hb=h;
   for(int k=0;k<4;k++){float m=a+(b-a)*ha/(ha-hb);vec3 q=ro+m*rd;float hm=q.y-max(hgt(q.xz,oc),WL);if(hm>0.){a=m;ha=hm;}else{b=m;hb=hm;}}
   return a+(b-a)*ha/(ha-hb);}
  if(h<.0015*t)return t;if(t>t1)return -1.;
  tp=t;hp=h;t+=max(.5*h,.003*t);}
 /* Schritte aufgebraucht: der Strahl streift dicht über Wald oder Hang, das gilt als Treffer (sonst Löcher) */
 return hp<30.?t:-1.;}

float shadow(vec3 ro,vec3 L){float r=1.,t=gL<.5?60.:(gL<1.5?15.:4.);
 /* der Schattenstrahl sieht nur die groben Oktaven: wo der echte Boden tiefer liegt, beginnt er darunter.
    Den Unterschied am Anfang abziehen und mit der Entfernung auslaufen lassen (sonst Streifen entlang der Höhenlinien) */
 float rg=gL<.5?3000.:(gL<1.5?600.:150.),bias=max(0.,hgt(ro.xz,4)-ro.y);
 for(int i=0;i<24;i++){vec3 p=ro+t*L;float h=p.y-hgt(p.xz,4)+bias*exp(-t/rg);
  r=min(r,8.*h/t);t+=clamp(h,t*.05,gL<.5?600.:150.);if(r<.01||p.y>(gL<.5?2600.:800.))break;}
 return clamp(r,0.,1.);}

vec3 shade(vec3 p,vec3 rd,float t,vec3 L){
 int oc=gL<.5?8:(uQ>.5?9:8);
 if(p.y<=WL+.05){      /* ein See in der Ferne: Himmel gespiegelt, etwas dunkler */
  vec3 r=reflect(rd,vec3(0.,1.,0.));return mix(vec3(.03,.1,.12),skyCol(r,L),.6);}
 float e=.0015*t+.03;
 vec3 n=normalize(vec3(hgt(p.xz-vec2(e,0.),oc)-hgt(p.xz+vec2(e,0.),oc),2.*e,hgt(p.xz-vec2(0.,e),oc)-hgt(p.xz+vec2(0.,e),oc)));
 float g=terr(p.xz,gL<.5?6:7),sl=slope(p.xz);       /* der Boden so, wie march() ihn gesehen hat */
 float tree=gL>.5?smoothstep(.5,1.5,p.y-g):0.;
 /* Fels: hell, mit Rissen; Wiese; Schnee oben und auf flachen Stellen */
 float r=noise(p.xz*.06),v=noise(p.xz*.04);
 float cr=1.-abs(2.*noise(vec2(p.x+.7*p.z,p.y*.6)*.08)-1.);
 vec3 rock=mix(vec3(.34,.33,.31),vec3(.55,.52,.47),r)*(1.-.35*smoothstep(.8,.97,cr)*smoothstep(.75,.4,n.y));  /* Risse nur in steilen Wänden */
 float moss=smoothstep(.5,.8,n.y+.3*noise(p.xz*.1));
 rock=mix(rock,vec3(.35,.45,.14),moss*.6);
 vec3 grass=mix(vec3(.18,.36,.07),vec3(.42,.55,.14),v);
 grass=mix(grass,grass*(.6+.8*uC2),.15);
 vec3 col=mix(rock,grass,smoothstep(.72,.86,n.y)*smoothstep(gL<.5?900.:380.,gL<.5?500.:200.,p.y));
 float fm=gL>.5?fmask(p.xz,g,sl)*smoothstep(.2,.6,n.y+.2*noise(p.xz*.05)):0.;
 col=mix(col,vec3(.07,.15,.05),fm*.75);
 vec2 cell=floor(RT*p.xz/(gL<1.5?7.:6.));float hv=hash(cell+2.);
 vec3 leaf=mix(vec3(.08,.2,.05),vec3(.2,.34,.07),hv)*(.6+.7*noise(p.xz*1.2)*noise(p.xz*.5+3.));
 vec3 needle=vec3(.05,.14,.08)*(.8+.4*hv);
 col=mix(col,mix(leaf,needle,step(hash(cell+9.),.25))*(.6+.5*tree),max(tree,fm*.6));
 float snl=gL<.5?1900.:520.;
 float sn=smoothstep(snl,snl+150.,p.y+120.*noise(p.xz*.004))*smoothstep(.35,.7,n.y)*(1.-tree);
 col=mix(col,vec3(.93,.95,.98),sn);
 col=mix(col,vec3(.66,.6,.48),smoothstep(WL+2.5,WL+.3,p.y)*(1.-tree));   /* Ufersand */
 float dif=max(dot(n,L),0.),sh=dif>0.?shadow(p+n*(gL<.5?3.:.6),L):0.;
 float li=smoothstep(.02,.5,dif*sh);
 vec3 shc=mix(vec3(.3,.4,.62),uC1+.25,.12);
 shc*=mix(.07,1.,dayK());                          /* nachts: nur der Himmel und der Mond */
 float ao=mix(1.,.5+.5*smoothstep(0.,7.,p.y-g),tree);
 col*=(mix(shc*(.55+.45*n.y),sunCol(L)*1.9,li))*ao;
 return col;}

vec3 aerial(vec3 c,float t,vec3 rd,vec3 L){
 float fa=1.-exp(-t*.000065)+(gL>1.5?.08:0.);   /* auch die nahe Ebene liegt etwas im Dunst */
 return mix(c,fogCol(rd,L),fa);}

void main(){
 float W=uRes.x,H=uRes.y/3.;
 float i=floor(gl_FragCoord.x),r=floor(uFlip>.5?uRes.y-gl_FragCoord.y:gl_FragCoord.y);
 gL=floor(r/H);
 float rr=r-gL*H;                                   /* Zeile in der Ebene, 0 unten */
 float j=uTz+mod(i-mod(uTz,W),W);                   /* globale Spalte */
 float D=layD(gL);
 vec3 ro=vec3((j+.5)*D/(FOC*H),CH,0.);
 vec3 rd=normalize(vec3(0.,((rr+.5)/H-HZ)/FOC,1.));
 vec3 L=sunDir();
 float t0=layA(gL)/rd.z,t1=layB(gL)/rd.z;
 /* was in der nahen Ebene schon vor ihrem Anfang ins Wasser schaut, zeigt der See davor */
 if(ro.y+t0*rd.y<WL&&gL>1.5){gl_FragColor=vec4(0.);return;}
 float t=march(ro,rd,t0,t1,gL<.5?90:(uQ>.5?160:130),gL<.5?6:7);
 if(t<0.){gl_FragColor=vec4(0.);return;}
 vec3 p=ro+t*rd;
 vec3 c=aerial(shade(p,rd,t,L),t,rd,L);
 /* Filmkurve schon hier (8 Bit je Kanal): wie im Bild */
 c*=.82;
 c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14);
 gl_FragColor=vec4(pow(clamp(c,0.,1.),vec3(.4545)),1.);
}

#else
/* ---------- das Bild ---------- */
vec3 tone(vec3 c){c*=.82*(1.+.04*uA.w);c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14);return pow(clamp(c,0.,1.),vec3(.4545));}
/* Ebene k an der Bildstelle (x in Bildhöhen ab der Mitte, v = Höhe im Bild 0..1) */
vec4 layer(float k,float x,float v){
 float W=uTx,H=uTz;
 float j=uT*SPEED*FOC*H/layD(k)+x*H;                /* globale Spalte (der Ring wiederholt sich alle W Spalten) */
 float rr=v*H;
 if(rr<.5||rr>H-.5)return vec4(0.);
 return texture2D(uTerr,vec2(j/W,(k*H+rr)/(3.*H)));}
/* die nahe Ebene etwas weich (wie mit Tiefenschärfe), sonst wirkt sie ausgeschnitten: vier Proben, vormultipliziert */
vec4 layerSoft(float k,float x,float v){float d=.8/uTz;vec4 s=vec4(0.);
 for(int i=0;i<4;i++){vec2 o=vec2(i==0||i==1?-d:d,i==0||i==2?-d:d)*vec2(1.,.8);vec4 l=layer(k,x+o.x,v+o.y);s+=vec4(l.rgb*l.a,l.a);}
 return s.a>0.?vec4(s.rgb/s.a,s.a*.25):vec4(0.);}
float wave(vec2 p){return noise(p*vec2(.3,.8)+vec2(uT*.2,uT*.35))*.6+noise(p*vec2(.8,1.9)+vec2(-uT*.3,uT*.55))*.3+noise(p*2.3+uT*.7)*.1;}
vec3 scene(float x,float v,vec3 rd,vec3 L){
 vec3 c=tone(skyCol(rd,L));
 if(uSt.w>.5&&dayK()<.99){   /* der Mond: rund im Bild, mit der echten Phase (uSt.w = 1 + Phase, 0 Neumond, .5 Vollmond) */
  vec3 md=moonDir();vec2 mp=vec2(md.x,md.y)/md.z*FOC+vec2(0.,HZ);
  vec2 q=(vec2(x,v)-mp)/.026;float r2=dot(q,q);
  if(r2<1.2){float z=sqrt(max(1.-r2,0.)),ph=6.2832*(uSt.w-1.);
   float lit=smoothstep(-.12,.12,dot(vec3(q,z),vec3(sin(ph),0.,-cos(ph))));
   float mk=smoothstep(1.06,.86,r2)*(1.-smoothstep(-.1,-.07,sunY()));   /* weicher Rand, nicht aufgeklebt */
   /* Mondoberfläche: dunkle Meere, helles Hochland, ein paar Krater */
   vec2 mq=q+vec2(.3,.1);
   float mar=smoothstep(.45,.65,noise(mq*1.7+3.)*.7+noise(mq*4.)*.3);
   vec2 kc=cells(q*5.);float kr=smoothstep(.12,.05,kc.x)*.25*step(.6,cid);
   vec3 ms=vec3(.92,.92,.88)*(1.-.4*mar)*(1.-kr)*(.92+.08*noise(q*14.));
   ms*=.75+.25*z;                                     /* zum Rand hin etwas dunkler */
   c=mix(c,tone(ms*1.1*lit+c*.0),mk*lit);
   c=mix(c,c*.9+tone(vec3(.006,.008,.014)),mk*(1.-lit)*.5);}   /* die dunkle Seite: kaum heller als der Himmel */
  c+=tone(vec3(.5,.55,.7))*.06*exp(-sqrt(r2)*1.4)*(1.-smoothstep(-.1,-.07,sunY()))*(.2+.8*(1.-abs(fract(uSt.w)-.5)*2.));}  /* ein schwacher Hof, am hellsten bei Vollmond */
 if(dayK()<.99&&rd.y>0.){                            /* Sterne, sobald es dunkel wird */
  vec2 sg=rd.xy/(rd.z+.6)*300.;float hs=hash(floor(sg)+uSeed*9.);
  c+=step(.993,hs)*smoothstep(.45,.1,length(fract(sg)-.5))*pow(1.-dayK(),2.)*smoothstep(.05,.3,rd.y)*vec3(.85,.9,1.)*(.7+.3*sin(uT+hs*90.));}
 /* Haufenwolken, live: Dichte aus Rauschen, Licht von der Sonnenseite */
 if(rd.y>0.){
  /* eine Wolkendecke in fester Höhe: nah groß, zum Horizont flach und klein */
  vec2 q=rd.xz/(rd.y+.12)*1.1+vec2(uT*(.012+.008*uK.w),uT*.003)+uSeed;
  float f=fbm4(q)*.65+fbm4(q*3.1+3.)*.35;
  float cov=smoothstep(.48,.66,f)*smoothstep(.0,.15,rd.y);
  float lit=clamp(.6+(f-fbm4(q+L.xz*.18)*.65-.35*.5)*7.,0.,1.);   /* Licht: nur die grobe Form zur Sonne hin (spart Zeit in 4K) */
  vec3 cc=tone(mix(vec3(.5,.55,.66)*(1.+.25*uC1)*mix(.06,1.,dayK()),sunCol(L)*1.35,lit)+sunCol(L)*.2*pow(max(dot(rd,L),0.),6.));
  c=mix(c,cc,cov*.95);}
 /* die Grate der beiden fernen Ketten leuchten mit den Höhen auf, wie in der 2D-Welt: ein schmaler Saum unter der
    Kante (dort, wo die Ebene knapp darüber schon leer ist), in der Farbe des Sonnenlichts */
 vec3 rim=tone(mix(sunCol(L),uC3+.2,.35))*mix(.25,1.,dayK())*(.25+.45*uA.z);
 for(int k=0;k<3;k++){vec4 l=k==2?layerSoft(2.,x,v):layer(float(k),x,v);
  vec3 lc=l.rgb*(1.+.05*uA.w);
  if(k<2&&l.a>0.){float cr=l.a*(1.-layer(float(k),x,v+.008).a);lc+=rim*cr*.55;}
  c=mix(c,lc,l.a);}
 return c;}

void main(){
 vec2 uv=gl_FragCoord.xy/uRes;float asp=uRes.x/uRes.y;
 vec3 L=sunDir();
 float x=(uv.x-.5)*asp;
 vec3 rd=normalize(vec3(x,uv.y-HZ,FOC));
 vec3 c=scene(x,uv.y,rd,L);
 /* der See: was keine Ebene verdeckt und unter dem Horizont liegt */
 if(uv.y<HZ){
  vec4 near=layerSoft(2.,x,uv.y);
  if(near.a<.99){
   float a=(HZ-uv.y)/FOC;                            /* Winkel unter dem Horizont */
   float dist=CH/max(a,1e-4);                        /* Entfernung des Wasserpunkts */
   /* Wellen über die ganze Fläche: ein Wellenfeld in Metern auf dem See, seine Neigung verschiebt die Spiegelung
      und ändert, wie viel Himmel das Wasser zeigt. In der Ferne mitteln sich die Wellen weg (flacher). Bass: höher */
   vec2 P=vec2(x*dist+uT*SPEED,dist);               /* das Wasser zieht mit vorbei, wie das Ufer */
   float e=.12+.004*dist,amp=(.5+.5*uA.x)/(1.+dist*.008);
   float w0=wave(P),wx=wave(P+vec2(e,0.)),wz=wave(P+vec2(0.,e));
   vec2 n=vec2(w0-wx,w0-wz)/e*amp;
   /* Spiegelung: jede Ebene um ihre Uferlinie gespiegelt, der Himmel um den Horizont, verschoben durch die Wellen */
   float dv=n.y*.09,du=n.x*.05;
   vec3 rdr=normalize(vec3(x+du,a+n.y*.5,FOC));
   vec3 refl=tone(skyCol(rdr,L));
   for(int k=0;k<3;k++){float sh=HZ-CH/layA(float(k))*FOC;
    vec4 l=layer(float(k),x+du,2.*sh-uv.y+dv);refl=mix(refl,l.rgb,l.a);}
   float ae=max(a-n.y*.35,.002);
   float fr=.15+.85*pow(1.-ae/sqrt(ae*ae+1.),5.);
   vec3 deep=mix(vec3(.02,.09,.1),uC0*.25+.02,.2);
   vec3 wc=mix(deep,refl,.45+.5*fr);
   /* Glitzern zur Sonne */
   float sx=x+du-L.x/max(L.z,.15)*FOC;
   wc+=tone(sunCol(L))*smoothstep(.55,1.,-n.y*6.)*smoothstep(.4,0.,abs(sx))*(.6+.6*uA.z);
   c=mix(wc,c,near.a);
  }
 }
 c*=.8;                                             /* etwas dunkler: weiße Liedtexte bleiben lesbar */
 gl_FragColor=vec4(finish(c,uv),1.);
}
#endif
