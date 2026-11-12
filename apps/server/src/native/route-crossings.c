/* Pointer/integer ABI only: compiled once per worker by Bun's bundled C compiler.
 * Geometry is packed by JavaScript in binary64; no fast-math or floating ABI.
 * An uncertain distance boundary returns -1 for the JavaScript reference. */
#define S 18
#define MIN(a,b) ((a)<(b)?(a):(b))
#define MAX(a,b) ((a)>(b)?(a):(b))
static double absd(double x) { return x < 0 ? -x : x; }
int count_routes(const double *s, int n, int *work) {
  int i,j,w,k,lo,mid,hi,a,b,count=0;
  int *order=work, *tmp=work+n, *swap;
  for(i=0;i<n;i++) order[i]=i;
  for(w=1;w<n;w*=2) {
    for(lo=0;lo<n;lo+=2*w) {
      mid=MIN(lo+w,n); hi=MIN(lo+2*w,n); a=lo;b=mid;
      for(k=lo;k<hi;k++) {
        if(a<mid && (b>=hi || s[order[a]*S+2]<=s[order[b]*S+2])) tmp[k]=order[a++];
        else tmp[k]=order[b++];
      }
    }
    swap=order;order=tmp;tmp=swap;
  }
  for(i=0;i<n;i++) {
    const double *x=s+order[i]*S;
    for(j=i+1;j<n;j++) {
      const double *y=s+order[j]*S, *h, *v;
      volatile double d,dx,dy,xx,yy,sum;
      if(y[2]>x[12]) break;
      /* Match both the sweep's grouped margin and consider's sequential margin. */
      if(x[5]<y[13] || y[5]<x[13]) continue;
      if(x[7]==y[7] || (!x[9]&&!y[9]) || (x[8]>=0 && x[8]==y[8])) continue;
      if(x[3]<y[10] || y[3]<x[10] || x[5]<y[11] || y[5]<x[11]) continue;
      if(x[6]!=y[6]) {
        h=x[6]?x:y;v=x[6]?y:x;
        if(v[0]>=h[14] && v[0]<=h[15] && h[1]>=v[16] && h[1]<=v[17]) { count++;continue; }
        dx=MAX(h[2],MIN(v[0],h[3]))-v[0];
        dy=h[1]-MAX(v[4],MIN(h[1],v[5]));
      } else if(x[6]) {
        d=x[1]-y[1];
        if(absd(d)<0.0001) { d=MIN(x[3],y[3])-MAX(x[2],y[2]);if(d>=-0.001){count++;continue;} }
        dx=x[3]<y[2]?x[3]-y[2]:(y[3]<x[2]?x[2]-y[3]:0);
        dy=x[1]-y[1];
      } else {
        d=x[0]-y[0];
        if(absd(d)<0.0001) { d=MIN(x[5],y[5])-MAX(x[4],y[4]);if(d>=-0.001){count++;continue;} }
        dx=x[0]-y[0];
        dy=x[5]<y[4]?x[5]-y[4]:(y[5]<x[4]?x[4]-y[5]:0);
      }
      if(dx==0 || dy==0) { d=absd(dx==0?dy:dx);if(d>0.0001 && d<=4)count++;continue; }
      xx=dx*dx;yy=dy*dy;sum=xx+yy;
      /* Conservative bands avoid replacing Math.hypot's rounding at a boundary. */
      if((sum>=1e-8-1e-18 && sum<=1e-8+1e-18) || (sum>=16-1e-10 && sum<=16+1e-10))return -1;
      if(sum>1e-8 && sum<16) count++;
    }
  }
  return count;
}
