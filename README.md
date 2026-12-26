# Ashen Crown Arena

3D third-person arena PvP browser game (1v1 / 2v2 / 3v3) with online rooms.

## Run locally
```
npm install
npm start
```
Then open http://localhost:3000

## Deploy (Render)
New > Web Service > pick this repo. Build command `npm install`, start command `node server.js`, instance type Free.

## Layout
- `server.js` — static file server + authoritative WebSocket game server (`/ws`)
- `index.html`, `src/`, `lib/` — the game client (three.js r148 in `lib/`)
