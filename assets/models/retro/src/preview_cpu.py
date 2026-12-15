"""Independent orthographic preview of exported GLBs, using numpy/Pillow.
This is a simple diffuse diagnostic, not a Blender beauty render.
"""
import json,struct,math,pathlib
import numpy as np
from PIL import Image,ImageDraw,ImageFont
ROOT=pathlib.Path(__file__).resolve().parents[1]
def read(p):
 b=p.read_bytes(); n=struct.unpack_from('<I',b,12)[0];d=json.loads(b[20:20+n]);buf=b[28+n:]
 def acc(i):
  a=d['accessors'][i];v=d['bufferViews'][a['bufferView']];return np.frombuffer(buf,dtype={5126:'<f4',5125:'<u4'}[a['componentType']],count=a['count']*{'SCALAR':1,'VEC3':3,'VEC4':4}[a['type']],offset=v.get('byteOffset',0)+a.get('byteOffset',0)).reshape(a['count'],-1)
 return [(acc(q['attributes']['POSITION']),acc(q['attributes']['NORMAL']),acc(q['attributes']['COLOR_0']),acc(q['indices']).reshape(-1,3)) for q in d['meshes'][0]['primitives']]
def srgb(c):return np.where(c<=.0031308,12.92*c,1.055*np.maximum(c,0)**(1/2.4)-.055)
def render(parts,front='Z',az=32,el=27,size=420):
 # camera from +front, viewing across from right
 az,el=map(math.radians,(az,el));cam=np.array([math.sin(az)*math.cos(el),math.sin(el),math.cos(az)*math.cos(el)])
 if front=='X':cam=cam[[2,1,0]]*np.array([1,1,-1]);
 right=np.cross([0,1,0],cam);right/=np.linalg.norm(right);up=np.cross(cam,right);basis=np.stack([right,up,cam],axis=1)
 allp=np.concatenate([p@basis for p,n,c,f in parts]);lo=allp.min(0);hi=allp.max(0);s=size*.80/max(hi[0]-lo[0],hi[1]-lo[1]);mid=(lo+hi)/2
 rgb=np.zeros((size,size,3),np.uint8);rgb[:]=[241,234,222];zbuf=np.full((size,size),-np.inf)
 for p,n,c,f in parts:
  pp=p@basis;pp[:,:2]=(pp[:,:2]-mid[:2])*s;pp[:,0]+=size/2;pp[:,1]=size/2-pp[:,1]
  # only camera-facing triangles; Lambert directional light in camera coordinates
  nn=n@basis;light=np.array([-.45,.65,.6]);light/=np.linalg.norm(light)
  for tri in f:
   if nn[tri[0],2]<=0:continue
   pts=pp[tri];x0=max(0,int(np.floor(pts[:,0].min())));x1=min(size-1,int(np.ceil(pts[:,0].max())));y0=max(0,int(np.floor(pts[:,1].min())));y1=min(size-1,int(np.ceil(pts[:,1].max())))
   if x0>x1 or y0>y1:continue
   X,Y=np.meshgrid(np.arange(x0,x1+1)+.5,np.arange(y0,y1+1)+.5);a,b,d=pts;den=(b[1]-d[1])*(a[0]-d[0])+(d[0]-b[0])*(a[1]-d[1]);
   if abs(den)<1e-10:continue
   u=((b[1]-d[1])*(X-d[0])+(d[0]-b[0])*(Y-d[1]))/den;v=((d[1]-a[1])*(X-d[0])+(a[0]-d[0])*(Y-d[1]))/den;w=1-u-v;depth=u*a[2]+v*b[2]+w*d[2];zb=zbuf[y0:y1+1,x0:x1+1];mask=(u>=-1e-6)&(v>=-1e-6)&(w>=-1e-6)&(depth>zb)
   sh=.54+.52*max(0,np.dot(nn[tri[0]],light));col=np.clip(srgb(c[tri[0],:3]*sh)*255,0,255).astype(np.uint8);zb[mask]=depth[mask];rgb[y0:y1+1,x0:x1+1][mask]=col
 return Image.fromarray(rgb)
def main():
 p=ROOT/'previews';p.mkdir(exist_ok=True);font=ImageFont.load_default(size=20)
 for kind,files,cols,front in [('nodes',sorted((ROOT/'glb').glob('*_lod0.glb')),4,'X'),('packets',sorted((ROOT/'glb').glob('packet_*.glb')),4,'Z')]:
  tile=320;rows=math.ceil(len(files)/cols);sheet=Image.new('RGB',(cols*tile,rows*(tile+36)),(241,234,222));draw=ImageDraw.Draw(sheet)
  for i,f in enumerate(files):
   x=i%cols*tile;y=i//cols*(tile+36);sheet.paste(render(read(f),front,size=tile), (x,y));draw.text((x+12,y+tile),f.stem.replace('packet_','').replace('_lod0','').replace('_',' ').upper(),font=font,fill='#284b4c')
  sheet.save(p/(kind+'_diagnostic.jpg'),quality=92)
 # Same anchor alignment as Blender, in glTF coordinates.
 nodes=json.loads((ROOT/'manifest.json').read_text())
 cable_anchors=nodes['accessories']['observer_cable']['anchors']
 R=np.array([[0,0,1],[0,1,0],[-1,0,0]],dtype=float)
 def placed(parts,rot,offset):return [(pos@rot.T+offset,norm@rot.T,col,idx) for pos,norm,col,idx in parts]
 sheet=Image.new('RGB',(1260,456),(241,234,222));draw=ImageDraw.Draw(sheet)
 for i,name in enumerate(('repeater','room_server','companion')):
  start=np.array(nodes['models'][name]['reference_points']['cable_port']);off=start-R@np.array(cable_anchors['cable_start']);end=off+R@np.array(cable_anchors['cable_end']);obs=end-np.array(nodes['models']['observer']['reference_points']['cable_port'])
  parts=read(ROOT/'glb'/(name+'_lod0.glb'))+placed(read(ROOT/'glb'/'observer_cable.glb'),R,off)+placed(read(ROOT/'glb'/'observer_lod0.glb'),np.eye(3),obs)
  sheet.paste(render(parts,'X',az=20,el=26,size=420),(i*420,0));draw.text((i*420+12,422),name.replace('_',' ').upper()+' + OBSERVER',font=font,fill='#284b4c')
 sheet.save(p/'observer_pairs_diagnostic.jpg',quality=92)
if __name__=='__main__':main()
