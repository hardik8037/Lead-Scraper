# Deploy on Oracle Cloud (Always Free ARM)

1. Create instance: Ubuntu 22.04, shape VM.Standard.A1.Flex (2 OCPU / 12 GB RAM). Not the 1 GB AMD micro: Chromium will OOM.
2. VCN Security List: allow ingress TCP 22, 80, 443.
3. SSH in, then:
   sudo apt update && sudo apt install -y docker.io docker-compose-v2 git
   sudo usermod -aG docker $USER && newgrp docker
   sudo iptables -I INPUT -p tcp -m multiport --dports 80,443 -j ACCEPT && sudo netfilter-persistent save
4. Copy project (from your Mac, inside the project folder):
   rsync -av --exclude node_modules --exclude dist --exclude extension --exclude storage/exports ./ ubuntu@SERVER_IP:~/leadscraper/
   (copy deploy/* files over the root ones: Dockerfile, docker-compose.yml, Caddyfile, .dockerignore)
5. On server: cd ~/leadscraper && cp production.env.example .env && nano .env  (set secrets, DOMAIN)
   mkdir -p storage && docker compose up -d --build
6. Check: https://DOMAIN/api/health
7. Extension: set API in extension/popup.js (line 3) to https://DOMAIN, add https://DOMAIN/* to host_permissions in manifest.json, reload extension.
