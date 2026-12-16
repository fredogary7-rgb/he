// Charge les variables d'environnement depuis le fichier .env
require('dotenv').config();

module.exports = {
  PORT: process.env.PORT || 3000,
  DATABASE_URL: process.env.DATABASE_URL,
  SESSION_SECRET: process.env.SESSION_SECRET || 'kouz-hous-dev-secret-change-me',
  // Durée de vie du cookie "Se souvenir de moi" : 30 jours
  REMEMBER_ME_MAX_AGE: 30 * 24 * 60 * 60 * 1000,
  // Mot de passe de l'espace administrateur (à changer en production)
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || 'kouz-admin-2024',
  // --- SasPay (paiements Mobile Money) ---
  // Sandbox par défaut ; en production : https://api.saspay.me/api/v1
  SASPAY_BASE_URL: (process.env.SASPAY_BASE_URL || 'https://sandbox-api.saspay.me/api/v1').replace(/\/$/, ''),
  SASPAY_SECRET_KEY: process.env.SASPAY_SECRET_KEY || '',
  // ADD_ON = frais ajoutés au client ; DEDUCTED = frais pris en charge par le marchand.
  SASPAY_FEE_CHARGE_MODE:
    String(process.env.SASPAY_FEE_CHARGE_MODE || 'DEDUCTED').toUpperCase() === 'ADD_ON'
      ? 'ADD_ON'
      : 'DEDUCTED',
  // URL publique du site (utilisée pour le return_url des paiements hébergés)
  APP_BASE_URL: (process.env.APP_BASE_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, ''),
};
