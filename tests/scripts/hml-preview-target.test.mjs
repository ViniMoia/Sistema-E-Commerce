import assert from 'node:assert/strict';
import test from 'node:test';
import guard from '../../scripts/lib/hml-preview-target.cjs';

const preview = {
  VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_REF: 'homologacao_teste',
  DATABASE_URL: 'postgresql://user:private@ep-blue-feather-b6l24gbu-pooler.c-2.sa-east-1.aws.neon.tech/neondb?sslmode=require',
  APP_MAINTENANCE_MODE: 'true',
};

test('preview de homologacao aceita somente o destino Neon fixado', () => {
  assert.equal(guard.verifyHmlPreviewTarget(preview), 'HML_PREVIEW_DATABASE_VERIFIED');
  assert.throws(() => guard.verifyHmlPreviewTarget({ ...preview,
    DATABASE_URL: 'postgresql://user:private@other.example/neondb?sslmode=require' }),
  /DATABASE_URL_NOT_HOMOLOGATION/);
  assert.throws(() => guard.verifyHmlPreviewTarget({ ...preview, VERCEL_GIT_COMMIT_REF: '' }),
    /PREVIEW_BRANCH_UNKNOWN/);
  assert.throws(() => guard.verifyHmlPreviewTarget({ ...preview, VERCEL_ENV: 'production' }),
    /HML_BRANCH_MUST_BE_PREVIEW/);
  assert.throws(() => guard.verifyHmlPreviewTarget({ ...preview,
    DIRECT_URL: 'postgresql://user:private@other.example/neondb?sslmode=require' }),
  /DIRECT_URL_NOT_HOMOLOGATION/);
  assert.throws(() => guard.verifyHmlPreviewTarget({ ...preview, APP_MAINTENANCE_MODE: 'false' }),
    /HML_PREVIEW_MAINTENANCE_REQUIRED/);
  assert.throws(() => guard.verifyHmlPreviewTarget({ ...preview, SMB_PRICE_IMPORT_ENABLED: '1' }),
    /HML_PREVIEW_NEW_WORKERS_MUST_BE_DISABLED/);
});

test('branch de passagem exige a mesma configuracao segura da homologacao', () => {
  const handoffPreview = { ...preview, VERCEL_GIT_COMMIT_REF: 'bloqueio_publicacao_smb' };
  assert.equal(guard.verifyHmlPreviewTarget(handoffPreview), 'HML_PREVIEW_DATABASE_VERIFIED');
  assert.throws(() => guard.verifyHmlPreviewTarget({ ...handoffPreview, DATABASE_URL: '' }),
    /DATABASE_URL_INVALID/);
  assert.throws(() => guard.verifyHmlPreviewTarget({ ...handoffPreview, APP_MAINTENANCE_MODE: '' }),
    /HML_PREVIEW_MAINTENANCE_REQUIRED/);
  assert.throws(() => guard.verifyHmlPreviewTarget({ ...handoffPreview, VERCEL_ENV: 'production' }),
    /HML_BRANCH_MUST_BE_PREVIEW/);
});
