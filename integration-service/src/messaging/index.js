// PHAN CUA NGAN: RabbitMQ exchange, durable queues, DLQ va replay.
const amqplib = require('amqplib');
const crypto = require('crypto');

let connection;
let channel;
let connectPromise;
let reconnectHandler;
const EXCHANGE = 'integration.events';
const DLX = `${EXCHANGE}.dlx`;
const RABBITMQ_URL = process.env.RABBITMQ_URL || 'amqp://guest:guest@localhost:5672';
const QUEUE_NAMES = ['tms.order-created', 'crm.order-created'];

async function connect() {
  if (channel) return channel;
  if (connectPromise) return connectPromise;
  connectPromise = (async () => {
    connection = await amqplib.connect(RABBITMQ_URL);
    channel = await connection.createConfirmChannel();
    await channel.assertExchange(EXCHANGE, 'topic', { durable: true });
    await channel.assertExchange(DLX, 'direct', { durable: true });
    connection.on('error', error => console.error('[messaging] RabbitMQ error:', error.message));
    connection.on('close', () => {
      channel = undefined;
      connection = undefined;
      connectPromise = undefined;
      console.error('[messaging] RabbitMQ closed; reconnecting in 5 seconds');
      setTimeout(async () => {
        try {
          await connect();
          if (reconnectHandler) await reconnectHandler();
        } catch (error) {
          console.error('[messaging] reconnect failed:', error.message);
        }
      }, 5000);
    });
    console.log('[messaging] connected to RabbitMQ');
    return channel;
  })();
  try {
    return await connectPromise;
  } catch (error) {
    connectPromise = undefined;
    throw error;
  }
}

async function publish(routingKey, data, correlationId) {
  const activeChannel = channel || await connect();
  const event = { eventId: crypto.randomUUID(), timestamp: new Date().toISOString(), data };
  const payload = Buffer.from(JSON.stringify(event));
  await new Promise((resolve, reject) => {
    activeChannel.publish(EXCHANGE, routingKey, payload, {
      persistent: true,
      mandatory: true,
      correlationId: correlationId || crypto.randomUUID(),
      messageId: event.eventId,
      contentType: 'application/json'
    }, error => error ? reject(error) : resolve());
  });
  console.log(`[messaging] published ${routingKey}, event=${event.eventId}`);
  return event;
}

async function consume(queueName, routingKey, handler) {
  const activeChannel = channel || await connect();
  await activeChannel.assertQueue(queueName, {
    durable: true,
    deadLetterExchange: DLX,
    deadLetterRoutingKey: `${queueName}.dlq`
  });
  const deadLetterQueue = `${queueName}.dlq`;
  await activeChannel.assertQueue(deadLetterQueue, { durable: true });
  await activeChannel.bindQueue(deadLetterQueue, DLX, deadLetterQueue);
  for (const key of Array.isArray(routingKey) ? routingKey : [routingKey]) {
    await activeChannel.bindQueue(queueName, EXCHANGE, key);
  }
  await activeChannel.prefetch(1);
  await activeChannel.consume(queueName, async msg => {
    if (!msg) return;
    try {
      const event = JSON.parse(msg.content.toString());
      await handler(event.data, event);
      activeChannel.ack(msg);
    } catch (error) {
      console.error(`[messaging] ${queueName} failed:`, error.message);
      activeChannel.nack(msg, false, false);
    }
  });
}

async function getDeadLetters() {
  const activeChannel = channel || await connect();
  const queues = await Promise.all(QUEUE_NAMES.map(async queueName => {
    const result = await activeChannel.checkQueue(`${queueName}.dlq`);
    return { queue: `${queueName}.dlq`, messages: result.messageCount };
  }));
  return queues;
}

async function peekDeadLetters(queueName, limit = 20) {
  if (!QUEUE_NAMES.includes(queueName)) {
    const error = new Error('Queue khong hop le');
    error.status = 400;
    error.code = 'INVALID_QUEUE';
    throw error;
  }
  const activeChannel = channel || await connect();
  const queue = `${queueName}.dlq`;
  const messages = [];
  for (let index = 0; index < limit; index += 1) {
    const message = await activeChannel.get(queue, { noAck: false });
    if (!message) break;
    let body;
    try { body = JSON.parse(message.content.toString()); }
    catch { body = message.content.toString(); }
    messages.push({ messageId: message.properties.messageId, headers: message.properties.headers || {}, body });
    activeChannel.nack(message, false, true);
  }
  return { queue, messages };
}

async function replayDeadLetters(queueName, limit = 100) {
  if (!QUEUE_NAMES.includes(queueName)) {
    const error = new Error('Queue khong hop le');
    error.status = 400;
    error.code = 'INVALID_QUEUE';
    throw error;
  }
  const activeChannel = channel || await connect();
  const dlqName = `${queueName}.dlq`;
  const replayChannel = await connection.createChannel();
  let replayed = 0;
  try {
    for (; replayed < limit; replayed += 1) {
      const message = await replayChannel.get(dlqName, { noAck: false });
      if (!message) break;
      await new Promise((resolve, reject) => replayChannel.publish(
        EXCHANGE,
        queueName === 'tms.order-created' ? 'order.created.tms' : 'order.created.crm',
        message.content,
        {
          persistent: true,
          mandatory: true,
          contentType: message.properties.contentType || 'application/json',
          correlationId: message.properties.correlationId,
          messageId: message.properties.messageId,
          headers: { ...(message.properties.headers || {}), 'x-attempt': 0, 'x-replayed-at': new Date().toISOString() }
        },
        error => error ? reject(error) : resolve()
      ));
      replayChannel.ack(message);
    }
    return { queue: dlqName, replayed };
  } finally {
    await replayChannel.close();
  }
}

function isConnected() {
  return Boolean(channel);
}

function setReconnectHandler(handler) {
  reconnectHandler = handler;
}

module.exports = { connect, publish, consume, getDeadLetters, peekDeadLetters, replayDeadLetters, isConnected, setReconnectHandler, QUEUE_NAMES };
