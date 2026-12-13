# WeSplit: how to get to everything

A practical map of the site for you, the owner. For setup details and security notes, see [docs/TECHNICAL.md](docs/TECHNICAL.md).

## 1. Start the site

Double-click `Start WeSplit (Windows).cmd` (Windows) or `Start WeSplit (Mac).command` (Mac) in the project folder. See [README.md](README.md) for details.
The site opens at **http://localhost:3000**. Leave that window open while you use the site; press `Ctrl+C` there to stop it.

Use `npm run dev` instead while you are changing code. It restarts the server every time a file is saved.

## 2. Sign in

| Who | How |
|---|---|
| **You (admin)** | Open `.env` in the project folder. Your email is on the `ADMIN_EMAIL` line and your password on the `ADMIN_PASSWORD` line. Go to http://localhost:3000/auth and sign in with them. |
| **A normal investor** | Go to http://localhost:3000/auth?mode=register and create an account. Any email works locally, e.g. `someone@example.test`. |

- Five wrong passwords lock that email for 15 minutes on the network they came from. The owner can still sign in from their own connection.
- To change the admin password, sign in as admin and go to **Settings → Email & password**. The `.env` file is only read the first time the site starts, so changing it there later does nothing.
### Google and Facebook sign-in (Clerk)

The sign-in page shows **Continue with Google** and **Continue with Facebook** once Clerk is set up. Until then the buttons stay hidden and email sign-in works as before.

1. Create a free account at https://dashboard.clerk.com and make an application.
2. In **Configure → SSO connections**, turn on **Google** and **Facebook**. Clerk's shared test credentials work for local testing; for the live site, add your own Google and Facebook app credentials there.
3. When you go live, switch the Clerk application to production, add your domain in Clerk, and make sure `https://your-domain/auth/sso-callback` is an allowed redirect. Local testing on `http://localhost:3000` needs nothing extra with a development instance.
4. Copy the two keys from **API keys** into `.env`: `CLERK_PUBLISHABLE_KEY=pk_…` and `CLERK_SECRET_KEY=sk_…`. Keep the secret key private.
5. Restart the site.

Someone who signs in with Google or Facebook lands in the WeSplit account linked to that Google or Facebook account, or the one with the same email address, or gets a new account if there isn't one. Only addresses the provider has verified are accepted. If someone else had already signed up with that email using a password, the real owner takes the account over on their first Google or Facebook sign-in: the old password is removed and they are asked to choose a new one in Settings.

- There is no "forgot password" email yet. If an investor is locked out for good, an admin has to help (see the Users tab below).

## 3. The public pages (no sign-in needed)

| Page | Address | What's there |
|---|---|---|
| Homepage | http://localhost:3000/home | Share calculator, "How a share works", platform tour, FAQ, contact form |
| Sign in / sign up | http://localhost:3000/auth | Switch between the two with the tabs at the top |
| Terms | http://localhost:3000/terms | Terms & Conditions |
| Privacy | http://localhost:3000/privacy | Privacy Policy |

`http://localhost:3000/` shows the homepage on a visitor's first visit, then goes straight to the dashboard after that. `/home` always shows the homepage.

On a desktop computer the homepage opens with the animated Light Tunnel intro. Phones, tablets and anyone with **reduce motion** turned on skip it.

## 4. Inside the app (after signing in)

Everything is in the left sidebar. On a phone, tap the **☰ menu** button at the top left to open it.

| Sidebar item | Address | Use it to |
|---|---|---|
| Home | `/home` | Go back to the public homepage |
| **Dashboard** | `/app#/dashboard` | See portfolio value, monthly rent, 10-year projection, holdings, transactions and payouts |
| **Marketplace** | `/app#/marketplace` | Browse and filter listings, open one, buy shares |
| List your property | `/app#/list-property` | Submit your own building with photos (an admin approves it first) |
| My rentals | `/app#/rentals` | Track property you already rent out: tenants, leases, rent |
| PSX stocks | `/app#/stocks` | Follow blue-chip Pakistan Stock Exchange shares |
| Area prices | `/app#/area-prices` | 3D map of Pakistan: 15 cities and 152 areas shown as towers (taller = dearer). Click a city to fly in, click an area for plot, house, apartment and shop prices |
| Retirement planner | `/app#/retirement` | Work out when savings and rent cover your spending |
| Help center | `/app#/help` | Search the FAQ, ask the team a question, read replies |
| Contact & meetings | `/app#/support` | Send a message or book a meeting (times in PKT) |
| My profile | `/app#/profile` | Your public profile: photo, name, bio |
| Settings | `/app#/settings` | Everything about your account (next section) |
| **Admin console** | `/app#/admin` | Only shown to admins |

The **Invest** button at the top right always jumps to the Marketplace.

### Buying shares (test mode)

Payments are simulated, so no real money moves. On a production server (`NODE_ENV=production`) checkout is closed until a real payment provider is connected (`PAYMENTS_MODE` in `.env`).

1. Open a listing from the Marketplace.
2. Choose how many shares.
3. At checkout, use card `4242 4242 4242 4242` with any future expiry date.

`4000 0000 0000 0002` simulates a declined card.

## 5. Settings

Go to **Settings** in the sidebar. The tabs are:

| Tab | What you can change |
|---|---|
| Profile | Photo, display name, bio, custom URL (your profile becomes `/u/your-name`), and whether your profile is public |
| Email & password | New email or new password. Both ask for your current password. Changing your password signs out your other devices. |
| Personal info | Phone number and city |
| Appearance | Theme (**Estate** or **Classic**) and mode (**Light**, **Dark** or **System**, which follows your computer's setting) |
| Privacy & security | Sign out every other device |

## 6. Dark mode

There are three ways to switch it:

- **The moon/sun button.** It's at the top right of every page: the homepage, sign-in, legal pages, the 404 page and inside the app. One click flips between light and dark.
- **Settings → Appearance.** This page also offers **System**, which follows your computer's or phone's own dark-mode setting.
- **Automatically.** Nothing chosen yet means it follows the device.

Inside the app, your choice is saved to your account, so it follows you to other devices. Both themes, Estate and Classic, have a dark version.

## 7. The admin dashboard

Sign in with the admin account, then click **Admin dashboard** at the bottom of the sidebar (or go to `/app#/admin`). Other users never see this link, and the server refuses its data to them even if they type the address.

| Admin tab | What you do there |
|---|---|
| Dashboard | Money invested (switch between 7, 30 and 90 days), platform fees, rent paid out, members and new sign-ups, how members signed up (email, Google, Facebook), shares sold, sign-ins and failed attempts, funding per property, recent activity, what needs attention, and the **Distribute rent** button, which pays a chosen month's rent to every shareholder. Running it twice for the same month pays nothing extra. |
| Listings | Approve, edit or delete properties, including ones users submitted |
| Add listing | Create a new property listing yourself |
| Contact inbox | Read messages sent from the homepage and the in-app contact form |
| Help questions | Reply to questions from the Help center and mark them resolved |
| Meetings | See and manage booked meetings |
| Users | See member accounts |
| Orders | Every share purchase |
| Version | What changed in each release |
| Audit log | Sign-ins, failed sign-ins, lockouts, payments and admin actions |

## 8. Profiles and custom URLs

- Each member can choose a custom address in **Settings → Profile**, e.g. `bilal`. Their profile is then at `http://localhost:3000/u/bilal`.
- Profiles show name, photo, bio and address only, never email or investments.
- Only signed-in members can open profiles. Visitors are sent to sign in.

## 9. Where things live on your computer

| What | Where |
|---|---|
| The database | `data/wesplit.db` |
| Uploaded photos (encrypted) | `data/uploads/` |
| Secrets: admin login, encryption key | `.env` |
| Website files | `public/` |
| Server code | `server/` |

> **Back up `.env` and the `data/` folder together.** The `DATA_KEY` line in `.env` unlocks all encrypted personal data and photos. If you lose it, that data is gone for good. Never share `.env` or put it online.

## 10. If something doesn't work

| Problem | Fix |
|---|---|
| The page won't load | Check that PowerShell still shows the server running. If not, run `npm start` again. |
| "Port 3000 is in use" | Another copy is already running. Close the other PowerShell window, or change `PORT` in `.env`. |
| A page inside the app shows "Not found" | You're signed out. Sign in again at `/auth`. |
| The Admin console link is missing | You're signed in as a normal user. Sign out and sign in with the `ADMIN_EMAIL` account. |
| Locked out after wrong passwords | Wait 15 minutes, or sign in from another network. |
| Changes to the code don't show | Refresh with `Ctrl+Shift+R`. If you edited server code, restart the server (or use `npm run dev`). |

## Editing area prices

Cities, areas and their indicative plot prices live in `server/areas-data.js` (one line per area: name, latitude, longitude, price per marla in lakh, short description). Restart the server after editing. The map tiles come free from OpenFreeMap (no key); the Pakistan outline is `public/assets/data/pakistan.geojson`.
