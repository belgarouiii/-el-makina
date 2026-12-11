# El Makina 🃏

An online bluffing card game for 2–6 friends. Each player uses their own phone or computer and joins a room with a 4-letter code. The game is available in English and Tunisian Derja.

---

## 1. Try it on your computer (optional)

1. Install **Node.js**: download the "LTS" version from https://nodejs.org.
2. Open a terminal in this folder and run:
   ```
   npm install
   npm start
   ```
3. Open **http://localhost:3000** in your browser. To test with several players, open more browser windows. Use a private/incognito window for each extra player.

---

## 2. Put it online for free (Render.com)

You need a free **GitHub** account and a free **Render** account.

### Step A: Upload the code to GitHub
1. Go to https://github.com/new, name the repository `el-makina`, and click **Create repository**.
2. On the next page, click **"uploading an existing file"**.
3. Drag in **all the files and folders** from this folder (`server.js`, `game.js`, `package.json`, `public/`, `test/`, `README.md`). You don't need `node_modules`.
4. Click **Commit changes**.

### Step B: Create the website on Render
1. Go to https://render.com and sign up with your GitHub account.
2. Click **New +** and choose **Web Service**, then pick your `el-makina` repository.
3. Fill in these settings:
   - **Runtime:** Node
   - **Build Command:** `npm install`
   - **Start Command:** `npm start`
   - **Instance type:** Free
4. Click **Create Web Service** and wait about 2 minutes.
5. Your game is now live at an address like **https://el-makina.onrender.com**. Send that link to your friends!

> **Free plan note:** if nobody plays for about 15 minutes, Render puts the site to sleep. The next visit takes about 30–50 seconds to wake it up, and after that it runs normally. A paid plan (about $7/month) keeps it awake all the time.

### Updating the game later
Change the files on GitHub (edit them or upload new versions). Render updates the site automatically within a few minutes.

---

## 3. How to play online

1. One player types a name and clicks **Create a room**. They get a code like `KTRB`.
2. They share the code or click **Copy invite link** and send it on WhatsApp or Messenger.
3. Friends open the link, type their name, and click **Join**.
4. The host clicks **Start the game**. You need 2–6 players.

If someone refreshes the page or loses connection, they rejoin automatically on the same device.

---

## 4. Rules used by this version

- Each player starts with **2 secret cards** and **2 coins**. The deck has **3 copies of each of the 7 characters** (21 cards).
- **On your turn, do one thing:**
  - **Take 1 coin.** Nobody can stop it.
  - **Take 2 coins.** If someone says "I'm the Tax Man", you give the 2 coins back. You can challenge the Tax Man.
  - **Pay 7 coins** to remove a card from any player. It can't be blocked, and you're never forced to do it.
  - **Use a character** (you can bluff):

| Character | Action | Blocks |
|---|---|---|
| 💼 Business Woman | Take 4 coins | — |
| 🧾 Tax Man | Takes 1 coin from a Business Woman (up to 3 Tax Men, each takes 1) | "Take 2 coins" |
| 🦹 Thief | Steal 2 coins | Thief |
| 💣 Terrorist | Pay 2: remove a card | — |
| 🎖️ Colonel | Pay 4: guess a card. Right = it's removed, wrong = nothing happens | Terrorist (who still loses his 2 coins) |
| 👮 Police | Look at one card of a player and can force them to swap it (the Police doesn't see the new card) | Police |
| 🎩 Politician | Give back your cards and draw the same number of new ones | — |

- **Challenging:** anyone can call a character claim a lie, including a block. Bluffer = loses a card. If it was true, the card is shown, shuffled back and replaced, and the challenger loses a card.
- Only the **targeted player** can block an action aimed at them.
- When someone is challenged, everyone has **15 seconds** to react. Players get **90 seconds** to choose their action; after that, the game takes 1 coin for them automatically.

### Choices made where the rules didn't say
- If a Terrorist or Colonel is **caught bluffing**, their coins are **given back**. (When **blocked**, they are lost, as you asked.)
- The Police's target **chooses which card to show**.
- Players whose answer doesn't arrive in time **let it pass**.

---

## 5. Changing things

| What | Where |
|---|---|
| Any text, English or Derja | `public/i18n.js` |
| Card colours and icons | top of `public/i18n.js` (`ROLE_STYLE`) |
| Timers (15 s / 30 s / 90 s) | top of `game.js` (`DEFAULT_TIMERS`) |
| Starting coins, copies per card | top of `game.js` |
| The rules themselves | `game.js` |
| Look and colours of the site | `public/style.css` |

After changing `game.js`, run `npm test`. It plays hundreds of games automatically to check that nothing broke.
