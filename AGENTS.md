# Koobikel Agent Context

Baca file ini sebelum mengubah repo.

## Project

Koobikel = client operations hub.

- App repo: `/root/projects/cubicle`
- Blog repo: `/root/projects/cubiqlo-blog-wordpress`

## Production URLs

- Landing: https://koobikel.com
- App: https://app.koobikel.com
- Admin: https://admin.koobikel.com
- Blog: https://blog.koobikel.com

Legacy domains masih aktif selama migrasi:

- `cubiqlo.com`
- `app.cubiqlo.com`
- `admin.cubiqlo.com`

Jangan hapus compatibility auth/passkey tanpa rencana migrasi.

## Production topology

- Proxy publik satu-satunya: `dokploy-traefik`
- Ports 80/443 hanya milik `dokploy-traefik`
- App hanya expose port 3000 di Docker network
- Active backend: `/etc/dokploy/traefik/dynamic/cubiqlo-new.yml`
- Active slot wajib dicek, jangan diasumsikan: `docker ps -a`

## Deploy guardrails

Sebelum deploy, restart, expose, atau routing:

```bash
cat /root/.hermes/shared-workspace/DEPLOYMENT_GUARDRAILS.md
cat /root/.hermes/shared-workspace/DEPLOY_RULES.md
sudo -n /root/.hermes/shared-workspace/PRE_DEPLOY_CHECK.sh
```

Untuk cutover Traefik di slot `cubiqlo-new-app-next-green<N>`, gunakan helper resmi yang sudah diizinkan via sudoers (bukan edit manual YAML):

```bash
sudo -n /usr/local/sbin/koobikel-traefik-switch cubiqlo-new-app-next-green<N>
```

Jangan:

- bind project Traefik/nginx/Caddy ke port 80/443;
- hapus container, volume, database, upload, atau backup tanpa konfirmasi;
- jalankan `docker system prune --volumes`;
- ganti passkey RP ID langsung;
- deploy tanpa health check dan rollback slot.

## Verification

```bash
curl -fsS https://app.koobikel.com/api/health
curl -LsS -o /dev/null -w '%{http_code} %{url_effective}\n' https://koobikel.com/
curl -LsS -o /dev/null -w '%{http_code} %{url_effective}\n' https://admin.koobikel.com/login
curl -LsS -o /dev/null -w '%{http_code} %{url_effective}\n' https://blog.koobikel.com/
```

Expected health contains:

```json
{"status":"ok","db":"ok"}
```

## Disk warning

Cek sebelum build/deploy berat:

```bash
df -h /
docker system df -v
```

`contenly-backend` pernah memiliki writable layer 272GB. Investigasi dulu. Jangan hapus container/data langsung.

## Documentation source of truth

- App runbook: `/root/projects/cubicle/DEPLOY.md`
- App README: `/root/projects/cubicle/README.md`
- Docs index (living vs archive): `/root/projects/cubicle/docs/INDEX.md`
- Agent & deployment change log: `/root/projects/cubicle/docs/operations/deployment-log.md`
- Release changelog: `/root/projects/cubicle/CHANGELOG.md`
- Blog source: `/root/projects/cubiqlo-blog-wordpress`
- Shared context: `/root/.hermes/shared-workspace/SHARED_CONTEXT.md`

## Work discipline

1. Baca context, runbook, dan entri terbaru di `docs/operations/deployment-log.md` (plus `docs/INDEX.md`).
2. Cek `git status` sebelum edit.
3. Buat perubahan minimal.
4. Jalankan test/build yang relevan.
5. Verifikasi live bila ada deploy.
6. Laporkan file, command, hasil nyata, rollback state, dan pekerjaan yang belum selesai, lalu catat perubahan signifikan ke `docs/operations/deployment-log.md` dan `CHANGELOG.md`.
7. Jangan klaim selesai tanpa bukti.

## Secrets

Jangan masukkan `.env`, API key, auth token, password, `auth.json`, atau database dump ke file context, commit, atau chat.

## Current runtime

- Active app slot: cek Traefik dan `docker ps -a`; jangan hardcode slot lama.
- Active proxy: `dokploy-traefik`.
- Legacy admin dan passkey compatibility masih dipertahankan.

## Shared context

Baca `/root/.hermes/shared-workspace/SHARED_CONTEXT.md` untuk keputusan lintas-agent terbaru.
## Shared context symlink

Repo ini menyediakan `KOOBIKEL_CONTEXT.md` yang menunjuk ke shared context.

## SSH note

Antigravity harus masuk dengan SSH key user terbatas, bukan root. SSH key dan `~/.ssh/config` dibuat dari mesin Antigravity; jangan simpan private key di repo.

## Standard first command

```bash
git status --short
git branch --show-current
```

## Standard post-change checks

```bash
git diff --check
npx tsc --noEmit
```

Pilih test/build sesuai scope. Untuk deploy, ikuti `DEPLOY.md`.
