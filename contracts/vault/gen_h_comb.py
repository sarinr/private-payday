r=0x30644e72e131a029b85045b68181585d2833e84879b9709143e1f593f0000001
H=(0x054aa86a73cb8a34525e5bbed6e43ba1198e860f5f3950268f71df4591bde402,0x209dcfbf2cfb57f9f6046f44d71ac6faf87254afc7407c04eb621a6287cac126)
def add(a,b):
    if a is None:return b
    if b is None:return a
    if a[0]==b[0]:
        if (a[1]+b[1])%r==0:return None
        l=3*a[0]*a[0]*pow(2*a[1],-1,r)%r
    else:l=(b[1]-a[1])*pow(b[0]-a[0],-1,r)%r
    x=(l*l-a[0]-b[0])%r;return x,(l*(a[0]-x)-a[1])%r
assert (H[1]**2-H[0]**3+17)%r==0
W=4;D=64
b=[H]
for j in range(1,W):
    p=b[-1]
    for _ in range(D):p=add(p,p)
    b.append(p)
out=b''
for i in range(1,1<<W):
    p=None
    for j in range(W):
        if i>>j&1:p=add(p,b[j])
    out+=p[0].to_bytes(32,'big')+p[1].to_bytes(32,'big')
open('src/h_comb.bin','wb').write(out);print(len(out))
