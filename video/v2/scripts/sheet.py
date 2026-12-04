import sys
from PIL import Image
files=sys.argv[2:]; out=sys.argv[1]
ims=[Image.open(f).convert('RGB') for f in files]
h=700
ims=[i.resize((int(i.width*h/i.height),h)) for i in ims]
W=sum(i.width for i in ims)+10*(len(ims)-1)
S=Image.new('RGB',(W,h),'white'); x=0
for i in ims: S.paste(i,(x,0)); x+=i.width+10
S.save(out,quality=80)
