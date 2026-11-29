FROM node:24-slim

WORKDIR /app

COPY package.json ./
COPY server/package*.json ./server/
COPY web/package*.json ./web/

RUN npm --prefix server install --omit=dev && npm --prefix web install

COPY server ./server
COPY web ./web

RUN npm --prefix server install typescript @types/express @types/ws @types/cors @types/node && \
    npm --prefix server run build && \
    npm --prefix web run build && \
    mkdir -p /data

ENV NODE_ENV=production
EXPOSE 4000

ENTRYPOINT ["node", "/app/server/dist/cli.js"]
CMD ["--port", "4000", "--db", "/data/hookreplay.db"]
