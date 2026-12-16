/* name: Landschaft 3D
   Xplorio Art, nur Apple TV: ein Flug über Bergseen und Tannenwälder, gemalt statt fotografiert.
   GLSL ES 1.0 wie die Welten in web/js/art.js; tvos/tools/artkit.js stellt FS_HEAD davor und übersetzt nach Metal.
   Gelände: Höhenfeld aus Rauschen mit Ableitungen (Erosion: steile Hänge bekommen weniger Detail), per Raymarching.
   Wolken: Volumen zwischen zwei Höhen, Licht zur Sonne, Streuung nach vorn. Wasser: Seen mit Spiegelung des Geländes.
   Look: klare Farbflächen, warmes Licht und kühle Schatten, Pinselstruktur über dem Bild.
   Musik nur leise und langsam: die Sonne wandert mit dem Titel (uProg), der Pegel hebt Licht und Wellen ein wenig,
   das Flugtempo folgt uT (läuft mit der Energie der Musik). uQ = 1: mehr Schritte und Details. */
uniform float uProg;uniform float uQ;uniform float uWind;

const mat2 M2=mat2(.8,-.6,.6,.8);
const float WL=-6.;                  /* Wasserspiegel */
float gT=0.;                          /* Entfernung des gerade gezeichneten Punkts: ferne Bäume werden zu Wald */
const float CB=380.,CT=640.;          /* Wolken: Unter- und Obergrenze */
const float HMAX=330.;               /* kein Gipfel ist höher */

/* Rauschen mit Ableitung (Wert -1..1) */
vec3 nd(vec2 x){vec2 i=floor(x),f=fract(x);
 vec2 u=f*f*f*(f*(f*6.-15.)+10.),du=30.*f*f*(f*(f-2.)+1.);
 float a=hash(i),b=hash(i+vec2(1.,0.)),c=hash(i+vec2(0.,1.)),d=hash(i+vec2(1.,1.));
 float k1=b-a,k2=c-a,k4=a-b-c+d;
 return vec3(-1.+2.*(a+k1*u.x+k2*u.y+k4*u.x*u.y),2.*du*vec2(k1+k4*u.y,k2+k4*u.x));}

float terr(vec2 x,int oc){vec2 p=x*.0032+uSeed*.25;float a=0.,b=1.;vec2 d=vec2(0.);
 for(int i=0;i<14;i++){if(i>=oc)break;vec3 n=nd(p);d+=n.yz;a+=b*n.x/(1.+dot(d,d));b*=.5;p=M2*p*2.;}
 return 125.*a*(1.+.3*uK.w)+20.;}

/* Tannen: Kegel mit Stufen in einem Raster, nur auf Wiesen zwischen Ufer und Baumgrenze */
float wood(vec2 x,float g){
 float m=smoothstep(.42,.62,noise(x*.006+uSeed.yx))*smoothstep(WL+3.,WL+8.,g)*smoothstep(78.,55.,g);
 if(m<=0.)return 0.;
 vec2 c=x/6.,id=floor(c);float hs=hash(id+11.);
 if(hs>m*1.25)return 0.;
 vec2 o=id+.5+.5*(vec2(hash(id+3.),hash(id+5.))-.5);
 float r=length(c-o)*6.,th=7.+6.*hash(id+7.),rad=.3*th;
 float k=1.-r/rad;if(k<=0.)return 0.;
 float tier=fract(k*3.+hs)*.18;
 return th*max(k-tier*k,0.)*smoothstep(1400.,500.,gT);}
float hgt(vec2 x,int oc){float g=terr(x,oc);return oc>=6?g+wood(x,g):g;}

/* 3D-Rauschen für die Wolken */
float h3(vec3 p){p=fract(p*.1031);p+=dot(p,p.zyx+31.32);return fract((p.x+p.y)*p.z);}
float n3(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
 return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),
            mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z);}

float cloud(vec3 p,int oc){
 float h=(p.y-CB)/(CT-CB);if(h<0.||h>1.)return 0.;
 vec3 q=p*.0021+vec3(uT*.012+uWind*.002,-uT*.004,uT*.005);
 float f=0.,a=.5;
 for(int i=0;i<5;i++){if(i>=oc)break;f+=a*n3(q);q=q*2.03+vec3(.17,.31,.11);a*=.5;}
 float cov=.6-.12*uK.w-.02*uA.w;
 float shape=smoothstep(0.,.18,h)*smoothstep(1.,.45,h);
 return clamp((f-cov)*shape*2.6,0.,1.);}

vec3 sunDir(){float pr=clamp(uProg,0.,1.);
 float el=.05+.32*sin(3.1416*pr),az=-1.2+2.4*pr+uSeed.x*.3;
 return normalize(vec3(cos(az)*cos(el),sin(el),sin(az)*cos(el)));}

vec3 sunCol(vec3 L){vec3 warm=vec3(1.,.55,.28),day=vec3(1.,.93,.82);
 vec3 c=mix(warm,day,smoothstep(.05,.4,L.y));return mix(c,c*(.55+.9*uC3),.3);}

vec3 skyCol(vec3 rd,vec3 L){
 float y=max(rd.y,0.);
 vec3 zen=mix(vec3(.08,.24,.66),uC1*1.2+.05,.25),hor=mix(vec3(.62,.74,.88),mix(uC1,uC3,.5)*1.3+.1,.25);
 float low=1.-smoothstep(.0,.35,L.y);
 hor=mix(hor,vec3(1.,.62,.4),low*.55);zen*=1.-.35*low;
 vec3 c=mix(hor,zen,pow(y,.38));
 float s=max(dot(rd,L),0.);
 c+=sunCol(L)*(.25*pow(s,6.)+.5*pow(s,64.))*(1.+.12*uA.w);
 c+=sunCol(L)*8.*smoothstep(.9994,.9997,s);
 return c;}

vec3 fogCol(vec3 rd,vec3 L){float s=max(dot(rd,L),0.);
 vec3 f=mix(vec3(.55,.66,.82),mix(uC1,uC3,.5)*1.2+.1,.25);
 f=mix(f,vec3(1.,.66,.45),(1.-smoothstep(0.,.35,L.y))*.5);
 return f+sunCol(L)*.45*pow(s,8.);}

/* Strahl gegen das Gelände */
float march(vec3 ro,vec3 rd,float tmax,int n,int oc){
 float t=.5;
 if(ro.y>HMAX){if(rd.y>=0.)return -1.;t=max(t,(ro.y-HMAX)/-rd.y);}
 if(rd.y>0.)tmax=min(tmax,(HMAX-ro.y)/rd.y);
 for(int i=0;i<260;i++){if(i>=n)break;
  gT=t;vec3 p=ro+t*rd;float h=p.y-hgt(p.xz,oc);
  if(abs(h)<.0018*t)return t;if(t>tmax)return -1.;
  t+=.42*h;}
 return t<tmax?t:-1.;}

float shadow(vec3 ro,vec3 L,int n){float r=1.,t=2.;
 for(int i=0;i<40;i++){if(i>=n)break;vec3 p=ro+t*L;float h=p.y-terr(p.xz,5);
  r=min(r,10.*h/t);t+=clamp(h,3.,60.);if(r<.001||p.y>HMAX)break;}
 return clamp(r,0.,1.);}

vec3 nrm(vec3 p,float t,int oc){float e=.0012*t+.05;gT=t;
 return normalize(vec3(hgt(p.xz-vec2(e,0.),oc)-hgt(p.xz+vec2(e,0.),oc),2.*e,hgt(p.xz-vec2(0.,e),oc)-hgt(p.xz+vec2(0.,e),oc)));}

vec3 shade(vec3 p,vec3 rd,float t,vec3 L,bool cheap){
 vec3 n=nrm(p,t,cheap?7:(uQ>.5?13:11));
 float g=terr(p.xz,cheap?6:9);gT=t;float tree=max(smoothstep(.6,2.2,p.y-g),smoothstep(0.,.4,wood(p.xz,g)));
 float r=noise(p.xz*.08),v=noise(p.xz*.05);
 /* gemalt: wenige klare Farben, warmes Licht, kühle Schatten */
 vec3 rock=mix(vec3(.36,.37,.4),vec3(.55,.53,.5),r)*(.85+.15*noise(p.xz*.5));
 vec3 grass=mix(vec3(.22,.36,.08),vec3(.42,.5,.14),v);
 grass=mix(grass,grass*(.6+.8*uC2),.18);
 vec3 col=mix(rock,grass,smoothstep(.7,.84,n.y)*smoothstep(105.,62.,p.y));
 /* Wald: nah einzelne Tannen, fern eine dunkle Fläche */
 float fm=smoothstep(.42,.62,noise(p.xz*.006+uSeed.yx))*smoothstep(WL+3.,WL+8.,g)*smoothstep(78.,55.,g)*smoothstep(.6,.8,n.y+.2);
 col=mix(col,vec3(.07,.11,.05),fm*.85);
 vec3 pine=mix(vec3(.025,.07,.045),vec3(.06,.13,.06),hash(floor(p.xz/6.)+2.))*(.8+.4*tree);
 col=mix(col,pine,max(tree,fm*mix(.6,.9,smoothstep(500.,1300.,t))));
 float sn=smoothstep(50.,92.,p.y+25.*noise(p.xz*.03))*smoothstep(.42,.72,n.y)*(1.-tree);
 col=mix(col,vec3(.93,.95,.98),sn);
 col=mix(col,vec3(.5,.46,.38),smoothstep(WL+2.5,WL+.5,p.y)*(1.-tree));
 float dif=max(dot(n,L),0.),sh=dif>0.?shadow(p+n*.5,L,cheap?12:(uQ>.5?36:24)):0.;
 float li=smoothstep(.05,.55,dif*sh);              /* weicher Übergang statt feiner Abstufung */
 vec3 shadowC=mix(vec3(.3,.4,.62),uC1+.25,.15),lightC=sunCol(L)*(1.+.06*uA.w);
 vec3 lin=mix(shadowC*(.55+.45*n.y),lightC*1.7,li)+vec3(.25,.2,.12)*.15*max(dot(n,normalize(vec3(-L.x,0.,-L.z))),0.);
 col*=lin;
 col+=sn*lightC*.25*pow(max(dot(reflect(rd,n),L),0.),16.)*li;
 return col;}

vec3 aerial(vec3 c,vec3 p,vec3 ro,vec3 rd,float t,vec3 L){
 /* Dunst überall, dazu Talnebel, der nach oben dünner wird (entlang des Strahls aufsummiert) */
 float k=.045,yd=abs(rd.y)<1e-4?1e-4:rd.y;
 float hf=.0009/k*exp(-k*(ro.y-WL))*(1.-exp(-k*t*yd))/yd;
 float fa=1.-exp(-t*.00026*(1.+.6*uK.w)-hf);
 return mix(c,fogCol(rd,L),fa);}

vec4 clouds(vec3 ro,vec3 rd,vec3 L,float tmax){
 if(rd.y<=.003)return vec4(0.,0.,0.,1.);
 float t0=(CB-ro.y)/rd.y,t1=min((CT-ro.y)/rd.y,t0+2200.);
 if(t0>tmax)return vec4(0.,0.,0.,1.);
 t1=min(t1,tmax);
 int n=uQ>.5?44:30;float dt=(t1-t0)/float(n);
 float t=t0+dt*fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
 vec3 acc=vec3(0.);float tr=1.;
 float mu=dot(rd,L),ph=.6*(1.-.64)/pow(1.+.64-1.6*mu,1.5)/12.566+.4/12.566;
 vec3 sc=sunCol(L),amb=mix(vec3(.55,.62,.75),uC1+.25,.2);
 for(int i=0;i<44;i++){if(i>=n)break;
  vec3 p=ro+t*rd;float d=cloud(p,uQ>.5?5:4);
  if(d>.004){
   float dl=cloud(p+L*45.,3)+cloud(p+L*110.,2);
   float hh=(p.y-CB)/(CT-CB);
   vec3 lum=sc*(exp(-dl*2.2)*(1.-exp(-d*4.))*2.)*ph*28.*(1.+.12*uA.w)+amb*(.22+.5*hh);
   float a=1.-exp(-d*dt*.028);
   acc+=tr*a*lum;tr*=1.-a;
   if(tr<.02)break;}
  t+=dt;}
 float far=exp(-t0*.00022);
 return vec4(acc*far,mix(1.,tr,far));}

vec3 render(vec3 ro,vec3 rd,vec3 L){
 vec3 sky=skyCol(rd,L);
 float tW=rd.y<0.?(WL-ro.y)/rd.y:1e9;
 float tT=march(ro,rd,min(tW,4200.),uQ>.5?240:180,uQ>.5?8:7);
 vec3 c;
 if(tT>0.){vec3 p=ro+tT*rd;c=aerial(shade(p,rd,tT,L,false),p,ro,rd,tT,L);}
 else if(tW<4200.){
  vec3 p=ro+tW*rd;
  vec2 w=p.xz*.05+vec2(uT*.25,uT*.15);
  vec3 n=normalize(vec3((noise(w)-.5)*.06+(noise(w*3.1)-.5)*.03*(1.+.4*uA.w),1.,(noise(w+7.3)-.5)*.06+(noise(w*2.9+3.)-.5)*.03*(1.+.4*uA.w)));
  n=normalize(mix(n,vec3(0.,1.,0.),smoothstep(300.,2500.,tW)));
  vec3 r=reflect(rd,n);
  float fr=.02+.98*pow(1.-max(dot(-rd,n),0.),5.);
  float tR=march(p+vec3(0.,.3,0.),r,2400.,uQ>.5?100:70,6);
  vec3 rc=tR>0.?aerial(shade(p+tR*r,r,tR,L,true),p+tR*r,p,r,tR,L):skyCol(r,L);
  if(tR<0.){vec4 cl=clouds(p,r,L,1e9);rc=rc*cl.w+cl.rgb;}
  vec3 deep=vec3(.03,.09,.07)+uC0*.05;
  c=mix(deep,rc,.25+.75*fr);
  c+=sunCol(L)*pow(max(dot(r,L),0.),400.)*(1.5+1.*uA.w)*shadow(p+vec3(0.,.5,0.),L,10);
  c=aerial(c,p,ro,rd,tW,L);}
 else c=sky;
 if(tT<0.&&tW>=4200.){vec4 cl=clouds(ro,rd,L,1e9);c=c*cl.w+cl.rgb;}
 return c;}

void main(){
 vec2 uv=gl_FragCoord.xy/uRes;
 vec3 L=sunDir();
 /* Kamera: fliegt vorwärts, weicht den Bergen nach oben aus */
 float z=uT*16.;
 vec2 cxz=vec2(180.*sin(z*.0016)+90.*sin(z*.0007+1.),z);
 vec2 axz=vec2(180.*sin((z+160.)*.0016)+90.*sin((z+160.)*.0007+1.),z+160.);
 float g=max(max(terr(cxz,4),terr(mix(cxz,axz,.5),4)),max(terr(axz,4),WL));
 float alt=g+30.+10.*sin(uT*.05);
 vec3 ro=vec3(cxz.x,alt,cxz.y);
 vec3 ta=vec3(axz.x,alt-12.+8.*sin(uT*.031),axz.y);
 vec3 ww=normalize(ta-ro),uu=normalize(cross(ww,vec3(0.,1.,0.))),vv=cross(uu,ww);
 float roll=.06*sin(z*.0016-1.2);
 vec3 up=cos(roll)*vv+sin(roll)*uu;uu=normalize(cross(ww,up));vv=cross(uu,ww);
 vec2 q=(2.*gl_FragCoord.xy-uRes)/uRes.y;
 vec3 rd=normalize(q.x*uu+q.y*vv+1.7*ww);
 vec3 c=render(ro,rd,L);
 /* Belichtung und Filmkurve, dann wie alle Welten */
 c*=.82*(1.+.04*uA.w);
 c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14);
 c=pow(clamp(c,0.,1.),vec3(.4545));
 /* Pinselstriche: Struktur im Bild, schräg und leicht wellig, unabhängig von der Auflösung */
 vec2 sp=gl_FragCoord.xy/uRes.y*vec2(1.,1.);
 float an=.5+.8*noise(sp*1.3+uSeed);
 vec2 sd=mat2(cos(an),-sin(an),sin(an),cos(an))*sp;
 float br=noise(sd*vec2(55.,9.))*.6+noise(sd*vec2(140.,22.))*.4;
 c*=.965+.07*br;
 gl_FragColor=vec4(finish(c,uv),1.);
}
