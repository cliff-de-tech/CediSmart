"""Pack the Blender-rendered assets into lossily compressed alpha atlases."""
from PIL import Image
from pathlib import Path
for name,n,w,h in [('phone',11,360,660),('coin',16,240,240)]:
 canvas=Image.new('RGBA',(w*4,h*((n+3)//4)),(0,0,0,0))
 for i in range(n):
  frame=Image.open(f'/tmp/cedi-frames/{name}-{i:02}.png').convert('RGBA')
  canvas.paste(frame,((i%4)*w,(i//4)*h))
 canvas.save(Path('assets/landing')/f'{name}-poses.webp',quality=78,method=6)
