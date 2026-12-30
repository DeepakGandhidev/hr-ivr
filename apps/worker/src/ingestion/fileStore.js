import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Keeping the documents an application arrived with: the CV and any other
 * PDF or Word file (cover letter, certificates, portfolio).
 *
 * Same disk, same key shape (`<tenantId>/<prefix>/<uuid>.<ext>`) as the web
 * app's storage driver (apps/web/src/lib/storage.ts), so the portal's
 * tenant-scoped file route reads what this writes. The sender's filename is
 * kept only as a label in the database; it never reaches the filesystem.
 */

const ROOT = () => process.env.TENANT_ASSET_DIR ?? '/var/agents/pratibha-assets';

export const CANDIDATE_FILE_PREFIX = 'candidate-files';

/** Per file. A larger "CV" is a scan of a scan, or not a CV. */
export const MAX_FILE_BYTES = 15 * 1024 * 1024;

/** Per application. Ten documents is already a generous dossier. */
export const MAX_FILES = 10;

const TYPES = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

/** pdf / doc / docx from the filename, else from the declared type; null for anything else. */
export function documentKind(attachment) {
  const name = String(attachment?.filename ?? '').toLowerCase();
  const ext = name.match(/\.([a-z0-9]+)$/)?.[1];
  if (ext && TYPES[ext]) return ext;
  const declared = String(attachment?.contentType ?? '').toLowerCase();
  return Object.keys(TYPES).find((k) => TYPES[k] === declared) ?? null;
}

/**
 * The attachments worth keeping: documents only (signature images and inline
 * logos are noise), non-empty, under the size limit, at most MAX_FILES.
 */
export function keepableDocuments(attachments = []) {
  return attachments
    .filter((a) => a && a.content && a.content.length > 0 && a.content.length <= MAX_FILE_BYTES)
    .filter((a) => a.contentDisposition !== 'inline' || documentKind(a) === 'pdf')
    .filter((a) => documentKind(a))
    .slice(0, MAX_FILES);
}

function resolveWithinRoot(key) {
  const root = path.resolve(ROOT());
  const full = path.resolve(root, key);
  if (!full.startsWith(root + path.sep)) throw new Error('Refusing a storage key that escapes the asset root');
  return full;
}

/**
 * Write the documents and describe them for `cvParsed.files`. A file that
 * cannot be written is left out (and logged) rather than failing the intake:
 * the candidate matters more than the copy of their certificate.
 *
 * @param {string} tenantId
 * @param {Array<{content: Buffer, filename?: string, contentType?: string, isCv?: boolean}>} documents
 */
export async function storeCandidateFiles(tenantId, documents = []) {
  const stored = [];
  for (const doc of documents.slice(0, MAX_FILES)) {
    const kind = documentKind(doc);
    if (!kind || !doc.content?.length || doc.content.length > MAX_FILE_BYTES) continue;
    const key = `${tenantId}/${CANDIDATE_FILE_PREFIX}/${randomUUID()}.${kind}`;
    try {
      const full = resolveWithinRoot(key);
      await mkdir(path.dirname(full), { recursive: true });
      await writeFile(full, doc.content);
      stored.push({
        key,
        filename: String(doc.filename || `document.${kind}`).slice(0, 200),
        contentType: TYPES[kind],
        size: doc.content.length,
        isCv: Boolean(doc.isCv),
      });
    } catch (error) {
      console.error('Could not store a candidate file', { tenantId, kind, error: error?.message });
    }
  }
  return stored;
}
