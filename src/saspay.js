// ============================================================
// KOUZ HOUS — Client SasPay (paiements Mobile Money "softpay")
// Documentation : https://docs.saspay.me
// ============================================================
const { SASPAY_BASE_URL, SASPAY_SECRET_KEY } = require('./config');

// Réseaux officiels SasPay pour les pays KOUZ HOUS.
// phoneExample / phoneLength servent uniquement à guider l'utilisateur.
const DEPOSIT_COUNTRIES = [
  {
    name: 'Togo',
    iso: 'TG',
    currency: 'XOF',
    dialCode: '228',
    flag: '🇹🇬',
    phoneExample: '90 12 34 56',
    phoneLength: 8,
    networks: [
      { code: 'togocel', name: 'Togocel Money', color: '#F5A623' },
      { code: 'moov_tg', name: 'Moov Money', color: '#0070C0' },
    ],
  },
  {
    name: 'Bénin',
    iso: 'BJ',
    currency: 'XOF',
    dialCode: '229',
    flag: '🇧🇯',
    phoneExample: '01 97 50 50 50',
    phoneLength: 10,
    networks: [
      { code: 'mtn_bj', name: 'MTN MoMo', color: '#FFCC00' },
      { code: 'moov_bj', name: 'Moov Money', color: '#005BBB' },
      { code: 'celtiis_bj', name: 'Celtiis Cash', color: '#E30613' },
    ],
  },
  {
    name: "Côte d'Ivoire",
    iso: 'CI',
    currency: 'XOF',
    dialCode: '225',
    flag: '🇨🇮',
    phoneExample: '07 01 02 03 04',
    phoneLength: 10,
    networks: [
      { code: 'orange_ci', name: 'Orange Money', color: '#FF7900', requiresOtpPrepayment: true },
      { code: 'mtn_ci', name: 'MTN MoMo', color: '#FFCC00' },
      { code: 'moov_ci', name: 'Moov Money', color: '#005BBB' },
      { code: 'wave_ci', name: 'Wave', color: '#1DC4FF' },
    ],
  },
  {
    name: 'Cameroun',
    iso: 'CM',
    currency: 'XAF',
    dialCode: '237',
    flag: '🇨🇲',
    phoneExample: '6 71 23 45 67',
    phoneLength: 9,
    networks: [
      { code: 'mtn_cm', name: 'MTN MoMo', color: '#FFCC00' },
      { code: 'orange_cm', name: 'Orange Money', color: '#FF7900' },
    ],
  },
  {
    name: 'Burkina Faso',
    iso: 'BF',
    currency: 'XOF',
    dialCode: '226',
    flag: '🇧🇫',
    phoneExample: '70 12 34 56',
    phoneLength: 8,
    networks: [
      { code: 'orange_bf', name: 'Orange Money', color: '#FF7900', requiresOtpPrepayment: true },
      { code: 'moov_bf', name: 'Moov Money', color: '#005BBB' },
    ],
  },
  {
    name: 'Mali',
    iso: 'ML',
    currency: 'XOF',
    dialCode: '223',
    flag: '🇲🇱',
    phoneExample: '70 12 34 56',
    phoneLength: 8,
    networks: [
      { code: 'orange_ml', name: 'Orange Money', color: '#FF7900' },
      { code: 'moov_ml', name: 'Moov Money', color: '#005BBB' },
      { code: 'mobi_cash_ml', name: 'Mobi Cash', color: '#00A651' },
    ],
  },
];

class SasPayError extends Error {
  constructor(message, { status, code, details } = {}) {
    const text =
      typeof message === 'string' && message && message !== '[object Object]'
        ? message
        : flattenProviderErrors(details) || 'Erreur du service de paiement.';
    super(text);
    this.name = 'SasPayError';
    this.status = status || 502;
    this.code = code != null ? String(code) : 'provider_error';
    this.details = details || null;
  }
}

// Aplatit les erreurs de validation renvoyées par SasPay (objet/DRF) en texte lisible.
function flattenProviderErrors(payload) {
  if (!payload || typeof payload !== 'object') return '';
  const data = payload.data && typeof payload.data === 'object' ? payload.data : payload;
  const out = [];
  const walk = (node, prefix) => {
    if (out.length >= 3 || node == null) return;
    if (typeof node === 'string') {
      if (node.trim()) out.push(prefix ? prefix + ' : ' + node : node);
      return;
    }
    if (Array.isArray(node)) {
      node.forEach((n) => walk(n, prefix));
      return;
    }
    if (typeof node === 'object') {
      for (const key of Object.keys(node)) {
        if (['message', 'detail', 'error'].includes(key) && typeof node[key] === 'string') {
          if (node[key].trim()) out.push(node[key]);
          continue;
        }
        if (key === 'code') continue;
        walk(node[key], (prefix ? prefix + '.' : '') + key);
      }
    }
  };
  walk(data, '');
  return out.join(' ');
}

function getCountry(name) {
  return DEPOSIT_COUNTRIES.find((c) => c.name === name) || null;
}

function findNetwork(country, code) {
  if (!country) return null;
  return country.networks.find((n) => n.code === code) || null;
}

// Normalise un numéro vers le format international (+indicatif...).
// SasPay accepte local, international sans +, et international avec +.
function normalizePhone(raw, dialCode) {
  let s = String(raw || '').replace(/[\s\-.()]/g, '');
  if (!s) return '';
  s = s.replace(/[^\d+]/g, '');
  if (s.startsWith('+')) s = s.slice(1);
  if (s.startsWith('00')) s = s.slice(2);
  const digits = s.replace(/\D/g, '');
  if (!digits) return '';
  // Déjà au format international : on évite de doubler l'indicatif.
  if (digits.startsWith(dialCode) && digits.length >= dialCode.length + 7) {
    return '+' + digits;
  }
  return '+' + dialCode + digits;
}

function isValidInternationalPhone(phone) {
  return /^\+[1-9]\d{7,14}$/.test(phone);
}

// Convertit un statut SasPay vers nos statuts internes.
function normalizeStatus(status) {
  const s = String(status || '').toUpperCase();
  if (['SUCCESS', 'SUCCESSFUL', 'COMPLETED', 'PAID', 'SETTLED'].includes(s)) return 'success';
  if (['PENDING', 'INITIATED', 'CREATED', 'PROCESSING', 'IN_PROGRESS', 'REQUIRES_ACTION'].includes(s)) {
    return 'pending';
  }
  if (['FAILED', 'ERROR', 'DECLINED', 'REJECTED'].includes(s)) return 'failed';
  if (['CANCELLED', 'CANCELED', 'EXPIRED'].includes(s)) return 'cancelled';
  if (['REFUNDED'].includes(s)) return 'refunded';
  return 'pending';
}

// Message utilisateur pour les erreurs SasPay les plus fréquentes.
function providerErrorMessage(err) {
  const messages = {
    provider_not_configured:
      "Le paiement Mobile Money en ligne n'est pas encore configuré. Contactez l'administrateur.",
    prepayment_otp_missing:
      'Votre opérateur exige un code USSD de prépaiement. Saisissez-le puis réessayez.',
    invalid_customer: 'Numéro de téléphone invalide pour cet opérateur.',
    invalid_email: 'Adresse email invalide.',
    missing_method: 'Veuillez choisir un opérateur Mobile Money.',
    invalid_method: "Cet opérateur n'est pas disponible pour le moment. Choisissez-en un autre.",
    no_route_available:
      'Aucune route de paiement disponible pour cet opérateur. Réessayez dans un instant.',
    no_exchange_rate: 'Conversion de devise indisponible. Réessayez plus tard.',
    api_key_scope_forbidden:
      "Configuration du marchand invalide (paiement non autorisé). Contactez l'administrateur.",
    provider_unreachable: 'Le service de paiement est momentanément injoignable. Réessayez.',
  };
  const code = err && err.code != null ? String(err.code) : '';
  if (code && messages[code]) return messages[code];

  const message = err && err.message;
  if (typeof message === 'string' && message && message !== '[object Object]') {
    return message.slice(0, 220);
  }
  const fromDetails = err && err.details ? flattenProviderErrors(err.details) : '';
  if (fromDetails) return fromDetails.slice(0, 220);
  return "Le paiement n'a pas pu être initié.";
}

// --- Appel HTTP générique à l'API SasPay ---
async function saspayRequest(path, { method = 'GET', body, idempotencyKey } = {}) {
  if (!SASPAY_SECRET_KEY) {
    throw new SasPayError('Paiement Mobile Money non configuré.', {
      status: 503,
      code: 'provider_not_configured',
    });
  }

  const headers = {
    Authorization: 'Bearer ' + SASPAY_SECRET_KEY,
    Accept: 'application/json',
  };
  if (body) headers['Content-Type'] = 'application/json';
  if (idempotencyKey) headers['Idempotency-Key'] = String(idempotencyKey).slice(0, 255);

  let res;
  try {
    res = await fetch(SASPAY_BASE_URL + path, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(25000),
    });
  } catch (err) {
    throw new SasPayError('Service de paiement injoignable.', {
      status: 502,
      code: 'provider_unreachable',
      details: err.message,
    });
  }

  const text = await res.text();
  let payload = {};
  try {
    payload = text ? JSON.parse(text) : {};
  } catch (e) {
    payload = { raw: text };
  }

  // Les réponses SasPay sont enveloppées dans { success, data, code }.
  const data =
    payload && typeof payload === 'object' && payload.data && typeof payload.data === 'object'
      ? payload.data
      : payload;

  if (!res.ok || payload.success === false) {
    const code = (data && (data.code || data.error_code)) || payload.code;
    const message =
      (data && (data.message || data.error)) ||
      payload.message ||
      `Erreur SasPay (${res.status})`;
    throw new SasPayError(message, { status: res.status, code, details: payload });
  }

  return data || {};
}

// Initie un paiement softpay : push USSD, page hébergée (checkout_url) ou virement.
function createSoftpayPayment({
  amount,
  currency,
  country,
  network,
  description,
  phone,
  email,
  firstName,
  lastName,
  otp,
  returnUrl,
  metadata,
  idempotencyKey,
  feeChargeMode,
}) {
  const body = {
    amount: Number(amount).toFixed(2),
    currency,
    country,
    network,
    customer: {
      email,
      first_name: firstName,
      last_name: lastName,
      phone,
    },
    description: description || 'Recharge portefeuille KOUZ HOUS',
  };
  if (feeChargeMode) body.fee_charge_mode = feeChargeMode;
  if (otp) body.otp = String(otp).trim();
  if (returnUrl) body.return_url = returnUrl;
  if (metadata) body.metadata = metadata;

  return saspayRequest('/payments/softpay/', {
    method: 'POST',
    body,
    idempotencyKey,
  });
}

// Revérifie l'état réel du paiement côté SasPay.
function verifyPayment(paymentId) {
  if (!paymentId) {
    return Promise.reject(
      new SasPayError('Identifiant de paiement manquant.', { code: 'missing_payment_id' })
    );
  }
  return saspayRequest('/payments/' + encodeURIComponent(paymentId) + '/verify/');
}

// Tarifs marchand (payin/payout) avec cache mémoire de 5 minutes.
let ratesCache = { at: 0, data: null };

async function getMyRates(force) {
  if (!force && ratesCache.data && Date.now() - ratesCache.at < 5 * 60 * 1000) {
    return ratesCache.data;
  }
  const data = await saspayRequest('/pricing/my-rates/');
  ratesCache = { at: Date.now(), data };
  return data;
}

function findPayinRate(rates, countryIso, networkCode) {
  const list = Array.isArray(rates) ? rates : (rates && rates.data) || [];
  return (
    list.find((r) => r.country_code === countryIso && r.network_code === networkCode) || null
  );
}

// Calcule les frais d'encaissement selon le barème SasPay.
function computePayinFee(rate, amount) {
  if (!rate || !rate.payin || rate.payin.available === false) return null;
  const tiers = Array.isArray(rate.payin.tiers) ? rate.payin.tiers : [];
  if (!tiers.length) return null;

  const amt = Number(amount) || 0;
  const tier =
    tiers.find(
      (t) => amt >= Number(t.min_amount || 0) && amt <= Number(t.max_amount || Infinity)
    ) || tiers[0];

  const percent = Number(tier.percent) || 0;
  const fixed = Number(tier.fixed) || 0;
  let fee = (amt * percent) / 100 + fixed;
  if (tier.min_fee != null) fee = Math.max(fee, Number(tier.min_fee));
  if (tier.floor_amount != null) fee = Math.max(fee, Number(tier.floor_amount));
  if (tier.cap_amount != null) fee = Math.min(fee, Number(tier.cap_amount));
  fee = Math.round(fee * 100) / 100;

  return {
    fee,
    mode: tier.fee_charge_mode || rate.payin.fee_charge_mode || 'ADD_ON',
    percent,
    fixed,
    minFee: tier.min_fee != null ? Number(tier.min_fee) : null,
    minAmount: Number(tier.min_amount || 0),
    maxAmount: Number(tier.max_amount || 0),
    currency: tier.currency || rate.currency,
  };
}


module.exports = {
  DEPOSIT_COUNTRIES,
  SasPayError,
  getCountry,
  findNetwork,
  normalizePhone,
  isValidInternationalPhone,
  normalizeStatus,
  providerErrorMessage,
  createSoftpayPayment,
  verifyPayment,
  getMyRates,
  findPayinRate,
  computePayinFee,
};
