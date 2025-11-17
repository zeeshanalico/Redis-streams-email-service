#!/bin/bash

DB_NAME="emails_db"

echo "Creating database if not exists..."

psql --username $POSTGRES_USER <<-EOSQL
  SELECT 'CREATE DATABASE emails_db' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'emails_db')\gexec
EOSQL

echo "Database setup complete!"
