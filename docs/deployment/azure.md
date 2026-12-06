# Azure deployment (demonstration instance)

**URL:** https://propertysphere-7b674f.koreacentral.cloudapp.azure.com (deployed 2026-12-06; rebuilt the same day from commit `975a4bb`)

A demonstration deployment: **synthetic data, simulated (sandbox) payments and e-signature**. Not a production service.

## What runs where
| Item | Value |
|---|---|
| Subscription / group | Azure for Students / `propertysphere-rg`, Korea Central |
| VM | `propertysphere-vm`, `Standard_B2ls_v2` (2 vCPU, 4 GB) + 4 GB swap, Ubuntu 24.04, 64 GB Standard SSD |
| Network | static public IP with DNS label; NSG allows 80/443 from the internet and 22 from one administrator IP |
| Stack | `docker-compose.yml` + `docker-compose.azure.yml`: Caddy, Next.js, Express API, worker, FastAPI, PostgreSQL 18 |
| HTTPS | Let's Encrypt certificate issued by Caddy; HTTP redirects to HTTPS |
| Secrets | generated on the VM in `/opt/propertysphere/app/.env.prod` (mode 600), not in git |
| Approximate cost | about USD 47 per month (VM about 38; disk and public IP estimated) |

Images are built **on the VM** from this repository; the GHCR registry pipeline (`delivery.yml`) is not what deployed this instance.

## Provisioning (Azure CLI)
```bash
az group create -n propertysphere-rg -l koreacentral
az network nsg create -g propertysphere-rg -n propertysphere-nsg
az network nsg rule create -g propertysphere-rg --nsg-name propertysphere-nsg -n allow-web --priority 100 \
  --access Allow --protocol Tcp --direction Inbound --source-address-prefixes Internet --destination-port-ranges 80 443
az network nsg rule create -g propertysphere-rg --nsg-name propertysphere-nsg -n allow-ssh-admin --priority 110 \
  --access Allow --protocol Tcp --direction Inbound --source-address-prefixes <your-ip>/32 --destination-port-ranges 22
az vm create -g propertysphere-rg -n propertysphere-vm --image Ubuntu2404 --size Standard_B2ls_v2 \
  --admin-username azureuser --ssh-key-values <key.pub> --os-disk-size-gb 64 --storage-sku StandardSSD_LRS \
  --nsg propertysphere-nsg --public-ip-sku Standard --public-ip-address-dns-name <label> --custom-data <cloud-init>
```
Cloud-init installed `git`, Docker (get.docker.com) and a 4 GB swap file. Then: clone to `/opt/propertysphere/app`, create `.env.prod` from
`.env.docker.example` (add `DEMO_PASSWORD`, set `DOMAIN`).

## Operate
```bash
cd /opt/propertysphere/app
alias dc='docker compose -f docker-compose.yml -f docker-compose.azure.yml --env-file .env.prod'
git pull && dc up -d --build --wait            # update
dc --profile seed run --rm -T seed             # synthetic demo data (first install only)
dc ps ; dc logs --tail=100 api                 # status / logs
grep DEMO_PASSWORD .env.prod                   # demo account password
```
If your home IP changes, SSH is blocked until the rule is updated:
`az network nsg rule update -g propertysphere-rg --nsg-name propertysphere-nsg -n allow-ssh-admin --source-address-prefixes <new-ip>/32`

Pause VM charges: `az vm deallocate -g propertysphere-rg -n propertysphere-vm` (disk and IP still bill).
Remove everything **including data**: `az group delete -n propertysphere-rg`.

## Public demo account
`owner@demo.test` has its own password, published in the [README](../../README.md). The other demo accounts keep the private `DEMO_PASSWORD`.
After a database reset and reseed, the owner account falls back to `DEMO_PASSWORD`, so set the published password again or update the README.
To withdraw public access, change that account's password or deactivate it from the admin screen.

## Backup and restore
- `scripts/azure-backup.sh`: `pg_dump -Fc` plus a documents archive, 7-day retention; cron at 21:30 UTC daily.
- `scripts/azure-restore-check.sh`: restores the newest dump into a throw-away database and compares row counts and the overlap constraint.
- **Limitation:** scheduled backups stay on the VM disk. Copy them off the VM to survive its loss.

## Verification (evidence/deployment/)
| Check | Result |
|---|---|
| HTTPS, redirect, security headers; ports 3000/4000/5432/8000 closed from outside | passed |
| Browser journey (full lease lifecycle) from a browser on the VM against the public URL | 6/6 (3 consecutive runs), `live-e2e-from-vm.txt` |
| Same journey from the developer PC | passed once; other runs failed on intermittently stalled responses (below) |
| Default password `Password123!` on the live admin account | rejected (401) |
| Backup and restore drill | passed, `backup-restore.txt` |
| Reboot: all services return by themselves | passed, `reboot-health.txt` |

### Known issue: intermittent stalls from the developer PC
From the developer PC some browser requests got no response within 20 s, although server logs showed they were answered in milliseconds.
A 40+40 repeat of the search request later showed no stall, and the runs from the VM had none. The network path is the likely cause; it has not been proven.

## Image updates
2026-12-06: the instance was rebuilt from commit `975a4bb` (image hardening from `803f61d`). Database backed up first; record counts
unchanged; all services healthy; the three running images had no fixable HIGH/CRITICAL findings (Trivy 0.70.0). The restart step took 22 s.
Previous images are kept on the VM as `propertysphere/<name>:previous`.

## Not covered
No monitoring or alerting, no off-site backups, no login rate limiting, single VM (no redundancy), no staging environment, sandbox integrations only.
