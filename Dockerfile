# Stage 1: Build native dependencies (better-sqlite3)
FROM node:22-trixie-slim AS build
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm ci --omit=dev

# Stage 2: Clean runtime (no compilers)
FROM node:22-trixie-slim
WORKDIR /app

COPY --from=build /app/node_modules ./node_modules
COPY package.json server.js db.js events.js registry-client.js analytics-consumer.js analytics-api.js oauth.js ./
COPY scripts ./scripts
RUN mkdir -p /app/data

EXPOSE 8081

CMD ["node", "server.js"]