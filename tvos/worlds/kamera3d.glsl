/* name: Kamerafahrt 3D
   Xplorio Art, nur Apple TV: die Kamera fährt langsam über das Cover wie in „Kamerafahrt“, aber das Motiv (eine
   Person, ein Tier, ein Gegenstand vorn) ist freigestellt und steht als eigene Ebene vor dem Hintergrund. Bewegt sich
   die Kamera, verschiebt sich das Motiv mehr als der Hintergrund: echte Parallaxe statt der Helligkeitstiefe.
   Das Apple TV findet das Motiv selbst (Vision, Renderer.subjectMask) und legt es in den Alphakanal des Covers:
   1 Hintergrund, 0 Motiv. Ohne Motiv bleibt alles Hintergrund, dann trägt nur die Helligkeit ein wenig Tiefe.
   Die Lücke, die hinter dem Motiv frei wird, füllt sich mit den Farben rundherum; der Hintergrund ist leicht
   unscharf und dunkler (Schärfentiefe), das Motiv wirft einen weichen Schatten nach hinten.
   Die Kamera kreist langsam um das Motiv (uSt: seine Mitte im Cover, von Engine.swift aus der Freistellung), wie
   bei einer Fahrt um eine Figur: Motiv, Staub und Hintergrund liegen als Ebenen in verschiedener Tiefe, jeder
   Bildpunkt schneidet seinen Sehstrahl mit ihnen. Der Staub schwebt zwischen Hintergrund und Motiv.
   order: 7 (nach Nordlicht)
   Musik nur leise und langsam: die Mitten lassen die Kamera etwas weiter schwingen, der Pegel hellt auf, die Höhen
   lassen Staub im Licht glitzern. */
uniform sampler2D uCovA,uCovB;uniform float uCovMix,uCov;uniform vec4 uSt;

vec4 cov4(vec2 st){st=clamp(st,.002,.998);return mix(texture2D(uCovA,st),texture2D(uCovB,st),uCovMix);}
float lu(vec3 c){return dot(c,vec3(.299,.587,.114));}

/* der Hintergrund: wo das Motiv war, die Farben rundherum (gewichtet nach „wie sicher Hintergrund“), dazu weich */
vec3 back(vec2 st){
 vec4 a=cov4(st);
 vec3 s=vec3(0.);float w=0.;
 for(int i=0;i<12;i++){float fi=float(i),ang=fi*2.4+.3,r=.03+.024*fi;
  vec4 b=cov4(st+r*vec2(cos(ang),sin(ang)));float k=pow(b.a,4.)+.001;s+=b.rgb*k;w+=k;}
 vec3 fill=s/w;
 float soft=smoothstep(.98,.6,a.a);                 /* Motiv oder Rand: ganz aus der Umgebung */
 vec3 blur=mix(a.rgb,fill,.35);                       /* sonst nur etwas weicher */
 return mix(blur,fill,soft);}

/* Staub im Licht auf der Ebene in Tiefe z (Coverkoordinaten), vom Sehstrahl aus C in Richtung d getroffen */
vec3 dust(vec3 C,vec3 d,float z,float sz,float fl,float t){
 vec2 h2=(C+d*((z-C.z)/d.z)).xy;
 vec2 q=(h2+vec2(t*.003,-t*.004)*(1.+fl))*sz;
 vec2 gi=floor(q),gf=fract(q)-.5;
 vec2 o=(vec2(hash(gi+fl*7.),hash(gi+fl*7.+3.))-.5)*.7;
 float h=hash(gi+11.+fl),tw=sin(t*(1.+h*2.)+h*30.);
 float b=smoothstep(.13,0.,length(gf-o))*step(.8,h)*(.25+.75*tw*tw);
 return mix(uC3,vec3(1.),.5)*b*(.18+.6*uA.z*uK.w);}

void main(){
 vec2 uv=gl_FragCoord.xy/uRes;
 vec2 p=(gl_FragCoord.xy-.5*uRes)/uRes.y;
 float t=uT;
 /* der Drehpunkt: die Mitte des Motivs (ohne Motiv die Covermitte), langsam etwas wandernd, so begrenzt, dass das
    Bild im Cover bleibt */
 vec2 ctr=uSt.w>.5?uSt.xy:vec2(.5);
 ctr+=vec2(sin(t*.019+uSeed.x),sin(t*.016+uSeed.y))*.04;
 ctr=clamp(ctr,vec2(.4,.3),vec2(.6,.7));
 vec3 P=vec3(ctr,0.);
 /* der Orbit: Schwenk um bis zu 9 Grad zur Seite, 5 nach oben und unten, die Mitten schwingen etwas weiter */
 float a=(.15+.03*uA.y)*sin(t*.043+uSeed.x),b=.09*sin(t*.034+1.+uSeed.y);
 float R=1.6*(1.+.07*sin(t*.029+uSeed.y));
 float f=R/.4;                                        /* das Bild zeigt 40 % der Coverhöhe in der Ebene des Motivs */
 vec3 d=normalize(vec3(p.x,-p.y,f));
 float ca=cos(a),sa=sin(a),cb=cos(b),sb=sin(b);
 d=vec3(d.x,d.y*cb-d.z*sb,d.y*sb+d.z*cb);           /* nicken */
 d=vec3(d.x*ca+d.z*sa,d.y,-d.x*sa+d.z*ca);           /* schwenken */
 vec3 fw=vec3(0.,0.,1.);
 fw=vec3(fw.x,fw.y*cb-fw.z*sb,fw.y*sb+fw.z*cb);
 fw=vec3(fw.x*ca+fw.z*sa,fw.y,-fw.x*sa+fw.z*ca);
 vec3 C=P-fw*R;
 const float ZB=.4;                                   /* der Hintergrund liegt so weit hinter dem Motiv */
 vec2 sb2=(C+d*((ZB-C.z)/d.z)).xy;
 vec2 sf=(C+d*(-C.z/d.z)).xy;

 /* hinten: der Hintergrund, etwas unscharf und dunkler; der Schatten des Motivs fällt schräg darauf */
 vec3 bg=back(sb2);
 bg*=.76+.12*lu(bg);
 float sh=smoothstep(.9,.1,.5*(cov4(sb2-vec2(.025,-.035)).a+cov4(sb2-vec2(.035,-.05)).a));
 bg*=1.-.2*sh;
 vec3 col=bg;
 /* dazwischen: Staub in zwei Tiefen */
 col+=dust(C,d,ZB*.65,26.,0.,t)+dust(C,d,ZB*.3,19.,1.,t);
 /* vorn: das Motiv */
 vec4 fg=cov4(sf);
 float m=smoothstep(.75,.25,fg.a)*(uSt.w>.5?1.:0.);
 col=mix(col,fg.rgb*(1.04+.06*uA.w),m);
 /* ohne Motiv: das ganze Cover in der Ebene des Motivs, der Staub davor */
 if(uSt.w<.5){col=cov4(sf).rgb;col+=dust(C,d,-.15,19.,1.,t);}

 vec3 pc=mix(uC0,mix(uC1,uC2,.5),.5+.3*sin(p.x*3.+t*.05));
 col=mix(pc,col,uCov);
 col*=.9+.12*uA.w;
 gl_FragColor=vec4(finish(col,uv),1.);
}
