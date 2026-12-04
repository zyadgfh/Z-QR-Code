"""v2 audio: places each TTS line at its planned time and adds original synthesized SFX (no music).
Output: v2/assets/voice/mix.wav (48 kHz stereo, loudness-normalised to about -16 LUFS integrated)."""
import json, subprocess, wave
from pathlib import Path
import numpy as np, imageio_ffmpeg
V2 = Path(__file__).resolve().parents[1]
FF = imageio_ffmpeg.get_ffmpeg_exe()
SR = 48000
import sys
PLAN = sys.argv[1] if len(sys.argv) > 1 else 'full'
SUF = '' if PLAN == 'full' else '-' + PLAN
plan = json.loads((V2 / f'plan{SUF}.json').read_text())
N = int((plan['total'] + 0.5) * SR)
voice = np.zeros(N, np.float32); sfx = np.zeros((N, 2), np.float32)
rng = np.random.default_rng(7)

def load(p):
    raw = subprocess.run([FF, '-v', 'error', '-i', str(p), '-f', 's16le', '-ac', '1', '-ar', str(SR), '-'], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.int16).astype(np.float32) / 32768

def env(n, a=0.004, d=0.2):
    t = np.arange(n) / SR
    return np.minimum(1, t / a) * np.exp(-t / d)

def tone(f, dur, d=0.25, a=0.003):
    n = int(dur * SR); t = np.arange(n) / SR
    return np.sin(2 * np.pi * f * t) * env(n, a, d)

def lowpass(x, k):
    return np.convolve(x, np.ones(k) / k, mode='same')

S = {}
S['tick'] = tone(1800, 0.05, 0.008) * 0.25 + tone(900, 0.05, 0.01) * 0.15
S['pop'] = (tone(620, 0.12, 0.03) + 0.5 * tone(1240, 0.12, 0.02)) * 0.35
S['ding'] = (tone(1318.5, 0.9, 0.35) + 0.55 * tone(1975.5, 0.9, 0.25) + 0.25 * tone(2637, 0.9, 0.15)) * 0.22
n = int(0.7 * SR); t = np.arange(n) / SR
w = rng.standard_normal(n); sweep = np.sin(np.pi * t / t[-1]) ** 2
S['whoosh'] = (lowpass(w, 9) * 0.6 + lowpass(w, 3) * 0.2) * sweep * 0.22
n = int(1.4 * SR); t = np.arange(n) / SR
S['riser'] = lowpass(rng.standard_normal(n), 5) * (t / t[-1]) ** 2.5 * 0.18 + np.sin(2 * np.pi * (180 + 500 * (t / t[-1]) ** 2) * t) * (t / t[-1]) ** 3 * 0.06
n = int(1.2 * SR); t = np.arange(n) / SR
S['impact'] = (np.sin(2 * np.pi * (70 - 25 * t) * t) * np.exp(-t / 0.35) * 0.55 + lowpass(rng.standard_normal(n), 4) * np.exp(-t / 0.05) * 0.25)
S['paper'] = lowpass(rng.standard_normal(int(0.18 * SR)), 2) * env(int(0.18 * SR), 0.01, 0.05) * 0.18
S['clock'] = tone(2400, 0.04, 0.006) * 0.22
S['cash'] = (tone(2093, 0.5, 0.12) + tone(2637, 0.5, 0.1)) * 0.16
events = []
def add(name, at, gain=1.0, pan=0.0):
    events.append((name, round(at, 3)))
    x = S[name] * gain; i = int(at * SR)
    if i >= N: return
    x = x[:N - i]
    l, r = np.sqrt(0.5 * (1 - pan)), np.sqrt(0.5 * (1 + pan))
    sfx[i:i + len(x), 0] += x * l; sfx[i:i + len(x), 1] += x * r

for b in plan['beats']:
    y = load(V2 / 'assets/voice/lines' / f"{b['id']}.wav")
    i = int(b['speechStart'] * SR); voice[i:i + len(y)] += y[:N - i]
    s, v = b['start'], b['v']
    k = v['t']
    if k == 'hook':
        if v['k'] == 'rush':
            for j in range(int(b['dur'] / 0.5)): add('clock', s + 0.2 + j * 0.5, 0.8 if j % 2 else 1.0)
        if v['k'] == 'chaos':
            for j in range(7): add('paper', s + 0.3 + j * 0.55, 0.9, pan=(-1) ** j * 0.4)
        if v['k'] == 'question': add('riser', s + b['dur'] - 1.4, 0.9)
    elif k == 'brand':
        add('impact', s + 0.05); add('ding', s + 1.0, 0.6)
    elif k == 'chapter':
        add('whoosh', max(0, s - 0.25)); add('pop', s + 0.45, 0.8)
    elif k in ('offer', 'cta'):
        add('whoosh', max(0, s - 0.2), 0.8)
        if v.get('k') == 'price': add('cash', s + 0.9)
        if k == 'cta': add('ding', s + 0.7, 0.8)
    else:
        add('whoosh', max(0, s - 0.15), 0.45)
    if v.get('sfx'): add(v['sfx'], s + (1.2 if v['sfx'] != 'whoosh' else b['dur'] * 0.62), 0.9)
    for st in b['shotTimes'][1:]: add('tick', s + st, 0.9)
    if k == 'phone' and v.get('chips'):
        for j, _ in enumerate(v['chips']): add('tick', s + 0.6 + j * (b['speech'] / max(1, len(v['chips']))), 0.5, pan=-0.3)

# Voice: gentle leveling to -16 LUFS later; SFX stay ~10 dB under the voice.
mix = np.stack([voice, voice], 1) + sfx * 0.8
peak = np.abs(mix).max(); mix = mix / max(peak, 1e-6) * 0.9
tmp = V2 / f'assets/voice/mix_raw{SUF}.wav'
with wave.open(str(tmp), 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((mix * 32767).astype(np.int16).tobytes())
out = V2 / f'assets/voice/mix{SUF}.wav'
subprocess.run([FF, '-y', '-v', 'error', '-i', str(tmp), '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11', '-ar', '48000', str(out)], check=True)
tmp.unlink()
(V2 / f'assets/voice/sfx-events{SUF}.json').write_text(json.dumps(events))
print('mix.wav', round(N / SR, 2), 's,', len(events), 'sfx events')
