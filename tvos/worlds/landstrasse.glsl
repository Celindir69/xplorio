/* name: Landstraße 3D
   Xplorio Art, nur Apple TV: die Landschaft „Landstraße“ als echte 3D-Szene. Die Fahrt aus Sicht des Fahrers über
   eine Landstraße in leichten Kurven, wie in der 2D-Szene (dieselbe Straße, dieselben Bäume und Leitpfosten an
   denselben Stellen, derselbe Gegenverkehr), aber mit Licht und Schatten: die Bäume werfen Schatten auf Straße und
   Wiese, bei tiefer Sonne lang und quer, die Sonne beleuchtet Kronen und Autos von der Seite, nachts leuchten die
   eigenen Scheinwerfer die Straße aus.

   Kein Tasten durch ein Gelände: der Boden ist eine Ebene (direkt geschnitten), Bäume, Leitpfosten und das
   entgegenkommende Auto prüft jeder Bildpunkt nur in den Abschnitten, in denen sie stehen: Stämme und Pfosten als
   einfache Körper, Kronen und Auto als Abstandsfeld, das nur innerhalb einer Hülle abgetastet wird.
   Hügel und Waldband in der Ferne liegen als Silhouette am Himmel.
   order: 6 (nach Strand, wie die Szene in der Web-Version)
   uSt: die echte Sonne (Engine.swift sunNow): x Osten, y oben, z Süden. uT läuft wie in der 2D-Szene (artRoadFlow),
   die Straße zieht 14 m je Einheit vorbei. Musik nur leise: der Pegel hellt etwas auf. */
uniform float uProg;uniform vec4 uSt;

const float CH=1.15;                 /* Augenhöhe über der Straße (m) */
const float FOC=1.;                  /* Brennweite in Bildhöhen, wie in der 2D-Szene */
const float HZ=.47;                  /* Horizont im Bild */
const float LANE=1.75;               /* wir fahren rechts: Mitte der rechten Spur */

float rX(float d){return 60.*sin(d*.0042+uSeed.x*3.)+26.*sin(d*.0113+uSeed.y*5.);}
float rD(float d){return 60.*.0042*cos(d*.0042+uSeed.x*3.)+26.*.0113*cos(d*.0113+uSeed.y*5.);}
float sq(float x){return x*x;}   /* pow(x,2.) ist für negative x nicht festgelegt (NaN) */
float ridge(float x,float k){float v=0.,a=.5;for(int i=0;i<3;i++){v+=a*noise(vec2(x,k));x*=2.03;a*=.5;}return v;}

vec3 L;float day,dusk,night,hi,HZD;vec3 zen,hor,sunC;

/* ---------- Körper: Treffer t (oder -1) und Normale ---------- */
float iEll(vec3 ro,vec3 rd,vec3 c,vec3 r,out vec3 n){
 vec3 o=(ro-c)/r,d=rd/r;float a=dot(d,d),b=dot(o,d),cc=dot(o,o)-1.,h=b*b-a*cc;
 if(h<0.)return -1.;float t=(-b-sqrt(h))/a;if(t<0.)return -1.;
 n=normalize((ro+rd*t-c)/(r*r));return t;}
/* die Krone eines Laubbaums: ein Ellipsoid mit unruhigem Rand (der Radius schwankt mit der Richtung) */
float iCrown(vec3 ro,vec3 rd,vec3 c,vec3 r,float sd,out vec3 n){
 vec3 o=(ro-c)/r,d=rd/r;float a=dot(d,d),b=dot(o,d);
 vec3 q=o-d*(b/a);float m=length(q);
 if(m>1.15)return -1.;
 vec3 qd=q/max(m,1e-4);
 float R=.9+.22*(noise(vec2(atan(qd.x,qd.z)*2.5,qd.y*3.)+sd)-.5)*2.+.06*(noise(vec2(atan(qd.x,qd.z)*9.,qd.y*9.)+sd*3.)-.5);
 float cc=dot(o,o)-R*R,h=b*b-a*cc;
 if(h<0.)return -1.;float t=(-b-sqrt(h))/a;if(t<0.)return -1.;
 n=normalize((ro+rd*t-c)/(r*r));return t;}
float iCone(vec3 ro,vec3 rd,vec3 A,float yb,float k,out vec3 n){   /* Spitze A oben, Grund bei yb, Radius = k*(A.y-y) */
 vec3 o=ro-A;float k2=k*k;
 float a=rd.x*rd.x+rd.z*rd.z-k2*rd.y*rd.y,b=o.x*rd.x+o.z*rd.z-k2*o.y*rd.y,c=o.x*o.x+o.z*o.z-k2*o.y*o.y;
 float h=b*b-a*c;if(h<0.||abs(a)<1e-6)return -1.;h=sqrt(h);
 float t=1e9;
 float t1=(-b-h)/a,t2=(-b+h)/a;
 float y1=o.y+t1*rd.y,y2=o.y+t2*rd.y,yl=yb-A.y;
 if(t1>0.&&y1<=0.&&y1>=yl)t=t1;
 if(t2>0.&&t2<t&&y2<=0.&&y2>=yl)t=t2;
 if(t>1e8)return -1.;
 vec3 p=o+rd*t;n=normalize(vec3(p.x,-k2*p.y,p.z));return t;}
float iCyl(vec3 ro,vec3 rd,vec3 c,float r,float h,out vec3 n){    /* senkrecht, von c.y bis c.y+h */
 vec2 o=ro.xz-c.xz,d=rd.xz;float a=dot(d,d),b=dot(o,d),cc=dot(o,o)-r*r,hh=b*b-a*cc;
 if(hh<0.||a<1e-8)return -1.;float t=(-b-sqrt(hh))/a;if(t<0.)return -1.;
 float y=ro.y+rd.y*t-c.y;if(y<0.||y>h)return -1.;
 n=normalize(vec3(o+d*t,0.).xzy);return t;}
float iBox(vec3 ro,vec3 rd,vec3 c,vec3 b,out vec3 n){
 vec3 m=sign(rd+1e-12)/max(abs(rd),vec3(1e-6)),o=ro-c,k=abs(m)*b,t1=-m*o-k,t2=-m*o+k;   /* nie durch 0 teilen: am Horizont ist rd.y 0 */
 float tn=max(max(t1.x,t1.y),t1.z),tf=min(min(t2.x,t2.y),t2.z);
 if(tn>tf||tf<0.||tn<0.)return -1.;
 n=-sign(rd)*step(t1.yzx,t1.xyz)*step(t1.zxy,t1.xyz);return tn;}

/* ---------- die Bäume am Rand: wie in der 2D-Szene, alle 19 m ein Platz je Seite, nicht jeder besetzt ---------- */
bool tree(float k,float sg,out vec3 b,out float th,out float tw,out float cone){
 float hh=hash(vec2(k,sg+3.));
 float z=k*19.+19.*.6*hash(vec2(k,sg));
 float off=7.+14.*hash(vec2(k,sg+7.));
 b=vec3(rX(z)+sg*off,0.,z);
 th=5.+6.*hash(vec2(k,sg+9.));tw=2.+2.*hash(vec2(k,sg+11.));
 cone=hash(vec2(k,sg+13.))<.5?1.:0.;
 return hh<=.62;}
/* Kronen als Abstandsfeld, das der Strahl abtastet: so bekommen sie einen lockeren, zerzausten Rand wie in der
   2D-Szene statt glatter Körper. Laubbaum: eine Kugel mit Klumpen in zwei Größen; Nadelbaum: ein Kegel in Etagen
   mit unruhigem Rand. bl sind Klumpen aus Sinuswellen. */
float bl(vec3 p){return sin(p.x)*sin(p.y+1.7)*sin(p.z+.6);}   /* Klumpen im Raum, -1..1: drei Sinus statt Rauschen, auf dem Apple TV viel billiger */
float sdCrown(vec3 p,vec3 b,float th,float tw,float cone,float sd){
 if(cone>.5){
  vec3 q=p-b;float y0=th*.18,H=th-y0,h=(q.y-y0)/H;
  float a=atan(q.x,q.z);
  float tier=1.-fract(h*6.+.6*noise(vec2(a*1.5+sd,sd)));
  float R=tw*.5*max(1.-h,0.)*(.78+.25*tier)*(1.+.55*(noise(vec2(a*5.+sd,h*18.))-.5)+.15*bl(q*3.+sd));
  return max((length(q.xz)-R)*.32,max(y0-q.y,q.y-th));}
 vec3 c=b+vec3(0.,th*.6,0.),r=vec3(tw*.6,th*.33,tw*.6);
 vec3 q=(p-c)/r;
 float fy=.4+.6*smoothstep(-.9,0.,q.y);   /* unten ruhiger, sonst hängen einzelne Klumpen herab */
 float d=length(q)-.8-.38*bl(q*2.+sd)-.3*bl(vec3(q.x+q.z,q.y-q.x,q.z-q.y)*4.4+sd)*fy;
 return d*min(r.x,r.y)*.3;}
float hitTree(vec3 ro,vec3 rd,vec3 b,float th,float tw,float cone,float tmax,out vec3 n,out float part){
 vec3 n2;float t=-1.;part=0.;
 float sd=b.x*.37+b.z*.11;
 /* Hülle: ein Ellipsoid um die Krone, nur darin wird getastet */
 vec3 c=cone>.5?b+vec3(0.,th*.59,0.):b+vec3(0.,th*.6,0.);
 vec3 r=(cone>.5?vec3(tw*.7,th*.46,tw*.7):vec3(tw*.6,th*.33,tw*.6))*1.3;
 vec3 o=(ro-c)/r,d=rd/r;float A=dot(d,d),B=dot(o,d),C=dot(o,o)-1.,h=B*B-A*C;
 if(h>0.){h=sqrt(h);float t0=max((-B-h)/A,0.),t1=min((-B+h)/A,tmax);
  if(t0>30.&&t0<t1){   /* weiter weg: die einfachen Körper, der zerzauste Rand ist dort nur wenige Bildpunkte breit */
   vec3 n1;float tc=cone>.5?iCone(ro,rd,b+vec3(0.,th,0.),b.y+th*.2,tw*.5/(th*.8),n1)
                           :iCrown(ro,rd,b+vec3(0.,th*.6,0.),vec3(tw*.55,th*.3,tw*.55),sd,n1);
   if(tc>0.){t=tc;n=n1;part=1.;}
   t1=-1.;}
  float tt=t0;
  for(int i=0;i<24;i++){
   if(tt>t1)break;
   float dd=sdCrown(ro+rd*tt,b,th,tw,cone,sd);
   if(dd<.003*tt){t=tt;part=2.;break;}   /* 2: getastet, die Normale kommt erst für den nächsten Baum (crownN) */
   tt+=max(dd,.01);}}
 float tt=iCyl(ro,rd,b,.14+.03*th/11.,th*.45,n2);
 if(tt>0.&&(t<0.||tt<t)){t=tt;n=n2;part=0.;}
 return t;}
vec3 crownN(vec3 P,vec3 b,float th,float tw,float cone){
 float sd=b.x*.37+b.z*.11;vec2 e=vec2(.06,-.06);
 return normalize(e.xyy*sdCrown(P+e.xyy,b,th,tw,cone,sd)+e.yyx*sdCrown(P+e.yyx,b,th,tw,cone,sd)
                 +e.yxy*sdCrown(P+e.yxy,b,th,tw,cone,sd)+e.xxx*sdCrown(P+e.xxx,b,th,tw,cone,sd));}
/* weicher Schatten eines Baums für den Punkt p: wie nah der Strahl zur Sonne an der Krone vorbeigeht */
float shTree(vec3 p,vec3 b,float th,float tw,float cone){
 vec3 c=b+vec3(0.,th*(cone>.5?.5:.6),0.),r=cone>.5?vec3(tw*.42,th*.42,tw*.42):vec3(tw*.55,th*.3,tw*.55);
 vec3 o=(p-c)/r,d=L/r;float dd=dot(d,d),tm=-dot(o,d)/dd;
 if(tm<0.)return 1.;
 float m=length(o+d*tm);
 float s=smoothstep(.75,1.15,m);
 /* der Stamm */
 vec2 q=p.xz+L.xz*((th*.2)/max(L.y,.05))-b.xz;
 vec2 dl=normalize(L.xz+1e-5);float along=dot(p.xz-b.xz,-dl),side=abs(dot(p.xz-b.xz,vec2(-dl.y,dl.x)));
 float len=th*.45*length(L.xz)/max(L.y,.05);
 s*=1.-.8*step(0.,along)*step(along,len)*smoothstep(.25,.12,side);
 return s;}
float shadow(vec3 p){
 if(L.y<.01)return 0.;
 float s=1.,dz=L.z/max(L.y,.08)*5.;
 for(int si=0;si<2;si++){float sg=si==0?-1.:1.;
  float k0=floor((p.z+dz)/19.);
  for(int i=-1;i<=1;i++){vec3 b;float th,tw,cone;
   if(tree(k0+float(i),sg,b,th,tw,cone))s*=shTree(p,b,th,tw,cone);}}
 return s;}

/* ---------- das entgegenkommende Auto: ein Abstandsfeld im Wagen (x quer, y hoch, z längs, vorn bei -z) ----------
   Unterbau mit runden Kanten und Radkästen, ein Aufbau mit schrägen Scheiben, vier Räder. m: 0 Lack, 1 Aufbau, 2 Rad */
float sdRBox(vec3 p,vec3 b,float r){vec3 q=abs(p)-b+r;return length(max(q,0.))+min(max(q.x,max(q.y,q.z)),0.)-r;}
float sdCar(vec3 q,out float m){
 float body=sdRBox(q-vec3(0.,.6,0.),vec3(.86,.25,2.12),.16);
 body=max(body,dot(q-vec3(0.,.85,-1.4),normalize(vec3(0.,1.,-.2))));     /* Motorhaube nach vorn leicht abfallend */
 float well=length(vec2(q.y-.33,abs(q.z)-1.33))-.39;
 body=max(body,-well);
 float hy=clamp((q.y-.84)/.42,0.,1.);
 vec3 c2=q-vec3(0.,1.05,.25+.12*hy);
 float cab=sdRBox(c2,vec3(.76-.1*hy,.21,1.08-.5*hy),.1)*.8;
 float wh=max(length(vec2(q.y-.33,abs(q.z)-1.33))-.32,abs(abs(q.x)-.73)-.12);
 float d=min(body,cab);m=cab<body?1.:0.;
 if(wh<d){d=wh;m=2.;}
 return d;}
/* ---------- Himmel: wie in der 2D-Szene, die Hügel als Silhouette nach der Himmelsrichtung ---------- */
vec3 skyCol(vec3 rd,vec3 ro,float t){
 float y=max(rd.y,0.);
 vec3 c=mix(hor,zen,smoothstep(0.,.45,y));
 float sd=max(dot(rd,L),0.);
 c+=mix(vec3(1.,.6,.3),vec3(1.,.95,.85),day)*(pow(sd,40.)*(.25+.3*dusk)+smoothstep(.99975,.99985,sd)*1.2)*smoothstep(-.06,.02,L.y);
 vec2 sg=vec2(atan(rd.x,rd.z),rd.y)*190.;float hs=hash(floor(sg)+floor(uSeed*7.)),sr=clamp(1.8*190./uRes.y,.12,.45);
 c+=step(.994,hs)*smoothstep(sr,0.,length(fract(sg)-.5))*night*smoothstep(.04,.2,y)*vec3(.85,.9,1.)*(.7+.3*sin(uT*.5+hs*90.));
 vec2 cq=(ro.xz+rd.xz/(rd.y+.06)*1500.)*.0007;
 float cl=fbm3(cq+vec2(uT*.004,0.)+uSeed);
 c=mix(c,mix(hor,vec3(1.),.35*day)*mix(.25,1.,day)+vec3(.3,.12,.05)*dusk,smoothstep(.55,.8,cl)*smoothstep(.03,.15,y)*.6);
 return c;}
vec3 forestCol(){return uC1*.25*mix(.1,.8,day)+vec3(.02,.05,.02)*day;}
vec3 hills(vec3 rd,vec3 c){
 float az=atan(rd.x,rd.z),e=rd.y/length(rd.xz);
 float h1=.05+.07*ridge(az*1.3+uSeed.y,1.),h2=.012+.03*ridge(az*5.+uSeed.x,2.)+.012*noise(vec2(az*40.,3.));
 vec3 fog=mix(hor,zen,.15);
 c=mix(c,mix(fog,uC1*.4*mix(.15,1.,day),.35),smoothstep(.002,0.,e-h1));
 c=mix(c,mix(fog,forestCol(),.55),smoothstep(.002,0.,e-h2));
 return c;}
vec3 haze(vec3 c,float t,float far){
 vec3 hz2=mix(mix(hor,zen,.15),forestCol(),.55);
 return mix(c,mix(hor*mix(.6,1.,day),hz2,smoothstep(120.,500.,far)),1.-exp(-t/HZD));}

void main(){
 vec2 uv=gl_FragCoord.xy/uRes;float asp=uRes.x/uRes.y;float t=uT;
 float s=t*14.,X0=rX(s),D0=rD(s);
 /* Licht nach der echten Sonne, die Himmelsfarben wie in der 2D-Szene */
 float sy=uSt.y;
 L=normalize(vec3(uSt.x,sy,-uSt.z)+vec3(0.,1e-4,0.));
 day=smoothstep(-.1,.1,sy);dusk=smoothstep(.35,.02,abs(sy+.02))*(1.-smoothstep(.25,.45,sy));night=1.-day;
 hi=smoothstep(.35,.8,sy);HZD=day>.5?mix(380.,750.,hi):220.;
 zen=mix(vec3(.012,.018,.05),mix(mix(vec3(.18,.36,.72),vec3(.08,.27,.78),hi),uC0*1.2+.08,.25-.1*hi),day);
 hor=mix(vec3(.04,.05,.1),mix(mix(vec3(.62,.74,.88),vec3(.66,.8,.95),hi),uC3*.5+.4,.2-.1*hi),day);
 hor=mix(hor,vec3(1.,.55,.3),dusk*.75);zen=mix(zen,vec3(.25,.2,.45),dusk*.4);
 sunC=mix(vec3(1.,.55,.3),vec3(1.,.95,.85),smoothstep(.05,.4,sy))*smoothstep(-.02,.06,sy);
 /* die Kamera: auf der rechten Spur, Blick entlang der Straße */
 vec3 ro=vec3(X0+LANE,CH,s);
 vec3 fw=normalize(vec3(D0,0.,1.)),rt=vec3(fw.z,0.,-fw.x);
 vec2 p=vec2((uv.x-.5)*asp,uv.y-HZ);
 vec3 rd=normalize(fw*FOC+rt*p.x+vec3(0.,p.y,0.));
 float amb=mix(.06,.55,day),dir=1.1*clamp(sy*2.2,0.,1.)*day;
 float lvl=.95+.1*uA.w;
 /* wie weit ein Körper überhaupt getroffen werden kann: nach unten bis zum Boden, nach oben bis 11.5 m Höhe
    (die höchsten Bäume). Dahinter brauchen die Schleifen nicht weiter zu suchen, das spart am Himmel fast alles. */
 float tlim=rd.y<0.?CH/-rd.y:(11.5-CH)/max(rd.y,1e-4);

 /* der nächste Körper */
 float tb=1e9,kind=0.;vec3 nb=vec3(0.,1.,0.),bb=vec3(0.);float bth=1.,btw=1.,bpart=0.,bsg=1.,bk=0.;
 for(int si=0;si<2;si++){float sg=si==0?-1.:1.;
  float k0=floor(s/19.);
  for(int i=0;i<13;i++){vec3 b;float th,tw,cone;float k=k0+float(i);
   float dz=k*19.+5.7-s;
   if(dz-18.>min(tlim,tb))break;
   /* erst grob seitlich prüfen, ob der Strahl in diesem Abschnitt überhaupt am Rand bei den Bäumen ist */
   float sl=rd.x/max(rd.z,.05),lat=(ro.x+sl*dz-rX(k*19.+5.7))*sg,sp=abs(sl)*6.+4.;
   if(lat<7.-sp||lat>21.+sp)continue;
   if(!tree(k,sg,b,th,tw,cone)||b.z<s+1.)continue;
   vec3 n;float part;float th0=hitTree(ro,rd,b,th,tw,cone,tb,n,part);
   if(th0>0.&&th0<tb){tb=th0;kind=1.+cone*.5;nb=n;bb=b;bth=th;btw=tw;bpart=part;bk=k+sg*31.;}}
  /* Leitpfosten alle 50 m */
  float k5=floor(s/50.);
  for(int i=1;i<9;i++){float z=(k5+float(i))*50.;
   if(rd.y>=0.||z-s-2.>min(tlim,tb))break;   /* die Pfosten sind niedriger als die Augen */
   vec3 c=vec3(rX(z)+sg*4.1,.5,z);vec3 n;
   float tp=iBox(ro,rd,c,vec3(.07,.5,.07),n);
   if(tp>0.&&tp<tb){tb=tp;kind=3.;nb=n;bb=c;bsg=sg;}}}
 if(bpart>1.5&&kind<2.9){nb=crownN(ro+rd*tb,bb,bth,btw,kind>1.4?1.:0.);bpart=1.;}
 /* Gegenverkehr auf der linken Spur, wie in der 2D-Szene */
 float P=20.,cyc=floor(t/P),ph=fract(t/P);
 float carOn=step(hash(vec2(cyc,5.)+uSeed),.75);
 float zc=s+420.*(1.-ph)-12.;
 vec3 cc0=vec3(rX(zc)-LANE,0.,zc);
 vec3 cfw=normalize(vec3(rD(zc),0.,1.));
 if(carOn>.5&&zc>s+2.){
  vec3 n;
  vec3 crt=vec3(cfw.z,0.,-cfw.x);
  vec3 lo=ro-cc0,qo=vec3(dot(lo,crt),lo.y,dot(lo,cfw)),qd=vec3(dot(rd,crt),rd.y,dot(rd,cfw));   /* im Wagen gerechnet: er steht schräg, wo die Straße kurvt */
  float t0=iBox(qo,qd,vec3(0.,.72,0.),vec3(1.,.74,2.3),n);
  if(t0>0.&&t0<tb){
   float tt=t0,mm=0.;
   for(int i=0;i<40;i++){
    float dd=sdCar(qo+qd*tt,mm);
    if(dd<.002*tt){
     if(tt<tb){tb=tt;kind=4.;bb=cc0;bpart=mm;
      vec3 Q=qo+qd*tt;vec2 e=vec2(.01,-.01);float m2;
      vec3 nl=normalize(e.xyy*sdCar(Q+e.xyy,m2)+e.yyx*sdCar(Q+e.yyx,m2)+e.yxy*sdCar(Q+e.yxy,m2)+e.xxx*sdCar(Q+e.xxx,m2));
      nb=normalize(nl.x*crt+vec3(0.,nl.y,0.)+nl.z*cfw);}
     break;}
    tt+=dd;if(tt>t0+6.)break;}}
 }
 float tg=rd.y<0.?CH/-rd.y:1e9;

 vec3 c;
 if(tg>=1e8&&tb>=1e8){
  c=hills(rd,skyCol(rd,ro,t));
 }else if(tg<tb){
  /* der Boden: Straße, Bankett, Wiesen und Felder (ganz am Horizont nicht weiter als 20 km: sonst laufen Rauschen
     und Linien über und geben NaN, schwarze Punkte) */
  tg=min(tg,2e4);
  vec3 P3=ro+rd*tg;
  float dd=P3.z,lx=P3.x-rX(dd),ad=abs(lx);
  float pw=tg/(FOC*uRes.y);
  float fn=noise(vec2(P3.x*.05,dd*.02)+uSeed);
  vec3 g=mix(mix(mix(vec3(.17,.25,.1),vec3(.2,.34,.09),hi),mix(vec3(.3,.28,.14),vec3(.42,.38,.14),hi),smoothstep(.45,.7,fn)),uC2*.45,.2)
        *(.85+.3*noise(vec2(P3.x*.6,dd*.3)))*(.92+.08*step(.5,fract(dd/24.)));
  float isg=step(4.6,ad);
  vec3 col=g;
  if(ad<4.6)col=mix(vec3(.3,.28,.25),vec3(.42,.4,.36),noise(vec2(P3.x*3.,dd*2.)));
  float wet=0.;
  if(ad<3.6){
   col=vec3(.17,.17,.18)*(.85+.15*noise(vec2(P3.x*6.,dd*3.)));
   float edge=smoothstep(.07+pw,.07-pw,abs(ad-3.3));
   float dash=step(fract(dd/12.),.5);
   float dzp=tg*tg/(CH*FOC*uRes.y);
   dash=mix(dash,.5,smoothstep(2.,10.,dzp));
   float mid=smoothstep(.065+pw,.065-pw,ad)*dash;
   col=mix(col,vec3(.85),clamp(edge+mid,0.,1.)*(1.-smoothstep(100.,300.,tg)*.6));
   wet=1.;}
  float sh=tg<250.?shadow(P3):1.;
  float cao=1.;
  if(carOn>.5&&zc>s+2.){   /* das Auto: Schatten zur Sonne hin versetzt, und darunter dunkel */
   vec3 dv=P3-cc0,cr=vec3(cfw.z,0.,-cfw.x);vec2 lq=vec2(dot(dv,cr),dot(dv,cfw));
   cao=1.-.55*smoothstep(.35,-.1,max(abs(lq.x)-.8,abs(lq.y)-2.));
   vec2 ls=lq+vec2(dot(L,cr),dot(L,cfw))*(.7/max(L.y,.12));
   sh*=1.-.85*smoothstep(.3,-.1,max(abs(ls.x)-.8,abs(ls.y)-2.))*step(.0,L.y);}
  vec3 li=(vec3(amb)*mix(vec3(1.),hor*1.3,.3*day)+sunC*dir*sh)*cao;
  /* eigene Scheinwerfer bei Nacht */
  vec3 v=P3-ro;float along=dot(v,fw),lat=dot(v,rt);
  float beam=night*exp(-along/40.)*smoothstep(.3*along+2.,.12*along+.8,abs(lat+.3))*1.5*step(0.,along);
  li+=vec3(1.,.95,.8)*beam*mix(1.,.45,isg);
  /* das Licht des Gegenverkehrs auf der Straße davor */
  if(carOn>.5&&zc>s+2.){vec3 dv=P3-cc0;float fz=-dot(dv.xz,cfw.xz);
   li+=vec3(1.,.9,.7)*night*1.2*step(2.,fz)*exp(-max(fz,0.)/18.)*exp(-sq(dot(dv.xz,vec2(cfw.z,-cfw.x))/(1.2+.25*max(fz,0.))));}
  col*=li*mix(vec3(1.),vec3(1.,.72,.55),dusk*.6);
  /* Glanz der Sonne auf dem Asphalt bei Gegenlicht */
  col+=sunC*wet*.25*day*pow(max(dot(reflect(rd,vec3(0.,1.,0.)),L),0.),24.)*sh;
  c=haze(col,tg,tg);
 }else{
  vec3 P3=ro+rd*tb;
  vec3 n=nb;
  vec3 col;
  float diff=max(dot(n,L),0.),up=.5+.5*n.y;
  float sh=1.;
  if(kind<2.9){                                   /* Baum */
   vec3 lq=(P3-bb)*1.3+bk*1.7;
   float lum=.5+.5*bl(lq*2.);                           /* Laub in Büscheln: Rauschen im Raum, nicht auf der Oberfläche verzerrt */
   vec3 tc=mix(vec3(.06,.12,.045),uC2*.35+vec3(.03,.08,.03),.4);   /* Laub: dunkles Grün wie in 2D, die Sonne hellt die Seite zu ihr auf */
   if(bpart<.5)tc=vec3(.1,.08,.06);
   else{
    vec3 np=normalize(n+.45*vec3(bl(lq*3.),bl(lq*3.+7.),bl(lq*3.+13.)));
    diff=max(dot(np,L),0.)*(.5+.4*(1.+bl(lq*5.)));
    up=.5+.5*np.y;}
   /* Licht innerhalb der Krone: zur Sonne hin heller, innen dunkler */
   float ao=bpart>.5?mix(.55,1.,smoothstep(bth*.25,bth*.9,P3.y)):.7;
   if(bpart>.5){   /* in den Mulden zwischen den Klumpen dunkler */
    vec3 cq=kind>1.4?vec3((P3.xz-bb.xz)/(btw*.5*max(1.-(P3.y-bb.y-bth*.18)/(bth*.82),.05)),0.).xzy:(P3-bb-vec3(0.,bth*.6,0.))/vec3(btw*.6,bth*.33,btw*.6);
    ao*=mix(kind>1.4?.7:.45,1.,smoothstep(.55,1.,length(cq)));}
   vec3 li=vec3(amb)*(.45+.55*up)*ao+sunC*dir*diff*1.3+sunC*dir*.25*pow(max(dot(rd,L),0.),3.);   /* dazu Durchscheinen bei Gegenlicht */
   col=tc*li*(.6+.8*lum);
  }else if(kind<3.5){                             /* Leitpfosten */
   float y=P3.y;
   float rf=step(.75,y)*step(y,.88);              /* Rückstrahler: rechts weiß, links orange wie in der 2D-Szene */
   vec3 rc=mix(vec3(1.,.4,.1),vec3(.9),step(0.,bsg));
   vec3 li=vec3(amb)*up+sunC*dir*diff;
   col=mix(vec3(.85)*(li+.25*day),rc*(.25*day+.35*day*diff),rf);
   col+=rc*rf*night*(2.5*exp(-tb/80.)+.1);
  }else{                                          /* das entgegenkommende Auto */
   float hk=hash(vec2(cyc,9.)+uSeed);
   vec3 paint=hk<.16?vec3(.75,.76,.78):hk<.3?vec3(.45,.47,.5):hk<.42?vec3(.05,.05,.06):hk<.52?vec3(.55,.06,.05):hk<.6?vec3(.08,.15,.4):hk<.67?vec3(.08,.22,.12):hk<.73?vec3(.7,.55,.15):hk<.79?vec3(.92,.92,.9):hk<.85?vec3(.3,.18,.1):uC1*.8;
   vec3 crt=vec3(cfw.z,0.,-cfw.x),lw=P3-bb,q=vec3(dot(lw,crt),lw.y,dot(lw,cfw));
   float glass=bpart>.5&&bpart<1.5?step(q.y,1.22):0.;              /* der Aufbau ist bis kurz unters Dach Glas */
   vec3 base=mix(paint,vec3(.02,.03,.04),glass*.92);
   base=mix(base,vec3(.05),step(q.y,.42)*step(bpart,.5));          /* Stoßfänger und Schweller unten dunkel */
   base=mix(base,vec3(.04),step(q.z,-1.95)*step(abs(q.x),.36)*step(.5,q.y)*step(q.y,.66)*step(bpart,.5));   /* Kühlergrill */
   float spec=1.;
   if(bpart>1.5){                                                   /* Rad: Reifen dunkel, außen eine helle Felge */
    float rr=length(vec2(q.y-.33,abs(q.z)-1.33));
    float rim=step(.8,abs(q.x))*step(rr,.21);
    base=mix(vec3(.03),vec3(.5,.5,.52)*(.7+.3*step(.07,rr)),rim);spec=.3+.7*rim;}
   vec3 li=vec3(amb)*(.65+.35*up)+sunC*dir*diff;
   col=base*li;
   col+=mix(hor,zen,.4)*.12*day*step(.5,n.y)*(1.-glass)*step(bpart,1.5);   /* Dach und Motorhaube spiegeln den Himmel */
   vec3 h=normalize(L-rd);
   col+=sunC*dir*pow(max(dot(n,h),0.),40.)*(.6+.6*glass)*spec;
   col+=mix(hor,zen,.5)*(.15+.25*glass)*(1.-abs(dot(n,rd)))*day*spec;     /* der Himmel spiegelt sich in Lack und Scheiben */
   /* Scheinwerfer vorn (zu uns hin) */
   vec2 l1=vec2(q.x+.6,q.y-.62),l2=vec2(q.x-.6,q.y-.62);
   float front=step(q.z,-1.95)*step(bpart,.5);
   float hl=front*(smoothstep(.15,.09,length(l1*vec2(.8,2.)))+smoothstep(.15,.09,length(l2*vec2(.8,2.))));
   col+=vec3(1.,.95,.85)*hl*(.5+2.*night);
  }
  col*=mix(vec3(1.),vec3(1.,.72,.55),dusk*.6);
  c=haze(col,tb,tb);
 }
 /* Schein der Scheinwerfer des Gegenverkehrs bei Nacht: als Glanz über allem */
 if(carOn>.5&&zc>s+2.){
  for(int j=0;j<2;j++){vec3 lpos=cc0+vec3(cfw.z,0.,-cfw.x)*(j==0?-.6:.6)+vec3(0.,.62,0.)-cfw*2.2;
   vec3 v=lpos-ro;float dz=dot(v,fw);
   if(dz>0.&&dz<tb+3.){vec3 sp=vec3(dot(v,rt),v.y,dz);vec2 sc=sp.xy/sp.z*FOC;
    vec2 d=p-sc;float rr=(.11/sp.z)*FOC+.0012;
    c+=vec3(1.,.95,.85)*night*.5*(.3+.7*exp(-dz/150.))*exp(-dot(d,d)/(rr*rr*30.));}}}
 /* die eigene Motorhaube unten, wie in der 2D-Szene */
 float x=p.x,bx=x/(.62*asp),hy=.085+.045*(1.-bx*bx);
 if(uv.y<hy){
  float k=uv.y/hy;
  vec3 paint=mix(uC0*.5+.02,vec3(.05,.06,.08),.4);
  vec3 refl=mix(hor,zen,k)*mix(.18,.45,day);
  c=paint+refl*(.3+.7*k*k)+vec3(1.)*smoothstep(.02,0.,abs(k-.82))*.05*(.4+.6*day);
  c+=sunC*dir*.25*pow(max(dot(reflect(normalize(vec3(rd.x,-abs(rd.y)-.2,rd.z)),vec3(0.,1.,0.)),L),0.),20.);
  c=mix(c,c*.6,smoothstep(.75,1.,abs(bx)));
 }
 gl_FragColor=vec4(finish(c*lvl,uv),1.);
}
