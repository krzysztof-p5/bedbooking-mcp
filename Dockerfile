# Obraz zdalnego serwera (`bedbooking-mcp serve`), docs/DEPLOY.md.
# Budowanie: docker build -t bedbooking-mcp .

FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    # W kontenerze nasłuch na wszystkich interfejsach; port publikuj tylko na 127.0.0.1 hosta.
    BEDBOOKING_HTTP_HOST=0.0.0.0 \
    BEDBOOKING_HTTP_PORT=8787
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY docs/api/operation-policy.json ./docs/api/operation-policy.json
# Użytkownik bez uprawnień roota z obrazu node (uid 1000).
USER node
EXPOSE 8787
ENTRYPOINT ["node", "dist/cli.js"]
CMD ["serve"]
