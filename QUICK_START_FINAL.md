# ServiceCall v5 - Production Ready (Corrigé)

## Installation Rapide
1. Installer Redis et PostgreSQL
2. Configurer la base de données : `CREATE DATABASE servicall_db;`
3. Appliquer les schémas SQL fournis (`schema_export.sql` et `full-schema-setup.sql`)
4. Lancer l'application : `NODE_ENV=production node dist/index.js`

## Accès Admin
- **Email** : admin@servicall.com
- **Mot de passe** : Admin@Servicall2024!

## Corrections Appliquées
- Ajout des colonnes manquantes (`is_active`, `callback_phone`, etc.) dans la table `users`.
- Initialisation correcte du tenant par défaut et liaison de l'admin.
- Correction des erreurs de connexion tRPC.
