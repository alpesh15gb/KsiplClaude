# peoplenexa.in on the VPS

Host nginx in front, the app and a fresh Postgres in Docker.

On the server, as root, from a checkout of this repo:

    sudo bash deploy/vps/deploy.sh --check   # lists containers, nginx sites and ports; changes nothing
    sudo bash deploy/vps/deploy.sh           # backs up, builds, asks "yes", then swaps

The script:
1. backs up /etc/nginx, /etc/letsencrypt and the old app's container settings to /root/peoplenexa-backup-<time>
2. makes deploy/vps/.env with new secrets (never printed, mode 600)
3. builds the new app while the old one keeps serving
4. after your "yes", stops the old containers on the domain's ports, starts Postgres and the app
   (migrations run on start), disables the old nginx site for peoplenexa.in and enables ours
5. runs certbot for peoplenexa.in and www (it asks you for an email and the terms)
6. prints the setup code for the first-run page

If the old app runs under pm2 or systemd instead of Docker, the script doesn't stop it; it only
takes the domain away from it. Stop it yourself afterwards if you no longer need it.

Undo:  sudo bash deploy/vps/deploy.sh --rollback /root/peoplenexa-backup-<time>
Logs:  docker compose -p peoplenexa-hrms logs -f app
Update later:  git pull && docker compose -p peoplenexa-hrms -f deploy/vps/docker-compose.yml --env-file deploy/vps/.env up -d --build app
