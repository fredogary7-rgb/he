const express = require('express');
const crypto = require('crypto');
const { pool } = require('../db');
const { PRODUCTS } = require('../catalog');

const router = express.Router();

// Catalogue public : tous les produits restent visibles, avec leur disponibilité.
router.get('/', async (req, res) => {
  try {
    const states = await pool.query(
      'SELECT product_id, is_active FROM product_settings'
    );
    const byId = new Map(states.rows.map((r) => [Number(r.product_id), r.is_active]));
    res.json({
      products: PRODUCTS.map((p) => ({
        ...p,
        isActive: byId.has(p.id) ? byId.get(p.id) : true,
      })),
    });
  } catch (err) {
    console.error('[products:list]', err);
    return res.status(500).json({ error: 'Impossible de charger le catalogue.' });
  }
});

// Achat d'un produit : débite le solde "depot" (transaction atomique).
router.post('/:id/buy', async (req, res) => {
  if (!req.session || !req.session.userId) {
    return res.status(401).json({ error: 'Non authentifié.' });
  }
  const userId = req.session.userId;
  const productId = parseInt(req.params.id, 10);
  const product = PRODUCTS.find((p) => p.id === productId);
  if (!product) {
    return res.status(404).json({ error: 'Produit introuvable.' });
  }

  try {
    // Un produit désactivé depuis l'admin ne peut plus être acheté.
    const state = await pool.query(
      'SELECT is_active FROM product_settings WHERE product_id = $1',
      [productId]
    );
    if (state.rowCount && state.rows[0].is_active === false) {
      return res.status(400).json({ error: 'Ce produit est momentanément indisponible.' });
    }

    // Débit atomique : ne réussit que si le solde dépôt est suffisant.
    const debitRes = await pool.query(
      'UPDATE wallets SET depot = depot - $1, updated_at = NOW() WHERE user_id = $2 AND depot >= $1 RETURNING depot',
      [product.price, userId]
    );

    if (debitRes.rowCount === 0) {
      const w = await pool.query('SELECT depot FROM wallets WHERE user_id = $1', [userId]);
      const depot = w.rows.length ? Number(w.rows[0].depot) : 0;
      return res.status(400).json({ error: 'Solde dépôt insuffisant.', depot });
    }

    const reference =
      'ACH' + Date.now().toString() + crypto.randomBytes(2).toString('hex').toUpperCase();
    await pool.query(
      "INSERT INTO transactions (user_id, type, amount, status, reference) VALUES ($1, 'purchase', $2, 'success', $3)",
      [userId, product.price, reference]
    );

    return res.json({
      success: true,
      message: 'Achat confirmé.',
      depot: Number(debitRes.rows[0].depot),
      product: { id: product.id, name: product.name, price: product.price },
      reference,
    });
  } catch (err) {
    console.error('[products:buy]', err);
    return res.status(500).json({ error: 'Erreur serveur.' });
  }
});

module.exports = router;