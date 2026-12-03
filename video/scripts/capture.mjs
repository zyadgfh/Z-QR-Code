import {chromium as pw} from 'playwright-core';
import chromium from '@sparticuz/chromium';
import fs from 'node:fs/promises';
const browser=await pw.launch({executablePath:await chromium.executablePath(),args:chromium.args,headless:true});
const context=await browser.newContext({viewport:{width:1440,height:900},locale:'ar-EG',reducedMotion:'reduce'});
const base='http://127.0.0.1:8080';
const page=await context.newPage();
const log=[];
async function shot(name,url,viewport){
 if(viewport) await page.setViewportSize(viewport);
 if(url) await page.goto(base+url,{waitUntil:'domcontentloaded'});
 await page.waitForTimeout(2000);
 await page.screenshot({path:`assets/ui/${name}.png`});
 log.push({name,url:page.url(),capturedAt:new Date().toISOString(),viewport:page.viewportSize(),body:(await page.locator('body').innerText()).slice(0,12000)});
 console.log(name,log.at(-1).body.slice(0,220));
}
// Demo's real customer interface. Deliberately not the forbidden live /nile-cafe/t/3 route.
await shot('menu','/nile-cafe/t/2',{width:480,height:760});
await page.getByText('قهوة تركية',{exact:true}).first().click();
await page.waitForTimeout(500);
await shot('options');

await page.getByRole('button',{name:/أضف للسلة/}).click();
await shot('cart','/nile-cafe/cart?t=2');
await page.locator('textarea').fill('سكر خفيف');
console.log('cart buttons',await page.getByRole('button').allTextContents());
const send=page.getByRole('button',{name:/إرسال الطلب/}); const box=await send.boundingBox(); await page.mouse.move(box.x+box.width/2,box.y+box.height/2); await page.mouse.down(); await page.mouse.move(45,box.y+box.height/2,{steps:30}); await page.mouse.up();
await page.waitForTimeout(1500);
console.log('after send',await page.locator('body').innerText());
await shot('status');
const auth=await context.request.post(base+'/api/auth/login',{data:{email:'owner@nile.app',password:'owner123'}});
const {token}=await auth.json(); if(!token) throw Error('Demo login failed');
await page.evaluate(t=>localStorage.setItem('qm-token',t),token);
await shot('orders','/dash',{width:1200,height:780});
await shot('kds','/dash/kds');
await shot('pos','/dash/pos');
await page.getByRole('button',{name:/قهوة تركية/}).first().click();
await shot('pos-cart');
await shot('admin-menu','/dash/menu');
await page.getByRole('button',{name:'استيراد CSV',exact:true}).click();
await page.locator('input[type=file]').setInputFiles({name:'menu-demo.csv',mimeType:'text/csv',buffer:Buffer.from('category,name,price\nمشروبات ساخنة,إسبريسو,30\n')});
await page.getByRole('button',{name:'معاينة جافة',exact:true}).click();
await shot('import-review');
await shot('tables','/dash/tables');
await shot('settings','/dash/settings');
for(const [name,label] of [['branding','المظهر'],['branches','الفروع'],['loyalty','الولاء والنقاط'],['discounts','أكواد الخصم']]) { await page.getByRole('heading',{name:label,exact:true}).scrollIntoViewIfNeeded(); await shot(name); }
await shot('receipt-source','/dash');
const popPromise=context.waitForEvent('page');
await page.getByRole('button',{name:'طباعة / حفظ PDF'}).first().click();
const receipt=await popPromise;
await receipt.waitForLoadState(); await receipt.setViewportSize({width:380,height:560});
await receipt.screenshot({path:'assets/ui/receipt.png'});
log.push({name:'receipt',source:'Real printReceipt popup from demo order',capturedAt:new Date().toISOString()});
await fs.writeFile('assets/ui/capture-log.json',JSON.stringify(log,null,2));
await browser.close();
