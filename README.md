# KOUZ HOUS

Plateforme d'investissement en **FCFA** avec paiement **Mobile Money** (Togo, Bénin, Côte d'Ivoire, Cameroun, Burkina Faso, Mali).

## Stack technique

- **Backend** : Node.js + Express
- **Base de données** : PostgreSQL (Neon)
- **Sessions** : `express-session`
- **Mots de passe** : hashés avec `bcryptjs`
- **Frontend** : HTML / CSS / JavaScript (pages statiques + animations)

## Structure du projet

```
he/
├── assets/
│   └── images/                # Images du catalogue (casque, motos, vélo, etc.)
├── public/                    # Frontend servi par Express
│   ├── css/style.css          # Styles + animations (Ken Burns, fade, etc.)
│   ├── css/dashboard.css      # Composants du tableau de bord
│   ├── css/dashboard-pro.css  # Cockpit pro : sidebar, KPI, graphique, activité
│   ├── js/
│   │   ├── common.js          # Helpers partagés (pays, slideshow, mot de passe)
│   │   ├── register.js        # Logique du formulaire d'inscription
│   │   ├── login.js           # Logique du formulaire de connexion
│   │   └── dashboard.js       # Tableau de bord (après connexion)
│   ├── index.html             # Page d'accueil
│   ├── register.html          # Page d'inscription
│   ├── login.html             # Page de connexion
│   └── dashboard.html         # Tableau de bord
├── src/
│   ├── config.js              # Variables d'environnement
│   ├── db.js                  # Connexion PostgreSQL + création du schéma
│   ├── countries.js           # Liste des 6 pays pris en charge
│   ├── routes/auth.js         # Endpoints d'authentification
│   └── server.js              # Point d'entrée Express
├── .env                       # Configuration (NE PAS COMMITER)
├── .env.example               # Modèle de configuration
├── package.json
└── README.md
```

## Installation

```bash
npm install
```

## Configuration

Créez un fichier `.env` à la racine (copiez `.env.example`) :

```env
DATABASE_URL=postgres://USER:PASSWORD@HOST/DB_NAME
SESSION_SECRET=une-longue-chaine-aleatoire
PORT=3000
ADMIN_PASSWORD=mot-de-passe-admin

# --- SasPay (dépôts Mobile Money) ---
SASPAY_SECRET_KEY=sk_test_xxxxxxxxxxxxxxxx
SASPAY_BASE_URL=https://sandbox-api.saspay.me/api/v1
APP_BASE_URL=http://localhost:3000
```

> Sans `SASPAY_SECRET_KEY`, la page `/depot` reste accessible en consultation
> mais les paiements sont désactivés (message explicite).

## Lancement

```bash
# Production
npm start

# Développement (redémarrage automatique)
npm run dev
```

Le serveur démarre sur `http://localhost:3000`.

## Pages

| URL            | Description                         |
|----------------|-------------------------------------|
| `/`            | Accueil (landing)                   |
| `/register`    | Inscription                         |
| `/login`       | Connexion                           |
| `/dashboard`   | Tableau de bord (session requise)   |
| `/depot`       | Dépôt Mobile Money via SasPay       |

## API d'authentification

### `POST /api/auth/register`

```json
{
  "country": "Togo",
  "phone": "90123456",
  "password": "secret123",
  "confirmPassword": "secret123",
  "invitationCode": "KH-2024",
  "termsAccepted": true
}
```

### `POST /api/auth/login`

```json
{
  "country": "Togo",
  "phone": "90123456",
  "password": "secret123",
  "rememberMe": true
}
```

### `GET /api/auth/me`
Renvoie l'utilisateur connecté (ou `401` si non authentifié).

### `POST /api/auth/logout`
Déconnecte l'utilisateur.

## Dépôts Mobile Money (SasPay)

La page `/depot` initie un paiement **softpay** SasPay puis suit son statut.

| Endpoint | Description |
|---|---|
| `GET /api/wallet/deposit/networks` | Pays, opérateurs officiels, devise, minimum/maximum |
| `GET /api/wallet/deposit/quote` | Estime les frais opérateur (`amount`, `country`, `network`) |
| `POST /api/wallet/deposit` | Initie le paiement (`amount`, `country`, `network`, `phone`, `name?`, `email?`, `otp?`, `reference?`) |
| `GET /api/wallet/deposit/:reference/status` | Vérifie SasPay, crédite le solde une seule fois, renvoie le statut |

Fonctionnement :

1. Une transaction `deposit` locale `pending` est créée avec une référence `DEP…`.
2. Cette référence sert d'`Idempotency-Key` à SasPay (retry sans double paiement).
3. Selon la réponse : `checkout_url` → redirection du client ; `bank_transfer` →
   affichage du compte virtuel ; sinon push USSD + `instructions` + polling.
4. Le statut final (`SUCCESS`, `FAILED`, `CANCELLED`…) est synchronisé via
   `GET /payments/{id}/verify/` ; le solde `depot` est crédité atomiquement,
   une seule fois (verrou de ligne + contrôle de statut).
5. `return_url` renvoie le client sur `/depot?ref=…` après une page hébergée.

Frais : par défaut, SasPay est appelé en mode `DEDUCTED` : le client paie
exactement le montant saisi (ex. 5 000 FCFA) et SasPay déduit ses frais du net
marchand (ex. 4,1 %, soit 205 FCFA au Togo). KOUZ HOUS crédite le montant demandé
et prend donc les frais à sa charge. La page `/depot` affiche « Frais offerts »
et le total exact via `GET /api/wallet/deposit/quote`.
Pour refacturer les frais au client, définir `SASPAY_FEE_CHARGE_MODE=ADD_ON`
(le total débité devient montant + frais).

Notes :

- Réseaux officiels par pays : TG `togocel`/`moov_tg`, BJ `mtn_bj`/`moov_bj`/`celtiis_bj`,
  CI `orange_ci`/`mtn_ci`/`moov_ci`/`wave_ci`, CM `mtn_cm`/`orange_cm`,
  BF `orange_bf`/`moov_bf`, ML `orange_ml`/`moov_ml`/`mobi_cash_ml`.
- Orange Money **CI** et **BF** exigent un code USSD de prépaiement (`otp`).
- Devise : `XOF` (Cameroun : `XAF`).
- En production, renseigner une `APP_BASE_URL` publique (HTTPS) pour le retour
  des paiements hébergés.
- Les dépôts SasPay sont **traités automatiquement** : l'approbation/rejet manuel
  dans l'espace admin est bloqué pour ces transactions.

## Base de données

La table `users` est créée automatiquement au démarrage :

```sql
CREATE TABLE users (
  id              SERIAL PRIMARY KEY,
  country         VARCHAR(60)  NOT NULL,
  phone           VARCHAR(30)  NOT NULL,
  password_hash   TEXT         NOT NULL,
  invitation_code VARCHAR(60)  NOT NULL,
  created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
  UNIQUE (country, phone)
);
```

## Remarques

- Les mots de passe sont **hashés** (bcrypt) — jamais stockés en clair.
- `Se souvenir de moi` prolonge la session à 30 jours (sinon, session navigateur).
- Le store de session est en mémoire pour le développement ; pour la production, utiliser un store persistant (`connect-pg-simple`, Redis, etc.).
- Passer `cookie.secure = true` dans `src/server.js` une fois le site servi en HTTPS.
