/* 大准三维官网交互：导航、滚动出现、首页挤出动画、下载筛选、弹窗、询价单。无依赖。 */
(() => {
  'use strict';
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const SITE = window.SITE || {};

  // ------------------------------------------------------------ header
  const header = $('.site-header');
  const onScroll = () => header && header.classList.toggle('scrolled', window.scrollY > 24);
  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });
  const burger = $('.burger');
  if (burger) {
    burger.addEventListener('click', () => {
      const open = !header.classList.contains('open');
      header.classList.toggle('open', open);
      burger.setAttribute('aria-expanded', open);
      document.body.classList.toggle('modal-open', open);
    });
    $$('.nav a').forEach(a => a.addEventListener('click', () => {
      header.classList.remove('open'); burger.setAttribute('aria-expanded', 'false'); document.body.classList.remove('modal-open');
    }));
  }

  // ------------------------------------------------------------ reveal
  const revealEls = $$('.reveal');
  if ('IntersectionObserver' in window && !reduced) {
    const io = new IntersectionObserver(entries => {
      for (const e of entries) if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); }
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    revealEls.forEach(el => io.observe(el));
  } else revealEls.forEach(el => el.classList.add('in'));

  // ------------------------------------------------------------ toast / copy
  const toast = $('#toast');
  let toastTimer = 0;
  function say(msg) {
    if (!toast) return;
    toast.textContent = msg; toast.classList.add('on');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => toast.classList.remove('on'), 2200);
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (_) { /* fall through */ }
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0'; document.body.appendChild(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
    ta.remove(); return ok;
  }
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-copy]');
    if (!b) return;
    e.preventDefault();
    if (await copy(b.dataset.copy)) say((b.dataset.copied || '已复制') + '：' + b.dataset.copy);
  });

  // ------------------------------------------------------------ modals
  let lastFocus = null;
  function openModal(m) {
    lastFocus = document.activeElement;
    m.hidden = false; document.body.classList.add('modal-open');
    const f = m.querySelector('button, a, video'); if (f) f.focus({ preventScroll: true });
  }
  function closeModal(m) {
    m.hidden = true; document.body.classList.remove('modal-open');
    const v = m.querySelector('video'); if (v) { v.pause(); v.removeAttribute('src'); v.load(); }
    if (m.classList.contains('modal-zoom')) m.remove();
    if (lastFocus) lastFocus.focus({ preventScroll: true });
  }
  document.addEventListener('click', e => {
    if (e.target.closest('[data-close]')) { const m = e.target.closest('.modal'); if (m) closeModal(m); }
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const m = $$('.modal').find(x => !x.hidden); if (m) closeModal(m);
    if (header && header.classList.contains('open')) burger.click();
  });
  const contactModal = $('#contact-modal');
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-request]');
    if (!b || !contactModal) return;
    $('[data-slot="title"]', contactModal).textContent = b.dataset.request;
    openModal(contactModal);
  });
  const videoModal = $('#video-modal');
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-video]');
    if (!b || !videoModal) return;
    e.preventDefault();
    const v = $('video', videoModal);
    v.poster = b.dataset.poster || ''; v.src = b.dataset.video;
    $('[data-slot="title"]', videoModal).textContent = b.dataset.title || '';
    openModal(videoModal);
    v.play().catch(() => {});
  });
  document.addEventListener('click', e => {
    const w = e.target.closest('[data-zoom]');
    if (!w) return;
    const im = $('img', w); if (!im) return;
    const m = document.createElement('div');
    m.className = 'modal modal-zoom'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true');
    m.innerHTML = '<div class="modal-backdrop" data-close></div><div class="modal-card"><button class="modal-x" type="button" data-close aria-label="close">'
      + '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>';
    const big = document.createElement('img');
    big.src = (im.currentSrc || im.src); big.alt = im.alt;
    const srcs = (im.getAttribute('srcset') || '').split(',').map(s => s.trim().split(' ')[0]).filter(Boolean);
    if (srcs.length) big.src = srcs[0];
    $('.modal-card', m).appendChild(big);
    document.body.appendChild(m); openModal(m);
  });

  // ------------------------------------------------------------ tabs (home software)
  $$('[data-tabs]').forEach(group => {
    const key = group.dataset.tabs;
    const tabs = $$('[data-tab]', group);
    tabs.forEach(t => t.addEventListener('click', () => {
      tabs.forEach(x => x.setAttribute('aria-selected', x === t ? 'true' : 'false'));
      $$('[data-pane^="' + key + ':"]').forEach(p => p.classList.toggle('on', p.dataset.pane === key + ':' + t.dataset.tab));
    }));
  });

  // ------------------------------------------------------------ downloads filter
  const dlSearch = $('#dl-search');
  if (dlSearch) {
    let cat = 'all';
    const chips = $$('.filter-chips .chip');
    const cards = $$('.doc-card');
    const groups = $$('.dl-group');
    const empty = $('.dl-empty');
    const apply = () => {
      const q = dlSearch.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
      let shown = 0;
      cards.forEach(c => {
        const ok = (cat === 'all' || c.dataset.cat === cat) && q.every(w => c.dataset.search.includes(w));
        c.hidden = !ok; if (ok) shown++;
      });
      groups.forEach(g => { g.hidden = !$$('.doc-card', g).some(c => !c.hidden); });
      if (empty) empty.hidden = shown > 0;
    };
    chips.forEach(ch => ch.addEventListener('click', () => {
      cat = ch.dataset.filter;
      chips.forEach(x => { x.classList.toggle('on', x === ch); x.setAttribute('aria-pressed', x === ch); });
      apply();
    }));
    dlSearch.addEventListener('input', apply);
    const h = decodeURIComponent(location.hash.slice(1));
    const pre = chips.find(c => c.dataset.filter === h); if (pre) pre.click();
  }

  // ------------------------------------------------------------ sub-nav highlight (applications)
  const subLinks = $$('.subnav a');
  if (subLinks.length && 'IntersectionObserver' in window) {
    const map = new Map(subLinks.map(a => [a.getAttribute('href').slice(1), a]));
    const io = new IntersectionObserver(es => {
      es.forEach(e => {
        if (!e.isIntersecting) return;
        subLinks.forEach(a => a.classList.remove('on'));
        const a = map.get(e.target.id); if (a) { a.classList.add('on'); a.scrollIntoView({ block: 'nearest', inline: 'center' }); }
      });
    }, { rootMargin: '-45% 0px -50% 0px' });
    map.forEach((_, id) => { const s = document.getElementById(id); if (s) io.observe(s); });
  }

  // ------------------------------------------------------------ inquiry builder
  const form = $('#inquiry-form');
  if (form) {
    const out = $('.inquiry-result', form);
    const ta = $('textarea', out);
    const zh = SITE.lang === 'zh';
    form.addEventListener('submit', e => {
      e.preventDefault();
      const f = new FormData(form);
      const org = (f.get('org') || '').trim(), contact = (f.get('contact') || '').trim();
      $$('.field', form).forEach(x => x.classList.remove('invalid'));
      if (!org || !contact) {
        if (!org) form.elements.org.closest('.field').classList.add('invalid');
        if (!contact) form.elements.contact.closest('.field').classList.add('invalid');
        say(form.dataset.required); return;
      }
      const addons = f.getAll('addon');
      const L = zh
        ? ['整机：' + f.get('model'), '数量：' + (f.get('qty') || 1) + ' 台', '选配：' + (addons.length ? addons.join('、') : form.dataset.none),
           '单位：' + org, '联系人：' + ((f.get('name') || '').trim() || '—'), '联系方式：' + contact]
        : ['Printer: ' + f.get('model'), 'Quantity: ' + (f.get('qty') || 1), 'Add-ons: ' + (addons.length ? addons.join(', ') : form.dataset.none),
           'Organisation: ' + org, 'Name: ' + ((f.get('name') || '').trim() || '—'), 'Contact: ' + contact];
      const note = (f.get('note') || '').trim();
      if (note) L.push((zh ? '课题与材料：' : 'Project & materials: ') + note);
      const d = new Date();
      L.push((zh ? '日期：' : 'Date: ') + d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'));
      ta.value = form.dataset.head + '\n' + L.join('\n');
      out.hidden = false;
      const mail = $('[data-act="mail-inquiry"]', form);
      if (mail && form.dataset.email) mail.href = 'mailto:' + form.dataset.email + '?subject=' + encodeURIComponent(form.dataset.head + ' - ' + org) + '&body=' + encodeURIComponent(ta.value);
      out.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'nearest' });
    });
    form.addEventListener('click', async e => {
      const b = e.target.closest('[data-act="copy-inquiry"]');
      if (b && await copy(ta.value)) say(b.dataset.copied);
    });
  }

  // ------------------------------------------------------------ hero: 挤出打印动画（网格支架 ↔ 螺旋小管）
  const cv = $('.hero-canvas');
  if (cv && cv.getContext) heroAnim(cv);

  function heroAnim(canvas) {
    const ctx = canvas.getContext('2d');
    const CORAL = ['#e85d62', '#8e2f35', '#ffb0b3'], CYAN = ['#4cb7c8', '#1d5f6a', '#b9eef6'];
    let W = 0, H = 0, dpr = 1, running = true, visible = true;
    const patterns = [lattice(), tube()];
    let pi = 0, s = 0, fade = 1, hold = 0, t0 = 0, rot = -0.6, clock = 0;

    function lattice() {
      const n = 8, L = 120, h = 7.5, pts = [];
      for (let k = 0; k < 6; k++) {
        const z = 4 + k * h;
        for (let i = 0; i < n; i++) {
          const o = -L / 2 + i * L / (n - 1);
          const a = (i % 2 === 0) ? -L / 2 - 8 : L / 2 + 8, b = -a;
          if (k % 2 === 0) { pts.push([a, o, z, k]); pts.push([b, o, z, k]); }
          else { pts.push([o, a, z, k]); pts.push([o, b, z, k]); }
        }
      }
      return build(pts, 7);
    }
    function tube() {
      const pts = [], r = 46, turns = 7, pitch = 6.8;
      for (let i = 0; i <= turns * 72; i++) {
        const th = i / 72 * Math.PI * 2;
        pts.push([r * Math.cos(th), r * Math.sin(th), 4 + pitch * th / (Math.PI * 2), Math.floor(i / 72)]);
      }
      return build(pts, 8.5);
    }
    function build(pts, w) {
      const segs = []; let len = 0;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i];
        const l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
        segs.push({ a, b, l, s0: len, layer: b[3] }); len += l;
      }
      return { segs, len, w };
    }
    function resize() {
      const r = canvas.getBoundingClientRect();
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = r.width; H = r.height;
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    function proj(p, cx, cy, sc) {
      const c = Math.cos(rot), sn = Math.sin(rot), el = 0.58;
      const xr = p[0] * c - p[1] * sn, yr = p[0] * sn + p[1] * c;
      return [cx + xr * sc, cy + (yr * Math.sin(el) - p[2] * Math.cos(el)) * sc, yr];
    }
    function grid(cx, cy, sc) {
      ctx.save();
      ctx.globalAlpha = 0.22 * fade + 0.1;
      ctx.fillStyle = '#7fa6bd';
      for (let i = -9; i <= 9; i++) for (let j = -9; j <= 9; j++) {
        const p = proj([i * 12, j * 12, 0], cx, cy, sc);
        const d = Math.hypot(i, j) / 9;
        if (d > 1) continue;
        ctx.globalAlpha = (1 - d) * 0.35;
        ctx.beginPath(); ctx.arc(p[0], p[1], 1.1, 0, 7); ctx.fill();
      }
      ctx.restore();
    }
    function frame(t) {
      if (!running) return;
      requestAnimationFrame(frame);
      if (!visible) { t0 = t; return; }
      const dt = Math.min((t - (t0 || t)) / 1000, 0.05); t0 = t;
      const P = patterns[pi];
      if (reduced) { s = P.len; } else if (s < P.len) { s += dt * 120; } else if (hold < 2.2) { hold += dt; } else {
        fade -= dt * 1.4; if (fade <= 0) { pi = (pi + 1) % patterns.length; s = 0; hold = 0; fade = 1; }
      }
      clock += dt; rot = -0.62 + 0.24 * Math.sin(clock * 0.16);
      ctx.clearRect(0, 0, W, H);
      const wide = W > 900;
      const cx = wide ? W * 0.2 : W * 0.5, cy = wide ? H * 0.8 : H * 0.9;
      const sc = Math.max(1.4, Math.min(W, 1600) / (wide ? 470 : 340));
      grid(cx, cy, sc);
      const done = [];
      for (const g of P.segs) {
        if (g.s0 >= s) break;
        let b = g.b;
        if (g.s0 + g.l > s) { const k = (s - g.s0) / g.l; b = [g.a[0] + (g.b[0] - g.a[0]) * k, g.a[1] + (g.b[1] - g.a[1]) * k, g.a[2] + (g.b[2] - g.a[2]) * k]; }
        done.push({ A: proj(g.a, cx, cy, sc), B: proj(b, cx, cy, sc), layer: g.layer });
      }
      ctx.save();
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (const pass of [0, 1]) {
        for (const d of done) {
          const col = (pi === 0 ? d.layer % 2 === 0 : d.layer % 2 === 1) ? CORAL : CYAN;
          ctx.globalAlpha = (pass ? 0.75 : 0.10) * fade;
          ctx.strokeStyle = pass ? col[0] : col[2];
          ctx.lineWidth = pass ? 1.6 : 6;
          line(d.A, d.B);
        }
      }
      ctx.restore();
      // 针头
      if (done.length && s < P.len && !reduced) {
        const tipP = proj(findTip(P), cx, cy, sc);
        {
          ctx.save();
          ctx.globalAlpha = fade;
          const g = ctx.createRadialGradient(tipP[0], tipP[1], 0, tipP[0], tipP[1], 26);
          g.addColorStop(0, 'rgba(255,255,255,.95)'); g.addColorStop(0.25, 'rgba(160,230,240,.55)'); g.addColorStop(1, 'rgba(76,183,200,0)');
          ctx.fillStyle = g; ctx.beginPath(); ctx.arc(tipP[0], tipP[1], 26, 0, 7); ctx.fill();
          ctx.strokeStyle = 'rgba(220,232,240,.9)'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.moveTo(tipP[0], tipP[1] - 4); ctx.lineTo(tipP[0], tipP[1] - 70 * sc / 2.2); ctx.stroke();
          ctx.fillStyle = 'rgba(76,183,200,.95)';
          const yh = tipP[1] - 70 * sc / 2.2;
          ctx.beginPath(); ctx.moveTo(tipP[0] - 7, yh - 12); ctx.lineTo(tipP[0] + 7, yh - 12); ctx.lineTo(tipP[0], yh + 2); ctx.closePath(); ctx.fill();
          ctx.restore();
        }
      }
    }
    function findTip(P) {
      for (const g of P.segs) if (g.s0 + g.l >= s) {
        const k = Math.max(0, (s - g.s0) / g.l);
        return [g.a[0] + (g.b[0] - g.a[0]) * k, g.a[1] + (g.b[1] - g.a[1]) * k, g.a[2] + (g.b[2] - g.a[2]) * k + 1];
      }
      return P.segs[P.segs.length - 1].b;
    }
    function line(a, b) { ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); }
    resize();
    window.addEventListener('resize', resize);
    if ('IntersectionObserver' in window) new IntersectionObserver(es => { visible = es[0].isIntersecting; }).observe(canvas);
    document.addEventListener('visibilitychange', () => { visible = !document.hidden; });
    requestAnimationFrame(frame);
  }
})();
