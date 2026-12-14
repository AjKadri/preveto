# Deploying Preveto

For an Ubuntu server with Docker and Caddy. Nothing here touches other services.

## Before you start
- DNS: an A record for `preveto.ajkadri.dev` pointing at the server.
- Pick a free port: `ss -ltnp | grep 18787` should print nothing. If it is taken, choose another and use it in `deploy/.env` and `preveto.caddy`.
- **Stop the copy running on your own machine first.** Two running copies would write two separate flag histories to Solana.

## 1. Code and settings (on the server)
    git clone -b m3-ui https://github.com/AjKadri/preveto.git && cd preveto   # drop -b once merged
    cp .env.example .env && chmod 600 .env
Edit `.env`: set `COINGECKO_API_KEY`, and `SOLANA_KEYPAIR_PATH=data/anchor-wallet.json`.

Then set the host port. Compose reads it only when `--env-file deploy/.env` is passed, so **use that flag on every compose command**:

    echo 'HOST_PORT=18787' > deploy/.env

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
    docker compose --env-file deploy/.env -f deploy/docker-compose.yml up -d --build
    curl -s http://127.0.0.1:18787/health
    curl -s 'http://127.0.0.1:18787/api/feed?limit=3'      # earlier catches must be listed
    docker compose --env-file deploy/.env -f deploy/docker-compose.yml exec preveto node scripts/verify-anchors.ts

## 4. Caddy
Copy the site file next to the main Caddyfile, import it with one line, then validate and reload:

    sudo cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.bak-preveto
    sudo cp deploy/preveto.caddy /etc/caddy/preveto.caddy
    echo 'import /etc/caddy/preveto.caddy' | sudo tee -a /etc/caddy/Caddyfile   # once only
    sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy
    curl -s https://preveto.ajkadri.dev/health

## Operating it
- Logs: `docker compose --env-file deploy/.env -f deploy/docker-compose.yml logs -f --tail 100`
- Update: `git pull && docker compose --env-file deploy/.env -f deploy/docker-compose.yml up -d --build`
- Verify the Solana history: `docker compose --env-file deploy/.env -f deploy/docker-compose.yml exec preveto node scripts/verify-anchors.ts`
- Uptime alert: point any monitor at `https://preveto.ajkadri.dev/health`.
- Back up `data/` now and then. Losing it loses the flag history and changes the signing key.
