export type AuthRole = "admin" | "user";

export type AuthUser = {
  id: string;
  email: string;
  passwordHash: string;
  role: AuthRole;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type SessionUser = {
  id: string;
  email: string;
  role: AuthRole;
  isActive: boolean;
};

export type AccessTokenPayload = {
  sub: string;
  email: string;
  role: AuthRole;
  typ: "access";
  iat: number;
  exp: number;
};

export type RefreshTokenPayload = {
  sub: string;
  typ: "refresh";
  iat: number;
  exp: number;
};

export type RefreshTokenRecord = {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: string;
  createdAt: string;
  revokedAt: string | null;
  userAgent: string | null;
};

export type AuthTokens = {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
};
