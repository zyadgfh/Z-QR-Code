// Isolated, in-memory capture environment. Never connects to production services.
const path=require('path');
const express=require('../../node_modules/express');
const {createApp}=require('../../server/app');
const {app}=createApp({env:{NODE_ENV:'development',DB_ADAPTER:'memory',MFA_ENFORCED:'0',ALLOW_PREVIEW_EMBED:'1'}});
app.use(express.static(path.resolve(__dirname,'../../client/dist')));
app.get(/.*/,(req,res)=>res.sendFile(path.resolve(__dirname,'../../client/dist/index.html')));
app.listen(8080,'0.0.0.0',()=>console.log('Isolated demo :8080'));
