// PHAN CUA HOP: Process API - tao don, kiem kho, idempotency va phat su kien.
const crypto = require('crypto');
const systemApi = require('../system-api');
const messaging = require('../messaging');

const idempotencyKeys = new Map();
const orders = new Map();
const orderCreationLocks = new Map();

async function checkStock(sku) {
  return systemApi.getStock(sku);
}

function getOrder(orderId) {
  return orders.get(orderId);
}

async function withIdempotencyLock(key, work) {
  const previous = orderCreationLocks.get(key) || Promise.resolve();
  let unlock;
  const current = new Promise(resolve => { unlock = resolve; });
  const tail = previous.then(() => current);
  orderCreationLocks.set(key, tail);
  await previous;
  try {
    return await work();
  } finally {
    unlock();
    if (orderCreationLocks.get(key) === tail) orderCreationLocks.delete(key);
  }
}

async function createOrder({ customerId, items, idempotencyKey, correlationId, address }) {
  const stableKey = idempotencyKey ? `key:${idempotencyKey}` : null;

  const create = async () => {
    if (stableKey && idempotencyKeys.has(stableKey)) {
      return { ...idempotencyKeys.get(stableKey), replayed: true };
    }

    const normalizedItems = items.map(item => ({
      sku: String(item.sku).trim(),
      quantity: Number(item.quantity),
      unitPrice: Number.isInteger(item.unitPrice) ? item.unitPrice : 150000
    }));

    for (const item of normalizedItems) {
      const stock = await systemApi.getStock(item.sku);
      if (stock.availableStock < item.quantity) {
        const error = new Error(`Khong du ton kho cho ${item.sku}`);
        error.code = 'INSUFFICIENT_STOCK';
        error.status = 409;
        error.details = { sku: item.sku, available: stock.availableStock, requested: item.quantity };
        throw error;
      }
    }

    const orderId = `ORD-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
    const reservations = [];
    try {
      for (const item of normalizedItems) {
        reservations.push(await systemApi.reserveStock(item.sku, item.quantity, orderId));
      }
    } catch (error) {
      const rollbackResults = await Promise.allSettled(
        reservations.map(reservation => systemApi.releaseStock(reservation.reservationId))
      );
      const rollbackFailures = rollbackResults
        .filter(result => result.status === 'rejected')
        .map(result => result.reason.message);
      if (rollbackFailures.length) {
        error.details = { ...(error.details || {}), rollbackFailures };
      }
      throw error;
    }

    const totalAmount = normalizedItems.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
    const order = {
      orderId,
      customerId,
      items: normalizedItems,
      totalAmount,
      reservations,
      status: 'PROCESSING',
      createdAt: new Date().toISOString(),
      correlationId
    };

    try {
      await messaging.publish('order.created', {
        orderId,
        customerId,
        items: normalizedItems,
        totalAmount,
        address: address || '123 Nguyen Van Linh, Da Nang'
      }, correlationId);
    } catch (error) {
      const rollbackResults = await Promise.allSettled(
        reservations.map(reservation => systemApi.releaseStock(reservation.reservationId))
      );
      const rollbackFailures = rollbackResults
        .filter(result => result.status === 'rejected')
        .map(result => result.reason.message);
      error.details = { ...(error.details || {}), orderId, rollbackFailures };
      throw error;
    }

    orders.set(orderId, order);
    if (stableKey) idempotencyKeys.set(stableKey, order);
    return order;
  };

  return stableKey ? withIdempotencyLock(stableKey, create) : create();
}

function listOrders() {
  return [...orders.values()];
}

module.exports = { createOrder, checkStock, getOrder, listOrders };
