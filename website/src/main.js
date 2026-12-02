(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---- Bangla digits ---------------------------------------------------------
  const BN = '০১২৩৪৫৬৭৮৯';
  const bn = (v) => String(v).replace(/\d/g, (d) => BN[d]);
  const toEn = (s) => String(s).replace(/[০-৯]/g, (d) => BN.indexOf(d));
  const bnMoney = (n, frac = 0) =>
    bn(n.toLocaleString('en-IN', { minimumFractionDigits: frac, maximumFractionDigits: frac }));

  // ---- Header ----------------------------------------------------------------
  const header = $('.site-header');
  const onScroll = () => header.classList.toggle('scrolled', scrollY > 20);
  if (!header.classList.contains('light')) { onScroll(); addEventListener('scroll', onScroll, { passive: true }); }
  const menuBtn = $('.menu-btn');
  const nav = $('#nav');
  menuBtn?.addEventListener('click', () => {
    const open = nav.classList.toggle('open');
    menuBtn.setAttribute('aria-expanded', open);
  });
  $$('#nav a').forEach((a) => a.addEventListener('click', () => { nav.classList.remove('open'); menuBtn?.setAttribute('aria-expanded', 'false'); }));

  // active nav link
  const sections = $$('#nav a[href^="#"]').map((a) => [a, document.querySelector(a.getAttribute('href'))]).filter(([, s]) => s);
  if (sections.length) {
    const io = new IntersectionObserver((es) => {
      es.forEach((e) => {
        if (!e.isIntersecting) return;
        sections.forEach(([a, s]) => a.classList.toggle('active', s === e.target));
      });
    }, { rootMargin: '-45% 0px -50% 0px' });
    sections.forEach(([, s]) => io.observe(s));
  }

  // ---- Reveal on scroll -------------------------------------------------------
  const rev = new IntersectionObserver((es) => {
    es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); rev.unobserve(e.target); } });
  }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
  $$('.reveal').forEach((el) => rev.observe(el));

  // ---- App mockup ---------------------------------------------------------------
  const mock = $('#mock');
  if (mock) {
    const tabs = $$('[role=tab]', mock);
    const screens = $$('.screen', mock);
    const title = $('#mock-title');
    const order = tabs.map((t) => t.dataset.screen);
    let current = 'dash';
    let timer;
    let typingRun = 0;

    const show = (name, user) => {
      current = name;
      tabs.forEach((t) => t.setAttribute('aria-selected', t.dataset.screen === name));
      screens.forEach((s) => s.classList.toggle('on', s.dataset.screen === name));
      title.textContent = tabs.find((t) => t.dataset.screen === name).textContent.trim();
      if (name === 'dash') countUp();
      if (name === 'pos') typeDemo();
      if (name === 'report') bars();
      if (user) { clearInterval(timer); timer = setInterval(next, 9000); }
    };
    const next = () => show(order[(order.indexOf(current) + 1) % order.length]);

    tabs.forEach((t) => t.addEventListener('click', () => show(t.dataset.screen, true)));

    function countUp() {
      $$('.count', mock).forEach((el) => {
        const to = +el.dataset.to;
        if (reduce) { el.textContent = bnMoney(to); return; }
        const t0 = performance.now();
        const step = (t) => {
          const p = Math.min(1, (t - t0) / 1100);
          el.textContent = bnMoney(Math.round(to * (1 - Math.pow(1 - p, 3))));
          if (p < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
    }
    function bars() {
      const bs = $$('#bars span', mock);
      bs.forEach((b) => (b.style.height = '0'));
      requestAnimationFrame(() => setTimeout(() => bs.forEach((b, i) => setTimeout(() => (b.style.height = b.dataset.h + '%'), i * 70)), 60));
    }
    function typeDemo() {
      const run = ++typingRun;
      const el = $('#typed', mock);
      const cart = $('#cart', mock);
      $$('.row.new', cart).forEach((r) => r.remove());
      $('#sub', mock).textContent = $('#tot', mock).textContent = '৳১৪০';
      const word = 'প্যারা';
      const chars = [...word];
      el.textContent = '';
      let i = 0;
      const tick = () => {
        if (run !== typingRun) return;
        if (i < chars.length) { el.textContent += chars[i++]; setTimeout(tick, 170); return; }
        setTimeout(() => {
          if (run !== typingRun) return;
          const row = document.createElement('div');
          row.className = 'row new';
          row.innerHTML = '<span>প্যারাসিটামল ৫০০ মি.গ্রা.</span><span>২ পাতা</span><span>৳২৪</span>';
          cart.appendChild(row);
          $('#sub', mock).textContent = $('#tot', mock).textContent = '৳১৬৪';
          el.textContent = '';
        }, 700);
      };
      setTimeout(tick, 400);
    }

    countUp();
    if (!reduce) timer = setInterval(next, 6000);
    // pause cycling while the pointer is on the mockup
    mock.addEventListener('mouseenter', () => clearInterval(timer));
    mock.addEventListener('mouseleave', () => { if (!reduce) { clearInterval(timer); timer = setInterval(next, 6000); } });
  }

  // ---- Feature filter ------------------------------------------------------------
  const fBtns = $$('.filters button');
  fBtns.forEach((b) =>
    b.addEventListener('click', () => {
      fBtns.forEach((x) => x.setAttribute('aria-pressed', x === b));
      const f = b.dataset.f;
      $$('#feature-grid .feature').forEach((card, i) => {
        const show = f === 'all' || card.dataset.cat === f;
        card.classList.toggle('hide', !show);
        card.classList.remove('pop', 'reveal');
        card.style.opacity = '';
        if (show) { void card.offsetWidth; card.style.animationDelay = (i % 6) * 40 + 'ms'; card.classList.add('pop'); }
      });
    }),
  );

  // ---- Sell by money demo ------------------------------------------------------
  const demo = $('#money-demo');
  if (demo) {
    const input = $('#amt', demo);
    const prods = $$('.seg button', demo);
    let prod = prods[0];
    const unitName = { g: ['গ্রাম', 'কেজি'], ml: ['মি.লি.', 'লিটার'], pc: ['পিস', 'পিস'] };

    const calc = () => {
      const raw = toEn(input.value).replace(/[^\d.]/g, '');
      const amount = parseFloat(raw);
      const price = +prod.dataset.price;
      const unit = prod.dataset.unit;
      const [small, big] = unitName[unit];
      const q = $('#r-qty', demo), p = $('#r-price', demo), n = $('#r-note', demo);
      if (!amount || amount <= 0) { q.textContent = '—'; p.textContent = '—'; n.textContent = 'টাকার পরিমাণ লিখুন (বাংলা বা ইংরেজি সংখ্যায়)।'; return; }
      // work in paisa, like the app
      const paisa = Math.round(amount * 100);
      if (unit === 'pc') {
        const count = Math.floor(paisa / (price * 100));
        if (count < 1) { q.textContent = '০ পিস'; p.textContent = '৳০'; n.textContent = `৳${bn(amount)} দিয়ে একটিও হয় না — একটির দাম ৳${bn(price)}।`; return; }
        const charge = count * price * 100;
        q.textContent = `${bn(count)} ${small}`;
        p.textContent = `৳${bnMoney(charge / 100, 2)}`;
        n.textContent = `৳${bn(amount)} দিয়ে ${bn(count)}টি পুরো ${small} হয়, দাম ৳${bnMoney(charge / 100)}। বাকি ৳${bnMoney((paisa - charge) / 100, paisa % 100 ? 2 : 0)} ফেরত।`;
      } else {
        const exact = (paisa * 1000) / (price * 100);
        const qty = Math.ceil(exact - 1e-9);
        q.textContent = qty >= 1000 ? `${bn((qty / 1000).toFixed(3).replace(/\.?0+$/, ''))} ${big}` : `${bn(qty)} ${small}`;
        p.textContent = `৳${bnMoney(paisa / 100, 2)}`;
        n.textContent = `৳${bn(amount)} ÷ ৳${bn(price)} প্রতি ${big} = ${bn(exact.toFixed(1))} ${small} → পরের পুরো ${small} ${bn(qty)} ${small}। দাম ঠিক ৳${bn(amount)}।`;
      }
    };
    prods.forEach((b) => b.addEventListener('click', () => { prod = b; prods.forEach((x) => x.setAttribute('aria-pressed', x === b)); calc(); }));
    $$('.quick-amt button', demo).forEach((b) => b.addEventListener('click', () => { input.value = b.dataset.v; calc(); input.focus(); }));
    input.addEventListener('input', calc);
    calc();
  }

  // ---- Downloads: OS detection + latest release from GitHub ----------------------
  const ua = navigator.userAgent;
  const os = /Android/i.test(ua) ? 'android' : /Win/i.test(ua) ? 'windows' : /Mac/i.test(ua) && !/iPhone|iPad/.test(ua) ? 'mac' : /Linux|X11/i.test(ua) ? 'linux' : null;
  const osName = { windows: 'উইন্ডোজ', mac: 'ম্যাক', linux: 'লিনাক্স', android: 'অ্যান্ড্রয়েড' };
  if (os) {
    $(`.dl[data-os="${os}"]`)?.classList.add('mine');
    const heroBtn = $('#hero-dl span');
    if (heroBtn && os !== 'android') heroBtn.textContent = `${osName[os]}-এর জন্য ডাউনলোড`;
  }

  const months = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
  const bnDate = (iso) => {
    const d = new Date(new Date(iso).getTime() + 6 * 3600e3); // Asia/Dhaka
    return `${bn(d.getUTCDate())} ${months[d.getUTCMonth()]} ${bn(d.getUTCFullYear())}`;
  };
  const size = (b) => (b >= 1e9 ? bn((b / 1073741824).toFixed(1)) + ' GB' : bn(Math.max(1, Math.round(b / 1048576))) + ' MB');

  const apply = (rel) => {
    if (!rel || !Array.isArray(rel.assets)) return;
    const ver = rel.tag_name.replace(/^v/, '');
    $('#rel-ver') && ($('#rel-ver').textContent = bn(ver));
    $('#rel-date') && ($('#rel-date').textContent = bnDate(rel.published_at));
    const meta = $('#hero-meta');
    if (meta) meta.textContent = `সংস্করণ ${bn(ver)} · উইন্ডোজ · ম্যাক · লিনাক্স · সাথে অ্যান্ড্রয়েড হেল্পার অ্যাপ`;
    $$('a[data-asset]').forEach((a) => {
      const asset = rel.assets.find((x) => x.name.endsWith(a.dataset.asset));
      if (!asset) return;
      a.href = asset.browser_download_url;
      const s = a.querySelector('[data-size]');
      if (s) s.textContent = size(asset.size);
    });
  };

  if ($('a[data-asset]') || $('#hero-meta')) {
    const KEY = 'bks-release';
    try {
      const cached = JSON.parse(sessionStorage.getItem(KEY) || 'null');
      if (cached && Date.now() - cached.t < 30 * 60e3) apply(cached.rel);
      else
        fetch('https://api.github.com/repos/zakariabinsaifullah/barakah-store/releases/latest', { headers: { Accept: 'application/vnd.github+json' } })
          .then((r) => (r.ok ? r.json() : null))
          .then((rel) => {
            if (!rel) return;
            const slim = { tag_name: rel.tag_name, published_at: rel.published_at, assets: rel.assets.map(({ name, size, browser_download_url }) => ({ name, size, browser_download_url })) };
            sessionStorage.setItem(KEY, JSON.stringify({ t: Date.now(), rel: slim }));
            apply(slim);
          })
          .catch(() => {});
    } catch { /* fall back to the links in the page */ }
  }

  // ---- Doc pages: highlight the current section in the table of contents --------
  const toc = $$('.doc-toc a');
  if (toc.length) {
    const heads = toc.map((a) => document.getElementById(decodeURIComponent(a.hash.slice(1)))).filter(Boolean);
    const io = new IntersectionObserver((es) => {
      es.forEach((e) => {
        if (e.isIntersecting) toc.forEach((a) => a.classList.toggle('active', decodeURIComponent(a.hash.slice(1)) === e.target.id));
      });
    }, { rootMargin: '-20% 0px -70% 0px' });
    heads.forEach((h) => io.observe(h));
  }
})();
