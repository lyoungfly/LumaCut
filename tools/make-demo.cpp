// Original procedural motion backgrounds and score for the local demo.
// Build: g++ -O3 -ffast-math -fopenmp -std=c++17 make-demo.cpp -o make-demo.exe
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdio>
#include <cstdint>
#include <vector>
#include <random>
#include <string>
#include <fcntl.h>
#include <io.h>

using namespace std;
using u8 = unsigned char;
constexpr int W=1600,H=900,M=200,B=W+2*M;
constexpr double PI = 3.141592653589793;
bool night=false;
float clamp1(float x){return min(1.f,max(0.f,x));}
float smooth(float a,float b,float x){x=clamp1((x-a)/(b-a));return x*x*(3-2*x);}
float mix(float a,float b,float f){return a+(b-a)*f;}
float square(float x){return x*x;}
struct Color{
  float r=0,g=0,b=0;
  Color()=default;
  Color(int k):r((k>>16)&255),g((k>>8)&255),b(k&255){}
  Color(float x,float y,float z):r(x),g(y),b(z){}
  Color operator*(float w) const{return {r*w,g*w,b*w};}
  Color operator+(Color c) const{return {r+c.r,g+c.g,b+c.b};}
  Color operator-(Color c) const{return {r-c.r,g-c.g,b-c.b};}
};
Color mix(Color a,Color b,float f){return a+(b-a)*f;}
Color mix(int a,int b,float f){return mix(Color(a),Color(b),f);}
u8 bytev(float n){return u8(max(0.f,min(255.f,n+.5f)));}
struct Pixel{
  u8 r=0,g=0,b=0,a=0;
  Pixel()=default;
  Pixel(Color c,float opacity=1):r(bytev(c.r*opacity)),g(bytev(c.g*opacity)),b(bytev(c.b*opacity)),a(bytev(255*opacity)){}
  operator Color()const{return {float(r),float(g),float(b)};}
};

uint32_t hashval(uint32_t n){
  n ^= n>>16; n*=0x7feb352d; n ^= n>>15; n*=0x846ca68b; n^=n>>16;
  return n;
}
float random01(int x,int y){return (hashval(x*713u+y*77813u)&0xffffff)/16777216.f;}
float noise(float x,float y){
  int i=int(floor(x)),j=int(floor(y)); float u=x-i,v=y-j;u=u*u*(3-2*u);v=v*v*(3-2*v);
  return mix(mix(random01(i,j),random01(i+1,j),u),mix(random01(i,j+1),random01(i+1,j+1),u),v);
}
float fbm(float x,float y,int n=6,float decay=.54f){
  float sum=0,amp=1,scale=0;
  for(int i=0;i<n;i++){
    sum+=amp*noise(x,y);scale+=amp;amp*=decay;
    float u=1.815f*x+.938f*y+71; y=1.815f*y-.938f*x+29;x=u;
  }
  return sum/scale;
}
std::mt19937 rng(71927);
float rnd(float a=0,float b=1){return mix(a,b,float(rng())/4294967296.f);}
struct Layer {
  vector<Pixel> data;
  float travel;
  Layer(float p):data(B*H),travel(p){}
  Pixel& at(int x,int y){return data[y*B+x];}
};
vector<Layer> layers;
constexpr float horizon=555;
float sx,sy;
Color gradient(float t,const vector<pair<float,Color>>&g){
  for(size_t i=1;i<g.size();++i) if(t<g[i].first)return mix(g[i-1].second,g[i].second,
    clamp1((t-g[i-1].first)/(g[i].first-g[i-1].first)));
  return g.back().second;
}
void sky(){
  sx=night?655:940;sy=night?240:364;
  vector<pair<float,Color>> ramp = night?
    vector<pair<float,Color>>{{0,0x090d2f},{.16,0x1a215a},{.35,0x26568c},{.52,0x619bb3},{.65,0xe69cab}}:
    vector<pair<float,Color>>{{0,0x24174d},{.14,0x613281},{.29,0xc25991},{.43,0xf98178},{.55,0xffac6c},{.68,0xffd284}};
  layers.emplace_back(0);
  auto& sky=layers.back();
  layers.emplace_back(-30);
  auto& clouds=layers.back();
  #pragma omp parallel for schedule(dynamic,8)
  for(int y=0;y<H;y++){
    auto base=gradient(y/float(H),ramp);
    for(int i=0;i<B;i++){
      int x=i-M;
      float dx=x-sx,dy=y-sy,d=sqrtf(dx*dx+dy*dy),r=night?61.f:103.f;
      float up=1-smooth(0,630,y);
      Color c=base;
      float n=fbm(x*.003f,y*.005f),u=fbm(.012f*x,.013f*y);
      if(night){
        float v=(x+1.12f*y-1390)/205;
        float w=v+1.6f*(n-.5f)+.4f*(u-.5f);
        float starcloud=expf(-w*w)*(.18f+2.6f*square(n)*u);
        float fine=fbm((x-y)*.037f,y*.046f);
        float clouds=starcloud*(.5f+smooth(.32,.72,fine))*(1-.68f*expf(-w*w*21)*u);
        c=c+mix(0x8b58bd,0x4faac4,smooth(80,470,y))*clouds;
        c=c+Color(0x705196)*(smooth(.52,.8,n)*.25f);
        c=c+Color(0x50959b)*(.47f*expf(-square((x-340.f)/370)-square((y-380.f)/175)));
        c=c+Color(0xa5d4ff)*(.4f*expf(-d/180)+.64f*expf(-abs(d-r)/22));
        float craters=.65f*fbm(dx*.04f,dy*.04f)+.35f*u;
        c=mix(c,Color(0xfffff5)-Color(0x403010)*smooth(.42,.79,craters),smooth(r+.7f,r-.5f,d));
      }else{
        float atmospheric=expf(-square(dx/470)-square(dy/248));
        c=mix(c,0xffad59,.67f*atmospheric);
        c=c+Color(0xffa027)*(expf(-d/204)*.35f+expf(-abs(d-r)/32)*.34f);
        c=c+Color(0xffa98b)*(expf(-abs(d-r)/4)*.12f);
        c=mix(c,mix(0xffffe5,0xffb646,smooth(-88,111,dy)),smooth(r+.8f,r-.6f,d));
        c=c+Color(0x230e23)*((n-.5f)*up);
        // Wind-sheared cirrus, with distinct warm sunlit lower edges.
        float hy=y+51*(n-.5f)+8*(u-.5f)+.03f*dx;
        float n1=fbm(x*.0028f+7,hy*.023f+161,7,.48f);
        float n2=fbm(.0035f*x,hy*.051f+34,6,.5f);
        float den=smooth(.515f,.66f,.72f*n1+.28f*n2);
        float veil=(.9f-.7f*expf(-square(dx/240)-square(dy/160)))*smooth(4,145,y);
        float lit=smooth(.63f,.475f,n1)*.83f+.25f*u;
        Color cloud=mix(mix(0x532369,0xdd4b69,smooth(24,439,y)),mix(0xff87af,0xffbb75,smooth(50,450,y)),lit);
        clouds.at(i,y)=Pixel(cloud,clamp1(den*veil*.83f));
      }
      sky.at(i,y)=Pixel(c);
    }
  }
  const int count=night?4800:380;
  for(int k=0;k<count;k++){
    int x=int(rnd(3,B-4)),y=int(rnd(3,night?544:263));
    float dx=x-M-sx,dy=y-sy;
    if(dx*dx+dy*dy < square(night?69:120))continue;
    float intensity=rnd(.12,1)*(night?1:.65)*smooth(night?515:254,8,y);
    if(night && abs(x-M+1.12*y-1390)>302 && rnd()<.55)continue;
    int radius=k%13?1:3;
    for(int a=-radius;a<=radius;a++)for(int b=-radius;b<=radius;b++){
      float d=a*a+b*b;
      float amp=intensity*(expf(-d*.99f)+.29f*expf(-d*.2f));
      Pixel& p=sky.at(x+a,y+b);
      p=Pixel(Color(p)+Color(0xffedda)*amp);
    }
  }
}
void line(Layer& l,float x1,float y1,float x2,float y2,float width,Color col){
  float dx=x2-x1,dy=y2-y1;
  int n=max(1,int(max(abs(dx),abs(dy))*1.75f));
  for(int i=0;i<=n;i++){
    float w=width*(1-.72f*i/n);
    float x=x1+dx*i/n,y=y1+dy*i/n;
    int lo=max(0,(int)floor(x-w)),hi=min(B-1,(int)ceil(x+w));
    for(int j=lo;j<=hi;j++){
      int yy=int(y); if(yy<0||yy>=H)continue;
      l.at(j,yy)=Pixel(col);
    }
  }
}
void fir(Layer& l,float x,float y,float h,Color col){
  float lean=rnd(-.04,.04)*h,tip=y-h;
  line(l,x,y,x+lean,tip,h*.006f,col);
  float broad=rnd(.1,.205);
  for(float k=.016f;k<.95f;k+=rnd(.015,.043)){
    float cx=x+lean*(1-k),cy=tip+k*h;
    for(int s:{-1,1}){
      float w=h*broad*powf(k,.76f)*rnd(.5,1.12)*s;
      float fall=h*(k*.053f+.016f)*rnd(.52,1.75);
      line(l,cx,cy,cx+w,cy+fall,h*.009f,col);
      int n=2+int(abs(w)*.6f);
      for(int j=0;j<n;j++){
        float t=rnd(0,1);
        float xx=cx+w*t,yy=cy+fall*t;
        float length=h*min(.054f,k*.21f)*rnd(.24,1);
        line(l,xx,yy,xx+.42f*length*s,yy+length,h*.005f,col);
      }
    }
  }
}
using Profile=vector<pair<float,float>>;
float ridge(float x,const Profile& keys){
  for(size_t k=1;k<keys.size();k++)if(x<keys[k].first)
    return mix(keys[k-1].second,keys[k].second,clamp1((x-keys[k-1].first)/(keys[k].first-keys[k-1].first)));
  return keys.back().second;
}
void mountain(float travel, Profile knots, Color top,Color foot,float jag,float pines=0, bool snow=false){
  layers.emplace_back(travel);
  auto& l=layers.back();
  vector<float> ys(B);
  int count=int(layers.size());
  for(int i=0;i<B;i++){
    float x=i-M;
    float h=ridge(x,knots)+jag*(fbm(i*.0079f,count*114+2.47f,7,.59f)-.5f)*2;
    ys[i]=h;
    for(int j=max(0,(int)floor(h));j<H;j++){
      float down=j-h;
      float opacity=clamp1(down+1);
      float haze=clamp1((down*.51f+j*.49f-h*.49f)/(night?145:153));
      Color col=mix(top,foot,haze);
      if(!night){
        float glow=expf(-square((x-sx)/(495.f-26*count))-square((j-sy)/(370.f-19*count)));
        col=mix(col,0xffaf6e,glow*max(0.f,1.16f-count*.119f));
      }
      if(snow&&down<150){
        float a=fbm(.016f*(x+.53f*j),j*.005f,6,.53);
        float n=fbm((x-.65f*j)*.038f,j*.012f,6,.5);
        float brightness=smooth(.36,.63,a*.6+n*.4f-.0024f*down);
        col=mix(col,night?0xa2e0f7:0xffc384,.49f*brightness);
      }
      if(jag>12){
        float t=fbm(.01f*x,j*.012f,3);
        col=col+Color(0x292638)*((t-.5f)*.55f);
      }
      l.at(i,j)=Pixel(col,opacity);
    }
  }
  if(pines>0){
    for(float i=0;i<B-1;i+=rnd(.49f,1.54f)*max(1.f,pines*.047f)){
      float x=i+1,y=ys[(int)i];
      float h=rnd(.19f,1)*pines*(.55f+noise(x*.033f,65));
      Color col=y>=H-1 ? top : Color(l.at(int(i),clamp(int(y+1),0,H-1)));
      if(h<10)line(l,x,y+1,x,y-h,.47f,col);
      else fir(l,x,y+3,h,col);
    }
  }
}
void mountains(){
  if(!night){
    mountain(6,{{-200,335},{156,368},{318,318},{348,348},{411,328},{598,421},{664,403},{805,457},{902,440},{1007,459},{1127,401},{1242,367},{1371,391},{1571,302},{1800,351}},
      0xcb5483,0xffac75,43,0,true);
    mountain(10,{{-200,487},{43,379},{204,363},{443,432},{502,393},{661,471},{752,447},{875,494},{974,470},{1052,482},{1194,397},{1263,417},{1416,349},{1516,365},{1800,308}},
      0xa24481,0xf88d85,33,0,true);
    mountain(14,{{-200,386},{51,320},{152,398},{280,400},{483,490},{557,477},{731,532},{849,503},{990,526},{1120,488},{1192,498},{1424,395},{1530,446},{1648,368},{1800,472}},
      0x86357c,0xf48f8c,27,3);
    mountain(22,{{-200,433},{135,521},{362,491},{512,521},{782,568},{912,554},{967,541},{1086,561},{1246,498},{1305,502},{1486,439},{1800,406}},
      0x693377,0xe87991,29,5);
    mountain(30,{{-200,399},{112,422},{255,472},{362,560},{609,587},{735,599},{910,614},{1058,589},{1198,573},{1328,534},{1490,516},{1800,489}},
      0x48236d,0xb75584,24,9);
    mountain(41,{{-200,562},{145,547},{334,614},{490,622},{682,667},{847,673},{1113,624},{1234,564},{1411,532},{1641,447},{1800,347}},
      0x332059,0x7c3a78,28,15);
    mountain(63,{{-200,365},{18,457},{139,555},{225,562},{440,644},{583,677},{789,715},{942,735},{1127,717},{1352,670},{1615,610},{1800,575}},
      0x231844,0x4f2e67,26,29);
    mountain(90,{{-200,614},{240,709},{470,731},{590,785},{875,827},{1042,770},{1154,753},{1349,665},{1505,609},{1800,523}},
      0x151031,0x281846,19,52);
    mountain(143,{{-200,530},{95,680},{167,725},{457,819},{590,873},{916,946},{1192,903},{1470,838},{1800,686}},
      0x0d0b21,0x110f27,24,89);
  }else{
    mountain(7,{{-200,265},{188,410},{318,327},{404,394},{520,379},{650,454},{801,382},{846,403},{905,350},{948,369},{1089,236},{1195,339},{1240,310},{1460,433},{1652,385},{1800,467}},
      0x2d4776,0x94bdcd,40,0,true);
    mountain(13,{{-200,424},{93,338},{188,380},{273,424},{389,402},{605,500},{708,464},{794,479},{911,403},{971,438},{1078,412},{1146,455},{1404,349},{1487,385},{1800,286}},
      0x182c58,0x7594bc,27,0,true);
    mountain(22,{{-200,242},{77,379},{183,390},{324,452},{460,479},{557,485},{656,534},{849,508},{1024,481},{1194,416},{1279,424},{1471,405},{1761,342}},
      0x0e254c,0x4a72a0,21,6);
    mountain(35,{{-200,349},{177,480},{301,491},{449,526},{672,550},{816,539},{1025,519},{1120,515},{1315,463},{1498,453},{1719,372}},
      0x0a1b39,0x315a87,16,12);
    mountain(48,{{-200,352},{169,468},{379,528},{614,564},{874,557},{1085,539},{1420,466},{1627,358},{1800,387}},
      0x07112c,0x0e2642,12,34);
  }
}
void front(){
  if(night) mountain(118,{{-200,592},{90,753},{200,848},{248,924},{540,1000},{1250,955},{1360,928},{1500,816},{1800,690}},0x04091a,0x020717,17,49);
  auto& l=layers.back();
  for(int i=0;i<60;i++){
    float x=rnd(-200,340);
    if(i%2)x=W-x;
    float y=918.f;
    float h=rnd(168,516)*smooth(380,-140,min(x,W-x));
    fir(l,M+x,y,h,night?0x030819:0x0d0b21);
  }
}
vector<Color> frame(W*H);
vector<u8> rgb(W*H*3);
void composite(const Layer& l,float t){
  float px=M+t*l.travel;
  int p=int(px);float r=px-p;
  #pragma omp parallel for
  for(int j=0;j<H;j++){
    Color* out=frame.data()+j*W;
    const Pixel* a=l.data.data()+j*B+p;
    for(int i=0;i<W;i++){
      const Pixel A=a[i],D=a[i+1];if(!A.a&&!D.a)continue;
      Color src=mix(A,D,r);
      out[i]=A.a==255&&D.a==255?src:src+out[i]*(1-mix(float(A.a),float(D.a),r)/255.f);
    }
  }
}
void glow(float x,float y,float radius,Color col,float amp){
  int w=int(radius*3+1);
  for(int j=max(0,int(y)-w);j<=min(H-1,int(y)+w);j++)for(int i=max(0,int(x)-w);i<=min(W-1,int(x)+w);i++){
    int k=i+j*W;frame[k]=frame[k]+col*(amp*expf(-(square(x-i)+square(y-j))/square(radius)));
  }
}
void birds(float t){
  for(int b=0;b<9;b++){
    float x=270+224*t+b*41+9*sinf(b*4.72f),y=248+33*cosf(b*.93f)-40*t+18*sinf(2*t+b*2);
    float scale=.35f+.68f*random01(77,b);
    float wing=.43f+.68f*sinf(b*17+t*69);
    for(int u=-22;u<=22;u++){
      float v=u/(22.f*scale);
      if(abs(v)>1)continue;
      float yf=y-(abs(v)*wing*12+3*sinf(abs(v)*PI))*scale;
      for(int i=-2;i<=2;i++){
        int j=int(yf)+i,k=(int)x+u+j*W;
        float a=(1-abs(v)*.64f)*(.55f+scale)*.78f;
        frame[k]=mix(frame[k],0x22142f,smooth(a+.65f,a-.35f,abs(j-yf)));
      }
    }
  }
}
void starTrails(float t){
  for(int i=0;i<280;i++){
    float x=random01(i,2)*W,y=random01(i,7)*407;
    if(square(x-sx)+square(y-sy)<4900)continue;
    float flicker=square(.5f+.5f*sin(t*17.f+random01(i,100)*132));
    glow(x,y,1.2,0xfff2da,.75f*flicker);
    glow(x,y,4,0x9bd3fa,.2f*flicker);
  }
  for(int k=0;k<3;k++){
    float p=clamp1((t-k*.311f-.015f)*3.6f),a=sinf(p*PI);
    if(a<.001)continue;
    float x=(k==0?1462:k==1?581:1216)-p*301,y=18+61*k+p*152;
    for(int j=0;j<128;j++)glow(x+j,y-.5f*j,.8f,0xcbfaff,a*square(1-j/128.f)*.55f);
    glow(x,y,4,0x9efffe,a*.7f);
  }
}
void lake(float t){
  #pragma omp parallel for
  for(int y=int(horizon);y<H;y++){
    float v=(y-horizon)/(H-horizon);
    for(int x=0;x<W;x++){
      float n=noise(x*.032f+y*.001f+t*.37f,y*.43f+t*5);
      float u=noise(x*.011f-t*.64f,y*.29f-t*3.1f);
      float w=noise(x*.084f,y*.61f+t*6.71f);
      float ripple=(n-.5f)*.52f+(u-.5f)*.32f+(w-.5f)*.16f;
      int yy=int(horizon)-1-int(max(0.f,y-horizon+ripple*(4+v*98)));
      int xx=clamp(int(x+ripple*32),0,W-1);
      Color mir=frame[xx+max(0,yy)*W];
      Color water=mix(mir,0x081435,.36f+.44f*v)*(.9f+ripple*.63f);
      float stretch=expf(-square((x-sx)/(12+108*v+21*u)));
      water=water+Color(0x79dfff)*(stretch*(.15f+.46f*v));
      water=water+Color(0x9aedff)*(stretch*smooth(.17,.34,ripple)*1.56f);
      water=water+Color(0x50a1db)*(smooth(.27,.42,ripple)*.41f);
      frame[x+y*W]=water;
    }
  }
}
void render(float t){
  int limit=layers.size()-(night?1:0);
  for(int i=0;i<limit;i++){
    composite(layers[i],t);
    if(i==1&&night)starTrails(t);
  }
  if(night){lake(t);composite(layers.back(),t);}
  else birds(t);
  #pragma omp parallel for
  for(int y=0;y<H;y++)for(int x=0;x<W;x++){
    int i=x+y*W;
    float d= square((x-800)*.001f)+square((y-450)*.00155f);
    float grain=(random01(x,y)-.5f)*2.5f;
    Color c=frame[i]*(1-.21f*d*d)+Color(grain,grain,grain);
    rgb[3*i]=bytev(c.r);rgb[3*i+1]=bytev(c.g);rgb[3*i+2]=bytev(c.b);
  }
  fwrite(rgb.data(),1,rgb.size(),stdout);
}
int main(int argc,char**argv){
  _setmode(_fileno(stdout),_O_BINARY);
  night=argc>1&&string(argv[1])=="night";
  layers.reserve(16);sky();mountains();front();
  int total=(night?6:7)*24;
  if(argc>2){render(atof(argv[2]));return 0;}
  for(int k=0;k<total;k++)render(k/float(total-1));
}

