# storyboard sheet: sbsheet.py out.jpg title "label|png" ...
import sys
from PIL import Image, ImageDraw, ImageFont
out, title, items = sys.argv[1], sys.argv[2], sys.argv[3:]
W = 270
ims = []
for it in items:
    lab, f = it.split('|'); im = Image.open(f).convert('RGB'); im = im.resize((W, int(im.height * W / im.width))); ims.append((lab, im))
H = max(i.height for _, i in ims); cols = 5; rows = (len(ims) + cols - 1) // cols
o = Image.new('RGB', (cols * (W + 10) + 10, rows * (H + 70) + 60), (20, 14, 40)); d = ImageDraw.Draw(o)
fb = ImageFont.truetype('C:/Windows/Fonts/arialbd.ttf', 26); fs = ImageFont.truetype('C:/Windows/Fonts/arial.ttf', 15)
d.text((12, 14), title, fill=(255, 209, 102), font=fb)
for k, (lab, im) in enumerate(ims):
    x = 10 + (k % cols) * (W + 10); y = 60 + (k // cols) * (H + 70)
    o.paste(im, (x, y))
    for j, line in enumerate(lab.split(';')): d.text((x, y + H + 4 + j * 18), line, fill=(240, 230, 255), font=fs)
o.save(out, quality=88)
