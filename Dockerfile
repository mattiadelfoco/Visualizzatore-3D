FROM node:22-slim AS costruzione
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
ENV NODE_ENV=production DATI=/dati PORTA=3000 TZ=Europe/Zurich
WORKDIR /app
COPY --from=costruzione /app/package.json ./
COPY --from=costruzione /app/node_modules ./node_modules
COPY --from=costruzione /app/dist ./dist
RUN mkdir /dati && chown node:node /dati
USER node
VOLUME /dati
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s CMD ["node", "-e", "fetch('http://localhost:3000/salute').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "--disable-warning=ExperimentalWarning", "dist/server.mjs"]
