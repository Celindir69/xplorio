/* name: Nordlicht 3D
   Xplorio Art, nur Apple TV: das Nordlicht wie in der 2D-Welt „Nordlicht“, aber als echter Raum. Die Kamera steht am
   Ufer eines stillen Sees in einer klaren Winternacht: drüben ein Saum aus Nadelwald, dahinter flache Hügel, links vorn
   große Steine am Ufer. Am Himmel hängen die Vorhänge des Polarlichts in 100 bis 300 km Höhe: unten scharf und grün,
   nach oben in feinen Strahlen ausdünnend und rötlich-violett, gefaltet wie ein Band, das langsam weht. Der See
   spiegelt alles.

   Aufbau wie strand.glsl: die Kamera steht (speed=0), PASS 1 rechnet drei Ebenen (Hügel, Waldufer, Steine vorn) einmal
   in eine Textur (uTerr); PASS 0 setzt Himmel, Sterne, Polarlicht und See live darüber zusammen. Das Polarlicht wird
   als Volumen gerechnet: der Strahl geht durch die Schicht in 90 bis 320 km Höhe und sammelt das Leuchten der
   Vorhänge ein. uFlip = 1 unter Metal, 0 in WebGL.
   Maße aus der 2D-Szene: Horizont auf 34 % der Bildhöhe, das Band des Lichts zwischen 50 und 80 %, das Ufer drüben
   als dunkler Saum knapp über dem Horizont, links vorn die Steine bis zur Bildmitte.
   order: 6 (nach den Landschaften)
   Die Zeile darunter liest artkit.js, sie muss zu SPEED, FOC und layD() passen (speed=0: die Kamera steht):
   ring: speed=0 foc=0.9 depth=4000,700,40
   Musik nur leise und langsam: der Pegel macht das Licht heller, die Mitten lassen die Vorhänge schneller wehen
   (über uT), der Bass kräuselt den See, die Höhen lassen die Sterne funkeln. Farben: natürliches Grün und Violett,
   halb zu einer der vier Stimmungen der 2D-Welt hin (uAu). */
uniform float uProg;uniform float uQ;uniform float uWind;
uniform float uTx;uniform float uTz;uniform float uFlip;uniform sampler2D uTerr;uniform vec3 uAu[3];
#ifndef PASS
#define PASS 0
#endif

const float CH=1.6;                  /* Augenhöhe über dem See (m) */
const float FOC=.9;
const float HZ=.34;
const float SPEED=0.;
const float WL=0.;
const mat2 M2=mat2(.8,-.6,.6,.8);

float layD(float k){return k<.5?4000.:(k<1.5?700.:40.);}
float layA(float k){return k<.5?1800.:(k<1.5?200.:2.);}
float layB(float k){return k<.5?20000.:(k<1.5?1800.:200.);}

/* die Farben des Lichts: unten Grün (Sauerstoff, 557 nm), oben Rot und Violett; halb zur Stimmung des Albums hin */
/* die Farben des Lichts: natürlich, zu einem Drittel zur Stimmung der 2D-Welt hin (uAu) und deutlich zur Farbe des
   Covers (uC2 unten, uC3 oben, auf volle Leuchtkraft gebracht; graue Cover ändern wenig) */
vec3 vivid(vec3 c){float mx=max(max(c.r,c.g),max(c.b,.04)),mn=min(min(c.r,c.g),c.b);
 return vec3(c/mx)*smoothstep(.04,.3,(mx-mn)/mx);}
vec3 auLo(){vec3 n=mix(vec3(.15,1.,.42),uAu[0],.3),v=vivid(uC2);float k=.5*max(max(v.r,v.g),v.b);return mix(n,v,k);}
vec3 auHi(){vec3 n=mix(vec3(.75,.2,.55),uAu[1],.3),v=vivid(uC3);float k=.5*max(max(v.r,v.g),v.b);return mix(n,v,k);}
/* das Licht, das vom Polarlicht auf Wald, Steine und See fällt */
vec3 auAmb(){return auLo()*.05*(.7+.5*uA.w);}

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
/* Fichten: schmale Kegel mit Astetagen, zwei versetzte Raster, damit der Wald nicht wie gepflanzt aussieht */
float spruce(vec2 x,float S,float H0){
 float h=0.;
 for(int g=0;g<2;g++){
  vec2 o=g==0?vec2(0.):vec2(.5*S,.37*S);
  vec2 id=floor((x+o)/S),c=(id+.5+.3*(vec2(hash(id+3.),hash(id+7.))-.5))*S-o;
  float r=hash(id+float(g)*11.);
  if(r<.15)continue;                                 /* hier und da eine Lücke */
  float Ht=H0*(.6+.6*hash(id+5.+float(g)));
  float d=length(x-c);
  float hh=Ht-d*3.6;                                 /* schlanker Kegel */
  hh-=Ht*.06*fract((Ht-hh)/Ht*7.)*step(.1,hh);      /* Astetagen: der Umriss wird gezackt */
  h=max(h,hh);
 }
 return h;}
float terr(vec2 x,int oc){
 float z=x.y;
 if(gL<.5){        /* ferne Hügel, flach und bewaldet */
  float pr=smoothstep(2200.,4000.,z);
  return -4.+pr*(30.+90.*(.5+.5*ero(x*.0005+uSeed,oc)));}
 if(gL<1.5){       /* das Ufer drüben: Nadelwald, in der Mitte eine Bucht, die weiter hinten liegt */
  float zs=380.+120.*noise(vec2(x.x*.004,1.))+900.*exp(-pow((x.x-120.-80.*sin(uSeed.x*3.))/260.,2.));
  return -2.+smoothstep(zs,zs+40.,z)*(3.+6.*(.5+.5*ero(x*.006+uSeed.yx,oc)));}
 /* links vorn: das eigene Ufer mit großen, runden Steinen im flachen Wasser */
 float sx=-.62*z-1.5+2.*noise(vec2(z*.15,3.));      /* Uferlinie, nach links aus dem Bild */
 float g=-.6+smoothstep(sx+2.,sx-3.,x.x)*(.9+.4*noise(x*.4));
 for(int g2=0;g2<2;g2++){
  float S=g2==0?6.:4.;
  float of=float(g2)*.5;
  vec2 id=floor(x/S+of),c=(id+.5-of+.15*(vec2(hash(id+1.),hash(id+2.))-.5))*S;
  float r=(.5+.5*hash(id+4.))*S*.3;                  /* ganz in der Zelle: sonst schneidet die Zellgrenze den Stein ab */
  float on=step(hash(id+6.),.55)*smoothstep(sx+6.,sx-1.,c.x)*step(4.,c.y);
  float d=length((x-c)*vec2(1.,1.15))/r;
  float b=r*.75*sqrt(max(0.,1.-d*d))+.1*noise(x*3.)*step(d,1.);
  g=max(g,-.3+b*on*step(d,1.)+(on>0.?0.:-9.));
 }
 return g;}
float trees(vec2 x,float g){
 if(gL>1.5||g<.6)return 0.;
 if(gL<.5)return smoothstep(2.,8.,g)*14.*(.6+.4*noise(x*.08));      /* in der Ferne nur noch ein Saum */
 return spruce(x,5.,28.)*smoothstep(.6,2.,g);}
float hgt(vec2 x,int oc){float g=terr(x,oc);return g+trees(x,g);}

float march(vec3 ro,vec3 rd,float t0,float t1,int n,int oc){
 float t=t0,tp=0.,hp=-1.;
 for(int i=0;i<140;i++){if(i>=n)break;
  vec3 p=ro+t*rd;float h=p.y-max(hgt(p.xz,oc),WL);
  if(h<0.&&hp>0.){float a=tp,b=t,ha=hp,hb=h;
   for(int k=0;k<4;k++){float m=a+(b-a)*ha/(ha-hb);vec3 q=ro+m*rd;float hm=q.y-max(hgt(q.xz,oc),WL);if(hm>0.){a=m;ha=hm;}else{b=m;hb=hm;}}
   return a+(b-a)*ha/(ha-hb);}
  if(h<.001*t)return t;if(t>t1)return -1.;
  tp=t;hp=h;
  float st=max(.5*h,(gL<1.5?.02:.01)*t);
  if(gL>.5&&gL<1.5&&h<40.&&terr(p.xz,2)>0.)st=min(st,2.5);   /* über dem Wald fein: die Fichten sind schmal; über dem See weit */
  t+=st;}
 return -1.;}

vec3 shade(vec3 p,vec3 rd,float t){
 int oc=6;
 if(p.y<=WL+.001*t+.03)return vec3(-1.);
 float e=gL>1.5?.03:.002*t+.05;
 vec3 n=normalize(vec3(hgt(p.xz-vec2(e,0.),oc)-hgt(p.xz+vec2(e,0.),oc),2.*e,hgt(p.xz-vec2(0.,e),oc)-hgt(p.xz+vec2(0.,e),oc)));
 float g=terr(p.xz,oc),tr=smoothstep(.3,1.5,p.y-g);
 vec3 col;
 if(gL>1.5)col=mix(vec3(.03,.03,.035),vec3(.06,.06,.065),noise(p.xz*2.))*(.8+.4*noise(p.xz*9.));   /* Stein */
 else col=mix(vec3(.03,.04,.045),vec3(.015,.03,.025),tr);                                           /* Ufer, Wald */
 /* Licht von oben: das Polarlicht und der Himmel; die Oberseiten der Steine und die Spitzen der Bäume glänzen grün */
 vec3 li=auAmb()*(.3+1.2*max(n.y,0.))+vec3(.01,.012,.025);
 col*=li*2.5;
 col+=auLo()*.012*pow(max(n.y,0.),6.)*(gL>1.5?1.:.3);
 return col;}

void main(){
 float W=uRes.x,H=uRes.y/3.;
 float i=floor(gl_FragCoord.x),r=floor(uFlip>.5?uRes.y-gl_FragCoord.y:gl_FragCoord.y);
 gL=floor(r/H);
 float rr=r-gL*H;
 float j=uTz+mod(i-mod(uTz,W),W);
 vec3 ro=vec3(0.,CH,0.);
 vec3 rd=normalize(vec3((j+.5)/H,(rr+.5)/H-HZ,FOC));
 float t0=layA(gL)/rd.z,t1=layB(gL)/rd.z;
 if(ro.y+t0*rd.y<WL){gl_FragColor=vec4(0.);return;}
 float t=march(ro,rd,t0,t1,gL<.5?90:(gL<1.5?140:110),6);
 if(t<0.){gl_FragColor=vec4(0.);return;}
 vec3 p=ro+t*rd;
 vec3 c=shade(p,rd,t);
 if(c.x<0.){gl_FragColor=vec4(0.);return;}
 c=mix(c,vec3(.012,.02,.04)+auAmb()*.4,1.-exp(-t*.00012));   /* Dunst über dem See */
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

/* die Vorhänge: Linien auf der Landkarte (x, z in km), gefaltet und langsam wehend; fine=0 ohne Rauschen (für die
   Suche, billig), fine=1 mit der feinen Unruhe */
float curtain(vec2 q,float k,float t,float fine){
 float z0=170.+130.*k+40.*sin(uSeed.y+k*2.1);
 float f=z0+60.*sin(q.x*.004+k*1.7+t*.05)+25.*sin(q.x*.011-t*.08+k);
 if(fine>.5)f+=24.*(noise(vec2(q.x*.02+t*.04,k*5.))-.5);
 return q.y-f;}
/* das Leuchten des Polarlichts: jeder Vorhang ist eine senkrechte, gefaltete Fläche; der Strahl schneidet sie in
   einer Höhe h (ein paar Schritte Fixpunkt), dort leuchtet sie. Wie in der 2D-Welt soll es ein weiches, leuchtendes
   Band sein: der Vorhang ist dick und dunstig, die Unterkante weich, die Strahlen nach oben nur angedeutet. */
vec3 aurora(vec3 rd,float t,int n){
 if(rd.y<.004)return vec3(0.);
 vec3 s=vec3(0.);
 float sl=rd.y/max(length(rd.xz),1e-4);              /* Steigung des Strahls */
 vec2 dir=normalize(rd.xz);
 float iy=1./max(dir.y,.2);
 for(int k=0;k<4;k++){
  if(k>=n)break;
  float fk=float(k);
  /* der Strahl über der Landkarte: q = dir * r, Höhe h = r * sl; gesucht r mit curtain(q) = 0 */
  float r=(170.+130.*fk)*iy;
  for(int it=0;it<3;it++){float d=curtain(dir*r,fk,t,0.);r=max(r-d*iy,0.);}
  if(r>2500.)continue;
  vec2 q=dir*r;float h=r*sl;
  if(h<60.||h>420.)continue;
  float d=curtain(q,fk,t,1.);
  float hb=100.+15.*noise(vec2(q.x*.008,fk+t*.02));
  float hit=exp(-d*d/300.);                            /* dick und dunstig: ein Band, keine scharfe Fläche */
  /* leise Strahlen entlang des Vorhangs */
  float ray=.45+.55*smoothstep(.25,.85,noise(vec2(q.x*.05+fk*13.,t*(.1+.35*uK.w))));   /* mit der Reaktion schneller, wie in 2D */
  /* die Unterkante weich, nach oben sanft auslaufend */
  float v=smoothstep(hb-25.,hb+10.,h)*exp(-max(h-hb,0.)/(20.+8.*fk));   /* nach oben rasch ausklingend */
  float pch=.04+.96*smoothstep(.42,.72,noise(vec2(q.x*.003+t*.01,fk*7.)));
  /* der vorderste Vorhang steht hoch am Himmel: ein dünneres Band, das immer wieder kommt und verblasst */
  if(k==0){pch*=smoothstep(.35,.65,noise(vec2(t*.015,uSeed.x*3.)));hit=exp(-d*d/120.);}
  vec3 col=mix(auLo(),auHi(),smoothstep(hb+25.,hb+130.,h));
  /* der Bass lässt das Band stellenweise aufflackern, wie in der 2D-Welt */
  float bs=1.+.6*uK.w*uA.x*noise(vec2(q.x*.006+fk*3.,t*2.));
  s+=col*hit*ray*v*pch*bs*(1.-.15*fk);
 }
 s*=1.1*(.35+.3*uA.w+.2*uA.y);                     /* Pegel und Mitten wie in der 2D-Welt; laut nicht grell: Liedtexte bleiben lesbar */
 return s/(1.+.5*s);}                                /* weiche Grenze: hell, aber nie weiß ausgebrannt */
/* Sterne, fest am Himmel (weniger als früher, nur die hellen) */
vec3 stars(vec3 rd,float t){
 vec2 sg=rd.xy/(rd.z+.6)*300.;vec2 si=floor(sg);float hs=hash(si+floor(uSeed*7.));
 return step(.9955,hs)*smoothstep(.45,.08,length(fract(sg)-.5))*(.6+.4*sin(t*(.6+.8*uA.z)+hs*90.))*(.4+.6*hs)*vec3(.85,.9,1.)*smoothstep(.02,.1,rd.y);}
/* der Himmel; n Vorhänge des Polarlichts, n < 0: ohne Sterne (die Spiegelung setzt sie selbst, ruhig) */
vec3 sky(vec3 rd,float t,int n){
 float y=max(rd.y,0.);
 vec3 c=mix(vec3(.012,.025,.05)+uC0*.02,vec3(.003,.006,.018),smoothstep(0.,.5,y));
 if(n>0)c+=stars(rd,t);
 n=n<0?-n:n;
 c+=auLo()*.04*exp(-y*8.)*(.6+.4*uA.w);         /* Schein des Lichts über dem Horizont: der Wald drüben hebt sich ab */
 c+=aurora(rd,t,n);
 return c;}

void main(){
 vec2 uv=gl_FragCoord.xy/uRes;float asp=uRes.x/uRes.y;
 float x=(uv.x-.5)*asp,t=uT;
 vec3 rd=normalize(vec3(x,uv.y-HZ,FOC));
 vec3 c;
 if(uv.y>=HZ){
  c=tone(sky(rd,t,3));
 }else{
  /* der See: still, der Bass kräuselt ihn; er spiegelt Himmel, Polarlicht und das Ufer drüben */
  float a=(HZ-uv.y)/FOC,dist=CH/max(a,1e-4);
  vec2 P=vec2(x*dist,dist);
  /* leichte Wellen, die immer laufen (zwei Richtungen), der Bass verstärkt sie */
  float amp=(.9+.6*uA.x)/(1.+dist*.012);
  vec2 Q=P*vec2(.3,.9);
  float w0=noise(Q+vec2(t*.05,t*.22)),wx=noise(Q+vec2(.2+t*.05,t*.22)),wz=noise(Q+vec2(t*.05,t*.22+.2));
  vec2 Q2=P*vec2(.9,2.2)+vec2(-t*.12,t*.35);
  float v0=noise(Q2),vx=noise(Q2+vec2(.2,0.)),vz=noise(Q2+vec2(0.,.2));
  vec2 nn=(vec2(w0-wx,w0-wz)+.5*vec2(v0-vx,v0-vz))*amp;
  /* gespiegelt, aber etwas höher am Himmel abgegriffen: das Band steht hoch, seine Spiegelung läge sonst unter dem
     Bildrand (wie mit einem etwas weiteren Blick nach unten) */
  vec3 rdr=normalize(vec3(x+nn.x*.03,.07+a*1.15+nn.y*.05,FOC));
  vec3 refl=tone(sky(rdr,t,-3));                    /* alle drei Bänder, ohne Sterne */
  /* die Sterne im Wasser: an ihrem Platz, die Wellen lassen sie nur leise flackern statt sie zu ziehen */
  vec3 rm=normalize(vec3(x,.07+a*1.15,FOC));
  refl+=tone(stars(rm,t))*.55*(.5+.5*noise(vec2(x*40.+a*90.,t*1.5)));
  for(int k=0;k<2;k++){float sh=HZ-CH/layD(float(k))*FOC;vec4 l=layer(float(k),x+nn.x*.02,2.*sh-uv.y+nn.y*.03);refl=mix(refl,l.rgb*.8,l.a);}
  float fr=.55+.45*pow(1.-a/sqrt(a*a+1.),5.);       /* ein stiller See spiegelt stark */
  c=mix(tone(vec3(.004,.008,.014)),refl,fr);
  c*=.85+.15*noise(vec2(x*30.,a*80.));
 }
 for(int k=0;k<3;k++){vec4 l=layer(float(k),x,uv.y);c=mix(c,l.rgb,l.a);}
 gl_FragColor=vec4(finish(c,uv),1.);
}
#endif
