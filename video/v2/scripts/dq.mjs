import fs from 'node:fs'; import jsQR from 'jsqr'; import {execFileSync} from 'node:child_process';
for (const f of process.argv.slice(2)) {
  const png = '/tmp/dq.png';
  execFileSync('.media/venv/bin/python', ['-c', `import imageio_ffmpeg,subprocess;subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(),'-y','-loglevel','error','-i','${f}','${png}'])`]);
  const {PNG} = await import('pngjs'); const i = PNG.sync.read(fs.readFileSync(png));
  const r = jsQR(new Uint8ClampedArray(i.data), i.width, i.height); console.log(f, r ? r.data : 'NOT FOUND');
}
