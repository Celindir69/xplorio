/* name: Lagerfeuer 3D
   Xplorio Art, nur Apple TV: die Landschaft „Lagerfeuer“ im Look eines hochwertigen Spiels. Ein Feuer am Strand in
   der Abenddämmerung, ganz nah: Scheite aneinander gelehnt in einer Schale aus Beton, Glut darunter, das Licht flackert auf
   Sand und Steinen. Dahinter das Meer, eine Landzunge mit Felsen und ferne Hügel unter einem Himmel von Violett bis Rosa.

   Aufbau wie gebirge.glsl (dort ausführlich): PASS 1 rechnet drei Ebenen (Hügel, Landzunge, Strand mit Feuerstelle)
   einmal in eine Textur (uTerr), PASS 0 setzt Himmel, Meer, Flammen, Funken und das Flackern live darüber zusammen.
   uFlip = 1 unter Metal, 0 in WebGL.
   order: 5 (Reihenfolge in der Reihe der Welten, wie die Szenen der Web-Version)
   Die Zeile darunter liest artkit.js, sie muss zu SPEED, FOC und layD() passen (speed=0: die Kamera steht):
   ring: speed=0 foc=0.9 depth=5000,400,1.5
   Musik: die Flammen wachsen langsam mit dem Pegel (kein Blitzen), die Höhen lassen Funken steigen, der Bass lässt
   die Glut atmen, mit dem Titel wird es dunkler (uProg). */
uniform float uProg;uniform float uQ;uniform float uWind;
uniform float uTx;uniform float uTz;uniform float uFlip;uniform sampler2D uTerr;
#ifndef PASS
#define PASS 0
#endif

const float CH=.7;                   /* Augenhöhe über dem Meer (m): man sitzt im Sand direkt vor dem Feuer */
const float FOC=.9;
const float HZ=.53;
const float WL=0.;
const vec3 FIRE=vec3(0.,.4,1.0);     /* Mitte der Feuerstelle (Boden) */
const mat2 M2=mat2(.8,-.6,.6,.8);

float layD(float k){return k<.5?5000.:(k<1.5?400.:1.5);}
float layA(float k){return k<.5?1500.:(k<1.5?80.:.1);}
float layB(float k){return k<.5?30000.:(k<1.5?1500.:80.);}

float duskK(){return smoothstep(0.,1.,clamp(uProg,0.,1.));}
vec3 skyCol(vec3 rd){
 float y=max(rd.y,0.),d=duskK();
 /* blaue Stunde wie in der 2D-Szene: oben tiefes Blau, darunter Violett, am Horizont Rosa und Rot */
 vec3 top=mix(mix(vec3(.08,.08,.36),uC0*.3,.1),vec3(.03,.03,.16),d);
 vec3 mid=mix(mix(vec3(.36,.3,.78),uC1*.5,.1),vec3(.2,.13,.45),d);
 vec3 hor=mix(mix(vec3(1.,.42,.5),uC3,.1),vec3(.8,.25,.32),d);
 vec3 c=mix(hor,mid,smoothstep(0.,.3,y));return mix(c,top,smoothstep(.1,.6,y))*.75;}   /* gedämpft: Liedtexte lesbar */   /* gedämpft: Liedtexte lesbar */
vec3 ambCol(){return mix(vec3(.3,.26,.5),vec3(.12,.1,.26),duskK());}    /* Licht des Himmels in der Dämmerung */
vec3 fireCol(){return mix(vec3(1.,.5,.18),uC3*1.3+.1,.12);}

vec3 nd(vec2 x){vec2 i=floor(x),f=fract(x);
 vec2 u=f*f*f*(f*(f*6.-15.)+10.),du=30.*f*f*(f*(f-2.)+1.);
 float a=hash(i),b=hash(i+vec2(1.,0.)),c=hash(i+vec2(0.,1.)),d=hash(i+vec2(1.,1.));
 float k1=b-a,k2=c-a,k4=a-b-c+d;
 return vec3(-1.+2.*(a+k1*u.x+k2*u.y+k4*u.x*u.y),2.*du*vec2(k1+k4*u.y,k2+k4*u.x));}

/* Zellen (Kohlestücke, Risse): Abstand zum nächsten und zweitnächsten Punkt, cid: Zufallszahl der Zelle */
float cid=0.;
vec2 cells(vec2 p){vec2 i=floor(p),f=fract(p);float d1=9.,d2=9.;cid=0.;
 for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 g=vec2(float(x),float(y));
  vec2 o=g+.15+.7*vec2(hash(i+g),hash(i+g+5.3))-f;float d=dot(o,o);
  if(d<d1){d2=d1;d1=d;cid=hash(i+g+.5);}else if(d<d2)d2=d;}
 return sqrt(vec2(d1,d2));}
#if PASS==1
float gL=0.;
float ero(vec2 p,int oc){float a=0.,b=1.;vec2 d=vec2(0.);
 for(int i=0;i<8;i++){if(i>=oc)break;vec3 n=nd(p);d+=n.yz;a+=b*n.x/(1.+.4*dot(d,d));b*=.5;p=M2*p*2.;}
 return a;}
/* die Feuerstelle: eine runde Schale aus Beton, Scheite als Pyramide; mat: 0 Sand 1 Beton 2 Holz 3 Glut */
float mat=0.;
float pit(vec2 x,float g){
 vec2 q=x-FIRE.xz;float r=length(q);
 float h=g;mat=0.;
 if(r>.72)return h;
 /* die Schale: außen ein runder Bauch, der aus dem Sand steigt, oben ein gerundeter Rand, innen bis knapp unter den
    Rand mit Asche und Glut gefüllt (eine Schale, keine Grube) */
 float rb=.7,ro=.6,ri=.52,top=g+.2;
 if(r<rb){
  float k=clamp((rb-r)/(rb-ro),0.,1.);
  h=g+.2*sin(k*1.5708);mat=1.;                       /* der Bauch */
  if(r<ri+.03){float e=clamp((r-ri)/.03,0.,1.);h=mix(g+.12,top,sqrt(e));}
  if(r<ri){h=g+.12+.015*noise(x*14.)+.02*smoothstep(.4,0.,r);mat=3.;}
 }
 /* die Scheite zeichnet das Bild (als Höhenfeld wirkten sie wie ein Zelt) */
 return h;}
float terr(vec2 x,int oc){
 float z=x.y;
 if(gL<.5){        /* ferne Hügel jenseits der Bucht */
  float pr=smoothstep(1500.,3500.,z);
  return -10.+pr*(90.+160.*(.5+.5*ero(x*.0006+uSeed,oc)));}
 if(gL<1.5){       /* rechts eine felsige Landzunge, links flach */
  float side=smoothstep(20.,260.,x.x+40.*noise(vec2(z*.01,4.)));
  float pr=side*smoothstep(80.,200.,z)*smoothstep(1500.,1100.,z);
  return -3.+pr*(14.+26.*(.5+.5*ero(x*.008+uSeed.yx,oc)));}
 /* der Strand: zum Meer hin flach abfallend, mit Rippeln und Fußspuren */
 float g=.55*smoothstep(26.,14.,z)-.25+.03*noise(x*1.5)+.004*sin(x.y*14.+noise(x*.8)*5.)+.006*noise(x*7.);
 return pit(x,g);}
float hgt(vec2 x,int oc){return terr(x,oc);}

float march(vec3 ro,vec3 rd,float t0,float t1,int n,int oc){
 float t=t0,tp=0.,hp=-1.;
 for(int i=0;i<200;i++){if(i>=n)break;
  vec3 p=ro+t*rd;float h=p.y-max(hgt(p.xz,oc),WL);
  if(h<0.&&hp>0.){float a=tp,b=t,ha=hp,hb=h;
   for(int k=0;k<5;k++){float m=a+(b-a)*ha/(ha-hb);vec3 q=ro+m*rd;float hm=q.y-max(hgt(q.xz,oc),WL);if(hm>0.){a=m;ha=hm;}else{b=m;hb=hm;}}
   return a+(b-a)*ha/(ha-hb);}
  if(h<.001*t)return t;if(t>t1)return -1.;
  float st=max(.5*h,(gL<1.5?.025:.002)*t);   /* weit draußen flach über dem Meer: Schritte wachsen, sonst kommt der Strahl nie an */
  if(gL>1.5&&h<.4&&length(p.xz-FIRE.xz)<1.)st=min(st,.03);   /* an der Schale etwas feiner (der Rand ist schmal); zu fein, und die Schritte reichen nicht bis zum Wasser */
  tp=t;hp=h;t+=st;}
 return -1.;}

vec3 shade(vec3 p,vec3 rd,float t){
 int oc=6;
 if(p.y<=WL+.001*t+.02)return vec3(-1.);
 float e=gL>1.5?.004+.001*t:.0015*t+.02;
 float h0=hgt(p.xz,oc);float m0=mat;
 vec3 n=normalize(vec3(hgt(p.xz-vec2(e,0.),oc)-hgt(p.xz+vec2(e,0.),oc),2.*e,hgt(p.xz-vec2(0.,e),oc)-hgt(p.xz+vec2(0.,e),oc)));
 vec3 amb=ambCol()*(.45+.55*n.y);
 if(gL<1.5){
  vec3 col=gL<.5?mix(vec3(.1,.1,.24),vec3(.16,.15,.3),noise(p.xz*.01)):   /* ferne Hügel: blau im Dunst */
   mix(vec3(.16,.13,.14),vec3(.3,.24,.22),noise(p.xz*.3));
  col=mix(col,vec3(.08,.12,.08),smoothstep(.6,.9,n.y)*.5);
  return col*amb*1.1;}
 /* Strand und Feuerstelle: Licht des Himmels und des Feuers (ohne Flackern, das kommt im Bild dazu) */
 vec3 fp=FIRE+vec3(0.,.3,0.);vec3 lv=fp-p;float ld=length(lv);
 float fl=max(dot(n,lv/ld),0.)*1.6/(.12+ld*ld);
 vec3 col,em=vec3(0.);
 if(m0<.5){
  col=mix(vec3(.85,.56,.44),uC2+.3,.1)*   /* warmer, rötlicher Sand */
      (.88+.12*noise(p.xz*18.))*(.95+.05*noise(p.xz*60.));
  col=mix(col,vec3(.42,.36,.33),smoothstep(14.,22.,p.z));      /* nasser Sand zum Wasser hin */
  col=mix(col,col*.5+vec3(.02,.02,.04),smoothstep(.12,0.,p.y-WL));   /* die Wasserkante: dunkler, nasser Saum */
 }else if(m0<1.5){
  /* Beton: grau mit Kies, Poren, Flecken vom Wetter, Rußfahnen von oben, an der Kante abgestoßen */
  float ang=atan(p.z-FIRE.z,p.x-FIRE.x),rr=length(p.xz-FIRE.xz);
  vec2 cq=vec2(ang*.8,p.y)*60.;                                 /* auf der Wand abgewickelt */
  if(rr<.59)cq=p.xz*60.;
  col=vec3(.18,.18,.19)*(.82+.18*noise(p.xz*9.)+.08*noise(cq*.35));
  vec2 ag=cells(cq*1.6);col*=mix(.94,1.03,smoothstep(.05,.25,ag.y-ag.x))*(.93+.12*cid);   /* Kies im Beton */
  col*=1.-.45*step(.93,hash(floor(cq*1.3)))*smoothstep(.5,.2,length(fract(cq*1.3)-.5));   /* Poren */
  col=mix(col,col*vec3(.75,.72,.66),smoothstep(.45,.75,noise(vec2(ang*6.,p.y*14.))));     /* Wetterflecken */
  float soot=smoothstep(.58,.52,rr)+smoothstep(.13,.2,p.y-FIRE.y+.4)*smoothstep(.6,.9,noise(vec2(ang*9.,p.y*4.)))*.6;
  col=mix(col,vec3(.05,.045,.04),clamp(soot,0.,1.)*.8);            /* innen und oben verrußt */
  col*=1.+.25*smoothstep(.61,.6,rr)*smoothstep(.53,.57,rr);       /* die Kante fängt Licht */
 }else if(m0<2.5){
  float grain=noise(vec2(p.y*40.,atan(p.z-FIRE.z,p.x-FIRE.x)*30.));
  col=mix(vec3(.16,.1,.06),vec3(.32,.22,.14),grain);
  float chr=smoothstep(.75,.3,p.y-FIRE.y);                      /* unten verkohlt und glühend */
  col=mix(col,vec3(.04,.03,.03),chr);
  col+=vec3(1.,.35,.08)*chr*smoothstep(.55,.8,noise(p.xz*25.+p.y*20.))*1.6;
 }else{
  /* Asche und Holzkohle: graue, feine Asche, darin schwarze Kohlestücke; zur Mitte glühen sie an den Rändern,
     dazwischen dunkle Fugen */
  float rc=length(p.xz-FIRE.xz);
  vec2 c2=cells(p.xz*70.);
  vec2 wq=p.xz*30.+3.;wq+=vec2(noise(wq*.4),noise(wq*.4+7.))*1.2;   /* unregelmäßige Stücke */
  vec2 c1=cells(wq);float id1=cid;
  float lump=smoothstep(.02,.12,c1.y-c1.x);                       /* 0 an den Fugen */
  float big=smoothstep(.5,.3,rc+.15*noise(p.xz*6.))*mix(step(.25,id1),1.,smoothstep(.4,.2,rc));
  vec3 ash=vec3(.085,.08,.075)*(.6+.5*noise(p.xz*90.)+.3*noise(p.xz*9.))*(.85+.15*smoothstep(.0,.2,c2.y-c2.x));
  vec3 coal=vec3(.03,.028,.026)*(.7+.6*noise(p.xz*120.));
  coal=mix(coal,vec3(.06,.058,.055),smoothstep(.6,1.,id1)*.8);   /* manche Stücke mit grauer Asche überzogen */
  col=mix(ash,mix(vec3(.008,.007,.006),coal,lump),big);          /* dazwischen dunkle Spalten */
  float hot=smoothstep(.36,.05,rc)*(.4+.6*noise(p.xz*8.+uSeed));
  float edge=big*(1.-smoothstep(.0,.06,c1.y-c1.x))+(1.-big)*(1.-smoothstep(.0,.04,c2.y-c2.x))*.4;
  em+=vec3(1.,.33,.06)*hot*hot*edge*.9;                          /* Glut in den Fugen der Kohle */
  em+=vec3(.9,.25,.04)*hot*hot*hot*big*lump*.15*noise(p.xz*40.);   /* durchglühte Stücke */
  col*=1.-.35*smoothstep(.44,.52,rc);                             /* zum Rand hin im Schatten der Wand */
 }
 if(m0>.5&&m0<1.5)fl*=.25;
 if(m0>2.5)fl*=.12;                                 /* die Asche schluckt das Licht */                          /* Beton: nicht so hell wie Sand */
 return col*(amb*.7+fireCol()*fl)+em;}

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
 float t0=layA(gL)/rd.z,t1=layB(gL)/rd.z;
 if(ro.y+t0*rd.y<WL&&gL<1.5){gl_FragColor=vec4(0.);return;}
 float t=march(ro,rd,t0,t1,gL<.5?90:(gL<1.5?110:200),6);
 if(t<0.){gl_FragColor=vec4(0.);return;}
 vec3 p=ro+t*rd;
 vec3 c=shade(p,rd,t);
 if(c.x<0.){gl_FragColor=vec4(0.);return;}
 c=mix(c,skyCol(vec3(0.,.02,1.))*.8,1.-exp(-t*(gL<1.5?.00008:.0005)));
 c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14);
 gl_FragColor=vec4(pow(clamp(c,0.,1.),vec3(.4545)),1.);
}

#else
/* ---------- das Bild ---------- */
vec3 tone(vec3 c){c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14);return pow(clamp(c,0.,1.),vec3(.4545));}
vec4 layer(float k,float x,float v){
 float W=uTx,H=uTz;
 float j=x*H,rr=v*H;
 if(rr<.5||rr>H-.5)return vec4(0.);
 return texture2D(uTerr,vec2(j/W,(k*H+rr)/(3.*H)));}
vec3 fram(float f){return clamp(vec3(1.5*f,1.5*f*f-.05,2.2*f*f*f*f-.3),0.,1.);}

void main(){
 vec2 uv=gl_FragCoord.xy/uRes;float asp=uRes.x/uRes.y;
 float x=(uv.x-.5)*asp;
 vec3 rd=normalize(vec3(x,uv.y-HZ,FOC));
 float d=duskK();
 vec3 c=tone(skyCol(rd));
 if(uv.y>=HZ){
  vec2 sg=rd.xy/(rd.z+.6)*300.;float hs=hash(floor(sg)+uSeed*9.);
  c+=step(.993,hs)*smoothstep(.4,.1,length(fract(sg)-.5))*(.3+.7*d)*smoothstep(.15,.4,rd.y)*vec3(.85,.9,1.)*(.7+.3*sin(uT+hs*90.));
  vec2 q=rd.xz/(rd.y+.08)*vec2(.6,1.5)+vec2(uT*.012,0.)+uSeed;
  float f=fbm4(q)*.6+fbm4(q*3.+2.)*.4;
  float cov=smoothstep(.52,.74,f)*smoothstep(.03,.1,rd.y)*smoothstep(.55,.2,rd.y);
  c=mix(c,tone(mix(vec3(1.,.5,.6),vec3(.45,.3,.5),d)),cov*.25);   /* nur ein Hauch Wolken */
 }else{
  /* das Meer: Himmel gespiegelt, sanfte Wellen, ein Saum Brandung */
  float a=(HZ-uv.y)/FOC,dist=CH/max(a,1e-4);
  vec2 P=vec2(x*dist,dist);
  float wv=noise(P*vec2(.3,1.)+vec2(0.,uT*.4))-.5;
  vec3 rdr=normalize(vec3(x,a+wv*.08/(1.+dist*.02),FOC));
  c=tone(skyCol(rdr))*.6;
  c=mix(c,tone(vec3(.04,.04,.1)),smoothstep(0.,.04,a)*.3);
  /* flache Dünung: Wellenkämme laufen sanft und leicht geschwungen auf den Strand zu */
  float br=fract(dist*.06+uT*.05+.8*noise(vec2(x*dist*.02,1.)));
  c+=vec3(.5,.45,.55)*smoothstep(.06,0.,abs(br-.5))*smoothstep(80.,30.,dist)*smoothstep(18.,28.,dist)*.12;
 }
 for(int k=0;k<3;k++){vec4 l=layer(float(k),x,uv.y);c=mix(c,l.rgb,l.a);}
 /* das Feuer: Lage im Bild aus der Lage in der Welt */
 float s=FOC/FIRE.z;                                 /* Bildhöhen je Meter am Feuer */
 vec2 fb=vec2(FIRE.x*s,HZ+(FIRE.y-CH)*s);           /* Fußpunkt der Flammen */
 vec2 q=vec2(x-fb.x,uv.y-fb.y)/s;                   /* in Metern um das Feuer */
 float amp=.65+.35*uA.w+.12*uA.x;                    /* langsam: uA ist schon geglättet */
 float flick=.85+.15*noise(vec2(uT*3.,1.))+.1*noise(vec2(uT*7.,2.));
 /* Flackern des Lichts auf Sand, Steinen und Holz rund um das Feuer */
 float near=exp(-dot(q*vec2(.9,1.6),q*vec2(.9,1.6))*.5);
 vec4 nl=layer(2.,x,uv.y);
 c=mix(c,c*(.75+.4*flick*amp),near*nl.a);
 if(abs(q.x)<.8&&q.y>-.2&&q.y<1.8){
  /* Flammen wie in der 2D-Vorlage: viele Zungen über die Breite der Scheite, verwirbeltes Rauschen, das nach oben
     ausdünnt; in Metern um den Fußpunkt */
  float ft=uT*1.6;
  vec2 fp=q-vec2(0.,.06);                            /* der Fußpunkt: auf dem Glutbett, knapp unter dem Rand */
  float xm=1.-smoothstep(.08,.34,abs(fp.x));
  float hf=.8*(.55+.4*amp*(.7+.3*noise(vec2(fp.x*4.,ft*.7))))*(.3+.7*xm)*(.85+.15*flick);
  float y=max(fp.y,0.);
  vec2 fq=vec2(fp.x*8.,y*4.2-ft*3.2);
  float n=fbm4(fq+vec2(fbm3(fq*.7+vec2(0.,ft*.5))*1.3,0.)+uSeed);
  float f=clamp((n*1.65-y/hf*1.15+.02)*1.2,0.,1.)*xm*smoothstep(-.01,.03,fp.y);
  vec3 fc=fram(smoothstep(.05,.95,f))*1.25+vec3(1.,.4,.1)*exp(-y/hf*2.)*.12*amp*xm;
  fc=mix(fc,fc*(.6+.8*uC3),.12);
  /* der vordere Rand der Schale verdeckt die Scheite unten: Höhe der Innenkante im Bild an dieser Stelle */
  float zr=1.;
  for(int it=0;it<2;it++){float wx=x*zr/FOC-FIRE.x;zr=FIRE.z-sqrt(max(.54*.54-wx*wx,0.));}
  float rimY=HZ+(FIRE.y+.2-CH)*FOC/zr;
  float vis=smoothstep(rimY-.002,rimY+.002,uv.y);
  /* Scheite: von beiden Seiten über der Mitte aneinander gelehnt */
  float lm=0.;
  for(int k=0;k<4;k++){
   float fk=float(k),sd=fk<1.5?-1.:1.,j=mod(fk,2.);
   vec2 base=vec2(sd*(.2+.12*j),-.02-.015*j),tip=vec2(-sd*(.025+.015*j),.26+.04*j);
   vec2 ab=tip-base,ap=fp-base;float u=clamp(dot(ap,ab)/dot(ab,ab),0.,1.);
   float r=.03-.008*u;vec2 nrm=normalize(vec2(-ab.y,ab.x));float dd=dot(ap-ab*u,nrm);
   float lg=smoothstep(.004,0.,length(ap-ab*u)-r);
   float lit=smoothstep(-r,r,dd*sign(ab.x+.001));
   float cs=clamp(dd/r,-1.,1.),rnd=sqrt(max(0.,1.-cs*cs));      /* rund: in der Mitte heller */
   float an=asin(cs);                                           /* um den Stamm herum */
   float L=length(ab);
   /* Rinde: Furchen längs des Stamms, dazwischen Borkenplatten, dazu Flechten und Astnarben */
   float fur=noise(vec2(u*L*7.+fk*9.,an*5.5));
   float bark=smoothstep(.25,.7,fur)*(.7+.3*noise(vec2(u*L*40.,an*20.)));
   vec3 wood=mix(vec3(.045,.035,.028),vec3(.15,.105,.07),bark);
   wood=mix(wood,vec3(.24,.24,.2),smoothstep(.72,.85,noise(vec2(u*L*3.+fk,an*2.)))*.4);
   /* unten (nahe der Glut) verkohlt: schwarze Schuppen wie Krokodilhaut, in den Fugen glüht es */
   float chr=smoothstep(.3,.85,u)*(.75+.25*noise(vec2(u*L*4.,an*3.+fk)));
   vec2 sc=cells(vec2(u*L*34.,an*4.2)+fk*7.);
   float fuge=1.-smoothstep(.0,.07,sc.y-sc.x);
   vec3 ch=vec3(.025,.022,.02)*(.7+.6*noise(vec2(u*L*90.,an*30.)));
   wood=mix(wood,ch,chr);
   vec3 lc=wood*(.3+.7*lit)*(.55+.45*rnd)*(.8+.3*amp);
   lc+=vec3(1.,.3,.05)*fuge*chr*chr*(.5+.5*noise(vec2(u*L*10.+uT*.3,an*3.)))*1.1*amp;   /* glühende Fugen, atmen langsam */
   lc+=fireCol()*.05*lit*(1.-chr)*amp;                          /* der Schein des Feuers auf der Rinde */
   float la=lg*vis*(1.-.85*smoothstep(.15,.7,f));c=mix(c,tone(lc),la);lm=max(lm,la);
  }
  c=1.-(1.-c)*(1.-clamp(fc*(1.-.9*lm),0.,1.));       /* wie Licht: aufhellen (das Holz davor bleibt dunkel) */
  c+=fireCol()*.1*exp(-length(q*vec2(1.8,1.3)-vec2(0.,.4))*2.)*amp*flick;
 }
 /* Funken: steigen auf, mehr mit den Höhen */
 for(int i=0;i<14;i++){
  float fi=float(i),life=1.6+hash(vec2(fi,1.))*1.4,ph=fract(uT*.35/life+hash(vec2(fi,2.)));
  float on=step(fi,4.+10.*clamp(uA.z*1.2+.2,0.,1.));
  vec2 sp=vec2((hash(vec2(fi,3.)+floor(uT*.35/life+hash(vec2(fi,2.))))-.5)*.25+.15*sin(ph*6.+fi)*ph,.19+ph*(1.2+hash(vec2(fi,4.))));
  float dd=length(q-sp)*s*uRes.y;
  c+=vec3(1.,.6,.25)*on*smoothstep(2.5,.5,dd)*(1.-ph)*1.2;
 }
 gl_FragColor=vec4(finish(c,uv),1.);
}
#endif
