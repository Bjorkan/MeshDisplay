"""Run in Blender 4.x/5.x: blender -b --python src/prepare_blender.py
Pass -- --render to render PNGs too; --only NAME to build only selected scene(s).
Creates native .blend files locally, importing the actual delivered GLBs.
"""
import argparse, json, math, sys
from pathlib import Path
import bpy
from mathutils import Vector, Matrix
ROOT=Path(__file__).resolve().parents[1]
GLB=ROOT/'glb'; BLEND=ROOT/'blend'; RENDERS=ROOT/'renders'
BLEND.mkdir(exist_ok=True); RENDERS.mkdir(exist_ok=True)
NODES=json.loads((ROOT/'manifest.json').read_text())['models'];PACKETS=json.loads((ROOT/'packet_manifest.json').read_text())['models']
parser=argparse.ArgumentParser();parser.add_argument('--render',action='store_true');parser.add_argument('--only',nargs='+');parser.add_argument('--resolution',type=int,default=1200);parser.add_argument('--exposure',type=float,default=0.0,help='Additional exposure in stops');parser.add_argument('--samples',type=int,default=64);args=parser.parse_args(sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else [])

def setup():
 bpy.ops.wm.read_factory_settings(use_empty=True)
 s=bpy.context.scene;s.unit_settings.system='METRIC';s.unit_settings.scale_length=1
 try:s.render.engine='CYCLES';s.cycles.samples=args.samples;s.cycles.use_denoising=True
 except Exception:s.render.engine='BLENDER_EEVEE_NEXT'
 s.render.resolution_x=args.resolution;s.render.resolution_y=args.resolution;s.render.resolution_percentage=100;s.render.image_settings.file_format='PNG';s.render.film_transparent=False
 s.world=bpy.data.worlds.new('Warm neutral studio');s.world.use_nodes=True;s.world.node_tree.nodes['Background'].inputs[0].default_value=(.42,.39,.35,1);s.world.node_tree.nodes['Background'].inputs[1].default_value=.24
 try:
  s.view_settings.view_transform='AgX'
  s.view_settings.look='AgX - Medium High Contrast'
 except Exception:pass
 s.view_settings.exposure=-.65+args.exposure
 bpy.context.preferences.filepaths.save_version=0
 return s

def import_asset(name,collection_name=None,offset=None,rotation=0):
 before=set(bpy.data.objects);bpy.ops.import_scene.gltf(filepath=str(GLB/(name+'.glb')));objects=list(set(bpy.data.objects)-before)
 coll=bpy.data.collections.new(collection_name or name);bpy.context.scene.collection.children.link(coll)
 root=bpy.data.objects.new((collection_name or name)+'_placement',None);coll.objects.link(root)
 for o in objects:
  for old in list(o.users_collection):old.objects.unlink(o)
  coll.objects.link(o)
  if o.parent is None:o.parent=root
 root.rotation_euler.z=rotation
 if offset is not None:root.location=offset
 bpy.context.view_layer.update()
 return coll,root,objects

def mesh_bounds(objects):
 pts=[o.matrix_world@Vector(c) for o in objects if o.type=='MESH' for c in o.bound_box]
 if not pts:raise RuntimeError('No mesh bounds')
 return Vector(tuple(min(p[i] for p in pts) for i in range(3))),Vector(tuple(max(p[i] for p in pts) for i in range(3)))
def studio_material():
 m=bpy.data.materials.new('Warm limestone backdrop');m.diffuse_color=(.47,.40,.31,1);m.use_nodes=True;m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value=m.diffuse_color;m.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value=.9;return m

def point(o,target):o.rotation_euler=(Vector(target)-o.location).to_track_quat('-Z','Y').to_euler()
def studio(objects,front,az=30,elev=26,aspect=1.0,backdrop=True):
 s=bpy.context.scene;lo,hi=mesh_bounds(objects);center=(lo+hi)/2;span=max(hi-lo);floor=lo.z-.015*span
 s.render.resolution_y=max(1,round(args.resolution/aspect))
 if backdrop:
  bpy.ops.mesh.primitive_plane_add(size=span*200,location=(center.x,center.y,floor));plane=bpy.context.object;plane.name='Studio floor (not asset)';plane.data.materials.append(studio_material())
 forward=Vector((1,0,0) if front=='X' else (0,-1,0));right=Vector((-forward.y,forward.x,0));a=math.radians(az);e=math.radians(elev);direction=(forward*math.cos(a)+right*math.sin(a))*math.cos(e)+Vector((0,0,math.sin(e)))
 bpy.ops.object.camera_add(location=center+direction*span*4);cam=bpy.context.object;cam.name='Map-camera';cam.data.type='ORTHO';point(cam,center);s.camera=cam
 # Project all model bounding points into camera space for precise orthographic framing.
 bpy.context.view_layer.update();inv=cam.matrix_world.inverted();pts=[inv@(o.matrix_world@Vector(c)) for o in objects if o.type=='MESH' for c in o.bound_box];w=max(p.x for p in pts)-min(p.x for p in pts);h=max(p.y for p in pts)-min(p.y for p in pts);cam.data.ortho_scale=max(w,h*aspect)*1.16
 cam.data.clip_end=max(100,span*40)
 for name,vec,power,size in [('Key',forward-right*.7+Vector((0,0,1.8)),145,2.4),('Fill',forward+right*1.6+Vector((0,0,1.1)),48,2.4),('Rim',-forward+Vector((0,0,1.8)),85,1.5)]:
  bpy.ops.object.light_add(type='AREA',location=center+vec*span);l=bpy.context.object;l.name=name;l.data.energy=power*span**2;l.data.shape='DISK';l.data.size=size*span;point(l,center)
 return cam

def save(name):
 bpy.context.scene.render.filepath='//../renders/'+name+'.png'
 bpy.ops.wm.save_as_mainfile(filepath=str(BLEND/(name+'.blend')),relative_remap=False)
 if args.render:bpy.ops.render.render(write_still=True)

def selected(name):return not args.only or name in args.only

VALID=set(NODES)|set(PACKETS)|{'observer_cable','node_overview','packet_overview'}|{name+'_with_observer' for name in ('repeater','room_server','companion')}
if args.only and set(args.only)-VALID:parser.error('Unknown scene(s): '+', '.join(sorted(set(args.only)-VALID)))
if args.resolution<64 or args.samples<1:parser.error('Resolution must be >=64 and samples >=1')

def gltf_to_blender(p):return Vector((p[0],-p[2],p[1]))

for name in NODES:
 if not selected(name):continue
 setup();visible=[]
 for lod in range(3):
  coll,root,objects=import_asset(name+'_lod'+str(lod))
  if lod==0:visible=objects
  else:coll.hide_render=True;coll.hide_viewport=True
 studio(visible,'X');save(name)
for name in PACKETS:
 if not selected(name):continue
 setup();_,_,objects=import_asset(name);studio(objects,'Z');save(name)
if selected('observer_cable'):
 setup();_,_,objects=import_asset('observer_cable');studio(objects,'Z');save('observer_cable')
# Paired scenes: attach a reusable cable at real GLB ports, not a floating visual approximation.
for name in ('repeater','room_server','companion'):
 pair=name+'_with_observer'
 if not selected(pair):continue
 setup();_,_,main=import_asset(name+'_lod0');_,cr,cable=import_asset('observer_cable',rotation=math.pi/2)
 cable_info=json.loads((ROOT/'manifest.json').read_text())['accessories']['observer_cable']['anchors'];p0=gltf_to_blender(NODES[name]['reference_points']['cable_port']);start=gltf_to_blender(cable_info['cable_start']);end=gltf_to_blender(cable_info['cable_end']);rot=Matrix.Rotation(math.pi/2,3,'Z');cr.location=p0-rot@start;finish=cr.location+rot@end
 obs_offset=finish-gltf_to_blender(NODES['observer']['reference_points']['cable_port']);_,obroot,obs=import_asset('observer_lod0',offset=obs_offset);bpy.context.view_layer.update()
 assert abs(obs_offset.z)<1e-6,'Observer must be grounded'
 studio(main+obs+cable,'X',az=20,elev=26,aspect=1.5);save(pair)
# Entire node collection at its actual shared scale. Four independent sculptures.
if selected('node_overview'):
 setup();objects=[]
 for i,name in enumerate(('repeater','room_server','companion','observer')):
  _,_,o=import_asset(name+'_lod0',offset=(0,(i-1.5)*2.65,0));objects+=o
 studio(objects,'X',az=8,elev=22,aspect=2.7);save('node_overview')
# Packet overview: 4-column physical grid, normalised 0.4 m extents.
if selected('packet_overview'):
 setup();objects=[]
 for i,name in enumerate(PACKETS):
  _,_,o=import_asset(name,offset=((i%4-1.5)*.62,0,(1.5-i//4)*.60));objects+=o
 studio(objects,'Z',az=9,elev=12,backdrop=False);save('packet_overview')
print('Prepared Blender scenes in',BLEND)
