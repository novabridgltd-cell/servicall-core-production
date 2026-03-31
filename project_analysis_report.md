# Rapport d'analyse du projet ServiceCall v5

## 1. Vue d'ensemble du projet

Le projet `servicall-v2` (version 2.0.0) est une plateforme SaaS (Software as a Service) dédiée à la gestion d'appels et aux services professionnels. Il s'agit d'une application full-stack moderne, utilisant TypeScript pour l'ensemble de son développement, tant côté client que côté serveur. Le projet intègre des fonctionnalités avancées telles que la gestion de la relation client (CRM), l'intelligence artificielle (IA) pour l'analyse vocale et le coaching en temps réel, la gestion des campagnes, la facturation, et l'intégration avec des services tiers comme Twilio et Stripe.

## 2. Technologies Utilisées

Le projet s'appuie sur un ensemble robuste de technologies, comme en témoignent les dépendances listées dans le fichier `package.json` et la configuration TypeScript (`tsconfig.json`).

### 2.1. Côté Serveur (Backend)

*   **Langage**: TypeScript
*   **Framework Web**: Express.js pour la gestion des routes et des middlewares.
*   **API**: tRPC pour la création d'API end-to-end typesafe, facilitant la communication entre le frontend et le backend.
*   **Base de données**: Drizzle ORM avec PostgreSQL (`pg`, `postgres`, `@neondatabase/serverless`) pour la gestion des données relationnelles. Des scripts de migration (`drizzle-kit generate`, `drizzle-kit push`, `db:migrate`) sont en place.
*   **Cache/Message Broker**: Redis (`ioredis`) est utilisé pour le cache et potentiellement pour les files d'attente de tâches.
*   **Files d'attente de tâches**: BullMQ (`bullmq`) pour la gestion des tâches asynchrones et des workers.
*   **Authentification**: Passport.js (`passport`, `passport-jwt`, `passport-local`), JWT (`jsonwebtoken`, `jose`), et Argon2/Bcrypt (`argon2`, `bcrypt`, `bcryptjs`) pour le hachage des mots de passe.
*   **Stockage**: AWS S3 (`@aws-sdk/client-s3`, `multer-s3`) et Google Cloud Storage (`@google-cloud/storage`) pour le stockage de fichiers.
*   **Services Tiers**: Twilio (`twilio`) pour la téléphonie et les WebSockets vocaux en temps réel, Stripe (`stripe`, `@stripe/react-stripe-js`) pour la gestion des paiements, OpenAI (`openai`) et Deepgram (`@deepgram/sdk`) pour les fonctionnalités d'IA et de transcription vocale.
*   **Logging et Monitoring**: Pino (`pino`, `pino-http`, `pino-pretty`) et Winston (`winston`, `winston-daily-rotate-file`) pour la journalisation, Sentry (`@sentry/node`, `@sentry/profiling-node`) pour le suivi des erreurs et des performances, et `prom-client` pour les métriques Prometheus.
*   **Sécurité**: Helmet (`helmet`) pour la sécurisation des en-têtes HTTP, `express-rate-limit` et `rate-limit-redis` pour la limitation de débit, `csrf-csrf` pour la protection CSRF.

### 2.2. Côté Client (Frontend)

*   **Langage**: TypeScript
*   **Framework UI**: React (`react`, `react-dom`) avec Vite pour le bundling rapide.
*   **Styling**: Tailwind CSS (`tailwindcss`, `@tailwindcss/vite`) pour un développement rapide de l'interface utilisateur.
*   **Composants UI**: Radix UI (`@radix-ui/react-*`) et Ant Design (`antd`) pour des composants UI accessibles et réutilisables.
*   **Gestion d'état/Données**: TanStack Query (`@tanstack/react-query`) pour la gestion des données asynchrones, Zustand (`zustand`) pour la gestion d'état locale.
*   **Internationalisation**: i18next (`i18next`, `react-i18next`) pour la gestion multilingue.
*   **Formulaires**: React Hook Form (`react-hook-form`) avec Zod (`zod`, `drizzle-zod`) pour la validation des formulaires.
*   **Graphiques**: Chart.js (`chart.js`, `react-chartjs-2`) et Recharts (`recharts`) pour la visualisation de données.
*   **Drag and Drop**: Dnd Kit (`@dnd-kit/core`, `@dnd-kit/sortable`) pour les fonctionnalités de glisser-déposer.

### 2.3. Outils de Développement

*   **Gestionnaire de paquets**: pnpm
*   **Transpilation/Bundling**: TypeScript (`typescript`), Vite (`vite`), esbuild (`esbuild`).
*   **Tests**: Vitest (`vitest`) pour les tests unitaires et d'intégration, Playwright (`@playwright/test`) pour les tests end-to-end.
*   **Linting/Formatage**: ESLint (`eslint`), Prettier (`prettier`), Husky (`husky`), lint-staged (`lint-staged`).
*   **Déploiement**: PM2 (`pm2`) pour la gestion des processus en production, Docker (`docker build`, `docker-compose`) pour la conteneurisation.

## 3. Architecture et Structure du Projet

Le projet suit une architecture client-serveur avec une séparation claire des responsabilités.

*   **`/client`**: Contient le code source du frontend React, y compris les composants, les pages, les hooks, les utilitaires, et les configurations de style.
*   **`/server`**: Contient le code source du backend Express.js/tRPC. Il est organisé en plusieurs sous-répertoires:
    *   `_core`: Fichiers de configuration de base, variables d'environnement, contexte tRPC.
    *   `api`: Routes Express spécifiques (ex: Twilio webhooks, agent switch, WhatsApp).
    *   `config`: Configuration de l'environnement.
    *   `core`: Gestion des erreurs, logger.
    *   `infrastructure`: Observabilité, configuration Redis.
    *   `middleware`: Middlewares Express (rate limiting, error handling).
    *   `routers`: Définitions des routes tRPC pour les différentes fonctionnalités (authentification, facturation, appels, IA, etc.).
    *   `services`: Logique métier et intégrations avec des services externes (DB, cache, IA, Twilio, Stripe, etc.). C'est un répertoire très dense qui contient le cœur de la logique métier.
    *   `shared`: Types et utilitaires partagés entre le client et le serveur.
    *   `tests`: Tests backend.
    *   `validation`: Schémas de validation (probablement avec Zod).
    *   `webhooks`: Gestion des webhooks.
    *   `workers`: Définition et gestion des workers BullMQ.
    *   `workflow-engine`: Moteur de workflow avec des actions spécifiques (AI, CRM, dialogue, etc.).
*   **`/drizzle`**: Contient les schémas de base de données et les migrations générées par Drizzle Kit.
*   **`/shared`**: Contient des ressources partagées entre le client et le serveur, comme des types et des validateurs.

## 4. Fonctionnalités Clés et Modules

L'examen des répertoires `server/services` et `server/routers` révèle une richesse fonctionnelle significative:

*   **Gestion des Appels**: Intégration Twilio pour les appels entrants/sortants, pipelines vocaux en temps réel (`RealtimeVoicePipeline`), enregistrement des appels, routage intelligent (`smartTransferService`).
*   **Intelligence Artificielle**: Services d'IA pour l'analyse vocale (`aiScoring.service.ts`, `intentClassifier.ts`), le coaching en temps réel (`coachService.ts`, `RealtimeAgentCoachingService`), la gestion de la mémoire IA (`aiMemoryService.ts`), la transparence de l'IA (`aiTransparencyService.ts`), et la génération de prompts (`PromptTemplateService`). Un moteur de workflow (`workflow-engine`) intègre des actions IA.
*   **CRM et Gestion des Prospects**: Services pour la gestion des contacts (`contactRouter.ts`), des prospects (`prospectRouter.ts`), l'extraction de leads (`leadExtractionRouter.ts`), et le scoring de leads (`leadScoringRouter.ts`).
*   **Facturation et Paiements**: Intégration Stripe (`stripeConnectService.ts`, `billingService.ts`, `invoiceRouter.ts`, `paymentRouter.ts`), gestion des abonnements.
*   **Rapports et Statistiques**: Services de reporting (`reportRouter.ts`, `weeklyReportService.ts`), métriques (`metricsService.ts`), et calcul du ROI (`roiRouter.ts`).
*   **Authentification et Sécurité**: Gestion des utilisateurs (`userRouter.ts`), authentification à deux facteurs (`twoFactorService.ts`), gestion des rôles et permissions, audit de sécurité (`auditService.ts`, `securityService.ts`).
*   **Campagnes**: Gestion des campagnes d'appels ou de communication (`campaignService.ts`).
*   **Planification**: Gestion des rendez-vous (`appointmentRouter.ts`, `appointmentReminderRouter.ts`).
*   **Internationalisation**: Support multilingue (`client/src/locales`).

## 5. Workflow de Développement et Déploiement

Les scripts `pnpm` définis dans `package.json` indiquent un workflow de développement et de déploiement bien structuré:

*   **Développement**: `dev`, `dev:server`, `dev:client`, `dev:full` pour lancer le frontend et le backend en mode développement avec hot-reloading.
*   **Build**: `build`, `build:server`, `build:client` pour compiler l'application pour la production.
*   **Base de données**: `db:generate`, `db:migrate`, `db:push`, `db:seed` pour la gestion des schémas et des données de la base de données.
*   **Tests**: `test`, `test:coverage`, `test:e2e`, `test:watch` pour exécuter les tests unitaires, d'intégration et end-to-end.
*   **Qualité de code**: `lint`, `lint:fix`, `format`, `format:check`, `typecheck` pour assurer la qualité du code et le respect des standards.
*   **Déploiement**: `deploy:staging`, `deploy:prod` pour le déploiement sur des environnements de staging et de production, utilisant PM2. Des scripts Docker sont également présents (`docker:build`, `docker:up`, `docker:down`).

## 6. Conclusion

Le projet ServiceCall v5 est une application complexe et riche en fonctionnalités, conçue pour gérer des opérations de centre d'appels et des services professionnels avec une forte intégration d'IA. L'utilisation de TypeScript, d'une architecture modulaire avec tRPC, Express, React, et Drizzle ORM, ainsi que l'intégration de services cloud majeurs (AWS, Google Cloud, Twilio, Stripe, OpenAI), en font une solution moderne et performante. Le workflow de développement est bien défini, avec des outils pour la qualité du code, les tests et le déploiement continu.
