# Ace Race — Kick Giveaway Game

A browser-based Kick chat giveaway and duel game built with Express, WebSockets, and Kick OAuth.

## What it does

- Hosts `game.html` with a Node/Express backend
- Authenticates Kick streamers via OAuth
- Connects to stream chat via `@retconned/kick-js`
- Sends live chat events to the browser over WebSocket
- Lets viewers join a giveaway and runs a two-player Ace duel

## Local setup

1. Install dependencies:
   ```bash
   npm install
   ```

2. Create a `.env` file in the project root with:
   ```env
   KICK_CLIENT_ID=your_kick_client_id
   KICK_CLIENT_SECRET=your_kick_client_secret
   KICK_REDIRECT_URI=http://localhost:3000/auth/kick/callback
   PORT=3000
   ```

3. Run locally:
   ```bash
   npm start
   ```

4. Open the app:
   - `http://localhost:3000`

## Railway deployment

Railway can deploy this app directly from GitHub.

### Recommended settings

- In Railway, connect this repository.
- Set the following environment variables in Railway:
  - `KICK_CLIENT_ID`
  - `KICK_CLIENT_SECRET`
  - `KICK_REDIRECT_URI`
  - `PORT` (optional, Railway normally provides one)

### Redirect URI

When deploying, update `KICK_REDIRECT_URI` to the Railway app URL, for example:

```text
https://your-railway-app.up.railway.app/auth/kick/callback
```

### Start command

Railway will use the `start` script defined in `package.json`:

```json
"scripts": {
  "start": "node server.js"
}
```

## GitHub readiness

- `.gitignore` already ignores `node_modules` and `.env`
- Commit `package.json`, `package-lock.json`, `server.js`, `game.html`, and `assets/`
- Add a GitHub repository and push the project

## Notes

- Keep your Kick OAuth client secret private
- Do not commit `.env` or any local credentials
- Update `KICK_REDIRECT_URI` whenever the deployment URL changes
