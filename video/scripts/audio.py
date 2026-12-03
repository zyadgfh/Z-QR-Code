"""Build scene-aligned narration and sparse original UI ticks; no music."""
from pathlib import Path
import subprocess, re, wave, math, struct, json
import imageio_ffmpeg
ROOT=Path(__file__).resolve().parents[1]
ffmpeg=imageio_ffmpeg.get_ffmpeg_exe()
slots=[8,7,10,9,11,11,10,10,8]
segments=[]; report=[]
for i,slot in enumerate(slots,1):
    source=ROOT/f'assets/voice/{i:02}.wav'; out=ROOT/f'.media/voice-{i:02}.wav'
    r=subprocess.run([ffmpeg,'-i',str(source),'-f','null','-'],capture_output=True,text=True)
    h,m,s=map(float,re.search(r'Duration: (\d+):(\d+):([\d.]+)',r.stderr).groups()); duration=h*3600+m*60+s
    tempo=max(1,duration/(slot-.6))
    filters=f'atempo={tempo:.6f},loudnorm=I=-17:TP=-2:LRA=7,afade=t=in:d=0.02,adelay=250|250,apad,atrim=duration={slot}'
    subprocess.run([ffmpeg,'-y','-i',str(source),'-af',filters,'-ar','48000','-ac','1',str(out)],check=True,capture_output=True)
    segments.append(out);report.append({'scene':i,'originalSeconds':duration,'slot':slot,'tempo':tempo,'startOffset':.25})
concat=ROOT/'.media/concat.txt';concat.write_text(''.join(f"file '{p}'\n" for p in segments))
subprocess.run([ffmpeg,'-y','-f','concat','-safe','0','-i',str(concat),'-c:a','pcm_s16le',str(ROOT/'.media/narration.wav')],check=True,capture_output=True)
# Short, quiet transient UI sound design, authored here. No tonal bed.
sr=48000; samples=[0.]*(sr*84)
for t in [8.02,15.04,25.04,29.5,34.04,39.6,45.04,48.3,52.1,56.04,58.6,61.4,66.04,69.3,72.6,76.05]:
    for j in range(int(.055*sr)):
        env=math.exp(-j/(sr*.008))*min(1,j/(sr*.001))
        samples[int(t*sr)+j]+=.045*math.sin(2*math.pi*(1100-650*j/(sr*.055))*j/sr)*env
with wave.open(str(ROOT/'assets/sfx/ui-ticks.wav'),'w') as w:
    w.setparams((1,2,sr,0,'NONE','not compressed'));w.writeframes(b''.join(struct.pack('<h',int(max(-1,min(1,x))*32767)) for x in samples))
subprocess.run([ffmpeg,'-y','-i',str(ROOT/'.media/narration.wav'),'-i',str(ROOT/'assets/sfx/ui-ticks.wav'),'-filter_complex','[0:a][1:a]amix=inputs=2:normalize=0,alimiter=limit=0.89:level=false','-ar','48000','-ac','2',str(ROOT/'assets/voice/mix.wav')],check=True,capture_output=True)
(ROOT/'assets/voice/timing.json').write_text(json.dumps(report,indent=2))
print('84s narration + UI ticks built:',ROOT/'assets/voice/mix.wav')
