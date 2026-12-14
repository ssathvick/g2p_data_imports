import 'server-only';
import { DatabaseSync } from 'node:sqlite';
import { mapRows, type Batch, type BatchSummary, type RowConflict, type Source, type Status } from './model';

let connection: DatabaseSync | undefined;

const receipt = { confirmed: 0, awaiting: 1, recovering: 2 };

function db() {
    const file = process.env.DATA_IMPORTS_DB;
    if (!file) throw new Error('Data Imports storage is unavailable.');
    if (!connection) {
        connection = new DatabaseSync(file);
        connection.exec(`
            PRAGMA busy_timeout = 5000;
            PRAGMA journal_mode = WAL;
            CREATE TABLE IF NOT EXISTS import_sources (
                id TEXT PRIMARY KEY, version INTEGER NOT NULL, payload TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS import_batches (
                id TEXT PRIMARY KEY, owner TEXT NOT NULL, version INTEGER NOT NULL,
                status TEXT NOT NULL, updated TEXT NOT NULL, payload TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS import_batches_owner ON import_batches(owner, updated DESC);
            CREATE INDEX IF NOT EXISTS import_batches_row_scope ON import_batches(json_extract(payload, '$.source.id'), status);
            CREATE UNIQUE INDEX IF NOT EXISTS import_batches_fetch_request
                ON import_batches(owner, json_extract(payload, '$.source.id'), json_extract(payload, '$.fetchRequestId'))
                WHERE json_extract(payload, '$.fetchRequestId') IS NOT NULL;
            CREATE UNIQUE INDEX IF NOT EXISTS import_batches_fetch_successor
                ON import_batches(owner, json_extract(payload, '$.source.id'), json_extract(payload, '$.previousFetchBatchId'))
                WHERE json_extract(payload, '$.previousFetchBatchId') IS NOT NULL;
            CREATE TABLE IF NOT EXISTS import_fetch_receipts (
                owner TEXT NOT NULL, source_id TEXT NOT NULL, request_id TEXT NOT NULL,
                batch_id TEXT NOT NULL, awaiting_confirmation INTEGER NOT NULL,
                PRIMARY KEY (owner, source_id, request_id)
            );
            DROP INDEX IF EXISTS import_fetch_receipts_current;
            DROP INDEX IF EXISTS import_fetch_receipts_unconfirmed;
            CREATE INDEX IF NOT EXISTS import_fetch_receipts_active
                ON import_fetch_receipts(owner, source_id) WHERE awaiting_confirmation IN (${receipt.awaiting}, ${receipt.recovering});
        `);
    }
    return connection;
}

function decode<T>(row: { payload?: unknown } | undefined): T | undefined {
    return row ? JSON.parse(String(row.payload)) as T : undefined;
}

export function sources() {
    return db().prepare('SELECT payload FROM import_sources ORDER BY rowid').all()
        .map(row => decode<Source>(row)!);
}

export function sourceById(id: string) {
    return decode<Source>(db().prepare('SELECT payload FROM import_sources WHERE id = ?').get(id));
}

export function saveSource(source: Source, expected: number) {
    const sql = expected === 0
        ? 'INSERT INTO import_sources (version, payload, id) VALUES (?, ?, ?) ON CONFLICT DO NOTHING'
        : 'UPDATE import_sources SET version = ?, payload = ? WHERE id = ? AND version = ?';
    const values = [source.version, JSON.stringify(source), source.id];
    return db().prepare(sql).run(...(expected ? [...values, expected] : values)).changes === 1;
}

export function batchById(id: string) {
    return decode<Batch>(db().prepare('SELECT payload FROM import_batches WHERE id = ?').get(id));
}

export function rowConflicts(batch: Batch, visibleOwner?: string): RowConflict[] {
    if (!['draft', 'returned', 'review', 'approved', 'retry'].includes(batch.status)) return [];
    const { source } = batch;
    const current = mapRows(source, batch.columns, batch.rows).included;
    const keys = new Set(current.flatMap(row => row.key ? [row.key] : []));
    if (!keys.size) return [];
    const conflicts = new Map<string, Omit<RowConflict, 'line'>>();
    const claims = db().prepare(`
        SELECT payload FROM import_batches
        WHERE json_extract(payload, '$.source.id') = ?
            AND status IN ('sending', 'unconfirmed', 'queued', 'partial', 'failed', 'received')
            AND id <> ? AND json_extract(payload, '$.source.registerId') = ?
            AND json_extract(payload, '$.source.templateId') = ? AND json_extract(payload, '$.source.key') = ?
    `).iterate(source.id, batch.id, source.registerId, source.templateId, source.key);
    for (const stored of claims) {
        const prior = decode<Batch>(stored)!;
        const logged = new Set(prior.nativeRows);
        const terminal = prior.status === 'partial' || prior.status === 'failed';
        // Only a tracked job can distinguish an unsaved row from a saved row
        // whose official receipt was never written.
        const exact = prior.nativeRowSaveTracking && prior.nativeRowEvidence && (prior.ingested ?? 0) <= logged.size;
        for (const row of mapRows(prior.source, prior.columns, prior.rows).included) {
            if (!row.key || !keys.has(row.key) || conflicts.get(row.key)?.state === 'received') continue;
            const received = prior.status === 'received' || logged.has(row.line);
            if (!received && terminal && exact) continue;
            conflicts.set(row.key, {
                state: received ? 'received' : terminal ? 'unconfirmed' : 'pending',
                batchId: !visibleOwner || prior.owner === visibleOwner ? prior.id : undefined,
            });
        }
    }
    return current.flatMap(row => {
        const conflict = row.key ? conflicts.get(row.key) : undefined;
        return conflict ? [{ line: row.line, ...conflict }] : [];
    });
}

export function batchForFetch(owner: string, sourceId: string, requestId: string) {
    return decode<Batch>(db().prepare(
        "SELECT payload FROM import_batches WHERE owner = ? AND json_extract(payload, '$.source.id') = ? AND json_extract(payload, '$.fetchRequestId') = ?"
    ).get(owner, sourceId, requestId)) ?? decode<Batch>(db().prepare(`
        SELECT b.payload FROM import_fetch_receipts f
        JOIN import_batches b ON b.id = f.batch_id AND b.owner = f.owner
        WHERE f.owner = ? AND f.source_id = ? AND f.request_id = ?
    `).get(owner, sourceId, requestId));
}

export function batchTransaction<T>(operation: () => T): T {
    const store = db();
    store.exec('BEGIN IMMEDIATE');
    try {
        const result = operation();
        store.exec('COMMIT');
        return result;
    } catch (error) {
        store.exec('ROLLBACK');
        throw error;
    }
}

function markFetchRecovered(owner: string, sourceId: string, batchId: string) {
    db().prepare(`
        UPDATE import_fetch_receipts SET awaiting_confirmation = ?
        WHERE owner = ? AND source_id = ? AND batch_id = ? AND awaiting_confirmation = ?
    `).run(receipt.recovering, owner, sourceId, batchId, receipt.awaiting);
}

function bindFetch(owner: string, sourceId: string, requestId: string, batch: Batch) {
    markFetchRecovered(owner, sourceId, batch.id);
    db().prepare(`
        INSERT INTO import_fetch_receipts (owner, source_id, request_id, batch_id, awaiting_confirmation)
        VALUES (?, ?, ?, ?, ?)
    `).run(owner, sourceId, requestId, batch.id, receipt.confirmed);
    return batch;
}

export const chooseFetchBatch = 'choose-batch';

function recoverFetch(owner: string, sourceId: string, requestId: string, startAfter?: string): Batch | typeof chooseFetchBatch | undefined {
    const exact = batchForFetch(owner, sourceId, requestId);
    if (exact) {
        if (startAfter && exact.previousFetchBatchId !== startAfter) return chooseFetchBatch;
        markFetchRecovered(owner, sourceId, exact.id);
        return exact;
    }
    if (startAfter) {
        const successor = decode<Batch>(db().prepare(`
            SELECT payload FROM import_batches
            WHERE owner = ? AND json_extract(payload, '$.source.id') = ?
                AND json_extract(payload, '$.previousFetchBatchId') = ?
        `).get(owner, sourceId, startAfter));
        // Each original batch can have one separate follow-up.
        return successor ? bindFetch(owner, sourceId, requestId, successor) : undefined;
    }
    // An unlinked browser needs a batch reference when more than one existing import could match.
    const candidates = db().prepare(`
        WITH active_followups AS (
            SELECT id, json_extract(payload, '$.previousFetchBatchId') AS original_id FROM import_batches
            WHERE owner = ? AND json_extract(payload, '$.source.id') = ? AND status <> 'received'
                AND json_extract(payload, '$.previousFetchBatchId') IS NOT NULL
        )
        SELECT id FROM active_followups
        UNION
        SELECT original.id FROM active_followups f
        JOIN import_batches original ON original.id = f.original_id AND original.owner = ?
        WHERE original.status <> 'received'
        UNION
        SELECT batch_id FROM import_fetch_receipts
        WHERE owner = ? AND source_id = ? AND awaiting_confirmation IN (${receipt.awaiting}, ${receipt.recovering})
        LIMIT 2
    `).all(owner, sourceId, owner, owner, sourceId) as { id: string }[];
    if (candidates.length > 1) return chooseFetchBatch;
    if (!candidates.length) return;
    const batch = batchById(candidates[0].id);
    if (batch) return bindFetch(owner, sourceId, requestId, batch);
}

export function recoverFetchedBatch(owner: string, sourceId: string, requestId: string, startAfter?: string) {
    return batchTransaction(() => recoverFetch(owner, sourceId, requestId, startAfter));
}

export function saveTrackedFetch(batch: Batch, requestId: string, startAfter?: string) {
    // Save the batch and its confirmation state together, and recheck after fetching the file.
    return batchTransaction(() => {
        const existing = recoverFetch(batch.owner, batch.source.id, requestId, startAfter);
        if (existing) return existing;
        if (startAfter) {
            db().prepare(`
                UPDATE import_fetch_receipts SET awaiting_confirmation = ?
                WHERE owner = ? AND source_id = ? AND batch_id = ?
                    AND awaiting_confirmation IN (${receipt.awaiting}, ${receipt.recovering})
            `).run(receipt.confirmed, batch.owner, batch.source.id, startAfter);
        }
        if (!saveBatch(batch, 0)) throw new Error('The import batch could not be saved.');
        db().prepare(`
            INSERT INTO import_fetch_receipts (owner, source_id, request_id, batch_id, awaiting_confirmation)
            VALUES (?, ?, ?, ?, ?)
        `).run(batch.owner, batch.source.id, requestId, batch.id, receipt.awaiting);
    });
}

export function confirmFetchedBatch(owner: string, sourceId: string, batchId: string, reopened = false) {
    db().prepare(`
        UPDATE import_fetch_receipts SET awaiting_confirmation = ?
        WHERE owner = ? AND source_id = ? AND batch_id = ? AND awaiting_confirmation = ?
    `).run(reopened ? receipt.recovering : receipt.confirmed, owner, sourceId, batchId, receipt.awaiting);
}

export function batches(owner: string | null, omitDrafts: boolean, statuses: Status[], offset: number) {
    const rules: string[] = [];
    const values: string[] = [];
    if (owner) { rules.push('owner = ?'); values.push(owner); }
    if (omitDrafts) rules.push("status <> 'draft'");
    const visible = rules.length ? `WHERE ${rules.join(' AND ')}` : '';
    const stats = db().prepare(`SELECT status, COUNT(*) AS count FROM import_batches ${visible} GROUP BY status`).all(...values);
    if (statuses.length) {
        rules.push(`status IN (${statuses.map(() => '?').join(', ')})`);
        values.push(...statuses);
    }
    const where = rules.length ? `WHERE ${rules.join(' AND ')}` : '';
    const records = db().prepare(`
        SELECT id, status, updated,
            json_extract(payload, '$.fileName') AS fileName,
            json_extract(payload, '$.ownerName') AS ownerName,
            json_extract(payload, '$.source.name') AS sourceName,
            json_extract(payload, '$.previousFetchBatchId') AS previousFetchBatchId,
            json_array_length(payload, '$.rows') AS count,
            json_extract(payload, '$.nativeId') AS nativeId,
            json_extract(payload, '$.found') AS found,
            json_extract(payload, '$.ingested') AS ingested,
            json_extract(payload, '$.attempts') AS attempts
        FROM import_batches ${where} ORDER BY updated DESC, id LIMIT 21 OFFSET ?
    `).all(...values, offset) as unknown as BatchSummary[];
    return { records, counts: Object.fromEntries(stats.map(row => [String(row.status), Number(row.count)])) as Partial<Record<Status, number>> };
}

export function saveBatch(batch: Batch, expected: number) {
    const updated = batch.events.at(-1)!.at;
    const values = [batch.version, batch.status, updated, JSON.stringify(batch), batch.id];
    if (expected === 0) {
        return db().prepare('INSERT INTO import_batches (version, status, updated, payload, id, owner) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING')
            .run(...values, batch.owner).changes === 1;
    }
    return db().prepare('UPDATE import_batches SET version = ?, status = ?, updated = ?, payload = ? WHERE id = ? AND version = ?')
        .run(...values, expected).changes === 1;
}
