# Auth Service

Microservice d'authentification et de gestion des comptes (port **8081**).

## Technologies

| Élément | Choix |
|---|---|
| Langage | JavaScript |
| Environnement | Node.js |
| Framework web | Express |
| Base de données | SQLite (`auth.db`), propre à ce service |
| Sécurité | bcryptjs (hash des mots de passe), JWT (jsonwebtoken) |
| Configuration | dotenv (fichier `.env`) |
| CORS | cors (autorise le frontend sur http://localhost:5173) |

## Lancement

```bash
npm install
cp .env.example .env     # (Windows : copy .env.example .env) puis renseigner JWT_SECRET
node server.js
```

Le service démarre sur http://localhost:8081.
La base `auth.db` et le compte de démonstration sont créés automatiquement au premier lancement.

## Configuration (.env)

| Variable | Description |
|---|---|
| `PORT` | Port du service (défaut : 8081) |
| `JWT_SECRET` | Secret de signature des tokens (obligatoire, ne jamais le versionner) |

Le fichier `.env` n'est pas versionné. `.env.example` sert de modèle.

## Compte de démonstration

- Email : `demo@msoa.shop`
- Mot de passe : `demo123` (stocké sous forme de hash bcrypt)

## Endpoints

| Méthode | Endpoint | Description |
|---|---|---|
| POST | `/api/auth/register` | Création de compte, retourne `{ user }` (sans token) |
| POST | `/api/auth/login` | Connexion, retourne `{ user, token }` |
| POST | `/api/auth/logout` | Déconnexion (le token est invalidé) |
| GET | `/api/auth/me` | Utilisateur connecté (header `Authorization: Bearer <token>`) |

L'objet `user` contient : `id`, `name`, `email`, `role`.

## Validation du register

- `name` et `email` : nettoyés avec `trim` (l'email est aussi mis en minuscules), puis vérification qu'ils ne sont pas vides.
- `email` : format vérifié (syntaxe).
- `password` : entre 6 et 72 caractères (bcrypt ne lit que les 72 premiers octets).
- Email déjà utilisé : erreur 409.

## Codes d'erreur

| Code | Signification |
|---|---|
| 400 | Données invalides (champ manquant ou vide, email invalide, mot de passe hors limites) |
| 401 | Identifiants incorrects, token absent, invalide ou expiré |
| 404 | Utilisateur introuvable |
| 409 | Email déjà utilisé |

## Base de données

Table `users` (créée automatiquement) :

| Colonne | Description |
|---|---|
| id | Identifiant unique (ex : `user-1`) |
| name | Nom complet |
| email | Adresse email (unique) |
| password_hash | Mot de passe haché (jamais en clair) |
| role | `CUSTOMER` par défaut |
| created_at | Date de création |

## Comment ça marche

1. **Inscription** : validation des champs, hash du mot de passe avec bcrypt, enregistrement dans `auth.db`. Aucun token n'est retourné : le frontend fait ensuite un login.
2. **Connexion** : le mot de passe saisi est comparé au hash. Si correct, le service génère un **token JWT** (valable 2 heures) contenant l'id, l'email et le rôle.
3. **Requêtes protégées** : le client envoie le token dans `Authorization: Bearer <token>`. Le service vérifie sa signature et son expiration (`/me`).
4. **Déconnexion** : le token est ajouté à une liste de tokens révoqués (en mémoire).
5. **Sécurité** : même message d'erreur pour un email inconnu ou un mauvais mot de passe, afin de ne pas révéler quels emails existent.

## Communication avec les autres services

Auth ne contacte aucun autre service : il est **fournisseur** (Supplier). Il fournit l'identité (`userId`, `role`) que les autres services utilisent, par exemple Orders pour associer une commande à un utilisateur. Auth est le seul propriétaire de la base `users` : aucun autre service n'y accède directement.

## Tests réalisés

| Scénario | Résultat |
|---|---|
| Login `demo@msoa.shop` / `demo123` | OK : `user` + `token` |
| Register d'un nouvel utilisateur | OK : `user` sans token |
| Register avec nom vide (espaces) | OK : erreur 400 |
| Register avec email invalide | OK : erreur 400 |
| Register avec mot de passe de 80 caractères | OK : erreur 400 |
| Register avec un email existant | OK : erreur 409 |
| Login avec un mauvais mot de passe | OK : erreur 401 |
| `GET /me` avec un token valide | OK : infos de l'utilisateur |
| Inscription puis connexion depuis le frontend React (mode `rest`) | OK |

---

# LAB8 - Data Management in Microservices

**Étudiante :** Khansaa Balakrafas

**Microservice :** Authentification

## Objectifs

- Migrer les données de SQLite vers PostgreSQL 17.
- Conserver les fonctionnalités du microservice Auth.
- Mettre en place la communication événementielle avec Apache Kafka.
- Étudier le Saga Pattern.
- Implémenter CQRS et un Read Model pour les statistiques Auth.

## Technologies

- Node.js / Express
- PostgreSQL 17
- Apache Kafka 3.9.1
- KafkaJS
- Docker
- JWT et bcrypt

## Architecture

Client → Auth Service → PostgreSQL

Auth Service → Kafka (topic users) → Analytics Consumer
→ Read Model PostgreSQL → Analytics REST API

## Configuration

Copier .env.example vers .env.

Configurer les variables PostgreSQL, Kafka et JWT avec
les valeurs de l'environnement local.

Ne jamais publier le fichier .env ni les secrets sur GitHub.

## Démarrage

Installer les dépendances :

    npm ci

Démarrer les conteneurs PostgreSQL et Kafka existants :

    docker start auth-postgres
    docker start auth-kafka

Démarrer le microservice Auth :

    node server.js

Dans un autre terminal, démarrer le Consumer :

    node analytics-consumer.js

Dans un autre terminal, démarrer l'API Analytics :

    node analytics-api.js

Pour une nouvelle installation, créer les conteneurs
PostgreSQL et Kafka, configurer la base auth_db et
le topic users avant de démarrer les services.

## Endpoints REST

| Méthode | Endpoint | Description |
|---------|----------|-------------|
| POST | /api/auth/register | Inscription |
| POST | /api/auth/login | Authentification |
| POST | /api/auth/logout | Déconnexion |
| GET | /api/auth/me | Profil utilisateur |
| GET | /api/analytics/auth | Statistiques Auth |

Auth : http://localhost:8081

Analytics : http://127.0.0.1:8090

## Événements Kafka

Topic : users

- UserRegistered
- UserLoggedIn

Configuration locale : 3 partitions, facteur de réplication 1.

## CQRS

Le Write Model utilise la table users dans PostgreSQL.

Le Read Model utilise les tables :

- analytics.processed_events
- analytics.daily_stats

Le Consumer traite les événements et met à jour les
statistiques de manière persistante et idempotente.

## Résultats validés

- Migration des données SQLite vers PostgreSQL.
- Inscription, connexion, consultation du profil et déconnexion.
- Unicité des adresses email.
- Révocation persistante des tokens JWT.
- Publication et consommation des événements Kafka.
- Agrégation des statistiques et API REST.
- Gestion des événements dupliqués.

## Limites

La validation a été réalisée dans un environnement local.

La Saga Choreography est proposée pour les transactions
distribuées. Son intégration complète nécessite la
collaboration des autres microservices.

Le Read Model actuel couvre les événements Auth.

Le redéploiement de la nouvelle version sur Kubernetes
et la réplication PostgreSQL restent à valider.
## LAB9 - Resilience and Security of Microservices

### Problem 1 - Horizontal Pod Autoscaling

- Installation and configuration of Metrics Server.
- Initial replicas: 3.
- CPU request: 200m.
- Target CPU utilization: 70%.
- Minimum replicas: 1.
- Maximum replicas: 6.
- Simulation of regular traffic and flash sales.
- Validation of automatic scale-up and scale-down.

| Scenario | Expected replicas | Observed replicas |
|---|---|---|
| Regular traffic | 1 | 1 |
| Flash sales | 4 | 4 |
| After traffic stops | 1 | 1 |

### Problem 2 - JWT Authentication and Authorization

- JWT signature using HS256.
- Issuer and audience validation.
- Token expiration and unique token identifiers.
- Role-Based Access Control (RBAC).
- Protected profile and logout endpoints.
- Admin-only endpoint.
- Persistent token revocation using PostgreSQL.

### Security test results

| Test | HTTP status | Result |
|---|---|---|
| Login | 200 | Passed |
| Missing token | 401 | Passed |
| Invalid token | 401 | Passed |
| Valid token | 200 | Passed |
| Expired token | 401 | Passed |
| Insufficient permissions | 403 | Passed |
| Admin access | 200 | Passed |
| Revoked token | 401 | Passed |

All eight local security tests passed.

HPA was tested on the existing Kubernetes Auth deployment.
The new JWT implementation was tested locally using Node.js.

Gateway integration, mTLS and OAuth 2.0 require team coordination.

