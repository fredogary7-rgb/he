// ============================================================
// KOUZ HOUS — Tableau de bord
// ============================================================
(function () {
  const links = document.querySelectorAll('.dash-link');
  const sections = document.querySelectorAll('.dash-section');

  // ---- Navigation par sections (SPA) ----
  let teamLoaded = false;
  let historyLoaded = false;
  let productsLoaded = false;
  let currentCountry = null;
  // Déclarations partagées : doivent être initialisées avant tout rendu différé.
  let teamSnapshotLink = '';
  let teamLoading = null;
  const chartState = { series: [] };
  const overviewState = { loading: false };
  function showSection(id) {
    sections.forEach((s) => s.classList.toggle('active', s.id === id));
    links.forEach((l) => l.classList.toggle('active', l.dataset.section === id));
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (id === 'team') ensureTeam(true);
    if (id === 'historique' && !historyLoaded) {
      historyLoaded = true;
      loadHistory(true);
    }
    if (id === 'produits' && !productsLoaded) {
      productsLoaded = true;
      loadProducts();
    }
    if (id === 'accueil') {
      // Redessine le graphique si la section était masquée au chargement.
      window.requestAnimationFrame(() => {
        if (chartState.series.length) drawPerformanceChart(chartState.series);
      });
    }
  }

  links.forEach((link) => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      showSection(link.dataset.section);
      history.replaceState(null, '', '#' + link.dataset.section);
    });
  });

  const initial = (location.hash || '#accueil').replace('#', '');
  if (document.getElementById(initial)) {
    // Rendu différé : garantit que toutes les constantes du module
    // (historique, équipe, graphique) sont initialisées avant le 1er affichage,
    // même en arrivant directement sur /dashboard#team ou #historique.
    window.requestAnimationFrame(() => showSection(initial));
  }

  // ---- Avatar du profil (haut à droite) : ouvre la section Profil ----
  const userBtn = document.getElementById('dash-user-btn');
  if (userBtn) userBtn.addEventListener('click', () => showSection('profile'));

  // ---- Arrière-plan animé (fondu enchaîné doux) ----
  (function startBackground() {
    const slides = document.querySelectorAll('.dash-bg-slide');
    if (slides.length < 2) return;
    let current = 0;
    setInterval(() => {
      slides[current].classList.remove('active');
      current = (current + 1) % slides.length;
      slides[current].classList.add('active');
    }, 7000);
  })();

  // ---- Déconnexion ----
  document.getElementById('logout-btn').addEventListener('click', async () => {
    try { await fetch('/api/auth/logout', { method: 'POST' }); } catch (e) {}
    window.location.href = '/login';
  });

  // ---- Helpers ----
  function formatMoney(n) {
    return Number(n || 0).toLocaleString('fr-FR');
  }

  function animateNumber(el, target) {
    const duration = 1200;
    const start = performance.now();
    function tick(now) {
      const p = Math.min((now - start) / duration, 1);
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = formatMoney(Math.round(target * eased));
      if (p < 1) requestAnimationFrame(tick);
      else el.textContent = formatMoney(target);
    }
    requestAnimationFrame(tick);
  }

  async function loadJSON(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }

  function showToast(text, type) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = text;
    el.className = 'toast show ' + (type || 'success');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('show'), 3200);
  }

  // ---- Helpers du tableau de bord PRO ----
  function setText(id, value) {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
  }

  function formatCompact(value) {
    const n = Number(value) || 0;
    if (n >= 1000000) {
      return (n / 1000000).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + 'M';
    }
    if (n >= 1000) {
      return (
        (n / 1000).toLocaleString('fr-FR', {
          maximumFractionDigits: n >= 10000 ? 0 : 1,
        }) + 'k'
      );
    }
    return String(n);
  }

  function niceCeil(value) {
    if (value <= 0) return 1000;
    const mag = Math.pow(10, Math.floor(Math.log10(value)));
    const steps = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 7.5, 10];
    for (const s of steps) {
      if (value <= s * mag) return s * mag;
    }
    return 10 * mag;
  }

  function relativeDay(date) {
    const d = new Date(date);
    if (Number.isNaN(d.getTime())) return '—';
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const diff = Math.round((today - day) / 86400000);
    const time = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    if (diff === 0) return "Aujourd'hui · " + time;
    if (diff === 1) return 'Hier · ' + time;
    if (diff > 1 && diff < 7) return 'Il y a ' + diff + ' jours';
    return d.toLocaleDateString('fr-FR');
  }

  // Agrège les revenus + commissions réussis sur 14 jours (7 affichés + 7 précédents).
  function buildPerformance(transactions) {
    const DAY = 86400000;
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const buckets = new Array(14).fill(0);

    (transactions || []).forEach((t) => {
      if (t.type !== 'revenue' && t.type !== 'commission') return;
      if (t.status && t.status !== 'success') return;
      const d = new Date(t.createdAt);
      if (Number.isNaN(d.getTime())) return;
      const day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
      const diff = Math.round((today - day) / DAY);
      if (diff >= 0 && diff < 14) buckets[diff] += Number(t.amount) || 0;
    });

    const labels = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];
    const series = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(today.getTime() - i * DAY);
      series.push({
        label: labels[d.getDay()] + ' ' + String(d.getDate()).padStart(2, '0'),
        value: buckets[i],
      });
    }

    const last7 = buckets.slice(0, 7).reduce((a, b) => a + b, 0);
    const prev7 = buckets.slice(7, 14).reduce((a, b) => a + b, 0);
    const trend = prev7 > 0 ? ((last7 - prev7) / prev7) * 100 : last7 > 0 ? 100 : 0;
    return { series, last7, prev7, trend };
  }

  function renderTrend(trend, last7, prev7) {
    const el = document.getElementById('kpi-revenue-trend');
    if (!el) return;
    const up = trend > 0.5;
    const down = trend < -0.5;
    el.className = 'pro-trend ' + (up ? 'up' : down ? 'down' : 'flat');
    const sign = up ? '▲' : down ? '▼' : '•';
    const pct = Math.abs(Math.round(trend * 10) / 10).toLocaleString('fr-FR');
    const hasData = last7 > 0 || prev7 > 0;
    el.textContent = sign + ' ' + (hasData ? pct + ' %' : '0 %');
  }

  function goSection(id) {
    showSection(id);
    try {
      window.history.replaceState(null, '', '#' + id);
    } catch (e) {}
  }

  // ---- Graphique de performance (canvas natif, sans dépendance) ----

  function drawPerformanceChart(series) {
    if (Array.isArray(series)) chartState.series = series;
    const canvas = document.getElementById('chart-canvas');
    if (!canvas) return;
    const wrap = canvas.parentElement;
    const cssW = wrap ? wrap.clientWidth : 0;
    const cssH = wrap ? wrap.clientHeight : 0;
    if (!cssW || !cssH) return; // section masquée : on redessinera à l'ouverture

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);

    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    const data = chartState.series;
    const pad = { top: 16, right: 8, bottom: 26, left: 46 };
    const plotW = Math.max(cssW - pad.left - pad.right, 10);
    const plotH = Math.max(cssH - pad.top - pad.bottom, 10);
    // Sur écran étroit, un libellé sur deux pour éviter les chevauchements.
    const compactLabels = cssW < 430;
    const maxVal = Math.max.apply(
      null,
      data.map((d) => Number(d.value) || 0).concat([0])
    );
    const yMax = niceCeil(maxVal);

    // Grille + graduations
    ctx.font = '10px Poppins, system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= 4; i++) {
      const y = pad.top + (plotH * i) / 4;
      ctx.beginPath();
      ctx.strokeStyle = i === 4 ? 'rgba(18, 41, 74, 0.12)' : 'rgba(18, 41, 74, 0.06)';
      ctx.lineWidth = 1;
      ctx.moveTo(pad.left, y);
      ctx.lineTo(pad.left + plotW, y);
      ctx.stroke();

      ctx.fillStyle = '#7c90ab';
      ctx.fillText(formatCompact(yMax - (yMax * i) / 4), pad.left - 8, y);
    }

    if (!data.length) return;

    const points = data.map((d, i) => {
      const x =
        pad.left + (data.length === 1 ? plotW / 2 : (plotW * i) / (data.length - 1));
      const ratio = maxVal > 0 ? (Number(d.value) || 0) / yMax : 0;
      const y = pad.top + plotH - ratio * plotH;
      return { x, y, value: Number(d.value) || 0, label: d.label };
    });

    const tracePath = () => {
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      for (let i = 0; i < points.length - 1; i++) {
        const a = points[i];
        const b = points[i + 1];
        const midX = (a.x + b.x) / 2;
        ctx.bezierCurveTo(midX, a.y, midX, b.y, b.x, b.y);
      }
    };

    // Aire sous la courbe
    tracePath();
    ctx.lineTo(points[points.length - 1].x, pad.top + plotH);
    ctx.lineTo(points[0].x, pad.top + plotH);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
    grad.addColorStop(0, 'rgba(59, 130, 246, 0.30)');
    grad.addColorStop(0.65, 'rgba(59, 130, 246, 0.08)');
    grad.addColorStop(1, 'rgba(59, 130, 246, 0)');
    ctx.fillStyle = grad;
    ctx.fill();

    // Courbe
    tracePath();
    ctx.strokeStyle = '#3b82f6';
    ctx.lineWidth = 2.5;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.shadowColor = 'rgba(59, 130, 246, 0.35)';
    ctx.shadowBlur = 10;
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Points + libellés de dates
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    points.forEach((p, i) => {
      const isLast = i === points.length - 1;
      ctx.beginPath();
      ctx.arc(p.x, p.y, isLast ? 4.5 : 3, 0, 2 * Math.PI);
      ctx.fillStyle = isLast ? '#3b82f6' : '#ffffff';
      ctx.fill();
      ctx.strokeStyle = '#3b82f6';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = isLast ? '#1d4ed8' : '#7c90ab';
      const showLabel = !compactLabels || isLast || i % 2 === 0;
      if (!showLabel) return;

      if (isLast) {
        // Dernier libellé aligné à droite pour ne pas être coupé au bord du canvas.
        ctx.textAlign = 'right';
        ctx.fillText(p.label, p.x + 2, pad.top + plotH + 8);
      } else {
        ctx.textAlign = 'center';
        ctx.fillText(p.label, p.x, pad.top + plotH + 8);
      }
    });
  }

  function renderRecentActivity(list) {
    const box = document.getElementById('recent-list');
    if (!box) return;

    if (!list || list.length === 0) {
      box.innerHTML =
        '<div class="pro-recent-empty">Aucune opération récente.<br><a href="/depot">Faire un premier dépôt</a></div>';
      return;
    }

    box.innerHTML = list
      .map((t) => {
        const label = HIST_TYPE_LABELS[t.type] || t.type;
        const statusLabel = HIST_STATUS_LABELS[t.status] || t.status;
        const positive =
          t.type === 'deposit' || t.type === 'revenue' || t.type === 'commission';
        return (
          '<div class="pro-recent-item" data-id="' + t.id + '" role="button" tabindex="0">' +
          '<span class="pro-recent-icon ' + t.type + '">' + (HIST_ICONS[t.type] || '') + '</span>' +
          '<span class="pro-recent-info">' +
          '<span class="pro-recent-title">' + label + '</span>' +
          '<span class="pro-recent-meta">' + (t.reference || 'Sans référence') + ' · ' + relativeDay(t.createdAt) + '</span>' +
          '</span>' +
          '<span class="pro-recent-right">' +
          '<b class="pro-recent-amount ' + (positive ? 'positive' : 'negative') + '">' +
          (positive ? '+' : '−') + formatMoney(t.amount) + ' FCFA</b>' +
          '<span class="pro-status ' + t.status + '">' + statusLabel + '</span>' +
          '</span>' +
          '</div>'
        );
      })
      .join('');

    box.querySelectorAll('.pro-recent-item').forEach((el) => {
      const open = () => {
        const t = list.find((x) => String(x.id) === el.dataset.id);
        openHistoryDetail(t);
      };
      el.addEventListener('click', open);
      el.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open();
        }
      });
    });
  }


  // ---- Vue d'ensemble (cockpit d'accueil) ----
  async function loadOverview(manual) {
    if (overviewState.loading) return;
    overviewState.loading = true;
    const btn = document.getElementById('pro-refresh');
    if (btn && manual) btn.classList.add('spinning');

    try {
      const [walletRes, historyRes, teamRes] = await Promise.allSettled([
        loadJSON('/api/wallet'),
        loadJSON('/api/history?period=30&limit=100'),
        loadJSON('/api/team'),
      ]);

      if (walletRes.status === 'fulfilled') {
        const w = walletRes.value || {};
        animateNumber(document.getElementById('depot-balance'), Number(w.depot) || 0);
        animateNumber(document.getElementById('revenu-balance'), Number(w.revenu) || 0);
      }

      if (historyRes.status === 'fulfilled') {
        const h = historyRes.value || {};
        const transactions = h.transactions || [];
        const perf = buildPerformance(transactions);
        renderRecentActivity(transactions.slice(0, 5));
        drawPerformanceChart(perf.series);
        setText('chart-total', formatMoney(perf.last7) + ' FCFA');
        animateNumber(document.getElementById('kpi-revenue-7'), perf.last7);
        renderTrend(perf.trend, perf.last7, perf.prev7);
        const empty = document.getElementById('chart-empty');
        if (empty) empty.hidden = perf.last7 > 0;
      }

      if (teamRes.status === 'fulfilled') applyTeamData(teamRes.value);

      const stamp = new Date().toLocaleTimeString('fr-FR', {
        hour: '2-digit',
        minute: '2-digit',
      });
      setText('pro-updated', 'Mis à jour à ' + stamp);
    } finally {
      overviewState.loading = false;
      if (btn && manual) setTimeout(() => btn.classList.remove('spinning'), 450);
    }
  }

  // ---- Chargement utilisateur + initialisation ----
  async function init() {
    let user;
    try {
      user = await loadJSON('/api/auth/me');
    } catch (e) {
      window.location.href = '/login';
      return;
    }

    const c = KOUZ.countryByName(user.country);
    const flag = c ? c.flag : '🌍';
    currentCountry = user.country;

    setText('nav-user', flag + ' ' + user.phone);
    setText('user-name', user.phone);
    setText('welcome-name', user.phone);
    setText('welcome-flag', flag);
    setText('welcome-loc', user.country);
    setText('profile-country', flag + ' ' + user.country);
    setText('profile-phone', user.phone);

    const today = new Date().toLocaleDateString('fr-FR', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
    setText('pro-date', today.charAt(0).toUpperCase() + today.slice(1));

    // Badge de notifications (non lues)
    try {
      const notifData = await loadJSON('/api/notifications?limit=1');
      updateNotifBadge(notifData.unread);
    } catch (e) {}

    // Cockpit : portefeuille + historique 30 jours + équipe en parallèle.
    loadOverview(false);
  }

  // ---- Bannière défilante (dépôts / retraits) ----
  function buildTicker() {
    const initials = ['A', 'K', 'M', 'F', 'S', 'D', 'T', 'E', 'J', 'B', 'C', 'L'];
    const amounts = [1000, 2500, 5000, 7500, 10000, 20000, 50000, 100000];
    const items = [];
    for (let i = 0; i < 14; i++) {
      const type = Math.random() > 0.45 ? 'depot' : 'retrait';
      const amount = amounts[Math.floor(Math.random() * amounts.length)];
      const name = initials[Math.floor(Math.random() * initials.length)];
      const time = Math.floor(Math.random() * 55) + 1;
      items.push({ type, amount, name, time });
    }
    const html = items
      .map((m) => {
        const label = m.type === 'depot' ? 'Dépôt' : 'Retrait';
        return (
          '<div class="ticker-item">' +
          '<span class="t-type ' + m.type + '">' + label + '</span>' +
          '<span class="t-who">' + m.name + '****</span>' +
          '<span class="t-amount">' + formatMoney(m.amount) + ' FCFA</span>' +
          '<span class="t-time">il y a ' + m.time + ' min</span>' +
          '</div>'
        );
      })
      .join('');
    document.getElementById('ticker-track').innerHTML = html + html;
  }

  // ---- Roue de la chance ----
  const PRIZE_AMOUNTS = [25, 30, 40, 50, 60, 75, 80, 100];
  const PRIZES = PRIZE_AMOUNTS.map((a) => '+' + a);
  const COLORS = ['#10b981', '#0d7a54', '#f6b93b', '#1f7a8c', '#f43f5e', '#7c3aed', '#0ea5e9', '#e11d48'];
  const MOBILE = window.matchMedia('(max-width: 600px)').matches;
  const SIZE = MOBILE ? 120 : 150;
  const LABEL_FONT = MOBILE ? 8 : 10;
  const LABEL_POS = SIZE / 2 - 16;
  const HUB_R = MOBILE ? 14 : 18;

  const canvas = document.getElementById('wheel-canvas');
  const dpr = window.devicePixelRatio || 1;
  canvas.width = SIZE * dpr;
  canvas.height = SIZE * dpr;
  canvas.style.width = SIZE + 'px';
  canvas.style.height = SIZE + 'px';
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);

  const spinBtn = document.getElementById('spin-btn');
  const resultEl = document.getElementById('wheel-result');
  let rotation = 0;
  let spinning = false;

  function drawWheel(angle) {
    const n = PRIZES.length;
    const seg = (2 * Math.PI) / n;
    const cx = SIZE / 2;
    const cy = SIZE / 2;
    const r = SIZE / 2 - 4;

    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);

    for (let i = 0; i < n; i++) {
      const start = i * seg;
      const end = start + seg;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, r, start, end);
      ctx.closePath();
      ctx.fillStyle = COLORS[i % COLORS.length];
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.4)';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.save();
      ctx.rotate(start + seg / 2);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#fff';
      ctx.font = 'bold ' + LABEL_FONT + 'px Poppins, sans-serif';
      ctx.fillText(PRIZES[i], LABEL_POS, LABEL_FONT * 0.4);
      ctx.restore();
    }

    ctx.beginPath();
    ctx.arc(0, 0, HUB_R, 0, 2 * Math.PI);
    ctx.fillStyle = '#06231b';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();
  }

  async function spin() {
    if (spinning) return;
    spinning = true;
    spinBtn.disabled = true;
    resultEl.textContent = 'Tirage en cours…';

    let data;
    try {
      const res = await fetch('/api/wheel/spin', { method: 'POST' });
      data = await res.json();
      if (!res.ok) {
        resultEl.textContent = data.error || 'Impossible de jouer.';
        spinning = false;
        return;
      }
    } catch (e) {
      resultEl.textContent = 'Erreur réseau. Réessayez.';
      spinning = false;
      spinBtn.disabled = false;
      return;
    }

    const amount = data.amount;
    const idx = PRIZE_AMOUNTS.indexOf(amount);
    const seg = (2 * Math.PI) / PRIZES.length;
    const pointer = -Math.PI / 2;
    const norm = (((pointer - (idx * seg + seg / 2)) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    const startMod = ((rotation % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    let delta = norm - startMod;
    if (delta < 0) delta += 2 * Math.PI;
    const spins = 5 + Math.random() * 4;
    const total = delta + spins * 2 * Math.PI;
    const duration = 4200;
    const start = performance.now();
    const startRot = rotation;

    function step(now) {
      const p = Math.min((now - start) / duration, 1);
      const eased = 1 - Math.pow(1 - p, 4);
      rotation = startRot + total * eased;
      drawWheel(rotation);
      if (p < 1) {
        requestAnimationFrame(step);
      } else {
        resultEl.textContent = '🎉 Vous avez gagné ' + formatMoney(amount) + ' FCFA !';
        if (data.revenu != null) animateNumber(document.getElementById('revenu-balance'), data.revenu);
        spinning = false;
      }
    }
    requestAnimationFrame(step);
  }

  async function loadWheelStatus() {
    try {
      const data = await loadJSON('/api/wheel');
      if (data.alreadySpun) {
        spinBtn.disabled = true;
        resultEl.textContent = '🎁 Déjà joué aujourd\u2019hui. Revenez demain !';
      }
    } catch (e) {}
  }

  drawWheel(0);
  spinBtn.addEventListener('click', spin);
  loadWheelStatus();

  // ---- Popup d'informations (une fois par session) ----
  (function initInfoModal() {
    const modal = document.getElementById('info-modal');
    if (!modal) return;

    const closeBtn = document.getElementById('info-modal-close');
    const ctaBtn = document.getElementById('info-modal-cta');
    const backdrop = document.getElementById('info-modal-backdrop');

    function openModal() {
      modal.classList.add('open');
      modal.setAttribute('aria-hidden', 'false');
      document.body.style.overflow = 'hidden';
    }

    function closeModal() {
      modal.classList.remove('open');
      modal.setAttribute('aria-hidden', 'true');
      document.body.style.overflow = '';
    }

    if (closeBtn) closeBtn.addEventListener('click', closeModal);
    if (ctaBtn) ctaBtn.addEventListener('click', closeModal);
    if (backdrop) backdrop.addEventListener('click', closeModal);

    // Affiché automatiquement à la première visite de la session uniquement,
    // pour ne pas gêner l'usage quotidien du tableau de bord.
    let alreadySeen = false;
    try {
      alreadySeen = sessionStorage.getItem('kouz-info-seen') === '1';
    } catch (e) {}
    if (!alreadySeen) {
      openModal();
      try {
        sessionStorage.setItem('kouz-info-seen', '1');
      } catch (e) {}
    }
  })();

  // ---- Page Team ----
  let teamMembers = [];
  let teamFilter = 'all';
  let teamVisible = 8;

  function renderTeamLevels(levels) {
    const grid = document.getElementById('team-level-grid');
    if (!grid) return;
    grid.innerHTML = (levels || [])
      .map(
        (lv) =>
          '<div class="team-level">' +
          '<span class="team-level-badge">Niveau ' + lv.level + '</span>' +
          '<b>' + lv.rate + ' %</b>' +
          '<p>' + (lv.label || '') + '</p>' +
          '</div>'
      )
      .join('');
  }

  function renderTeamMembers() {
    const listEl = document.getElementById('team-members-list');
    if (!listEl) return;

    const q = (document.getElementById('team-search').value || '').trim().toLowerCase();
    const filtered = teamMembers.filter((m) => {
      const matchesLevel = teamFilter === 'all' || String(m.level) === teamFilter;
      const matchesSearch = !q || String(m.phone).toLowerCase().indexOf(q) !== -1;
      return matchesLevel && matchesSearch;
    });

    if (filtered.length === 0) {
      const msg = teamMembers.length === 0
        ? 'Aucun filleul pour le moment. Partagez votre lien pour développer votre équipe.'
        : 'Aucun membre ne correspond à votre recherche.';
      listEl.innerHTML = '<div class="team-state">' + msg + '</div>';
      return;
    }

    const visible = filtered.slice(0, teamVisible);
    let html = visible
      .map((m) => {
        const c = KOUZ.countryByName(m.country);
        const flag = c ? c.flag : '🌍';
        const initials = String(m.phone).slice(0, 2).toUpperCase();
        const date = m.createdAt ? new Date(m.createdAt).toLocaleDateString('fr-FR') : '—';
        return (
          '<div class="team-member">' +
          '<div class="team-member-avatar">' + initials + '</div>' +
          '<div class="team-member-info">' +
          '<div class="team-member-name">' + flag + ' ' + m.phone + '</div>' +
          '<div class="team-member-meta">Inscrit le ' + date + '</div>' +
          '</div>' +
          '<span class="team-member-level">Niveau ' + m.level + '</span>' +
          '</div>'
        );
      })
      .join('');

    if (filtered.length > teamVisible) {
      html +=
        '<button type="button" class="team-load-more" id="team-load-more">Afficher plus (' +
        (filtered.length - teamVisible) +
        ' restants)</button>';
    }

    listEl.innerHTML = html;

    const moreBtn = document.getElementById('team-load-more');
    if (moreBtn) {
      moreBtn.addEventListener('click', () => {
        teamVisible += 8;
        renderTeamMembers();
      });
    }
  }

  // Applique les données d'équipe à la fois à la section Team et au cockpit d'accueil.
  function applyTeamData(data) {
    if (!data || !data.stats) return;
    const fullLink = window.location.origin + data.referralLink;
    teamSnapshotLink = fullLink;

    setText('team-link', fullLink);
    setText('stat-team', formatMoney(data.stats.teamMembers));
    setText('stat-direct', formatMoney(data.stats.directReferrals));
    setText('stat-active', formatMoney(data.stats.activeMembers));
    setText('stat-commissions', formatMoney(data.stats.commissions) + ' FCFA');

    // Snapshot affiché sur l'accueil
    setText('kpi-team', formatMoney(data.stats.teamMembers));
    setText('kpi-team-direct', formatMoney(data.stats.directReferrals));
    setText('kpi-team-active', formatMoney(data.stats.activeMembers));
    setText('kpi-team-total', formatMoney(data.stats.teamMembers));
    setText('kpi-team-commissions', formatMoney(data.stats.commissions) + ' FCFA');
    setText('pro-ref-link', fullLink);

    renderTeamLevels(data.levels);
    teamMembers = data.members || [];
    renderTeamMembers();
    teamLoaded = true;
  }

  // Charge l'équipe une seule fois (promesse partagée entre l'accueil et l'onglet Team).
  function ensureTeam(showLoading) {
    if (teamLoaded) return Promise.resolve();
    if (teamLoading) return teamLoading;

    const listEl = document.getElementById('team-members-list');
    if (showLoading && listEl) {
      listEl.innerHTML = '<div class="team-state">Chargement de votre équipe…</div>';
    }

    teamLoading = loadJSON('/api/team')
      .then((data) => {
        applyTeamData(data);
      })
      .catch(() => {
        if (listEl) {
          listEl.innerHTML =
            '<div class="team-state error">Impossible de charger votre équipe. Réessayez plus tard.</div>';
        }
      })
      .finally(() => {
        teamLoading = null;
      });

    return teamLoading;
  }

  function showCopyFeedback(msg) {
    const el = document.getElementById('team-copy-feedback');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    setTimeout(() => el.classList.remove('show'), 2500);
  }

  async function copyReferralLink() {
    const linkEl = document.getElementById('team-link');
    const link = linkEl ? linkEl.textContent : '';
    try {
      await navigator.clipboard.writeText(link);
      showCopyFeedback('Lien copié !');
    } catch (e) {
      const tmp = document.createElement('textarea');
      tmp.value = link;
      tmp.style.position = 'fixed';
      tmp.style.opacity = '0';
      document.body.appendChild(tmp);
      tmp.select();
      try {
        document.execCommand('copy');
        showCopyFeedback('Lien copié !');
      } catch (e2) {
        showCopyFeedback('Copie impossible automatiquement.');
      }
      document.body.removeChild(tmp);
    }
  }

  async function shareReferralLink() {
    const linkEl = document.getElementById('team-link');
    const link = linkEl ? linkEl.textContent : '';
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'KOUZ HOUS',
          text: 'Rejoignez mon équipe KOUZ HOUS.',
          url: link,
        });
      } catch (e) {
        /* partage annulé */
      }
    } else {
      await copyReferralLink();
      showCopyFeedback('Partage non disponible. Lien copié.');
    }
  }

  const teamCopyBtn = document.getElementById('team-copy-btn');
  const teamShareBtn = document.getElementById('team-share-btn');
  const teamSearchEl = document.getElementById('team-search');
  if (teamCopyBtn) teamCopyBtn.addEventListener('click', copyReferralLink);
  if (teamShareBtn) teamShareBtn.addEventListener('click', shareReferralLink);
  if (teamSearchEl) {
    teamSearchEl.addEventListener('input', () => {
      teamVisible = 8;
      renderTeamMembers();
    });
  }

  const teamFilterWrap = document.getElementById('team-filter');
  if (teamFilterWrap) {
    teamFilterWrap.addEventListener('click', (e) => {
      const chip = e.target.closest('.team-chip');
      if (!chip) return;
      teamFilterWrap.querySelectorAll('.team-chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      teamFilter = chip.dataset.level;
      teamVisible = 8;
      renderTeamMembers();
    });
  }

  // ---- Page Historique ----
  const HIST_ICONS = {
    deposit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
    withdrawal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>',
    revenue: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/></svg>',
    commission: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    purchase: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>',
  };
  const HIST_TYPE_LABELS = {
    deposit: 'Dépôt',
    withdrawal: 'Retrait',
    revenue: 'Revenu',
    commission: 'Commission',
    purchase: 'Achat',
  };
  const HIST_STATUS_LABELS = {
    success: 'Réussi',
    pending: 'En attente',
    failed: 'Échoué',
    refused: 'Refusé',
    cancelled: 'Annulé',
  };

  const histState = { type: 'all', status: 'all', period: 'all', q: '', limit: 20, offset: 0, total: 0, items: [] };

  async function loadHistory(reset) {
    if (reset) {
      histState.offset = 0;
      histState.items = [];
      const listEl = document.getElementById('hist-list');
      if (listEl) listEl.innerHTML = '<div class="hist-state">Chargement de vos opérations…</div>';
    }

    const params = new URLSearchParams();
    if (histState.type !== 'all') params.set('type', histState.type);
    if (histState.status !== 'all') params.set('status', histState.status);
    if (histState.period !== 'all') params.set('period', histState.period);
    if (histState.q) params.set('q', histState.q);
    params.set('limit', String(histState.limit));
    params.set('offset', String(histState.offset));

    let data;
    try {
      data = await loadJSON('/api/history?' + params.toString());
    } catch (e) {
      if (reset) {
        const listEl = document.getElementById('hist-list');
        if (listEl) {
          listEl.innerHTML =
            '<div class="hist-state error">Impossible de charger votre historique.</div>' +
            '<button type="button" class="hist-load-more" id="hist-retry">Réessayer</button>';
        }
      }
      return;
    }

    document.getElementById('hist-deposits').textContent = formatMoney(data.summary.totalDeposits) + ' FCFA';
    document.getElementById('hist-withdrawals').textContent = formatMoney(data.summary.totalWithdrawals) + ' FCFA';
    document.getElementById('hist-revenues').textContent = formatMoney(data.summary.totalRevenues) + ' FCFA';
    document.getElementById('hist-commissions').textContent = formatMoney(data.summary.totalCommissions) + ' FCFA';

    histState.total = data.total;
    if (reset) histState.items = data.transactions;
    else histState.items = histState.items.concat(data.transactions);

    renderHistory();
  }

  function renderHistory() {
    const listEl = document.getElementById('hist-list');
    if (!listEl) return;

    if (histState.items.length === 0) {
      listEl.innerHTML = '<div class="hist-state">Aucune opération pour le moment. Vos transactions apparaîtront ici.</div>';
      return;
    }

    listEl.innerHTML = histState.items
      .map((t) => {
        const label = HIST_TYPE_LABELS[t.type] || t.type;
        const statusLabel = HIST_STATUS_LABELS[t.status] || t.status;
        const positive = t.type === 'deposit' || t.type === 'revenue' || t.type === 'commission';
        const d = new Date(t.createdAt);
        const date = d.toLocaleDateString('fr-FR');
        const time = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
        const ref = t.reference || 'Sans référence';
        return (
          '<div class="hist-item" data-id="' + t.id + '">' +
          '<div class="hist-item-icon ' + t.type + '">' + (HIST_ICONS[t.type] || HIST_ICONS.deposit) + '</div>' +
          '<div class="hist-item-info">' +
          '<div class="hist-item-type">' + label + '</div>' +
          '<div class="hist-item-ref">' + ref + '</div>' +
          '</div>' +
          '<div class="hist-item-amount">' +
          '<b class="' + (positive ? 'positive' : 'negative') + '">' + (positive ? '+' : '−') + formatMoney(t.amount) + ' FCFA</b>' +
          '<div class="hist-item-date">' + date + ' · ' + time + '</div>' +
          '<span class="hist-badge ' + t.status + '">' + statusLabel + '</span>' +
          '</div>' +
          '</div>'
        );
      })
      .join('');

    if (histState.total > histState.items.length) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hist-load-more';
      btn.textContent = 'Afficher plus (' + (histState.total - histState.items.length) + ' restants)';
      btn.addEventListener('click', () => {
        histState.offset += histState.limit;
        loadHistory(false);
      });
      listEl.appendChild(btn);
    }

    listEl.querySelectorAll('.hist-item').forEach((el) => {
      el.addEventListener('click', () => {
        const t = histState.items.find((x) => String(x.id) === el.dataset.id);
        openHistoryDetail(t);
      });
    });
  }

  function openHistoryDetail(t) {
    if (!t) return;
    const modal = document.getElementById('hist-detail');
    const body = document.getElementById('hist-detail-body');
    const label = HIST_TYPE_LABELS[t.type] || t.type;
    const statusLabel = HIST_STATUS_LABELS[t.status] || t.status;
    const date = new Date(t.createdAt).toLocaleString('fr-FR');
    const ref = t.reference || '—';
    body.innerHTML =
      '<div class="hist-detail-row"><span>Type</span><b>' + label + '</b></div>' +
      '<div class="hist-detail-row"><span>Montant</span><b>' + formatMoney(t.amount) + ' FCFA</b></div>' +
      '<div class="hist-detail-row"><span>Statut</span><b>' + statusLabel + '</b></div>' +
      '<div class="hist-detail-row"><span>Date</span><b>' + date + '</b></div>' +
      '<div class="hist-detail-row"><span>Référence</span><b>' + ref + '</b></div>' +
      (t.reference ? '<button type="button" class="hist-detail-copy" id="hist-detail-copy">Copier la référence</button>' : '');
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');

    const copyBtn = document.getElementById('hist-detail-copy');
    if (copyBtn) {
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(t.reference);
          copyBtn.textContent = 'Référence copiée !';
        } catch (e) {
          copyBtn.textContent = 'Copie impossible';
        }
      });
    }
  }

  function closeHistoryDetail() {
    const modal = document.getElementById('hist-detail');
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
  }

  const histCloseBtn = document.getElementById('hist-detail-close');
  const histBackdrop = document.getElementById('hist-detail-backdrop');
  if (histCloseBtn) histCloseBtn.addEventListener('click', closeHistoryDetail);
  if (histBackdrop) histBackdrop.addEventListener('click', closeHistoryDetail);

  const histListEl = document.getElementById('hist-list');
  if (histListEl) {
    histListEl.addEventListener('click', (e) => {
      if (e.target && e.target.id === 'hist-retry') loadHistory(true);
    });
  }

  const histChips = document.getElementById('hist-chips');
  if (histChips) {
    histChips.addEventListener('click', (e) => {
      const chip = e.target.closest('.hist-chip');
      if (!chip) return;
      histChips.querySelectorAll('.hist-chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      histState.type = chip.dataset.type;
      loadHistory(true);
    });
  }

  const histSearch = document.getElementById('hist-search');
  if (histSearch) {
    let debounce;
    histSearch.addEventListener('input', () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        histState.q = histSearch.value.trim();
        loadHistory(true);
      }, 350);
    });
  }

  const histStatusEl = document.getElementById('hist-status');
  if (histStatusEl) {
    histStatusEl.addEventListener('change', () => {
      histState.status = histStatusEl.value;
      loadHistory(true);
    });
  }

  const histPeriodEl = document.getElementById('hist-period');
  if (histPeriodEl) {
    histPeriodEl.addEventListener('change', () => {
      histState.period = histPeriodEl.value;
      loadHistory(true);
    });
  }

  // ---- Notifications ----
  function updateNotifBadge(count) {
    const badge = document.getElementById('notif-badge');
    if (!badge) return;
    if (count > 0) {
      badge.textContent = count > 99 ? '99+' : String(count);
      badge.hidden = false;
    } else {
      badge.hidden = true;
    }
  }

  async function loadNotifications() {
    const body = document.getElementById('notif-panel-body');
    if (body) body.innerHTML = '<div class="notif-state">Chargement…</div>';

    let data;
    try {
      data = await loadJSON('/api/notifications');
    } catch (e) {
      if (body) body.innerHTML = '<div class="notif-state">Impossible de charger vos notifications.</div>';
      return;
    }

    updateNotifBadge(data.unread);
    renderNotifications(data.notifications);
  }

  function renderNotifications(list) {
    const body = document.getElementById('notif-panel-body');
    if (!body) return;

    if (!list || list.length === 0) {
      body.innerHTML = '<div class="notif-state">Aucune notification pour le moment.</div>';
      return;
    }

    const icon =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>';

    let html = list
      .map((n) => {
        const d = new Date(n.createdAt);
        const date = d.toLocaleDateString('fr-FR');
        const time = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
        return (
          '<div class="notif-item ' + (n.read ? '' : 'unread') + '">' +
          '<div class="notif-item-icon">' + icon + '</div>' +
          '<div class="notif-item-info">' +
          '<div class="notif-item-title">' + n.title + '</div>' +
          '<div class="notif-item-msg">' + (n.message || '') + '</div>' +
          '<div class="notif-item-time">' + date + ' · ' + time + '</div>' +
          '</div>' +
          '</div>'
        );
      })
      .join('');

    if (list.some((n) => !n.read)) {
      html += '<button type="button" class="notif-mark-read" id="notif-mark-read">Tout marquer comme lu</button>';
    }

    body.innerHTML = html;

    const markBtn = document.getElementById('notif-mark-read');
    if (markBtn) {
      markBtn.addEventListener('click', async () => {
        try { await fetch('/api/notifications/read', { method: 'POST' }); } catch (e) {}
        loadNotifications();
      });
    }
  }

  function openNotifications() {
    const panel = document.getElementById('notif-panel');
    panel.classList.add('open');
    panel.setAttribute('aria-hidden', 'false');
    loadNotifications();
  }

  function closeNotifications() {
    const panel = document.getElementById('notif-panel');
    panel.classList.remove('open');
    panel.setAttribute('aria-hidden', 'true');
  }

  const notifBtn = document.getElementById('notif-btn');
  const notifClose = document.getElementById('notif-panel-close');
  const notifBackdrop = document.getElementById('notif-panel-backdrop');
  if (notifBtn) notifBtn.addEventListener('click', openNotifications);
  if (notifClose) notifClose.addEventListener('click', closeNotifications);
  if (notifBackdrop) notifBackdrop.addEventListener('click', closeNotifications);

  // Actualise le badge de notifications toutes les 30 secondes.
  setInterval(async () => {
    try {
      const d = await loadJSON('/api/notifications?limit=1');
      updateNotifBadge(d.unread);
    } catch (e) {}
  }, 30000);

  // ---- Page Produits ----
  async function loadProducts() {
    const grid = document.getElementById('prod-grid');
    if (grid) grid.innerHTML = '<div class="prod-state">Chargement des produits…</div>';

    let data;
    try {
      data = await loadJSON('/api/products');
    } catch (e) {
      if (grid) grid.innerHTML = '<div class="prod-state error">Impossible de charger les produits.</div>';
      return;
    }
    renderProducts(data.products);
  }

  function renderProducts(products) {
    const grid = document.getElementById('prod-grid');
    if (!grid) return;

    if (!products || !products.length) {
      grid.innerHTML = '<div class="prod-state">Aucun produit disponible pour le moment.</div>';
      return;
    }

    grid.innerHTML = (products || [])
      .map((p, i) => {
        const disabled = p.isActive === false;
        return (
          '<article class="prod-card' + (disabled ? ' is-disabled' : '') + '" style="animation-delay:' + (i * 60) + 'ms">' +
          '<div class="prod-card-img"><img src="' + p.image + '" alt="' + p.name + '" /></div>' +
          '<div class="prod-card-body">' +
          '<div class="prod-card-name">' + p.name +
          (disabled ? '<span class="prod-off-badge">Indisponible</span>' : '') + '</div>' +
          '<div class="prod-price">' + formatMoney(p.price) + ' <span>FCFA</span></div>' +
          '<div class="prod-metrics">' +
          '<div class="prod-metric revenue"><span>Revenu / jour</span><b>+' + formatMoney(p.dailyRevenue) + ' FCFA</b></div>' +
          '<div class="prod-metric revenue"><span>Revenu total</span><b>' + formatMoney(p.totalRevenue) + ' FCFA</b></div>' +
          '<div class="prod-metric"><span>Durée</span><b>' + p.durationDays + ' jours</b></div>' +
          '</div>' +
          (disabled
            ? '<button type="button" class="prod-btn" disabled>Indisponible</button>'
            : '<button type="button" class="prod-btn" data-id="' + p.id + '">Acheter</button>') +
          '</div>' +
          '</article>'
        );
      })
      .join('');

    grid.querySelectorAll('.prod-btn[data-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = (products || []).find((x) => String(x.id) === btn.dataset.id);
        openBuyConfirm(p);
      });
    });
  }

  let buyProduct = null;

  function openBuyConfirm(p) {
    if (!p || p.isActive === false) return;
    buyProduct = p;
    document.getElementById('buy-modal-product').textContent = p.name;
    document.getElementById('buy-modal-price').textContent = formatMoney(p.price) + ' FCFA';
    const modal = document.getElementById('buy-modal');
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
  }

  function closeBuyConfirm() {
    const modal = document.getElementById('buy-modal');
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
    buyProduct = null;
  }

  async function confirmBuy() {
    if (!buyProduct) return;
    const btn = document.getElementById('buy-modal-confirm');
    btn.disabled = true;
    btn.textContent = '…';
    try {
      const res = await fetch('/api/products/' + buyProduct.id + '/buy', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || 'Achat impossible.', 'error');
        closeBuyConfirm();
        return;
      }
      animateNumber(document.getElementById('depot-balance'), data.depot);
      showToast(data.message || 'Achat confirmé.', 'success');
      closeBuyConfirm();
    } catch (e) {
      showToast('Erreur réseau. Réessayez.', 'error');
      closeBuyConfirm();
    } finally {
      btn.disabled = false;
      btn.textContent = 'Oui';
    }
  }

  const buyCancel = document.getElementById('buy-modal-cancel');
  const buyConfirm = document.getElementById('buy-modal-confirm');
  const buyBackdrop = document.getElementById('buy-modal-backdrop');
  if (buyCancel) buyCancel.addEventListener('click', closeBuyConfirm);
  if (buyConfirm) buyConfirm.addEventListener('click', confirmBuy);
  if (buyBackdrop) buyBackdrop.addEventListener('click', closeBuyConfirm);

  const profileLogout = document.getElementById('profile-logout');
  if (profileLogout) {
    profileLogout.addEventListener('click', async () => {
      try { await fetch('/api/auth/logout', { method: 'POST' }); } catch (e) {}
      window.location.href = '/login';
    });
  }

  // ---- Page Retrait ----
  const withdrawState = {
    services: {},
    rules: { minAmount: 1000, feeRate: 0.1 },
    balance: 0,
    country: null,
    service: null,
    submitting: false,
  };

  const WITHDRAW_LOGOS = {
    flooz: 'FL',
    tmoney: 'TM',
    mtn: 'MTN',
    moov: 'MV',
    celtiis: 'CE',
    orange: 'OM',
    wave: 'WV',
    mobicash: 'MC',
  };

  const WITHDRAW_PHONE_EXAMPLES = {
    Togo: '90 12 34 56',
    'Bénin': '01 97 50 50 50',
    "Côte d'Ivoire": '07 01 02 03 04',
    Cameroun: '6 71 23 45 67',
    'Burkina Faso': '70 12 34 56',
    Mali: '70 12 34 56',
  };

  function withdrawServiceParts(name) {
    const match = String(name || '').match(/^([^(]+?)\s*(?:\(([^)]+)\))?\s*$/);
    return {
      main: match && match[1] ? match[1].trim() : String(name || ''),
      sub: match && match[2] ? match[2].trim() : '',
    };
  }

  function withdrawServiceLogo(service) {
    if (!service) return 'MM';
    if (WITHDRAW_LOGOS[service.id]) return WITHDRAW_LOGOS[service.id];
    const words = withdrawServiceParts(service.name).main.split(/\s+/).filter(Boolean);
    if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
    return (words[0][0] + (words[1] ? words[1][0] : '')).toUpperCase();
  }

  function selectedWithdrawService() {
    const list = withdrawState.services[withdrawState.country] || [];
    return list.find((s) => s.id === withdrawState.service) || null;
  }

  function updateWithdrawSubmit(loading) {
    const btn = document.getElementById('withdraw-submit');
    if (!btn) return;
    btn.disabled = !!loading;
    btn.classList.toggle('loading', !!loading);
    const label = document.getElementById('withdraw-submit-label');
    if (label) label.textContent = loading ? 'Traitement…' : 'Confirmer le retrait';
  }

  async function openWithdraw() {
    const overlay = document.getElementById('withdraw-overlay');
    overlay.classList.add('open');
    overlay.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';

    withdrawState.country = currentCountry || null;
    withdrawState.service = null;
    withdrawState.submitting = false;

    const successEl = document.getElementById('withdraw-success');
    const bodyEl = document.getElementById('withdraw-form-body');
    if (successEl) successEl.hidden = true;
    if (bodyEl) bodyEl.hidden = false;
    setWithdrawStatus('', '');
    document.getElementById('withdraw-amount').value = '';
    document.getElementById('withdraw-phone').value = '';
    updateWithdrawSubmit(false);

    try {
      const [wallet, cfg] = await Promise.all([
        loadJSON('/api/wallet'),
        loadJSON('/api/wallet/services'),
      ]);
      withdrawState.balance = Number(wallet.revenu) || 0;
      withdrawState.services = cfg.services || {};
      withdrawState.rules = cfg.rules || withdrawState.rules;
    } catch (e) {
      showToast('Impossible de charger les services de retrait.', 'error');
    }

    const amount = document.getElementById('withdraw-amount');
    if (amount) {
      amount.min = String(withdrawState.rules.minAmount);
      amount.max = String(withdrawState.balance);
      amount.step = '100';
    }

    const minHint = document.getElementById('withdraw-min-hint');
    if (minHint) {
      minHint.textContent =
        'Minimum ' +
        formatMoney(withdrawState.rules.minAmount) +
        ' FCFA · frais ' +
        Math.round(withdrawState.rules.feeRate * 100) +
        ' %.';
    }

    renderWithdrawBalance();
    renderWithdrawCountries();
    renderWithdrawQuick();
    updateWithdrawCountryMeta();
    renderWithdrawServices();
    updateWithdrawRecap();

    if (withdrawState.balance < withdrawState.rules.minAmount) {
      setWithdrawStatus(
        'Solde insuffisant pour un retrait (minimum ' +
          formatMoney(withdrawState.rules.minAmount) +
          ' FCFA).',
        'error'
      );
    }
  }

  function closeWithdraw() {
    const overlay = document.getElementById('withdraw-overlay');
    overlay.classList.remove('open');
    overlay.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
  }

  function renderWithdrawBalance() {
    const el = document.getElementById('withdraw-balance');
    if (el) el.textContent = formatMoney(withdrawState.balance) + ' FCFA';
  }


  function updateWithdrawCountryMeta() {
    const country = KOUZ.countryByName(withdrawState.country);
    const prefix = document.getElementById('withdraw-prefix');
    if (prefix) prefix.textContent = country ? country.code : '—';
    const phone = document.getElementById('withdraw-phone');
    if (phone) {
      phone.placeholder =
        'Ex : ' + (WITHDRAW_PHONE_EXAMPLES[withdrawState.country] || '90 12 34 56');
    }
    const hint = document.getElementById('withdraw-service-hint');
    if (hint) {
      hint.textContent = withdrawState.country
        ? 'Service disponible pour ' + withdrawState.country + '.'
        : 'Choisissez le service à créditer.';
    }
  }

  function renderWithdrawCountries() {
    const wrap = document.getElementById('withdraw-countries');
    if (!wrap) return;
    const countries = KOUZ.countries || [];
    wrap.innerHTML = countries
      .map((c) => {
        const sel = withdrawState.country === c.name ? ' selected' : '';
        return (
          '<button type="button" class="withdraw-country wd-country' +
          sel +
          '" data-country="' +
          c.name +
          '" role="radio" aria-checked="' +
          (sel ? 'true' : 'false') +
          '"><span class="flag">' +
          c.flag +
          '</span><span>' +
          c.name +
          '</span></button>'
        );
      })
      .join('');

    wrap.querySelectorAll('.withdraw-country').forEach((btn) => {
      btn.addEventListener('click', () => selectWithdrawCountry(btn.dataset.country));
    });
  }

  function selectWithdrawCountry(name) {
    withdrawState.country = name;
    withdrawState.service = null;
    document.querySelectorAll('#withdraw-countries .withdraw-country').forEach((b) => {
      const active = b.dataset.country === name;
      b.classList.toggle('selected', active);
      b.setAttribute('aria-checked', active ? 'true' : 'false');
    });
    updateWithdrawCountryMeta();
    renderWithdrawServices();
    updateWithdrawRecap();
    setWithdrawStatus('', '');
  }

  function renderWithdrawQuick() {
    const wrap = document.getElementById('withdraw-quick');
    if (!wrap) return;
    const min = Number(withdrawState.rules.minAmount) || 1000;
    const balance = Math.floor(Number(withdrawState.balance) || 0);
    const values = [min, 5000, 10000, 25000, 50000].filter(
      (v, i, arr) => v >= min && v <= balance && arr.indexOf(v) === i
    );
    let html = values
      .map((v) => '<button type="button" data-amount="' + v + '">' + formatMoney(v) + '</button>')
      .join('');
    if (balance >= min) {
      html +=
        '<button type="button" data-amount="' + balance + '">Tout (' + formatMoney(balance) + ')</button>';
    }
    wrap.innerHTML = html || '<span class="wd-empty" style="grid-column:1/-1">Solde insuffisant</span>';

    wrap.querySelectorAll('button[data-amount]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const input = document.getElementById('withdraw-amount');
        if (!input) return;
        input.value = btn.dataset.amount;
        updateWithdrawRecap();
      });
    });
  }


  function renderWithdrawServices() {
    const wrap = document.getElementById('withdraw-services');
    if (!wrap) return;
    const hint = document.getElementById('withdraw-service-hint');

    if (!withdrawState.country) {
      wrap.innerHTML = '<div class="wd-empty">Choisissez un pays pour voir les opérateurs.</div>';
      if (hint) hint.textContent = 'Choisissez le service à créditer.';
      return;
    }

    const list = withdrawState.services[withdrawState.country] || [];
    if (!list.length) {
      wrap.innerHTML =
        '<div class="wd-empty">Aucun service de retrait disponible pour ce pays.</div>';
      if (hint) hint.textContent = 'Aucun opérateur disponible.';
      return;
    }

    if (!withdrawState.service || !list.some((s) => s.id === withdrawState.service)) {
      withdrawState.service = list[0].id;
    }

    wrap.innerHTML = list
      .map((s) => {
        const parts = withdrawServiceParts(s.name);
        const sub = parts.sub || 'Retrait Mobile Money';
        const sel = withdrawState.service === s.id ? ' selected' : '';
        return (
          '<button type="button" class="withdraw-service wd-service' +
          sel +
          '" data-service="' +
          s.id +
          '" role="radio" aria-checked="' +
          (sel ? 'true' : 'false') +
          '">' +
          '<span class="wd-service-logo" style="background:' +
          s.color +
          '">' +
          withdrawServiceLogo(s) +
          '</span>' +
          '<span class="wd-service-info"><b>' +
          parts.main +
          '</b><span>' +
          sub +
          '</span></span>' +
          '<span class="wd-check">✓</span>' +
          '</button>'
        );
      })
      .join('');

    wrap.querySelectorAll('.withdraw-service').forEach((btn) => {
      btn.addEventListener('click', () => selectWithdrawService(btn.dataset.service));
    });

    if (hint) {
      const active = selectedWithdrawService();
      hint.textContent = active
        ? 'Service sélectionné : ' + withdrawServiceParts(active.name).main + '.'
        : 'Choisissez le service à créditer.';
    }
  }

  function selectWithdrawService(id) {
    withdrawState.service = id;
    document.querySelectorAll('#withdraw-services .withdraw-service').forEach((b) => {
      const active = b.dataset.service === id;
      b.classList.toggle('selected', active);
      b.setAttribute('aria-checked', active ? 'true' : 'false');
    });
    const active = selectedWithdrawService();
    const hint = document.getElementById('withdraw-service-hint');
    if (hint && active) {
      hint.textContent = 'Service sélectionné : ' + withdrawServiceParts(active.name).main + '.';
    }
    updateWithdrawRecap();
    setWithdrawStatus('', '');
  }

  function currentAmount() {
    const n = Number(document.getElementById('withdraw-amount').value);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  function updateWithdrawRecap() {
    const recap = document.getElementById('withdraw-recap');
    if (!recap) return;
    const amount = currentAmount();
    const fee = Math.round(amount * withdrawState.rules.feeRate);
    const net = Math.max(0, amount - fee);
    const country = withdrawState.country || '—';
    const active = selectedWithdrawService();
    const service = active ? withdrawServiceParts(active.name).main : '—';
    const phone = (document.getElementById('withdraw-phone').value || '').trim() || '—';

    recap.innerHTML =
      '<div class="wd-recap-row"><span>Montant demandé</span><b>' +
      formatMoney(amount) +
      ' FCFA</b></div>' +
      '<div class="wd-recap-row"><span>Frais de retrait (' +
      Math.round(withdrawState.rules.feeRate * 100) +
      ' %)</span><b>− ' +
      formatMoney(fee) +
      ' FCFA</b></div>' +
      '<div class="wd-recap-row"><span>Destination</span><b>' +
      country +
      ' · ' +
      service +
      '</b></div>' +
      '<div class="wd-recap-row"><span>Numéro destinataire</span><b>' +
      phone +
      '</b></div>' +
      '<div class="wd-recap-row total"><span>Montant net estimé</span><b>' +
      formatMoney(net) +
      ' FCFA</b></div>';

    document.querySelectorAll('#withdraw-quick button[data-amount]').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.amount) === amount);
    });
  }

  function setWithdrawStatus(text, type) {
    const el = document.getElementById('withdraw-status');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'wd-status ' + (type || '');
  }


  function showWithdrawSuccess(data, amount) {
    const fee = Math.round(amount * withdrawState.rules.feeRate);
    const net = data.net != null ? Number(data.net) : Math.max(0, amount - fee);
    const netEl = document.getElementById('withdraw-success-net');
    const refEl = document.getElementById('withdraw-success-ref');
    if (netEl) netEl.textContent = formatMoney(net) + ' FCFA';
    if (refEl) refEl.textContent = data.reference || '—';
    const body = document.getElementById('withdraw-form-body');
    const success = document.getElementById('withdraw-success');
    if (body) body.hidden = true;
    if (success) success.hidden = false;
  }

  async function submitWithdraw() {
    if (withdrawState.submitting) return;
    const amount = currentAmount();
    const phone = (document.getElementById('withdraw-phone').value || '').trim();
    const digits = phone.replace(/[\s\-.()]/g, '');

    if (amount <= 0) return setWithdrawStatus('Saisissez un montant à retirer.', 'error');
    if (amount < withdrawState.rules.minAmount) {
      return setWithdrawStatus(
        'Montant inférieur au minimum (' +
          formatMoney(withdrawState.rules.minAmount) +
          ' FCFA).',
        'error'
      );
    }
    if (amount > withdrawState.balance) {
      return setWithdrawStatus('Montant supérieur à votre revenu disponible.', 'error');
    }
    if (!withdrawState.country) return setWithdrawStatus('Veuillez choisir un pays.', 'error');
    if (!withdrawState.service) {
      return setWithdrawStatus('Veuillez choisir un service Mobile Money.', 'error');
    }
    if (!/^\+?\d{8,15}$/.test(digits)) {
      return setWithdrawStatus('Numéro de portefeuille invalide.', 'error');
    }

    withdrawState.submitting = true;
    updateWithdrawSubmit(true);
    setWithdrawStatus('', '');

    try {
      const res = await fetch('/api/wallet/withdraw', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amount,
          country: withdrawState.country,
          service: withdrawState.service,
          phone,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setWithdrawStatus(data.error || 'Retrait impossible.', 'error');
        return;
      }

      withdrawState.balance = Number(data.revenu) || 0;
      renderWithdrawBalance();
      renderWithdrawQuick();

      const amountInput = document.getElementById('withdraw-amount');
      if (amountInput) {
        amountInput.value = '';
        amountInput.max = String(withdrawState.balance);
      }
      const phoneInput = document.getElementById('withdraw-phone');
      if (phoneInput) phoneInput.value = '';
      updateWithdrawRecap();

      historyLoaded = false;
      const revEl = document.getElementById('revenu-balance');
      if (revEl) animateNumber(revEl, withdrawState.balance);
      showWithdrawSuccess(data, amount);
      showToast('Demande de retrait enregistrée.', 'success');
    } catch (e) {
      setWithdrawStatus('Erreur réseau. Réessayez.', 'error');
    } finally {
      withdrawState.submitting = false;
      updateWithdrawSubmit(false);
    }
  }

  const withdrawBtn = document.getElementById('withdraw-btn');
  const dashWithdrawBtn = document.getElementById('dash-withdraw-btn');
  const withdrawClose = document.getElementById('withdraw-close');
  const withdrawSubmit = document.getElementById('withdraw-submit');
  const withdrawAmount = document.getElementById('withdraw-amount');
  const withdrawPhone = document.getElementById('withdraw-phone');
  const withdrawOverlay = document.getElementById('withdraw-overlay');
  const withdrawSuccessClose = document.getElementById('withdraw-success-close');
  const withdrawSuccessHistory = document.getElementById('withdraw-success-history');

  if (withdrawBtn) withdrawBtn.addEventListener('click', openWithdraw);
  if (dashWithdrawBtn) dashWithdrawBtn.addEventListener('click', openWithdraw);
  if (withdrawClose) withdrawClose.addEventListener('click', closeWithdraw);
  if (withdrawSubmit) withdrawSubmit.addEventListener('click', submitWithdraw);
  if (withdrawAmount) {
    withdrawAmount.addEventListener('input', () => {
      setWithdrawStatus('', '');
      updateWithdrawRecap();
    });
  }
  if (withdrawPhone) {
    withdrawPhone.addEventListener('input', () => {
      withdrawPhone.value = withdrawPhone.value.replace(/[^\d+\s]/g, '');
      setWithdrawStatus('', '');
      updateWithdrawRecap();
    });
  }
  if (withdrawSuccessClose) withdrawSuccessClose.addEventListener('click', closeWithdraw);
  if (withdrawSuccessHistory) {
    withdrawSuccessHistory.addEventListener('click', (e) => {
      e.preventDefault();
      closeWithdraw();
      historyLoaded = false;
      goSection('historique');
    });
  }
  if (withdrawOverlay) {
    withdrawOverlay.addEventListener('click', (e) => {
      if (e.target === withdrawOverlay) closeWithdraw();
    });
  }
  document.addEventListener('keydown', (e) => {
    if (
      e.key === 'Escape' &&
      withdrawOverlay &&
      withdrawOverlay.classList.contains('open')
    ) {
      closeWithdraw();
    }
  });

  // ---- Cockpit d'accueil : interactions ----
  const proRefreshBtn = document.getElementById('pro-refresh');
  if (proRefreshBtn) proRefreshBtn.addEventListener('click', () => loadOverview(true));

  const proCopyRefBtn = document.getElementById('pro-copy-ref');
  if (proCopyRefBtn) {
    proCopyRefBtn.addEventListener('click', async () => {
      if (!teamSnapshotLink) return;
      try {
        await navigator.clipboard.writeText(teamSnapshotLink);
        proCopyRefBtn.textContent = 'Lien copié !';
        proCopyRefBtn.classList.add('copied');
        setTimeout(() => {
          proCopyRefBtn.textContent = 'Copier le lien';
          proCopyRefBtn.classList.remove('copied');
        }, 2200);
      } catch (e) {
        showToast('Copie impossible automatiquement.', 'error');
      }
    });
  }

  const proSeeHistory = document.getElementById('pro-see-history');
  if (proSeeHistory) proSeeHistory.addEventListener('click', () => goSection('historique'));

  const proSeeTeam = document.getElementById('pro-see-team');
  if (proSeeTeam) proSeeTeam.addEventListener('click', () => goSection('team'));

  const proInviteBtn = document.getElementById('pro-invite-btn');
  if (proInviteBtn) proInviteBtn.addEventListener('click', () => goSection('team'));

  const proSidebarInvite = document.getElementById('pro-sidebar-invite');
  if (proSidebarInvite) proSidebarInvite.addEventListener('click', () => goSection('team'));

  const proSpinJump = document.getElementById('pro-spin-jump');
  if (proSpinJump) {
    proSpinJump.addEventListener('click', () => {
      goSection('accueil');
      const wheel = document.getElementById('wheel-canvas');
      const wheelCard = wheel ? wheel.closest('.wheel-card') : null;
      if (wheelCard) wheelCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }

  // Redessine le graphique après un redimensionnement (debounce).
  let chartResizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(chartResizeTimer);
    chartResizeTimer = setTimeout(() => {
      if (chartState.series.length) drawPerformanceChart(chartState.series);
    }, 180);
  });

  // Actualisation automatique du cockpit (uniquement si l'onglet est visible).
  setInterval(() => {
    if (document.visibilityState === 'visible') loadOverview(false);
  }, 60000);

  // ---- Démarrage ----
  buildTicker();
  init();
})();
