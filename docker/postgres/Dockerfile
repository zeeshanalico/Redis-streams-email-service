FROM postgres:15-alpine

COPY ./docker/postgres/init/ /docker-entrypoint-initdb.d/
COPY ./migrations/init.sql /docker-entrypoint-initdb.d/init.sql

RUN chmod +x /docker-entrypoint-initdb.d/*.sh
