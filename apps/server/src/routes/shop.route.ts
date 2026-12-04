import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import crypto from 'node:crypto';
import { ShopProfilePatchSchema } from '@kirana/shared';
import { authenticate, requireOwnerRole } from '../middleware/auth.middleware.js';
import { withTransaction, query } from '../db/query.js';
import { NotFoundError, ValidationError } from '../errors/app-error.js';

export const shopRoutes: FastifyPluginAsync = async (app: FastifyInstance) => {
  /**
   * GET /shop — Returns current shop profile for any authenticated shop user
   */
  app.get('/shop', { preHandler: [authenticate] }, async (request, reply) => {
    const shopId = request.user!.shopId;
    const res = await query(
      `SELECT id, name, address, phone, gstin, bill_footer, bill_show_staff, bill_width, office_start_time, office_end_time
       FROM shop WHERE id = $1`,
      [shopId],
    );
    if (res.rows.length === 0) {
      throw new NotFoundError('Shop not found');
    }
    return reply.code(200).send(res.rows[0]);
  });

  /**
   * PATCH /shop — Owner-only update of shop profile & bill settings (§BE-38)
   */
  app.patch('/shop', { preHandler: [requireOwnerRole] }, async (request, reply) => {
    const parseResult = ShopProfilePatchSchema.safeParse(request.body);
    if (!parseResult.success) {
      throw new ValidationError(parseResult.error.issues.map((i) => i.message).join(', '));
    }

    const data = parseResult.data;
    if (Object.keys(data).length === 0) {
      throw new ValidationError('At least one profile field is required');
    }

    const user = request.user!;
    const updated = await withTransaction(async (client) => {
      const shopRes = await client.query<{ last_seq: number }>(
        'SELECT last_seq FROM shop WHERE id = $1 FOR UPDATE',
        [user.shopId],
      );
      if (shopRes.rows.length === 0) {
        throw new NotFoundError('Shop not found');
      }

      const setClauses: string[] = [];
      const values: unknown[] = [];
      let idx = 1;

      if (data.name !== undefined) {
        setClauses.push(`name = $${idx++}`);
        values.push(data.name);
      }
      if (data.address !== undefined) {
        setClauses.push(`address = $${idx++}`);
        values.push(data.address);
      }
      if (data.phone !== undefined) {
        setClauses.push(`phone = $${idx++}`);
        values.push(data.phone);
      }
      if (data.gstin !== undefined) {
        setClauses.push(`gstin = $${idx++}`);
        values.push(data.gstin);
      }
      if (data.bill_footer !== undefined) {
        setClauses.push(`bill_footer = $${idx++}`);
        values.push(data.bill_footer);
      }
      if (data.bill_show_staff !== undefined) {
        setClauses.push(`bill_show_staff = $${idx++}`);
        values.push(data.bill_show_staff);
      }
      if (data.bill_width !== undefined) {
        setClauses.push(`bill_width = $${idx++}`);
        values.push(data.bill_width);
      }
      if (data.office_start_time !== undefined) {
        setClauses.push(`office_start_time = $${idx++}`);
        values.push(data.office_start_time);
      }
      if (data.office_end_time !== undefined) {
        setClauses.push(`office_end_time = $${idx++}`);
        values.push(data.office_end_time);
      }

      const nextSeq = Number(shopRes.rows[0]!.last_seq) + 1;
      setClauses.push(`last_seq = $${idx++}`);
      values.push(nextSeq);
      values.push(user.shopId);

      const updateRes = await client.query(
        `UPDATE shop SET ${setClauses.join(', ')}
         WHERE id = $${idx}
         RETURNING id, name, address, phone, gstin, bill_footer, bill_show_staff, bill_width, office_start_time, office_end_time`,
        values,
      );

      // Write change_log row for shop_profile so staff phones pull it
      await client.query(
        `INSERT INTO change_log (shop_id, seq, entity, entity_id, op_id)
         VALUES ($1, $2, 'shop_profile', $1, $3)`,
        [user.shopId, nextSeq, crypto.randomUUID()],
      );

      // Audit log
      await client.query(
        `INSERT INTO audit_log (shop_id, actor_id, action, entity, entity_id, meta)
         VALUES ($1, $2, 'SHOP_PROFILE_UPDATE', 'shop', $1, $3::jsonb)`,
        [user.shopId, user.id, JSON.stringify({ fields: Object.keys(data) })],
      );

      return updateRes.rows[0];
    });

    return reply.code(200).send(updated);
  });

  /**
   * GET /shop/devices — Owner list of registered devices (§BE-36)
   */
  app.get('/shop/devices', { preHandler: [requireOwnerRole] }, async (request, reply) => {
    const res = await query(
      `SELECT d.id, d.device_id, d.device_code, d.user_id, d.retired, d.created_at, u.name AS user_name
       FROM device d
       LEFT JOIN app_user u ON u.id = d.user_id
       WHERE d.shop_id = $1
       ORDER BY d.created_at ASC`,
      [request.user!.shopId],
    );
    return reply.code(200).send({ devices: res.rows });
  });

  /**
   * POST /shop/devices/:deviceId/retire — Owner retires a device (§BE-36)
   */
  app.post<{ Params: { deviceId: string } }>(
    '/shop/devices/:deviceId/retire',
    { preHandler: [requireOwnerRole] },
    async (request, reply) => {
      const { deviceId } = request.params;
      const res = await query(
        `UPDATE device SET retired = TRUE
         WHERE shop_id = $1 AND device_id = $2
         RETURNING id, device_id, device_code, retired`,
        [request.user!.shopId, deviceId],
      );
      if (res.rows.length === 0) {
        throw new NotFoundError('Device not found');
      }
      return reply.code(200).send(res.rows[0]);
    },
  );
};
