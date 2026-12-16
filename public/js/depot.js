// ============================================================
// KOUZ HOUS — Page Dépôt (intégration SasPay softpay)
// ============================================================
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const STORAGE_KEY = 'kouz_pending_deposit';
  const POLL_MS = 4000;
  const POLL_MAX = 75; // ~5 minutes

  const state = {
    config: null,
    user: null,
    balance: 0,
    amount: 0,
    country: null,
    network: null,
    networkName: '',
    phone: '',
    submitting: false,
    retryReference: null,
    reference: null,
    pollTimer: null,
    pollCount: 0,
    overlayKind: null,
    quote: null,
    quoteSeq: 0,
    quoteTimer: null,
  };

  // ---------- Utilitaires ----------
  function money(n) {
    return Number(n || 0).toLocaleString('fr-FR');
  }

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function toast(text, type) {
    const el = $('toast');
    if (!el) return;
    el.textContent = text;
    el.className = 'toast show ' + (type || 'success');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('show'), 3400);
  }

  function safeGetRef() {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY) || '';
      if (!raw) return null;
      try {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.reference) return parsed;
      } catch (e) {}
      return { reference: raw };
    } catch (e) {
      return null;
    }
  }
  function safeSetRef(ref) {
    try {
      sessionStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          reference: ref,
          amount: state.amount,
          phone: state.phone,
          networkName: state.network ? state.network.name : state.networkName,
        })
      );
    } catch (e) {}
  }
  function safeClearRef() {
    try { sessionStorage.removeItem(STORAGE_KEY); } catch (e) {}
  }

  async function fetchJSON(url, options) {
    const res = await fetch(url, Object.assign({ headers: { 'Content-Type': 'application/json' } }, options || {}));
    if (res.status === 401) {
      window.location.href = '/login';
      throw new Error('unauthorized');
    }
    let data = {};
    try { data = await res.json(); } catch (e) {}
    return { res, data };
  }

  // ---------- Initialisation ----------
  async function init() {
    try {
      const results = await Promise.all([
        fetchJSON('/api/auth/me'),
        fetchJSON('/api/wallet/deposit/networks'),
        fetchJSON('/api/wallet'),
      ]);
      const me = results[0];
      const cfg = results[1];
      const wallet = results[2];

      if (!me.res.ok) {
        window.location.href = '/login';
        return;
      }

      state.user = me.data || {};
      state.config = cfg.data || {};
      state.balance = Number((wallet.data || {}).depot) || 0;
      renderBalance();

      buildPresets();
      buildCountries();
      bindFormEvents();
      bindOverlayEvents();

      const countries = state.config.countries || [];
      if (!countries.length) {
        showAlert('Aucun pays de dépôt disponible pour le moment.', 'error');
        return;
      }

      const preferred = countries.find((c) => c.name === state.user.country) || countries[0];
      selectCountry(preferred.name);
      setAmount(5000);

      if (!state.config.enabled) {
        showAlert(
          "Le paiement Mobile Money n'est pas encore activé (clé SasPay manquante). Contactez l'administrateur.",
          'error'
        );
        $('deposit-submit').disabled = true;
      }

      // Reprise d'un paiement interrompu (retour de page hébergée ou reload).
      const params = new URLSearchParams(window.location.search);
      const fromUrl = params.get('ref');
      if (fromUrl) {
        try {
          params.delete('ref');
          const qs = params.toString();
          window.history.replaceState(null, '', window.location.pathname + (qs ? '?' + qs : ''));
        } catch (e) {}
      }
      const stored = safeGetRef();
      const pendingRef = fromUrl || (stored && stored.reference);
      if (stored) {
        if (stored.amount) state.amount = Number(stored.amount) || 0;
        if (stored.phone) state.phone = stored.phone;
        if (stored.networkName) state.networkName = stored.networkName;
      }
      if (pendingRef) resumePayment(pendingRef);
    } catch (err) {
      if (err && err.message === 'unauthorized') return;
      showAlert('Impossible de charger la page de dépôt. Vérifiez votre connexion puis rechargez.', 'error');
    }
  }

  function renderBalance() {
    const el = $('depot-balance');
    if (el) el.textContent = money(state.balance) + ' FCFA';
    const note = $('depot-balance-note');
    if (note) {
      note.textContent =
        'Mis à jour à ' +
        new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    }
  }

  function showAlert(text, type) {
    const el = $('deposit-alert');
    if (!el) return;
    el.hidden = false;
    el.className = 'depot-alert ' + (type || '');
    el.textContent = text;
  }

  function clearAlert() {
    const el = $('deposit-alert');
    if (!el) return;
    el.hidden = true;
    el.textContent = '';
  }

  // ---------- Montants ----------
  const PRESETS = [2500, 5000, 10000, 25000, 50000, 100000];

  function buildPresets() {
    const wrap = $('deposit-presets');
    if (!wrap) return;
    wrap.innerHTML = PRESETS.map(
      (v) =>
        '<button type="button" class="depot-preset" data-amount="' + v + '">' + money(v) + '</button>'
    ).join('');

    wrap.querySelectorAll('.depot-preset').forEach((btn) => {
      btn.addEventListener('click', () => {
        setAmount(Number(btn.dataset.amount), true);
      });
    });
  }

  function setAmount(value, updateInput) {
    state.amount = Number(value) || 0;
    const input = $('deposit-amount');
    if (input) input.value = state.amount || '';
    updateSummary();
    clearRetry();
  }

  function currentAmount() {
    return Number(($('deposit-amount') || {}).value) || 0;
  }

  function updateSummary() {
    const amount = currentAmount();
    state.amount = amount;
    $('summary-amount').textContent = money(amount) + ' FCFA';
    document.querySelectorAll('.depot-preset').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.amount) === amount);
    });
    scheduleQuote();
  }

  // Demande un devis de frais (debounce) à chaque changement de montant/réseau.
  function scheduleQuote() {
    clearTimeout(state.quoteTimer);
    state.quote = null;
    state.quoteSeq += 1;
    updateFeeDisplay();
    const amount = currentAmount();
    if (!amount || !state.country || !state.network) return;
    state.quoteTimer = setTimeout(fetchQuote, 300);
  }

  async function fetchQuote() {
    const amount = currentAmount();
    if (!amount || !state.country || !state.network) return;
    const seq = state.quoteSeq;
    try {
      const qs = new URLSearchParams({
        amount: String(amount),
        country: state.country.name,
        network: state.network.code,
      });
      const { res, data } = await fetchJSON('/api/wallet/deposit/quote?' + qs.toString());
      if (seq !== state.quoteSeq) return;
      state.quote = res.ok && data && data.available && data.fee != null ? data : null;
    } catch (e) {
      if (seq === state.quoteSeq) state.quote = null;
    }
    if (seq === state.quoteSeq) updateFeeDisplay();
  }

  function feeTotal() {
    const amount = currentAmount();
    const q = state.quote;
    if (!q || q.fee == null) return amount;
    return q.mode === 'ADD_ON' ? amount + q.fee : amount;
  }

  function updateFeeDisplay() {
    const amount = currentAmount();
    const q = state.quote;
    const feeEl = $('summary-fee');
    const totalEl = $('summary-total');
    const labelEl = $('summary-total-label');
    const noteEl = $('summary-note');

    if (!q || q.fee == null) {
      if (feeEl) feeEl.textContent = '—';
      if (totalEl) totalEl.textContent = money(amount) + ' FCFA';
      if (labelEl) labelEl.textContent = 'Total débité';
      if (noteEl) {
        noteEl.textContent = 'Les frais opérateur sont pris en charge par KOUZ HOUS.';
      }
    } else if (q.mode === 'ADD_ON') {
      if (feeEl) {
        feeEl.textContent = '+ ' + money(q.fee) + ' FCFA';
        feeEl.classList.toggle('free', Number(q.fee) === 0);
      }
      if (totalEl) totalEl.textContent = money(feeTotal()) + ' FCFA';
      if (labelEl) labelEl.textContent = 'Total débité (frais inclus)';
      if (noteEl) {
        const rate = q.percent ? q.percent + ' %' : 'Des';
        const min = q.minFee ? ' (minimum ' + money(q.minFee) + ' FCFA)' : '';
        noteEl.textContent = rate + ' de frais opérateur' + min + ' sont ajoutés au montant du dépôt.';
      }
    } else {
      if (feeEl) {
        feeEl.textContent = 'Offerts';
        feeEl.classList.add('free');
      }
      if (totalEl) totalEl.textContent = money(amount) + ' FCFA';
      if (labelEl) labelEl.textContent = 'Total débité';
      if (noteEl) {
        noteEl.textContent =
          'Vous payez exactement le montant saisi. Les frais opérateur sont pris en charge par KOUZ HOUS.';
      }
    }
    updateSummaryLabel();
  }

  // ---------- Pays ----------
  function buildCountries() {
    const wrap = $('deposit-countries');
    if (!wrap) return;
    const countries = state.config.countries || [];
    wrap.innerHTML = countries
      .map(
        (c) =>
          '<button type="button" class="depot-country" role="radio" aria-checked="false" data-country="' +
          esc(c.name) +
          '"><span class="flag">' + c.flag + '</span><span>' + esc(c.name) + '</span></button>'
      )
      .join('');

    wrap.querySelectorAll('.depot-country').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectCountry(btn.dataset.country);
        clearRetry();
      });
    });
  }

  function selectCountry(name) {
    const countries = state.config.countries || [];
    const country = countries.find((c) => c.name === name) || countries[0];
    if (!country) return;
    state.country = country;
    state.network = null;

    document.querySelectorAll('.depot-country').forEach((b) => {
      const active = b.dataset.country === country.name;
      b.classList.toggle('active', active);
      b.setAttribute('aria-checked', active ? 'true' : 'false');
    });

    const prefix = $('deposit-prefix');
    if (prefix) prefix.textContent = '+' + country.dialCode;
    const phone = $('deposit-phone');
    if (phone) phone.placeholder = country.phoneExample;
    const hint = $('deposit-phone-hint');
    if (hint) {
      hint.textContent =
        'Numéro Mobile Money (' + country.phoneLength + ' chiffres, ex. ' + country.phoneExample + ').';
    }

    buildNetworks();
    if (country.networks && country.networks.length) selectNetwork(country.networks[0].code);
    else clearNetworkUi();
  }

  // ---------- Opérateurs ----------
  function buildNetworks() {
    const wrap = $('deposit-networks');
    if (!wrap) return;
    const country = state.country;
    const networks = (country && country.networks) || [];
    if (!networks.length) {
      wrap.innerHTML =
        '<div class="depot-networks-empty">Aucun opérateur disponible pour ce pays.</div>';
      return;
    }
    wrap.innerHTML = networks
      .map((n) => {
        const initials = n.code.split('_')[0].slice(0, 2).toUpperCase();
        return (
          '<button type="button" class="depot-network" role="radio" aria-checked="false" data-network="' +
          esc(n.code) +
          '"><span class="depot-network-logo" style="background:' + esc(n.color) + '">' +
          esc(initials) +
          '</span><span class="depot-network-name">' + esc(n.name) +
          '</span><span class="depot-network-check">✓</span></button>'
        );
      })
      .join('');

    wrap.querySelectorAll('.depot-network').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectNetwork(btn.dataset.network);
        clearRetry();
      });
    });
  }

  function selectNetwork(code) {
    const networks = (state.country && state.country.networks) || [];
    const network = networks.find((n) => n.code === code) || networks[0] || null;
    state.network = network;
    state.networkName = network ? network.name : '';
    document.querySelectorAll('.depot-network').forEach((b) => {
      const active = !!network && b.dataset.network === network.code;
      b.classList.toggle('active', active);
      b.setAttribute('aria-checked', active ? 'true' : 'false');
    });
    updateOtpField();
    scheduleQuote();
  }

  function clearNetworkUi() {
    state.network = null;
    const wrap = $('deposit-networks');
    if (wrap) {
      wrap.innerHTML =
        '<div class="depot-networks-empty">Choisissez un pays pour voir les opérateurs.</div>';
    }
    updateOtpField();
  }

  function updateOtpField() {
    const wrap = $('deposit-otp-wrap');
    if (!wrap) return;
    const required = !!(state.network && state.network.requiresOtpPrepayment);
    wrap.hidden = !required;
    if (!required) $('deposit-otp').value = '';
  }

  function clearRetry() {
    state.retryReference = null;
    const btn = $('deposit-submit');
    if (btn && state.config && state.config.enabled) btn.disabled = false;
    updateSummaryLabel();
  }

  function updateSummaryLabel() {
    const total = feeTotal();
    const label = $('deposit-submit-label');
    if (label) label.textContent = total > 0 ? 'Payer ' + money(total) + ' FCFA' : 'Payer';
  }


  // ---------- Soumission ----------
  function setSubmitting(on) {
    state.submitting = on;
    const btn = $('deposit-submit');
    if (!btn) return;
    btn.disabled = on;
    btn.classList.toggle('loading', on);
    if (on) $('deposit-submit-label').textContent = 'Envoi en cours…';
    else updateSummaryLabel();
  }

  async function submitDeposit(e) {
    if (e) e.preventDefault();
    if (state.submitting) return;
    const errorEl = $('deposit-error');
    errorEl.textContent = '';

    const amount = currentAmount();
    const min = Number((state.config || {}).minAmount) || 2500;
    const max = Number((state.config || {}).maxAmount) || 5000000;
    const phoneRaw = ($('deposit-phone').value || '').replace(/[\s\-.()]/g, '');
    const digits = phoneRaw.replace(/\D/g, '');
    const otp = ($('deposit-otp').value || '').trim();
    const needsOtp = !!(state.network && state.network.requiresOtpPrepayment);

    if (!amount || amount < min) {
      errorEl.textContent = 'Le montant minimum est de ' + money(min) + ' FCFA.';
      $('deposit-amount').focus();
      return;
    }
    if (amount > max) {
      errorEl.textContent = 'Le montant maximum est de ' + money(max) + ' FCFA.';
      $('deposit-amount').focus();
      return;
    }
    if (!state.country) {
      errorEl.textContent = 'Veuillez choisir un pays.';
      return;
    }
    if (!state.network) {
      errorEl.textContent = 'Veuillez choisir un opérateur Mobile Money.';
      return;
    }
    if (digits.length < 8 || digits.length > 15) {
      errorEl.textContent = 'Numéro de téléphone invalide (ex. ' + state.country.phoneExample + ').';
      $('deposit-phone').focus();
      return;
    }
    if (needsOtp && !otp) {
      errorEl.textContent = 'Saisissez le code USSD de prépaiement demandé par votre opérateur.';
      $('deposit-otp').focus();
      return;
    }

    state.phone = phoneRaw;
    setSubmitting(true);
    clearAlert();

    const payload = {
      amount: amount,
      country: state.country.name,
      network: state.network.code,
      phone: phoneRaw,
    };
    if (otp) payload.otp = otp;
    if (state.retryReference) payload.reference = state.retryReference;

    try {
      const { res, data } = await fetchJSON('/api/wallet/deposit', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        errorEl.textContent = data.error || "Le dépôt n'a pas pu être initié.";
        if (data.retryable && data.reference) {
          state.retryReference = data.reference;
          errorEl.textContent +=
            ' Cliquez à nouveau sur « Payer » pour réessayer sans double paiement.';
        } else {
          state.retryReference = null;
        }
        return;
      }

      state.retryReference = null;
      state.reference = data.reference;
      state.balance = Number(data.deposit) || state.balance;
      renderBalance();
      safeSetRef(data.reference);

      if (data.status === 'success') {
        showSuccess(data);
      } else if (
        data.payment &&
        data.payment.bank_transfer &&
        data.payment.bank_transfer.account_number
      ) {
        showBankTransfer(data);
      } else if (data.payment && data.payment.checkout_url) {
        showCheckout(data, data.payment.checkout_url);
      } else {
        showPending(data);
      }
    } catch (err) {
      if (err && err.message === 'unauthorized') return;
      errorEl.textContent = 'Erreur réseau. Vérifiez votre connexion puis réessayez.';
    } finally {
      setSubmitting(false);
    }
  }

  // ---------- Overlay ----------
  function openOverlay(html) {
    $('pay-content').innerHTML = html;
    const overlay = $('pay-overlay');
    overlay.hidden = false;
    document.body.style.overflow = 'hidden';
    const close = $('pay-close');
    if (close) close.focus();
  }

  function closeOverlay(keepPending) {
    $('pay-overlay').hidden = true;
    document.body.style.overflow = '';
    if (state.redirectTimer) {
      clearTimeout(state.redirectTimer);
      state.redirectTimer = null;
    }
    if (!keepPending && state.overlayKind === 'pending') {
      stopPolling();
      showPendingBanner();
    }
    state.overlayKind = null;
  }

  function showPendingBanner() {
    if (!state.reference) return;
    const alert = $('deposit-alert');
    if (!alert) return;
    alert.hidden = false;
    alert.className = 'depot-alert info';
    alert.innerHTML =
      'Un dépôt de ' + money(state.amount) + ' FCFA est en attente de confirmation. ' +
      '<button type="button" class="pay-btn ghost" id="resume-pending" style="margin-top:8px">Suivre ce dépôt</button>';
    const btn = $('resume-pending');
    if (btn) {
      btn.addEventListener('click', () => {
        if (state.reference) resumePayment(state.reference);
      });
    }
  }


  function showPending(data) {
    state.overlayKind = 'pending';
    const payment = data.payment || {};
    const phoneLabel = state.phone
      ? '+' + (state.country ? state.country.dialCode : '') + ' ' + state.phone
      : 'votre téléphone';
    const instructions = payment.instructions
      ? '<div class="pay-instructions">' + esc(payment.instructions) + '</div>'
      : '';
    const q = state.quote;
    const feeRows =
      q && q.fee != null
        ? q.mode === 'ADD_ON'
          ? '<div class="pay-details-row"><span>Frais opérateur</span><b>+ ' +
            money(q.fee) +
            ' FCFA</b></div>' +
            '<div class="pay-details-row"><span>Total débité</span><b>' +
            money(feeTotal()) +
            ' FCFA</b></div>'
          : '<div class="pay-details-row"><span>Frais opérateur</span><b>Offerts</b></div>'
        : '';
    openOverlay(
      '<div class="pay-state">' +
        '<div class="pay-spinner"></div>' +
        '<h2 class="pay-title" id="pay-title">Demande envoyée</h2>' +
        '<p class="pay-text">Une demande de paiement a été envoyée au <b>' +
        esc(phoneLabel) +
        '</b>. Validez-la sur votre téléphone pour finaliser le dépôt.</p>' +
        instructions +
        '<div class="pay-details">' +
        '<div class="pay-details-row"><span>Montant</span><b>' +
        money(data.amount) +
        ' FCFA</b></div>' +
        feeRows +
        '<div class="pay-details-row"><span>Opérateur</span><b>' +
        esc(state.network ? state.network.name : state.networkName || '') +
        '</b></div>' +
        '<div class="pay-details-row"><span>Référence</span><b class="mono">' +
        esc(data.reference) +
        '</b></div>' +
        '</div>' +
        '<p class="pay-ref">Statut : en attente de confirmation…</p>' +
        '<p class="pay-check" id="pay-check">Vérification automatique en cours…</p>' +
        '<div class="pay-actions">' +
        '<button type="button" class="pay-btn" data-action="check">J&#39;ai payé, vérifier maintenant</button>' +
        '<button type="button" class="pay-btn ghost" data-action="close-pending">Fermer et suivre plus tard</button>' +
        '</div></div>'
    );
    startPolling(data.reference);
  }

  function showCheckout(data, url) {
    state.overlayKind = 'checkout';
    openOverlay(
      '<div class="pay-state">' +
        '<div class="pay-spinner"></div>' +
        '<h2 class="pay-title" id="pay-title">Redirection sécurisée</h2>' +
        '<p class="pay-text">Vous allez être redirigé vers la page de paiement de votre opérateur pour finaliser votre dépôt de <b>' +
        money(data.amount) +
        ' FCFA</b>.</p>' +
        '<div class="pay-actions">' +
        '<a class="pay-btn" href="' +
        esc(url) +
        '">Continuer vers le paiement</a>' +
        '<button type="button" class="pay-btn ghost" data-action="close-pending">Plus tard</button>' +
        '</div>' +
        '<p class="pay-check">Si la redirection ne démarre pas, cliquez sur le bouton ci-dessus.</p>' +
        '</div>'
    );
    state.redirectTimer = setTimeout(() => {
      window.location.href = url;
    }, 1600);
  }


  function showBankTransfer(data) {
    state.overlayKind = 'pending';
    const b = (data.payment || {}).bank_transfer || {};
    openOverlay(
      '<div class="pay-state">' +
        '<div class="pay-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21h18"/><path d="M5 21V7l7-4 7 4v14"/><path d="M9 21v-6h6v6"/></svg></div>' +
        '<h2 class="pay-title" id="pay-title">Virement bancaire</h2>' +
        '<p class="pay-text">Effectuez le virement du montant exact sur le compte virtuel ci-dessous. Votre dépôt sera crédité automatiquement à réception.</p>' +
        '<div class="pay-details">' +
        '<div class="pay-details-row"><span>Banque</span><b>' + esc(b.bank_name || '—') + '</b></div>' +
        '<div class="pay-details-row"><span>Numéro de compte</span><b class="mono">' + esc(b.account_number || '—') + '</b></div>' +
        '<div class="pay-details-row"><span>Titulaire</span><b>' + esc(b.account_name || '—') + '</b></div>' +
        '<div class="pay-details-row"><span>Montant attendu</span><b>' + money(b.amount_expected || data.amount) + ' ' + esc(b.currency || data.currency || '') + '</b></div>' +
        '<div class="pay-details-row"><span>Expire le</span><b>' + esc(b.expires_at || '—') + '</b></div>' +
        '</div>' +
        '<p class="pay-ref">Référence : <b>' + esc(data.reference) + '</b></p>' +
        '<p class="pay-check" id="pay-check">Vérification automatique en cours…</p>' +
        '<div class="pay-actions">' +
        (b.account_number
          ? '<button type="button" class="pay-btn ghost" data-action="copy-account" data-account="' + esc(b.account_number) + '">Copier le numéro de compte</button>'
          : '') +
        '<button type="button" class="pay-btn" data-action="check">J&#39;ai viré, vérifier maintenant</button>' +
        '<button type="button" class="pay-btn ghost" data-action="close-pending">Fermer et suivre plus tard</button>' +
        '</div></div>'
    );
    startPolling(data.reference);
  }

  function showSuccess(data) {
    state.overlayKind = 'success';
    stopPolling();
    safeClearRef();
    if (typeof data.deposit === 'number') {
      state.balance = data.deposit;
      renderBalance();
    }
    const method = state.network ? state.network.name : state.networkName || '';
    openOverlay(
      '<div class="pay-state">' +
        '<div class="pay-icon success"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg></div>' +
        '<h2 class="pay-title" id="pay-title">Dépôt confirmé</h2>' +
        '<p class="pay-amount">+ ' + money(data.amount) + ' FCFA</p>' +
        '<p class="pay-sub">Nouveau solde : <b>' + money(state.balance) + ' FCFA</b></p>' +
        '<div class="pay-details">' +
        '<div class="pay-details-row"><span>Opérateur</span><b>' + esc(method || '—') + '</b></div>' +
        '<div class="pay-details-row"><span>Référence</span><b class="mono">' + esc(data.reference || state.reference || '') + '</b></div>' +
        '</div>' +
        '<div class="pay-actions">' +
        '<a class="pay-btn" href="/dashboard">Retour au tableau de bord</a>' +
        '<button type="button" class="pay-btn ghost" data-action="new">Faire un autre dépôt</button>' +
        '</div></div>'
    );
    toast('Dépôt confirmé et crédité !', 'success');
  }

  function showFailure(data) {
    state.overlayKind = 'failure';
    stopPolling();
    safeClearRef();
    openOverlay(
      '<div class="pay-state">' +
        '<div class="pay-icon error"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></div>' +
        '<h2 class="pay-title" id="pay-title">Dépôt non abouti</h2>' +
        '<p class="pay-text">' + esc(data.error || "Le paiement n'a pas abouti ou a été annulé. Aucun montant n'a été débité par KOUZ HOUS.") + '</p>' +
        (data.reference ? '<p class="pay-ref">Référence : <b>' + esc(data.reference) + '</b></p>' : '') +
        '<div class="pay-actions">' +
        '<button type="button" class="pay-btn" data-action="retry">Réessayer</button>' +
        '<a class="pay-btn ghost" href="/faq">Contacter le support</a>' +
        '</div></div>'
    );
  }


  // ---------- Suivi du statut ----------
  function startPolling(reference) {
    stopPolling();
    state.pollCount = 0;
    pollOnce(reference);
    state.pollTimer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      state.pollCount += 1;
      if (state.pollCount > POLL_MAX) {
        stopPolling();
        const el = $('pay-check');
        if (el) {
          el.textContent =
            'La confirmation prend plus de temps. Le dépôt sera crédité automatiquement dès validation : vous pouvez fermer cette fenêtre.';
        }
        return;
      }
      pollOnce(reference);
    }, POLL_MS);
  }

  function stopPolling() {
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  }

  async function pollOnce(reference) {
    if (!reference) return;
    try {
      const { res, data } = await fetchJSON(
        '/api/wallet/deposit/' + encodeURIComponent(reference) + '/status'
      );
      if (!res.ok) return;

      if (typeof data.deposit === 'number') {
        state.balance = data.deposit;
        renderBalance();
      }

      if (data.status === 'success') {
        showSuccess(Object.assign({ reference: reference }, data));
        return;
      }
      if (['failed', 'cancelled', 'refused'].includes(data.status)) {
        showFailure(Object.assign({ reference: reference }, data));
        return;
      }

      const payment = data.payment || {};
      if (payment.checkout_url && state.overlayKind === 'pending') {
        showCheckout(
          { amount: data.amount, reference: reference },
          payment.checkout_url
        );
        return;
      }

      const check = $('pay-check');
      if (check) {
        check.textContent =
          'Dernière vérification à ' +
          new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) +
          '…';
      }
      const instructions = document.querySelector('.pay-instructions');
      if (instructions && !instructions.textContent.trim() && payment.instructions) {
        instructions.textContent = payment.instructions;
      }
    } catch (e) {}
  }

  // Reprise d'un dépôt en attente (reload, retour de la page hébergée).
  async function resumePayment(reference) {
    if (!reference) return;
    try {
      const { res, data } = await fetchJSON(
        '/api/wallet/deposit/' + encodeURIComponent(reference) + '/status'
      );
      if (!res.ok) {
        safeClearRef();
        return;
      }
      state.reference = reference;
      if (typeof data.amount === 'number') state.amount = data.amount;
      if (typeof data.deposit === 'number') {
        state.balance = data.deposit;
        renderBalance();
      }
      if (data.status === 'success') {
        showSuccess(Object.assign({ reference: reference }, data));
        return;
      }
      if (['failed', 'cancelled', 'refused'].includes(data.status)) {
        showFailure(Object.assign({ reference: reference }, data));
        return;
      }
      showPending({
        reference: reference,
        amount: data.amount,
        payment: data.payment || {},
      });
    } catch (e) {}
  }

  // ---------- Événements ----------
  function bindFormEvents() {
    const form = $('deposit-form');
    if (form) form.addEventListener('submit', submitDeposit);

    const amount = $('deposit-amount');
    if (amount) {
      amount.addEventListener('input', () => {
        updateSummary();
        clearRetry();
      });
    }

    const phone = $('deposit-phone');
    if (phone) {
      phone.addEventListener('input', () => {
        clearRetry();
        phone.value = phone.value.replace(/[^\d\s+]/g, '');
      });
    }

    const otp = $('deposit-otp');
    if (otp) {
      otp.addEventListener('input', () => {
        otp.value = otp.value.replace(/\D/g, '').slice(0, 10);
        clearRetry();
      });
    }
  }

  function bindOverlayEvents() {
    const close = $('pay-close');
    if (close) close.addEventListener('click', () => closeOverlay(false));

    const backdrop = $('pay-backdrop');
    if (backdrop) backdrop.addEventListener('click', () => closeOverlay(false));

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !$('pay-overlay').hidden) closeOverlay(false);
    });

    const content = $('pay-content');
    if (!content) return;
    content.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;

      if (action === 'check') {
        btn.disabled = true;
        await pollOnce(state.reference);
        setTimeout(() => {
          btn.disabled = false;
        }, 1200);
      } else if (action === 'close-pending') {
        closeOverlay(false);
      } else if (action === 'new') {
        closeOverlay(true);
        safeClearRef();
        state.reference = null;
        state.overlayKind = null;
        const amount = $('deposit-amount');
        if (amount) amount.focus();
      } else if (action === 'retry') {
        closeOverlay(true);
        state.reference = null;
        safeClearRef();
        const err = $('deposit-error');
        if (err) err.textContent = '';
        const phone = $('deposit-phone');
        if (phone) phone.focus();
      } else if (action === 'copy-account') {
        try {
          await navigator.clipboard.writeText(btn.dataset.account || '');
          btn.textContent = 'Numéro copié !';
        } catch (err) {
          toast('Copie impossible automatiquement.', 'error');
        }
      }
    });
  }

  // ---------- Démarrage ----------
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

