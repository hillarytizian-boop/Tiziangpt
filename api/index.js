import {createApp} from '../server/app.js';

// Configuration failures should be explicit, not crash the serverless process.
const configured = process.env.DB_SCHEMA === 'breymar' && process.env.DATABASE_URL && process.env.JWT_SECRET?.length >= 32 && process.env.CALLBACK_SECRET?.length >= 24;
const app = configured ? createApp({serverless:true}) : null;
export default function handler(req, res) {
 if (!app) return res.status(503).json({error:'Backend is not configured. Set DB_SCHEMA, DATABASE_URL, JWT_SECRET and CALLBACK_SECRET in Vercel.'});
 return app(req, res);
}
