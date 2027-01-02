// The console's own sentence model (public/vendor/models/bge-small-en-v1.5), run natively to embed the Bible's ideas: the same
// vectors as the browser (cosine 0.998), several times quicker. Built and run by build_ideas.py: bert <tokens> <vectors>, weights in w.bin.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include <immintrin.h>
#define H 384
#define F 1536
static float*W;static void*rd(const char*p){FILE*f=fopen(p,"rb");fseek(f,0,2);long n=ftell(f);rewind(f);void*b=aligned_alloc(64,(n+127)/64*64);if(!fread(b,1,n,f))exit(1);fclose(f);return b;}
static void mul(const float*x,int T,int in,const float*w,const float*b,int out,float*y){
 for(int p=0;p<out/16;p++){const float*wp=w+(long)p*in*16;int t=0;
  for(;t+4<=T;t+=4){__m256 a0=_mm256_loadu_ps(b+p*16),a1=_mm256_loadu_ps(b+p*16+8),b0=a0,b1=a1,c0=a0,c1=a1,d0=a0,d1=a1;const float*x0=x+t*in,*x1=x0+in,*x2=x1+in,*x3=x2+in;
   for(int k=0;k<in;k++){__m256 u=_mm256_loadu_ps(wp+k*16),v=_mm256_loadu_ps(wp+k*16+8),s;s=_mm256_broadcast_ss(x0+k);a0=_mm256_fmadd_ps(s,u,a0);a1=_mm256_fmadd_ps(s,v,a1);s=_mm256_broadcast_ss(x1+k);b0=_mm256_fmadd_ps(s,u,b0);b1=_mm256_fmadd_ps(s,v,b1);s=_mm256_broadcast_ss(x2+k);c0=_mm256_fmadd_ps(s,u,c0);c1=_mm256_fmadd_ps(s,v,c1);s=_mm256_broadcast_ss(x3+k);d0=_mm256_fmadd_ps(s,u,d0);d1=_mm256_fmadd_ps(s,v,d1);}
   _mm256_storeu_ps(y+t*out+p*16,a0);_mm256_storeu_ps(y+t*out+p*16+8,a1);_mm256_storeu_ps(y+(t+1)*out+p*16,b0);_mm256_storeu_ps(y+(t+1)*out+p*16+8,b1);_mm256_storeu_ps(y+(t+2)*out+p*16,c0);_mm256_storeu_ps(y+(t+2)*out+p*16+8,c1);_mm256_storeu_ps(y+(t+3)*out+p*16,d0);_mm256_storeu_ps(y+(t+3)*out+p*16+8,d1);}
  for(;t<T;t++){__m256 a0=_mm256_loadu_ps(b+p*16),a1=_mm256_loadu_ps(b+p*16+8);for(int k=0;k<in;k++){__m256 s=_mm256_broadcast_ss(x+t*in+k);a0=_mm256_fmadd_ps(s,_mm256_loadu_ps(wp+k*16),a0);a1=_mm256_fmadd_ps(s,_mm256_loadu_ps(wp+k*16+8),a1);}_mm256_storeu_ps(y+t*out+p*16,a0);_mm256_storeu_ps(y+t*out+p*16+8,a1);}}}
static void ln(float*x,int T,const float*g,const float*b){for(int t=0;t<T;t++,x+=H){float m=0,v=0;for(int i=0;i<H;i++)m+=x[i];m/=H;for(int i=0;i<H;i++)v+=(x[i]-m)*(x[i]-m);v=1/sqrtf(v/H+1e-12f);for(int i=0;i<H;i++)x[i]=(x[i]-m)*v*g[i]+b[i];}}
static void gelu(float*x,int n){for(int i=0;i<n;i++){float z=fminf(fabsf(x[i])*0.70710678f,5.f),p=1+z*(.0705230784f+z*(.0422820123f+z*(.0092705272f+z*(.0001520143f+z*(.0002765672f+z*.0000430638f)))));p*=p;p*=p;p*=p;p*=p;float e=1-1/p;x[i]=.5f*(x[i]+fabsf(x[i])*e);}}
static void enc(const int*id,const int*len,int B,float*out){int st[65];st[0]=0;for(int b=0;b<B;b++)st[b+1]=st[b]+len[b];int T=st[B];
 float*x=malloc(4*T*H),*q=malloc(4*T*H),*k=malloc(4*T*H),*v=malloc(4*T*H),*o=malloc(4*T*H),*f=malloc(4*T*F),*a=malloc(4*T);
 const float*w=W,*pos=w+30522L*H,*ty=pos+512L*H,*r=ty+H;for(int b=0;b<B;b++)for(int t=st[b];t<st[b+1];t++)for(int i=0;i<H;i++)x[t*H+i]=w[(long)id[t]*H+i]+pos[(t-st[b])*H+i]+ty[i];ln(x,T,r,r+H);r+=2*H;
 for(int l=0;l<12;l++){const float*wq=r,*wk=wq+H*H+H,*wv=wk+H*H+H,*wo=wv+H*H+H,*wi=wo+H*H+H,*wd=wi+H*F+F,*n1=wd+H*F+H,*n2=n1+2*H;r=n2+2*H;
  mul(x,T,H,wq,wq+H*H,H,q);mul(x,T,H,wk,wk+H*H,H,k);mul(x,T,H,wv,wv+H*H,H,v);
  for(int b=0;b<B;b++)for(int h=0;h<12;h++)for(int t=st[b];t<st[b+1];t++){float m=-1e9,s=0;for(int u=st[b];u<st[b+1];u++){float d=0;for(int i=0;i<32;i++)d+=q[t*H+h*32+i]*k[u*H+h*32+i];a[u]=d*.1767767f;if(a[u]>m)m=a[u];}for(int u=st[b];u<st[b+1];u++){a[u]=expf(a[u]-m);s+=a[u];}float*y=o+t*H+h*32;memset(y,0,128);for(int u=st[b];u<st[b+1];u++){float c=a[u]/s;for(int i=0;i<32;i++)y[i]+=c*v[u*H+h*32+i];}}
  mul(o,T,H,wo,wo+H*H,H,q);for(int i=0;i<T*H;i++)x[i]+=q[i];ln(x,T,n1,n1+H);
  mul(x,T,H,wi,wi+H*F,F,f);gelu(f,T*F);mul(f,T,F,wd,wd+H*F,H,q);for(int i=0;i<T*H;i++)x[i]+=q[i];ln(x,T,n2,n2+H);}
 for(int b=0;b<B;b++){float*y=x+st[b]*H,s=0;for(int i=0;i<H;i++)s+=y[i]*y[i];s=1/sqrtf(s);for(int i=0;i<H;i++)out[b*H+i]=y[i]*s;}free(x);free(q);free(k);free(v);free(o);free(f);free(a);}
int main(int c,char**a){W=rd("w.bin");int*t=rd(a[1]),n=t[0];long*at=malloc(8*n+8);at[0]=1+n;for(int i=0;i<n;i++)at[i+1]=at[i]+t[1+i];float*o=malloc(4L*n*H);int d=0;
#pragma omp parallel for schedule(dynamic,1)
 for(int i=0;i<n;i+=16){enc(t+at[i],t+1+i,n-i<16?n-i:16,o+(long)i*H);
#pragma omp atomic
 d++;}
 FILE*f=fopen(a[2],"wb");fwrite(o,4,(long)n*H,f);fclose(f);}
