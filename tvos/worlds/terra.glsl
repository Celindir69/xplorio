/* name: Landschaft 3D
   Xplorio Art, nur Apple TV: ein Flug über ein Gebirge mit Seen und echten Wolken.
   GLSL ES 1.0 wie die Welten in web/js/art.js; tvos/tools/artkit.js stellt FS_HEAD davor und übersetzt nach Metal.
   Gelände: Höhenfeld aus Rauschen mit Ableitungen (Erosion: steile Hänge bekommen weniger Detail), per Raymarching.
   Wolken: Volumen zwischen zwei Höhen, Licht zur Sonne, Streuung nach vorn. Wasser: Seen mit Spiegelung des Geländes.
   Musik: die Sonne wandert mit dem Titel (uProg), Bass und Pegel heben Licht und Wolkenränder, Höhen glitzern auf dem Wasser,
   die Flugtempo folgt uT (läuft mit der Energie der Musik). uQ = 1: mehr Schritte und Details. */
uniform float uProg;uniform float uQ;uniform float uWind;

const mat2 M2=mat2(.8,-.6,.6,.8);
const float WL=-22.;                 /* Wasserspiegel */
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
 float cov=.56-.12*uK.w-.03*uA.w;
 float shape=smoothstep(0.,.18,h)*smoothstep(1.,.45,h);
 return clamp((f-cov)*shape*2.6,0.,1.);}

vec3 sunDir(){float pr=clamp(uProg,0.,1.);
 float el=.05+.32*sin(3.1416*pr),az=-1.2+2.4*pr+uSeed.x*.3;
 return normalize(vec3(cos(az)*cos(el),sin(el),sin(az)*cos(el)));}

vec3 sunCol(vec3 L){vec3 warm=vec3(1.,.55,.28),day=vec3(1.,.93,.82);
 vec3 c=mix(warm,day,smoothstep(.05,.4,L.y));return mix(c,c*(.55+.9*uC3),.3);}

vec3 skyCol(vec3 rd,vec3 L){
 float y=max(rd.y,0.);
 vec3 zen=mix(vec3(.1,.26,.6),uC1*1.2+.05,.25),hor=mix(vec3(.58,.68,.8),mix(uC1,uC3,.5)*1.3+.1,.25);
 float low=1.-smoothstep(.0,.35,L.y);
 hor=mix(hor,vec3(1.,.62,.4),low*.55);zen*=1.-.35*low;
 vec3 c=mix(hor,zen,pow(y,.38));
 float s=max(dot(rd,L),0.);
 c+=sunCol(L)*(.25*pow(s,6.)+.5*pow(s,64.))*(1.+.5*uA.w);
 c+=sunCol(L)*8.*smoothstep(.9994,.9997,s);
 return c;}

vec3 fogCol(vec3 rd,vec3 L){float s=max(dot(rd,L),0.);
 vec3 f=mix(vec3(.5,.6,.74),mix(uC1,uC3,.5)*1.2+.1,.25);
 f=mix(f,vec3(1.,.66,.45),(1.-smoothstep(0.,.35,L.y))*.5);
 return f+sunCol(L)*.45*pow(s,8.);}

/* Strahl gegen das Gelände */
float march(vec3 ro,vec3 rd,float tmax,int n,int oc){
 float t=.5;
 if(ro.y>HMAX){if(rd.y>=0.)return -1.;t=max(t,(ro.y-HMAX)/-rd.y);}
 if(rd.y>0.)tmax=min(tmax,(HMAX-ro.y)/rd.y);
 for(int i=0;i<260;i++){if(i>=n)break;
  vec3 p=ro+t*rd;float h=p.y-terr(p.xz,oc);
  if(abs(h)<.0018*t)return t;if(t>tmax)return -1.;
  t+=.42*h;}
 return t<tmax?t:-1.;}

float shadow(vec3 ro,vec3 L,int n){float r=1.,t=2.;
 for(int i=0;i<40;i++){if(i>=n)break;vec3 p=ro+t*L;float h=p.y-terr(p.xz,5);
  r=min(r,10.*h/t);t+=clamp(h,3.,60.);if(r<.001||p.y>HMAX)break;}
 return clamp(r,0.,1.);}

vec3 nrm(vec3 p,float t,int oc){float e=.0012*t+.05;
 return normalize(vec3(terr(p.xz-vec2(e,0.),oc)-terr(p.xz+vec2(e,0.),oc),2.*e,terr(p.xz-vec2(0.,e),oc)-terr(p.xz+vec2(0.,e),oc)));}

vec3 shade(vec3 p,vec3 rd,float t,vec3 L,bool cheap){
 vec3 n=nrm(p,t,cheap?7:(uQ>.5?13:11));
 float r=noise(p.xz*.08);
 /* Gestein, Wiese, Schnee, Ufer */
 vec3 rock=mix(vec3(.15,.12,.1),vec3(.33,.29,.25),r)*(.8+.2*noise(p.xz*.6));
 vec3 grass=mix(vec3(.08,.13,.04),vec3(.2,.22,.08),noise(p.xz*.05));
 grass=mix(grass,grass*(.5+uC2),.25);
 vec3 col=mix(rock,grass,smoothstep(.72,.86,n.y)*smoothstep(110.,60.,p.y));
 float sn=smoothstep(55.,100.,p.y+25.*noise(p.xz*.03))*smoothstep(.45,.75,n.y);
 col=mix(col,vec3(.85,.88,.92),sn);
 col=mix(col,vec3(.16,.14,.11),smoothstep(WL+3.,WL+.5,p.y));
 float dif=max(dot(n,L),0.),sh=dif>0.?shadow(p+n*.5,L,cheap?12:(uQ>.5?36:24)):0.;
 float amb=.5+.5*n.y,bou=max(dot(n,normalize(vec3(-L.x,0.,-L.z))),0.)*(1.-n.y*.5);
 vec3 lin=sunCol(L)*2.3*dif*sh*(1.+.25*uA.x)
   +mix(vec3(.35,.45,.6),uC1+.2,.2)*.42*amb
   +vec3(.3,.22,.15)*.18*bou;
 col*=lin;
 col+=sn*sunCol(L)*.35*pow(max(dot(reflect(rd,n),L),0.),24.)*sh;
 return col;}

vec3 aerial(vec3 c,vec3 p,vec3 ro,vec3 rd,float t,vec3 L){
 /* Dunst überall, dazu Talnebel, der nach oben dünner wird (entlang des Strahls aufsummiert) */
 float k=.045,yd=abs(rd.y)<1e-4?1e-4:rd.y;
 float hf=.0018/k*exp(-k*(ro.y-WL))*(1.-exp(-k*t*yd))/yd;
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
   vec3 lum=sc*(exp(-dl*2.2)*(1.-exp(-d*4.))*2.)*ph*28.*(1.+.6*uA.x)+amb*(.22+.5*hh);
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
  vec2 w=p.xz*.06+vec2(uT*.5,uT*.3);
  vec3 n=normalize(vec3((noise(w)-.5)*.12+(noise(w*3.1)-.5)*.05*(1.+uA.z),1.,(noise(w+7.3)-.5)*.12+(noise(w*2.9+3.)-.5)*.05*(1.+uA.z)));
  n=normalize(mix(n,vec3(0.,1.,0.),smoothstep(300.,2500.,tW)));
  vec3 r=reflect(rd,n);
  float fr=.02+.98*pow(1.-max(dot(-rd,n),0.),5.);
  float tR=march(p+vec3(0.,.3,0.),r,2400.,uQ>.5?100:70,6);
  vec3 rc=tR>0.?aerial(shade(p+tR*r,r,tR,L,true),p+tR*r,p,r,tR,L):skyCol(r,L);
  if(tR<0.){vec4 cl=clouds(p,r,L,1e9);rc=rc*cl.w+cl.rgb;}
  vec3 deep=vec3(.015,.035,.045)+uC0*.06;
  c=mix(deep,rc,fr);
  c+=sunCol(L)*pow(max(dot(r,L),0.),400.)*(4.+6.*uA.z)*shadow(p+vec3(0.,.5,0.),L,10);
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
 float alt=g+38.+18.*sin(uT*.05);
 vec3 ro=vec3(cxz.x,alt,cxz.y);
 vec3 ta=vec3(axz.x,alt-22.+10.*sin(uT*.031),axz.y);
 vec3 ww=normalize(ta-ro),uu=normalize(cross(ww,vec3(0.,1.,0.))),vv=cross(uu,ww);
 float roll=.06*sin(z*.0016-1.2);
 vec3 up=cos(roll)*vv+sin(roll)*uu;uu=normalize(cross(ww,up));vv=cross(uu,ww);
 vec2 q=(2.*gl_FragCoord.xy-uRes)/uRes.y;
 vec3 rd=normalize(q.x*uu+q.y*vv+1.7*ww);
 vec3 c=render(ro,rd,L);
 /* Belichtung und Filmkurve, dann wie alle Welten */
 c*=1.+.15*uA.w;
 c=(c*(2.51*c+.03))/(c*(2.43*c+.59)+.14);
 c=pow(clamp(c,0.,1.),vec3(.4545));
 gl_FragColor=vec4(finish(c,uv),1.);
}
