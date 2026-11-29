FROM node:20-alpine

WORKDIR /app

# Backend lives in /backend in the repo
COPY backend/package.json ./
RUN npm install --omit=dev

COPY backend/src ./src

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

CMD ["node", "src/index.js"]
