FROM node:24-slim

WORKDIR /app

COPY package.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/

RUN npm run install:all

COPY . .

RUN npm run build

ENV NODE_ENV=production
ENV PORT=3080
ENV HOST=0.0.0.0
ENV DATA_DIR=/app/data

EXPOSE 3080

VOLUME ["/app/data"]

CMD ["node", "apps/server/src/index.ts"]
