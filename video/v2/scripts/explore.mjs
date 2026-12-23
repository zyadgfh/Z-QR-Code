// Dev helper: dumps visible text + buttons of each product screen (local demo only).
import {browser, webLogin} from '../../scripts/browser.mjs';
const b=await browser();
const ctx=await b.newContext({viewport:{width:430,height:932},locale:'ar-EG',reducedMotion:'reduce'});
const p=await ctx.newPage();const base='http://127.0.0.1:8080';
const dump=async(label)=>{await p.waitForTimeout(1500);const t=(await p.locator('body').innerText()).replace(/\n+/g,' | ').slice(0,900);const btns=(await p.getByRole('button').allTextContents()).map(s=>s.trim()).filter(Boolean).slice(0,40);console.log(`\n### ${label} ${p.url()}\n${t}\nBUTTONS: ${btns.join(' · ')}`);};
for(const u of (process.argv[2]||'/rokn-elbon/t/7').split(',')){await p.goto(base+u);await dump(u);}
if(process.argv[3]){await webLogin(ctx,base,'owner@rokn-elbon.demo','film-demo-2026');await p.setViewportSize({width:1440,height:900});for(const u of process.argv[3].split(',')){await p.goto(base+u);await dump(u);}}
await b.close();
