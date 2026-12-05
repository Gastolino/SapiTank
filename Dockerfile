# The SapiTank server and site in one image. Mount persistent storage at /data: it holds the database.
# (No VOLUME line: Railway refuses to build a Dockerfile that has one.)
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build:site && npm run build:server

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8787 DATABASE_PATH=/data/sapitank.db SITE_DIR=/app/site
COPY --from=build /app/dist/site ./site
COPY --from=build /app/dist/server/main.mjs ./main.mjs
EXPOSE 8787
CMD ["node", "--disable-warning=ExperimentalWarning", "main.mjs"]
