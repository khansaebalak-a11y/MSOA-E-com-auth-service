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

## LAB9 - Problem 1 : Horizontal Pod Autoscaling

### Configuration

- Microservice : Auth
- Image Docker : khansae123/auth-service:2.0
- Base de données : PostgreSQL
- Nombre initial de replicas : 3
- CPU request : 200m
- CPU limit : 500m
- Target CPU utilization : 70%
- Minimum replicas : 1
- Maximum replicas : 6
- Scale Up stabilization : 0 seconde
- Scale Down stabilization : 60 secondes

### Choix de la stratégie

Le HPA est choisi pour adapter automatiquement le nombre
de Pods aux variations de charge du microservice Auth.

### Résultats théoriques

| Scénario | CPU moyen | Utilisation CPU | Replicas souhaités |
|---|---|---|---|
| Normal | 40m | 20% | 1 |
| Flash Sale | 180m | 90% | 4 |

### Modifications réalisées

- Ajout de la route /health.
- Ajout d'un endpoint interne de simulation CPU.
- Configuration de la readiness probe.
- Déploiement de la version Auth 2.0 avec PostgreSQL.
- Configuration du HPA.
- Création du fichier kubernetes/loadgen.yaml.

### Résultats expérimentaux

| Scénario | Théorique | Observé |
|---|---|---|
| CPU normal, 3 Pods | 20% | 25,5% à 3 req/s |
| Nombre de Pods en charge normale | 1 | 2 initialement, puis 1 après calibration |
| CPU normal après calibration, 1 Pod | 60% | 51-61% |
| CPU Flash Sale, 3 Pods | 90% | 90% après calibration |
| Nombre de Pods Flash Sale | 4 | 4 |
| CPU après Scale Up | 67,5% | 63-71% |
| Retour à la charge normale | 1 Pod | 1 Pod |

### Calibration

La charge normale a été ajustée de 3 à 2,5 requêtes
par seconde.

La charge Flash Sale a été ajustée de 13 à 12 requêtes
par seconde.

Les différences entre les résultats théoriques et
expérimentaux sont liées aux surcoûts du serveur HTTP,
à la répartition des requêtes et aux variations des
métriques Kubernetes.

### Commandes de surveillance

    kubectl top pods -l app=auth
    kubectl get hpa auth-hpa -w
    kubectl describe hpa auth-hpa
    kubectl logs deployment/auth-loadgen --tail=5

### Nettoyage après les tests

    kubectl delete -f kubernetes/loadgen.yaml
    kubectl set env deployment/auth-deployment LOAD_TEST_ENABLED=false

L'endpoint de simulation doit être activé uniquement
dans un environnement local de test isolé.

### Limites

Un passage temporaire à 5 Pods a été observé avant
le retour progressif à un seul Pod.

Le registre de services était indisponible pendant
les tests, sans bloquer l'expérience HPA.

La signature JWT repose sur RS256 avec des clés RSA
de 2048 bits. Seul Auth possède la clé privée.

Le nombre de réplicas est automatiquement géré par
le HPA : minimum 1, maximum 6 et cible CPU de 70 %.

### Conclusion

Les expérimentations démontrent que le HPA adapte
automatiquement le nombre de Pods du microservice Auth
aux variations de charge, avec un Scale Up de 3 à 4 Pods
et un Scale Down final vers un seul Pod.
## LAB9 - Problem 2 : JWT Security RS256

- Algorithme : RS256 avec RSA 2048 bits.
- Issuer : auth-service.
- Audience : 7 services cibles.
- Expiration : 1 heure.
- Clock tolerance : 30 secondes.
- Roles : CUSTOMER et ADMIN.
- Namespace Kubernetes : msoa-labs.
- Image Docker : khansae123/auth-service:3.0.

### Key Management

- La cle privee est stockee dans le Secret jwt-private-key.
- La cle publique est stockee dans le ConfigMap jwt-public-key.
- Les cles ne sont pas integrees dans Git ni dans Docker.

### Resultats des tests locaux

| Test | HTTP | Resultat |
|---|---|---|
| No token | 401 | PASS |
| Bad signature | 401 | PASS |
| Expired token | 401 | PASS |
| Wrong audience | 401 | PASS |
| Valid CUSTOMER | 200 | PASS |
| Insufficient permissions | 403 | PASS |
| Valid ADMIN | 200 | PASS |
| Logout | 200 | PASS |
| Revoked token | 401 | PASS |

### Kubernetes

Le service Auth 3.0 a ete deploye avec succes.
Trois Pods ont demarre avec les cles RSA.
Le login via port-forward retourne HTTP 200.
La signature RS256 est valide.

Le HPA est disponible dans le namespace msoa-labs.

Les tests collectifs via API Gateway restent a effectuer.
## LAB9 - Problem 3: Mutual TLS (mTLS)

### Communications internes

- Gateway vers Auth : authentification et transmission des JWT.
  Protection TLS/mTLS prevue dans une phase ulterieure.
- Auth vers Kafka : publication des evenements utilisateurs.
- Auth vers PostgreSQL : stockage des utilisateurs.
- Communications mTLS selectionnees par l'equipe :
  Payments vers Orders et Shipping vers Orders.

### Autorite de certification

Le service Auth est responsable de la CA commune
msoa-team-ca.

Configuration :
- RSA 2048 bits.
- Validite des certificats : 365 jours.
- CN : nom du microservice.
- SAN : noms DNS Kubernetes.
- Extended Key Usage : serverAuth et clientAuth.
- Namespace : msoa-labs.

### Fichiers

- mtls/make-certs.sh : generation des certificats.
- mtls/create-secrets.ps1 : creation des Secrets Kubernetes.

### Resultats obtenus

- Six certificats valides signes par la CA commune.
- Dix-huit fichiers de certification generes.
- Certificat Payments : verification OK.
- Certificat non approuve : verification rejetee.
- Sept Secrets Kubernetes mTLS crees.

Les tests de connexion mTLS et des permissions entre
Payments, Shipping et Orders sont a valider collectivement.

### Corrections JWT et HPA

- Reponses HTTP 401 et 403 standardisees.
- Header WWW-Authenticate: Bearer pour les erreurs JWT 401.
- Ajout du deuxieme client otherCustomer.
- Six tokens de test, valides une heure pour les tokens valides.
- Neuf tests JWT locaux reussis.
- Gestion des replicas confiee au HPA : 1 a 6 Pods.
- Les identifiants TEST_CUSTOMER_ID, TEST_OTHER_CUSTOMER_ID
  et TEST_ADMIN_ID correspondent aux comptes de test locaux.

### Version Docker

khansae123/auth-service:3.1

Deploiement Kubernetes valide :
- Pod Running 1/1.
- Health Check UP.
- HPA operationnel.
- Aucune cle privee incluse aux emplacements controles
  dans l'image Docker.

Le registre reste indisponible pendant les tests directs.

Les cles privees, les certificats generes et les tokens
de test sont exclus du depot GitHub.
## LAB9 Problem 4 - OAuth 2.0

### Authorization Server

Le service Auth implemente OAuth 2.0 Client Credentials.

- Endpoint : POST /api/auth/oauth/token
- Authentification : HTTP Basic
- Signature : RS256
- Duree des tokens partenaires : 900 secondes
- token_use : client pour les partenaires
- token_use : user pour les utilisateurs
- Secrets clients stockes avec bcrypt dans PostgreSQL
- Table : oauth_clients

### Clients et scopes

- accounting-client : payments:read
- inventory-system : inventory:read inventory:write
- supplier-a : catalog:create catalog:update
- supplier-b : catalog:create catalog:update
- partner-noscope : aucun scope

### Tests

- Tests unitaires : 7/7 PASS
- Tests fonctionnels T1-T9 : 9/9 PASS
- Verification de la signature RS256
- Verification des scopes et des audiences
- Rejet des identifiants invalides
- Rejet des tokens partenaires sur les routes utilisateur
- Login utilisateur conserve avec une validite de 3600 secondes

### Deploiement

Image Docker : khansae123/auth-service:3.2
Namespace : msoa-labs

Les cinq clients OAuth ont ete enregistres dans PostgreSQL.

Les secrets clients ne sont jamais publies sur GitHub.

Les tests d'integration avec Gateway et les microservices
partenaires restent a effectuer collectivement.