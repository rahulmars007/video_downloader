# InstaStream - Video Downloader

A premium video downloader built with Node.js, Express, and React.

## Project Structure
- `server/`: Backend API (Node.js + Express)
- `client/`: Frontend UI (React + Vite)

## How to Run

You need to run **both** the backend and frontend terminals simultaneously.

### 1. Start the Backend (Server)
Open a terminal and run:
```bash
cd server
npm install  # Only needed the first time
npm run dev
```
The server will start on `http://localhost:3000`.

### 2. Start the Frontend (Client)
Open a **new** terminal (keep the first one running) and run:
```bash
cd client
npm install  # Only needed the first time
npm run dev
```
The client will start on `http://localhost:5173`.

## Usage
1. Open `http://localhost:5173` in your browser.
2. Paste a video URL (YouTube or direct video link).
3. Click **Analyze**.
4. Download the desired quality.

## Build for Production

To create a production-ready build for the frontend:

```bash
cd client
npm run build
```

The build files will be in `client/dist`.

---
*Built with the assistance of Google Deepmind's Advanced Agentic Coding AI.*
