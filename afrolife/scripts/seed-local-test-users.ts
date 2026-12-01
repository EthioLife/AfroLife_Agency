import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';
import pg from 'pg';
import { mfaKeys, seal } from '../src/security.js';
import { newSecret } from '../src/totp.js';

const localEnv = process.env.AFROLIFE_ENV_FILE
  ?? join(process.env.LOCALAPPDATA ?? '', 'AfroLife', 'afrolife.env');
if (!existsSync(localEnv) && !process.env.TEST_DATABASE_URL?.trim()) {
  throw new Error('The isolated local AfroLife environment file is required. Run the local database setup first.');
}
if (existsSync(localEnv)) dotenv.config({ path: localEnv });
const disposableDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();
const dockerQaMode = process.env.AFROLIFE_DOCKER_QA === '1';
const containerizedDisposableDatabase = process.env.AFROLIFE_TEST_POSTGRES_CONTAINER === '1';
const connectionString = disposableDatabaseUrl ?? process.env.MIGRATION_DATABASE_URL;
const credentialPath = process.env.AFROLIFE_TEST_USERS_FILE
  ?? join(process.env.LOCALAPPDATA ?? '', 'AfroLife', 'local-test-users.txt');
if (!connectionString) {
  throw new Error('Run this only on Windows with the local AfroLife environment configured.');
}
const canOverwriteCredentialFile = dockerQaMode || containerizedDisposableDatabase;
if (existsSync(credentialPath) && !canOverwriteCredentialFile) {
  throw new Error(`Credential file already exists at ${credentialPath}. Move it safely before re-running.`);
}
if (existsSync(credentialPath) && canOverwriteCredentialFile) {
  unlinkSync(credentialPath);
}
const localUrl = new URL(connectionString);
const databaseName = decodeURIComponent(localUrl.pathname.replace(/^\/+/, ''));
const connectionPort = Number(localUrl.port);
const allowedConnectionPort = Number.isInteger(connectionPort)
  && connectionPort >= 1
  && connectionPort <= 65535
  && (dockerQaMode || containerizedDisposableDatabase || connectionPort === 5433);
if (!['127.0.0.1', 'localhost', '::1'].includes(localUrl.hostname)
  || !allowedConnectionPort
  || (dockerQaMode && disposableDatabaseUrl)
  || (disposableDatabaseUrl
    ? !/^afrolife_test_[a-z0-9_-]+$/i.test(databaseName)
    : databaseName !== 'afrolife')) {
  throw new Error('Refusing to seed users: target must be the local afrolife database or an explicitly named afrolife_test_* database on port 5433.');
}

const pool = new pg.Pool({ connectionString });
const client = await pool.connect();
let credentialFileCreated = false;
try {
  const identity = (await client.query(`
    SELECT current_database() AS database, current_user AS database_user,
           host(inet_server_addr()) AS address, inet_server_port() AS port,
           (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS is_superuser,
           (SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user) AS bypasses_rls
  `)).rows[0];
  const allowedFixtureRole = disposableDatabaseUrl
    && /^afrolife_test_[a-z0-9_-]+$/i.test(databaseName)
    && /^afrolife_fixture_[a-z0-9_]+$/i.test(identity.database_user)
    && !identity.is_superuser && identity.bypasses_rls;
  const allowedExistingLocalSetup = !disposableDatabaseUrl && databaseName === 'afrolife'
    && identity.database_user === 'postgres' && identity.is_superuser;
  const loopbackPostgres = ['127.0.0.1', '::1'].includes(identity.address)
    && Number(identity.port) === 5433;
  const dockerPrivateAddress = identity.address && (
    /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(identity.address)
    || /^192\.168\.\d{1,3}\.\d{1,3}$/.test(identity.address)
    || /^172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}$/.test(identity.address)
    || /^(fc|fd)[0-9a-f:]*$/i.test(identity.address)
  );
  const dockerPostgres = (dockerQaMode || containerizedDisposableDatabase)
    && dockerPrivateAddress && Number(identity.port) === 5432;
  if ((!loopbackPostgres && !dockerPostgres)
    || (!allowedFixtureRole && !allowedExistingLocalSetup)) {
    throw new Error(`Refusing to seed users: unexpected local database identity ${JSON.stringify(identity)}.`);
  }
  const migration = await client.query("SELECT 1 FROM schema_migrations WHERE name = '020_mfi_control_hardening.sql'");
  if (!migration.rowCount) throw new Error('Apply all migrations through 020 before creating local test users.');

  const territory = (await client.query("SELECT id FROM territories WHERE level = 'sub_city' AND name = 'Bole' ORDER BY id LIMIT 1")).rows[0];
  if (!territory) throw new Error('The starter Bole territory is missing; create a territory before seeding agent test users.');

  const definitions = [
    { key: 'super_admin_1', name: 'LOCAL QA Super Admin One', role: 'super_admin', phone: '+12025550101' },
    { key: 'super_admin_2', name: 'LOCAL QA Super Admin Two', role: 'super_admin', phone: '+12025550102' },
    { key: 'corporate_business_manager', name: 'LOCAL QA Corporate Manager', role: 'corporate_business_manager', phone: '+12025550103' },
    { key: 'compliance', name: 'LOCAL QA Compliance', role: 'compliance', phone: '+12025550104' },
    { key: 'finance', name: 'LOCAL QA Finance', role: 'finance', phone: '+12025550105' },
    { key: 'finance_manager', name: 'LOCAL QA Finance Manager', role: 'finance_manager', phone: '+12025550106' },
    { key: 'finance_manager_reviewer', name: 'LOCAL QA Finance Manager Reviewer', role: 'finance_manager', phone: '+12025550112' },
    { key: 'finance_manager_reconciler', name: 'LOCAL QA Finance Manager Reconciler', role: 'finance_manager', phone: '+12025550113' },
    { key: 'master_agent', name: 'LOCAL QA Master Agent', role: 'master_agent', phone: '+12025550107' },
    { key: 'field_agent', name: 'LOCAL QA Field Agent', role: 'field_agent', phone: '+12025550108' },
    { key: 'customer', name: 'LOCAL QA Customer', role: 'customer', phone: '+12025550109' },
    { key: 'worker', name: 'LOCAL QA Worker', role: 'worker', phone: '+12025550110' },
    { key: 'property_owner', name: 'LOCAL QA Property Owner', role: 'property_owner', phone: '+12025550111' },
  ];
  const credentials: Array<{ role: string; phone: string; password: string; mfaSecret?: string }> = [];
  const mfaSecrets = new Map<string, string>();
  const ids = new Map<string, string>();
  await client.query('BEGIN');
  for (const definition of definitions) {
    const password = `AfroQA!${randomBytes(24).toString('base64url')}`;
    const createdBy = definition.key === 'super_admin_1' ? null : ids.get('super_admin_1');
    const existing = await client.query(
      'SELECT id, legal_name, role FROM users WHERE phone=$1 FOR UPDATE',
      [definition.phone],
    );
    if (existing.rows[0] && (existing.rows[0].legal_name !== definition.name || existing.rows[0].role !== definition.role)) {
      throw new Error(`Reserved QA phone ${definition.phone} belongs to an unexpected account; no changes were committed.`);
    }
    let userId: string;
    if (existing.rows[0]) {
      userId = existing.rows[0].id;
      await client.query(
        `UPDATE users SET password_hash=$2, must_change_password=false, kyc_status='verified',
           active=true, failed_logins=0, locked_until=NULL WHERE id=$1`,
        [userId, await bcrypt.hash(password, 12)],
      );
    } else {
      const result = await client.query(
        `INSERT INTO users (legal_name, phone, email, role, territory_id, password_hash,
                            must_change_password, kyc_status, active, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,false,'verified',true,$7)
         RETURNING id`,
        [definition.name, definition.phone, `${definition.key}@example.test`, definition.role,
          ['master_agent', 'field_agent'].includes(definition.role) ? territory.id : null,
          await bcrypt.hash(password, 12), createdBy ?? null],
      );
      userId = result.rows[0].id as string;
    }
    ids.set(definition.key, userId);
    if (['global_admin', 'super_admin', 'corporate_business_manager', 'compliance', 'finance', 'finance_manager'].includes(definition.role)) {
      const mfaSecret = newSecret();
      const key = mfaKeys(process.env.JWT_SECRET ?? '', process.env.MFA_ENC_KEY)[0];
      await client.query(
        `UPDATE users SET mfa_enabled=true, mfa_secret=$2, mfa_last_step=-1 WHERE id=$1`,
        [userId, seal(mfaSecret, key)],
      );
      mfaSecrets.set(definition.key, mfaSecret);
    }
    const credentialRole = definition.key === 'super_admin_2'
      ? 'super_admin (second account for four-eyes review)'
      : definition.key === 'finance_manager_reviewer'
        ? 'finance_manager (second account for four-eyes review)'
        : definition.key === 'finance_manager_reconciler'
          ? 'finance_manager (independent payment reconciler)'
          : definition.role;
    credentials.push({
      role: credentialRole,
      phone: definition.phone,
      password,
      mfaSecret: mfaSecrets.get(definition.key),
    });
    if (definition.role === 'master_agent') {
      await client.query(
        'INSERT INTO agents (id, agent_type, parent_id, territory_id) VALUES ($1,\'master\',NULL,$2) ON CONFLICT (id) DO UPDATE SET agent_type=\'master\',parent_id=NULL,territory_id=$2',
        [userId, territory.id],
      );
    } else if (definition.role === 'field_agent') {
      await client.query(
        'INSERT INTO agents (id, agent_type, parent_id, territory_id) VALUES ($1,\'field\',$2,$3) ON CONFLICT (id) DO UPDATE SET agent_type=\'field\',parent_id=$2,territory_id=$3',
        [userId, ids.get('master_agent'), territory.id],
      );
    }
  }

  const reviewerId = ids.get('super_admin_1')!;
  for (const definition of definitions.filter((user) => ['master_agent', 'field_agent', 'customer', 'worker', 'property_owner'].includes(user.role))) {
    const accountType = ['master_agent', 'field_agent'].includes(definition.role) ? 'agent' : definition.role;
    const userId = ids.get(definition.key)!;
    await client.query(
      `INSERT INTO user_signups
         (user_id, account_type, requested_plan, payment_status, agent_type, territory_id,
          parent_agent_id, status, reviewed_by, reviewed_at)
       VALUES ($1,$2,$3,'not_required',$4,$5,$6,'approved',$7,now())
       ON CONFLICT(user_id) DO UPDATE SET
         account_type=EXCLUDED.account_type,
         requested_plan=EXCLUDED.requested_plan,
         payment_status=EXCLUDED.payment_status,
         agent_type=EXCLUDED.agent_type,
         territory_id=EXCLUDED.territory_id,
         parent_agent_id=EXCLUDED.parent_agent_id,
         status='approved',
         reviewed_by=EXCLUDED.reviewed_by,
         reviewed_at=now()`,
      [userId, accountType,
        ['agent', 'property_owner'].includes(accountType) ? 'free' : null,
        accountType === 'agent' ? (definition.role === 'master_agent' ? 'master' : 'field') : null,
        accountType === 'agent' ? territory.id : null,
        definition.role === 'field_agent' ? ids.get('master_agent') : null,
        reviewerId],
    );
  }
  for (const definition of definitions) {
    await client.query(
      `INSERT INTO audit_logs (actor_id, action, entity, entity_id, new_value)
       VALUES ($1,'local_test_user_seeded','user',$2,$3::jsonb)`,
      [reviewerId, ids.get(definition.key), JSON.stringify({ role: definition.role, label: definition.name })],
    );
  }

  const legacyPropertyTenant = await client.query<{ id: string }>(
    "SELECT id FROM property_operating_tenants WHERE tenant_key='legacy-property-operations'",
  );
  if (!legacyPropertyTenant.rowCount) {
    throw new Error('The legacy property tenant is missing; apply property tenant isolation migrations before seeding test users.');
  }
  const tenantRoles: Record<string, string> = {
    super_admin: 'tenant_admin',
    corporate_business_manager: 'tenant_admin',
    finance: 'tenant_accountant',
    finance_manager: 'tenant_accountant',
    master_agent: 'master_agent',
    field_agent: 'field_agent',
    customer: 'resident',
    property_owner: 'owner',
  };
  for (const definition of definitions) {
    const tenantRole = tenantRoles[definition.role];
    if (!tenantRole) continue;
    await client.query(
      `INSERT INTO property_operating_tenant_members(tenant_system_id,user_id,tenant_role,status,assigned_by)
       VALUES($1,$2,$3,'active',$4)
       ON CONFLICT(tenant_system_id,user_id) DO UPDATE
       SET tenant_role=EXCLUDED.tenant_role,status='active',assigned_by=EXCLUDED.assigned_by`,
      [legacyPropertyTenant.rows[0].id, ids.get(definition.key), tenantRole, reviewerId],
    );
  }

  const platformPackage = (await client.query(
    `INSERT INTO platform_service_packages(package_key,display_name,description,active,created_by)
     VALUES($1,'Local QA','Synthetic local-only QA service entitlement',true,$2)
     ON CONFLICT(package_key) DO UPDATE SET
       display_name=EXCLUDED.display_name,description=EXCLUDED.description,active=true,updated_at=now()
     RETURNING id`,
    ['local-qa', reviewerId],
  )).rows[0];
  await client.query(
    `INSERT INTO platform_service_package_items(package_id,service_key)
     SELECT $1,service_key FROM platform_services WHERE available
     ON CONFLICT(package_id,service_key) DO NOTHING`,
    [platformPackage.id],
  );
  const platformTenant = (await client.query(
    `INSERT INTO platform_tenants(tenant_key,display_name,status,hosting_mode,region,
       deployment_status,deployment_verification_reference,created_by)
     VALUES($1,'Local QA AfroSherik','active','on_premises','Ethiopia',
       'verified','Synthetic local QA fixture',$2)
     ON CONFLICT(tenant_key) DO UPDATE SET
       display_name='Local QA AfroSherik',status='active',hosting_mode='on_premises',
       region='Ethiopia',deployment_status='verified',
       deployment_verification_reference='Synthetic local QA fixture',updated_at=now()
     RETURNING id`,
    ['local-qa-afrosherik', reviewerId],
  )).rows[0];
  await client.query(
    'INSERT INTO platform_tenant_packages(tenant_id,package_id,assigned_by) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
    [platformTenant.id, platformPackage.id, reviewerId],
  );
  await client.query(
    `INSERT INTO platform_tenant_admins(tenant_id,user_id,assigned_by)
     SELECT $1,id,$2 FROM users
     WHERE id=ANY($3::uuid[]) AND role='super_admin'
     ON CONFLICT(tenant_id,user_id) DO NOTHING`,
    [platformTenant.id, reviewerId, [ids.get('super_admin_1'), ids.get('super_admin_2')]],
  );
  const learningFixtures = [
    {
      title: 'Welcome to your AfroSherik workspace',
      summary: 'A short local QA guide to signing in and locating role-scoped tools.',
      category: 'general_support',
      audience_roles: ['customer', 'worker', 'property_owner', 'super_admin'],
      body: 'Use the workspace overview first, then open only the section relevant to your role. Synthetic test data only.',
    },
    {
      title: 'Worker account and assignment guide',
      summary: 'Synthetic training for workers to review assignments, shifts, reports, and support.',
      category: 'workforce_onboarding',
      audience_roles: ['worker'],
      body: 'Open My work to review assigned shifts and submitted work. No live payroll or employer system is connected in QA.',
    },
  ];
  for (const fixture of learningFixtures) {
    await client.query(
      `UPDATE learning_content SET
         summary=$2,category=$3,content_type='article',audience_roles=$4::text[],video_url=NULL,
         body=$5,status='published',updated_by=$6,updated_at=now()
       WHERE title=$1`,
      [fixture.title, fixture.summary, fixture.category, fixture.audience_roles, fixture.body, reviewerId],
    );
    await client.query(
      `INSERT INTO learning_content
         (title,summary,category,content_type,audience_roles,video_url,body,status,created_by,updated_by)
       SELECT $1,$2,$3,'article',$4::text[],NULL,$5,'published',$6,$6
       WHERE NOT EXISTS (SELECT 1 FROM learning_content WHERE title=$1)`,
      [fixture.title, fixture.summary, fixture.category, fixture.audience_roles, fixture.body, reviewerId],
    );
  }

  mkdirSync(dirname(credentialPath), { recursive: true });
  const contents = [
    'AfroLife local test accounts',
    'Local development only. These accounts are synthetic, active, and KYC-marked for workflow testing.',
    'Never use these accounts or credentials on staging or production.',
    `Database: ${identity.database} on ${identity.address}:${identity.port}`,
    '',
    'Role | Login phone | Password',
    ...credentials.map((item) => `${item.role} | ${item.phone} | ${item.password}${item.mfaSecret ? ` | MFA ${item.mfaSecret}` : ''}`),
    '',
    'All passwords are unique. Delete this file when finished testing.',
  ].join('\n');
  writeFileSync(credentialPath, contents, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
  credentialFileCreated = true;
  if (process.platform === 'win32') {
    const account = `${process.env.USERDOMAIN ?? ''}\\${process.env.USERNAME ?? ''}`;
    execFileSync('icacls.exe', [credentialPath, '/inheritance:r', '/grant:r', `${account}:(M)`], { stdio: 'ignore' });
  }
  await client.query('COMMIT');
  console.log(`Created ${definitions.length} local test accounts, including two Super Admins.`);
  console.log(`Credentials saved outside the repository at ${credentialPath}`);
  console.log('Public signup types: worker, customer, agent (master and field), property owner.');
  console.log('Staff roles: Super Admin, Corporate Business Manager, Compliance, Finance, Finance Manager.');
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  if (credentialFileCreated) unlinkSync(credentialPath);
  throw error;
} finally {
  client.release();
  await pool.end();
}
