# Salon Manager: deployment pack

## 1. What the app uses

| | Before (your current page) | Now (this pack) |
|---|---|---|
| Where data is stored | Browser **localStorage** only | **SQLite database** on your server (`/data/salon.db`) |
| Backend | None | **Node.js + Express** |
| Login | None | **Username and password**, required for the app and its data |
| Devices | One browser on one device | Any phone or computer, same data |

All screens, features and the design are unchanged. Only two things were added to the page: it now saves to the server, and there is a **Log out** button.
The browser still keeps a small safety copy of your data, so a short internet break does not lose your work.

## 2. Files

| File | What it is |
|---|---|
| `app.html` | Your complete Salon Manager (same design and features, works on desktop and mobile) |
| `server.js` | The secure server: login, database, API |
| `package.json`, `package-lock.json` | Server libraries |
| `Dockerfile`, `docker-compose.yml`, `Caddyfile` | Runs everything and gives free HTTPS |
| `.env.example` | Your settings template (copy to `.env`) |
| `tools/hash-password.js` | Makes the password hash |

## 3. Where to host

* **Recommended: a small VPS** (about ₹400 to ₹600 a month: DigitalOcean, Hetzner, Contabo, AWS Lightsail Mumbai) plus a domain name (about ₹800 a year). Steps are below.
* **Render, Railway or Fly.io** also work. Deploy with the `Dockerfile`, set the four settings from `.env.example` as environment variables, and **attach a persistent disk mounted at `/data`**. Free plans without a disk erase your data on every restart, so do not use them. These services give you HTTPS themselves, so you don't need `docker-compose.yml` or `Caddyfile`.

## 4. Steps on a VPS (Ubuntu 24.04)

1. Point your domain (for example `billing.yoursalon.com`) to the server IP with an **A record**.
2. Connect with SSH and install Docker: `curl -fsSL https://get.docker.com | sh`
3. Upload this folder to the server (`scp -r salon-manager-deploy root@SERVER_IP:~/`) and go inside: `cd salon-manager-deploy`
4. `cp .env.example .env`
5. Make your password hash (use a long password, 10+ characters):
   `docker compose build app`
   `docker compose run --rm --no-deps app node tools/hash-password.js "your long password"`
   Copy the printed `ADMIN_PASSWORD_HASH='...'` line into `.env` (keep the single quotes).
6. Make the session secret and paste it as `SESSION_SECRET` in `.env`:
   `docker compose run --rm --no-deps app node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`
7. Set `DOMAIN` and `ADMIN_USER` in `.env` (`nano .env`).
8. Start it: `docker compose up -d --build`
9. Lock the firewall: `ufw allow 22 && ufw allow 80 && ufw allow 443 && ufw enable`
10. Open `https://your-domain` and log in.

**Test on your own PC first (optional):** install Node 20 or newer, run `npm install`, copy `.env.example` to `.env` and fill it, run `npm run dev`, then open http://localhost:3000.

## 5. Moving your existing data

I cannot reach the data in your browser, so you move it yourself. It takes 2 minutes.

1. Open your **old app link, in the same browser where you entered the bills**.
2. Go to **Settings → Backup**, click in the box, press Ctrl + A, then Ctrl + C.
3. Paste it into Notepad and save it as `salon-backup.txt`. This is your safe copy.
4. Open the **new website**, log in, go to **Settings → Backup**, delete the text in the box, paste your copied text, and press **Restore from text**.
5. Check **Business Analytics → Operations → List of Bills**, **Customers** and the **Dashboard**.
6. Keep `salon-backup.txt` for at least a month.

Backups made before the newest features still restore correctly. Also, if the new site is opened in a browser that still holds old data at that same address and the server is empty, the data is uploaded automatically.

## 6. Security

**Included**
* Password login (bcrypt hash). The app page, the data and the backup all need login.
* Signed, HTTP-only, Secure, SameSite cookie. A login lasts 7 days, and Log out ends it.
* Only 10 wrong password tries per 15 minutes.
* HTTPS (automatic, with HSTS), security headers, a request-size limit and a CSRF check on saving.
* The database keeps one snapshot per day for the last 30 days.

**Please know**
* There is one shared login and no 2-step verification. Use a long, unique password and never share `.env`.
* The OTP for editing or deleting bills is sent as a WhatsApp message and is checked in the browser. Treat it as a safety brake for staff, not strong security. A real SMS OTP needs an SMS provider and extra server code.
* If two devices edit at the same moment, the last save wins.
* Keep the server updated: `apt update && apt upgrade` now and then.
* For an extra lock, put **Cloudflare Access** (free for a few users) in front, so only your salon email can reach the login page.

## 7. Backups, updates and problems

* **Weekly backup:** while logged in, open `https://your-domain/api/backup`. It saves a file you can paste back into Restore.
* **Update the app:** replace `app.html` or `server.js`, then run `docker compose up -d --build`. Your data is kept.
* **Logs:** `docker compose logs -f app`
* **Server won't start:** a setting in `.env` is missing or `SESSION_SECRET` is shorter than 32 characters.
* **Can't log in:** the hash line must keep its single quotes. Make a new one with step 5.
