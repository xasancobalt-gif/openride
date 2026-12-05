export class ApiError extends Error {
  status: number;
  code: string;
  issues?: { path: string; message: string }[];
  constructor(status: number, code: string, message: string, issues?: { path: string; message: string }[]) {
    super(message);
    this.status = status;
    this.code = code;
    this.issues = issues;
  }
}

/**
 * Some embedding contexts (sandboxed iframes, strict privacy modes) block cookies
 * and web storage. Detect that once, then fall back to an in-memory bearer token
 * so the app still works — without ever writing a credential to storage.
 */
export function storageBlocked(): boolean {
  try {
    const key = '__openride_probe__';
    window.sessionStorage.setItem(key, '1');
    window.sessionStorage.removeItem(key);
    return false;
  } catch {
    return true;
  }
}

export const RESTRICTED = typeof window !== 'undefined' && storageBlocked();

let bearerToken: string | null = null;
export function setBearerToken(token: string | null) {
  bearerToken = token;
}
export function hasBearerToken() {
  return !!bearerToken;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
  if (init.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  if (RESTRICTED) {
    headers['X-OpenRide-Session'] = 'bearer';
    if (bearerToken) headers.Authorization = `Bearer ${bearerToken}`;
  }
  const res = await fetch(`/api${path}`, {
    credentials: 'same-origin',
    ...init,
    headers,
  });
  const text = await res.text();
  let data: any = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    throw new ApiError(
      res.status,
      data?.error || 'request_failed',
      data?.message || 'Something went wrong. Please try again.',
      data?.issues,
    );
  }
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, body?: unknown) => request<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) }),
  patch: <T>(path: string, body?: unknown) => request<T>(path, { method: 'PATCH', body: JSON.stringify(body ?? {}) }),
  del: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
};

/* ------------------------------- types ------------------------------- */

export type Role = 'rider' | 'customer' | 'admin';
export type PresenceStatus = 'online' | 'paused' | 'offline';

export interface PublicUser {
  id: string;
  role: Role;
  fullName: string;
  email: string | null;
  phone: string | null;
  avatarUrl: string | null;
  city: string | null;
  status: 'active' | 'suspended' | 'deleted';
}

export interface RiderProfile {
  bikeMake: string;
  bikeModel: string;
  vehicleCategory: string;
  regLast4: string | null;
  regVisible: boolean;
  operatingArea: string | null;
  bio: string | null;
  yearsExperience: number | null;
  helmetAvailable: boolean;
}

export interface CustomerProfile {
  homeArea: string | null;
  bio: string | null;
}

export interface VerificationSummary {
  level: 0 | 1 | 2 | 3;
  email: { status: string; verified: boolean };
  phone: { status: string; verified: boolean };
  identity: {
    status: string;
    verified: boolean;
    verifiedAt: string | null;
    expiresAt: string | null;
    method: string | null;
    maskedRef: string | null;
    reviewNote: string | null;
  };
  womenConnect: { status: string; eligible: boolean; verifiedAt: string | null };
  provider: string;
}

export interface SafetyBrief {
  activeSosId: string | null;
  contacts: number;
  activeSanctions: number;
  messageRestricted: boolean;
}

export interface Badges {
  contactVerified: boolean;
  identityVerified: boolean;
  womenConnectEligible: boolean;
  level: 0 | 1 | 2 | 3;
}

export interface Preferences {
  whoCanContact: 'everyone' | 'nearby_only' | 'favourites' | 'nobody';
  operatingRadiusKm: number;
  showProfileDetails: boolean;
  discoverable: boolean;
  locationVisibility: 'precise' | 'approximate' | 'hidden';
  preferredCategory: 'all' | 'motorcycle' | 'scooter';
  maxDistanceKm: number;
  onlineOnly: boolean;
  notifMessages: boolean;
  notifNearby: boolean;
  notifEmail: boolean;
  theme: 'system' | 'light' | 'dark';
  womenConnectEnabled: boolean;
  womenConnectVisible: boolean;
  messageRequests: boolean;
  sosShareLocation: boolean;
  sosShareMinutes: number;
  notifSafety: boolean;
  locationPrecisionKm: number;
}

export interface Presence {
  status: PresenceStatus;
  lat?: number;
  lng?: number;
  accuracyM?: number | null;
  source?: 'gps' | 'demo';
  updatedAt?: string;
  expiresAt?: string | null;
}

export interface Me {
  user: PublicUser;
  riderProfile: RiderProfile | null;
  customerProfile: CustomerProfile | null;
  preferences: Preferences | null;
  presence: Presence;
  verification: VerificationSummary;
  safety: SafetyBrief;
}

export interface NearbyRider {
  id: string;
  fullName: string;
  avatarUrl: string | null;
  city: string | null;
  category: string;
  bikeMake: string;
  bikeModel: string | null;
  operatingArea: string | null;
  bio: string | null;
  yearsExperience: number | null;
  helmetAvailable: boolean;
  regLast4: string | null;
  online: boolean;
  position: { lat: number; lng: number } | null;
  approximate: boolean;
  distanceKm: number | null;
  distanceLabel: string | null;
  demo: boolean;
  favourite: boolean;
  canMessage: boolean;
  badges?: Badges;
  locationHidden: boolean;
  lastSeenAt: string | null;
}

export interface DiscoveryResult {
  center: { lat: number; lng: number };
  radiusKm: number;
  category: string;
  onlineOnly: boolean;
  generatedAt: string;
  counts: { total: number; online: number; onMap: number; motorcycle: number; scooter: number };
  riders: NearbyRider[];
}

export interface RiderPublicProfile {
  id: string;
  fullName: string;
  avatarUrl: string | null;
  city: string | null;
  memberSince: string;
  category: string;
  bikeMake: string;
  bikeModel: string;
  operatingArea: string | null;
  bio: string | null;
  yearsExperience: number | null;
  helmetAvailable: boolean | null;
  regLast4: string | null;
  online: boolean;
  approximateLocation: boolean;
  locationHidden: boolean;
  demo: boolean;
  favourite: boolean;
  blocked: boolean;
  canMessage: boolean;
  lastSeenAt: string | null;
  badges?: Badges;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  body: string;
  createdAt: string;
  readAt: string | null;
  mine: boolean;
}

export interface ConversationSummary {
  id: string;
  peer: {
    id: string;
    fullName: string;
    avatarUrl: string | null;
    role: Role;
    vehicle: string | null;
    category: string | null;
    online: boolean;
  };
  lastMessage: { id: string; body: string; createdAt: string; mine: boolean; read: boolean } | null;
  unreadCount: number;
  createdAt: string;
  lastMessageAt: string | null;
}

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  body: string | null;
  data: { conversationId?: string } | null;
  readAt: string | null;
  createdAt: string;
}

export interface BlockedUser {
  id: string;
  fullName: string;
  avatarUrl: string | null;
  role: Role;
  createdAt: string;
}
