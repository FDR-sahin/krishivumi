import crypto from 'node:crypto';
import { cookies } from 'next/headers';
import { SignJWT, jwtVerify } from 'jose';
import { ObjectId } from 'mongodb';
import { getDb } from './mongodb';
import { UserRole } from './erp-types';

export const SESSION_COOKIE_NAME = 'kv_session';

function getJwtSecret(): Uint8Array {
  const raw =
    process.env.JWT_SECRET ||
    crypto
      .createHash('sha256')
      .update(process.env.MONGO_URI || 'krishivumi-enterprise-dev-secret-key')
      .digest('hex');
  return new TextEncoder().encode(raw);
}

export interface SessionPayload {
  userId: string;
  ownerId: string;
  email: string;
  role: UserRole;
  accountScope?: 'platform' | 'tenant';
}

export interface AuthenticatedErpUser {
  id: string;
  uid: string;
  ownerId: string;
  email: string;
  displayName: string;
  role: UserRole;
  accountScope: 'platform' | 'tenant';
  assignedBusinesses: string;
  permissionsJson: string;
  status: 'active' | 'suspended' | 'invited';
  mfaEnabled: boolean;
  lastLoginAt: string;
  phone?: string;
  photoUrl?: string;
  nidNumber?: string;
  designation?: string;
  address?: string;
  emergencyContact?: string;
}

export function isPlatformOwnerSession(user: Pick<AuthenticatedErpUser, 'role' | 'accountScope'> | null | undefined): boolean {
  return Boolean(user && user.role === 'super_admin' && user.accountScope !== 'tenant');
}

export async function signSessionToken(payload: SessionPayload): Promise<string> {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('7d')
    .sign(getJwtSecret());
}

export async function verifySessionToken(token: string): Promise<SessionPayload | null> {
  try {
    const { payload } = await jwtVerify(token, getJwtSecret());
    if (
      typeof payload.userId !== 'string' ||
      typeof payload.ownerId !== 'string' ||
      typeof payload.email !== 'string' ||
      typeof payload.role !== 'string'
    ) {
      return null;
    }
    return {
      userId: payload.userId,
      ownerId: payload.ownerId,
      email: payload.email,
      role: payload.role as UserRole,
    };
  } catch {
    return null;
  }
}

export async function getSessionUserWithTenant(options?: {
  skipPhoto?: boolean;
}): Promise<{ user: AuthenticatedErpUser; tenantDoc: Record<string, unknown> | null } | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;

  const decoded = await verifySessionToken(token);
  if (!decoded) return null;

  const db = await getDb();
  const projection = options?.skipPhoto
    ? { passwordHash: 0, photoUrl: 0 }
    : { passwordHash: 0 };
  // Fast indexed lookup by email first, fallback to userId
  const doc = decoded.email
    ? await db.collection('users').findOne({ email: decoded.email }, { projection })
    : await db.collection('users').findOne(
        {
          $or: [
            { _id: decoded.userId as unknown as never },
            { uid: decoded.userId },
            { id: decoded.userId },
          ],
        },
        { projection }
      );
  if (!doc) return null;
  if (doc.status !== 'active') return null;

  const accountScope: 'platform' | 'tenant' =
    doc.accountScope === 'tenant' ? 'tenant' : 'platform';

  let tenantDoc: Record<string, unknown> | null = null;
  if (accountScope === 'tenant') {
    tenantDoc = (await db
      .collection('tenants')
      .findOne({ _id: String(doc.ownerId) as unknown as never })) as Record<string, unknown> | null;
    if (tenantDoc && tenantDoc.status === 'suspended') {
      return null;
    }
  }

  return {
    user: {
      id: String(doc._id),
      uid: String(doc.uid || doc._id),
      ownerId: String(doc.ownerId),
      email: String(doc.email),
      displayName: String(doc.displayName),
      role: doc.role as UserRole,
      accountScope,
      assignedBusinesses: String(doc.assignedBusinesses || 'ALL'),
      permissionsJson: String(doc.permissionsJson || '{}'),
      status: doc.status,
      mfaEnabled: Boolean(doc.mfaEnabled),
      lastLoginAt: String(doc.lastLoginAt || ''),
      phone: doc.phone ? String(doc.phone) : undefined,
      photoUrl: doc.photoUrl ? String(doc.photoUrl) : undefined,
      nidNumber: doc.nidNumber ? String(doc.nidNumber) : undefined,
      designation: doc.designation ? String(doc.designation) : undefined,
      address: doc.address ? String(doc.address) : undefined,
      emergencyContact: doc.emergencyContact ? String(doc.emergencyContact) : undefined,
    },
    tenantDoc,
  };
}

export async function getSessionUser(): Promise<AuthenticatedErpUser | null> {
  const res = await getSessionUserWithTenant({ skipPhoto: false });
  return res ? res.user : null;
}

export function buildSessionCookieOptions(maxAgeSeconds = 60 * 60 * 24 * 7) {
  return {
    name: SESSION_COOKIE_NAME,
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: maxAgeSeconds,
  };
}

export function parseUserPermissions(permissionsJson: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(permissionsJson || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}
