import { z } from 'zod';

export const uuidSchema = z.string().uuid();

export const loginSchema = z.object({
  email: z.string().email().max(160),
  password: z.string().min(1).max(200),
});

export const slugSchema = z
  .string()
  .min(2)
  .max(60)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and hyphens only');

export const createRestaurantSchema = z.object({
  name: z.string().min(2).max(120),
  slug: slugSchema,
  phone: z.string().max(30).optional().nullable(),
  address: z.string().max(300).optional().nullable(),
  ownerName: z.string().min(2).max(80),
  ownerEmail: z.string().email().max(160),
  ownerPassword: z.string().min(8).max(200),
  planMonths: z.number().int().min(0).max(36).default(12),
});

export const setRestaurantStatusSchema = z.object({
  restaurantId: uuidSchema,
  status: z.enum(['active', 'suspended', 'cancelled']),
  reason: z.string().max(200).optional().nullable(),
  confirm: z.boolean().optional(),
  extendMonths: z.number().int().min(0).max(36).optional().nullable(),
});

export const extendPlanSchema = z.object({
  restaurantId: uuidSchema,
  planEndsAt: z.string().datetime(),
});

/** Approving or rejecting a signup request: just the restaurant id. */
export const approvalDecisionSchema = z.object({
  restaurantId: uuidSchema,
});
