#!/bin/sh

echo "Waiting for Postgres..."
while ! nc -z postgres 5432; do sleep 1; done
echo "Postgres is ready!"

echo "Waiting for Redis..."
while ! nc -z redis 6379; do sleep 1; done
echo "Redis is ready!"

echo "Starting app..."
exec node src/index.js
