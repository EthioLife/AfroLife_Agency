import { isAbsolute, relative, resolve, sep, win32 } from 'node:path';

export interface RuntimeConfig {
  isProduction: boolean;
  mfiPilotEnabled: boolean;
  sessionIdleTimeoutMinutes: number;
  legacyImmediateLeasesEnabled: boolean;
  enabledModules: WorkspaceModule[];
  adminPortal?: AdminPortalConfig;
}

export interface AdminPortalConfig {
  url: string;
  hostname: string;
  pathname: string;
}

type Environment = Record<string, string | undefined>;

export function adminPortalConfig(env: Environment): AdminPortalConfig | undefined {
  const configuredUrl = env.ADMIN_PORTAL_URL?.trim();
  if (!configuredUrl) return undefined;

  let url: URL;
  try {
    url = new URL(configuredUrl);
  } catch {
    throw new Error('ADMIN_PORTAL_URL must be an absolute HTTPS origin.');
  }

  const hostname = url.hostname.toLowerCase();
  const pathname = url.pathname.replace(/\/$/, '') || '/';
  const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(hostname);
  if (
    url.username
    || url.password
    || !['/', '/admin'].includes(pathname)
    || url.search
    || url.hash
    || (url.protocol !== 'https:' && !(env.NODE_ENV !== 'production' && isLoopback && url.protocol === 'http:'))
    || (env.NODE_ENV === 'production'
      && (!hostname.includes('.') || isLoopback || /^(?:[^.]+\.)*example\.(?:com|org|net)$/i.test(hostname)))
  ) {
    throw new Error('ADMIN_PORTAL_URL must be a standalone HTTPS origin (HTTP is allowed only for local development).');
  }

  return { url: `${url.origin}${pathname === '/' ? '' : pathname}`, hostname, pathname };
}

export function isAdminPortalHost(hostname: string, config?: AdminPortalConfig): boolean {
  return Boolean(config && hostname.toLowerCase().replace(/\.$/, '') === config.hostname);
}

export function isAdminPortalRequest(hostname: string, pathname: string, config?: AdminPortalConfig): boolean {
  if (!config || !isAdminPortalHost(hostname, config)) return false;
  return config.pathname === '/'
    || pathname === config.pathname
    || pathname.startsWith(`${config.pathname}/`);
}

export interface PrivateObjectStorageConfig {
  accessKeyId: string;
  bucket: string;
  endpoint: string;
  healthCheckObjectKey?: string;
  region: string;
  secretAccessKey: string;
  sessionToken?: string;
}

export function privateObjectStorageConfig(env: Environment): PrivateObjectStorageConfig | undefined {
  const bucket = env.S3_BUCKET?.trim() || env.AWS_S3_BUCKET?.trim();
  const endpoint = env.S3_ENDPOINT?.trim()
    || env.AWS_ENDPOINT_URL_S3?.trim()
    || env.AWS_ENDPOINT_URL?.trim();
  const accessKeyId = env.AWS_ACCESS_KEY_ID?.trim() || env.S3_ACCESS_KEY_ID?.trim();
  const secretAccessKey = env.AWS_SECRET_ACCESS_KEY?.trim() || env.S3_SECRET_ACCESS_KEY?.trim();
  const healthCheckObjectKey = env.S3_HEALTHCHECK_OBJECT_KEY?.trim() || undefined;
  if (![bucket, endpoint, accessKeyId, secretAccessKey, healthCheckObjectKey].some(Boolean)) return undefined;
  if (!bucket || !endpoint || !accessKeyId || !secretAccessKey) {
    throw new Error('Private object storage requires a bucket, endpoint, access key, and secret key.');
  }
  if (healthCheckObjectKey && !/^[0-9a-f-]{36}$/i.test(healthCheckObjectKey)) {
    throw new Error('S3_HEALTHCHECK_OBJECT_KEY must be a UUID object key.');
  }
  if (!/^(?=.{3,63}$)[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(bucket)) {
    throw new Error('S3_BUCKET must be a valid lowercase S3 bucket name.');
  }

  let parsedEndpoint: URL;
  try {
    parsedEndpoint = new URL(endpoint);
  } catch {
    throw new Error('S3_ENDPOINT must be an absolute HTTP(S) URL.');
  }
  if (
    !['http:', 'https:'].includes(parsedEndpoint.protocol)
    || parsedEndpoint.username
    || parsedEndpoint.password
    || parsedEndpoint.search
    || parsedEndpoint.hash
  ) {
    throw new Error('S3_ENDPOINT must be an absolute HTTP(S) URL without embedded credentials or query values.');
  }
  if (env.NODE_ENV === 'production' && parsedEndpoint.protocol !== 'https:') {
    throw new Error('S3_ENDPOINT must use HTTPS in production.');
  }

  const region = env.AWS_REGION?.trim()
    || env.AWS_DEFAULT_REGION?.trim()
    || env.S3_REGION?.trim()
    || 'us-east-1';
  if (!/^[a-zA-Z0-9-]+$/.test(region)) throw new Error('AWS_REGION must be a valid region identifier.');

  return {
    accessKeyId,
    bucket,
    endpoint,
    healthCheckObjectKey,
    region,
    secretAccessKey,
    sessionToken: env.AWS_SESSION_TOKEN?.trim() || undefined,
  };
}

export const WORKSPACE_MODULES = [
  'leads', 'workers', 'requests', 'learning', 'properties', 'marketplace',
  'contracts', 'commissions', 'agents', 'rent', 'mfi', 'accounting',
  'edir', 'insurance', 'privacy', 'global-bi',
] as const;
export type WorkspaceModule = typeof WORKSPACE_MODULES[number];

const WORKSPACE_MODULE_SERVICES: Readonly<Record<WorkspaceModule, string>> = Object.freeze({
  leads: 'agency',
  workers: 'workforce',
  requests: 'staffing',
  learning: 'learning',
  properties: 'property',
  marketplace: 'marketplace',
  contracts: 'agency',
  commissions: 'agency',
  agents: 'agency',
  rent: 'property',
  mfi: 'sacco_mfi',
  accounting: 'accounting',
  edir: 'edir',
  insurance: 'insurance',
  privacy: 'privacy',
  'global-bi': 'global_bi',
});

export function workspaceModulesForServices(
  enabledModules: readonly WorkspaceModule[],
  serviceKeys: readonly string[],
): WorkspaceModule[] {
  const services = new Set(serviceKeys);
  return enabledModules.filter((module) => services.has(WORKSPACE_MODULE_SERVICES[module]));
}

const WORKSPACE_MODULE_STATUS_SERVICES: Partial<Record<WorkspaceModule, string>> = Object.freeze({
  workers: 'workforce-management',
  requests: 'staffing',
  properties: 'property-management',
  rent: 'property-management',
  mfi: 'mfi',
  accounting: 'accounting',
  edir: 'edir',
  insurance: 'insurance',
  'global-bi': 'global-bi',
});

export function workspaceModulesAvailableForServices(
  enabledModules: readonly WorkspaceModule[],
  services: readonly { id: string; status: string }[],
  options: { mfiPilotEnabled: boolean; accountingServiceId: string },
): WorkspaceModule[] {
  const statuses = new Map(services.map(({ id, status }) => [id, status]));
  return enabledModules.filter((module) => {
    if (module === 'mfi' && !options.mfiPilotEnabled) return false;
    const serviceId = module === 'accounting'
      ? options.accountingServiceId
      : WORKSPACE_MODULE_STATUS_SERVICES[module];
    if (!serviceId) return true;
    const status = statuses.get(serviceId);
    return status === 'available' || status === 'integrated';
  });
}

const isPlaceholder = (value: string) => /^(replace|change|example|your[_-])/i.test(value);

export function enabledWorkspaceModules(env: Environment): WorkspaceModule[] {
  const configured = env.AFROLIFE_ENABLED_MODULES?.trim();
  if (!configured) return [...WORKSPACE_MODULES];

  const modules = configured.split(',').map((module) => module.trim()).filter(Boolean);
  const unknown = modules.filter((module) => !WORKSPACE_MODULES.includes(module as WorkspaceModule));
  if (unknown.length) {
    throw new Error(`AFROLIFE_ENABLED_MODULES contains unknown module(s): ${unknown.join(', ')}`);
  }
  if (new Set(modules).size !== modules.length) {
    throw new Error('AFROLIFE_ENABLED_MODULES must not contain duplicate modules');
  }
  return modules as WorkspaceModule[];
}

export function sessionIdleTimeoutMinutes(env: Environment): number {
  const timeout = Number(env.SESSION_IDLE_TIMEOUT_MINUTES ?? 30);
  if (!Number.isInteger(timeout) || timeout < 5 || timeout > 480) {
    throw new Error('SESSION_IDLE_TIMEOUT_MINUTES must be an integer between 5 and 480');
  }
  return timeout;
}

export function legacyImmediateLeasesEnabled(env: Environment): boolean {
  const setting = env.LEGACY_IMMEDIATE_LEASES_ENABLED;
  if (setting !== undefined && !['0', '1'].includes(setting)) {
    throw new Error('LEGACY_IMMEDIATE_LEASES_ENABLED must be 0 or 1');
  }
  return setting === undefined ? env.NODE_ENV !== 'production' : setting === '1';
}

function validateInsuranceServiceCutover(env: Environment) {
  const serviceUrl = env.INSURANCE_SERVICE_URL?.trim();
  const readiness = env.INSURANCE_SERVICE_CUTOVER_READY;
  if (readiness !== undefined && !['0', '1'].includes(readiness)) {
    throw new Error('INSURANCE_SERVICE_CUTOVER_READY must be 0 or 1');
  }
  if (serviceUrl && readiness !== '1') {
    throw new Error('INSURANCE_SERVICE_CUTOVER_READY=1 is required before enabling the Insurance service gateway');
  }
  if (readiness === '1' && !serviceUrl) {
    throw new Error('INSURANCE_SERVICE_URL is required when Insurance service cutover readiness is enabled');
  }
}

const agencyServiceCutovers: Array<{ label: string; url: string; secret: string; readiness?: string }> = [
  {
    label: 'AfroLife Edir',
    url: 'EDIR_SERVICE_URL',
    secret: 'EDIR_GATEWAY_SECRET',
  },
  {
    label: 'Internal Accounting',
    url: 'ACCOUNTING_SERVICE_URL',
    secret: 'ACCOUNTING_GATEWAY_SECRET',
  },
  {
    label: 'Subscriber Accounting',
    url: 'ACCOUNTING_SUBSCRIBER_SERVICE_URL',
    secret: 'ACCOUNTING_SUBSCRIBER_GATEWAY_SECRET',
  },
  {
    label: 'Workforce Management',
    url: 'WORKER_MANAGEMENT_SERVICE_URL',
    secret: 'WORKER_MANAGEMENT_GATEWAY_SECRET',
    readiness: 'WORKER_MANAGEMENT_SERVICE_CUTOVER_READY',
  },
  {
    label: 'Staffing',
    url: 'STAFFING_SERVICE_URL',
    secret: 'STAFFING_GATEWAY_SECRET',
    readiness: 'STAFFING_SERVICE_CUTOVER_READY',
  },
  {
    label: 'Property Management',
    url: 'PROPERTY_MANAGEMENT_SERVICE_URL',
    secret: 'PROPERTY_MANAGEMENT_GATEWAY_SECRET',
    readiness: 'PROPERTY_MANAGEMENT_SERVICE_CUTOVER_READY',
  },
  {
    label: 'Marketplace',
    url: 'MARKETPLACE_SERVICE_URL',
    secret: 'MARKETPLACE_GATEWAY_SECRET',
    readiness: 'MARKETPLACE_SERVICE_CUTOVER_READY',
  },
  {
    label: 'Global BI',
    url: 'GLOBAL_BI_SERVICE_URL',
    secret: 'GLOBAL_BI_GATEWAY_SECRET',
    readiness: 'GLOBAL_BI_SERVICE_CUTOVER_READY',
  },
] as const;

function validateServiceOrigin(env: Environment, key: string, label: string): string {
  const value = env[key]?.trim();
  if (!value || isPlaceholder(value)) throw new Error(`${key} must be configured for the ${label} service`);
  let origin: URL;
  try {
    origin = new URL(value);
  } catch {
    throw new Error(`${key} must be a valid service origin`);
  }
  if (origin.pathname !== '/' || origin.search || origin.hash || origin.username || origin.password
    || (origin.protocol !== 'https:' && !['localhost', '127.0.0.1', '::1'].includes(origin.hostname))) {
    throw new Error(`${key} must be an HTTPS origin or a loopback HTTP origin`);
  }
  return value;
}

function validateAgencyServiceCutovers(env: Environment) {
  for (const service of agencyServiceCutovers) {
    const serviceUrl = env[service.url]?.trim();
    const readiness = service.readiness ? env[service.readiness] : undefined;
    if (service.readiness && readiness !== undefined && !['0', '1'].includes(readiness)) {
      throw new Error(`${service.readiness} must be 0 or 1`);
    }
    if (service.readiness && serviceUrl && readiness !== '1') {
      throw new Error(`${service.readiness}=1 is required before enabling the ${service.label} service gateway`);
    }
    if (service.readiness && readiness === '1' && !serviceUrl) {
      throw new Error(`${service.url} is required when ${service.readiness} is enabled`);
    }
    if (!serviceUrl) continue;

    validateServiceOrigin(env, service.url, service.label);
    const secret = env[service.secret]?.trim();
    if (!secret || secret.length < 32 || isPlaceholder(secret)) {
      throw new Error(`${service.secret} must be a unique, non-placeholder secret of at least 32 characters when the ${service.label} service gateway is enabled`);
    }
    const otherGatewaySecrets = [
      { url: 'INSURANCE_SERVICE_URL', secret: 'INSURANCE_GATEWAY_SECRET' },
      { url: 'MFI_SERVICE_URL', secret: 'MFI_GATEWAY_SECRET' },
      { url: 'ACCOUNTING_SERVICE_URL', secret: 'ACCOUNTING_INGEST_SECRET' },
      ...agencyServiceCutovers
        .filter((other) => other.url !== service.url)
        .map((other) => ({ url: other.url, secret: other.secret })),
    ].filter((other) => env[other.url]?.trim()).map((other) => other.secret);
    if (otherGatewaySecrets.some((key) => env[key]?.trim() === secret)) {
      throw new Error(`${service.secret} must be unique across enabled service gateways`);
    }
  }
}

function validateAccountingIngestConfiguration(env: Environment) {
  const serviceUrl = env.ACCOUNTING_SERVICE_URL?.trim();
  const ingestSecret = env.ACCOUNTING_INGEST_SECRET?.trim();
  if (Boolean(serviceUrl) !== Boolean(ingestSecret)) {
    throw new Error('ACCOUNTING_SERVICE_URL and ACCOUNTING_INGEST_SECRET must be configured together');
  }
  if (ingestSecret && (ingestSecret.length < 32 || isPlaceholder(ingestSecret))) {
    throw new Error('ACCOUNTING_INGEST_SECRET must be a unique, non-placeholder secret of at least 32 characters');
  }
}

function productionConfig(
  env: Environment,
  idleTimeout: number,
  adminPortal: AdminPortalConfig | undefined,
): RuntimeConfig {
  const allowLegacyImmediateLeases = legacyImmediateLeasesEnabled(env);
  const requiredSecret = (key: 'JWT_SECRET' | 'MFA_ENC_KEY') => {
    const value = env[key]?.trim();
    if (!value || value.length < 32 || isPlaceholder(value)) {
      throw new Error(`${key} must be a unique, non-placeholder secret of at least 32 characters in production`);
    }
    return value;
  };

  const jwtSecret = requiredSecret('JWT_SECRET');
  const mfaKey = requiredSecret('MFA_ENC_KEY');
  if (jwtSecret === mfaKey) throw new Error('JWT_SECRET and MFA_ENC_KEY must be different in production');
  const previousMfaKey = env.MFA_ENC_KEY_PREVIOUS?.trim();
  if (previousMfaKey && (
    previousMfaKey.length < 32
    || isPlaceholder(previousMfaKey)
    || previousMfaKey === jwtSecret
    || previousMfaKey === mfaKey
  )) {
    throw new Error('MFA_ENC_KEY_PREVIOUS must be a unique, non-placeholder secret of at least 32 characters');
  }
  if (env.REQUIRE_MFA_FOR_STAFF !== '1') throw new Error('REQUIRE_MFA_FOR_STAFF=1 is required in production');

  const databaseUrl = env.DATABASE_URL?.trim();
  if (!databaseUrl || isPlaceholder(databaseUrl) || !/^postgres(?:ql)?:\/\//i.test(databaseUrl)) {
    throw new Error('DATABASE_URL must point to the restricted PostgreSQL runtime role in production');
  }
  let database: URL;
  try {
    database = new URL(databaseUrl);
  } catch {
    throw new Error('DATABASE_URL must be a valid PostgreSQL connection URL in production');
  }
  if (!database.username || !database.password || !database.pathname || database.pathname === '/') {
    throw new Error('DATABASE_URL must include a database name and runtime credentials in production');
  }
  const isLocalDatabase = ['localhost', '127.0.0.1', '::1'].includes(database.hostname);
  const isAletCloudPrivateDatabase = database.hostname.endsWith('.svc.cluster.local');
  const usesAletCloudPrivateTls = isAletCloudPrivateDatabase
    && database.searchParams.get('sslmode') === 'require'
    && database.searchParams.get('uselibpqcompat') === 'true';
  if (!isLocalDatabase && !usesAletCloudPrivateTls && database.searchParams.get('sslmode') !== 'verify-full') {
    throw new Error(
      'Remote production PostgreSQL connections must use sslmode=verify-full; AletCloud private endpoints require sslmode=require&uselibpqcompat=true',
    );
  }

  const origins = (env.CORS_ORIGINS ?? '').split(',').map((origin) => origin.trim()).filter(Boolean);
  if (!origins.length) throw new Error('CORS_ORIGINS must list the exact trusted HTTPS origins in production');
  for (const origin of origins) {
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      throw new Error('CORS_ORIGINS must contain only exact HTTPS origins in production');
    }
    if (
      parsed.protocol !== 'https:' ||
      parsed.origin !== origin ||
      /^(?:[^.]+\.)*example\.(?:com|org|net)$/i.test(parsed.hostname)
    ) {
      throw new Error('CORS_ORIGINS must contain only exact, non-placeholder HTTPS origins in production');
    }
  }

  if (!privateObjectStorageConfig(env)) {
    const storage = env.FILE_STORAGE_DIR?.trim();
    if (!storage || !(isAbsolute(storage) || win32.isAbsolute(storage))) {
      throw new Error('FILE_STORAGE_DIR must be an absolute, persistent private-storage path in production');
    }
    const publicDirectory = resolve('public');
    const storageDirectory = resolve(storage);
    const pathToStorage = relative(publicDirectory, storageDirectory);
    const storageIsPublic = pathToStorage === '' || (!pathToStorage.startsWith(`..${sep}`) && pathToStorage !== '..');
    if (storageIsPublic) throw new Error('FILE_STORAGE_DIR must not be inside the public web directory');
  }

  if (!env.TRUST_PROXY?.trim() || /^(?:true|\*)$/i.test(env.TRUST_PROXY.trim())) {
    throw new Error('TRUST_PROXY must name the actual trusted proxy hop count or subnet in production');
  }
  const limit = Number(env.LOGIN_RATE_LIMIT ?? 20);
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
    throw new Error('LOGIN_RATE_LIMIT must be an integer between 1 and 1000');
  }
  const pilotSetting = env.MFI_PILOT_ENABLED ?? '0';
  if (!['0', '1'].includes(pilotSetting)) throw new Error('MFI_PILOT_ENABLED must be 0 or 1');
  const mfiPilotEnabled = pilotSetting === '1';
  if (mfiPilotEnabled) {
    validateServiceOrigin(env, 'MFI_SERVICE_URL', 'SACCO/MFI');
    const secret = env.MFI_GATEWAY_SECRET?.trim();
    if (!secret || secret.length < 32 || isPlaceholder(secret)) {
      throw new Error('MFI_GATEWAY_SECRET must be a unique, non-placeholder secret of at least 32 characters in production');
    }
  }
  if (env.INSURANCE_SERVICE_URL?.trim()) {
    validateServiceOrigin(env, 'INSURANCE_SERVICE_URL', 'Insurance');
    const insuranceSecret = env.INSURANCE_GATEWAY_SECRET?.trim();
    if (!insuranceSecret || insuranceSecret.length < 32 || isPlaceholder(insuranceSecret)) {
      throw new Error('INSURANCE_GATEWAY_SECRET must be a unique, non-placeholder secret of at least 32 characters in production');
    }
  }
  return {
    isProduction: true,
    mfiPilotEnabled,
    sessionIdleTimeoutMinutes: idleTimeout,
    legacyImmediateLeasesEnabled: allowLegacyImmediateLeases,
    adminPortal,
    enabledModules: enabledWorkspaceModules(env).filter(
      (module) => module !== 'insurance' || Boolean(env.INSURANCE_SERVICE_URL?.trim()),
    ),
  };
}

export function loadRuntimeConfig(env: Environment): RuntimeConfig {
  validateInsuranceServiceCutover(env);
  validateAccountingIngestConfiguration(env);
  validateAgencyServiceCutovers(env);
  const idleTimeout = sessionIdleTimeoutMinutes(env);
  const adminPortal = adminPortalConfig(env);
  if (env.NODE_ENV === 'production') return productionConfig(env, idleTimeout, adminPortal);
  return {
    isProduction: false,
    mfiPilotEnabled: env.MFI_PILOT_ENABLED === undefined ? true : env.MFI_PILOT_ENABLED === '1',
    sessionIdleTimeoutMinutes: idleTimeout,
    legacyImmediateLeasesEnabled: legacyImmediateLeasesEnabled(env),
    adminPortal,
    enabledModules: enabledWorkspaceModules(env).filter(
      (module) => module !== 'insurance' || Boolean(env.INSURANCE_SERVICE_URL?.trim()),
    ),
  };
}
