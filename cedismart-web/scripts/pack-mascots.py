"""Pack precisely registered mobile mascot frames and speech-amplitude cues."""
from PIL import Image
from pathlib import Path
import json, subprocess, math, struct
assets=Path('assets/landing')
names=['akosua','kwame','esi'];cues={}
for name in names:
 frames=[Image.open(f'/tmp/cedi-mascot-poses/{name}-{i}.png').convert('RGBA')for i in range(6)]
 # Union crop, identical for all frames so eyes, mouth and arms never jump.
 boxes=[im.getbbox() for im in frames]
 l,t,r,b=min(x[0] for x in boxes),min(x[1] for x in boxes),max(x[2] for x in boxes),max(x[3] for x in boxes)
 pad=6;l=max(0,l-pad);t=max(0,t-pad);r=min(480,r+pad);b=min(480,b+pad)
 sheet=Image.new('RGBA',(384*3,384*2),(0,0,0,0))
 for i,im in enumerate(frames):
  im=im.crop((l,t,r,b));im.thumbnail((376,376),Image.Resampling.LANCZOS)
  xy=((i%3)*384+(384-im.width)//2,(i//3)*384+(384-im.height)//2);sheet.paste(im,xy)
 sheet.save(assets/f'{name}-poses.webp',quality=84,method=6)
 audio=subprocess.check_output(['ffmpeg','-v','error','-i',str(assets/f'{name}-intro.mp3'),'-f','f32le','-ac','1','-ar','8000','-'])
 a=struct.unpack('<'+'f'*(len(audio)//4),audio)
 win=320 # 40 ms = 25 visual frames per second.
 rms=[math.sqrt(sum(v*v for v in a[i:i+win])/max(1,len(a[i:i+win])))for i in range(0,len(a),win)]
 cap=sorted(rms)[max(0,int(len(rms)*.90)-1)] or .001
 levels=[0 if x<.026*cap else max(2,min(5,1+round(4*math.sqrt(min(1,x/cap))))) for x in rms]
 cues[name]=levels
(assets/'mascot-voice-cues.json').write_text(json.dumps({'frameMs':40,'personas':cues},separators=(',',':'))+'\n')
print('Actual voice envelopes and pose atlases generated.')
