/* Z QR Menu — v2 film. Deterministic GSAP composition driven by ../plan.json.
   ?fmt=169 (1920x1080 master) | ?fmt=45 (1080x1350 reframe). window.seekFilm(t) renders any frame. */
(async () => {
  const q = new URLSearchParams(location.search);
  const F45 = q.get('fmt') === '45';
  document.documentElement.className = F45 ? 'f45' : 'f169';
  const W = F45 ? 1080 : 1920, H = F45 ? 1350 : 1080;
  const PLAN = q.get('plan');
  const plan = await (await fetch(PLAN ? `../plan-${PLAN}.json` : '../plan.json')).json();
  const UI = (n) => `../assets/ui/${n}.png`;
  const stage = document.getElementById('stage');
  const tl = gsap.timeline({paused: true});
  const P = (a, b) => (F45 ? b : a);
  const el = (tag, cls, parent, css = {}, html = '') => {
    const e = document.createElement(tag); if (cls) e.className = cls; Object.assign(e.style, css);
    if (html) e.innerHTML = html; (parent || stage).appendChild(e); return e;
  };
  const px = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? v + 'px' : v]));
  const CHECK = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="11" fill="#0a84ff"/><path d="M7 12.5l3.2 3.2L17 9" stroke="#1c1c1e" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const STAR = '<svg viewBox="0 0 24 24" width="40" height="40"><path d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3 6.1 20.6l1.3-6.6L2.5 9.4l6.6-.8z" fill="#f5b942"/></svg>';
  const IN = (t, d = 0.6) => ({duration: d, ease: 'power3.out', immediateRender: false});
  const show = (e, at, from = {}, d = 0.6) => {
    tl.set(e, {visibility: 'visible'}, at);
    tl.fromTo(e, {opacity: 0, ...from}, {opacity: 1, x: 0, y: 0, scale: 1, rotation: 0, ...IN(at, d)}, at);
  };
  const hide = (e, at, d = 0.3) => { tl.to(e, {opacity: 0, duration: d, ease: 'power1.in'}, at); tl.set(e, {visibility: 'hidden'}, at + d); };

  // ---------- persistent background + HUD ----------
  const bg = el('div', '', stage); bg.id = 'bg';
  const b1 = el('div', 'blob b1', bg), b2 = el('div', 'blob b2', bg), b3 = el('div', 'blob b3', bg);
  const grid = el('div', 'grid', bg); el('div', 'vig', bg);
  tl.to(b1, {x: 260, y: 160, duration: plan.total, ease: 'none'}, 0);
  tl.to(b2, {x: -300, y: -120, duration: plan.total, ease: 'none'}, 0);
  tl.to(b3, {x: -400, y: 200, scale: 1.4, duration: plan.total, ease: 'none'}, 0);
  tl.to(grid, {x: 60, y: 60, duration: plan.total, ease: 'none'}, 0);
  const hud = el('div', '', stage); hud.id = 'hud';
  const bar = el('div', 'bar', hud); const barFill = el('i', '', bar);
  tl.to(barFill, {scaleX: 1, duration: plan.total, ease: 'none'}, 0);
  const mark = el('div', 'mark', hud, {}, '<i>' + '<b></b>'.repeat(9) + '</i><span>QR Menu</span>');
  const chap = el('div', 'chap', hud, {visibility: 'hidden'}, '<span class="n"></span><span class="t"></span>');
  plan.chapters.forEach((c, i) => {
    const next = plan.chapters[i + 1]?.start ?? (plan.beats.find((b) => b.v.t === 'offer') || {start: plan.total}).start;
    tl.call(() => { chap.querySelector('.n').textContent = c.n + ' / 06'; chap.querySelector('.t').textContent = c.title; }, null, c.start + 0.01);
    tl.set(chap, {visibility: 'visible', opacity: 1}, c.start + 2.2);
    tl.set(chap, {visibility: 'hidden'}, next);
  });
  // tl.call during seek: make text deterministic by also setting it inside seekFilm (below)
  const chapAt = (t) => [...plan.chapters].reverse().find((c) => t >= c.start);

  // ---------- captions ----------
  const caps = el('div', '', stage); caps.id = 'caps';
  const chunk = (text, max) => {
    const parts = text.split(/(?<=[،,.؟?:!])\s+/); const out = [];
    for (const p of parts) { if (out.length && (out[out.length - 1] + ' ' + p).length <= max) out[out.length - 1] += ' ' + p; else out.push(p); }
    return out;
  };
  for (const b of plan.beats) {
    const parts = chunk(b.text, F45 ? 46 : 62); const total = parts.reduce((n, p) => n + p.length, 0);
    let t = b.speechStart;
    parts.forEach((p, i) => {
      const d = (b.speech * p.length) / total;
      const c = el('div', 'cap s' + b.s, caps, {}, (i === 0 || true ? `<span class="who">${b.speaker}</span>` : '') + p);
      tl.set(c, {visibility: 'visible'}, t - 0.05);
      tl.fromTo(c, {opacity: 0, y: 14}, {opacity: 1, y: 0, duration: 0.25, ease: 'power2.out', immediateRender: false}, t - 0.05);
      const end = i === parts.length - 1 ? b.speechStart + b.speech + 0.25 : t + d - 0.02;
      tl.set(c, {visibility: 'hidden'}, end);
      t += d;
    });
  }

  // ---------- components ----------
  const PH_RATIO = 430 / 932;
  function phone(parent, x, y, h, shots) {
    const w = Math.round((h - 28) * PH_RATIO + 28);
    const root = el('div', 'phone', parent, px({left: x, top: y, width: w, height: h}));
    const scr = el('div', 'scr', root); el('div', 'notch', root);
    const imgs = shots.map((s) => { const i = el('img', '', scr); i.src = UI(s); return i; });
    return {root, imgs, w, h, scr};
  }
  function desk(parent, x, y, w, shots, url, dark) {
    const vpH = Math.round((w * 900) / 1440);
    const root = el('div', 'desk' + (dark ? ' dark' : ''), parent, px({left: x, top: y, width: w, height: vpH + 42}));
    el('div', 'chrome', root, {}, `<b></b><b></b><b></b><span>${url}</span>`);
    const vp = el('div', 'vp', root); const zoom = el('div', '', vp, {position: 'absolute', inset: 0, transformOrigin: '50% 50%'});
    const imgs = shots.map((s) => { const i = el('img', '', zoom); i.src = UI(s); i.dataset.h = (w * plan.sizes[s][1]) / plan.sizes[s][0]; return i; });
    return {root, vp, zoom, imgs, w, vpH};
  }
  function sequence(imgs, b, slide = 30) {
    imgs.forEach((im, i) => {
      const at = b.start + (b.shotTimes[i] ?? 0);
      tl.set(im, {visibility: 'visible'}, at);
      if (i > 0) {
        tl.fromTo(im, {opacity: 0, x: -slide}, {opacity: 1, x: 0, duration: 0.4, ease: 'power2.out', immediateRender: false}, at);
        tl.set(imgs[i - 1], {visibility: 'hidden'}, at + 0.42);
      }
    });
  }
  function ripple(parent, x, y, at) {
    const r = el('div', 'ripple', parent, px({left: x, top: y}));
    tl.set(r, {visibility: 'visible'}, at);
    tl.fromTo(r, {scale: 0.3, opacity: 1}, {scale: 1.5, opacity: 0, duration: 0.7, ease: 'power2.out', immediateRender: false}, at);
    tl.set(r, {visibility: 'hidden'}, at + 0.72);
  }
  function chips(parent, list, x, y, b, size) {
    const box = el('div', 'chips', parent, px({position: 'absolute', right: x, top: y}));
    list.forEach((c, i) => {
      const e = el('div', 'chip', box, size ? {fontSize: size + 'px'} : {}, CHECK + `<span>${c}</span>`);
      show(e, b.speechStart + 0.2 + (i * b.speech * 0.85) / list.length, {x: -60});
    });
    return box;
  }
  function label(parent, text, x, y, at, until) {
    const l = el('div', 'label', parent, px({right: x, top: y}), text);
    show(l, at, {y: -16}, 0.4); if (until) hide(l, until);
    return l;
  }
  function packet(parent, x0, y0, x1, y1, at) {
    for (let k = 0; k < 3; k++) {
      const d = el('div', '', parent, px({position: 'absolute', left: x0, top: y0, width: 22, height: 22, margin: '-11px 0 0 -11px', borderRadius: '50%', background: '#0a84ff', boxShadow: '0 0 24px #0a84ff', visibility: 'hidden', zIndex: 9}));
      const t0 = at + k * 0.12;
      tl.set(d, {visibility: 'visible'}, t0);
      tl.fromTo(d, {x: 0}, {x: x1 - x0, duration: 0.9, ease: 'power1.inOut', immediateRender: false}, t0);
      tl.fromTo(d, {y: 0}, {y: y1 - y0, duration: 0.9, ease: 'back.in(2.2)', immediateRender: false}, t0);
      tl.set(d, {visibility: 'hidden'}, t0 + 0.9);
    }
  }
  function qrGrid(parent, rows, cell, css) {
    const n = rows.length;
    const g = el('div', 'qrgrid', parent, {...px(css), gridTemplateColumns: `repeat(${n},${cell}px)`, gridAutoRows: cell + 'px'});
    const cells = [];
    rows.forEach((r, y) => [...r].forEach((v, x) => { const i = el('i', v === '1' ? '' : 'o', g); if (v === '1') cells.push([i, Math.hypot(x - n / 2, y - n / 2)]); }));
    return {g, cells, size: n * cell + 52};
  }
  const tablesGrid = (parent, css, withQR) => {
    const g = el('div', 'tables', parent, px(css));
    const QRP = '1110110001101011000111011'.split('');
    return [...Array(12)].map((_, i) => {
      const t = el('div', 'tbl', g, {}, String(i + 1));
      const qr = withQR ? el('div', 'qr', t, {}, QRP.map((v) => `<i class="${v === '1' ? '' : 'o'}"></i>`).join('')) : null;
      const bub = el('div', 'bubble', t);
      return {t, qr, bub};
    });
  };

  // ---------- beat builders ----------
  const B = {};
  B.hook = (b, L) => {
    const s = b.start, k = b.v.k;
    if (k === 'rush' || k === 'question') {
      const tb = tablesGrid(L, P({left: 170, top: 270}, {left: 135, top: k === 'question' ? 580 : 520}), k === 'question');
      tb.forEach((x, i) => show(x.t, s + 0.15 + i * 0.05, {scale: 0.6}, 0.45));
      if (k === 'rush') {
        const msgs = ['المنيو لو سمحت', 'الحساب!', 'طلبي فين؟', 'لسه مستني', 'ممكن نطلب؟', 'فين الجرسون؟'];
        [5, 2, 9, 0, 11, 6].forEach((ti, j) => {
          const bb = tb[ti].bub; bb.textContent = msgs[j];
          const at = s + 1.4 + j * 0.75;
          tl.fromTo(bb, {opacity: 0, y: 12, scale: 0.7}, {opacity: 1, y: 0, scale: 1, duration: 0.3, ease: 'back.out(2)', immediateRender: false}, at);
          tl.to(bb, {opacity: 0, duration: 0.25}, at + 2.2);
        });
        const clock = el('div', 'clock', L, px(P({left: 1460, top: 210}, {left: 410, top: 140})));
        const hh = el('i', 'hh', clock), mm = el('i', 'mm', clock);
        tl.fromTo(hh, {rotation: 220}, {rotation: 240, duration: b.dur, ease: 'none', immediateRender: false}, s);
        tl.fromTo(mm, {rotation: -30}, {rotation: 330, duration: b.dur, ease: 'none', immediateRender: false}, s);
        show(clock, s + 0.1, {scale: 0.7});
        const tx = el('div', 'big', L, px(P({left: 1300, top: 520, width: 580, fontSize: 64}, {left: 60, top: 420, width: 960, fontSize: 0})), '8:00 مساءً<br><span style="color:#f5b942">الكافيه مليان</span>');
        if (!F45) show(tx, s + 0.8, {y: 30});
      } else {
        tb.forEach((x, i) => tl.fromTo(x.qr, {opacity: 0, scale: 0.4}, {opacity: 1, scale: 1, duration: 0.35, ease: 'back.out(2)', immediateRender: false}, s + 0.8 + i * 0.12));
        const scr = el('div', 'screenIcon', L, px(P({left: 1340, top: 380}, {left: 330, top: 1040 - 900 + 40})), 'شاشتك');
        if (F45) scr.style.top = '150px';
        tl.fromTo(scr, {opacity: 0, scale: 0.8}, {opacity: 1, scale: 1, duration: 0.5, ease: 'back.out(1.6)', immediateRender: false}, s + 2.0);
        [0, 3, 6, 9, 11].forEach((ti, j) => {
          const col = ti % 4, row = Math.floor(ti / 4);
          const x0 = P(170, 135) + col * 220 + 75, y0 = P(270, 580) + row * 196 + 75;
          packet(L, x0, y0, P(1550, 540), P(515, 285), s + 2.4 + j * 0.25);
        });
      }
    }
    if (k === 'chaos') {
      const cx = P(760, 540), cy = P(470, 600);
      const tk = [...Array(7)].map((_, i) => el('div', 'ticket', L, px({left: cx - 105, top: cy - 135}), `ترابيزة ${[3, 9, 5, 1, 12, 7, 4][i]}<i></i><i></i><i></i><i></i>`));
      tk.forEach((t, i) => {
        const ang = (i / 7) * Math.PI * 2;
        tl.set(t, {visibility: 'visible'}, s + 0.3 + i * 0.55);
        tl.fromTo(t, {x: Math.cos(ang) * 1100, y: Math.sin(ang) * 800, rotation: i * 47 - 120, opacity: 1}, {x: (i - 3) * 38, y: (i % 3) * 22 - 20, rotation: (i % 2 ? 1 : -1) * (8 + i * 3), duration: 0.6, ease: 'power3.out', immediateRender: false}, s + 0.3 + i * 0.55);
      });
      tk.forEach((t) => (t.style.visibility = 'hidden'));
      const st = el('div', 'stamp', L, px({left: cx - 130, top: cy - 60}), 'اتنسى!');
      tl.fromTo(st, {opacity: 0, scale: 2.4}, {opacity: 1, scale: 1, duration: 0.3, ease: 'power4.in', immediateRender: false}, s + b.dur * 0.42);
      const tm = el('div', 'timer', L, px(P({left: 1350, top: 300}, {left: 330, top: 130})), '00:00');
      const lab = el('div', 'big', L, px(P({left: 1240, top: 450, width: 600, fontSize: 40}, {left: 140, top: 270, width: 800, fontSize: 36})), 'ترابيزة 9 مستنية المنيو');
      show(tm, s + 2.6, {y: 20}); show(lab, s + 2.8, {y: 20});
      const o = {v: 0};
      tl.fromTo(o, {v: 0}, {v: 15, duration: b.dur - 3, ease: 'power2.in', immediateRender: false, onUpdate: () => { const m = Math.floor(o.v), sec = Math.floor((o.v % 1) * 60); tm.textContent = `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`; }}, s + 2.6);
    }
    if (k === 'question') {
      const tx = el('div', 'big', L, px(P({left: 160, top: 120, width: 1600, fontSize: 64}, {left: 40, top: 1100 - 260, width: 1000, fontSize: 50})), 'منيو لكل ترابيزة… <span style="color:#0a84ff">والطلب على شاشتك في ثانية؟</span>');
      if (F45) { tx.style.top = '435px'; tx.style.fontSize = '42px'; }
      show(tx, s + 0.3, {y: 30});
    }
  };
  B.brand = (b, L) => {
    const s = b.start;
    const cell = P(15, 14);
    const q = qrGrid(L, plan.qr.site, cell, {left: 0, top: 0});
    const cx = W / 2 - q.size / 2, cy = P(H / 2 - q.size / 2 - 40, 210);
    q.g.style.left = cx + 'px'; q.g.style.top = cy + 'px';
    tl.set(q.g, {visibility: 'visible'}, s);
    tl.fromTo(q.g, {opacity: 0}, {opacity: 1, duration: 0.2, immediateRender: false}, s);
    q.cells.forEach(([c, d]) => tl.fromTo(c, {scale: 0}, {scale: 1, duration: 0.25, ease: 'back.out(3)', immediateRender: false}, s + 0.1 + d * 0.035));
    const move = s + 1.6;
    tl.to(q.g, P({x: 560, scale: 0.78, duration: 0.8, ease: 'power3.inOut'}, {y: -60, scale: 0.6, duration: 0.8, ease: 'power3.inOut'}), move);
    const word = el('div', 'word', L, px(P({right: 860, top: 330}, {left: 0, width: 1080, textAlign: 'center', top: 640, fontSize: 120})), 'QR <span>Menu</span>');
    show(word, move + 0.3, P({x: -80}, {y: 40}), 0.8);
    const tag = el('div', 'big', L, px(P({right: 760, top: 540, width: 900, fontSize: 46, textAlign: 'right'}, {left: 40, width: 1000, top: 800, fontSize: 40})), 'منيو QR لكافيهك. من غير عمولة.');
    show(tag, move + 0.7, {y: 24});
    const row = el('div', '', L, px(P({position: 'absolute', right: 760, top: 650, display: 'flex', gap: '16px'}, {position: 'absolute', left: 0, width: 1080, top: 880, display: 'flex', gap: '12px', justifyContent: 'center', flexWrap: 'wrap'})));
    ['على موبايل الزبون', 'الطلب على الداشبورد', '0% عمولة'].forEach((t, i) => { const p = el('div', 'pill', row, F45 ? {fontSize: '24px'} : {}, t); show(p, b.speechStart + 2.2 + i * 1.6, {y: 20}, 0.4); });
  };
  B.chapter = (b, L) => {
    const s = b.start;
    const wipe = el('div', '', L, px({position: 'absolute', left: 0, top: 0, width: W, height: H, background: 'linear-gradient(120deg,#0a84ff,#5e5ce6)', transformOrigin: 'right'}));
    tl.fromTo(wipe, {scaleX: 0}, {scaleX: 1, duration: 0.45, ease: 'power3.inOut', immediateRender: false}, s - 0.1);
    tl.to(wipe, {opacity: 0.0, duration: 0.6}, s + 0.6);
    const n = el('div', 'num', L, px(P({right: 160, top: 250, fontSize: 300, color: 'transparent', WebkitTextStroke: '4px #0a84ff'}, {right: 70, top: 330, fontSize: 260, color: 'transparent', WebkitTextStroke: '4px #0a84ff'})), b.v.n);
    const t = el('div', 'h1', L, px(P({right: 160, top: 580, fontSize: 104}, {right: 70, top: 640, fontSize: 92, width: 940})), b.v.title);
    const sub = el('div', '', L, px(P({position: 'absolute', right: 164, top: 730, fontSize: 38, fontWeight: 600, color: 'rgba(255,255,255,.75)'}, {position: 'absolute', right: 74, top: 790, width: 940, fontSize: 34, fontWeight: 600, color: 'rgba(255,255,255,.75)'})), b.v.sub);
    const line = el('div', '', L, px(P({position: 'absolute', right: 164, top: 714, width: 420, height: 6, background: '#0a84ff', borderRadius: 3, transformOrigin: 'right'}, {position: 'absolute', right: 74, top: 770, width: 380, height: 6, background: '#0a84ff', borderRadius: 3, transformOrigin: 'right'})));
    show(n, s + 0.15, {x: -120}, 0.7); show(t, s + 0.3, {y: 50}, 0.7); show(sub, s + 0.55, {y: 30});
    tl.fromTo(line, {scaleX: 0}, {scaleX: 1, duration: 0.6, ease: 'power3.out', immediateRender: false}, s + 0.5);
    // decorative QR dots
    for (let i = 0; i < 18; i++) {
      const d = el('div', '', L, px({position: 'absolute', left: P(150, 60) + (i % 6) * 56, top: P(300, 1000) + Math.floor(i / 6) * 56, width: 40, height: 40, borderRadius: 8, background: i % 4 ? 'rgba(10,132,255,.18)' : '#0a84ff'}));
      tl.fromTo(d, {scale: 0}, {scale: 1, duration: 0.3, ease: 'back.out(2)', immediateRender: false}, s + 0.3 + ((i * 7) % 18) * 0.04);
      if (F45 && i >= 12) d.remove();
    }
  };
  B.phone = (b, L) => {
    const s = b.start;
    const h = P(900, 1010), x = P(300, 50), y = P(95, 150);
    const ph = phone(L, x, y, h, b.v.shots);
    show(ph.root, s, {y: 80}, 0.7);
    tl.fromTo(ph.root, {rotation: -1.5}, {rotation: 1, duration: b.dur, ease: 'sine.inOut', immediateRender: false}, s);
    sequence(ph.imgs, b);
    const kick = el('div', 'kicker', L, px(P({right: 170, top: 170}, {right: 40, top: 160})), (plan.chapters.slice().reverse().find((c) => c.start <= s) || {}).title || '');
    show(kick, s + 0.2, {y: 20});
    chips(L, b.v.chips || [], P(170, 40), P(240, 230), b, F45 ? 30 : null);
    const sw = ph.w - 28, sh = h - 28, ox = x + 14, oy = y + 14;
    if (b.id === 'c2') {
      const at = b.start + b.shotTimes[1];
      [[0.66, 0.62], [0.54, 0.70], [0.27, 0.82]].forEach(([fx, fy], i) => ripple(L, ox + fx * sw, oy + fy * sh, at + 0.5 + i * 0.7));
      const pr = el('div', 'pill', L, px({position: 'absolute', left: ox + sw * 0.18, top: oy + sh * 0.89, fontSize: 30, zIndex: 6}), '88 ج.م');
      show(pr, at + 2.7, {scale: 0.5}, 0.4);
    }
    if (b.id === 'c3') {
      const at = b.start + b.shotTimes[2];
      const arrow = el('div', 'pill', L, px({position: 'absolute', left: ox + sw * 0.62, top: oy + sh * 0.935, fontSize: 30, zIndex: 6}), '← اسحب');
      tl.set(arrow, {visibility: 'visible'}, at - 0.6);
      tl.fromTo(arrow, {opacity: 0, x: 0}, {opacity: 1, x: -sw * 0.45, duration: 0.9, ease: 'power2.inOut', immediateRender: false}, at - 0.6);
      tl.to(arrow, {opacity: 0, duration: 0.2}, at + 0.35);
    }
    if (b.v.scan) {
      const card = el('div', '', L, px({position: 'absolute', left: P(60, 600), top: P(640, 880), width: 260, height: 300, borderRadius: 26, background: '#f7efe4', boxShadow: '0 30px 60px rgba(0,0,0,.5)', padding: 22, color: '#2a1d14', textAlign: 'center', fontWeight: 800, fontSize: 26, zIndex: 7}), 'ركن البُن<br>ترابيزة 7');
      const g = qrGrid(card, plan.qr.site, 5, {position: 'relative', left: 0, top: 0, margin: '10px auto 0', padding: 10, borderRadius: 12, boxShadow: 'none'});
      g.g.style.position = 'relative'; g.g.style.display = 'inline-grid';
      const scan = el('div', '', card, px({position: 'absolute', left: 30, right: 30, top: 100, height: 4, background: '#0a84ff', boxShadow: '0 0 18px #0a84ff'}));
      show(card, s + 0.1, {y: 60, rotation: -8}, 0.6);
      tl.fromTo(scan, {y: 0}, {y: 160, duration: 0.9, ease: 'sine.inOut', yoyo: true, repeat: 3, immediateRender: false}, s + 0.6);
    }
  };
  B.desk = (b, L) => {
    const s = b.start, w = P(1280, 1020), x = P((1920 - 1280) / 2, 30), y = P(96, 250);
    const url = 'z-qr-menu.vercel.app' + ({t02: '/dash/kds', t03: '/dash/display', t04: '/dash/pos', t05: '/dash/pos', t06: '/dash/menu', t07: '/dash/menu', t08: '/dash/menu', t10: '/dash/menu', t11: '/dash/tables', t15: '/dash/staff', t16: '/dash/analytics'}[b.v.shots[0].slice(0, 3)] || '/dash');
    const dk = desk(L, x, y, w, b.v.shots, url, b.v.dark);
    show(dk.root, s, {y: 70, scale: 0.96}, 0.7);
    sequence(dk.imgs, b, 0);
    const [fx, fy, fs] = b.v.focus || [0.5, 0.5, 1.12];
    if (b.v.pan) {
      const ih = +dk.imgs[0].dataset.h; const travel = Math.max(0, ih - dk.vpH);
      tl.fromTo(dk.zoom, {y: 0}, {y: -travel, duration: b.dur - 1.2, ease: 'sine.inOut', immediateRender: false}, s + 0.8);
    } else {
      dk.zoom.style.transformOrigin = `${fx * 100}% ${fy * 100}%`;
      tl.fromTo(dk.zoom, {scale: 1}, {scale: fs, duration: Math.max(1, b.dur - 1.4), ease: 'power2.inOut', immediateRender: false}, s + 0.9);
    }
    (b.v.labels || []).forEach((t, i) => label(L, t, P(260, 50), P(60, 175), b.start + (b.shotTimes[i] ?? 0) + 0.3, b.v.labels[i + 1] ? b.start + b.shotTimes[i + 1] : null));
    if (b.v.chipsOver) {
      const row = el('div', '', L, px(P({position: 'absolute', left: 0, width: W, top: 840, display: 'flex', gap: '14px', justifyContent: 'center', zIndex: 8}, {position: 'absolute', left: 0, width: W, top: 960, display: 'flex', gap: '10px', justifyContent: 'center', flexWrap: 'wrap', padding: '0 30px', zIndex: 8})));
      b.v.chipsOver.forEach((t, i) => { const p = el('div', 'pill', row, {fontSize: P('32px', '28px'), padding: '10px 26px'}, t); show(p, b.speechStart + b.speech * 0.42 + i * 0.45, {y: 30, scale: 0.6}, 0.35); });
    }
    if (b.v.counters) {
      const kp = [['315', 'طلب'], ['34168', 'ج.م إيراد'], ['108', 'ج.م متوسط الفاتورة'], ['4.4', 'متوسط التقييم']];
      const row = el('div', '', L, px(P({position: 'absolute', left: 0, width: W, top: 760, display: 'flex', gap: '22px', justifyContent: 'center', zIndex: 8}, {position: 'absolute', left: 0, width: W, top: 690, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', padding: '0 40px', zIndex: 8})));
      kp.forEach(([v, l], i) => {
        const c = el('div', '', row, {background: 'rgba(11,13,19,.9)', border: '2px solid #0a84ff', borderRadius: '24px', padding: '16px 30px', textAlign: 'center', minWidth: '240px'}, `<div style="font-size:56px;font-weight:800;direction:ltr">${i === 3 ? STAR : ''}<span class="v">0</span></div><div style="font-size:24px;font-weight:600;opacity:.8">${l}</div>`);
        const at = b.speechStart + 1.6 + i * 1.1; show(c, at, {y: 40}, 0.45);
        const o = {v: 0}, tgt = parseFloat(v), span = c.querySelector('.v');
        tl.fromTo(o, {v: 0}, {v: tgt, duration: 1, ease: 'power2.out', immediateRender: false, onUpdate: () => { span.textContent = v.includes('.') ? o.v.toFixed(1) : Math.round(o.v).toLocaleString('en-US'); }}, at);
      });
    }
  };
  B.duo = (b, L) => {
    const s = b.start;
    const dw = P(1180, 1020), dx = P(110, 30), dy = P(150, 150);
    const dk = desk(L, dx, dy, dw, [b.v.desk], 'z-qr-menu.vercel.app/dash');
    show(dk.root, s, {x: P(-80, 0), y: P(0, -60)}, 0.7);
    tl.set(dk.imgs[0], {visibility: 'visible'}, s);
    const [fx, fy, fs] = b.v.focus || [0.5, 0.5, 1.4];
    dk.zoom.style.transformOrigin = `${fx * 100}% ${fy * 100}%`;
    tl.fromTo(dk.zoom, {scale: 1}, {scale: fs, duration: 1.4, ease: 'power3.inOut', immediateRender: false}, s + 1.4);
    const shots = [b.v.phone, ...(b.v.phone2 ? [b.v.phone2] : [])];
    const ph = phone(L, P(1390, 720), P(110, 600), P(830, 620), shots);
    ph.root.style.zIndex = 4;
    show(ph.root, s + 0.1, {x: P(80, 0), y: P(0, 80)}, 0.7);
    tl.set(ph.imgs[0], {visibility: 'visible'}, s);
    if (ph.imgs[1]) { const at = b.speechStart + b.speech * 0.5; tl.set(ph.imgs[1], {visibility: 'visible'}, at); tl.fromTo(ph.imgs[1], {opacity: 0}, {opacity: 1, duration: 0.35, immediateRender: false}, at); }
    packet(L, P(1400, 730), P(520, 900), P(dx + dw * 0.75, dx + dw * 0.7), P(dy + 380, dy + 330), s + 0.9);
    if (b.id === 'c4') {
      const ping = el('div', 'label', L, px(P({right: 560, top: 92}, {right: 40, top: 80})), 'طلب جديد — ترابيزة 7');
      show(ping, s + 1.5, {y: -20, scale: 0.8}, 0.4);
    }
  };
  B.cards = (b, L) => {
    const s = b.start, order = b.v.imgs, w = P(1180, 1000);
    const seg = b.speech / order.length;
    order.forEach((n, i) => {
      const h = (w * plan.sizes[n][1]) / plan.sizes[n][0];
      const c = el('div', 'card', L, px({left: (W - w) / 2, top: P(500, 640) - h / 2, width: w, visibility: 'hidden'}));
      el('img', '', c).src = UI(n);
      const at = i === 0 ? s + 0.1 : b.speechStart + i * seg;
      tl.set(c, {visibility: 'visible'}, at);
      tl.fromTo(c, {opacity: 0, x: -260, rotationY: -25, scale: 0.9}, {opacity: 1, x: 0, rotationY: 0, scale: 1, duration: 0.55, ease: 'power3.out', immediateRender: false}, at);
      if (i < order.length - 1) {
        const out = b.speechStart + (i + 1) * seg;
        tl.to(c, {opacity: 0, x: 260, scale: 0.92, duration: 0.45, ease: 'power2.in'}, out - 0.05);
        tl.set(c, {visibility: 'hidden'}, out + 0.4);
      }
    });
    const names = ['هوية المحل والعملة', 'الثيم واللون', 'السوشيال واللوكيشن', 'الفروع', 'نقاط الولاء', 'أكواد الخصم'];
    names.forEach((t, i) => label(L, t, P(370, 40), P(110, 170), (i === 0 ? s + 0.4 : b.speechStart + i * seg + 0.2), i < names.length - 1 ? b.speechStart + (i + 1) * seg - 0.05 : null));
    const cur = el('div', 'pill', L, px({position: 'absolute', left: 0, right: 0, margin: '0 auto', width: 'max-content', top: P(830, 1000), fontSize: 30, direction: 'ltr'}), 'EGP · SAR · AED · KWD · QAR · BHD · OMR · JOD · USD · EUR');
    show(cur, b.speechStart + 0.4, {y: 20}, 0.4); hide(cur, b.speechStart + seg);
  };
  B.multi = (b, L) => {
    const s = b.start, h = P(820, 760);
    const xs = P([560, 990], [130, 584]);
    b.v.shots.forEach((sh, i) => {
      const ph = phone(L, xs[i], P(150, 260), h, [sh]);
      tl.set(ph.imgs[0], {visibility: 'visible'}, s);
      show(ph.root, s + i * 0.25, {y: 90, rotation: i ? 4 : -4}, 0.7);
      const lb = el('div', 'pill', L, px({position: 'absolute', left: xs[i] + ph.w / 2 - 110, top: P(90, 190), width: 220, justifyContent: 'center', fontSize: 30, whiteSpace: 'nowrap'}), b.v.labels[i]);
      show(lb, s + 0.6 + i * 0.3, {y: -20}, 0.4);
    });
  };
  B.app = (b, L) => {
    const s = b.start, h = P(860, 800);
    const ph = phone(L, P(300, (1080 - 400) / 2), P(110, 170), h, ['c01-menu']);
    tl.set(ph.imgs[0], {visibility: 'visible'}, s);
    show(ph.root, s, {y: 100}, 0.8);
    const tx = el('div', 'big', L, px(P({right: 170, top: 330, width: 900, fontSize: 84, textAlign: 'right'}, {left: 40, top: 1000, width: 1000, fontSize: 60})), 'متاح على<br><span style="color:#0a84ff">أندرويد وآيفون</span>');
    if (F45) tx.innerHTML = 'متاح على <span style="color:#0a84ff">أندرويد وآيفون</span>';
    show(tx, s + 0.4, {y: 40}, 0.7);
    const row = el('div', '', L, px(P({position: 'absolute', right: 170, top: 600, display: 'flex', gap: '18px'}, {position: 'absolute', left: 0, width: 1080, top: 95, display: 'flex', gap: '16px', justifyContent: 'center'})));
    ['Android', 'iPhone'].forEach((t, i) => { const p = el('div', 'chip', row, {direction: 'ltr', fontSize: '34px'}, t); show(p, s + 0.9 + i * 0.3, {y: 30}, 0.4); });
  };
  B.offer = (b, L) => {
    const s = b.start, k = b.v.k;
    if (k === 'trial') {
      const R = P(250, 230), cx = W / 2, cy = P(470, 520);
      const svg = el('div', '', L, px({position: 'absolute', left: cx - R - 20, top: cy - R - 20, width: 2 * R + 40, height: 2 * R + 40}), `<svg width="${2 * R + 40}" height="${2 * R + 40}"><circle cx="${R + 20}" cy="${R + 20}" r="${R}" stroke="rgba(255,255,255,.1)" stroke-width="22" fill="none"/><circle class="arc" cx="${R + 20}" cy="${R + 20}" r="${R}" stroke="#0a84ff" stroke-width="22" fill="none" stroke-linecap="round" stroke-dasharray="${2 * Math.PI * R}" stroke-dashoffset="${2 * Math.PI * R}" transform="rotate(-90 ${R + 20} ${R + 20})"/></svg>`);
      tl.to(svg.querySelector('.arc'), {attr: {'stroke-dashoffset': 0}, duration: 1.6, ease: 'power2.inOut'}, s + 0.3);
      const n = el('div', 'num', L, px({left: cx - 200, width: 400, top: cy - P(190, 175), fontSize: P(300, 280), textAlign: 'center'}), '7');
      show(n, s + 0.4, {scale: 0.4}, 0.6);
      const t = el('div', 'h1', L, px({left: 0, width: W, top: cy + R + P(50, 60), textAlign: 'center', fontSize: P(72, 64)}), 'أيام تجربة <span style="color:#0a84ff">مجانًا</span>');
      show(t, s + 0.8, {y: 40});
    }
    if (k === 'price') {
      const n = el('div', 'num', L, px({left: 0, width: W, top: P(160, 230), textAlign: 'center', fontSize: P(280, 250)}), '0');
      const o = {v: 0};
      show(n, s + 0.2, {y: 40});
      tl.fromTo(o, {v: 0}, {v: 399, duration: 1.1, ease: 'power3.out', immediateRender: false, onUpdate: () => (n.textContent = Math.round(o.v))}, s + 0.2);
      const u = el('div', 'h1', L, px({left: 0, width: W, top: P(450, 500), textAlign: 'center', fontSize: P(58, 54)}), 'جنيه في الشهر');
      show(u, s + 0.7, {y: 30});
      const z = el('div', 'stamp', L, px(P({left: 1380, top: 210}, {left: 640, top: 120}), {}), '0% عمولة');
      Object.assign(z.style, {borderColor: '#0a84ff', color: '#0a84ff', fontSize: P('54px', '44px')});
      tl.fromTo(z, {opacity: 0, scale: 2.2}, {opacity: 1, scale: 1, duration: 0.3, ease: 'power4.in', immediateRender: false}, b.speechStart + b.speech * 0.35);
      const pr = el('div', 'payrow', L, px({left: 0, width: W, top: P(620, 680), justifyContent: 'center'}));
      [['voda', 'Vodafone Cash'], ['insta', 'InstaPay']].forEach(([c, t], i) => { const p = el('div', 'pchip ' + c, pr, {}, t); show(p, b.speechStart + b.speech * 0.68 + i * 0.35, {y: 40, scale: 0.7}, 0.4); });
    }
    if (k === 'setup') {
      const st = el('div', 'steps', L, px(P({left: 0, width: W, top: 300, justifyContent: 'center'}, {left: 0, width: W, top: 170, flexDirection: 'column', alignItems: 'center', gap: '28px'})));
      ['نجهزلك المنيو', 'نطبعلك أكواد الترابيزات', 'تبدأ في يوم واحد'].forEach((t, i) => {
        const e = el('div', 'step', st, F45 ? {width: '760px'} : {}, `<div class="ix">${i + 1}</div><div class="t">${t}</div>`);
        show(e, b.speechStart + i * (b.speech / 3), {y: 60}, 0.5);
      });
    }
  };
  B.cta = (b, L) => {
    const s = b.start;
    const cell = P(14, 13), rows = plan.qr.wa, n = rows.length;
    const card = el('div', 'waCard', L, px(P({left: 190, top: 215, width: 520}, {left: (1080 - 520) / 2, top: 110, width: 520})));
    // one SVG path (no per-module seams) with a 2-module quiet zone, so phones and decoders read it cleanly
    let d = ''; rows.forEach((r, y) => [...r].forEach((v, x) => { if (v === '1') d += `M${x + 2} ${y + 2}h1v1h-1z`; }));
    const qs = el('div', '', card, {width: (n + 4) * cell + 'px', height: (n + 4) * cell + 'px', margin: '0 auto'});
    qs.innerHTML = `<svg viewBox="0 0 ${n + 4} ${n + 4}" width="100%" height="100%"><rect width="${n + 4}" height="${n + 4}" fill="#fff"/><path d="${d}" fill="#1c1c1e"/></svg>`;
    el('div', '', card, {marginTop: '18px', fontSize: '30px', fontWeight: 800, color: '#128c4b'}, 'امسح الكود وكلمنا واتساب');
    show(card, s + 0.1, {y: 60, scale: 0.9}, 0.7);
    const right = P({right: 160}, {left: 40, width: 1000, textAlign: 'center'});
    const h = el('div', 'h1', L, px({...right, top: P(255, 740), fontSize: P(84, 62)}), 'ابعتلنا <span style="color:#25d366">واتساب</span> دلوقتي');
    const num = el('div', 'num', L, px({...right, top: P(395, 840), fontSize: P(78, 64), direction: 'ltr'}), plan.offer.whatsapp);
    const site = el('div', '', L, px({position: 'absolute', ...right, top: P(515, 935), fontSize: P(44, 38), fontWeight: 800, color: '#0a84ff', direction: 'ltr'}), plan.offer.site);
    const meta = el('div', '', L, px({position: 'absolute', ...right, top: P(625, 1005), fontSize: P(36, 30), fontWeight: 600, color: 'rgba(255,255,255,.8)'}), '7 أيام مجانًا · 399 ج.م شهريًا · بدون عمولة');
    if (!F45) [num, site].forEach((e) => { e.style.textAlign = 'right'; });
    show(h, s + 0.3, {y: 40}); show(num, s + 0.6, {y: 30}); show(site, s + 0.9, {y: 30}); show(meta, s + 1.2, {y: 30});
    tl.to(card, {scale: 1.03, duration: 0.9, ease: 'sine.inOut', yoyo: true, repeat: 5}, s + 2);
  };

  // ---------- assemble ----------
  plan.beats.forEach((b, i) => {
    const L = el('div', 'layer', stage); L.id = 'b-' + b.id;
    B[b.v.t](b, L);
    tl.set(L, {display: 'block'}, b.start);
    if (i > 0) tl.fromTo(L, {opacity: 0}, {opacity: 1, duration: 0.3, ease: 'power1.out', immediateRender: false}, b.start);
    if (i < plan.beats.length - 1) { tl.to(L, {opacity: 0, duration: 0.3}, b.start + b.dur); tl.set(L, {display: 'none'}, b.start + b.dur + 0.31); }
  });
  stage.appendChild(hud); stage.appendChild(caps);
  // hook and offer/cta: hide chapter HUD; hide mark during brand reveal
  const brand = plan.beats.find((b) => b.v.t === 'brand');
  if (brand && brand.start < 1) { tl.set(mark, {opacity: 0}, 0); tl.to(mark, {opacity: 1, duration: 0.5}, brand.start + 2.2); }
  else if (brand) { tl.set(mark, {opacity: 0}, 0); tl.to(mark, {opacity: 1, duration: 0.5}, brand.start + 2.2); }

  window.__timelines = {root: tl};
  window.FILM_TOTAL = plan.total;
  window.seekFilm = (t) => {
    const time = Math.max(0, Math.min(plan.total - 0.001, t));
    tl.seek(time, false);
    const c = chapAt(time); if (c) { chap.querySelector('.n').textContent = c.n + ' / 06'; chap.querySelector('.t').textContent = c.title; }
  };
  window.seekFilm(0);
  window.FILM_READY = document.fonts.ready.then(() => Promise.all([...document.images].map((im) => im.decode().catch(() => null))));
})();
