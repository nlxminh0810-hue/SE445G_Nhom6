// PHAN CUA NGAN: idempotent consumers for TMS and CRM.
const systemApi = require('../system-api');

const shipmentByOrder = new Map();
const crmEvents = new Set();

async function registerAll(messaging) {
  await messaging.consume('tms.order-created', ['order.created', 'order.created.tms'], async data => {
    if (shipmentByOrder.has(data.orderId)) {
      console.log(`[tms-consumer] duplicate order ${data.orderId}; existing shipment reused`);
      return;
    }
    const shipment = await systemApi.createShipment(data.orderId, data.address, data.items);
    shipmentByOrder.set(data.orderId, shipment);
    console.log(`[tms-consumer] created ${shipment.shipmentId} for ${data.orderId}`);
  });

  await messaging.consume('crm.order-created', ['order.created', 'order.created.crm'], async (data, event) => {
    const eventKey = `crm:${event.eventId}`;
    if (crmEvents.has(eventKey)) return;
    const points = Math.floor(data.totalAmount / 10000);
    if (points > 0) await systemApi.addLoyaltyPoints(data.customerId, points, data.orderId);
    crmEvents.add(eventKey);
  });
}

module.exports = { registerAll };
