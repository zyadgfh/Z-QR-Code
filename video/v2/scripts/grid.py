import sys,glob
from PIL import Image
files=sorted(glob.glob(sys.argv[2]),key=lambda f: float(f.rsplit('-',1)[1][:-4].replace('_','.')))
cols=int(sys.argv[3]) if len(sys.argv)>3 else 4
ims=[Image.open(f) for f in files]; w,h=ims[0].size; s=float(sys.argv[4]) if len(sys.argv)>4 else 0.25
tw,th=int(w*s),int(h*s); rows=(len(ims)+cols-1)//cols
S=Image.new('RGB',(cols*tw,rows*th),'black')
for i,im in enumerate(ims): S.paste(im.resize((tw,th)),((i%cols)*tw,(i//cols)*th))
S.save(sys.argv[1],quality=72); print(len(ims))
