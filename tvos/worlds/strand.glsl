/* name: Strand 3D
   Xplorio Art, nur Apple TV: die Landschaft „Strand“ im Look eines hochwertigen Spiels. Ein tropischer Strand am
   Abend, die Kamera steht still: vorn Palmen, die sich mit dem Bass wiegen, der Sand und die Brandung, draußen
   Inseln vor der untergehenden Sonne, rechts eine bewachsene Landzunge, links Felsen.

   Aufbau wie gebirge.glsl (dort ausführlich): PASS 1 rechnet drei Ebenen (Inseln, Landzunge, Felsen) einmal in eine
   Textur (uTerr) und danach reihum neu, damit das Licht der Sonne folgt. PASS 0 setzt Himmel, Meer, Brandung, Sand
   und Palmen live darüber zusammen. uFlip = 1 unter Metal, 0 in WebGL.
   order: 4 (Reihenfolge in der Reihe der Welten, wie die Szenen der Web-Version)
   Die Zeile darunter liest artkit.js, sie muss zu SPEED, FOC und layD() passen (speed=0: die Kamera steht):
   ring: speed=0 foc=0.9 depth=9000,1400,160
   Musik nur leise und langsam: die Sonne geht mit dem Titel unter (uProg), der Pegel hebt das Licht, der Bass lässt
   die Wellen höher auflaufen und die Palmen sich wiegen, die Höhen lassen das Meer glitzern. */
uniform float uProg;uniform float uQ;uniform float uWind;
uniform float uTx;uniform float uTz;uniform float uFlip;uniform sampler2D uTerr;
#ifndef PASS
#define PASS 0
#endif

const float CH=2.6;                  /* Augenhöhe über dem Meer (m), vom Strand aus */
const float FOC=.9;
const float HZ=.40;
const float SPEED=0.;
const float WL=0.;
const mat2 M2=mat2(.8,-.6,.6,.8);

float layD(float k){return k<.5?9000.:(k<1.5?1400.:160.);}
float layA(float k){return k<.5?3500.:(k<1.5?380.:30.);}
float layB(float k){return k<.5?40000.:(k<1.5?3500.:380.);}

/* Sonnenuntergang: die Sonne sinkt mit dem Titel, am Ende ist sie gerade weg */
float setK(){return clamp(uProg/.9,0.,1.);}
vec3 sunDir(){float s=setK();return normalize(vec3(.02+.06*sin(uSeed.x),.13-.17*pow(s,1.3),1.));}
vec3 sunCol(vec3 L){vec3 c=mix(vec3(1.,.42,.16),vec3(1.,.8,.55),smoothstep(.0,.2,L.y));return mix(c,c*(.6+.8*uC3),.2);}
vec3 skyCol(vec3 rd,vec3 L){
 float s=setK(),dusk=smoothstep(.86,1.,uProg),y=max(rd.y,0.);
 vec3 hor=mix(mix(vec3(1.,.62,.36),uC3,.12),vec3(1.,.45,.25),s);
 vec3 mid=mix(mix(vec3(.85,.35,.42),uC1,.1),vec3(.7,.22,.32),s);
 vec3 top=mix(mix(vec3(.16,.07,.2),uC0+.03,.15),vec3(.08,.04,.12),s);
 vec3 c=mix(hor,mid,smoothstep(0.,.18,y));c=mix(c,top,smoothstep(.12,.6,y));
 c*=(1.-.55*dusk)*mix(.62,.38,smoothstep(.05,.4,y));                              /* dunkler, damit weiße Liedtexte lesbar bleiben */
 float sd=max(dot(rd,L),0.);
 c+=sunCol(L)*(.35*pow(sd,8.)+.5*pow(sd,60.))*(.6+.8*uA.w);   /* der Schein mit dem Pegel, so stark wie in 2D */
 return c;}

vec3 nd(vec2 x){vec2 i=floor(x),f=fract(x);
 vec2 u=f*f*f*(f*(f*6.-15.)+10.),du=30.*f*f*(f*(f-2.)+1.);
 float a=hash(i),b=hash(i+vec2(1.,0.)),c=hash(i+vec2(0.,1.)),d=hash(i+vec2(1.,1.));
 float k1=b-a,k2=c-a,k4=a-b-c+d;
 return vec3(-1.+2.*(a+k1*u.x+k2*u.y+k4*u.x*u.y),2.*du*vec2(k1+k4*u.y,k2+k4*u.x));}

#if PASS==1
float gL=0.;
float ero(vec2 p,int oc){float a=0.,b=1.;vec2 d=vec2(0.);
 for(int i=0;i<9;i++){if(i>=oc)break;vec3 n=nd(p);d+=n.yz;a+=b*n.x/(1.+.4*dot(d,d));b*=.5;p=M2*p*2.;}
 return a;}
float terr(vec2 x,int oc){
 float z=x.y;
 if(gL<.5){        /* Inseln draußen: einzelne, bewaldete Kuppen */
  float isl=smoothstep(.6,.74,noise(vec2(x.x*.00016,z*.00012)+uSeed));   /* nur wenige Inseln, viel freier Horizont */
  float pr=isl*smoothstep(4000.,6000.,z)*smoothstep(30000.,20000.,z);
  return -6.+pr*(120.+260.*(.5+.5*ero(x*.0005+uSeed,oc)));}
 if(gL<1.5){       /* rechts eine Landzunge mit Urwald, zum Meer hin Felsen */
  float side=smoothstep(60.,700.,x.x+120.*noise(vec2(z*.003,1.)));
  float pr=0.*side*smoothstep(400.,900.,z)*smoothstep(3500.,2800.,z);   /* die Landzunge ist weggelassen: freier Blick aufs Meer */
  return -5.+pr*(40.+70.*(.5+.5*ero(x*.002+uSeed.yx,oc)));}
 /* links vorn: Felsblöcke im flachen Wasser und am Strand */
 float side=smoothstep(-100.,-125.,x.x+12.*noise(vec2(z*.05,3.)));
 float pr=side*smoothstep(30.,60.,z)*smoothstep(380.,300.,z);
 return -1.+pr*(2.+6.*(.5+.5*ero(x*.03+uSeed,oc)));}
float jungle(vec2 x,float g){        /* Kronen des Urwalds (Inseln und Landzunge) */
 if(gL>1.5)return 0.;
 float m=smoothstep(2.,8.,g)*smoothstep(.15,.35,noise(x*(gL<.5?.002:.01)));
 return m*(gL<.5?14.:9.)*(.6+.4*noise(x*(gL<.5?.06:.25)));}
float hgt(vec2 x,int oc){float g=terr(x,oc);return g+jungle(x,g);}

float march(vec3 ro,vec3 rd,float t0,float t1,int n,int oc){
 float t=t0,tp=0.,hp=-1.;
 for(int i=0;i<120;i++){if(i>=n)break;
  vec3 p=ro+t*rd;float h=p.y-max(hgt(p.xz,oc),WL);
  if(h<0.&&hp>0.){float a=tp,b=t,ha=hp,hb=h;
   for(int k=0;k<4;k++){float m=a+(b-a)*ha/(ha-hb);vec3 q=ro+m*rd;float hm=q.y-max(hgt(q.xz,oc),WL);if(hm>0.){a=m;ha=hm;}else{b=m;hb=hm;}}
   return a+(b-a)*ha/(ha-hb);}
  if(h<.0015*t)return t;if(t>t1)return -1.;
  tp=t;hp=h;t+=max(.5*h,.025*t);}   /* flach über dem Meer: Schritte mit der Entfernung wachsen lassen, sonst erreicht der Strahl die Inseln nie */
 return -1.;}                         /* knapp über dem Meer verlaufen: das Meer zeichnet das Bild */

vec3 shade(vec3 p,vec3 rd,float t,vec3 L){
 int oc=7;
 if(p.y<=WL+.0015*t+.08)return vec3(-1.);
 float e=.0015*t+.02;
 vec3 n=normalize(vec3(hgt(p.xz-vec2(e,0.),oc)-hgt(p.xz+vec2(e,0.),oc),2.*e,hgt(p.xz-vec2(0.,e),oc)-hgt(p.xz+vec2(0.,e),oc)));
 float g=terr(p.xz,oc),jg=smoothstep(.5,2.,p.y-g);
 vec3 rock=mix(vec3(.16,.15,.14),vec3(.3,.27,.24),noise(p.xz*.2));
 if(gL>1.5)rock=mix(vec3(.1,.095,.09),vec3(.22,.2,.18),noise(p.xz*3.))*(.8+.3*noise(p.xz*12.));
 vec3 green=mix(vec3(.05,.14,.05),vec3(.14,.26,.08),noise(p.xz*.08))*(.7+.5*noise(p.xz*.7));
 vec3 col=mix(rock,green,max(jg,smoothstep(.3,.65,n.y+.3*noise(p.xz*.05))*(gL>1.5?0.:1.)));
 col=mix(col,vec3(.62,.5,.36),smoothstep(WL+1.5,WL+.2,p.y)*(1.-jg));            /* Sand am Fuß */
 float dif=max(dot(n,L),0.);
 vec3 amb=mix(vec3(.35,.3,.45),uC1+.2,.15)*(.5+.5*n.y);
 /* Gegenlicht: die Sonne steht hinter den Inseln, ihre Ränder leuchten */
 float rim=pow(1.-max(dot(n,-rd),0.),3.)*max(dot(rd,L),0.);
 col=col*(amb*.5+sunCol(L)*1.2*dif)+sunCol(L)*rim*.12;
 if(gL<.5)col*=.55;                                  /* Inseln im Gegenlicht: fast ein Schattenriss */
 else if(gL<1.5)col*=.6;                            /* die Landzunge auch dunkel, im Abendlicht */
 float s=setK();
 col*=1.-.5*smoothstep(.85,1.,uProg);
 return col;}

void main(){
 float W=uRes.x,H=uRes.y/3.;
 float i=floor(gl_FragCoord.x),r=floor(uFlip>.5?uRes.y-gl_FragCoord.y:gl_FragCoord.y);
 gL=floor(r/H);
 float rr=r-gL*H;
 float j=uTz+mod(i-mod(uTz,W),W);
 float D=layD(gL);
 /* die Kamera steht: jede Ebene ist ein gewöhnliches Bild in Zentralperspektive (Spalte j = x im Bild mal H) */
 vec3 ro=vec3(0.,CH,0.);
 vec3 rd=normalize(vec3((j+.5)/H,(rr+.5)/H-HZ,FOC));
 vec3 L=sunDir();
 float t0=layA(gL)/rd.z,t1=layB(gL)/rd.z;
 if(ro.y+t0*rd.y<WL){gl_FragColor=vec4(0.);return;}
 float t=march(ro,rd,t0,t1,gL<.5?90:110,7);
 if(t<0.){gl_FragColor=vec4(0.);return;}
 vec3 p=ro+t*rd;
 vec3 c=shade(p,rd,t,L);
 if(c.x<0.){gl_FragColor=vec4(0.);return;}
 c=mix(c,skyCol(normalize(vec3(rd.x,.02,rd.z)),L)*.8,1.-exp(-t*.00004));
 c*=.85;
 c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14);
 gl_FragColor=vec4(pow(clamp(c,0.,1.),vec3(.4545)),1.);
}

#else
/* ---------- das Bild ---------- */
vec3 tone(vec3 c){c*=.85*(1.+.05*uA.w);c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14);return pow(clamp(c,0.,1.),vec3(.4545));}
vec4 layer(float k,float x,float v){
 float W=uTx,H=uTz;
 float j=x*H;
 float rr=v*H;
 if(rr<.5||rr>H-.5)return vec4(0.);
 return texture2D(uTerr,vec2(j/W,(k*H+rr)/(3.*H)));}
/* eine Palme als Schattenriss vor dem Abendhimmel (Stamm gebogen, Wedel hängend und gezackt), wiegt sich mit dem Bass */
float palm(vec2 p,float bx,float h,float ln,float sw){
 float f=clamp(p.y/h,0.,1.),cx=bx+(ln+sw)*f*f;
 float m=smoothstep(.003,0.,abs(p.x-cx)-.012*(1.-.45*f))*step(p.y,h)*step(-.2,p.y);
 m*=.85+.15*step(.5,fract(p.y*60.));                 /* Ringe am Stamm */
 vec2 tp=vec2(bx+ln+sw,h);
 m=max(m,smoothstep(.022,.016,length((p-tp)*vec2(1.,1.3))));   /* Krone: der Ansatz der Wedel, ein paar Nüsse */
 if(length(p-tp)<.42){
 for(int k=0;k<9;k++){
  float fk=float(k),a=-.45+fk*.52+.06*sin(fk*3.7);
  vec2 nd=normalize(vec2(cos(a),.55*sin(a)+.2));
  float L=.27+.05*sin(fk*1.7),dr=1.5+.8*abs(nd.x);
  /* der nächste Punkt auf dem Mittelnerv (sechs Stücke), dort einmal auswerten */
  vec2 pa=tp;float bd=1e9,bs=0.,bsd=1.;
  for(int i=1;i<=6;i++){
   float s1=L*float(i)/6.;
   vec2 pb=tp+nd*s1-vec2(0.,dr*s1*s1+sw*.6*s1);
   vec2 ab=pb-pa,ap=p-pa;float u=clamp(dot(ap,ab)/dot(ab,ab),0.,1.);
   float dl=length(ap-ab*u);
   if(dl<bd){bd=dl;bs=(float(i)-1.+u)/6.;bsd=ab.x*ap.y-ab.y*ap.x;}
   pa=pb;
  }
  /* Fiederblättchen: schräg zur Spitze hin, unten länger als oben, zur Spitze kürzer */
  float wl=(bsd<0.?.055:.035)*pow(sin(3.1416*min(1.,bs*1.04)),.7)+.002;
  float lf=1.-smoothstep(.2,.34,abs(fract(bs*L*110.-bd*38.+fk*.37)-.5));
  m=max(m,step(bd,wl)*max(lf*smoothstep(wl,wl*.6,bd)+lf*.6,smoothstep(.006,.003,bd)));
 }
 }
 return m;}
float swell(vec2 P){            /* Dünung: Wellen laufen auf den Strand zu */
 float k=.32,ph=P.y*k+uT*.9;
 return .5*sin(ph+.6*sin(P.x*.05))+.25*sin(P.y*.71+P.x*.08+uT*1.3)+.25*noise(P*vec2(.15,.5)+vec2(0.,uT*.4))-.12;}

void main(){
 vec2 uv=gl_FragCoord.xy/uRes;float asp=uRes.x/uRes.y;
 vec3 L=sunDir();
 float x=(uv.x-.5)*asp;
 vec3 rd=normalize(vec3(x,uv.y-HZ,FOC));
 vec3 c;
 float dusk=smoothstep(.86,1.,uProg);
 if(uv.y>=HZ){
  c=tone(skyCol(rd,L));
  /* Sonnenscheibe, unten vom Meer abgeschnitten */
  float sd=length(vec2(x-L.x/L.z*FOC,uv.y-HZ-L.y/L.z*FOC));
  c=mix(c,tone(sunCol(L)*3.),smoothstep(.062,.057,sd));
  c+=tone(sunCol(L))*.15*exp(-sd*9.);
  /* erste Sterne nach Sonnenuntergang */
  vec2 sg=rd.xy/(rd.z+.6)*300.;float hs=hash(floor(sg)+uSeed*9.);
  c+=step(.994,hs)*smoothstep(.4,.1,length(fract(sg)-.5))*dusk*smoothstep(.1,.35,rd.y)*vec3(.85,.9,1.)*(.7+.3*sin(uT+hs*90.));
  /* Wolkenstreifen, von unten von der Sonne angeleuchtet */
  vec2 q=rd.xz/(rd.y+.08)*vec2(.6,1.4)+vec2(uT*.015,0.)+uSeed;
  float f=fbm4(q)*.6+fbm4(q*3.+2.)*.4;
  float cov=smoothstep(.5,.72,f)*smoothstep(.02,.1,rd.y)*smoothstep(.6,.2,rd.y);
  float lit=smoothstep(.0,.5,1.-length(rd.xy-L.xy)*1.2);
  vec3 cc=tone(mix(vec3(.35,.2,.35),sunCol(L)*1.4,.35+.6*lit)*(1.-.6*dusk));
  c=mix(c,cc,cov*.8);
  for(int k=0;k<3;k++){vec4 l=layer(float(k),x,uv.y);c=mix(c,l.rgb,l.a);}
 }else{
  float a=(HZ-uv.y)/FOC,dist=CH/max(a,1e-4);
  vec2 P=vec2(x*dist,dist);
  float shore=10.5+1.2*sin(P.x*.06+uSeed.x)+noise(vec2(P.x*.08,2.))*1.6;
  /* auflaufende Welle: läuft schnell den Strand hinauf, zieht langsam zurück; die Kante unruhig, jede Welle anders */
  float cyc=uT*.11+.12*noise(vec2(P.x*.015,5.)),ph=fract(cyc),wi=floor(cyc);
  float run=smoothstep(0.,.22,ph)*(1.-smoothstep(.3,1.,ph));
  float reach=(1.8+1.3*hash(vec2(wi,1.)))*run;      /* ohne Bass: die Welle läuft gleichmäßig auf und zurück, nicht bis zum Bildrand */
  /* die unruhige Kante wächst mit der Welle: beim Wechsel zur nächsten Welle springt sie so nicht */
  float front=shore-reach+(.7*(noise(vec2(P.x*.35,wi*3.7))-.5)+.25*(noise(vec2(P.x*1.3,wi))-.5))*smoothstep(0.,.25,run);
  vec4 near=layer(2.,x,uv.y);
  if(dist>shore){
   /* Meer: Himmel gespiegelt, Wellen mit Fresnel, Glitzerbahn der Sonne */
   float e=.15+.01*dist;
   float w0=swell(P),wx=swell(P+vec2(e,0.)),wz=swell(P+vec2(0.,e));
   float amp=(1.15+.2*uA.w)/(1.+dist*.012);          /* kräftigere Dünung */
   vec2 n=vec2(w0-wx,w0-wz)/e*amp;
   n+=(vec2(noise(P*vec2(1.2,3.)+uT*.8),noise(P*vec2(1.2,3.)+7.-uT*.7))-.5)*.25/(1.+dist*.05);
   vec3 rdr=normalize(vec3(x+n.x*.4,a+n.y*.6,FOC));
   vec3 refl=tone(skyCol(rdr,L));
   for(int k=0;k<2;k++){float sh=HZ-CH/layD(float(k))*FOC;   /* Spiegelachse: Wasserlinie in der typischen Tiefe der Ebene */vec4 l=layer(float(k),x+n.x*.05,2.*sh-uv.y+n.y*.04);refl=mix(refl,l.rgb*.85,l.a);}
   float ae=max(a+n.y*.5,.003),fr=.06+.94*pow(1.-ae/sqrt(ae*ae+1.),5.);
   vec3 deep=mix(vec3(.015,.06,.08),uC0*.3+.02,.15)*(1.-.6*dusk);
   vec3 shallow=vec3(.04,.16,.15)*(1.-.6*dusk)*smoothstep(shore+14.,shore,dist);
   c=mix(deep+shallow,refl,fr);
   float sx=x+n.x*.3-L.x/L.z*FOC;
   float sv=smoothstep(-.04,.02,L.y);
   c+=tone(sunCol(L))*smoothstep(.5,1.,-n.y*5.)*smoothstep(.12+.05/a*.01,0.,abs(sx))*sv*(.7+.8*uA.z)*(.7+.6*uA.w);   /* die Glitzerbahn mit Höhen und Pegel */
   /* Schaum: auf den brechenden Wellen nah am Strand und an der Wasserkante */
   float br=smoothstep(shore+26.,shore+2.,dist);
   float fo=smoothstep(.28,.55,w0)*br*(.5+.5*noise(P*vec2(.6,1.5)+uT*.3));
   fo+=smoothstep(1.5,0.,dist-shore)*smoothstep(.3,.7,noise(P*vec2(1.2,2.5)+uT*.4))*.8;
   c=mix(c,tone(mix(vec3(.85,.8,.78),sunCol(L),.3)*(.9-.5*dusk)),clamp(fo,0.,1.)*.85);
   /* Inseln und Landzunge reichen bis ins Wasser hinunter, sonst schweben sie über einer Lücke */
   for(int k=0;k<2;k++){vec4 l=layer(float(k),x,uv.y);c=mix(c,l.rgb,l.a);}
  }else{
   /* Sand: nass und dunkel, wo die Wellen hinkommen, trocken und warm weiter vorn, mit Rippeln */
   float wet=smoothstep(shore-6.5,shore-4.,dist);
   vec3 sand=mix(vec3(.72,.55,.38),uC2+.3,.15);
   float rip=.5+.5*sin(P.y*7.+noise(P*.5)*6.);
   vec3 nn=normalize(vec3(0.,1.,-.12*(rip-.5)));
   sand*=(.8+.15*rip*(1.-wet)+.1*noise(P*8.))*(1.-.45*wet);
   vec3 li=mix(vec3(.4,.35,.5),uC1+.2,.15)*.7+sunCol(L)*max(dot(nn,L),0.)*1.2;
   vec3 sc=tone(sand*li*(1.-.6*dusk));
   vec3 rdr=normalize(vec3(x,a,FOC));
   vec3 wr=tone(skyCol(rdr,L))*.6+tone(sunCol(L))*smoothstep(.1,0.,abs(x-L.x/L.z*FOC))*.25;
   c=mix(sc,wr,wet*.25);
   if(dist>front){
    /* das dünne Wasser der auflaufenden Welle: durchsichtig über dem Sand, spiegelt den Himmel */
    float dep=clamp((dist-front)/2.5,0.,1.);
    c=mix(c*.8,wr,.35+.35*dep);
    /* Schaum an der Kante, beim Zurückziehen Blasen und Fäden dahinter */
    float lace=smoothstep(.9,0.,dist-front)*smoothstep(.2,.55,noise(P*vec2(1.5,3.)+wi*7.));
    /* Schaumflecken: entstehen beim Auflaufen und versickern beim Zurückfließen */
    float trail=smoothstep(.55,.75,noise(P*vec2(2.2,4.5)+wi*3.))*smoothstep(3.,.5,dist-front)*smoothstep(.02,.2,ph)*(1.-smoothstep(.3,.8,ph));
    float bore=smoothstep(1.6,.2,dist-front)*(1.-smoothstep(.15,.35,ph))*smoothstep(.15,.45,noise(P*vec2(1.,2.2)+uT*.8));   /* beim Auflaufen: brodelnder Schaum an der Front */
    c=mix(c,tone(mix(vec3(.85,.8,.78),sunCol(L),.3)*(.9-.5*dusk)),clamp(max(bore,lace*(1.-.6*smoothstep(.3,.9,ph))+trail*.5),0.,1.)*.9);
   }
  }
  c=mix(c,near.rgb,near.a);
 }
 /* Palmen vorn, nach dem Album: eine oder zwei links, eine rechts */
 vec3 sil=mix(vec3(.04,.03,.05),uC0*.2,.3)*(1.+.3*(1.-dusk));
 /* seitlicher Wind: langsames, fließendes Wiegen; die Lautstärke (geglättet) macht es nur etwas kräftiger, kein Takt */
 float sw=(.012+.01*uA.w)*(.7*sin(uT*.35)+.3*sin(uT*.13+1.7));
 float px=uv.x*asp;
 float m=palm(vec2(px,uv.y+.02),asp*(.08+.06*fract(uSeed.y)),.82,.10,sw);
 m=max(m,palm(vec2(px,uv.y+.06),asp*(.2+.05*fract(uSeed.x)),.55,.06,sw*.8)*step(.4,fract(uSeed.x+uSeed.y)));
 m=max(m,palm(vec2(px,uv.y+.03),asp*(.9-.05*fract(uSeed.x)),.7,-.12,sw*1.1));
 c=mix(c,sil,m);
 c*=.8;                                             /* insgesamt dunkler, eher Abend als Nachmittag */
 gl_FragColor=vec4(finish(c,uv),1.);
}
#endif
