# Deploying Preveto

For an Ubuntu server with Docker and Caddy. Nothing here touches other services.

## Before you start
- DNS: an A record for `preveto.ajkadri.dev` pointing at the server.
- Check the port is free: `ss -ltn | grep 8787` should print nothing. If it is taken, set `HOST_PORT` and change the port in `preveto.caddy`.
- **Stop the copy running on your own machine first.** Two running copies would write two separate flag histories to Solana.

## 1. Code and settings (on the server)
    git clone -b m3-backend https://github.com/AjKadri/preveto.git && cd preveto   # drop -b once merged
    cp .env.example .env && chmod 600 .env
Edit `.env`: set `COINGECKO_API_KEY`, and `SOLANA_KEYPAIR_PATH=data/anchor-wallet.json`.

## 2. Data (from your own machine, in the project folder)
Carries the flag history, anchor records and verdict signing key over, so earlier catches and signatures stay valid. Stop any copy running on your machine first.

    ssh USER@SERVER 'mkdir -p preveto/data && chmod 700 preveto/data'
    scp -p data/flags.jsonl data/anchors.jsonl data/verdict-key.pem USER@SERVER:preveto/data/
    scp -p data/anchor-wallet.json USER@SERVER:preveto/data/

The last two files are private keys: copy them over SSH only, and never paste them anywhere.

Then on the server. Check the history arrived before handing the folder to the container, which runs as user id 1000:

    wc -l data/flags.jsonl data/anchors.jsonl
    chmod 600 data/anchor-wallet.json data/verdict-key.pem
    sudo chown -R 1000:1000 data && sudo chmod 700 data

## 3. Run
    docker compose -f deploy/docker-compose.yml up -d --build
    curl -s http://127.0.0.1:8787/health
    curl -s 'http://127.0.0.1:8787/api/feed?limit=3'      # earlier catches must be listed
    docker compose -f deploy/docker-compose.yml exec preveto node scripts/verify-anchors.ts

## 4. Caddy
Find where the main Caddyfile imports per-project files from, copy the site file there, then validate and reload:

    grep import /etc/caddy/Caddyfile
    sudo cp deploy/preveto.caddy <that folder>/
    sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy
    curl -s https://preveto.ajkadri.dev/health

## Operating it
- Logs: `docker compose -f deploy/docker-compose.yml logs -f --tail 100`
- Update: `git pull && docker compose -f deploy/docker-compose.yml up -d --build`
- Verify the Solana history: `docker compose -f deploy/docker-compose.yml exec preveto node scripts/verify-anchors.ts`
- Uptime alert: point any monitor at `https://preveto.ajkadri.dev/health`.
- Back up `data/` now and then. Losing it loses the flag history and changes the signing key.
