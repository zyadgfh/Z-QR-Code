// لقطات متتالية للصفحة بعد التمرير: node video/scripts/shot-scroll.mjs out url WxH [dark]
import {browser} from './browser.mjs';import fs from 'node:fs';
const [out,url,size,dark]=process.argv.slice(2);fs.mkdirSync(out,{recursive:true});
const [w,h]=size.split('x').map(Number);const b=await browser();
const ctx=await b.newContext({viewport:{width:w,height:h},deviceScaleFactor:1,colorScheme:dark?'dark':'light'});
const page=await ctx.newPage();
await page.addInitScript((d)=>{localStorage.setItem('qm-theme',d?'dark':'light');},!!dark);
await page.goto('http://localhost:8080'+url,{waitUntil:'load'});await page.waitForTimeout(1200);
const H=await page.evaluate(()=>document.body.scrollHeight);let i=0;
for(let y=0;y<H;y+=h){await page.evaluate((y)=>window.scrollTo(0,y),y);await page.waitForTimeout(900);await page.screenshot({path:`${out}/s${String(i++).padStart(2,'0')}.png`});}
await b.close();console.log('shots',i);
