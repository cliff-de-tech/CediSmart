"""Pack the Blender-rendered poses into bounded alpha atlases and poster art."""
from PIL import Image
from pathlib import Path
base=Path('assets/landing')
for name,n,w,h in [('phone',11,432,792),('coin',16,288,288)]:
 canvas=Image.new('RGBA',(w*4,h*((n+3)//4)),(0,0,0,0))
 for i in range(n):
  frame=Image.open(f'/tmp/cedi-frames/{name}-{i:02}.png').convert('RGBA')
  assert frame.size==(w,h),(name,i,frame.size)
  canvas.paste(frame,((i%4)*w,(i//4)*h))
 canvas.save(base/f'{name}-poses.webp',quality=74,method=6)
 still=Image.open(f'/tmp/cedi-frames/{name}-{8 if name=="phone" else 1:02}.png')
 still.save(base/f'{name}-still.webp',quality=89,method=6)
for source,name,size in [('/tmp/cedismart-hero-render.png','hero-studio.webp',(980,1120)),('/tmp/cedi-devices-render.png','device-studio.webp',(1250,800))]:
 image=Image.open(source).convert('RGBA');image=image.crop(image.getbbox());image.thumbnail(size)
 image.save(base/name,quality=89,method=6)
 print(name,image.size)
