# contact sheet: sheet.py video out.jpg step [width] [cols] [start] [end]
import sys, subprocess, tempfile, os, glob
from PIL import Image, ImageDraw, ImageFont
v,out,step=sys.argv[1],sys.argv[2],float(sys.argv[3]); W=int(sys.argv[4]) if len(sys.argv)>4 else 400; cols=int(sys.argv[5]) if len(sys.argv)>5 else 6
s0=float(sys.argv[6]) if len(sys.argv)>6 else 0; s1=float(sys.argv[7]) if len(sys.argv)>7 else 1e9
d=tempfile.mkdtemp()
subprocess.run(['ffmpeg','-v','error','-ss',str(s0),'-i',v,'-t',str(min(s1-s0,600)),'-vf',f'fps=1/{step},scale={W}:-1',f'{d}/%04d.png'],check=True)
fs=sorted(glob.glob(d+'/*.png')); ims=[Image.open(f) for f in fs]
w,h=ims[0].size; rows=(len(ims)+cols-1)//cols
o=Image.new('RGB',(cols*w,rows*h)); dr=ImageDraw.Draw(o); font=ImageFont.truetype('C:/Windows/Fonts/arialbd.ttf',max(14,W//18))
for k,im in enumerate(ims):
    x,y=(k%cols)*w,(k//cols)*h; o.paste(im,(x,y)); t=s0+k*step; dr.rectangle([x,y,x+W//4,y+W//12],fill='black'); dr.text((x+4,y+2),f'{t:.1f}s',fill='yellow',font=font)
o.save(out,quality=85)
