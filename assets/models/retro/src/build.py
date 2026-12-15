#!/usr/bin/env python3
"""Pure-Python reproducible voxel asset builder. Coordinates: X right, Y up, Z front.
No Blender required for GLB creation. Blender preparation script imports the output.
"""
import collections, json, math, struct, pathlib, hashlib
ROOT=pathlib.Path(__file__).resolve().parents[1]
GLB=ROOT/'glb'; GLB.mkdir(exist_ok=True)
PALETTE={'ivory':'E1CAA1','cream':'F4E3BD','paper_seam':'BDA37D','stone':'C8B99A','stone_dark':'A99B80','stone_light':'D9CCAD','ochre':'DDA33D','gold':'F7C35C','rust':'B25231','rust_dark':'87432F','teal':'397D85','petrol':'286171','sage':'79A399','darkteal':'284B4C','green':'639C50','green_dark':'487440','plum':'9A628C','plum_dark':'714762','graphite':'414B47','dark':'283632','brown':'765440','grey':'899388','grey_dark':'606C62','screen':'263C2E','lcd':'A9C67B','phosphor':'9BE975','lamp':'FFE097','metal':'BDAC82','water':'95CBD0'}
EM={'phosphor','lamp'}
def lin(v):
 c=v/255; return c/12.92 if c<=.04045 else ((c+.055)/1.055)**2.4
def rgba(k):return [lin(int(PALETTE[k][i:i+2],16)) for i in (0,2,4)]+[1.]
class V:
 def __init__(self):self.c={}
 def b(self,x0,x1,y0,y1,z0,z1,m):
  for x in range(x0,x1+1):
   for y in range(y0,y1+1):
    for z in range(z0,z1+1):self.c[x,y,z]=m
  return self
 def cut(self,x0,x1,y0,y1,z0,z1):
  for x in range(x0,x1+1):
   for y in range(y0,y1+1):
    for z in range(z0,z1+1):self.c.pop((x,y,z),None)
 def stamp(self,rows,x,y,z0,z1,m,scale=1):
  for r,row in enumerate(rows):
   for i,k in enumerate(row):
    if k not in '. 0':self.b(x+i*scale,x+(i+1)*scale-1,y+(len(rows)-1-r)*scale,y+(len(rows)-r)*scale-1,z0,z1,m)
  return self
 def rounded(self,x0,x1,y0,y1,z0,z1,m,c=1):
  for x in range(x0,x1+1):
   for y in range(y0,y1+1):
    if min(x-x0,x1-x)+min(y-y0,y1-y)>=c:self.b(x,x,y,y,z0,z1,m)
  return self
 def disk(self,cx,cy,r,z0,z1,m,rinner=0):
  for x in range(math.floor(cx-r),math.ceil(cx+r)+1):
   for y in range(math.floor(cy-r),math.ceil(cy+r)+1):
    d=math.hypot(x-cx,y-cy)
    if rinner<=d<=r:self.b(x,x,y,y,z0,z1,m)
  return self
 def rod(self,pts,m,w=1):
  # Manhattan-connected polyline, stepping one axis at a time
  for a,b in zip(pts,pts[1:]):
   p=list(a); self.b(p[0],p[0]+w-1,p[1],p[1]+w-1,p[2],p[2]+w-1,m)
   while tuple(p)!=tuple(b):
    axis=max(range(3),key=lambda j:abs(b[j]-p[j])); p[axis]+=1 if b[axis]>p[axis] else -1
    self.b(p[0],p[0]+w-1,p[1],p[1]+w-1,p[2],p[2]+w-1,m)
  return self
 def bounds(self):return tuple(min(p[i] for p in self.c) for i in range(3)),tuple(max(p[i] for p in self.c)+1 for i in range(3))

def plinth(v,w,d,lod):
 v.b(-w,w-1,0,1,-d,d-1,'stone_dark');v.b(-w,w-1,2,3,-d,d-1,'stone');v.b(-w+1,w-2,4,4,-d+1,d-2,'stone_light')
 if lod==0:
  # Sparse masonry bands, flush with the surface, never individual cube seams everywhere.
  for x in range(-w+3,w-1,6):v.b(x,x,2,2,d-1,d-1,'stone_dark')
 return v

def port(v,x,y,z,side=1,lod=0):
 # Connector face perpendicular to X, centre on cell boundary at x+1 (or x).
 v.b(x-1,x+1,y-2,y+2,z-2,z+2,'rust_dark');v.b(x+side,x+side,y-1,y+1,z-1,z+1,'ochre')
 v.b(x+side*2,x+side*2,y,y,z,z,'gold')
 return ((x+(3 if side==1 else -2))*.05,(y+.5)*.05,(z+.5)*.05)

def repeater(lod):
 v=plinth(V(),14,9,lod)
 v.b(-9,8,5,7,-6,5,'graphite');v.b(-8,7,8,17,-5,4,'petrol');v.b(-7,6,18,19,-4,3,'teal')
 v.b(-6,5,10,15,5,5,'darkteal');v.b(-4,3,11,14,6,6,'lamp')
 if lod==0:
  v.b(-7,-6,9,16,5,5,'teal');v.b(5,6,9,16,5,5,'teal');v.b(-5,4,16,16,5,5,'ochre')
 v.b(-4,3,20,21,-3,2,'ochre');v.b(-2,1,22,29,-1,1,'graphite');v.b(-3,2,29,34,-2,2,'ochre');v.b(-2,1,30,33,3,3,'lamp')
 # Parentheses-like RF lobes. Thick continuous pixel strokes, not detached diagonal dots.
 # Each arc is an angular U (opening toward the centre); support web behind.
 for side in (-1,1):
  for k,pts in enumerate([[(6,37),(8,35),(9,32),(9,28),(8,25),(6,23)],[(11,39),(14,37),(16,34),(17,31),(17,27),(16,24),(14,21),(11,19)]]):
   if lod==2 and k==0:continue
   # thicker outside crown and keep exactly 40 cells tall
   for (x,y),(xx,yy) in zip(pts,pts[1:]):
    steps=max(abs(xx-x),abs(yy-y));
    for t in range(steps+1):
     px=side*round(x+(xx-x)*t/steps);py=round(y+(yy-y)*t/steps)
     v.b(px-1,px+1,max(0,py-1),min(39,py+1),-2,0,'teal' if k==0 else 'petrol')
   # low contrast physical rear mount at lower ends
   px=side*pts[-1][0]; py=pts[-1][1]
   v.rod([(px,py,-3),(px,py,-4),(0,py,-4),(0,24,-4),(0,24,-1)],'darkteal',2)
 cp=port(v,10,7,2,1,lod)
 return v,cp

def bubble(v,x,y,z,w,h,depth,m,dot,lod,tail_right=False):
 v.rounded(x,x+w-1,y,y+h-1,z,z+depth-1,m,2 if lod<2 else 1)
 tx=x+w-6 if tail_right else x+3
 # integral stair-stepped tail, connected to the lower face
 v.b(tx,tx+4,y-2,y,z,z+depth-1,m);v.b(tx+(2 if tail_right else 0),tx+(4 if tail_right else 2),y-4,y-3,z,z+depth-1,m)
 if lod<2:
  for j in range(3):
   xx=x+w//2-5+j*4
   v.b(xx,xx+1,y+h//2-1,y+h//2,z+depth,z+depth,dot)
  # matching rear face, aids view from opposite side
  if lod==0:
   for j in range(3):
    xx=x+w//2-5+j*4;v.b(xx,xx+1,y+h//2-1,y+h//2,z-1,z-1,dot)

def room(lod):
 v=plinth(V(),15,9,lod)
 v.b(-11,10,5,7,-6,5,'graphite');v.b(-10,9,8,15,-5,4,'darkteal');v.b(-11,10,16,17,-6,5,'sage')
 for y in ([10,13] if lod<2 else [11]):
  v.b(-8,7,y,y+1,5,5,'graphite');v.b(-6,5,y,y,6,6,'lamp')
 v.b(-6,-3,18,27,0,2,'graphite');v.b(5,8,18,29,-3,-1,'darkteal')
 # Two large overlapping but separate depth layers, attached to mounts.
 bubble(v,0,24,-5,19,16,6,'teal','cream',lod,True)
 bubble(v,-18,21,0,23,16,6,'ivory','darkteal',lod)
 cp=port(v,12,7,2,1,lod);return v,cp

def companion(lod):
 v=plinth(V(),12,9,lod)
 v.b(-8,7,5,8,-5,4,'darkteal');v.rounded(-10,9,8,31,-5,4,'rust',2)
 v.b(-8,7,9,29,5,5,'rust_dark');v.rounded(-7,6,10,28,6,6,'rust',1)
 v.b(-7,6,22,27,7,7,'graphite');v.b(-5,4,23,26,8,8,'lcd')
 if lod==0:
  for x in (-4,-1,2):v.b(x,x,24,25,9,9,'sage')
 for x in (-5,0,5):
  for y in ([13,17] if lod<2 else [15]):v.b(x-1,x+1,y,y+1,7,7,'cream')
 v.b(-11,-10,17,24,-2,2,'graphite');v.b(-8,-5,31,32,-2,1,'ochre');v.b(5,7,31,32,-2,1,'graphite');v.b(5,6,33,38,-1,0,'graphite');v.b(4,7,39,39,-2,1,'ochre')
 if lod==0:
  for y in (12,15,18,21):v.b(-5,5,y,y,-6,-6,'rust_dark')
 cp=port(v,10,7,2,1,lod);return v,cp
FONT={'M':['10001','11011','10101','10001','10001'],'Q':['0110','1001','1001','1011','0111'],'T':['111','010','010','010','010']}
def observer(lod):
 # Compact upright CRT terminal rather than a very wide horizontal display.
 # Existing cable anchor and height are preserved on every LOD.
 v=plinth(V(),13,10,lod)
 v.b(-10,9,5,6,-6,7,'ivory');v.b(-9,8,7,8,-5,8,'stone_dark')
 v.rounded(-10,10,9,19,-7,3,'ivory',1)
 v.b(-9,9,10,18,4,4,'stone_light');v.b(-9,9,11,17,5,5,'screen')
 v.b(-9,9,9,9,4,5,'cream');v.b(-9,9,19,19,-5,2,'cream')
 if lod==0:
  x=-9
  for ch in 'MQTT':
   v.stamp(FONT[ch],x,12,6,6,'phosphor');x+=len(FONT[ch][0])+1
  for x in range(-7,4,3):v.b(x,x+1,7,7,9,9,'graphite')
  for y in (12,14,16):v.b(-7,7,y,y,-8,-8,'stone_dark')
 elif lod==1:
  v.b(-7,-3,13,15,6,6,'phosphor');v.b(1,6,13,15,6,6,'phosphor')
 v.b(5,7,7,8,8,9,'rust');v.b(8,9,7,7,8,9,'ochre')
 v.b(-12,-10,5,8,0,4,'stone_dark')
 cp=port(v,-13,7,2,-1,lod);return v,cp

# Packet masks use deliberate pixel-art contours. They are authored independently from the node shapes.
# Pixel mask sampled from the DejaVu Sans Bold question-mark silhouette,
# then stored as data so regeneration has no external font dependency.
QUESTION=['..########.....','..##########...','..###########..','..##....#####..','.........####..','........#####..','........#####..','.......#####...','......#####....','.....#####.....','.....####......','....#####......','...............','...............','....#####......','....#####......','....#####......','....#####......','....#####......']
CHECK=['..............##','.............###','............####','...........####.','..........####..','.........####...','##......####....','###....####.....','####..####......','.########.......','..######........','...####.........','....##..........']
ARROW=['.....##........','....###........','...####........','..############.','.##############','################','..####......###','...###......###','....##......###','............###','............###']
def req():return V().stamp(QUESTION,0,0,0,1,'ochre')
def ack():return V().stamp(CHECK,0,0,0,1,'green')
def response():return V().stamp(ARROW,0,0,0,1,'petrol')
def text():
 # Thin paper body, distinctly coloured fold, surface seams, small wax seal.
 v=V().rounded(-16,15,-10,10,0,1,'ivory',1)
 for x in range(-15,15):
  for y in range(-9,10):
   if y>=1+int(abs(x+.5)*.57):v.b(x,x,y,y,2,2,'cream')
   elif y==int(abs(x+.5)*.57):v.b(x,x,y,y,2,2,'paper_seam')
 # Lower folded corners marked on the surface, not tall protruding ribs.
 for x in range(-15,15):
  y=-9+int((15-abs(x+.5))*.58)
  v.b(x,x,y,y,2,2,'paper_seam')
 v.rounded(-3,2,-2,3,2,2,'rust_dark',1);v.rounded(-2,1,-1,2,3,3,'rust',1)
 v.b(-1,0,0,1,3,3,'rust_dark')
 return v

def advert():
 v=V()
 # Horn along X, wide opening at -X. Square-stepped octagonal cross sections.
 for x in range(-10,7):
  r=6 if x<=-8 else 5 if x<=-6 else 4 if x<=-3 else 3 if x<=1 else 2
  for y in range(-r,r+1):
   for z in range(-r,r+1):
    if abs(y)+abs(z)>r*1.5:continue
    inside=abs(y)<=r-2 and abs(z)<=r-2 and abs(y)+abs(z)<=(r-2)*1.5
    if x<-8 or x<2:
     if inside:continue
    v.c[x,y,z]='cream' if x<=-8 else 'ochre'
 v.b(2,5,-2,2,-2,2,'darkteal');v.b(6,8,-1,1,-1,1,'petrol')
 v.b(0,3,-7,-3,-1,1,'graphite');v.b(0,2,-8,-7,-1,1,'rust_dark');v.b(-1,-1,-5,-4,0,1,'rust');v.c={(-x,y,-z):m for (x,y,z),m in v.c.items()};return v

def group_text():
 v=V();bubble(v,0,1,-3,14,11,4,'teal','cream',0,True);bubble(v,-11,-4,0,16,12,4,'ivory','darkteal',0);return v

def group_data():
 v=V().rounded(-10,9,-6,6,-2,2,'petrol',1);v.b(-8,7,1,5,3,3,'ivory');v.b(-7,6,3,3,4,4,'rust');v.b(-8,7,-3,0,3,3,'dark');
 for x in (-5,4):v.disk(x,-1,2.4,4,4,'cream');v.disk(x,-1,1,4,4,'dark')
 v.b(-6,5,-5,-4,3,3,'darkteal');
 for x in (-5,0,5):v.b(x,x,-5,-5,4,4,'graphite')
 for x in (-9,8):
  for y in (-5,5):v.b(x,x,y,y,3,3,'metal')
 return v

def anonymous():
 rows=['##............##','####........####','################','################','###....##....###','###....##....###','.##....##....##.','.##############.','..#####..#####..','...###....###...']
 v=V().stamp(rows,-8,-4,-1,1,'plum');v.b(-1,0,0,1,2,2,'plum_dark');return v

def path():
 v=V()
 def zz(x):return abs((x+10)%10-5)//2
 for x in range(-10,11):
  z=zz(x)
  for y in range(-6,7):
   land=((-8<=x<=-3 and -2<=y<=3) or (-2<=x<=5 and 1<=y<=4) or (4<=x<=8 and -4<=y<=0))
   v.b(x,x,y,y,z,z+1,'sage' if land else 'ivory')
 route=[(-8,-3),(-7,-3),(-6,-2),(-5,-1),(-4,-1),(-3,-1),(-2,0),(-1,1),(0,1),(1,1),(2,2),(3,3),(4,3),(5,3),(6,2),(7,2),(8,2)]
 for x,y in route:
  z=zz(x);v.b(x,x,y,y,z+1,z+1,'rust')
 for x,y,m in [(-8,-3,'petrol'),(8,2,'rust')]:
  z=zz(x);v.rounded(x-1,x+1,y-1,y+1,z+2,z+2,m,1);v.b(x,x,y,y,z+3,z+3,'cream')
 return v
def trace():
 v=V();v.disk(-2,3,7,-1,1,'graphite',5);v.disk(-2,3,4.9,0,0,'water');v.disk(-2,3,7,2,2,'metal',6);v.rod([(-7,-2,0),(-10,-5,0),(-13,-8,0)],'brown',2)
 v.rod([(0,2,1),(3,0,1),(5,-3,1),(8,-1,1)],'teal',1)
 for x,y in [(0,2),(5,-3),(8,-1)]:v.b(x-1,x+1,y-1,y+1,1,2,'ochre')
 return v

def multipart():
 v=V()
 for i,m in [(2,'rust'),(1,'ochre'),(0,'ivory')]:
  x=-8+i*4;y=-6+i*3;z=-i*2
  v.rounded(x,x+13,y,y+10,z,z+1,m,1)
  for yy in (y+3,y+6):v.b(x+2,x+10,yy,yy,z+2,z+2,'darkteal')
 return v

def control():
 v=V();v.disk(0,0,7.3,-1,1,'petrol',3.3)
 for x,y in [(0,8),(0,-8),(8,0),(-8,0),(6,6),(-6,6),(6,-6),(-6,-6)]:v.b(x-1,x+1,y-1,y+1,-1,1,'petrol')
 v.disk(0,0,4.8,2,2,'ochre',3.3);return v

def raw():
 v=V().rounded(-7,7,-5,5,-2,2,'graphite',1);v.rounded(-6,6,-4,4,3,3,'grey_dark',1)
 for y in (-4,-1,2,4):
  for s in (-1,1):
   v.b(min(s*7,s*10),max(s*7,s*10),y,y+1,-1,1,'metal');v.b(s*10,s*10,y,y+1,-3,-1,'ochre')
 v.b(-5,-4,2,3,4,4,'cream');v.b(-2,3,-1,-1,4,4,'grey');v.b(-2,2,1,1,4,4,'grey');return v

def unknown():
 v=V().rounded(-7,7,-7,7,-4,3,'grey_dark',1);v.rounded(-6,6,-6,6,4,4,'grey',1);v.rounded(-5,5,-5,5,5,5,'ivory',1)
 q=['.###.','##.##','...##','..##.','..#..','.....','..#..'];v.stamp(q,-2,-3,6,6,'ochre');return v
NODES={'repeater':repeater,'room_server':room,'companion':companion,'observer':observer}
PACKETS={'packet_request':('0x00',req),'packet_response':('0x01',response),'packet_text':('0x02',text),'packet_ack':('0x03',ack),'packet_advert':('0x04',advert),'packet_group_text':('0x05',group_text),'packet_group_data':('0x06',group_data),'packet_anonymous_request':('0x07',anonymous),'packet_path':('0x08',path),'packet_trace':('0x09',trace),'packet_multipart':('0x0A',multipart),'packet_control':('0x0B',control),'packet_raw':('0x0F',raw),'packet_unknown':('fallback',unknown)}

# Greedy meshing: only exposed faces. Merge same-material unit faces in plane.
# Vertices carry linear colors, opaque surfaces use one primitive, emissive accents another.
def faces(v):
 groups=collections.defaultdict(set)
 for p,m in v.c.items():
  for ax in range(3):
   oth=[i for i in range(3) if i!=ax]
   for s in (-1,1):
    n=list(p);n[ax]+=s
    if tuple(n) not in v.c:groups[ax,s,p[ax]+(s==1),m].add((p[oth[0]],p[oth[1]]))
 for (ax,s,plane,m),cells in sorted(groups.items()):
  a,b=[i for i in range(3) if i!=ax]
  while cells:
   u,w=min(cells);du=1;dv=1
   while (u+du,w) in cells:du+=1
   while all((u+i,w+dv) in cells for i in range(du)):dv+=1
   for i in range(du):
    for j in range(dv):cells.remove((u+i,w+j))
   q=[]
   for i,j in [(0,0),(du,0),(du,dv),(0,dv)]:
    p=[0,0,0];p[ax]=plane;p[a]=u+i;p[b]=w+j;q.append(tuple(p))
   if (1 if ax!=1 else -1)!=s:q=q[::-1]
   norm=[0,0,0];norm[ax]=s
   yield m,q,tuple(norm)

def export(name,v,target=None,node=False,anchors=None):
 lo,hi=v.bounds();scale=.05 if target is None else target/max(hi[i]-lo[i] for i in range(3));center=[0,0,0] if node or target is None else [(lo[i]+hi[i])/2 for i in range(3)]
 def transform(p):
  p=tuple((p[i]-center[i])*scale for i in range(3));return (p[2],p[1],-p[0]) if node else p
 def normal(p):return (p[2],p[1],-p[0]) if node else p
 data=bytearray();views=[];acc=[]
 def add(vals,fmt,typ,component,mins=None,maxs=None,target=None):
  while len(data)%4:data.append(0)
  off=len(data);data.extend(struct.pack('<'+fmt*len(vals),*vals));idx=len(views);view={'buffer':0,'byteOffset':off,'byteLength':len(data)-off}
  if target:view['target']=target
  views.append(view);a={'bufferView':idx,'componentType':component,'count':len(vals)//{'SCALAR':1,'VEC3':3,'VEC4':4}[typ],'type':typ}
  if mins is not None:a.update(min=mins,max=maxs)
  acc.append(a);return len(acc)-1
 geom=collections.defaultdict(lambda:[[],[],[],[]]); allp=[]; per_material=collections.Counter()
 for m,q,n in faces(v):
  g=geom[m if m in EM else "opaque"];i=len(g[0])//3
  for p in q:
   p=transform(p);allp.append(p);g[0].extend(p);g[1].extend(normal(n));g[2].extend(rgba(m))
  g[3].extend((i,i+1,i+2,i,i+2,i+3));per_material[m]+=2
 prim=[];materials=[];tr=verts=0
 for em,(p,n,c,ind) in sorted(geom.items()):
  mins=[min(p[i::3]) for i in range(3)];maxs=[max(p[i::3]) for i in range(3)];attrs={'POSITION':add(p,'f','VEC3',5126,mins,maxs,34962),'NORMAL':add(n,'f','VEC3',5126,target=34962),'COLOR_0':add(c,'f','VEC4',5126,target=34962)}
  mat={'name':'Voxel satin paint' if em=='opaque' else 'Voxel '+em,'pbrMetallicRoughness':{'baseColorFactor':[1,1,1,1],'metallicFactor':0,'roughnessFactor':.76 if em=='opaque' else .55}}
  if em!='opaque':mat['emissiveFactor']=[x*.45 for x in rgba(em)[:3]]
  materials.append(mat);prim.append({'attributes':attrs,'indices':add(ind,'I','SCALAR',5125,target=34963),'material':len(materials)-1,'mode':4});tr+=len(ind)//3;verts+=len(p)//3
 nodes=[{'name':name,'mesh':0}]
 for k,p in (anchors or {}).items():nodes.append({'name':k,'translation':list(p)})
 doc={'asset':{'version':'2.0','generator':'MeshDisplay voxel design builder'},'scene':0,'scenes':[{'nodes':list(range(len(nodes)))}],'nodes':nodes,'meshes':[{'name':name,'primitives':prim}],'materials':materials,'buffers':[{'byteLength':len(data)}],'bufferViews':views,'accessors':acc}
 js=json.dumps(doc,separators=(',',':')).encode();js+=b' '*(-len(js)%4);data.extend(b'\0'*(-len(data)%4));binary=struct.pack('<4sII',b'glTF',2,12+8+len(js)+8+len(data))+struct.pack('<I4s',len(js),b'JSON')+js+struct.pack('<I4s',len(data),b'BIN\0')+data
 path=GLB/(name+'.glb');path.write_bytes(binary)
 mn=[round(min(p[i] for p in allp),6) for i in range(3)];mx=[round(max(p[i] for p in allp),6) for i in range(3)]
 return dict(file=path.name,triangles=tr,vertices=verts,primitives=len(prim),file_bytes=len(binary),bounds=[mn,mx],dimensions=[round(mx[i]-mn[i],6) for i in range(3)],anchors=anchors or {},voxel_count=len(v.c),sha256=hashlib.sha256(binary).hexdigest())

def main():
 nodes={};packets={};voxeldata={}
 for name,fn in NODES.items():
  h=1 if name=='observer' else 2;centers={'repeater':1.2,'room_server':1.55,'companion':1,'observer':.6};lods={}
  for lod in range(3):
   v,cp=fn(lod);portpos=(cp[2],cp[1],-cp[0]);anchors={'mount_base':(0,0,0),'antenna_tip':(0,h,0),'antenna_center':(0,centers[name],0),'label_anchor':(0,h+(.2 if h==1 else .3),0),'cable_port':portpos}
   # Fixed bounds and anchors. All actual height comes from occupied voxels, not invisible markers.
   key=f'{name}_lod{lod}';lods['lod'+str(lod)]=export(key,v,node=True,anchors=anchors);voxeldata[key]=[[*p,m] for p,m in sorted(v.c.items())]
  nodes[name]={'lods':lods,'height_m':h,'forward':'+X','reference_points':anchors}
 for name,(code,fn) in PACKETS.items():
  v=fn();packets[name]={'payload':code,**export(name,v,target=.4),'forward':'+Z (horn mouth +X)' if name=='packet_advert' else '+Z'};voxeldata[name]=[[*p,m] for p,m in sorted(v.c.items())]
 # Cable ends at 0.375 m, equal to node cable ports. The trough rests on ground.
 v=V();v.rod([(0,7,0),(2,7,0),(3,4,0),(5,0,0),(8,0,0),(10,4,0),(12,7,0),(12,7,0)],'darkteal',2);v.b(0,1,6,8,0,1,'ochre');v.b(12,13,6,8,0,1,'ochre')
 cable=export('observer_cable',v,anchors={'cable_start':(0,.375,.05),'cable_end':(.70,.375,.05)});voxeldata['observer_cable']=[[ *p,m] for p,m in sorted(v.c.items())]
 (ROOT/'manifest.json').write_text(json.dumps({'units':'metres','coordinate_system':'glTF Y up','models':nodes,'accessories':{'observer_cable':cable}},indent=2));(ROOT/'packet_manifest.json').write_text(json.dumps({'normalized_max_dimension_m':.4,'models':packets},indent=2));(ROOT/'src'/'voxel_cells.json').write_text(json.dumps(voxeldata,separators=(',',':')))
 print('Exported',len(list(GLB.glob('*.glb'))),'GLBs')
if __name__=='__main__':main()
