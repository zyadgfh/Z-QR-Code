/* Deterministic 84-second GSAP composition. HyperFrames and local renderer share this timeline. */
(() => {
 const tl=gsap.timeline({paused:true});
 const mm=gsap.matchMedia();
 mm.add({reduce:'(prefers-reduced-motion: reduce)',all:'(min-width: 0px)'},ctx=>{
  const reduce=ctx.conditions.reduce;
  window.FILM.forEach((s,i)=>{
   const e=document.getElementById(s.id),d=s.end-s.start;
   tl.set(e,{visibility:'visible',opacity:1},s.start);
   if(!reduce){tl.fromTo(e.querySelector('.copy'),{y:25,opacity:0},{y:0,opacity:1,duration:.65,ease:'power3.out'},s.start+.08);}
   if(s.shots){
    s.shots.forEach(([name,offset],j)=>{
     const shot=e.querySelector('[data-shot="'+name+'"]');
     const next=s.shots[j+1]?.[1]??d;
     tl.set(shot,{visibility:'visible',opacity:1},s.start+offset);
     if(j&&!reduce)tl.fromTo(shot,{opacity:0,y:12},{opacity:1,y:0,duration:.35,ease:'power2.out'},s.start+offset);
     tl.set(shot,{visibility:'hidden'},s.start+next);
    });
    if(!reduce)tl.fromTo(e.querySelector('.screen-shell,.phone-shell'),{y:36,opacity:0},{y:0,opacity:1,duration:.7,ease:'power3.out'},s.start+.15);
   }
   if(s.kind==='intro'&&!reduce){tl.fromTo('.token',{opacity:0,y:16},{opacity:1,y:0,stagger:.9,duration:.7},1.6);}
   if(s.kind==='qr'&&!reduce){tl.fromTo('#solution .qr-card',{scale:.87,rotation:-4,opacity:0},{scale:1,rotation:0,opacity:1,duration:.75,ease:'power3.out'},s.start+.3);tl.fromTo('.scan-line',{y:0,opacity:0},{y:300,opacity:1,duration:2.2,repeat:1,ease:'sine.inOut'},s.start+.8);}
   if(s.kind==='cta'&&!reduce)tl.fromTo('.pricebox,.cta .qr-card,.contact',{y:16,opacity:0},{y:0,opacity:1,stagger:.15,duration:.6,ease:'power2.out'},s.start+.15);
   tl.set(e,{visibility:'hidden'},s.end);
  });
 });
 // Keep the final CTA held to the last encoded frame; do not fade to black.

 window.__timelines={root:tl};
 window.seekFilm=t=>{const time=Math.max(0,Math.min(83.999,t));tl.seek(time+0.000001);document.querySelector('#sceneCount').textContent=`0${Math.min(9,window.FILM.findIndex(s=>time>=s.start&&time<s.end)+1)} / 09`;};
 window.seekFilm(0);
 window.FILM_READY=document.fonts.ready.then(()=>Promise.all([...document.images].map(im=>im.decode())));
})();
