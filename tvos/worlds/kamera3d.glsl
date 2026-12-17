/* name: Kamerafahrt 3D
   Xplorio Art, nur Apple TV: die Kamera fährt langsam über das Cover wie in „Kamerafahrt“, aber das Motiv (eine
   Person, ein Tier, ein Gegenstand vorn) ist freigestellt und steht als eigene Ebene vor dem Hintergrund. Bewegt sich
   die Kamera, verschiebt sich das Motiv mehr als der Hintergrund: echte Parallaxe statt der Helligkeitstiefe.
   Das Apple TV findet das Motiv selbst (Vision, Renderer.subjectMask) und legt es in den Alphakanal des Covers:
   1 Hintergrund, 0 Motiv. Ohne Motiv bleibt alles Hintergrund, dann trägt nur die Helligkeit ein wenig Tiefe.
   Die Lücke, die hinter dem Motiv frei wird, füllt sich mit den Farben rundherum; der Hintergrund ist leicht
   unscharf und dunkler (Schärfentiefe), das Motiv wirft einen weichen Schatten nach hinten.
   order: 7 (nach Nordlicht)
   Musik nur leise und langsam: die Mitten lassen die Kamera etwas weiter schwingen, der Pegel hellt auf, die Höhen
   lassen Staub im Licht glitzern. */
uniform sampler2D uCovA,uCovB;uniform float uCovMix,uCov;

vec4 cov4(vec2 st){st=clamp(st,.002,.998);return mix(texture2D(uCovA,st),texture2D(uCovB,st),uCovMix);}
float lu(vec3 c){return dot(c,vec3(.299,.587,.114));}

/* der Hintergrund: wo das Motiv war, die Farben rundherum (gewichtet nach „wie sicher Hintergrund“), dazu weich */
vec3 back(vec2 st){
 vec4 a=cov4(st);
 vec3 s=vec3(0.);float w=0.;
 for(int i=0;i<12;i++){float fi=float(i),ang=fi*2.4+.3,r=.035+.012*fi;
  vec4 b=cov4(st+r*vec2(cos(ang),sin(ang)));float k=pow(b.a,4.)+.001;s+=b.rgb*k;w+=k;}
 vec3 fill=s/w;
 float soft=smoothstep(.98,.6,a.a);                 /* Motiv oder Rand: ganz aus der Umgebung */
 vec3 blur=mix(a.rgb,fill,.35);                       /* sonst nur etwas weicher */
 return mix(blur,fill,soft);}

void main(){
 vec2 uv=gl_FragCoord.xy/uRes;
 vec2 p=(gl_FragCoord.xy-.5*uRes)/uRes.y;
 float t=uT,asp=uRes.x/uRes.y;
 float z=1.06+.1*sin(t*.031+uSeed.x);
 vec2 hw=vec2(.5*asp,.5)/(asp*z);
 vec2 c=.5+(.5-hw)*vec2(sin(t*.023+uSeed.y),sin(t*.017+1.3+uSeed.x))*.8;
 vec2 st0=c+p/(asp*z);
 st0.y=1.-st0.y;
 vec2 cam=vec2(sin(t*.05+uSeed.x),cos(t*.041))*(.03+.008*uA.y);

 /* hinten: der Hintergrund, gegen die Kamera verschoben, mit etwas Helligkeitstiefe */
 vec2 sb=st0-cam*.45;
 sb+=cam*.25*(lu(cov4(sb).rgb)-.5);
 vec3 bg=back(sb);
 bg*=.78+.12*lu(bg);
 /* vorn: das Motiv, mit der Kamera verschoben und ein wenig größer */
 vec2 sf=(st0-.5)/1.03+.5+cam*.55;
 vec4 fg=cov4(sf);
 float m=smoothstep(.75,.25,fg.a);
 /* der Schatten des Motivs auf dem Hintergrund */
 float sh=smoothstep(.8,.2,cov4(sf+vec2(.012,-.018)-cam*.3).a);
 bg*=1.-.35*sh*(1.-m);
 vec3 col=mix(bg,fg.rgb*(1.04+.06*uA.w),m);

 vec3 pc=mix(uC0,mix(uC1,uC2,.5),.5+.3*sin(p.x*3.+t*.05));
 col=mix(pc,col,uCov);
 col*=.9+.12*uA.w;
 vec3 dust=vec3(0.);
 for(int l=0;l<2;l++){
  float fl=float(l),sz=18.+14.*fl;
  vec2 q=(p+cam*(2.5-fl)*3.+vec2(t*.004,t*.006)*(1.+fl))*sz;
  vec2 gi=floor(q),gf=fract(q)-.5;
  vec2 o=(vec2(hash(gi+fl*7.),hash(gi+fl*7.+3.))-.5)*.7;
  float h=hash(gi+11.+fl);
  float b=smoothstep(.12,0.,length(gf-o))*step(.82,h)*(.25+.75*sin(t*(1.+h*2.)+h*30.)*sin(t*(1.+h*2.)+h*30.));
  dust+=mix(uC3,vec3(1.),.5)*b*(.12+.5*uA.z*uK.w);
 }
 col+=dust;
 gl_FragColor=vec4(finish(col,uv),1.);
}
