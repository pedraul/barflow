// Loads backend/.env wherever the backend is started from: `npm start` in backend/, or
// `node backend/server.js` from the project folder. Without this, starting it from another
// folder left DATABASE_URL, JWT_SECRET and the encryption key unset.
// Imported first by server.js (and by config/database.js), so every module sees the settings.
// Hosts that set real environment variables (Render) are unaffected: existing values win and a
// missing .env file is ignored.
import dotenv from 'dotenv'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

dotenv.config({ path: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '.env') })
