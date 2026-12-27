"""Reproducible CediSmart studio model, a genuine 3D product asset.
Run: blender -b -t 4 -P scripts/model-product.py
The original screenshot is only the approved test-profile image.
"""
import bpy, sys, os, math
from mathutils import Vector
from math import pi,sin,cos
ROOT=os.getcwd()
ASSETS=os.path.join(ROOT,'assets/landing')
bpy.ops.object.select_all(action='SELECT');bpy.ops.object.delete(use_global=False)
def mat(name,color,metal=0,rough=.35):
 m=bpy.data.materials.new(name);m.diffuse_color=(*color,1);m.use_nodes=True
 n=m.node_tree.nodes.get('Principled BSDF');n.inputs['Base Color'].default_value=(*color,1);n.inputs['Metallic'].default_value=metal;n.inputs['Roughness'].default_value=rough
 return m
metal=mat('Satin graphite titanium',(.29,.275,.245),.86,.28)
dark=mat('Obsidian front glass',(.006,.007,.006),.08,.13)
edge=mat('Diamond-cut polished titanium',(.36,.345,.315),.84,.21)
gold=mat('Polished 22k gold',(.83,.49,.13),.88,.27)
goldDark=mat('Antique recessed gold',(.49,.23,.055),.80,.33)
goldLight=mat('Raised gold engraving',(.95,.63,.21),.89,.25)
cameraMat=mat('Camera sapphire',(.005,.012,.016),.4,.15)
def parent(o,p): o.parent=p;return o
def empty(name):
 o=bpy.data.objects.new(name,None);bpy.context.collection.objects.link(o);return o
def mesh(name,verts,faces,material,p):
 me=bpy.data.meshes.new(name);me.from_pydata(verts,[],faces);me.update()
 o=bpy.data.objects.new(name,me);bpy.context.collection.objects.link(o);o.data.materials.append(material);return parent(o,p)
def rounded(w,h,r,n=12):
 points=[]
 for cx,cy,a in [(w/2-r,h/2-r,0),(-w/2+r,h/2-r,90),(-w/2+r,-h/2+r,180),(w/2-r,-h/2+r,270)]:
  for i in range(n+1):
   t=math.radians(a+i*90/n);points.append((cx+r*cos(t),cy+r*sin(t)))
 return points
def slab(name,w,h,r,depth,z,material,p,bevel=.015):
 pts=rounded(w,h,r);k=len(pts);v=[(x,y,z-depth/2) for x,y in pts]+[(x,y,z+depth/2) for x,y in pts];f=[tuple(reversed(range(k))),tuple(range(k,2*k))]+[(i,(i+1)%k,(i+1)%k+k,i+k) for i in range(k)]
 o=mesh(name,v,f,material,p)
 if bevel:
  b=o.modifiers.new('Machined edge','BEVEL');b.width=bevel;b.segments=3
  n=o.modifiers.new('Weighted normals','WEIGHTED_NORMAL')
 return o
phone=empty('Phone')
# Machined frame with a continuous chamfer and thinner edge-to-edge display.
# Loft cross sections rather than stacking oversized rectangular slabs.
def build_frame():
 layers=[(-.123,2.31,4.83,.32),(-.105,2.38,4.90,.335),(-.068,2.42,4.94,.35),(.064,2.42,4.94,.35),(.108,2.395,4.915,.34),(.139,2.34,4.86,.315)]
 loops=[rounded(w,h,r,20) for z,w,h,r in layers];k=len(loops[0])
 verts=[(x,y,layers[j][0]) for j,loop in enumerate(loops) for x,y in loop]
 faces=[tuple(reversed(range(k)))]+[(j*k+i,j*k+(i+1)%k,(j+1)*k+(i+1)%k,(j+1)*k+i) for j in range(len(layers)-1) for i in range(k)]+[tuple(range((len(layers)-1)*k,len(layers)*k))]
 o=mesh('Precision milled continuous titanium enclosure',verts,faces,metal,phone);o.data.materials.append(edge)
 for face in o.data.polygons:
  if 0<face.index<len(faces)-1:
   layer=(face.index-1)//k;face.material_index=1 if layer in (0,1,3,4) else 0;face.use_smooth=True
 mod=o.modifiers.new('Weighted corner normals','WEIGHTED_NORMAL')
 return o
build_frame()
slab('Black glass front',2.367,4.887,.322,.045,.139,dark,phone,.016)
slab('Rear glass',2.345,4.865,.309,.026,-.125,dark,phone,.014)
# A pixel-perfect UV mapped screen, rounded to match the product frame.
w,h=2.305,4.683;pts=rounded(w,h,.270,20);v=[(0,0,.164)]+[(x,y,.164) for x,y in pts]
f=[(0,i+1,(i+1)%len(pts)+1) for i in range(len(pts))]
screenmat=mat('Actual CediSmart Home screenshot',(1,1,1),0,.45)
nodes=screenmat.node_tree.nodes;links=screenmat.node_tree.links
tex=nodes.new('ShaderNodeTexImage');tex.image=bpy.data.images.load(os.environ.get('CEDI_SCREEN_FILE',os.path.join(ASSETS,'home.webp')))
bs=nodes.get('Principled BSDF');em=nodes.new('ShaderNodeEmission');links.new(tex.outputs['Color'],em.inputs['Color']);links.new(em.outputs['Emission'],nodes.get('Material Output').inputs['Surface']);em.inputs['Strength'].default_value=1
o=mesh('Home display',v,f,screenmat,phone);uv=o.data.uv_layers.new()
for poly in o.data.polygons:
 for li in poly.loop_indices:
  x,y,z=v[o.data.loops[li].vertex_index];uv.data[li].uv=(x/w+.5,y/h+.5)
# Side buttons and a little glass camera spot.
button_dark=mat('Button seams',(.026,.022,.020),.4,.3)
for name,y,hb in [('Volume up',1.20,.43),('Volume down',.67,.43),('Side key',-.10,.58)]:
 base=slab(name+' gasket',.025,hb+.027,.010,.115,0,button_dark,phone,.004);base.location=(-1.211,y,0)
 b=slab(name,.032,hb,.013,.090,0,metal,phone,.006);b.location=(-1.222,y,0)
# Tiny dark antenna breaks mated to the side rail, not decorative giant buttons.
for y in [-1.91,1.91]:
 antenna=slab('Antenna separation',.008,.022,.003,.12,0,button_dark,phone,.001);antenna.location=(-1.211,y,0)
def cyl(name,r,d,z,m,p,segments=96,bevel=.01):
 bpy.ops.mesh.primitive_cylinder_add(vertices=segments,radius=r,depth=d,location=(0,0,z));o=bpy.context.object;o.name=name;parent(o,p);o.data.materials.append(m)
 if bevel:
  b=o.modifiers.new('Soft milled edge','BEVEL');b.width=bevel;b.segments=3
  n=o.modifiers.new('Weighted normals','WEIGHTED_NORMAL')
 return o
cam=cyl('Pinhole camera',.054,.006,.168,cameraMat,phone,48,.002);cam.location.y=2.21
lens=cyl('Camera lens',.027,.002,.172,mat('Dark optical lens',(.006,.015,.02),.2,.07),phone,32,.001);lens.location.y=2.21
coin=empty('CediCoin')
cyl('Gold core',.98,.15,0,gold,coin,112,.02)
cyl('Recessed face',.905,.025,.084,goldDark,coin,112,.006)
cyl('Satin inner disc',.66,.013,.104,goldDark,coin,96,.004)
def ring(name,r,t,z,m,p):
 bpy.ops.mesh.primitive_torus_add(major_segments=96,minor_segments=10,location=(0,0,z),major_radius=r,minor_radius=t)
 o=bpy.context.object;o.name=name;parent(o,p);o.data.materials.append(m)
 for poly in o.data.polygons:poly.use_smooth=True
 return o
for r,t,z,m in [(.951,.014,.083,goldLight),(.922,.008,.097,goldLight),(.694,.018,.104,goldLight),(.664,.009,.12,goldLight),(.945,.013,-.080,goldLight)]:ring('Polished concentric rim',r,t,z,m,coin)
def lines(name,paths,m,p,rad=.008):
 c=bpy.data.curves.new(name,'CURVE');c.dimensions='3D';c.resolution_u=1;c.bevel_depth=rad;c.bevel_resolution=1
 for path in paths:
  s=c.splines.new('POLY');s.points.add(len(path)-1)
  for i,(x,y,z) in enumerate(path):s.points[i].co=(x,y,z,1)
 o=bpy.data.objects.new(name,c);bpy.context.collection.objects.link(o);o.data.materials.append(m);parent(o,p)
 return o
paths=[]
for i in range(32):
 a=2*pi*i/32
 def q(r,d):return(r*cos(a+d),r*sin(a+d),.109)
 paths.append([q(.706,0),q(.802,-.088),q(.908,0),q(.802,.088),q(.706,0)])
 paths.append([q(.742,0),q(.801,-.053),q(.872,0),q(.801,.053),q(.742,0)])
 paths.append([q(.773,0),q(.801,-.026),q(.835,0),q(.801,.026),q(.773,0)])
lines('Woven Ghanaian geometric engraving',paths,goldLight,coin,.009)
paths=[]
for i in range(112):
 a=2*pi*i/112;x=.975*cos(a);y=.975*sin(a);paths.append([(x,y,-.064),(x,y,.064)])
lines('Reeded coin edge',paths,goldLight,coin,.009)
bpy.ops.object.text_add(location=(0,-.04,.112));o=bpy.context.object;o.name='Raised cedi symbol';o.data.body='₵';o.data.font=bpy.data.fonts.load('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf');o.data.align_x='CENTER';o.data.align_y='CENTER';o.data.font=bpy.data.fonts.load('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf');o.data.size=1.73;o.data.extrude=.037;o.data.bevel_depth=.013;o.data.bevel_resolution=3;o.data.materials.append(goldLight);parent(o,coin)
# Return models to origin for the runtime animator. Export actual geometry and
# physical materials, no background, camera or personal sample data.
bpy.ops.object.select_all(action='DESELECT')
for root in [phone,coin]:
 root.select_set(True)
 for child in root.children:child.select_set(True)
bpy.context.view_layer.objects.active=phone
if '--export-model' in sys.argv: bpy.ops.export_scene.gltf(filepath=os.path.join(ASSETS,'cedi-product.glb'),export_format='GLB',use_selection=True,export_yup=False,export_materials='EXPORT',export_image_format='AUTO')
# Render the same models for WebGL-free/reduced-bandwidth environments.
def clone(root,name):
 n=empty(name)
 for child in root.children:
  cp=child.copy();bpy.context.collection.objects.link(cp);cp.parent=n
 return n
rear=clone(coin,'Rear coin')
phone.rotation_euler=(math.radians(-14),math.radians(27),math.radians(4));phone.location=(.54,.10,0)
coin.rotation_euler=(math.radians(4),math.radians(18),math.radians(-7));coin.location=(-1.13,-1.50,1.07);coin.scale=(1.0,)*3
rear.rotation_euler=(math.radians(18),math.radians(45),math.radians(-13));rear.location=(1.88,1.43,-.30);rear.scale=(.56,)*3
def aim(obj,tgt):obj.rotation_euler=(Vector(tgt)-obj.location).to_track_quat('-Z','Y').to_euler()
def area(name,loc,power,size,tgt=(0,0,0),color=(1,1,1)):
 bpy.ops.object.light_add(type='AREA',location=loc);l=bpy.context.object;l.name=name;l.data.energy=power;l.data.shape='DISK';l.data.size=size;l.data.color=color;aim(l,tgt)
area('Large softbox',(-4,5,6),690,6,color=(1,.96,.88))
area('White reflection strip',(4,2,4),490,4,color=(.92,1,.95))
area('Top edge',(0,5,-1),420,3,color=(1,.96,.88))
area('Low front',(-1,-3,5),230,5,color=(1,.95,.88))
world=bpy.context.scene.world;world.use_nodes=True;world.node_tree.nodes['Background'].inputs[0].default_value=(.24,.28,.25,1);world.node_tree.nodes['Background'].inputs[1].default_value=.54
bpy.ops.object.camera_add(location=(0,0,12));camera=bpy.context.object;aim(camera,(0,0,0));camera.data.type='ORTHO';camera.data.ortho_scale=6.15
s=bpy.context.scene;s.camera=camera;s.render.engine='CYCLES';s.cycles.samples=192;s.cycles.use_denoising=False;s.render.film_transparent=True;s.render.resolution_x=1100;s.render.resolution_y=1300;s.render.resolution_percentage=100;s.render.image_settings.file_format='PNG';s.render.image_settings.color_mode='RGBA';s.view_settings.view_transform='Standard';s.render.filepath='/tmp/cedismart-hero-render.png'
if '--single-feature' in sys.argv:
 # Same real device geometry, now textured with an approved actual screenshot.
 for root in (coin,rear):
  for child in root.children:child.hide_render=True
 # These full-height app captures place their toolbar at the top. Keep the
 # tiny optical lens in the physical top bezel rather than covering text.
 cam.location.y=2.389;cam.scale=(.53,.53,.65);lens.location.y=2.389;lens.scale=(.53,.53,.65)
 phone.location=(0,0,0);phone.rotation_euler=(math.radians(-11),math.radians(float(os.environ.get('CEDI_PHONE_ANGLE','15'))),math.radians(3))
 camera.data.type='ORTHO';camera.data.ortho_scale=5.6
 s.render.resolution_x=540;s.render.resolution_y=960;s.cycles.samples=96
 s.render.filepath=os.environ.get('CEDI_FEATURE_OUT','/tmp/cedi-feature.png')
 bpy.ops.render.render(write_still=True)
elif '--sequence' not in sys.argv:
 camera.data.type='PERSP';camera.data.lens=60;camera.location=(0,0,11.1);aim(camera,(0,0,0))
 bpy.ops.render.render(write_still=True)
else:
 os.makedirs('/tmp/cedi-frames',exist_ok=True)
 s.cycles.samples=64
 def hide(root,value):
  for child in root.children:child.hide_render=value
 # The fallback uses the same real-model pose sequence; no CSS imitation.
 hide(coin,True);hide(rear,True);phone.location=(0,0,0);camera.data.ortho_scale=5.52;s.render.resolution_x=432;s.render.resolution_y=792
 for i in range(11):
  angle=-40+8*i;phone.rotation_euler=(math.radians(-11),math.radians(angle),math.radians(4*angle/40));s.render.filepath=f'/tmp/cedi-frames/phone-{i:02d}.png';bpy.ops.render.render(write_still=True)
 hide(phone,True);hide(coin,False);coin.location=(0,0,0);coin.scale=(1,1,1);camera.data.ortho_scale=2.24;s.render.resolution_x=288;s.render.resolution_y=288
 for i in range(16):
  angle=22.5*i;coin.rotation_euler=(math.radians(5),math.radians(angle),math.radians(-5));s.render.filepath=f'/tmp/cedi-frames/coin-{i:02d}.png';bpy.ops.render.render(write_still=True)
