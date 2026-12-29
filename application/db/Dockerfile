FROM node:22-alpine

WORKDIR /app

COPY package.json package-lock.json tsconfig.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund

COPY seed.ts ./
RUN npm run build

USER node
CMD ["node", "dist/seed.js"]
