"""Realistic aluminum laptop + the CediSmart handset, rendered in Blender.
Texture is a static render of the actual public web login, generated locally
by render-public-web.py. The mobile display is the owner's test-profile capture.
"""
import os, sys, math
# Reuse the handset and materials from the same product studio.
source=open('scripts/model-product.py').read().split('# Return models to origin')[0]
exec(compile(source,'scripts/model-product.py','exec'))
from mathutils import Vector, Matrix
# Hide unused coin, then create a physical open laptop.
for c in coin.children:c.hide_render=True
laptop=empty('Laptop')
aluminum=mat('Anodized aluminum',(.43,.45,.44),.9,.26)
black=mat('Keyboard and glass bezel',(.015,.02,.018),.35,.26)
keymat=mat('Matte keycaps',(.035,.046,.039),.12,.38)
trackpad=mat('Trackpad',(.35,.37,.36),.66,.36)
lid=empty('Display hinge');lid.parent=laptop;lid.location=(0,.13,0);lid.rotation_euler.x=math.radians(-7)
slab('Display lid aluminum enclosure',4.88,3.18,.18,.14,0,aluminum,lid,.026)
slab('Display glass',4.80,3.10,.145,.045,.082,black,lid,.016)
w,h=4.66,2.92;pts=rounded(w,h,.066,16);v=[(0,0,.108)]+[(x,y,.108) for x,y in pts];faces=[(0,i+1,(i+1)%len(pts)+1)for i in range(len(pts))]
sm=mat('Public CediSmart web sign-in',(1,1,1));nd=sm.node_tree.nodes;lk=sm.node_tree.links;tex=nd.new('ShaderNodeTexImage');tex.image=bpy.data.images.load('/tmp/cedi-web-public.png');em=nd.new('ShaderNodeEmission');lk.new(tex.outputs['Color'],em.inputs['Color']);lk.new(em.outputs['Emission'],nd.get('Material Output').inputs['Surface'])
display=mesh('Actual public web login',v,faces,sm,lid);uv=display.data.uv_layers.new()
for poly in display.data.polygons:
 for li in poly.loop_indices:
  x,y,z=v[display.data.loops[li].vertex_index];uv.data[li].uv=(x/w+.5,y/h+.5)
webcam=cyl('Notebook camera',.034,.004,.107,cameraMat,lid,36,.001);webcam.location.y=1.51
# Deck in the X/Z plane, realistic taper, hinge, individual keyboard keys and trackpad.
def deckpart(name,w,d,r,thickness,material,x,y,z):
 o=slab(name,w,d,r,thickness,0,material,laptop,min(.015,thickness*.25));o.rotation_euler.x=math.pi/2;o.location=(x,y,z);return o
deckpart('Aluminum unibody base',4.97,2.93,.16,.125,aluminum,0,-1.47,1.46)
deckpart('Keyboard inset',4.25,1.02,.070,.012,black,0,-1.397,.76)
for row in range(5):
 for col in range(13):
  if row==4 and col in (5,6,7,8):continue
  x=-1.96+.327*col;z=.35+.195*row
  deckpart('Individual keycap',.295,.158,.026,.022,keymat,x,-1.377,z)
deckpart('Space bar',1.23,.165,.025,.023,keymat,.16,-1.377,1.13)
deckpart('Trackpad outline',1.77,.79,.075,.015,black,0,-1.395,2.03)
deckpart('Glass trackpad',1.74,.76,.068,.012,trackpad,0,-1.383,2.03)
# Front polished lip and hinge tube.
deckpart('Hinge',4.42,.105,.044,.14,black,0,-1.40,.06)
laptop.location=(-.82,-.09,-.50);laptop.rotation_euler=(math.radians(3),math.radians(-10),math.radians(1))
phone.location=(1.96,-.05,1.3);phone.scale=(.61,)*3;phone.rotation_euler=(math.radians(-9),math.radians(18),math.radians(5))
def aim(obj,tgt):obj.rotation_euler=(Vector(tgt)-obj.location).to_track_quat('-Z','Y').to_euler()
def area(name,loc,power,size,tgt=(0,0,0),color=(1,1,1)):
 bpy.ops.object.light_add(type='AREA',location=loc);l=bpy.context.object;l.name=name;l.data.energy=power;l.data.shape='DISK';l.data.size=size;l.data.color=color;aim(l,tgt)
area('Studio main',(-4,6,7),780,6,color=(1,.96,.90))
area('Studio fill',(5,2,5),510,5,color=(.93,1,.97))
area('Metal edge',(0,5,-2),550,4,color=(1,.96,.84))
area('Broad bounce',(-3,-2,7),200,4)
world=bpy.context.scene.world;world.use_nodes=True;world.node_tree.nodes['Background'].inputs[0].default_value=(.25,.27,.25,1);world.node_tree.nodes['Background'].inputs[1].default_value=.6
bpy.ops.object.camera_add(location=(0,2.5,12.8));camera=bpy.context.object;zaxis=(camera.location-Vector((0,-.15,0))).normalized();xaxis=Vector((0,1,0)).cross(zaxis).normalized();yaxis=zaxis.cross(xaxis).normalized();camera.rotation_euler=Matrix((xaxis,yaxis,zaxis)).transposed().to_euler();camera.data.type='PERSP';camera.data.lens=55
s=bpy.context.scene;s.camera=camera;s.render.engine='CYCLES';s.cycles.samples=144;s.cycles.use_denoising=False;s.render.film_transparent=True;s.render.resolution_x=1400;s.render.resolution_y=950;s.render.resolution_percentage=100;s.render.image_settings.file_format='PNG';s.render.image_settings.color_mode='RGBA';s.view_settings.view_transform='Standard';s.render.filepath='/tmp/cedi-devices-render.png';bpy.ops.render.render(write_still=True)
