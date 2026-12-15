"""Independent GLB audit (standard library only). Checks geometry, anchors, sizes and counts.
Voxel face connectivity is checked separately on authoring cells, not claimed as GLB manifoldness.
"""
import json,struct,math,hashlib
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
N=json.loads((ROOT/'manifest.json').read_text());P=json.loads((ROOT/'packet_manifest.json').read_text());V=json.loads((ROOT/'src/voxel_cells.json').read_text())
items={k+'_'+l:x for k,m in N['models'].items() for l,x in m['lods'].items()};items.update(P['models']);items.update(N['accessories'])
def components(cells):
 s={tuple(p[:3]) for p in cells};counts=[]
 while s:
  q=[s.pop()];count=0
  while q:
   p=q.pop();count+=1
   for a in range(3):
    for sign in (-1,1):
     n=list(p);n[a]+=sign;n=tuple(n)
     if n in s:s.remove(n);q.append(n)
  counts.append(count)
 return sorted(counts,reverse=True)
def audit(name,m):
 b=(ROOT/'glb'/m['file']).read_bytes();assert struct.unpack_from('<4sII',b)==(b'glTF',2,len(b));j,t=struct.unpack_from('<I4s',b,12);assert t==b'JSON';d=json.loads(b[20:20+j]);l,t=struct.unpack_from('<I4s',b,20+j);assert t==b'BIN\0' and l+28+j==len(b);buf=b[28+j:];assert 'images' not in d and all('uri' not in x for x in d['buffers']);assert hashlib.sha256(b).hexdigest()==m['sha256']
 def get(i):
  a=d['accessors'][i];v=d['bufferViews'][a['bufferView']];k={'SCALAR':1,'VEC3':3,'VEC4':4}[a['type']];fmt={5125:'I',5126:'f'}[a['componentType']];n=a['count']*k;off=v.get('byteOffset',0)+a.get('byteOffset',0);assert off+4*n<=v.get('byteOffset',0)+v['byteLength']<=len(buf);val=struct.unpack_from('<'+fmt*n,buf,off);return [val[i:i+k] for i in range(0,n,k)]
 pts=[];tris=verts=prims=0
 for mesh in d['meshes']:
  for p in mesh['primitives']:
   prims+=1;pos=get(p['attributes']['POSITION']);norm=get(p['attributes']['NORMAL']);col=get(p['attributes']['COLOR_0']);ind=[x[0] for x in get(p['indices'])];assert len(pos)==len(norm)==len(col);assert all(math.isfinite(x) for r in pos+norm+col for x in r);assert all(abs(sum(x*x for x in r)-1)<1e-5 for r in norm);assert all(0<=x<=1 for r in col for x in r);assert len(ind)%3==0 and max(ind)<len(pos)
   for i in range(0,len(ind),3):
    ids=ind[i:i+3];a,b_,c=[pos[k] for k in ids];u=[b_[k]-a[k] for k in range(3)];v=[c[k]-a[k] for k in range(3)];cross=(u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]);assert sum(x*x for x in cross)>1e-16;assert sum(cross[k]*norm[ids[0]][k] for k in range(3))>0
   pts+=pos;tris+=len(ind)//3;verts+=len(pos)
 lo=[min(p[i] for p in pts) for i in range(3)];hi=[max(p[i] for p in pts) for i in range(3)];assert (tris,verts,prims,len(b))==(m['triangles'],m['vertices'],m['primitives'],m['file_bytes']);assert all(abs(x-y)<1e-5 for x,y in zip(lo+hi,sum(m['bounds'],[])))
 for k,a in m.get('anchors',{}).items():assert any(n['name']==k and all(abs(x-y)<1e-6 for x,y in zip(n['translation'],a)) for n in d['nodes'])
 if name.startswith('packet_'):assert abs(max(hi[i]-lo[i] for i in range(3))-.4)<1e-6;assert max(abs(hi[i]+lo[i]) for i in range(3))<1e-6
 elif '_lod' in name:assert abs(lo[1])<1e-6 and abs(hi[1]-(1 if name.startswith('observer') else 2))<1e-6
 comp=components(V[name]);assert len(comp)==(2 if name=='packet_request' else 1),(name,comp)
 return {'status':'PASS','triangles':tris,'vertices':verts,'primitives':prims,'file_bytes':len(b),'voxel_face_connected_components':comp}
results={};errors={}
for name,m in items.items():
 try:results[name]=audit(name,m);print('PASS',name)
 except Exception as e:errors[name]=repr(e);print('FAIL',name,repr(e))
# Cross-LOD contract and all three cable pair layouts, checked independently of previews.
layout={}
for name,model in N['models'].items():
 for lod,asset in model['lods'].items():
  assert asset['anchors']==model['reference_points'],(name,lod,'LOD anchor mismatch')
  assert abs(asset['dimensions'][1]-model['height_m'])<1e-6
 for k in ('mount_base','antenna_tip','antenna_center','label_anchor','cable_port'):assert k in model['reference_points']
# GLB Y rotation +90: (x,y,z)->(z,y,-x).
rot=lambda p:(p[2],p[1],-p[0])
ca=N['accessories']['observer_cable']['anchors'];sa=rot(ca['cable_start']);ea=rot(ca['cable_end']);op=N['models']['observer']['reference_points']['cable_port']
for name in ('repeater','room_server','companion'):
 port=N['models'][name]['reference_points']['cable_port'];shift=[port[i]-sa[i] for i in range(3)];end=[shift[i]+ea[i] for i in range(3)];obs=[end[i]-op[i] for i in range(3)]
 assert abs(obs[1])<1e-7,(name,'Observer base not grounded')
 assert abs(shift[1])<1e-7,(name,'Cable trough not grounded')
 layout[name]={'cable_translation':shift,'observer_translation':obs,'grounded':True}
report={'cross_lod_anchors':'PASS','flat_ground_cable_layouts':layout,'passed':len(results),'failed':errors,'results':results,'scope':'GLB binary geometry, winding, normals, index ranges, colors, bounds, SHA-256, named anchors, measured counts, no external dependencies; separate face-connected authoring voxel check. Not a manifoldness or WebGL/Blender render test.'}
(ROOT/'verification.json').write_text(json.dumps(report,indent=2));assert not errors,errors
