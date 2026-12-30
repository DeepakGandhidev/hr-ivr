import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

vi.mock('@pratibha/prisma', () => ({ prisma: {} }));

let dir;
beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'pratibha-files-'));
  process.env.TENANT_ASSET_DIR = dir;
});
afterAll(async () => {
  delete process.env.TENANT_ASSET_DIR;
  await rm(dir, { recursive: true, force: true });
});

const pdf = (name, bytes = 'pdf-bytes') => ({ filename: name, contentType: 'application/pdf', content: Buffer.from(bytes) });

describe('keepableDocuments', () => {
  it('keeps PDFs and Word files, drops images, empty parts and oversize files', async () => {
    const { keepableDocuments, MAX_FILE_BYTES } = await import('../src/ingestion/fileStore.js');
    const kept = keepableDocuments([
      pdf('resume.pdf'),
      { filename: 'cover.docx', contentType: 'application/octet-stream', content: Buffer.from('x') },
      { filename: 'logo.png', contentType: 'image/png', content: Buffer.from('x') },
      { filename: 'empty.pdf', contentType: 'application/pdf', content: Buffer.alloc(0) },
      { filename: 'huge.pdf', contentType: 'application/pdf', content: Buffer.alloc(MAX_FILE_BYTES + 1) },
      { filename: 'noext', contentType: 'application/pdf', content: Buffer.from('x') },
    ]);
    expect(kept.map((a) => a.filename)).toEqual(['resume.pdf', 'cover.docx', 'noext']);
  });
});

describe('storeCandidateFiles', () => {
  it('writes under <tenant>/candidate-files with a random name and keeps the filename as a label', async () => {
    const { storeCandidateFiles } = await import('../src/ingestion/fileStore.js');
    const [f] = await storeCandidateFiles('tenant-a', [{ ...pdf('../../etc/passwd.pdf', 'hello'), isCv: true }]);
    expect(f.key).toMatch(/^tenant-a\/candidate-files\/[0-9a-f-]{36}\.pdf$/);
    expect(f.filename).toBe('../../etc/passwd.pdf');
    expect(f).toMatchObject({ contentType: 'application/pdf', size: 5, isCv: true });
    expect(await readFile(path.join(dir, f.key), 'utf8')).toBe('hello');
  });
});

describe('upsertCandidate keeps the documents', () => {
  function fakeDb(existing = null) {
    const calls = { create: null, update: null };
    return {
      calls,
      candidate: {
        findUnique: async () => null,
        findFirst: async () => existing,
        create: async ({ data }) => (calls.create = data),
        update: async ({ data }) => (calls.update = data),
      },
    };
  }

  it('stores every PDF of an email, marks the CV and points cvFileRef at it', async () => {
    const { upsertCandidate } = await import('../src/ingestion/createCandidate.js');
    const cv = pdf('resume.pdf');
    const extra = pdf('certificate.pdf');
    const db = fakeDb();
    await upsertCandidate(
      'tenant-a',
      { jobId: 'job-1', from: 'applicant@example.com', subject: 'Application', cvBuffer: cv.content, cvFilename: cv.filename, attachments: [cv, extra] },
      { client: db }
    );
    const files = db.calls.create.cvParsed.files;
    expect(files.map((f) => [f.filename, f.isCv])).toEqual([['resume.pdf', true], ['certificate.pdf', false]]);
    expect(db.calls.create.cvFileRef).toBe(files[0].key);
  });

  it('keeps the earlier files when the same person applies again', async () => {
    const { upsertCandidate } = await import('../src/ingestion/createCandidate.js');
    const earlier = { key: 'tenant-a/candidate-files/old.pdf', filename: 'old.pdf', isCv: true };
    const db = fakeDb({ id: 'c1', email: 'applicant@example.com', phoneE164: null, name: null, cvParsed: { files: [earlier] } });
    await upsertCandidate(
      'tenant-a',
      { jobId: 'job-1', from: 'applicant@example.com', attachments: [pdf('portfolio.pdf')] },
      { client: db }
    );
    expect(db.calls.update.cvParsed.files.map((f) => f.filename)).toEqual(['old.pdf', 'portfolio.pdf']);
  });

  it('stores an uploaded CV with no attachment list', async () => {
    const { upsertCandidate } = await import('../src/ingestion/createCandidate.js');
    const db = fakeDb();
    await upsertCandidate('tenant-a', { jobId: 'job-1', cvBuffer: Buffer.from('cv'), cvFilename: 'cv.pdf', intake: 'upload' }, { client: db });
    expect(db.calls.create.cvParsed.files).toHaveLength(1);
    expect(db.calls.create.cvFileRef).toBe(db.calls.create.cvParsed.files[0].key);
  });
});
