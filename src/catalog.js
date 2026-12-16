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

module.exports = { PRODUCTS };
