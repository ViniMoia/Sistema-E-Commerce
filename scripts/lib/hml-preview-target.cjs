const HML_HOST = 'ep-blue-feather-b6l24gbu.c-2.sa-east-1.aws.neon.tech';
const HML_POOLER_HOST = 'ep-blue-feather-b6l24gbu-pooler.c-2.sa-east-1.aws.neon.tech';
const HML_PREVIEW_BRANCHES = new Set(['homologacao_teste', 'bloqueio_publicacao_smb']);

function verifyHmlPreviewTarget(env) {
  if (env.VERCEL !== '1' && !env.VERCEL_ENV) return 'LOCAL_BUILD';
  if (!env.VERCEL_ENV) throw new Error('VERCEL_ENV_MISSING');
  if (HML_PREVIEW_BRANCHES.has(env.VERCEL_GIT_COMMIT_REF) && env.VERCEL_ENV !== 'preview') {
    throw new Error('HML_BRANCH_MUST_BE_PREVIEW');
  }
  if (env.VERCEL_ENV !== 'preview') return 'OTHER_ENVIRONMENT';
  if (!env.VERCEL_GIT_COMMIT_REF) throw new Error('PREVIEW_BRANCH_UNKNOWN');
  if (!HML_PREVIEW_BRANCHES.has(env.VERCEL_GIT_COMMIT_REF)) return 'OTHER_PREVIEW_BRANCH';

  for (const name of ['DATABASE_URL', 'DIRECT_URL', 'DATABASE_URL_UNPOOLED']) {
    if (name !== 'DATABASE_URL' && !env[name]) continue;
    let url;
    try { url = new URL(env[name]); } catch { throw new Error(`${name}_INVALID`); }
    if (url.protocol !== 'postgresql:' || ![HML_HOST, HML_POOLER_HOST].includes(url.hostname) ||
        url.pathname !== '/neondb' || url.searchParams.get('sslmode') !== 'require') {
      throw new Error(`${name}_NOT_HOMOLOGATION`);
    }
  }
  if (env.APP_MAINTENANCE_MODE !== 'true') throw new Error('HML_PREVIEW_MAINTENANCE_REQUIRED');
  if (env.SMB_PRICE_IMPORT_ENABLED === '1' ||
      env.NUVEMSHOP_CATALOG_WORKER_ENABLED === 'true' ||
      env.NUVEMSHOP_CATALOG_RECONCILE_ENABLED === 'true') {
    throw new Error('HML_PREVIEW_NEW_WORKERS_MUST_BE_DISABLED');
  }
  return 'HML_PREVIEW_DATABASE_VERIFIED';
}

module.exports = { verifyHmlPreviewTarget };
