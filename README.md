# WeSplit: how to start it

WeSplit is a website for buying shares in rent-producing property. Everything runs on your own computer.

## 1. Start it (one click)

Unzip `wesplit.zip`. You get a folder called `wesplit`. Open it.

| Windows | Mac |
|---|---|
| Double-click **`Start WeSplit (Windows).cmd`** | Double-click **`Start WeSplit (Mac).command`** |

That's it. The site opens in your browser at **http://localhost:3000**.

**The first start** needs internet and takes a few minutes. It:

1. downloads Node.js into the `wesplit` folder if your computer doesn't have it (nothing is installed on your system, and no admin rights are needed),
2. installs the packages the site needs,
3. creates your accounts (see step 2) and a private settings file called `.env`,
4. starts the site and opens your browser.

After that, it starts in a few seconds.

**Leave the black window open** while you use the site. To stop, press **Ctrl + C** in it, or close it.

**First time on a Mac:** macOS may say the file "can't be opened" because it was downloaded. Right-click (or Control-click) the file, choose **Open**, then click **Open** again. You only need to do this once.

**First time on Windows:** if a blue "Windows protected your PC" box appears, click **More info**, then **Run anyway**.

## 2. Sign in

Your logins are in **`LOGIN-DETAILS.txt`** in the `wesplit` folder.

| Account | What it's for | Where to sign in |
|---|---|---|
| **Admin** | Runs the site: properties, users, orders, meetings | http://localhost:3000/admin (or **WeSplit team? Admin sign-in** on the sign-in page) |
| **Demo investor** | A normal member account to try buying shares | http://localhost:3000/auth |

You can also create more investor accounts at http://localhost:3000/auth?mode=register. Any email works locally, e.g. `someone@example.test`.

**Change both passwords** in **Settings** after you sign in, especially before you put the site on the internet. Changing `LOGIN-DETAILS.txt` after the first start does nothing; it is only read once, to create the accounts.

## 3. Google, Apple and Facebook sign-in (optional)

These buttons appear once the site has your Clerk keys. Without them, email sign-in still works.

1. Sign in at https://dashboard.clerk.com and open the **we/split** application.
2. Go to **API keys** and copy the two keys.
3. Open `.env` (in the `wesplit` folder) in Notepad or TextEdit and fill in these two lines:

   ```
   CLERK_PUBLISHABLE_KEY=pk_test_...
   CLERK_SECRET_KEY=sk_test_...
   ```

4. Stop the site and start it again.

On a Mac, `.env` is hidden in Finder: press **Cmd + Shift + .** to show hidden files.

## If something goes wrong

| What you see | What to do |
|---|---|
| "Could not download Node.js" | Check your internet connection and try again. Or install the LTS version from https://nodejs.org yourself, then double-click the start file again. |
| "npm install failed" | Check your internet connection and start it again. |
| `EADDRINUSE` / port 3000 in use | The site is probably already running in another window. Close that window, or change `PORT=3000` in `.env` to `PORT=3001`. |
| No Google/Apple/Facebook buttons | The Clerk keys in `.env` are missing or mistyped. Fix them and restart. |
| "Secure channel required" | Refresh the page. |
| The browser didn't open | Open http://localhost:3000 yourself. |

**Using a terminal instead?** Windows (PowerShell, inside the folder):

```powershell
& '.\Start WeSplit (Windows).cmd'
```

Mac or Linux (Terminal, inside the folder): `sh start.sh`

## Keep these private

- **`LOGIN-DETAILS.txt`** has your passwords. Don't share it, and delete it once you've changed them.
- **`.env`** holds the key that encrypts personal data (`DATA_KEY`). Never share it, and back it up: without `DATA_KEY`, saved personal data can't be read.
- **`data/`** holds the database and uploaded photos.

`.env` and `data/` are created on your computer the first time you start the site.

## More detail

- `GUIDE.md`: a tour of every page and where to find things.
- `docs/TECHNICAL.md`: how it's built, security, and other ways to run it (`npm run launch`, `npm start`, `npm test`).
- `docs/elevenlabs-script.md`: the voice-over script for the WeSplit video.
