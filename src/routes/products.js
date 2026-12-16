const express = require('express');
const crypto = require('crypto');
const { pool } = require('../db');

const router = express.Router();

// Catalogue des produits (offres d'investissement KOUZ HOUS).
// Revenu total = revenu quotidien × durée (100 jours) pour chaque offre VIP.
const PRODUCTS = [
  { id: 1, name: 'VIP1', price: 3000, dailyRevenue: 600, totalRevenue: 60000, durationDays: 100, image: '/images/moto1.jpg' },
  { id: 2, name: 'VIP2', price: 8000, dailyRevenue: 2000, totalRevenue: 200000, durationDays: 100, image: '/images/velo.jpg' },
  { id: 3, name: 'VIP3', price: 20000, dailyRevenue: 5400, totalRevenue: 540000, durationDays: 100, image: '/images/casque.jpg' },
  { id: 4, name: 'VIP4', price: 40000, dailyRevenue: 12000, totalRevenue: 1200000, durationDays: 100, image: '/images/rol.jpg' },
  { id: 5, name: 'VIP5', price: 80000, dailyRevenue: 26000, totalRevenue: 2600000, durationDays: 100, image: '/images/pous.jpg' },
  { id: 6, name: 'VIP6', price: 150000, dailyRevenue: 53000, totalRevenue: 5300000, durationDays: 100, image: '/images/vent.jpg' },
  { id: 7, name: 'VIP7', price: 300000, dailyRevenue: 120000, totalRevenue: 12000000, durationDays: 100, image: '/images/moto3.jpg' },
  { id: 8, name: 'VIP8', price: 600000, dailyRevenue: 260000, totalRevenue: 26000000, durationDays: 100, image: '/images/moto4.jpg' },
];

// Catalogue public (aucune authentification requise).
router.get('/', (req, res) => {
  res.json({ products: PRODUCTS });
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