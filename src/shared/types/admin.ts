/** Dashboard accounts. */

export interface AdminUser extends Record<string, unknown> {
  email: string;
  passwordHash: string;
  name?: string;
  role: "admin";
  createdAt: string;
  /**
   * Bumped by a password change and by "sign out all devices". A token carries
   * the version it was issued under, so every older token stops working at once.
   */
  tokenVersion?: number;
  passwordChangedAt?: string;
  /** Two-step sign-in with an authenticator app (TOTP). */
  totpEnabled?: boolean;
  /** The app's shared secret, base32. Never returned by an ordinary read. */
  totpSecret?: string;
  /** A secret whose first code has not been confirmed yet (setup in progress). */
  totpPendingSecret?: string;
  /** The last 30-second step a code was accepted for, so a code cannot be used twice. */
  totpLastStep?: number;
  /** SHA-256 of each unused one-time recovery code. Never returned by an ordinary read. */
  recoveryCodes?: string[];
}
