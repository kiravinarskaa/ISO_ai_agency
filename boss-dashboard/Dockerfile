FROM node:22-bookworm-slim

WORKDIR /app/boss-dashboard

COPY boss-dashboard/package.json ./
RUN npm install --omit=dev

COPY boss-dashboard/ ./

ENV NODE_ENV=production
EXPOSE 3000
CMD ["node", "server.mjs"]
