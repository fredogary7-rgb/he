// ============================================================
// KOUZ HOUS — Commissions de parrainage (3 niveaux)
// ============================================================
const REFERRAL_LEVELS = [
  { level: 1, rate: 15, label: 'Filleuls directs' },
  { level: 2, rate: 3, label: 'Filleuls de vos filleuls' },
  { level: 3, rate: 1, label: 'Troisième génération' },
];

const RATE_BY_LEVEL = REFERRAL_LEVELS.reduce((acc, item) => {
  acc[item.level] = item.rate;
  return acc;
}, {});

// Verse les commissions aux parrains (3 niveaux) d'un dépôt confirmé.
// À appeler DANS une transaction, avec la transaction dépôt verrouillée.
// Retourne la liste des commissions nouvellement versées (pour notifications).
async function distributeDepositCommissions(client, tx) {
  if (!tx || tx.type !== 'deposit' || tx.status !== 'success') return [];

  const details = tx.details || {};
  if (details.commissions_distributed) return [];

  const amount = Number(tx.amount) || 0;
  if (amount <= 0) return [];

  const chain = await client.query(
    `WITH RECURSIVE upline AS (
       SELECT referred_by AS sponsor_id, 1 AS level
       FROM users WHERE id = $1
       UNION ALL
       SELECT u.referred_by, up.level + 1
       FROM users u
       JOIN upline up ON u.id = up.sponsor_id
       WHERE up.level < 3 AND up.sponsor_id IS NOT NULL
     )
     SELECT sponsor_id, level FROM upline
     WHERE sponsor_id IS NOT NULL
     ORDER BY level`,
    [tx.user_id]
  );

  const paid = [];
  const seen = new Set();
  let total = 0;

  for (const row of chain.rows) {
    const sponsorId = Number(row.sponsor_id);
    const level = Number(row.level);
    const rate = RATE_BY_LEVEL[level];
    if (!sponsorId || sponsorId === tx.user_id || !rate) continue;
    if (seen.has(sponsorId)) continue; // protection anti-cycle
    seen.add(sponsorId);

    const commission = Math.round((amount * rate) / 100);
    if (commission <= 0) continue;

    // L'unicité (dépôt, parrain, niveau) garantit un seul versement.
    const inserted = await client.query(
      `INSERT INTO commissions (source_transaction_id, user_id, level, rate, amount)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (source_transaction_id, user_id, level) DO NOTHING
       RETURNING id`,
      [tx.id, sponsorId, level, rate, commission]
    );
    if (!inserted.rowCount) continue;

    await client.query(
      `INSERT INTO wallets (user_id, depot, revenu) VALUES ($1, 0, $2)
       ON CONFLICT (user_id) DO UPDATE
       SET revenu = wallets.revenu + $2, updated_at = NOW()`,
      [sponsorId, commission]
    );

    const reference =
      'COM' + tx.id + 'L' + level + (tx.reference ? '-' + String(tx.reference).slice(-6) : '');
    await client.query(
      `INSERT INTO transactions (user_id, type, amount, status, reference, details)
       VALUES ($1, 'commission', $2, 'success', $3, $4)`,
      [
        sponsorId,
        commission,
        reference,
        JSON.stringify({
          source_transaction_id: tx.id,
          source_reference: tx.reference || null,
          source_user_id: tx.user_id,
          level,
          rate,
          deposit_amount: amount,
        }),
      ]
    );

    total += commission;
    paid.push({ userId: sponsorId, amount: commission, level, rate });
  }

  await client.query(
    `UPDATE transactions
     SET details = COALESCE(details, '{}'::jsonb) || $1::jsonb
     WHERE id = $2`,
    [
      JSON.stringify({
        commissions_distributed: true,
        commissions_total: total,
        commissions_at: new Date().toISOString(),
      }),
      tx.id,
    ]
  );

  return paid;
}

module.exports = { REFERRAL_LEVELS, RATE_BY_LEVEL, distributeDepositCommissions };
