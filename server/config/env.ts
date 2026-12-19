import fs from 'node:fs';
import path from 'node:path';

export interface EnvValidationResult {
  ok: boolean;
  missing: string[];
  warnings: string[];
  details: {
    mongodb_uri_configured: boolean;
    mongodb_db_configured: boolean;
    mongodb_db_name: string;
    gemini_configured: boolean;
    gemini_model: string;
    firebase_configured: boolean;
    firebase_project_id: string | null;
    groq_configured: boolean;
    hindsight_configured: boolean;
  };
}

export function resolveFirebaseProjectId(): string | null {
  if (process.env.FIREBASE_PROJECT_ID?.trim()) {
    return process.env.FIREBASE_PROJECT_ID.trim();
  }
  if (process.env.VITE_FIREBASE_PROJECT_ID?.trim()) {
    return process.env.VITE_FIREBASE_PROJECT_ID.trim();
  }
  if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim()) {
    try {
      const parsed = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON) as { project_id?: string };
      if (parsed.project_id) return parsed.project_id;
    } catch {
      // handled in validator
    }
  }
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (fs.existsSync(configPath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(configPath, 'utf8')) as { projectId?: string };
      if (raw.projectId && raw.projectId !== 'remixed-project-id') {
        return raw.projectId;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

export function getEnvStatus(): EnvValidationResult {
  const missing: string[] = [];
  const warnings: string[] = [];

  const mongoUri = process.env.MONGODB_URI?.trim() || '';
  const mongoDb = process.env.MONGODB_DB?.trim() || '';
  const geminiKey = process.env.GEMINI_API_KEY?.trim() || '';
  const geminiModel = process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';
  const firebaseProjectId = resolveFirebaseProjectId();

  const mongoConfigured = Boolean(mongoUri);
  const mongoDbConfigured = Boolean(mongoDb);
  const geminiConfigured = Boolean(geminiKey && geminiKey !== 'MY_GEMINI_API_KEY');
  const firebaseConfigured = Boolean(firebaseProjectId);

  if (!mongoConfigured) {
    missing.push('MONGODB_URI');
  }
  if (!mongoDbConfigured) {
    warnings.push('MONGODB_DB is not set; defaulting database name to "ledgermind".');
  }
  if (!geminiConfigured) {
    missing.push('GEMINI_API_KEY');
  }
  if (!firebaseConfigured) {
    missing.push('FIREBASE_PROJECT_ID (or FIREBASE_SERVICE_ACCOUNT_JSON)');
  }

  if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim()) {
    try {
      JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
    } catch {
      missing.push('FIREBASE_SERVICE_ACCOUNT_JSON (invalid JSON)');
    }
  }

  return {
    ok: missing.length === 0,
    missing,
    warnings,
    details: {
      mongodb_uri_configured: mongoConfigured,
      mongodb_db_configured: mongoDbConfigured,
      mongodb_db_name: mongoDb || 'ledgermind',
      gemini_configured: geminiConfigured,
      gemini_model: geminiModel,
      firebase_configured: firebaseConfigured,
      firebase_project_id: firebaseProjectId,
      groq_configured: Boolean(process.env.GROQ_API_KEY?.trim()),
      hindsight_configured: Boolean(process.env.HINDSIGHT_API_KEY?.trim()),
    },
  };
}

let startupLogged = false;

export function runStartupEnvCheck(): EnvValidationResult {
  const status = getEnvStatus();
  if (!startupLogged) {
    startupLogged = true;
    if (status.missing.length > 0) {
      console.error(
        `[LedgerMind Startup Check] MISSING REQUIRED ENV VARS: ${status.missing.join(', ')}. Configure these in server Secrets / Vercel Environment Variables.`
      );
    } else {
      console.log(
        `[LedgerMind Startup Check] OK — MongoDB DB="${status.details.mongodb_db_name}", Gemini model="${status.details.gemini_model}", Firebase project="${status.details.firebase_project_id}".`
      );
    }
    for (const w of status.warnings) {
      console.warn(`[LedgerMind Startup Check] WARNING: ${w}`);
    }
  }
  return status;
}
