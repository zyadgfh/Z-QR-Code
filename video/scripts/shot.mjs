// لقطات مراجعة سريعة: node video/scripts/shot.mjs out-dir name=url@WxH[:dark][:theme=id][:login=email] ...
import {browser,webLogin} from './browser.mjs';import fs from 'node:fs';
const [out,...specs]=process.argv.slice(2);fs.mkdirSync(out,{recursive:true});
const b=await browser();
for(const spec of specs){
  const [name,rest]=spec.split('=',2).length===2?[spec.slice(0,spec.indexOf('=')),spec.slice(spec.indexOf('=')+1)]:[spec,spec];
  const parts=rest.split(':');const [url,size]=parts[0].split('@');const [w,h]=(size||'1280x800').split('x').map(Number);
  const opts=Object.fromEntries(parts.slice(1).map(p=>{const [k,v]=p.split('~');return [k,v??'1'];}));
  const ctx=await b.newContext({viewport:{width:w,height:h},deviceScaleFactor:Number(opts.dpr||2),reducedMotion:'reduce',colorScheme:opts.dark?'dark':'light'});
  const page=await ctx.newPage();
  if(opts.login)await webLogin(ctx,'http://localhost:8080',opts.login,'film-demo-2026');
  await page.addInitScript(([theme,dark])=>{try{if(theme)localStorage.setItem('qm-apple-theme',theme);localStorage.setItem('qm-theme',dark?'dark':'light');}catch{}},[opts.theme||'',!!opts.dark]);
  await page.goto('http://localhost:8080'+url,{waitUntil:'load'});
  await page.waitForTimeout(Number(opts.wait||1800));
  if(opts.scroll){await page.evaluate(async()=>{for(let y=0;y<document.body.scrollHeight;y+=400){window.scrollTo(0,y);await new Promise(r=>setTimeout(r,60));}window.scrollTo(0,0);});await page.waitForTimeout(500);}
  if(opts.hide)await page.addStyleTag({content:`${opts.hide.replace(/\|/g,',')}{display:none!important}`});
  await page.screenshot(opts.jpg?{path:`${out}/${name}.jpg`,type:'jpeg',quality:Number(opts.jpg)>1?Number(opts.jpg):82,fullPage:!!opts.full}:{path:`${out}/${name}.png`,fullPage:!!opts.full});
  await ctx.close();console.log('ok',name);
}
await b.close();
