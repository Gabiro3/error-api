const API_URL = process.env.API_URL || 'http://api:3000';
const INTERVAL_MS = Number(process.env.INTERVAL_MS || '10000');

const services = ['billing', 'auth', 'gateway', 'notifier', 'search'];
const levels = ['info', 'debug', 'warn', 'error'];
const messages = [
  'request completed',
  'cache miss',
  'payment webhook timeout',
  'token refreshed',
  'upstream 502',
];

function sampleRecords() {
  const now = Date.now();
  return Array.from({ length: 5 }, (_, i) => ({
    timestamp: new Date(now - i * 1000).toISOString(),
    level: levels[i % levels.length],
    message: messages[i % messages.length],
    service: services[i % services.length],
    meta: { shipper: true, seq: i },
  }));
}

async function shipOnce() {
  for (const record of sampleRecords()) {
    const res = await fetch(API_URL + '/logs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(record),
    });
    if (!res.ok) {
      console.error('shipper: failed to ship record', res.status, await res.text());
    }
  }
  console.log('shipper: shipped 5 records');
}

async function main() {
  try {
    await shipOnce();
  } catch (err) {
    console.error('shipper: error shipping batch:', err.message);
  }
  setInterval(async () => {
    try {
      await shipOnce();
    } catch (err) {
      console.error('shipper: error shipping batch:', err.message);
    }
  }, INTERVAL_MS);
}

main();
