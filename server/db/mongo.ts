import { MongoClient, type ClientSession, type Collection, type Db, type Document } from 'mongodb';

export interface MongoCache {
  client: MongoClient | null;
  clientPromise: Promise<MongoClient> | null;
  indexesPromise: Promise<void> | null;
  uri: string | null;
}

declare global {
  var __ledgermindMongo: MongoCache | undefined;
}

const cache: MongoCache = globalThis.__ledgermindMongo || {
  client: null,
  clientPromise: null,
  indexesPromise: null,
  uri: null,
};
globalThis.__ledgermindMongo = cache;

export function roundMoney(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export const COLLECTIONS = {
  users: 'users',
  vendors: 'vendors',
  invoices: 'invoices',
  purchase_orders: 'purchase_orders',
  goods_receipts: 'goods_receipts',
  payments: 'payments',
  anomalies: 'anomalies',
  vendor_memory: 'vendor_memory',
  review_cases: 'review_cases',
  audit_logs: 'audit_logs',
  settings: 'settings',
  chats: 'chats',
  healthchecks: '_healthchecks',
} as const;

export async function getMongoClient(): Promise<MongoClient> {
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) {
    const err = new Error(
      'MONGODB_URI is not configured. Set MONGODB_URI and MONGODB_DB in your Vercel / server environment variables.'
    );
    (err as Error & { status?: number }).status = 503;
    throw err;
  }

  if (cache.client && cache.uri === uri) {
    return cache.client;
  }

  if (!cache.clientPromise || cache.uri !== uri) {
    cache.uri = uri;
    cache.indexesPromise = null;
    const client = new MongoClient(uri, {
      maxPoolSize: 10,
      minPoolSize: 0,
      serverSelectionTimeoutMS: 8000,
      connectTimeoutMS: 8000,
    });
    cache.clientPromise = client.connect().then((connected) => {
      cache.client = connected;
      return connected;
    });
  }

  try {
    return await cache.clientPromise;
  } catch (err) {
    cache.client = null;
    cache.clientPromise = null;
    cache.indexesPromise = null;
    throw err;
  }
}

export async function getMongoDb(): Promise<Db> {
  const client = await getMongoClient();
  const dbName = process.env.MONGODB_DB?.trim() || 'ledgermind';
  const db = client.db(dbName);
  if (!cache.indexesPromise) {
    cache.indexesPromise = ensureMongoIndexes(db).catch((err) => {
      cache.indexesPromise = null;
      throw err;
    });
  }
  await cache.indexesPromise;
  return db;
}

export async function ensureMongoIndexes(db: Db): Promise<void> {
  await Promise.all([
    db.collection(COLLECTIONS.users).createIndex({ uid: 1 }, { unique: true, name: 'uid_unique' }),

    db.collection(COLLECTIONS.vendors).createIndex({ userId: 1, id: 1 }, { unique: true, name: 'user_vendor_id_unique' }),
    db.collection(COLLECTIONS.vendors).createIndex({ userId: 1, vendorId: 1 }, { name: 'user_vendor_lookup' }),

    db.collection(COLLECTIONS.invoices).createIndex(
      { userId: 1, vendorId: 1, invoiceNumber: 1 },
      {
        unique: true,
        name: 'user_vendor_invoice_unique',
        partialFilterExpression: {
          userId: { $type: 'string' },
          vendorId: { $type: 'string' },
          invoiceNumber: { $type: 'string' },
        },
      }
    ),
    db.collection(COLLECTIONS.invoices).createIndex({ userId: 1, id: 1 }, { unique: true, name: 'user_invoice_id_unique' }),
    db.collection(COLLECTIONS.invoices).createIndex({ userId: 1, status: 1 }, { name: 'user_invoice_status' }),
    db.collection(COLLECTIONS.invoices).createIndex({ userId: 1, normalized_invoice_no: 1 }, { name: 'user_invoice_norm_no' }),

    db.collection(COLLECTIONS.purchase_orders).createIndex({ userId: 1, po_number: 1 }, { unique: true, name: 'user_po_unique' }),
    db.collection(COLLECTIONS.purchase_orders).createIndex({ userId: 1, vendorId: 1 }, { name: 'user_po_vendor' }),

    db.collection(COLLECTIONS.goods_receipts).createIndex({ userId: 1, grn_number: 1 }, { unique: true, name: 'user_grn_unique' }),
    db.collection(COLLECTIONS.goods_receipts).createIndex({ userId: 1, po_number: 1 }, { name: 'user_grn_po' }),
    db.collection(COLLECTIONS.goods_receipts).createIndex({ userId: 1, vendorId: 1 }, { name: 'user_grn_vendor' }),

    db.collection(COLLECTIONS.payments).createIndex({ userId: 1, id: 1 }, { unique: true, name: 'user_payment_unique' }),
    db.collection(COLLECTIONS.payments).createIndex({ userId: 1, vendorId: 1 }, { name: 'user_payment_vendor' }),

    db.collection(COLLECTIONS.anomalies).createIndex({ userId: 1, id: 1 }, { unique: true, name: 'user_anomaly_unique' }),
    db.collection(COLLECTIONS.anomalies).createIndex({ userId: 1, invoice_id: 1 }, { name: 'user_anomaly_invoice' }),
    db.collection(COLLECTIONS.anomalies).createIndex({ userId: 1, vendorId: 1 }, { name: 'user_anomaly_vendor' }),

    db.collection(COLLECTIONS.vendor_memory).createIndex({ userId: 1, id: 1 }, { unique: true, name: 'user_memory_unique' }),
    db.collection(COLLECTIONS.vendor_memory).createIndex({ userId: 1, vendorId: 1 }, { name: 'user_memory_vendor' }),
    db.collection(COLLECTIONS.vendor_memory).createIndex({ userId: 1, memory_type: 1 }, { name: 'user_memory_type' }),

    db.collection(COLLECTIONS.review_cases).createIndex({ userId: 1, id: 1 }, { unique: true, name: 'user_review_unique' }),
    db.collection(COLLECTIONS.review_cases).createIndex({ userId: 1, invoice_id: 1 }, { name: 'user_review_invoice' }),

    db.collection(COLLECTIONS.audit_logs).createIndex({ userId: 1, id: 1 }, { unique: true, name: 'user_audit_unique' }),
    db.collection(COLLECTIONS.audit_logs).createIndex({ userId: 1, created_at: -1 }, { name: 'user_audit_created' }),

    db.collection(COLLECTIONS.settings).createIndex({ userId: 1, key: 1 }, { unique: true, name: 'user_settings_key_unique' }),

    db.collection(COLLECTIONS.chats).createIndex({ userId: 1, id: 1 }, { unique: true, name: 'user_chat_unique' }),
    db.collection(COLLECTIONS.chats).createIndex({ userId: 1, updatedAt: -1 }, { name: 'user_chat_updated' }),
  ]);
}

export async function withMongoTransaction<T>(
  fn: (session: ClientSession | undefined) => Promise<T>
): Promise<T> {
  const client = await getMongoClient();
  const session = client.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await fn(session);
    });
    return result;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Single-node local Mongo instances without replica set cannot use multi-doc transactions;
    // MongoDB Atlas supports transactions natively, and this provides safe compatibility.
    if (
      msg.includes('Transaction numbers are only allowed on a replica set') ||
      msg.includes('sessions are not supported')
    ) {
      return await fn(undefined);
    }
    throw err;
  } finally {
    await session.endSession();
  }
}

export function stripMongoId<T extends Document>(doc: T | null): Omit<T, '_id'> | null {
  if (!doc) return null;
  const { _id, ...rest } = doc;
  void _id;
  return rest as Omit<T, '_id'>;
}

export function col<T extends Document = Document>(db: Db, name: string): Collection<T> {
  return db.collection<T>(name);
}
