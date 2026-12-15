# SpeakWithMaya — Self-Hosted Infrastructure & Release Next Steps

*Updated: 2026-12-15*

## Completed on Production VM (`172.255.209.238`)
- [x] **Self-hosted Supabase** deployed in `/opt/supabase` (Postgres 17, 11/11 containers healthy, 4 GB swapfile added).
- [x] **Zero-data-loss DB migration** from Supabase Cloud (`sjhvhjxbkpidrjbpiqfw.supabase.co`) → VM `supabase-db` (3,567 `auth.users`, 3,556 `profiles`, 5,037 `sessions`, all 25 `public` tables, 14 RPCs, 73 indexes, 12 RLS policies).
- [x] **`maya-backend` cut over** to `SUPABASE_URL=http://127.0.0.1:8000` (original Cloud `.env` backed up as `.env.cloud-backup-2026-12-15`).
- [x] **Migrations `035`–`047`** applied on `supabase-db` and PostgREST schema cache reloaded.
- [x] **Backend `.env`** updated with `EMAIL_WORKER=off`, `ADMIN_USERNAME`/`ADMIN_PASSWORD`, `NOTIFICATIONS_SENDER=fcm`, `NOTIFICATIONS_SCHEDULER=on`, and Firebase service account keys.
- [x] **Frontend CI** updated with the 7 `EXPO_PUBLIC_FIREBASE_*` build args (and unused frontend Supabase build args removed).
- [x] **Daily compressed Postgres backup** active at `/etc/cron.d/maya-supabase-backup` (02:30 AM Sri Lanka time, 7-day local retention in `/var/backups/maya-supabase/`).

---

## What's Left To Do

### 1. Immediate Post-Merge Verification (After Merging PR #52 → `production`)
- [ ] Confirm GitHub Actions `deploy-vm-backend.yml` and `deploy-vm-frontend.yml` both finish green on `172.255.209.238`.
- [ ] Dry-run the notification scheduler (`run-scheduler` with `{}`) and check queued messages look right.
- [ ] Verify real push notifications (delivered, tapped, opened) on **Android**, **iPhone**, and **Web**.
- [ ] Verify **Admin → Notifications**, **Maintenance & SMS**, and **Analytics → Notifications** with live data.
- [ ] Verify **Onboarding resume** end-to-end (register → answer 2 steps → close & reopen → returns to saved step → finish plan → dashboard).
- [ ] Check **10% holdout** and engagement metrics after 1 week of live sends.

### 2. Off-Site Daily Backup Destination (VM `172.255.209.238`)
Local backups in `/var/backups/maya-supabase/` are already running daily, but need off-site cloud sync:
- [ ] Connect **Cloudflare R2** (recommended — 10 GB free tier, zero OAuth) OR **Google Drive** (with your own Google Cloud OAuth Client ID) to `rclone` on `172.255.209.238`.
- [ ] Run `/usr/local/bin/backup-supabase-maya.sh` once and confirm the `.sql.gz` file appears in cloud storage.

### 3. Security & Cleanup (After 7 Days of Stable VM Operation)
- [ ] Bind Supabase Studio port `8000` in `/opt/supabase/docker-compose.yml` to `127.0.0.1:8000` (so Studio is strictly accessible via SSH tunnel only).
- [ ] Rotate the old Supabase Cloud DB password and archive/pause the old Supabase Cloud project once you're 100% confident after 7 days.
- [ ] Remove `/home/speakwithmaya/apps/maya-backend/.env.cloud-backup-2026-12-15` once rollback is no longer needed.

### 4. Self-Hosted Email Cutover (Once `ideacipher-mail` Servers Are Live)
- [ ] Provision Postal + Stalwart VPS servers (`ideacipher-mail` repo) and complete the 21-day IP warm-up.
- [ ] Install `@ideacipher/mail-sdk` in `maya-backend` (add `PostalEmailSender` + `POST /v1/email/postal-webhook`).
- [ ] Set `EMAIL_SENDER=postal`, `POSTAL_API_URL`, `POSTAL_API_KEY`, `POSTAL_WEBHOOK_PUBLIC_KEY`, `INVOICE_COMPANY_NAME`, `INVOICE_POSTAL_ADDRESS`, `SUPPORT_EMAIL`, `RECEIPTS_SINCE`, and flip `EMAIL_WORKER=on`.
- [ ] Test real welcome email, PDF invoice receipt, bounce webhook, and one-click unsubscribe in Gmail & Outlook.

### 5. Mobile App Releases
- [ ] Distribute the new Android Release APK (includes native Firebase push + onboarding completion fix) and build iOS release when ready.
