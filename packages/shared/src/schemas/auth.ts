import { z } from 'zod';
import { LIMITS } from '../constants/protocol.js';
import { USER_ROLES } from '../constants/ops.js';
import { PermissionFlagsSchema } from '../permissions.js';

export const RegisterRequestSchema = z
  .object({
    email: z
      .string()
      .trim()
      .toLowerCase()
      .email('Invalid email address')
      .max(254, 'Email must not exceed 254 characters'),
    password: z
      .string()
      .min(
        LIMITS.PASSWORD_MIN_LENGTH,
        `Password must be at least ${LIMITS.PASSWORD_MIN_LENGTH} characters`,
      )
      .max(
        LIMITS.PASSWORD_MAX_LENGTH,
        `Password must not exceed ${LIMITS.PASSWORD_MAX_LENGTH} characters`,
      ),
    shopName: z
      .string()
      .trim()
      .min(LIMITS.NAME_MIN_LENGTH, 'Shop name is required')
      .max(
        LIMITS.NAME_MAX_LENGTH,
        `Shop name must not exceed ${LIMITS.NAME_MAX_LENGTH} characters`,
      ),
  })
  .strict();

export type RegisterRequest = z.infer<typeof RegisterRequestSchema>;

export const LoginRequestSchema = z
  .object({
    email: z.string().trim().toLowerCase().email('Invalid email address').max(254),
    password: z.string().min(1, 'Password is required').max(LIMITS.PASSWORD_MAX_LENGTH),
  })
  .strict();

export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const RefreshTokenRequestSchema = z
  .object({
    refreshToken: z.string().min(1, 'Refresh token is required'),
  })
  .strict();

export type RefreshTokenRequest = z.infer<typeof RefreshTokenRequestSchema>;

export const DeleteAccountRequestSchema = z
  .object({
    password: z
      .string()
      .min(1, 'Password confirmation is required')
      .max(LIMITS.PASSWORD_MAX_LENGTH),
  })
  .strict();

export type DeleteAccountRequest = z.infer<typeof DeleteAccountRequestSchema>;

export const JoinShopRequestSchema = z
  .object({
    joinCode: z.string().trim().min(6).max(32),
    name: z.string().trim().min(LIMITS.NAME_MIN_LENGTH).max(LIMITS.NAME_MAX_LENGTH),
    email: z.string().trim().toLowerCase().email().max(254),
    password: z.string().min(LIMITS.PASSWORD_MIN_LENGTH).max(LIMITS.PASSWORD_MAX_LENGTH),
    role: z.enum(['SALESMAN', 'STOREMAN']).default('SALESMAN'),
  })
  .strict();

export type JoinShopRequest = z.infer<typeof JoinShopRequestSchema>;

export const AuthResponseSchema = z
  .object({
    accessToken: z.string(),
    refreshToken: z.string(),
    expiresIn: z.number().int().positive(),
    user: z
      .object({
        id: z.string().uuid(),
        shopId: z.string().uuid(),
        email: z.string().email().nullable().optional(),
        username: z.string().nullable().optional(),
        name: z.string().nullable().optional(),
        role: z.enum(USER_ROLES),
        permissions: PermissionFlagsSchema.nullable().optional().transform((v) => v ?? undefined),
        version: z.number().int().nonnegative().optional(),
      })
      .passthrough(),
    shop: z
      .object({
        id: z.string().uuid(),
        name: z.string(),
        joinCode: z.string().nullable().optional().transform((v) => v ?? undefined),
        officeStartTime: z.string().nullable().optional(),
        officeEndTime: z.string().nullable().optional(),
      })
      .passthrough(),
    deviceCode: z.string().nullable().optional(),
  })
  .passthrough();

export type AuthResponse = z.infer<typeof AuthResponseSchema>;

export const StaffInviteRequestSchema = z
  .object({
    role: z.enum(['SALESMAN', 'STOREMAN']),
    permissions: PermissionFlagsSchema.partial().optional(),
  })
  .strict();

export type StaffInviteRequest = z.infer<typeof StaffInviteRequestSchema>;

export const StaffInviteResponseSchema = z
  .object({
    id: z.string().uuid(),
    code: z.string(),
    role: z.enum(['SALESMAN', 'STOREMAN']),
    expiresAt: z.string(),
  })
  .strict();

export type StaffInviteResponse = z.infer<typeof StaffInviteResponseSchema>;

export const StaffJoinRequestSchema = z
  .object({
    code: z.string().trim().min(6).max(32),
    name: z.string().trim().min(LIMITS.NAME_MIN_LENGTH).max(LIMITS.NAME_MAX_LENGTH),
    pin: z.string().regex(/^\d{6}$/, 'PIN must be exactly 6 digits'),
    deviceId: z.string().min(1).max(120),
  })
  .strict();

export type StaffJoinRequest = z.infer<typeof StaffJoinRequestSchema>;

export const StaffLoginRequestSchema = z
  .object({
    username: z.string().trim().min(1).max(120),
    pin: z.string().regex(/^\d{6}$/, 'PIN must be exactly 6 digits'),
    deviceId: z.string().min(1).max(120),
  })
  .strict();

export type StaffLoginRequest = z.infer<typeof StaffLoginRequestSchema>;

export const ChangePinRequestSchema = z
  .object({
    currentPin: z.string().regex(/^\d{6}$/, 'Current PIN must be exactly 6 digits'),
    newPin: z.string().regex(/^\d{6}$/, 'New PIN must be exactly 6 digits'),
  })
  .strict();

export type ChangePinRequest = z.infer<typeof ChangePinRequestSchema>;

export const MeDocumentSchema = z
  .object({
    id: z.string().uuid(),
    shopId: z.string().uuid(),
    role: z.enum(USER_ROLES),
    username: z.string().nullable().optional(),
    name: z.string().nullable().optional(),
    permissions: PermissionFlagsSchema,
    active: z.boolean(),
    version: z.number().int().nonnegative(),
  })
  .strict();

export type MeDocument = z.infer<typeof MeDocumentSchema>;

export const StaffMemberSchema = z
  .object({
    id: z.string().uuid(),
    username: z.string().nullable().optional(),
    email: z.string().nullable().optional(),
    name: z.string().nullable().optional(),
    role: z.enum(USER_ROLES),
    permissions: PermissionFlagsSchema.optional(),
    active: z.boolean().default(true),
    createdAt: z.string(),
  })
  .strict();

export type StaffMember = z.infer<typeof StaffMemberSchema>;

export const StaffPatchRequestSchema = z
  .object({
    name: z.string().trim().min(LIMITS.NAME_MIN_LENGTH).max(LIMITS.NAME_MAX_LENGTH).optional(),
    role: z.enum(['SALESMAN', 'STOREMAN']).optional(),
    permissions: PermissionFlagsSchema.partial().optional(),
  })
  .strict();

export type StaffPatchRequest = z.infer<typeof StaffPatchRequestSchema>;

export const StaffOverviewResponseSchema = z
  .object({
    joinCode: z.string(),
    staff: z.array(StaffMemberSchema),
  })
  .strict();

export type StaffOverviewResponse = z.infer<typeof StaffOverviewResponseSchema>;
