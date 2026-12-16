/* name: Lagerfeuer 3D
   Xplorio Art, nur Apple TV: die Landschaft „Lagerfeuer“ im Look eines hochwertigen Spiels. Ein Feuer am Strand in
   der Abenddämmerung, ganz nah: Scheite als Pyramide in einem Ring aus Steinen, Glut darunter, das Licht flackert auf
   Sand und Steinen. Dahinter das Meer, eine Landzunge mit Felsen und ferne Hügel unter einem Himmel von Violett bis Rosa.

   Aufbau wie gebirge.glsl (dort ausführlich): PASS 1 rechnet drei Ebenen (Hügel, Landzunge, Strand mit Feuerstelle)
   einmal in eine Textur (uTerr), PASS 0 setzt Himmel, Meer, Flammen, Funken und das Flackern live darüber zusammen.
   uFlip = 1 unter Metal, 0 in WebGL.
   order: 5 (Reihenfolge in der Reihe der Welten, wie die Szenen der Web-Version)
   Die Zeile darunter liest artkit.js, sie muss zu SPEED, FOC und layD() passen (speed=0: die Kamera steht):
   ring: speed=0 foc=0.9 depth=5000,400,3.4
   Musik: die Flammen wachsen langsam mit dem Pegel (kein Blitzen), die Höhen lassen Funken steigen, der Bass lässt
   die Glut atmen, mit dem Titel wird es dunkler (uProg). */
uniform float uProg;uniform float uQ;uniform float uWind;
uniform float uTx;uniform float uTz;uniform float uFlip;uniform sampler2D uTerr;
#ifndef PASS
#define PASS 0
#endif

const float CH=1.15;                 /* Augenhöhe über dem Meer (m): man sitzt am Feuer */
const float FOC=.9;
const float HZ=.53;
const float WL=0.;
const vec3 FIRE=vec3(0.,.5,3.4);     /* Mitte der Feuerstelle (Boden) */
const mat2 M2=mat2(.8,-.6,.6,.8);

float layD(float k){return k<.5?5000.:(k<1.5?400.:3.4);}
float layA(float k){return k<.5?1500.:(k<1.5?80.:1.2);}
float layB(float k){return k<.5?30000.:(k<1.5?1500.:80.);}

float duskK(){return smoothstep(0.,1.,clamp(uProg,0.,1.));}
vec3 skyCol(vec3 rd){
 float y=max(rd.y,0.),d=duskK();
 vec3 top=mix(mix(vec3(.2,.22,.6),uC0+.08,.2),vec3(.05,.06,.2),d);
 vec3 mid=mix(mix(vec3(.6,.46,.82),uC1,.15),vec3(.3,.2,.45),d);
 vec3 hor=mix(mix(vec3(1.,.6,.66),uC3,.15),vec3(.75,.38,.45),d);
 vec3 c=mix(hor,mid,smoothstep(0.,.2,y));return mix(c,top,smoothstep(.12,.7,y))*.7;}   /* gedämpft: Liedtexte lesbar */
vec3 ambCol(){return mix(vec3(.4,.36,.55),vec3(.15,.13,.27),duskK());}    /* Licht des Himmels in der Dämmerung */
vec3 fireCol(){return mix(vec3(1.,.5,.18),uC3*1.3+.1,.12);}

vec3 nd(vec2 x){vec2 i=floor(x),f=fract(x);
 vec2 u=f*f*f*(f*(f*6.-15.)+10.),du=30.*f*f*(f*(f-2.)+1.);
 float a=hash(i),b=hash(i+vec2(1.,0.)),c=hash(i+vec2(0.,1.)),d=hash(i+vec2(1.,1.));
 float k1=b-a,k2=c-a,k4=a-b-c+d;
 return vec3(-1.+2.*(a+k1*u.x+k2*u.y+k4*u.x*u.y),2.*du*vec2(k1+k4*u.y,k2+k4*u.x));}

#if PASS==1
float gL=0.;
float ero(vec2 p,int oc){float a=0.,b=1.;vec2 d=vec2(0.);
 for(int i=0;i<8;i++){if(i>=oc)break;vec3 n=nd(p);d+=n.yz;a+=b*n.x/(1.+.4*dot(d,d));b*=.5;p=M2*p*2.;}
 return a;}
/* die Feuerstelle: Steine im Ring, Scheite als Pyramide; mat: 0 Sand 1 Stein 2 Holz 3 Glut */
float mat=0.;
float pit(vec2 x,float g){
 vec2 q=x-FIRE.xz;float r=length(q),an=atan(q.y,q.x);
 float h=g;mat=0.;
 if(r>1.25)return h;
 /* Steine: zwölf runde Brocken im Ring */
 float sa=6.2832/12.,si=floor(an/sa+.5),sc=si*sa;
 vec2 sp=vec2(cos(sc),sin(sc))*(.92+.05*(hash(vec2(si,1.))-.5));
 float sr=.12+.08*hash(vec2(si,2.));
 vec2 dq=(q-sp)*vec2(1.,1.15);float sd=length(dq)/sr;
 if(sd<1.){float sh=g+(.1+.1*hash(vec2(si,3.)))*pow(1.-sd*sd,.6)+.02*noise(x*25.+si);if(sh>h){h=sh;mat=1.;}}
 /* in der Mulde Asche und Glut */
 if(r<.8){float bh=g-.06+.04*noise(x*12.);if(r<.75&&bh>=h-.001){h=bh;mat=3.;}}
 /* Scheite: sechs, an die Mitte gelehnt */
 for(int i=0;i<6;i++){
  float a=float(i)*1.047+.3+.2*hash(vec2(float(i),5.));
  vec2 dir=vec2(cos(a),sin(a));
  float along=dot(q,dir),across=abs(dot(q,vec2(-dir.y,dir.x)));
  float len=.72+.08*hash(vec2(float(i),6.));
  if(along>0.&&along<len&&across<.045){
   float lh=g-.02+(1.-along/len)*(.95+.1*hash(vec2(float(i),7.)))+sqrt(max(0.,.045*.045-across*across))*1.2;
   if(lh>h){h=lh;mat=2.;}}
 }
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
 for(int i=0;i<180;i++){if(i>=n)break;
  vec3 p=ro+t*rd;float h=p.y-max(hgt(p.xz,oc),WL);
  if(h<0.&&hp>0.){float a=tp,b=t,ha=hp,hb=h;
   for(int k=0;k<5;k++){float m=a+(b-a)*ha/(ha-hb);vec3 q=ro+m*rd;float hm=q.y-max(hgt(q.xz,oc),WL);if(hm>0.){a=m;ha=hm;}else{b=m;hb=hm;}}
   return a+(b-a)*ha/(ha-hb);}
  if(h<.001*t)return t;if(t>t1)return -1.;
  float st=max(.5*h,.002*t);
  if(gL>1.5&&length(p.xz-FIRE.xz)<1.4)st=min(st,.03);   /* an der Feuerstelle fein: die Scheite sind schmal */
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
  vec3 col=gL<.5?mix(vec3(.12,.1,.16),vec3(.2,.16,.22),noise(p.xz*.01)):mix(vec3(.16,.13,.14),vec3(.3,.24,.22),noise(p.xz*.3));
  col=mix(col,vec3(.08,.12,.08),smoothstep(.6,.9,n.y)*.5);
  return col*amb*1.1;}
 /* Strand und Feuerstelle: Licht des Himmels und des Feuers (ohne Flackern, das kommt im Bild dazu) */
 vec3 fp=FIRE+vec3(0.,.45,0.);vec3 lv=fp-p;float ld=length(lv);
 float fl=max(dot(n,lv/ld),0.)*3.5/(.2+ld*ld);
 vec3 col;
 if(m0<.5){
  col=mix(vec3(.78,.64,.5),uC2+.3,.1)*(.88+.12*noise(p.xz*18.))*(.95+.05*noise(p.xz*60.));
  col=mix(col,vec3(.42,.36,.33),smoothstep(14.,22.,p.z));      /* nasser Sand zum Wasser hin */
 }else if(m0<1.5){
  col=mix(vec3(.3,.28,.27),vec3(.45,.42,.38),noise(p.xz*9.))*(.7+.3*noise(p.xz*40.));
  col*=mix(1.,.45,smoothstep(.85,.75,length(p.xz-FIRE.xz)));     /* innen verrußt */
 }else if(m0<2.5){
  float grain=noise(vec2(p.y*40.,atan(p.z-FIRE.z,p.x-FIRE.x)*30.));
  col=mix(vec3(.16,.1,.06),vec3(.32,.22,.14),grain);
  float char=smoothstep(.75,.3,p.y-FIRE.y);                      /* unten verkohlt und glühend */
  col=mix(col,vec3(.04,.03,.03),char);
  col+=vec3(1.,.35,.08)*char*smoothstep(.55,.8,noise(p.xz*25.+p.y*20.))*1.6;
 }else{
  col=vec3(.08,.07,.07)*(.6+.4*noise(p.xz*20.));
  col+=vec3(1.,.4,.1)*smoothstep(.45,.75,noise(p.xz*14.))*2.2*smoothstep(.75,.3,length(p.xz-FIRE.xz));
 }
 return col*(amb*.7+fireCol()*fl)+(m0>2.5||m0>1.5?vec3(0.):vec3(0.));}

void main(){
 float W=uRes.x,H=uRes.y/3.;
 float i=floor(gl_FragCoord.x),r=floor(uFlip>.5?uRes.y-gl_FragCoord.y:gl_FragCoord.y);
 gL=floor(r/H);
 float rr=r-gL*H;
 float j=uTz+mod(i-mod(uTz,W),W);
 float D=layD(gL);
 vec3 ro=vec3((j+.5)*D/(FOC*H),CH,0.);
 vec3 rd=normalize(vec3(0.,((rr+.5)/H-HZ)/FOC,1.));
 float t0=layA(gL)/rd.z,t1=layB(gL)/rd.z;
 if(ro.y+t0*rd.y<WL&&gL<1.5){gl_FragColor=vec4(0.);return;}
 float t=march(ro,rd,t0,t1,gL<.5?90:(gL<1.5?110:180),6);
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
  c=mix(c,tone(mix(vec3(1.,.55,.62),vec3(.45,.3,.5),d)),cov*.6);
 }else{
  /* das Meer: Himmel gespiegelt, sanfte Wellen, ein Saum Brandung */
  float a=(HZ-uv.y)/FOC,dist=CH/max(a,1e-4);
  vec2 P=vec2(x*dist,dist);
  float wv=noise(P*vec2(.3,1.)+vec2(0.,uT*.4))-.5;
  vec3 rdr=normalize(vec3(x,a+wv*.08/(1.+dist*.02),FOC));
  c=tone(skyCol(rdr))*.6;
  c=mix(c,tone(vec3(.04,.04,.1)),smoothstep(0.,.04,a)*.6);
  float br=fract(dist*.06-uT*.05);
  c+=vec3(.5,.45,.55)*smoothstep(.04,0.,abs(br-.5))*smoothstep(80.,25.,dist)*.25;
 }
 for(int k=0;k<3;k++){vec4 l=layer(float(k),x,uv.y);c=mix(c,l.rgb,l.a);}
 /* das Feuer: Lage im Bild aus der Lage in der Welt */
 float s=FOC/FIRE.z;                                 /* Bildhöhen je Meter am Feuer */
 vec2 fb=vec2(FIRE.x*s,HZ+(FIRE.y-CH)*s);           /* Fußpunkt der Flammen */
 vec2 q=vec2(x-fb.x,uv.y-fb.y)/s;                   /* in Metern um das Feuer */
 float amp=.65+.35*uA.w+.12*uA.x;                    /* langsam: uA ist schon geglättet */
 float flick=.85+.15*noise(vec2(uT*3.,1.))+.1*noise(vec2(uT*7.,2.));
 /* Flackern des Lichts auf Sand, Steinen und Holz rund um das Feuer */
 float near=exp(-dot(q*vec2(.5,1.2),q*vec2(.5,1.2))*.35);
 vec4 nl=layer(2.,x,uv.y);
 c=mix(c,c*(.75+.4*flick*amp),near*nl.a);
 if(abs(q.x)<1.4&&q.y>-.4&&q.y<3.2){
  float ft=uT*1.6;
  vec2 fq=q;
  fq.x+=.08*sin(fq.y*3.-ft*1.3)*fq.y;               /* die Flammen wiegen sich */
  float n1=fbm4(vec2(fq.x*3.,fq.y*2.2-ft*1.7)+uSeed);
  float n2=fbm4(vec2(fq.x*6.,fq.y*4.5-ft*2.6)+uSeed.yx);
  float hgtF=(1.05+.55*amp)*(.8+.2*flick);
  float w=.42*pow(1.-smoothstep(0.,hgtF,fq.y),.8)*(.75+.25*smoothstep(-.3,.15,fq.y));
  float body=1.-abs(fq.x)/max(w,.001);
  float tongues=(fbm4(vec2(fq.x*9.,fq.y*2.-ft*2.2)+3.)-.5)*1.6*smoothstep(.1,.6,fq.y/hgtF);
  float fl=clamp(body*1.4+(n1-.5)*1.6+(n2-.5)*.8+tongues-fq.y/hgtF*.5,0.,1.);
  fl*=smoothstep(-.35,-.05,fq.y);
  vec3 fc=fram(fl)*(1.3+.5*amp);
  fc=mix(fc,fc*(.6+.8*uC3),.15);
  c=1.-(1.-c)*(1.-clamp(fc,0.,1.));                  /* wie Licht: aufhellen */
  /* Hitzeschein um die Flammen */
  c+=fireCol()*.12*exp(-length(q*vec2(.9,.6)-vec2(0.,.5))*2.)*amp*flick;
 }
 /* Funken: steigen auf, mehr mit den Höhen */
 for(int i=0;i<14;i++){
  float fi=float(i),life=1.6+hash(vec2(fi,1.))*1.4,ph=fract(uT*.35/life+hash(vec2(fi,2.)));
  float on=step(fi,4.+10.*clamp(uA.z*1.2+.2,0.,1.));
  vec2 sp=vec2((hash(vec2(fi,3.)+floor(uT*.35/life+hash(vec2(fi,2.))))-.5)*.5+.25*sin(ph*6.+fi)*ph,.2+ph*(2.2+hash(vec2(fi,4.))));
  float dd=length(q-sp)*s*uRes.y;
  c+=vec3(1.,.6,.25)*on*smoothstep(2.5,.5,dd)*(1.-ph)*1.2;
 }
 gl_FragColor=vec4(finish(c,uv),1.);
}
#endif
