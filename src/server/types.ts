export type Role = 'rider' | 'customer' | 'admin';

export interface SessionUser {
  id: string;
  role: Role;
  fullName: string;
  email: string | null;
  phone: string | null;
  avatarUrl: string | null;
  city: string | null;
  status: 'active' | 'suspended' | 'deleted';
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: SessionUser;
      sessionId?: string;
    }
  }
}

export {};
