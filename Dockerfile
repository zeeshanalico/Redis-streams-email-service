FROM node:18-alpine

WORKDIR /usr/src/app

COPY package.json package-lock.json* ./

RUN npm install --production --no-audit --no-fund

COPY src ./src
COPY migrations ./migrations
COPY .env ./
COPY entrypoint.sh /usr/local/bin/

RUN chmod +x /usr/local/bin/entrypoint.sh && apk add --no-cache netcat-openbsd

EXPOSE 3000

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
