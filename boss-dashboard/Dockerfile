FROM node:22-bookworm-slim

WORKDIR /app/boss-dashboard

COPY boss-dashboard/package.json boss-dashboard/package-lock.json ./
RUN npm ci --omit=dev

COPY boss-dashboard/ ./

ENV NODE_ENV=production
EXPOSE 3000
CMD ["node", "server.mjs"]
{
  "name": "iso27001-boss-dashboard",
  "private": true,
  "type": "module",
  "engines": {
    "node": ">=20"
  },
  "scripts": {
    "start": "node server.mjs",
    "test": "node --test"
  },
  "dependencies": {
    "googleapis": "^178.1.1"
  }
}
