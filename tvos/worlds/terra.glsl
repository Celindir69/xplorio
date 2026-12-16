/* name: Landschaft 3D
   Xplorio Art, nur Apple TV: ein Flug über Bergseen und Wälder im Look eines hochwertigen Spiels.
   GLSL ES 1.0 wie die Welten in web/js/art.js; tvos/tools/artkit.js stellt FS_HEAD davor und übersetzt nach Metal.
   Gelände: Höhenfeld aus Rauschen mit Ableitungen (Erosion: steile Hänge bekommen weniger Detail), per Raymarching.
   Wolken: Volumen zwischen zwei Höhen, Licht zur Sonne, Streuung nach vorn. Wasser: Seen mit Spiegelung des Geländes.
   Look: kräftiger Himmel, helle Kalkfelsen mit Moos, Laubwald mit Tannen, warmes Licht, leichte Pinselstruktur.
   Musik nur leise und langsam: die Sonne wandert mit dem Titel (uProg), der Pegel hebt Licht und Wellen ein wenig,
   das Flugtempo folgt uT (läuft mit der Energie der Musik). uQ = 1: mehr Schritte und Details.

   Drei Durchgänge (PASS), damit das Apple TV es schafft:
   1  Gelände-Kachel: die groben Oktaven des Geländes und die Waldmaske, einmal je 4 m, in eine Textur (uTerr)
      2048 x 2048 = 8 km x 8 km. Sie läuft als Ring mit der Kamera mit: je Bild werden nur die neuen Reihen gerechnet.
      uTz = erste globale Reihe dieses Stapels. Pro Pixel kostet das Gelände danach vier Texturzugriffe statt 7 bis 11 Oktaven.
   2  Wolken in halber Auflösung (uCld), der Hauptdurchgang legt sie nur noch über den Himmel.
   0  das Bild (uTz = älteste gültige Reihe der Kachel).
   uFlip = 1 unter Metal (Texturen zählen von oben), 0 in WebGL. */
uniform float uProg;uniform float uQ;uniform float uWind;
uniform float uTx;uniform float uTz;uniform float uFlip;uniform sampler2D uTerr;uniform sampler2D uCld;
#ifndef PASS
#define PASS 0
#endif

const mat2 M2=mat2(.8,-.6,.6,.8);
const float WL=-6.;                  /* Wasserspiegel */
float gT=0.;bool gW=false;            /* gW: der letzte Punkt lag in einem Baum */
                         /* Entfernung des gerade gezeichneten Punkts: ferne Bäume werden zu Wald */
const float TN=2048.,TS=4.,TX0=-4096.;  /* Kachel: Texel je Seite, Meter je Texel, linker Rand (die Kamera bleibt bei |x| < 300) */
const int KO=5;                      /* so viele Oktaven stehen in der Kachel, die feineren rechnet jedes Pixel selbst */
const float CB=380.,CT=640.;          /* Wolken: Unter- und Obergrenze */
const float HMAX=330.;               /* kein Gipfel ist höher */

/* Rauschen mit Ableitung (Wert -1..1) */
vec3 nd(vec2 x){vec2 i=floor(x),f=fract(x);
 vec2 u=f*f*f*(f*(f*6.-15.)+10.),du=30.*f*f*(f*(f-2.)+1.);
 float a=hash(i),b=hash(i+vec2(1.,0.)),c=hash(i+vec2(0.,1.)),d=hash(i+vec2(1.,1.));
 float k1=b-a,k2=c-a,k4=a-b-c+d;
 return vec3(-1.+2.*(a+k1*u.x+k2*u.y+k4*u.x*u.y),2.*du*vec2(k1+k4*u.y,k2+k4*u.x));}

/* Gelände: Höhenfeld aus Rauschen mit Ableitungen (Erosion: steile Hänge bekommen weniger Detail).
   base(): die groben KO Oktaven und die Waldmaske, so wie sie in der Kachel stehen: (Höhe roh, Ableitung, Wald) */
vec4 base(vec2 x){vec2 p=x*.0032+uSeed*.25;float a=0.,b=1.;vec2 d=vec2(0.),gs=vec2(0.);
 for(int i=0;i<KO;i++){vec3 n=nd(p);d+=n.yz;a+=b*n.x/(1.+dot(d,d));if(i<3)gs+=b*n.yz/(1.+dot(d,d));b*=.5;p=M2*p*2.;}
 return vec4(a,d,smoothstep(.42,.6,noise(x*.005+uSeed.yx))*smoothstep(1.,.6,length(gs)));}
/* aus der Kachel, von Hand bilinear (32-Bit-Texturen filtert nicht jede GPU); außerhalb der Kachel selbst gerechnet */
vec4 tfetch(float i,float j){return texture2D(uTerr,vec2((i+.5)/TN,(mod(j,TN)+.5)/TN));}
vec4 tile(vec2 x){
 vec2 f=vec2((x.x-TX0)/TS-.5,x.y/TS-.5),i=floor(f);f-=i;
 if(i.x<0.||i.x>TN-2.||i.y<uTz||i.y>uTz+TN-2.)return base(x);
 return mix(mix(tfetch(i.x,i.y),tfetch(i.x+1.,i.y),f.x),mix(tfetch(i.x,i.y+1.),tfetch(i.x+1.,i.y+1.),f.x),f.y);}
/* die feineren Oktaven KO..oc-1 weiter, mit der Ableitung aus der Kachel */
float hsc(float a){return 125.*a*(1.+.3*uK.w)+20.;}
float more(vec2 x,vec4 T,int oc){float a=T.x;if(oc<=KO)return hsc(a);
 vec2 d=T.yz,p=x*.0032+uSeed*.25;for(int i=0;i<KO;i++)p=M2*p*2.;
 float b=1./32.;
 for(int i=KO;i<14;i++){if(i>=oc)break;vec3 n=nd(p);d+=n.yz;a+=b*n.x/(1.+dot(d,d));b*=.5;p=M2*p*2.;}
 return hsc(a);}
float terr(vec2 x,int oc){return more(x,tile(x),oc);}

/* Wald: Laubbäume mit runden, buckligen Kronen und Tannen dazwischen, auf Hängen zwischen Ufer und Baumgrenze */
float fmask(float fm,float g){return fm*smoothstep(WL+2.,WL+6.,g)*smoothstep(95.,70.,g);}
float wood(vec2 x,float g,float fm){
 float m=fmask(fm,g);
 if(m<=0.)return 0.;
 vec2 c=x/5.,id=floor(c);float hs=hash(id+11.);
 if(hs>m*1.15)return 0.;
 vec2 o=id+.5+.45*(vec2(hash(id+3.),hash(id+5.))-.5);
 float r=length(c-o)*5.,ty=hash(id+9.),fade=smoothstep(1500.,600.,gT);
 if(ty<.3){                                        /* Tanne */
  float th=8.+6.*hash(id+7.),rad=.28*th,k=1.-r/rad;if(k<=0.)return 0.;
  return th*max(k-fract(k*3.+hs)*.16*k,0.)*fade;}
 float rad=2.6+1.4*hash(id+7.),k=1.-r*r/(rad*rad);if(k<=0.)return 0.;  /* Laubbaum */
 float th=4.+3.*hash(id+13.);
 return (th+rad*sqrt(k)*1.2+1.1*(noise(x*1.1)-.4)*sqrt(k))*smoothstep(0.,.08,k)*fade;}
float hgt(vec2 x,int oc){vec4 T=tile(x);float g=more(x,T,oc);return oc>=6&&gT<1500.?g+wood(x,g,T.w):g;}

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
 float cov=.63-.12*uK.w-.02*uA.w;
 float shape=smoothstep(0.,.18,h)*smoothstep(1.,.45,h);
 return clamp((f-cov)*shape*2.6,0.,1.);}

vec3 sunDir(){float pr=clamp(uProg,0.,1.);
 float el=.05+.32*sin(3.1416*pr),az=-1.2+2.4*pr+uSeed.x*.3;
 return normalize(vec3(cos(az)*cos(el),sin(el),sin(az)*cos(el)));}

vec3 sunCol(vec3 L){vec3 warm=vec3(1.,.55,.28),day=vec3(1.,.93,.82);
 vec3 c=mix(warm,day,smoothstep(.05,.4,L.y));return mix(c,c*(.55+.9*uC3),.3);}

vec3 skyCol(vec3 rd,vec3 L){
 float y=max(rd.y,0.);
 vec3 zen=mix(vec3(.06,.26,.78),uC1*1.2+.05,.25),hor=mix(vec3(.56,.74,.94),mix(uC1,uC3,.5)*1.3+.1,.25);
 float low=1.-smoothstep(.0,.35,L.y);
 hor=mix(hor,vec3(1.,.62,.4),low*.55);zen*=1.-.35*low;
 vec3 c=mix(hor,zen,pow(y,.38));
 float s=max(dot(rd,L),0.);
 c+=sunCol(L)*(.25*pow(s,6.)+.5*pow(s,64.))*(1.+.12*uA.w);
 c+=sunCol(L)*8.*smoothstep(.9994,.9997,s);
 return c;}

vec3 fogCol(vec3 rd,vec3 L){float s=max(dot(rd,L),0.);
 vec3 f=mix(vec3(.52,.68,.88),mix(uC1,uC3,.5)*1.2+.1,.25);
 f=mix(f,vec3(1.,.66,.45),(1.-smoothstep(0.,.35,L.y))*.5);
 return f+sunCol(L)*.45*pow(s,8.);}

/* Strahl gegen das Gelände */
/* Abstand über Gelände und Bäumen an der Stelle t des Strahls */
float above(vec3 ro,vec3 rd,float t,int oc){
 gT=t;vec3 p=ro+t*rd;vec4 T=tile(p.xz);int o=t<500.?oc:(t<1500.?6:KO);float g=more(p.xz,T,o),h=p.y-g;
 gW=false;if(h<16.&&o>=6&&t<1500.){float w=wood(p.xz,g,T.w);h-=w;gW=w>0.;}   /* Bäume nur, wo der Strahl schon tief genug ist */
 return h;}
float march(vec3 ro,vec3 rd,float tmax,int n,int oc){
 float t=.5,tp=0.,hp=-1.;
 if(ro.y>HMAX){if(rd.y>=0.)return -1.;t=max(t,(ro.y-HMAX)/-rd.y);}
 if(rd.y>0.)tmax=min(tmax,(HMAX-ro.y)/rd.y);
 for(int i=0;i<260;i++){if(i>=n)break;
  float h=above(ro,rd,t,oc);
  /* in eine Baumkrone gestoßen (steile Seiten): zwischen dem letzten Punkt darüber und diesem eingrenzen, statt hin und her zu schwingen */
  if(h<0.&&hp>0.&&gW){float a=tp,b=t,ha=hp,hb=h;
   for(int k=0;k<4;k++){float m=a+(b-a)*ha/(ha-hb),hm=above(ro,rd,m,oc);if(hm>0.){a=m;ha=hm;}else{b=m;hb=hm;}}
   return a+(b-a)*ha/(ha-hb);}
  if(abs(h)<.0018*t)return t;if(t>tmax)return -1.;
  tp=t;hp=h;t+=.5*h;}
 return t<tmax?t:-1.;}

float shadow(vec3 ro,vec3 L,int n){float r=1.,t=2.;
 for(int i=0;i<40;i++){if(i>=n)break;vec3 p=ro+t*L;float h=p.y-terr(p.xz,5);
  r=min(r,10.*h/t);t+=clamp(h,3.,60.);if(r<.001||p.y>HMAX)break;}
 return clamp(r,0.,1.);}

vec3 nrm(vec3 p,float t,int oc){float e=.0012*t+.05;gT=t;
 return normalize(vec3(hgt(p.xz-vec2(e,0.),oc)-hgt(p.xz+vec2(e,0.),oc),2.*e,hgt(p.xz-vec2(0.,e),oc)-hgt(p.xz+vec2(0.,e),oc)));}

vec3 shade(vec3 p,vec3 rd,float t,vec3 L,bool cheap){
 int oc=cheap||t>900.?7:(uQ>.5?11:9);
 vec3 n=nrm(p,t,oc);
 /* der Boden so, wie march() ihn an dieser Stelle gesehen hat (sonst gelten Buckel der feinen Oktaven als Baum) */
 vec4 T=tile(p.xz);float g=more(p.xz,T,t<500.?(cheap?6:7):(t<1500.?6:KO));gT=t;
 float wd=wood(p.xz,g,T.w),tree=max(smoothstep(.6,2.,p.y-g),smoothstep(0.,.4,wd));
 float r=noise(p.xz*.08),v=noise(p.xz*.05);
 /* Kalkfels: hell, mit Rissen und Rinnen, Moos auf flacheren Stellen */
 float cr=1.-abs(2.*noise(vec2(p.x+p.z,p.y*3.)*.35)-1.),st=noise(vec2((p.x-p.z)*.25,p.y*.04));
 vec3 rock=mix(vec3(.56,.55,.5),vec3(.8,.78,.72),r)*(.75+.25*noise(p.xz*.6));
 rock*=1.-.45*smoothstep(.82,.97,cr)-.2*smoothstep(.55,.8,st);
 float moss=smoothstep(.45,.75,n.y+.3*noise(p.xz*.12));
 rock=mix(rock,mix(vec3(.3,.42,.1),vec3(.55,.6,.2),noise(p.xz*.3)),moss*.8);
 vec3 grass=mix(vec3(.16,.34,.06),vec3(.4,.54,.12),v);
 grass=mix(grass,grass*(.6+.8*uC2),.15);
 vec3 col=mix(rock,grass,smoothstep(.74,.88,n.y)*smoothstep(110.,70.,p.y));
 /* Wald: nah einzelne Bäume, fern eine dichte grüne Fläche */
 float fm=fmask(T.w,g)*smoothstep(.55,.75,n.y+.2);
 col=mix(col,vec3(.08,.16,.05),fm*.8);
 float hv=hash(floor(p.xz/5.)+2.);
 vec3 leaf=mix(vec3(.07,.19,.04),vec3(.2,.34,.06),hv)*(.55+.8*noise(p.xz*1.9)*noise(p.xz*.7+3.));
 vec3 needle=vec3(.05,.14,.08)*(.8+.4*hv);
 vec3 canopy=mix(leaf,needle,step(hash(floor(p.xz/5.)+9.),.3));
 col=mix(col,canopy*(.6+.5*tree),max(tree,fm*mix(.55,.85,smoothstep(500.,1400.,t))));
 float sn=smoothstep(105.,135.,p.y+25.*noise(p.xz*.03))*smoothstep(.5,.75,n.y)*(1.-tree);
 col=mix(col,vec3(.93,.95,.98),sn);
 col=mix(col,vec3(.62,.57,.46),smoothstep(WL+2.,WL+.4,p.y)*(1.-tree));
 float dif=max(dot(n,L),0.),sh=dif>0.?shadow(p+n*.5,L,cheap?8:(uQ>.5?20:14)):0.;
 float li=smoothstep(.02,.5,dif*sh);
 vec3 shadowC=mix(vec3(.32,.42,.62),uC1+.25,.12),lightC=sunCol(L)*(1.+.06*uA.w);
 float ao=mix(1.,.55+.45*smoothstep(0.,6.,p.y-g),tree);
 vec3 lin=(mix(shadowC*(.6+.4*n.y),lightC*1.9,li)+vec3(.25,.2,.12)*.15*max(dot(n,normalize(vec3(-L.x,0.,-L.z))),0.))*ao;
 col*=lin;
 return col;}

vec3 aerial(vec3 c,vec3 p,vec3 ro,vec3 rd,float t,vec3 L){
 /* Dunst überall, dazu Talnebel, der nach oben dünner wird (entlang des Strahls aufsummiert) */
 float k=.045,yd=abs(rd.y)<1e-4?1e-4:rd.y;
 float hf=.0005/k*exp(-k*(ro.y-WL))*(1.-exp(-k*t*yd))/yd;
 float fa=1.-exp(-t*.00017*(1.+.6*uK.w)-hf);
 return mix(c,fogCol(rd,L),fa);}

vec4 clouds(vec3 ro,vec3 rd,vec3 L,float tmax,bool cheap){
 if(rd.y<=.003)return vec4(0.,0.,0.,1.);
 float t0=(CB-ro.y)/rd.y,t1=min((CT-ro.y)/rd.y,t0+2200.);
 if(t0>tmax)return vec4(0.,0.,0.,1.);
 t1=min(t1,tmax);
 int n=cheap?8:(uQ>.5?32:22);float dt=(t1-t0)/float(n);
 float t=t0+dt*fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
 vec3 acc=vec3(0.);float tr=1.;
 float mu=dot(rd,L),ph=.6*(1.-.64)/pow(1.+.64-1.6*mu,1.5)/12.566+.4/12.566;
 vec3 sc=sunCol(L),amb=mix(vec3(.55,.62,.75),uC1+.25,.2);
 for(int i=0;i<44;i++){if(i>=n)break;
  vec3 p=ro+t*rd;float d=cloud(p,cheap?3:(uQ>.5?5:4));
  if(d>.004){
   float dl=cloud(p+L*45.,3)+(cheap?0.:cloud(p+L*110.,2));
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
 float tT=march(ro,rd,min(tW,4200.),uQ>.5?160:120,7);
 vec3 c;
 if(tT>0.){vec3 p=ro+tT*rd;c=aerial(shade(p,rd,tT,L,false),p,ro,rd,tT,L);}
 else if(tW<4200.){
  vec3 p=ro+tW*rd;
  vec2 w=p.xz*.05+vec2(uT*.25,uT*.15);
  vec3 n=normalize(vec3((noise(w)-.5)*.06+(noise(w*3.1)-.5)*.03*(1.+.4*uA.w),1.,(noise(w+7.3)-.5)*.06+(noise(w*2.9+3.)-.5)*.03*(1.+.4*uA.w)));
  n=normalize(mix(n,vec3(0.,1.,0.),smoothstep(300.,2500.,tW)));
  vec3 r=reflect(rd,n);
  float fr=.02+.98*pow(1.-max(dot(-rd,n),0.),5.);
  float tR=march(p+vec3(0.,.3,0.),r,2400.,uQ>.5?60:40,6);
  vec3 rc=tR>0.?aerial(shade(p+tR*r,r,tR,L,true),p+tR*r,p,r,tR,L):skyCol(r,L);
  if(tR<0.){vec4 cl=clouds(p,r,L,1e9,true);rc=rc*cl.w+cl.rgb;}
  vec3 deep=vec3(.03,.09,.07)+uC0*.05;
  c=mix(deep,rc,.25+.75*fr);
  c+=sunCol(L)*pow(max(dot(r,L),0.),400.)*(1.5+1.*uA.w)*shadow(p+vec3(0.,.5,0.),L,10);
  c=aerial(c,p,ro,rd,tW,L);}
 else c=sky;
 if(tT<0.&&tW>=4200.){vec2 v=gl_FragCoord.xy/uRes;if(uFlip>.5)v.y=1.-v.y;
  vec4 cl=texture2D(uCld,v);c=c*cl.w+cl.rgb;}
 return c;}

/* Kamera: fliegt vorwärts, weicht den Bergen nach oben aus (grobe Form aus vier Oktaven, wie es immer war) */
float t4(vec2 x){vec2 p=x*.0032+uSeed*.25;float a=0.,b=1.;vec2 d=vec2(0.);
 for(int i=0;i<4;i++){vec3 n=nd(p);d+=n.yz;a+=b*n.x/(1.+dot(d,d));b*=.5;p=M2*p*2.;}return hsc(a);}
void camera(out vec3 ro,out vec3 rd){
 float z=uT*16.;
 vec2 cxz=vec2(180.*sin(z*.0016)+90.*sin(z*.0007+1.),z);
 vec2 axz=vec2(180.*sin((z+160.)*.0016)+90.*sin((z+160.)*.0007+1.),z+160.);
 float g=max(max(t4(cxz),t4(mix(cxz,axz,.5))),max(t4(axz),WL));
 float alt=g+34.+12.*sin(uT*.05);
 ro=vec3(cxz.x,alt,cxz.y);
 vec3 ta=vec3(axz.x,alt-12.+8.*sin(uT*.031),axz.y);
 vec3 ww=normalize(ta-ro),uu=normalize(cross(ww,vec3(0.,1.,0.))),vv=cross(uu,ww);
 float roll=.06*sin(z*.0016-1.2);
 vec3 up=cos(roll)*vv+sin(roll)*uu;uu=normalize(cross(ww,up));vv=cross(uu,ww);
 vec2 q=(2.*gl_FragCoord.xy-uRes)/uRes.y;
 rd=normalize(q.x*uu+q.y*vv+1.7*ww);
}

#if PASS==1
/* Gelände-Kachel: Spalte i, Reihe der Textur r -> globale Reihe j ab uTz */
void main(){
 float i=floor(gl_FragCoord.x),r=floor(uFlip>.5?uRes.y-gl_FragCoord.y:gl_FragCoord.y);
 float j=uTz+mod(r-mod(uTz,TN),TN);
 gl_FragColor=base(vec2(TX0+(i+.5)*TS,(j+.5)*TS));
}
#elif PASS==2
/* Wolken in halber Auflösung: Licht und Deckung, der Hauptdurchgang legt sie über den Himmel */
void main(){vec3 ro,rd;camera(ro,rd);
 gl_FragColor=rd.y>.003?clouds(ro,rd,sunDir(),1e9,false):vec4(0.,0.,0.,1.);
}
#else
void main(){
 vec2 uv=gl_FragCoord.xy/uRes;
 vec3 L=sunDir();
 vec3 ro,rd;camera(ro,rd);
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
 c*=.975+.05*br;
 gl_FragColor=vec4(finish(c,uv),1.);
}
#endif
