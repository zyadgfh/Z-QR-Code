// Local-only HTML/GSAP frame renderer. No paid service, Lambda, or cloud APIs.
import {serve,root} from './serve.mjs';import {browser} from './browser.mjs';import {spawn,execFileSync} from 'node:child_process';import fs from 'node:fs/promises';import path from 'node:path';import {once} from 'node:events';
const ffmpeg=process.env.FFMPEG_PATH||execFileSync(path.join(root,'.media/venv/bin/python'),['-c','import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())'],{encoding:'utf8'}).trim();
const fps=Number(process.env.FPS)||30,workers=Number(process.env.WORKERS)||3;
const times=[0,8,15,25,34,45,56,66,76,84];
await fs.mkdir(path.join(root,'output'),{recursive:true});await fs.mkdir(path.join(root,'.media/segments'),{recursive:true});
const server=serve(8093);
let next=0;
async function renderScene(worker){
 const b=await browser(); const p=await b.newPage({viewport:{width:1920,height:1080},deviceScaleFactor:1});
 const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.goto('http://127.0.0.1:8093');await p.evaluate(()=>window.FILM_READY);await p.evaluate(()=>document.body.classList.add('render'));
 while(next<9){const i=next++,start=times[i],frames=Math.round((times[i+1]-start)*fps);const out=path.join(root,`.media/segments/${i}.mp4`);
 const encoder=spawn(ffmpeg,['-hide_banner','-loglevel','error','-y','-f','image2pipe','-vcodec','mjpeg','-framerate',String(fps),'-i','pipe:0','-an','-c:v','libx264','-preset','fast','-crf','18','-pix_fmt','yuv420p','-threads','2','-r',String(fps),'-color_primaries','bt709','-color_trc','bt709','-colorspace','bt709',out],{stdio:['pipe','ignore','pipe']});
 const cdp=await p.context().newCDPSession(p);
 let stderr='';encoder.stderr.on('data',d=>stderr+=d);const finished=once(encoder,'close');encoder.stdin.on('error',e=>console.error(e.message));
 for(let f=0;f<frames;f++){
  await p.evaluate(t=>window.seekFilm(t),start+f/fps);
  const capture=await cdp.send('Page.captureScreenshot',{format:'jpeg',quality:94,captureBeyondViewport:false,optimizeForSpeed:true}); const img=Buffer.from(capture.data,'base64');
  if(!encoder.stdin.write(img))await once(encoder.stdin,'drain');
  if(f%120===0)console.log(`Worker ${worker}: scene ${i+1}/9 frame ${f}/${frames}`);
 }
 encoder.stdin.end();const [code]=await finished;if(code)throw Error(stderr);if(errors.length)throw Error(errors.join('\n'));console.log(`Scene ${i+1} complete`);
 }
 await b.close();
}
try{
 await Promise.all(Array.from({length:workers},(_,i)=>renderScene(i+1)));
 const list=path.join(root,'.media/segments/list.txt');await fs.writeFile(list,times.slice(0,-1).map((_,i)=>`file '${path.join(root,`.media/segments/${i}.mp4`)}'`).join('\n'));
 execFileSync(ffmpeg,['-hide_banner','-loglevel','error','-y','-f','concat','-safe','0','-i',list,'-i',path.join(root,'assets/voice/mix.wav'),'-map','0:v:0','-map','1:a:0','-c:v','copy','-c:a','aac','-b:a','192k','-ar','48000','-t','84','-movflags','+faststart',path.join(root,'output/Z-QR-Menu-84s-review.mp4')],{stdio:'inherit'});
 console.log('RENDER COMPLETE: output/Z-QR-Menu-84s-review.mp4');
}finally{server.close();}
