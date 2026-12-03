import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import {execFileSync} from 'node:child_process';import {PNG} from 'pngjs';import jsQR from 'jsqr';import {serve,root} from './serve.mjs';import {browser} from './browser.mjs';
const expected='https://z-qr-menu.vercel.app';const server=serve(8095),b=await browser();const page=await b.newPage({viewport:{width:1920,height:1080}});const errors=[];
page.on('pageerror',e=>errors.push(e.message));page.on('response',r=>{if(r.status()>=400)errors.push(`${r.status()} ${r.url()}`);});
const report={runtimeErrors:errors,dimensions:[1920,1080],duration:84,fps:30,criticalSafeBounds:[704,96,1216,984],checks:[]};
try{
 await page.goto('http://127.0.0.1:8095');await page.evaluate(()=>window.FILM_READY);
 const times=[0,.5,7.99,8,14.99,15,24.99,25,33.99,34,44.99,45,55.99,56,65.99,66,75.99,76,83.966667];
 for(const t of times){
  const state=await page.evaluate(t=>{window.seekFilm(t);const visible=[...document.querySelectorAll('.scene')].filter(e=>getComputedStyle(e).visibility==='visible').map(e=>e.id);return{visible,titleOverflow:[...document.querySelectorAll('.copy h1,.copy p')].some(e=>e.scrollWidth>e.clientWidth)};},t);
  assert.equal(state.visible.length,1,`exactly one scene at ${t}: ${state.visible}`);assert(!state.titleOverflow,'No clipped title/subtitle');
 }
 report.checks.push('19 boundary samples: exactly one scene, no title overflow');
 for(const t of [11,79,83.96]){
  await page.evaluate(t=>window.seekFilm(t),t);const png=PNG.sync.read(await page.screenshot({type:'png'}));const qr=jsQR(new Uint8ClampedArray(png.data),png.width,png.height);assert.equal(qr?.data,expected,`QR decodes at ${t}`);
 }
 report.checks.push('QR decodes to production homepage at 11s, 79s and 83.96s');
 await page.evaluate(()=>window.seekFilm(79));
 const bounds=await page.evaluate(()=>[...document.querySelectorAll('.cta .copy,.pricebox,.cta .qr-card,.contact')].map(e=>{const r=e.getBoundingClientRect();return{left:r.left,top:r.top,right:r.right,bottom:r.bottom};}));
 for(const r of bounds)assert(r.left>=704&&r.right<=1216&&r.top>=96&&r.bottom<=984,'CTA within central safe area');
 report.checks.push('CTA/title/price/contact/QR within central 512px safe region');
 const reduced=await b.newPage({viewport:{width:1920,height:1080},reducedMotion:'reduce'});await reduced.goto('http://127.0.0.1:8095');await reduced.evaluate(()=>window.FILM_READY);await reduced.evaluate(()=>window.seekFilm(22));assert.equal(await reduced.locator('#menu').evaluate(e=>getComputedStyle(e).visibility),'visible');await reduced.close();report.checks.push('Reduced motion composition loads and seeks');
 assert.deepEqual(errors,[]);
 const video=path.join(root,'output/Z-QR-Menu-84s-review.mp4');
 try{await fs.access(video);}catch{if(process.argv.includes('--require-video'))throw Error('Video not rendered');report.video='not yet rendered';}
 if(report.video!=='not yet rendered'){
  await fs.chmod(path.join(root,'node_modules/@ffprobe-installer/linux-x64/ffprobe'),0o755);
  const probe=JSON.parse(execFileSync(path.join(root,'node_modules/@ffprobe-installer/linux-x64/ffprobe'),['-v','error','-show_streams','-show_format','-of','json',video],{encoding:'utf8'}));const v=probe.streams.find(s=>s.codec_type==='video'),a=probe.streams.find(s=>s.codec_type==='audio');
  assert.equal(v.width,1920);assert.equal(v.height,1080);assert.equal(v.codec_name,'h264');assert.equal(v.r_frame_rate,'30/1');assert.equal(Number(v.nb_frames),2520);assert.equal(a.codec_name,'aac');assert(Math.abs(Number(probe.format.duration)-84)<.1);report.video=probe;
  const ffmpeg=process.env.FFMPEG_PATH||execFileSync(path.join(root,'.media/venv/bin/python'),['-c','import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())'],{encoding:'utf8'}).trim();
  for(const t of [79,83.9]){const img=execFileSync(ffmpeg,['-v','error','-ss',String(t),'-i',video,'-frames:v','1','-f','image2pipe','-vcodec','png','pipe:1'],{maxBuffer:20e6});const png=PNG.sync.read(img);assert.equal(jsQR(new Uint8ClampedArray(png.data),png.width,png.height)?.data,expected,'Encoded MP4 QR decodes');}
  report.checks.push('Encoded MP4: 1920×1080, H.264/AAC, 30fps, 2520 frames, 84s; QR decoded twice from encoded frames');
 }
 await fs.mkdir(path.join(root,'output'),{recursive:true});await fs.writeFile(path.join(root,'output/qa.json'),JSON.stringify(report,null,2));console.log(report.checks.join('\n'));
}finally{await b.close();server.close();}
