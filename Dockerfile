# The SapiTank server and site in one image. The database lives on the /data volume.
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
VOLUME /data
EXPOSE 8787
CMD ["node", "--disable-warning=ExperimentalWarning", "main.mjs"]
