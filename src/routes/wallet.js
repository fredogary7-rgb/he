const express = require('express');
const crypto = require('crypto');
const { pool } = require('../db');
const { COUNTRY_NAMES, WITHDRAWAL_SERVICES, WITHDRAWAL_RULES } = require('../countries');
const { notifyUser, notifyAdmins } = require('../notify');
const { APP_BASE_URL, SASPAY_SECRET_KEY, SASPAY_FEE_CHARGE_MODE } = require('../config');
const {
  DEPOSIT_COUNTRIES,
  getCountry,
  findNetwork,
  normalizePhone: toSasPayPhone,
  isValidInternationalPhone,
  normalizeStatus,
  providerErrorMessage,
  createSoftpayPayment,
  verifyPayment,
  getMyRates,
  findPayinRate,
  computePayinFee,
} = require('../saspay');
const { distributeDepositCommissions } = require('../referrals');

const router = express.Router();

// Montant minimum d'un dépôt (FCFA / XAF).
const DEPOSIT_MIN_AMOUNT = 2500;
const DEPOSIT_MAX_AMOUNT = 5000000;

// Middleware : seul un utilisateur connecté peut consulter son portefeuille.
router.use((req, res, next) => {
  if (!req.session || !req.session.userId) {
    return res.status(401).json({ error: 'Non authentifié.' });
  }
  next();
});

// Normalise un numéro de téléphone : retire espaces, tirets, points, parenthèses.
function normalizePhone(phone) {
  return String(phone || '').replace(/[\s\-().]/g, '');
}

// Accepte un numéro avec ou sans indicatif, 8 à 15 chiffres.
function isValidPhone(phone) {
  return /^\+?\d{8,15}$/.test(phone);
}

// --- Helpers dépôt SasPay ---

// Crée le portefeuille s'il n'existe pas encore.
async function ensureWallet(userId) {
  await pool.query(
    'INSERT INTO wallets (user_id, depot, revenu) VALUES ($1, 0, 0) ON CONFLICT (user_id) DO NOTHING',
    [userId]
  );
}

async function depotBalance(userId) {
  const { rows } = await pool.query('SELECT depot FROM wallets WHERE user_id = $1', [userId]);
  return rows.length ? Number(rows[0].depot) : 0;
}

// Crédite un dépôt UNE SEULE FOIS (verrou de ligne + contrôle de statut).
// Retourne { tx, depot } ou null si la transaction n'était pas en attente.
async function creditDeposit(txId) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      'SELECT * FROM transactions WHERE id = $1 FOR UPDATE',
      [txId]
    );
    const tx = rows[0];
    if (!tx || tx.type !== 'deposit' || tx.status !== 'pending') {
      await client.query('ROLLBACK');
      return null;
    }

    await client.query("UPDATE transactions SET status = 'success' WHERE id = $1", [txId]);
    await client.query(
      `INSERT INTO wallets (user_id, depot, revenu) VALUES ($1, $2, 0)
       ON CONFLICT (user_id) DO UPDATE SET depot = wallets.depot + $2, updated_at = NOW()`,
      [tx.user_id, tx.amount]
    );

    // Commissions de parrainage (3 niveaux) versées dans la même transaction.
    const commissions = await distributeDepositCommissions(client, {
      ...tx,
      status: 'success',
    });

    const w = await client.query('SELECT depot FROM wallets WHERE user_id = $1', [tx.user_id]);
    await client.query('COMMIT');

    // Notifications après commit (sans bloquer la réponse).
    commissions.forEach((c) => {
      notifyUser(
        c.userId,
        'Commission de parrainage',
        `Vous avez reçu ${c.amount} FCFA (niveau ${c.level} · ${c.rate} %) suite au dépôt de ${Number(tx.amount)} FCFA d'un membre de votre équipe.`,
        'commission'
      );
    });

    return { tx, depot: Number(w.rows[0].depot), commissions };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Fusionne des champs dans la colonne JSONB details.
async function mergeTxDetails(txId, patch, status) {
  if (status) {
    await pool.query(
      "UPDATE transactions SET status = $1, details = COALESCE(details, '{}'::jsonb) || $2::jsonb WHERE id = $3",
      [status, JSON.stringify(patch), txId]
    );
  } else {
    await pool.query(
      "UPDATE transactions SET details = COALESCE(details, '{}'::jsonb) || $1::jsonb WHERE id = $2",
      [JSON.stringify(patch), txId]
    );
  }
}

// Vue "paiement" renvoyée au client (jamais de secret).
function paymentView(details) {
  const d = details || {};
  return {
    id: d.saspay_id || null,
    status: d.provider_status || null,
    checkout_url: d.checkout_url || '',
    instructions: d.instructions || '',
    bank_transfer: d.bank_transfer || null,
  };
}


// Récupère le solde (dépôt + revenu). Crée le portefeuille s'il n'existe pas.
router.get('/', async (req, res) => {
  try {
    const userId = req.session.userId;
    await pool.query(
      'INSERT INTO wallets (user_id, depot, revenu) VALUES ($1, 0, 0) ON CONFLICT (user_id) DO NOTHING',
      [userId]
    );
    const { rows } = await pool.query(
      'SELECT depot, revenu FROM wallets WHERE user_id = $1',
      [userId]
    );
    const w = rows[0] || { depot: 0, revenu: 0 };
    return res.json({ depot: Number(w.depot), revenu: Number(w.revenu) });
  } catch (err) {
    console.error('[wallet]', err);
    return res.status(500).json({ error: 'Erreur serveur.' });
  }
});

// Services Mobile Money et règles de retrait disponibles.
router.get('/services', (req, res) => {
  return res.json({
    services: WITHDRAWAL_SERVICES,
    rules: WITHDRAWAL_RULES,
  });
});

// Demande de retrait : débite le revenu disponible et enregistre l'opération en attente.
router.post('/withdraw', async (req, res) => {
  const userId = req.session.userId;
  const { amount, country, service, phone } = req.body || {};

  // --- Validation du montant ---
  const amt = Number(amount);
  if (!Number.isFinite(amt) || amt <= 0) {
    return res.status(400).json({ error: 'Montant invalide.' });
  }
  if (amt < WITHDRAWAL_RULES.minAmount) {
    const minLabel = WITHDRAWAL_RULES.minAmount.toLocaleString('fr-FR');
    return res
      .status(400)
      .json({ error: `Le montant minimum de retrait est de ${minLabel} FCFA.` });
  }

  // --- Validation du pays ---
  if (!COUNTRY_NAMES.includes(country)) {
    return res.status(400).json({ error: 'Pays invalide.' });
  }

  // --- Validation du service Mobile Money ---
  const countryServices = WITHDRAWAL_SERVICES[country] || [];
  const svc = countryServices.find((s) => s.id === service);
  if (!svc) {
    return res.status(400).json({ error: 'Service Mobile Money indisponible pour ce pays.' });
  }

  // --- Validation du numéro destinataire ---
  const p = normalizePhone(phone);
  if (!isValidPhone(p)) {
    return res.status(400).json({ error: 'Numéro de portefeuille invalide.' });
  }

  // --- Calcul des frais (pourcentage) et du net ---
  const fee = Math.round(amt * WITHDRAWAL_RULES.feeRate);
  const net = amt - fee;
  if (net <= 0) {
    return res.status(400).json({ error: 'Montant net invalide.' });
  }

  try {
    // Débit atomique du revenu disponible (protège contre les retraits concurrents).
    const debitRes = await pool.query(
      'UPDATE wallets SET revenu = revenu - $1, updated_at = NOW() WHERE user_id = $2 AND revenu >= $1 RETURNING revenu',
      [amt, userId]
    );

    if (debitRes.rowCount === 0) {
      const w = await pool.query('SELECT revenu FROM wallets WHERE user_id = $1', [userId]);
      const revenu = w.rows.length ? Number(w.rows[0].revenu) : 0;
      return res.status(400).json({ error: 'Solde revenu insuffisant.', revenu });
    }

    const reference =
      'WDR' + Date.now().toString() + crypto.randomBytes(2).toString('hex').toUpperCase();
    await pool.query(
      `INSERT INTO transactions (user_id, type, amount, status, reference, details)
       VALUES ($1, 'withdrawal', $2, 'pending', $3, $4)`,
      [
        userId,
        amt,
        reference,
        JSON.stringify({ fee, net, country, service: svc.name, phone: p }),
      ]
    );

    await notifyUser(
      userId,
      'Demande de retrait enregistrée',
      `Votre retrait de ${amt} FCFA est en attente de traitement.`,
      'info'
    );

    return res.json({
      success: true,
      status: 'pending',
      message: 'Demande de retrait enregistrée. Elle est en attente de traitement.',
      reference,
      amount: amt,
      fee,
      net,
      revenu: Number(debitRes.rows[0].revenu),
    });
  } catch (err) {
    console.error('[wallet:withdraw]', err);
    return res.status(500).json({ error: 'Erreur serveur.' });
  }
});

// Pays, opérateurs et minimum de dépôt (utilisés par la page /depot).
router.get('/deposit/networks', (req, res) => {
  return res.json({
    provider: 'saspay',
    enabled: !!SASPAY_SECRET_KEY,
    minAmount: DEPOSIT_MIN_AMOUNT,
    maxAmount: DEPOSIT_MAX_AMOUNT,
    countries: DEPOSIT_COUNTRIES,
  });
});

// Estime les frais opérateur avant l'initiation du paiement.
router.get('/deposit/quote', async (req, res) => {
  const amount = Number(req.query.amount);
  const cfg = getCountry(req.query.country);
  const net = findNetwork(cfg, req.query.network);
  if (!cfg || !net || !Number.isFinite(amount) || amount <= 0) {
    return res.status(400).json({ error: 'Paramètres de devis invalides.' });
  }

  try {
    const rates = await getMyRates();
    const rate = findPayinRate(rates, cfg.iso, net.code);
    const calc = rate ? computePayinFee(rate, amount) : null;
    if (!calc) {
      return res.json({
        available: false,
        amount,
        fee: null,
        total: amount,
        mode: null,
        currency: cfg.currency,
      });
    }
    // Le mode configuré (DEDUCTED par défaut) détermine ce que paie réellement le client.
    const mode = SASPAY_FEE_CHARGE_MODE;
    const total = mode === 'ADD_ON' ? amount + calc.fee : amount;
    return res.json({
      available: true,
      amount,
      fee: calc.fee,
      mode,
      total: Math.round(total * 100) / 100,
      net:
        mode === 'ADD_ON'
          ? amount
          : Math.round((amount - calc.fee) * 100) / 100,
      absorbed: mode !== 'ADD_ON',
      currency: calc.currency || cfg.currency,
      percent: calc.percent,
      minFee: calc.minFee,
    });
  } catch (err) {
    console.error('[wallet:deposit:quote]', err.code || err.message);
    return res.json({
      available: false,
      amount,
      fee: null,
      total: amount,
      mode: null,
      currency: cfg.currency,
    });
  }
});

// Initie un dépôt Mobile Money via SasPay (paiement softpay).
router.post('/deposit', async (req, res) => {
  const userId = req.session.userId;
  const { amount, country, network, phone, name, email, otp, description, reference: requestedRef } = req.body || {};

  // --- Validations ---
  const amt = Number(amount);
  if (!Number.isFinite(amt) || amt <= 0) {
    return res.status(400).json({ error: 'Montant invalide.' });
  }
  if (amt < DEPOSIT_MIN_AMOUNT) {
    return res.status(400).json({ error: `Le dépôt minimum est de ${DEPOSIT_MIN_AMOUNT} FCFA.` });
  }
  if (amt > DEPOSIT_MAX_AMOUNT) {
    return res.status(400).json({ error: `Le dépôt maximum est de ${DEPOSIT_MAX_AMOUNT} FCFA.` });
  }

  const cfg = getCountry(country);
  if (!cfg) return res.status(400).json({ error: 'Pays invalide.' });

  const net = findNetwork(cfg, network);
  if (!net) {
    return res.status(400).json({ error: 'Choisissez un opérateur Mobile Money valide pour ce pays.' });
  }

  const p = toSasPayPhone(phone, cfg.dialCode);
  if (!isValidInternationalPhone(p)) {
    return res.status(400).json({ error: 'Numéro de téléphone invalide.' });
  }

  // SasPay exige email + prénom + nom. La page dépôt ne les demande plus :
  // on utilise des valeurs par défaut dérivées du compte si absents.
  const providedName = String(name || '').trim().replace(/\s+/g, ' ');
  if (providedName && (providedName.length < 2 || providedName.length > 80)) {
    return res.status(400).json({ error: 'Nom complet invalide.' });
  }
  const fullName = providedName || 'Client KOUZ HOUS';

  const providedEmail = String(email || '').trim().toLowerCase();
  if (
    providedEmail &&
    (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(providedEmail) || providedEmail.length > 120)
  ) {
    return res.status(400).json({ error: 'Adresse email invalide.' });
  }
  const emailClean = providedEmail || `client.${p.replace(/\D/g, '')}@kouzhous.com`;

  const nameParts = fullName.split(' ');
  const firstName = nameParts[0] || 'Client';
  const lastName = nameParts.slice(1).join(' ') || 'KOUZ';

  if (!SASPAY_SECRET_KEY) {
    return res.status(503).json({
      error: providerErrorMessage({ code: 'provider_not_configured' }),
      code: 'provider_not_configured',
    });
  }

  const otpCode = String(otp || '').trim();
  if (net.requiresOtpPrepayment && !otpCode) {
    return res.status(422).json({
      error: providerErrorMessage({ code: 'prepayment_otp_missing' }),
      code: 'prepayment_otp_missing',
      requiresOtp: true,
    });
  }

  try {
    await ensureWallet(userId);

    // --- Réutilisation éventuelle d'une tentative (retry réseau) ---
    let tx = null;
    let reference = '';
    if (requestedRef) {
      const found = await pool.query(
        "SELECT * FROM transactions WHERE reference = $1 AND user_id = $2 AND type = 'deposit'",
        [String(requestedRef).trim(), userId]
      );
      tx = found.rows[0] || null;
      if (!tx) return res.status(404).json({ error: 'Référence de dépôt introuvable.' });

      const d = tx.details || {};
      if (tx.status === 'success') {
        return res.json({
          success: true,
          alreadyPaid: true,
          reference: tx.reference,
          status: 'success',
          amount: Number(tx.amount),
          message: 'Ce dépôt a déjà été confirmé.',
          deposit: await depotBalance(userId),
          payment: paymentView(d),
        });
      }
      if (!['pending', 'failed'].includes(tx.status)) {
        return res.status(409).json({ error: 'Cette tentative est terminée. Lancez un nouveau dépôt.' });
      }
      if (
        Number(tx.amount) !== amt ||
        d.country !== cfg.name ||
        d.network !== net.code ||
        d.phone !== p ||
        d.customer_email !== emailClean ||
        d.customer_name !== fullName
      ) {
        return res
          .status(400)
          .json({ error: 'Les informations du dépôt ont changé. Relancez un nouveau dépôt.' });
      }

      reference = tx.reference;
      if (tx.status === 'failed') {
        await mergeTxDetails(tx.id, { error: null, error_code: null }, 'pending');
      }
    } else {
      reference =
        'DEP' + Date.now().toString() + crypto.randomBytes(2).toString('hex').toUpperCase();
      const details = {
        provider: 'saspay',
        country: cfg.name,
        country_iso: cfg.iso,
        currency: cfg.currency,
        network: net.code,
        network_name: net.name,
        phone: p,
        customer_name: fullName,
        customer_email: emailClean,
        fee_charge_mode: SASPAY_FEE_CHARGE_MODE,
      };
      const ins = await pool.query(
        "INSERT INTO transactions (user_id, type, amount, status, reference, details) VALUES ($1, 'deposit', $2, 'pending', $3, $4) RETURNING id",
        [userId, amt, reference, JSON.stringify(details)]
      );
      tx = { id: ins.rows[0].id, details };
    }


    // --- Appel SasPay (idempotent grâce à la référence interne) ---
    let payment;
    try {
      payment = await createSoftpayPayment({
        amount: amt,
        currency: cfg.currency,
        country: cfg.iso,
        network: net.code,
        description: description || 'Recharge portefeuille KOUZ HOUS',
        phone: p,
        email: emailClean,
        firstName,
        lastName,
        otp: otpCode || undefined,
        returnUrl: `${APP_BASE_URL}/depot?ref=${encodeURIComponent(reference)}`,
        metadata: { reference, userId },
        idempotencyKey: reference,
        feeChargeMode: SASPAY_FEE_CHARGE_MODE,
      });
    } catch (err) {
      const code = err.code != null ? String(err.code) : 'provider_error';
      const message = providerErrorMessage(err);
      const retryable = ['provider_unreachable', 'provider_error'].includes(code);
      await mergeTxDetails(
        tx.id,
        {
          error: message,
          error_code: code,
          error_at: new Date().toISOString(),
        },
        retryable ? 'pending' : 'failed'
      );
      console.error('[wallet:deposit]', code, '-', String(err.message || err));
      return res.status(502).json({ error: message, code, reference, retryable });
    }

    const providerStatus = payment.status || 'PENDING';
    const localStatus = normalizeStatus(providerStatus);
    // Si SasPay confirme immédiatement, on laisse la transaction "pending" :
    // creditDeposit() se charge du passage à "success" et du crédit, en une fois.
    await mergeTxDetails(
      tx.id,
      {
        saspay_id: payment.id || null,
        provider_status: providerStatus,
        checkout_url: payment.checkout_url || null,
        instructions: payment.instructions || null,
        bank_transfer: payment.bank_transfer || null,
        initiated_at: new Date().toISOString(),
        error: null,
        error_code: null,
      },
      localStatus === 'success' ? 'pending' : localStatus
    );

    let credited = null;
    if (localStatus === 'success') {
      credited = await creditDeposit(tx.id);
      if (credited) {
        notifyUser(
          userId,
          'Dépôt confirmé',
          `Votre dépôt de ${amt} FCFA via ${net.name} a été crédité.`,
          'deposit'
        );
      }
    }

    notifyAdmins(
      'Nouvelle demande de dépôt',
      `${req.session.phone || 'Un membre'} a initié un dépôt de ${amt} FCFA via ${net.name}.`,
      'info'
    );

    const message = payment.checkout_url
      ? 'Complétez votre paiement sur la page sécurisée.'
      : payment.bank_transfer && payment.bank_transfer.account_number
        ? 'Effectuez le virement sur le compte indiqué ci-dessous.'
        : 'Demande envoyée sur votre téléphone. Validez-la pour finaliser le dépôt.';

    return res.status(201).json({
      success: true,
      reference,
      amount: amt,
      currency: cfg.currency,
      status: localStatus,
      message,
      payment: {
        id: payment.id || null,
        status: providerStatus,
        checkout_url: payment.checkout_url || '',
        instructions: payment.instructions || '',
        bank_transfer: payment.bank_transfer || null,
      },
      deposit: credited ? credited.depot : await depotBalance(userId),
    });
  } catch (err) {
    console.error('[wallet:deposit]', err);
    return res.status(500).json({ error: 'Erreur serveur.' });
  }
});



// Statut d'un dépôt : vérifie SasPay si nécessaire, crédite une seule fois.
router.get('/deposit/:reference/status', async (req, res) => {
  const userId = req.session.userId;
  const reference = String(req.params.reference || '').trim();

  try {
    const found = await pool.query(
      "SELECT * FROM transactions WHERE reference = $1 AND user_id = $2 AND type = 'deposit'",
      [reference, userId]
    );
    const tx = found.rows[0];
    if (!tx) return res.status(404).json({ error: 'Dépôt introuvable.' });

    let details = tx.details || {};
    let status = tx.status;

    if (status === 'pending' && details.saspay_id && SASPAY_SECRET_KEY) {
      try {
        const payment = await verifyPayment(details.saspay_id);
        const providerStatus = payment.status || details.provider_status || 'PENDING';
        const mapped = normalizeStatus(providerStatus);

        details = Object.assign({}, details, {
          provider_status: providerStatus,
          last_checked_at: new Date().toISOString(),
        });
        if (payment.checkout_url) details.checkout_url = payment.checkout_url;
        if (payment.instructions) details.instructions = payment.instructions;
        if (payment.bank_transfer) details.bank_transfer = payment.bank_transfer;

        if (mapped === 'success') {
          const credited = await creditDeposit(tx.id);
          status = 'success';
          if (credited) {
            await mergeTxDetails(tx.id, details);
            details.balance = credited.depot;
            notifyUser(
              userId,
              'Dépôt confirmé',
              `Votre dépôt de ${Number(tx.amount)} FCFA a été crédité sur votre solde.`,
              'deposit'
            );
          }
        } else if (['failed', 'cancelled', 'refunded'].includes(mapped)) {
          status = mapped === 'refunded' ? 'failed' : mapped;
          await mergeTxDetails(tx.id, details, status);
          notifyUser(
            userId,
            'Dépôt non abouti',
            `Votre dépôt de ${Number(tx.amount)} FCFA n'a pas abouti. Vous pouvez réessayer.`,
            'info'
          );
        } else {
          await mergeTxDetails(tx.id, details);
        }
      } catch (err) {
        // On garde le dépôt en attente : le prochain rafraîchissement réessaiera.
        console.error('[wallet:deposit:status]', err.code || err.message);
      }
    }

    const wallet = await pool.query('SELECT depot FROM wallets WHERE user_id = $1', [userId]);
    return res.json({
      reference,
      status,
      amount: Number(tx.amount),
      currency: details.currency || 'XOF',
      deposit: wallet.rowCount ? Number(wallet.rows[0].depot) : 0,
      error: details.error || null,
      payment: paymentView(details),
    });
  } catch (err) {
    console.error('[wallet:deposit:status]', err);
    return res.status(500).json({ error: 'Erreur serveur.' });
  }
});

module.exports = router;
