/**
 * npm run motion:moods [name …]: the survey's eight pictures, for public/moods.
 *
 * Each is a place rather than a pattern, painted by a shader in the site's own
 * dusk and finished the same way (a little grain, a little falloff), so any two
 * look like they came off one roll of film. A picture is <name>.webp for the
 * full screen and <name>-s.webp for the small ones.
 */
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync } from "node:fs";
import { build } from "esbuild";
import sharp from "sharp";

const require = createRequire(import.meta.url);
const root = new URL("../..", import.meta.url).pathname;
const { chromium } = require(process.env.PLAYWRIGHT ?? "playwright");
const quick = process.argv.includes("--quick");
const only = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const SIZE = quick ? 420 : 1280;

const COMMON = /* glsl */ `#version 300 es
precision highp float;
out vec4 frag;
uniform float uSize;
uniform float uGrain;
#define PI 3.14159265
float h1(float n){ return fract(sin(n*127.1)*43758.5453); }
float h2(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float h3(vec3 p){ p=fract(p*0.3183099+.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float n2(vec2 x){ vec2 i=floor(x),f=fract(x); f=f*f*(3.-2.*f); return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y); }
float n3(vec3 x){ vec3 i=floor(x),f=fract(x); f=f*f*(3.-2.*f);
  return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z); }
const mat2 R2=mat2(.8,.6,-.6,.8);
float fbm(vec2 p){ float s=0.,a=.5; for(int i=0;i<6;i++){ s+=a*n2(p); p=R2*p*2.03+11.3; a*=.5; } return s; }
// Gradient noise: no lattice to see where light picks out its edges.
vec3 h33(vec3 p){ p=vec3(dot(p,vec3(127.1,311.7,74.7)),dot(p,vec3(269.5,183.3,246.1)),dot(p,vec3(113.5,271.9,124.6))); return -1.+2.*fract(sin(p)*43758.5453); }
float g3(vec3 p){ vec3 i=floor(p),f=fract(p),u=f*f*f*(f*(f*6.-15.)+10.);
  #define G(o) dot(h33(i+o),f-o)
  return .5+.62*mix(mix(mix(G(vec3(0)),G(vec3(1,0,0)),u.x),mix(G(vec3(0,1,0)),G(vec3(1,1,0)),u.x),u.y),mix(mix(G(vec3(0,0,1)),G(vec3(1,0,1)),u.x),mix(G(vec3(0,1,1)),G(vec3(1,1,1)),u.x),u.y),u.z); }
float gf(vec2 p){ float s=0.,a=.5; for(int i=0;i<6;i++){ s+=a*g3(vec3(p,float(i)*3.7)); p=R2*p*2.03+11.3; a*=.5; } return s; }
float fbm3(vec3 p,int o){ float s=0.,a=.5; for(int i=0;i<o;i++){ s+=a*n3(p); p=p*2.02+vec3(7.1,3.3,5.7); p.xy=R2*p.xy; a*=.5; } return s; }
vec3 hex(int c){ vec3 v=vec3((c>>16)&255,(c>>8)&255,c&255)/255.; return pow(v,vec3(2.2)); }
// Stars that differ: brightness by a steep law, colour by temperature.
vec3 stars(vec2 p,float dens,float px){ vec3 s=vec3(0); for(int k=0;k<4;k++){ float sc=dens*(1.+float(k)*.83); vec2 q=p*sc+float(k)*37.7; vec2 id=floor(q);
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ vec2 c=id+vec2(x,y); float r=h2(c+3.1*float(k)); if(r<.42) continue;
    vec2 o=vec2(h2(c+9.2),h2(c+5.7)); float d=length(q-c-o)/sc; float m=pow(h2(c+21.3),9.)*2.4+.05; float w=px*(.62+m*.5);
    vec3 t=mix(vec3(1.,.8,.66),vec3(.74,.82,1.),h2(c+1.9)); s+=mix(vec3(1),t,.7)*m*exp(-d*d/(w*w)); s+=t*pow(max(m-1.2,0.),1.5)*.05*exp(-d/(px*7.)); } } return s; }
vec3 scene(vec2 p);
void main(){ vec3 c=vec3(0); float n=0.; for(int y=0;y<AA;y++)for(int x=0;x<AA;x++){ vec2 o=(vec2(x,y)+.5)/float(AA); c+=scene((floor(gl_FragCoord.xy)+o)/uSize*2.-1.); n++; }
  c/=n; vec2 v=gl_FragCoord.xy/uSize*2.-1.; c*=1.-.2*dot(v,v)*.5; c=c/(1.+c*.18); c=pow(max(c,0.),vec3(1./2.2));
  c+=(h2(gl_FragCoord.xy+.5)-.5)*uGrain; frag=vec4(c,1); }
`;

const SCENES = {
  // Above the weather, as the sun comes up through it.
  sunrise: { aa: 1, body: /* glsl */ `
const vec3 SUN=normalize(vec3(.0,.06,1.));
vec3 sky(vec3 d){ float y=d.y; vec3 c=mix(hex(0xffb27c),hex(0xe07a86),smoothstep(-.02,.16,y)); c=mix(c,hex(0x7a5aa8),smoothstep(.1,.42,y)); c=mix(c,hex(0x2c2766),smoothstep(.34,.95,y));
  float s=max(dot(d,SUN),0.); c+=hex(0xffd9a0)*(pow(s,14.)*.3+pow(s,90.)*.6); c=mix(c,vec3(1.8,1.55,1.15),smoothstep(.99915,.99935,s)); float w=fbm(vec2(d.x*2.2+3.,d.y*16.)); c=mix(c,hex(0xffc4a0)*1.1,smoothstep(.55,.8,w)*.35*smoothstep(.5,.12,y)); return c; }
// A floor of cloud with heads standing up out of it.
float dens(vec3 p,int o){ float big=fbm3(vec3(p.x*.34,1.,p.z*.34),3); float top=-.75+2.2*smoothstep(.4,.74,big)*(.5+.5*n2(p.xz*.7)); float d=top-p.y; if(d<-.55) return 0.; float puff=fbm3(p*1.35+vec3(2,0,9),o)-.47; return clamp(d*1.9+puff*2.5,0.,1.); }
vec3 scene(vec2 p){ vec3 ro=vec3(.2,1.55,0),d=normalize(vec3(p.x*.62,p.y*.62-.1,1.)); vec3 bg=sky(d); if(d.y>.06) return bg;
  float t=1.1+h2(p*917.)*.08; vec3 col=vec3(0); float a=1.; for(int i=0;i<230;i++){ vec3 q=ro+d*t; float st=.045+t*.017; if(q.y<-1.9||t>70.||a<.02) break; float e=dens(q,6);
    if(e>.01){ vec3 L=normalize(SUN+vec3(-.25,.42,-.35)); float l=dens(q+L*.16,5)*.7+dens(q+L*.42,4)*1.+dens(q+L*.95,3)*1.1; float sh=exp(-l*1.35); vec3 c=mix(hex(0x54428c),hex(0xffb391),sh)*(.36+.98*sh); c+=hex(0xffdcae)*pow(max(dot(d,SUN),0.),10.)*(1.-e)*.85; c=mix(c,hex(0x8a5c9a),.25*smoothstep(-.4,-1.3,q.y));
      c=mix(c,sky(normalize(vec3(d.x,.012,d.z)))*.95,1.-exp(-t*.032)); float k=1.-exp(-e*st*9.); col+=c*k*a; a*=1.-k; } t+=e>.01?st*.7:st*1.25; }
  return col+bg*a; }` },
  // The blue hour, and nobody about.
  ocean: { aa: 3, body: /* glsl */ `
const vec3 MOON=normalize(vec3(.12,.23,1.));
vec3 sky(vec3 d){ float y=max(d.y,0.); vec3 c=mix(hex(0xd79aae),hex(0x7f7fc0),smoothstep(0.,.13,y)); c=mix(c,hex(0x33478f),smoothstep(.08,.42,y)); c=mix(c,hex(0x131b4a),smoothstep(.35,.95,y));
  float n=fbm(vec2(d.x*2.6,d.y*13.)+4.); c=mix(c,hex(0xeeb4bc),smoothstep(.52,.86,n)*.5*smoothstep(.34,.05,y)); float s=max(dot(d,MOON),0.); c+=hex(0xcfd8ff)*(pow(s,40.)*.12+pow(s,600.)*.4); return c; }
float swell(vec2 p,int o){ float h=0.,a=.17,f=.5,ang=.3; vec2 q=p; for(int i=0;i<o;i++){ vec2 w=vec2(sin(ang),cos(ang)); float ph=dot(q,w)*f+(n2(q*f*.35+float(i)*7.)-.5)*3.6; float c=.5+.5*sin(ph); h+=a*(c*c*.7+.3*c-.45); q+=w*cos(ph)*a*.6; a*=.6; f*=1.62; ang+=2.4; } return h; }
vec3 scene(vec2 p){ vec3 ro=vec3(0,1.25,0),d=normalize(vec3(p.x*.7,p.y*.7+.02,1.)); if(d.y>-.0035){ vec3 c=sky(d); float r=acos(min(dot(d,MOON),1.)); float m=1.-smoothstep(.0465,.0485,r); vec2 q=(d.xy-MOON.xy)/.047; c=mix(c,hex(0xf6f1ff)*(1.02-.24*smoothstep(.42,.66,fbm(q*1.6+8.))),m); c+=stars(p+3.,9.,.0018)*smoothstep(.2,.62,d.y)*(1.-m)*.75; return c; }
  float t=ro.y/-d.y; for(int i=0;i<5;i++){ vec3 q=ro+d*t; t+=(swell(q.xz,4)-q.y)/d.y*.7; } vec3 q=ro+d*t; float e=.003+t*.0014; int o=11; float h0=swell(q.xz,o); float fade=1./(1.+t*t*.0011);
  vec3 n=normalize(vec3((h0-swell(q.xz+vec2(e,0),o))*fade,e,(h0-swell(q.xz+vec2(0,e),o))*fade)); vec3 r=reflect(d,n); r.y=sqrt(r.y*r.y+.0009); r=normalize(r); float f=.02+.98*pow(1.-clamp(dot(n,-d),0.,1.),5.);
  vec3 deep=mix(hex(0x0c1d45),hex(0x25538a),clamp(.45+h0*1.9,0.,1.)); vec3 c=mix(deep*.8,sky(r),f); float s=max(dot(r,MOON),0.); float rough=1./(1.+t*.05); c+=hex(0xefe6ff)*(pow(s,mix(160.,900.,rough))*mix(1.1,3.2,rough)+pow(s,46.)*.09); return mix(c,sky(normalize(vec3(d.x,.004,d.z))),1.-exp(-t*t*.00004-t*.0022)); }` },
  // A thunderhead with the light on inside.
  storm: { aa: 1, body: /* glsl */ `
// Heads of cloud: rounded lumps, with smaller ones on them.
float ball(vec3 p,vec3 c,float r){ return r-length(p-c); }
float shape(vec3 p){ float s=ball(p,vec3(-.35,.55,5.),.95); s=max(s,ball(p,vec3(.55,.35,4.9),.8)); s=max(s,ball(p,vec3(-1.15,.15,5.1),.72)); s=max(s,ball(p,vec3(1.35,.05,5.2),.66)); s=max(s,ball(p,vec3(.15,1.25,5.2),.82)); s=max(s,ball(p,vec3(-.6,1.5,5.4),.66)); s=max(s,ball(p,vec3(.85,1.05,5.4),.62)); vec3 q=(p-vec3(.2,2.12,5.4))/vec3(2.7,.36,1.4); s=max(s,(1.-length(q))*.55); q=(p-vec3(0.,-.32,5.1))/vec3(2.9,.3,1.3); return max(s,(1.-length(q))*.5); }
float dens(vec3 p,int o){ float s=shape(p); if(s<-.5) return 0.; float b=0.,a=.5; vec3 q=p*1.7+vec3(5,1,2); for(int i=0;i<o;i++){ b+=a*(1.-abs(g3(q)*2.-1.)*1.25); q=q*2.1+vec3(3.1,7.7,1.3); q.xz=R2*q.xz; a*=.5; } return clamp(s*3.2+(b-.7)*2.7,0.,1.); }
float seg(vec2 p,vec2 a,vec2 b,out float k){ vec2 v=b-a; k=clamp(dot(p-a,v)/dot(v,v),0.,1.); return length(p-a-v*k); }
// Each leg leans a different way, in three sizes: long bends with short kinks on them.
float way(float k,float seed){ return (n2(vec2(k*3.2,seed))-.5)*.2+(n2(vec2(k*11.,seed+4.))-.5)*.075+(n2(vec2(k*34.,seed+9.))-.5)*.026; }
float bolt(vec2 p,vec2 a,vec2 b,float seed,float join){ float d=9.,u; vec2 l=a+vec2(way(0.,seed)*(1.-join),0.); for(int i=1;i<=46;i++){ float k=float(i)/46.; vec2 q=mix(a,b,k)+vec2(way(k,seed)*mix(1.,smoothstep(0.,.12,k),join),0.); d=min(d,seg(p,l,q,u)*(1.+k*.35)); l=q; } return d; }
vec3 scene(vec2 p){ vec3 ro=vec3(0,.55,0),d=normalize(vec3(p.x*.8,p.y*.8,1.6)); float y=p.y*.5+.5; vec3 bg=mix(hex(0xe08a86),hex(0x8a4f8e),smoothstep(.05,.26,y)); bg=mix(bg,hex(0x33286e),smoothstep(.2,.6,y)); bg=mix(bg,hex(0x15133d),smoothstep(.5,1.,y)); bg+=stars(p,9.,.0019)*smoothstep(.5,.9,y)*.7;
  float t=3.3+h2(p*713.)*.04; vec3 c=vec3(0); float a=1.; vec3 A=vec3(-.4,.35,4.75),B=vec3(.75,.95,5.); vec3 sun=normalize(vec3(-.7,.25,-.55)); for(int i=0;i<150;i++){ vec3 q=ro+d*t; float e=dens(q,6); if(e>.01){ float da=length(q-A),db=length(q-B); float ga=exp(-da*da*3.2)*1.5+.2*exp(-da*1.7),gb=exp(-db*db*4.)*.8+.12*exp(-db*1.9); float o=dens(q+sun*.14,5)*.8+dens(q+sun*.38,4)*.9; float sh=exp(-o*1.5); float up=clamp(q.y*.38+.3,0.,1.); vec3 base=mix(hex(0x231a4c),mix(hex(0xe08f94),hex(0xa98fd0),up),sh*.85); vec3 g=hex(0xffdcc2)*ga*2.6+hex(0xc3a4ff)*gb*2.3; float k=1.-exp(-e*.42); c+=(base*.8+g*(1.15-.8*e))*k*a; a*=1.-k; } if(a<.02||t>7.2) break; t+=.028; }
  c+=bg*a; float hz=-.86; float under=smoothstep(-.2,-.34,p.y); float b=min(bolt(p,vec2(-.2,-.24),vec2(-.33,hz),3.,0.),bolt(p,vec2(mix(-.2,-.33,.435)+way(.435,3.),-.51),vec2(.02,-.78),12.,1.)*1.7+.0006); c+=(hex(0xfff2ea)*exp(-b*b/.0000042)*3.+hex(0xffc2c0)*exp(-b*46.)*.34+hex(0xffb0b0)*exp(-b*9.)*.09)*under;
  float rain=fbm(vec2(p.x*9.+p.y*1.4,p.y*.7+3.)); c=mix(c,hex(0x6d4a86)*.8,.42*smoothstep(.35,.7,rain)*smoothstep(-.3,-.44,p.y)*smoothstep(.72,.2,abs(p.x-.1)));
  float land=hz+.02*fbm(vec2(p.x*3.,1.))+.008*fbm(vec2(p.x*40.,4.)); c=mix(c,hex(0x0f0b22)*(1.+2.6*exp(-abs(p.x+.33)*7.)),smoothstep(land+.002,land-.002,p.y)); return c; }` },
  // Three in the morning, a long way from anywhere.
  night: { aa: 2, body: /* glsl */ `
vec3 scene(vec2 p){ float y=p.y*.5+.5; vec3 c=mix(hex(0x4a3a78),hex(0x1a1a48),smoothstep(.1,.5,y)); c=mix(c,hex(0x0b0d2b),smoothstep(.4,1.,y)); c=mix(c,hex(0xb06a86),.5*smoothstep(.36,.12,y)); vec2 q=R2*(p-vec2(.08,.22)); float w=q.x+.18*(fbm(q*1.7+2.)-.5); float band=exp(-w*w*9.); float core=exp(-w*w*44.)*smoothstep(1.3,-.5,q.y);
  float dust=smoothstep(.44,.7,gf(vec2(q.x*4.2,q.y*1.8)+1.5*vec2(gf(q*2.6),gf(q*2.6+5.))+6.)); float cl=gf(q*3.2+9.); c+=(hex(0x7568b8)*band*.42*(.35+cl)+hex(0xffc6a8)*core*.62*(.3+cl))*(1.-.82*dust*exp(-w*w*20.)); float px=.0021; c+=stars(p,7.,px)*1.2*smoothstep(.12,.36,y); c+=stars(p*1.02+7.,24.,px*.6)*(.1+1.5*band)*(1.-.8*dust*band)*.5*smoothstep(.14,.42,y);
  float r1=-.52+.24*fbm(vec2(p.x*1.4+4.,2.))+.02*fbm(vec2(p.x*22.,5.)); float r2=-.8+.3*fbm(vec2(p.x*1.1+1.,8.))+.034*fbm(vec2(p.x*34.,1.)); c=mix(c,hex(0x2b2350),smoothstep(r1+.0025,r1-.0025,p.y)); c=mix(c,hex(0x54406e)*.8,smoothstep(r1+.0025,r1-.0025,p.y)*smoothstep(r1-.34,r1-.02,p.y)*.0+smoothstep(r2+.16,r2,p.y)*smoothstep(r1+.0025,r1-.0025,p.y)*.55); c=mix(c,hex(0x0b0920),smoothstep(r2+.002,r2-.002,p.y));
  vec2 hs=p-vec2(.36,r2+.0-.0); float win=exp(-dot(p-vec2(.35,-.665),p-vec2(.35,-.665))/.00001); c+=hex(0xffc27a)*(win*2.2+.1*exp(-length(p-vec2(.35,-.665))*26.)); return c; }` },
  // A window seat, coming in to land.
  grid: { aa: 3, body: /* glsl */ `
// Streets first (a lamp every few metres), then the windows between them.
vec3 lights(vec2 g,float blur){ vec3 c=vec3(0); vec2 id=floor(g); for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){ vec2 k=id+vec2(x,y); float busy=smoothstep(.34,.68,fbm(k*.06+3.)); for(int s=0;s<8;s++){ vec2 h=vec2(h2(k+float(s)*3.7),h2(k+float(s)*7.1+2.)); bool ns=s<3,ew=s>=3&&s<6; float at=(float(s>=3?s-3:s)+.5)/3.; vec2 o=ns?vec2(0.,at):ew?vec2(at,0.):h*.66+.17; bool main=(ns&&mod(k.x,5.)<1.)||(ew&&mod(k.y,4.)<1.); float on=(ns||ew)?(main?1.7:step(.2,h.y)*(.25+.75*busy)):step(1.-busy*.75,h.y)*.8; vec2 d=g-k-o; vec3 t=(ns||ew)?mix(hex(0xff9d58),hex(0xffcf9c),main?1.:h.x*.6):(h.x<.42?hex(0xffe2c4):h.x<.7?hex(0xc9b8ff):h.x<.88?hex(0xff8fa0):hex(0x9fe0e8)); c+=t*on*exp(-dot(d,d)/(blur*blur))*(.0032/(blur*blur)); } } return c; }
vec3 scene(vec2 p){ float hz=.46; vec3 up=mix(hex(0xf0967e),hex(0xa85f92),smoothstep(0.,.13,p.y-hz)); up=mix(up,hex(0x43357e),smoothstep(.08,.34,p.y-hz)); up=mix(up,hex(0x161640),smoothstep(.24,.62,p.y-hz)); up+=stars(p,8.,.0018)*smoothstep(.2,.5,p.y-hz)*.8; float w=fbm(vec2(p.x*1.6+2.,(p.y-hz)*15.)); up=mix(up,hex(0x6d4488),smoothstep(.5,.78,w)*.5*smoothstep(.36,.03,p.y-hz)); if(p.y>hz) return up;
  float z=1./(hz-p.y+.02); vec2 g=vec2(p.x*z,z); g=mat2(.92,-.39,.39,.92)*g; g*=11.; float f=length(fwidth(g))*.6; float blur=max(.075,f*1.05); float shore=fbm(g*.022+vec2(7.3,1.9))+.018*fbm(g*.4); float water=smoothstep(.555,.565,shore); vec3 L=blur<1.1?lights(g,blur):vec3(0); float busy=smoothstep(.34,.68,fbm(g*.06+3.)); vec3 avg=mix(hex(0xffa56a),hex(0xd48fb8),.25)*(.03+.075*busy); L=mix(L,avg,smoothstep(.45,1.,blur));
  vec3 ground=hex(0x140f2e)+hex(0xff9a62)*.035*busy; vec3 c=ground+L*1.3; c=mix(c,mix(hex(0x17143c),up,.2)+hex(0xff9d58)*.1*smoothstep(.61,.56,shore),water); float haze=exp(-(hz-p.y)*8.5); c=mix(c,hex(0xd9838a),haze*.88); return c; }` },
  // Something is trying to come through.
  static: { aa: 1, body: /* glsl */ `
vec3 pic(vec2 p){ float y=p.y*.5+.5; vec3 c=mix(hex(0xffab84),hex(0xa3588f),smoothstep(.22,.55,y)); c=mix(c,hex(0x2f2a70),smoothstep(.45,.95,y)); float s=length(p-vec2(0,-.05)); c=mix(c,hex(0xffe9c8)*1.25,smoothstep(.355,.345,s)); c=mix(c,hex(0x1d1440),smoothstep(-.24,-.25,p.y+.05*sin(p.x*5.)+.05*fbm(vec2(p.x*4.,2.)))); return c; }
vec3 scene(vec2 p){ vec2 q=p*(1.+.045*dot(p.yx,p.yx)); float row=floor(q.y*120.); float roll=smoothstep(.16,.0,abs(q.y-.38))+smoothstep(.07,.0,abs(q.y+.47))*.9; float tear=(h1(row*1.7)-.5)*.02+(h1(floor(q.y*24.))-.5)*.16*roll+.12*roll*roll; vec2 s=q+vec2(tear,0.); float ab=.012+.03*roll; vec3 c=vec3(pic(s+vec2(ab,0)).r,pic(s).g,pic(s-vec2(ab,0)).b); vec2 cell=vec2(floor((q.x+tear)*150.),row); float n=n2(vec2((q.x+tear)*120.,row*1.31)); float n2_=h2(vec2(floor((q.x+tear)*34.),row)+4.1); float snow=pow(n*.7+n2_*.3,1.8); float amt=clamp(.13+.52*roll+.34*pow(fbm(q*2.+3.),1.6),0.,.9); c=mix(c,vec3(snow*1.15)*mix(vec3(.92,.86,1.1),vec3(1.1,.95,.95),n2_),amt); float ln=.5+.5*cos(q.y*120.*2.*PI); c*=.8+.28*ln; c+=hex(0xd9c8ff)*.05*roll; float ed=max(abs(q.x),abs(q.y)); c*=smoothstep(1.12,.86,ed)*.9+.1; c+=hex(0xffffff)*.035*smoothstep(.9,-.6,length(p-vec2(-.5,.75))); return c; }` },
  // Folds with somewhere to be.
  silk: { aa: 2, body: /* glsl */ `
float sn(vec2 p){ return n2(p)*2.-1.; }
// Long folds only: cloth has no small ones.
float H(vec2 p){ vec2 w=vec2(sn(p*.42+1.3),sn(p*.42+7.7)); vec2 q=p+w*.62+.16*vec2(sn(p*.9+3.),sn(p*.9+5.)); float a=q.x*.62+q.y*1.05; float h=.6*sin(a*2.3+1.1*sin(q.x*.8)); h+=.25*sin(a*4.9+1.9*sin(q.x*.9+.6)+.8); h+=.085*sin(a*9.6+2.4*sin(q.x*1.1-.4)+2.); return h; }
vec3 scene(vec2 p){ vec2 q=p*1.05+vec2(1.9,2.4); float e=.006; float h=H(q); vec3 n=normalize(vec3((H(q-vec2(e,0))-H(q+vec2(e,0)))/(2.*e)*.62,(H(q-vec2(0,e))-H(q+vec2(0,e)))/(2.*e)*.8,1.)); vec3 v=vec3(0,0,1),l1=normalize(vec3(-.4,.85,.55)),l2=normalize(vec3(.7,-.5,.5)); float d1=max(dot(n,l1),0.),d2=max(dot(n,l2),0.); float nh=max(dot(n,normalize(l1+v)),0.),s1=pow(nh,16.)*.6+pow(nh,90.)*.9,s2=pow(max(dot(n,normalize(l2+v)),0.),22.); float g=smoothstep(-1.1,1.1,p.x*.5+p.y*.9); vec3 base=mix(hex(0x7a58c4),hex(0xf79fa8),g); base=mix(base,hex(0xffcdb0),smoothstep(.5,1.1,g+.12*h)*.65); vec3 c=base*(.2+.95*d1)+hex(0x7f6cf0)*d2*.16+mix(hex(0xe6c6ff),hex(0xffeadb),g)*s1*.62+hex(0xff9fb4)*s2*.2; c*=.42+.58*smoothstep(-.95,.3,h); c*=1.+.022*sin((p.x*.5-p.y)*1500.)*s1; return c; }` },
};

const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
mkdirSync(`${root}public/moods`, { recursive: true });
const wants = (n) => !only.length || only.includes(n);
const save = async (name, png) => {
  const big = await sharp(png).resize(Math.min(1200, SIZE)).webp({ quality: 68, effort: 6 }).toBuffer();
  const small = await sharp(png).resize(420).webp({ quality: 70, effort: 6 }).toBuffer();
  writeFileSync(`${root}public/moods/${name}.webp`, big);
  writeFileSync(`${root}public/moods/${name}-s.webp`, small);
  console.log(name, `${Math.round(big.length / 1024)} kB, ${Math.round(small.length / 1024)} kB`);
};

async function paint(name) {
  const { aa, body } = SCENES[name];
  const page = await browser.newPage({ viewport: { width: SIZE, height: SIZE } });
  page.setDefaultTimeout(600000);
  await page.setContent(`<style>body{margin:0}canvas{display:block}</style><canvas width="${SIZE}" height="${SIZE}"></canvas>`);
  const err = await page.evaluate(async ({ src, SIZE, grain }) => {
    const gl = document.querySelector("canvas").getContext("webgl2", { preserveDrawingBuffer: true, antialias: false });
    const make = (type, s) => {
      const o = gl.createShader(type);
      gl.shaderSource(o, s);
      gl.compileShader(o);
      if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o));
      return o;
    };
    try {
      const pr = gl.createProgram();
      gl.attachShader(pr, make(gl.VERTEX_SHADER, "#version 300 es\nin vec2 p;void main(){gl_Position=vec4(p,0,1);}"));
      gl.attachShader(pr, make(gl.FRAGMENT_SHADER, src));
      gl.linkProgram(pr);
      gl.useProgram(pr);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.uniform1f(gl.getUniformLocation(pr, "uSize"), SIZE);
      gl.uniform1f(gl.getUniformLocation(pr, "uGrain"), grain);
      gl.enable(gl.SCISSOR_TEST);
      // In strips: no single draw is long enough for the driver to give up on.
      const step = 40;
      for (let y = 0; y < SIZE; y += step) {
        gl.scissor(0, y, SIZE, step);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.finish();
        await new Promise((r) => setTimeout(r));
      }
      return null;
    } catch (e) {
      return String(e.message);
    }
  }, { src: COMMON.replace("precision highp float;", `precision highp float;\n#define AA ${quick ? Math.min(2, aa) : aa}`) + body, SIZE, grain: 0.022 });
  if (err) console.log(name, err);
  else await save(name, await page.screenshot());
  await page.close();
}

/** The one that is an object: the site's own record, from an inch away, with a lens's depth of field. */
async function macro() {
  const out = await build({
    stdin: { contents: `import * as THREE from "three"; import { vinylMaterial, discGeometry } from "@/lib/orbit/vinyl"; window.kit = { THREE, vinylMaterial, discGeometry };`, resolveDir: root, loader: "ts" },
    bundle: true, write: false, format: "iife", minify: true, alias: { "@": root.replace(/\/$/, "") },
  });
  const page = await browser.newPage({ viewport: { width: SIZE, height: SIZE } });
  page.setDefaultTimeout(600000);
  await page.setContent(`<style>body{margin:0}canvas{display:block}</style><canvas id="out" width="${SIZE}" height="${SIZE}"></canvas>`);
  await page.addScriptTag({ content: out.outputFiles[0].text });
  await page.evaluate(async ({ SIZE, shots }) => {
    const { THREE, vinylMaterial, discGeometry } = window.kit;
    const cv = document.createElement("canvas");
    const r = new THREE.WebGLRenderer({ canvas: cv, antialias: true, preserveDrawingBuffer: true });
    r.setSize(SIZE, SIZE, false);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#33225c");
    const m = vinylMaterial(150, "#0c0a14");
    m.uniforms.uLow.value.set("#e08a86");
    m.uniforms.uTop.value.set("#4a3a86");
    m.uniforms.uReach.value = 5;
    m.uniforms.uLightDir.value = [new THREE.Vector3(-0.42, 0.95, -0.5), new THREE.Vector3(-1, 0.5, -0.5), new THREE.Vector3(1, 0.42, -0.2)];
    m.uniforms.uLightColour.value = [new THREE.Color("#ffb78c").multiplyScalar(1.7), new THREE.Color("#a58cff").multiplyScalar(0.5), new THREE.Color("#ff8fa6").multiplyScalar(0.42)];
    m.uniforms.uHazeNear.value = 1.5;
    m.uniforms.uHazeFar.value = 3.6;
    m.uniforms.uHaze.value.set("#7a4a84");
    const disc = new THREE.Mesh(discGeometry(400), m);
    disc.rotation.x = -Math.PI / 2;
    scene.add(disc);
    const c = document.createElement("canvas");
    c.width = c.height = 1024;
    const g = c.getContext("2d");
    const paper = g.createLinearGradient(0, 0, 0, 1024);
    paper.addColorStop(0, "#ffcf8f");
    paper.addColorStop(1, "#ff9f7a");
    g.fillStyle = paper;
    g.fillRect(0, 0, 1024, 1024);
    g.strokeStyle = "rgba(120,50,60,.5)";
    g.lineWidth = 5;
    for (const q of [480, 466, 210]) { g.beginPath(); g.arc(512, 512, q, 0, 7); g.stroke(); }
    const map = new THREE.CanvasTexture(c);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 16;
    const label = new THREE.Mesh(new THREE.CircleGeometry(0.335, 200), new THREE.MeshBasicMaterial({ map, color: "#c9a2a6" }));
    label.rotation.x = -Math.PI / 2;
    label.position.y = 0.0025;
    scene.add(label);
    const cam = new THREE.PerspectiveCamera(30, 1, 0.01, 20);
    const from = new THREE.Vector3(0.4, 0.3, 1.22);
    const focus = new THREE.Vector3(0.12, 0, 0.5);
    const sum = new Float32Array(SIZE * SIZE * 3);
    const px = new Uint8Array(SIZE * SIZE * 4);
    const gl = r.getContext();
    // The lens: the same picture from many points on its glass, all aimed at one spot.
    for (let i = 0; i < shots; i++) {
      const a = i * 2.39996;
      const q = Math.sqrt((i + 0.5) / shots) * 0.02;
      cam.position.copy(from).add(new THREE.Vector3(Math.cos(a) * q, Math.sin(a) * q * 0.8, 0));
      cam.lookAt(focus);
      cam.setViewOffset(SIZE, SIZE, (i * 0.618) % 1, (i * 0.381) % 1, SIZE, SIZE);
      r.render(scene, cam);
      gl.readPixels(0, 0, SIZE, SIZE, gl.RGBA, gl.UNSIGNED_BYTE, px);
      for (let k = 0, j = 0; k < px.length; k += 4) { sum[j++] += px[k]; sum[j++] += px[k + 1]; sum[j++] += px[k + 2]; }
      if (i % 4 === 0) await new Promise((x) => setTimeout(x));
    }
    const o = document.querySelector("#out").getContext("2d");
    const im = o.createImageData(SIZE, SIZE);
    for (let y = 0; y < SIZE; y++)
      for (let x = 0; x < SIZE; x++) {
        const s = ((SIZE - 1 - y) * SIZE + x) * 3;
        const t = (y * SIZE + x) * 4;
        const v = 1 - 0.16 * (((x / SIZE) * 2 - 1) ** 2 + ((y / SIZE) * 2 - 1) ** 2) * 0.5;
        const n = (Math.random() - 0.5) * 5.6;
        for (let k = 0; k < 3; k++) im.data[t + k] = (sum[s + k] / shots) * v + n;
        im.data[t + 3] = 255;
      }
    o.putImageData(im, 0, 0);
  }, { SIZE, shots: quick ? 16 : 56 });
  await save("vinyl", await page.screenshot());
  await page.close();
}

const jobs = [...Object.keys(SCENES).filter(wants).map((n) => () => paint(n)), ...(wants("vinyl") ? [macro] : [])];
// Two at a time: each already uses every core it can get.
await Promise.all([0, 1].map(async () => {
  while (jobs.length) await jobs.shift()();
}));
await browser.close();
